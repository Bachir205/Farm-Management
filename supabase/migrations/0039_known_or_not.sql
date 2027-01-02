begin;

-- What is known, and what is only worked out or not known at all.
--
-- A birth without a recorded mating writes one, dated by the usual gestation. Nothing said that
-- no one had seen that day: later on it looked like any other (mated_on_estimated).
--
-- The first quantity of a feed or a supply was written as a purchase, there was no other word
-- for it, and one of which nobody had said anything was taken for an empty one: the farm was
-- told to buy what it may well have. What is counted has a word of its own now (counted_after),
-- nothing at all can be counted too, and of a stock that was neither counted nor bought nobody is
-- told anything.
--
-- And a ewe that was mated may carry. The line of a lambing says of how many of its ewes nobody
-- has said that they do.
--
-- The rows of before keep what they say: which of them were worked out or counted, nobody can
-- tell any more. An app of before this reads a count as a purchase, as it wrote one itself.

-- The day of a mating ---------------------------------------------------------------------
-- True where it was worked out from the birth, false where a person said it, and empty where
-- that is not known.
alter table public.sheep_matings add column mated_on_estimated boolean;

-- An app of before this says nothing of it. A day that it corrects was typed by a person, and
-- so was that of a mating that was there before the birth.
create function private.mating_day_said() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.mated_on is distinct from old.mated_on and new.mated_on_estimated is not distinct from old.mated_on_estimated)
    or (new.status = 'lambed' and old.status <> 'lambed' and new.mated_on_estimated is null) then
    new.mated_on_estimated := false;
  end if;
  return new;
end $$;
revoke all on function private.mating_day_said() from public, anon, authenticated, service_role;
create trigger mating_day_said before update of mated_on, status on public.sheep_matings
  for each row execute function private.mating_day_said();

-- What came into a stock ------------------------------------------------------------------
-- Empty where it was bought. Where it was counted: how much of it had been used on that very day
-- by then. The quantity is what the stock started with: what somebody saw, and all that had been
-- used before it. What was used on the days before is known by its days, and of the day itself
-- nothing else tells what came before the count from what came after it.
-- Only what was counted can be nothing: somebody looked, and it was empty.
alter table public.feed_movements
  add column counted_after numeric(12,2),
  add constraint feed_movements_counted_after_check check (counted_after is null or (kind = 'purchase' and counted_after >= 0)),
  drop constraint feed_movements_quantity_check,
  add constraint feed_movements_quantity_check check (quantity > 0 or (quantity = 0 and counted_after is not null));
alter table public.upkeep_records
  add column counted_after numeric(12,2),
  add constraint upkeep_records_counted_after_check check (counted_after is null or (kind = 'purchase' and counted_after >= 0)),
  drop constraint upkeep_records_quantity_check,
  add constraint upkeep_records_quantity_check check (
    case when kind in ('purchase', 'usage') then quantity is not null and (quantity > 0 or (quantity = 0 and counted_after is not null)) else quantity is null end);

-- One stock has one first count, under one id. When it was taken back somebody else can count it
-- anew: it is theirs then, as a feeding is that is noted anew (0033). This runs after sign_work,
-- which leaves the name of the first one there.
create function private.counted_anew() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.done_by := coalesce(auth.uid(), new.done_by);
  return new;
end $$;
revoke all on function private.counted_anew() from public, anon, authenticated, service_role;
create trigger sign_work_anew before update of deleted_at on public.upkeep_records
  for each row when (old.deleted_at is not null and new.deleted_at is null) execute function private.counted_anew();

-- What there is to see to -----------------------------------------------------------------
-- As in 0031, but for the lambings of ewes that were only mated and the stocks nobody knows.
-- The app says the same (src/features/notifications/reminder-items.ts), and the tests compare
-- the two on farms made at random.
create or replace function private.reminder_items(for_farm uuid, on_day date, ahead integer default 14)
returns table (kind text, item_key text, day date, state text, pressing boolean, person uuid, animals uuid[], details jsonb)
language sql stable set search_path = '' as $$
  with flock as (
    select s.id, s.tag_number, s.sex,
      s.birth_date is not null and extract(year from age(on_day, s.birth_date)) < 1 as is_lamb
    from public.sheep s where s.farm_id = for_farm and s.deleted_at is null and s.status = 'alive'
  ), given as (
    -- Only the kinds that come again. Two names of one product, but for the capitals and
    -- the spaces around them, are one: the spaces are those that the app takes off.
    select h.sheep_id, h.kind, h.next_due_on, s.tag_number, h.recorded_on, h.created_at, h.id,
      btrim(h.title, U&'\0009\000a\000b\000c\000d\0020\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff') as title,
      -- Someone still has to say whether this care was given (0018): it ends no reminder.
      coalesce(h.plan_review::jsonb ? 'wasKind', false) as to_check
    from public.sheep_health_records h join flock s on s.id = h.sheep_id
    where h.farm_id = for_farm and h.deleted_at is null and h.kind in ('vaccination', 'deworming')
  ), latest as (
    -- The last event of each product, and before it whatever one that is to check has not settled.
    select g.* from (
      select o.*, lower(o.title collate pg_catalog.pg_c_utf8) as product, count(*) filter (where not o.to_check) over (
        partition by o.sheep_id, o.kind, lower(o.title collate pg_catalog.pg_c_utf8)
        order by o.recorded_on desc, o.created_at desc, o.id desc) as settled
      from given o) g
    where g.settled = 0 or (g.settled = 1 and not g.to_check)
  ), care as (
    select l.kind, l.product, l.next_due_on, min(l.title collate "C") as title,
      array_agg(distinct l.sheep_id) as animals, min(l.tag_number) as tag
    from latest l where l.next_due_on <= on_day + ahead
    group by l.kind, l.product, l.next_due_on
  ), lambings as (
    -- A ewe carries where someone has said so of one of her matings of that day. The others may.
    select m.expected_lambing_on, array_agg(distinct m.ewe_id) as animals,
      count(distinct m.ewe_id) - count(distinct m.ewe_id) filter (where m.status = 'pregnant') as unconfirmed,
      array_agg(distinct s.tag_number collate "C" order by s.tag_number collate "C") as tags
    from public.sheep_matings m join flock s on s.id = m.ewe_id
    where m.farm_id = for_farm and m.deleted_at is null and m.status in ('mated', 'pregnant') and m.expected_lambing_on <= on_day + ahead
    group by m.expected_lambing_on
  ), feeds as (
    -- Whole days, in one division, by the usage of a day (see 0031). Nothing is known of a feed
    -- that nobody counted and nobody bought: what was given of it says only that there was some.
    select i.id, i.name, i.low_stock_days, m.stock, m.came_in > 0 as was_there,
      least(
        case when m.used > 0 then div(m.stock * c.days, m.used) end,
        case when c.days > 3 and m.used > 3 * m.today then div(m.stock * (c.days - 3), m.used - 3 * m.today) end) as days_left
    from public.feed_items i cross join lateral (
      select sum(case when f.kind = 'purchase' then f.quantity else -f.quantity end) as stock,
        sum(f.quantity) filter (where f.kind = 'purchase') as came_in,
        sum(f.quantity * case when f.recorded_on > on_day - 7 then 3 when f.recorded_on > on_day - 14 then 2 else 1 end)
          filter (where f.kind = 'usage' and f.recorded_on between on_day - 29 and on_day) as used,
        coalesce(sum(f.quantity) filter (where f.kind = 'usage' and f.recorded_on = on_day), 0) as today,
        on_day - min(f.recorded_on) filter (where f.kind = 'usage' and f.recorded_on <= on_day) + 1 as days_known
      from public.feed_movements f where f.feed_item_id = i.id and f.deleted_at is null) m
      cross join lateral (select least(30, m.days_known) + least(14, m.days_known) + least(7, m.days_known) as days) c
    where i.farm_id = for_farm and i.deleted_at is null and i.stopped_on is null and m.came_in is not null
  ), upkeep as (
    select i.*, r.last_done, r.stock, r.came_in,
      case when r.last_done is not null then r.last_done + i.every_days
        when i.every_days is not null or i.kind = 'washing' then i.first_due_on end as due_on
    from public.upkeep_items i cross join lateral (
      select max(u.done_on) filter (where u.kind = 'done') as last_done,
        coalesce(sum(case u.kind when 'purchase' then u.quantity when 'usage' then -u.quantity end), 0) as stock,
        sum(u.quantity) filter (where u.kind = 'purchase') as came_in
      from public.upkeep_records u where u.item_id = i.id and u.deleted_at is null) r
    where i.farm_id = for_farm and i.deleted_at is null and i.stopped_on is null
  ), to_wash as (
    -- As in 0024: a wash is for the washing that is due when it is nearer to it than to the
    -- last one, and it is worth the days between two of them.
    select u.id, array_agg(s.id) as animals
    from upkeep u join flock s on case u.flock_group
        when 'all' then true
        when 'lambs' then s.is_lamb
        when 'ewes' then s.sex = 'female' and not s.is_lamb
        when 'rams' then s.sex = 'male' and not s.is_lamb
        else exists (select 1 from public.upkeep_item_animals a where a.item_id = u.id and a.sheep_id = s.id and a.deleted_at is null) end
    where u.kind = 'washing' and u.due_on <= on_day + ahead and u.last_done is distinct from on_day and not exists (
      select 1 from public.sheep_washes w
      where w.item_id = u.id and w.sheep_id = s.id and w.deleted_at is null
        and (u.last_done is null or (w.washed_on - u.last_done) * 2 >= u.every_days)
        and (u.every_days is null or w.washed_on + u.every_days > on_day))
    group by u.id
  )
  select 'emergency', 'emergency:' || h.id, h.recorded_on, 'open', true, null::uuid, array[h.sheep_id],
    jsonb_build_object('id', h.id, 'care', h.kind, 'title', btrim(h.title), 'sheep', h.sheep_id, 'tag', s.tag_number)
  from public.sheep_health_records h join flock s on s.id = h.sheep_id
  where h.farm_id = for_farm and h.deleted_at is null and h.emergency = 'open'
  union all
  select 'care', 'care:' || c.kind || ':' || c.next_due_on || ':' || c.product, c.next_due_on, 'due', false, null, c.animals,
    jsonb_build_object('care', c.kind, 'title', c.title, 'count', cardinality(c.animals))
      || case when cardinality(c.animals) = 1 then jsonb_build_object('sheep', c.animals[1], 'tag', c.tag) else '{}' end
  from care c
  union all
  select 'lambing', 'lambing:' || l.expected_lambing_on, l.expected_lambing_on, 'due', false, null, l.animals,
    jsonb_build_object('count', cardinality(l.animals), 'tags', to_jsonb(l.tags[1:3]))
      || case when l.unconfirmed > 0 then jsonb_build_object('unconfirmed', l.unconfirmed) else '{}' end
      || case when cardinality(l.animals) = 1 then jsonb_build_object('sheep', l.animals[1]) else '{}' end
  from lambings l
  union all
  select 'feed', 'feed:' || f.id, null, case when f.stock <= 0 then 'empty' else 'low' end, f.was_there, null, null,
    jsonb_build_object('id', f.id, 'name', f.name) || case when f.stock > 0 then jsonb_build_object('days', f.days_left) else '{}' end
  from feeds f where f.stock <= 0 or f.days_left <= f.low_stock_days
  union all
  select 'supply', 'supply:' || u.id, null, case when u.stock <= 0 then 'empty' else 'low' end, u.essential and u.came_in > 0, null, null,
    jsonb_build_object('id', u.id, 'name', u.name, 'left', greatest(u.stock, 0), 'unit', u.unit)
  from upkeep u where u.kind = 'supply' and u.came_in is not null and (u.stock <= 0 or u.stock <= u.low_stock)
  union all
  -- What was done on that day is not asked for again on it, however near the next time is.
  select case u.kind when 'equipment' then 'service' else 'cleaning' end,
    case u.kind when 'equipment' then 'service:' else 'cleaning:' end || u.id || ':' || u.due_on, u.due_on, 'due', false, null, null,
    jsonb_build_object('id', u.id, 'name', u.name)
  from upkeep u where u.kind in ('equipment', 'cleaning') and u.due_on <= on_day + ahead and u.last_done is distinct from on_day
  union all
  -- A washing without a name of its own has the word of its group there.
  select 'washing', 'washing:' || u.id || ':' || u.due_on, u.due_on, 'due', false, null, w.animals,
    jsonb_build_object('id', u.id, 'group', u.flock_group, 'count', cardinality(w.animals))
      || case when u.name in ('all', 'ewes', 'rams', 'lambs', 'picked') then '{}' else jsonb_build_object('name', u.name) end
  from upkeep u join to_wash w on w.id = u.id
  union all
  -- The last of the problems and the repairs says whether a tool is to repair. A problem that
  -- cannot wait goes before what was noted after it, until the tool is repaired: someone else
  -- who notes the same breakdown can leave that out.
  select 'repair', 'repair:' || p.id, p.done_on, 'broken', p.urgent, null, null, jsonb_build_object('id', u.id, 'name', u.name)
  from upkeep u cross join lateral (
    select n.id, n.kind, n.done_on, n.urgent from (
      select r.id, r.kind, r.done_on, r.urgent, row_number() over later as place, count(*) filter (where r.kind = 'repair') over later as repairs
      from public.upkeep_records r where r.item_id = u.id and r.deleted_at is null and r.kind in ('problem', 'repair')
      window later as (order by r.done_on desc, r.created_at desc, r.id desc)) n
    order by (n.repairs = 0 and n.urgent) desc, n.place limit 1) p
  where u.kind = 'equipment' and p.kind = 'problem'
  union all
  select 'task', 'task:' || t.id || ':' || t.due_on, t.due_on, 'due', t.important,
    -- Someone who has left the farm does nothing there any more: their tasks are everyone's.
    (select m.user_id from public.farm_members m where m.farm_id = t.farm_id and m.user_id = t.assigned_to and m.deleted_at is null), null,
    jsonb_build_object('id', t.id, 'title', t.title) || case when t.due_at is null then '{}' else jsonb_build_object('at', t.due_at) end
  from public.farm_tasks t
  where t.farm_id = for_farm and t.deleted_at is null and t.completed_at is null and t.due_on <= on_day + ahead
$$;

-- As in 0035: what runs out was there once.
create or replace function private.turned_urgent(source text, before jsonb, after jsonb) returns boolean
language plpgsql stable set search_path = '' as $$
declare
  thing constant uuid := (after ->> case source when 'feed_movements' then 'feed_item_id' when 'upkeep_records' then 'item_id' else 'id' end)::uuid;
  -- In use before, and after: neither removed nor stopped.
  was_there constant boolean := coalesce(before ->> 'deleted_at' is null and before ->> 'stopped_on' is null and before is not null, false);
  is_there constant boolean := after ->> 'deleted_at' is null and after ->> 'stopped_on' is null;
  is_stock constant boolean := source = 'feed_movements' or source = 'feed_items'
    or (source = 'upkeep_records' and after ->> 'kind' in ('purchase', 'usage')) or (source = 'upkeep_items' and after ->> 'kind' = 'supply');
  -- What is left now, of how much that came in, and what this one row adds to both.
  stock numeric;
  came_in numeric;
  added numeric := 0;
  brought numeric := 0;
  was boolean;
  is_now boolean;
begin
  if source = 'sheep_health_records' then
    was := was_there and before ->> 'emergency' is not distinct from 'open';
    is_now := is_there and after ->> 'emergency' is not distinct from 'open';
  elsif is_stock then
    if source in ('feed_movements', 'feed_items') then
      select coalesce(sum(case when m.kind = 'purchase' then m.quantity else -m.quantity end), 0),
        coalesce(sum(m.quantity) filter (where m.kind = 'purchase'), 0) into stock, came_in
      from public.feed_movements m where m.feed_item_id = thing and m.deleted_at is null;
    elsif source = 'upkeep_items' or exists (select 1 from public.upkeep_items i where i.id = thing and i.essential) then
      select coalesce(sum(case when r.kind = 'purchase' then r.quantity else -r.quantity end), 0),
        coalesce(sum(r.quantity) filter (where r.kind = 'purchase'), 0) into stock, came_in
      from public.upkeep_records r where r.item_id = thing and r.deleted_at is null and r.kind in ('purchase', 'usage');
    else
      return null;
    end if;
    if source in ('feed_movements', 'upkeep_records') then
      select coalesce(sum(s.sign * case when s.row ->> 'kind' = 'purchase' then 1 else -1 end * (s.row ->> 'quantity')::numeric), 0),
        coalesce(sum(s.sign * (s.row ->> 'quantity')::numeric) filter (where s.row ->> 'kind' = 'purchase'), 0) into added, brought
      from (values (1, after), (-1, before)) as s (sign, row) where s.row is not null and s.row ->> 'deleted_at' is null;
    end if;
    -- It has run out where some of it was there once (see private.reminder_items).
    is_now := came_in > 0 and stock <= 0;
    was := came_in - brought > 0 and stock - added <= 0;
    if source = 'feed_items' then
      was := was and was_there;
      is_now := is_now and is_there;
    elsif source = 'upkeep_items' then
      was := was and was_there and (before ->> 'essential')::boolean;
      is_now := is_now and is_there and (after ->> 'essential')::boolean;
    end if;
  elsif source in ('upkeep_items', 'upkeep_records') then
    -- A tool: a problem that cannot wait, until somebody has repaired it (see private.reminder_items).
    is_now := exists (
      select 1 from public.upkeep_records p where p.item_id = thing and p.deleted_at is null and p.kind = 'problem' and p.urgent and not exists (
        select 1 from public.upkeep_records r where r.item_id = p.item_id and r.deleted_at is null and r.kind = 'repair'
          and (r.done_on, r.created_at, r.id) > (p.done_on, p.created_at, p.id)));
    if source = 'upkeep_items' then
      was := is_now and was_there;
      is_now := is_now and is_there;
    else
      -- Whoever says so themselves knows, also of a tool that somebody else has said it of.
      was := case when is_now then not (is_there and after ->> 'kind' = 'problem' and (after ->> 'urgent')::boolean
          and not (was_there and before ->> 'kind' = 'problem' and (before ->> 'urgent')::boolean))
        and not (after ->> 'kind' = 'repair' and was_there and not is_there)
      else (was_there and before ->> 'kind' = 'problem' and (before ->> 'urgent')::boolean) or (after ->> 'kind' = 'repair' and is_there and not was_there) end;
    end if;
  end if;
  return case when is_now and not was then true when was and not is_now then false end;
end $$;

commit;
