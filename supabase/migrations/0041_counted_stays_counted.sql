begin;

-- What somebody counted of a stock stays what they saw.
--
-- A count was kept as what the stock had started with: what somebody saw, and all that their
-- phone knew to have been used before (0039). Whoever read it took off what *they* knew to have
-- been used before. Use that came later, from a phone without a connection or noted days after,
-- was taken off a count that had never had it: of 40 that were there nothing was left, the count
-- in the history said 0, and the farm was told to buy.
--
-- What was seen has a column of its own now (on_hand), and nothing that is noted afterwards
-- changes it. What is left is the last count and what came in and was used after it, by when that
-- happened and not by when the farm heard of it. For the order within a day there is the moment
-- (happened_at), from the phone that noted it. Where nobody can tell whether something of the day
-- of a count was before it or after it, it is left out until somebody says, and nobody is alarmed
-- by it. All of it stays in the history, and in how much is used a day.
--
-- The quantity of a count, and counted_after, are for the apps of before this, which add the one
-- up and know nothing of the other: the farm works them out from what it has as it is counted.

-- What was there, and when ----------------------------------------------------------------------
-- on_hand      what somebody saw, of a count alone. Empty in a count of before this from which it
--              cannot be told any more: then nobody knows what is left, until it is counted again.
-- happened_at  where something belongs in its day. Empty where nobody knows. A count without it is
--              of the end of its day: all that was used on it was used before.
alter table public.feed_movements
  add column on_hand numeric(12,2),
  add column happened_at timestamptz,
  add constraint feed_movements_on_hand_check check (on_hand is null or (on_hand >= 0 and counted_after is not null));
alter table public.upkeep_records
  add column on_hand numeric(12,2),
  add column happened_at timestamptz,
  add constraint upkeep_records_on_hand_check check (on_hand is null or (on_hand >= 0 and counted_after is not null));

-- All that moves a stock, of the feed and of the supplies alike.
create view private.stock_movements as
  select m.id, m.feed_item_id as stock_id, m.kind, m.quantity, m.recorded_on as day, m.happened_at,
    m.counted_after is not null as is_count, m.counted_after, m.on_hand, m.created_at, m.deleted_at
  from public.feed_movements m
  union all
  select r.id, r.item_id, r.kind, r.quantity, r.done_on, r.happened_at, r.counted_after is not null, r.counted_after, r.on_hand, r.created_at, r.deleted_at
  from public.upkeep_records r where r.kind in ('purchase', 'usage');
revoke all on private.stock_movements from public, anon, authenticated, service_role;

-- What a count of before this saw: what it says, less what had been used that day by then, where
-- nothing is known to have been used on the days before. Where something is, also when it was taken
-- back since, nobody can tell whether whoever counted knew of it: then this is empty.
create function private.seen_then(stock uuid, count_day date, quantity numeric, counted_after numeric) returns numeric
language sql stable set search_path = '' as $$
  select case when not exists (
    select 1 from private.stock_movements m where m.stock_id = stock and m.day < count_day and m.kind = 'usage'
  ) then greatest(quantity - counted_after, 0) end
$$;

-- The counts that are there. One that was given a cost since, by an app of before, was bought.
-- Those of the day on which the farm heard of them have that moment.
update public.feed_movements m set counted_after = null
where m.counted_after is not null and m.quantity > 0
  and exists (select 1 from public.feed_purchase_costs c where c.movement_id = m.id and c.deleted_at is null);
update public.upkeep_records r set counted_after = null
where r.counted_after is not null and r.quantity > 0
  and exists (select 1 from public.finance_entries f where f.upkeep_record_id = r.id and f.deleted_at is null);
update public.feed_movements m set on_hand = private.seen_then(m.feed_item_id, m.recorded_on, m.quantity, m.counted_after),
  happened_at = case when (m.created_at at time zone 'UTC')::date = m.recorded_on then m.created_at end
where m.counted_after is not null;
update public.upkeep_records r set on_hand = private.seen_then(r.item_id, r.done_on, r.quantity, r.counted_after),
  happened_at = case when (r.created_at at time zone 'UTC')::date = r.done_on then r.created_at end
where r.counted_after is not null;

-- And what was used of a supply on the very day of one: its own phone says when it was noted.
update public.upkeep_records r set happened_at = r.created_at
where r.kind in ('purchase', 'usage') and r.counted_after is null and (r.created_at at time zone 'UTC')::date = r.done_on
  and exists (select 1 from public.upkeep_records c where c.item_id = r.item_id and c.counted_after is not null and c.done_on = r.done_on);

-- What an app of before this says, understood as it was meant, and what it can read of a count.
create function private.count_as_seen() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  of_feed constant boolean := tg_table_name = 'feed_movements';
  stock constant uuid := (to_jsonb(new) ->> case when of_feed then 'feed_item_id' else 'item_id' end)::uuid;
  its_day constant date := (to_jsonb(new) ->> case when of_feed then 'recorded_on' else 'done_on' end)::date;
  day_before constant date := case when tg_op = 'UPDATE' then (to_jsonb(old) ->> case when of_feed then 'recorded_on' else 'done_on' end)::date end;
  has_moved constant boolean := tg_op = 'UPDATE' and its_day is distinct from day_before;
  in_books numeric;
  that_day numeric;
begin
  -- What is less than nothing is refused by the rules of the table, and nothing is made of it here.
  if new.kind not in ('purchase', 'usage') or new.quantity < 0 or new.counted_after < 0 or new.on_hand < 0 then
    return new;
  end if;
  -- An app of before corrects the day and knows no moment: the one it had was of another day.
  if has_moved and new.happened_at is not distinct from old.happened_at then
    new.happened_at := null;
  end if;
  -- Of a supply it says when it was noted, by the clock of that phone. Of a feed only the farm
  -- knows when it heard of it, which can be long after.
  if tg_op = 'INSERT' and new.happened_at is null and (not of_feed or new.counted_after is not null)
    and (new.created_at at time zone 'UTC')::date = its_day then
    new.happened_at := new.created_at;
  end if;
  if new.counted_after is null then
    new.on_hand := null;
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.on_hand := coalesce(new.on_hand, private.seen_then(stock, its_day, new.quantity, new.counted_after));
  elsif new.on_hand is not distinct from old.on_hand and new.quantity is distinct from old.quantity and old.counted_after is not null then
    -- It takes a count for a purchase, and somebody has corrected how much that was: so much more, or less, was there.
    new.on_hand := greatest(new.on_hand + new.quantity - old.quantity, 0);
  end if;
  if new.on_hand is not null and (tg_op = 'INSERT' or has_moved or (new.on_hand, new.happened_at) is distinct from (old.on_hand, old.happened_at)) then
    select coalesce(sum(case when m.kind = 'purchase' then m.quantity else -m.quantity end), 0),
      coalesce(sum(m.quantity) filter (where m.kind = 'usage' and m.day = its_day), 0) into in_books, that_day
    from private.stock_movements m
    where m.stock_id = stock and m.id <> new.id and m.deleted_at is null and (m.day < its_day
      or (m.day = its_day and (new.happened_at is null or coalesce(m.happened_at, m.created_at) <= new.happened_at)));
    new.quantity := greatest(new.on_hand - in_books, 0);
    new.counted_after := that_day;
  end if;
  return new;
end $$;
revoke all on function private.seen_then(uuid, date, numeric, numeric), private.count_as_seen() from public, anon, authenticated, service_role;
create trigger count_as_seen before insert or update on public.feed_movements for each row execute function private.count_as_seen();
create trigger count_as_seen before insert or update on public.upkeep_records for each row execute function private.count_as_seen();

-- What an app of before gives a cost to was bought: it knows no other word for a count.
create function private.bought_after_all() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'feed_purchase_costs' then
    update public.feed_movements set counted_after = null where id = new.movement_id and counted_after is not null and quantity > 0;
  else
    update public.upkeep_records set counted_after = null where id = new.upkeep_record_id and counted_after is not null and quantity > 0;
  end if;
  return null;
end $$;
revoke all on function private.bought_after_all() from public, anon, authenticated, service_role;
create trigger bought_after_all after insert or update of total_cost, deleted_at on public.feed_purchase_costs
  for each row when (new.deleted_at is null) execute function private.bought_after_all();
create trigger bought_after_all after insert or update of amount, deleted_at on public.finance_entries
  for each row when (new.deleted_at is null and new.upkeep_record_id is not null) execute function private.bought_after_all();

-- What is left ----------------------------------------------------------------------------------
-- The app works it out the same way (src/features/farm/feed/stock-counts.ts), and the tests
-- compare the two on farms made at random.
--
-- left_now   what was counted last, and what came in and was used since. Without a count, what
--            came in less what was used. Empty where nobody has counted it nor bought any.
-- was_there  there was some of it once: what is out now has run out.
-- unplaced   how many of the day of that count nobody can tell to be before it or after it, and
-- unplaced_in  whether one of them came in: then it may well not be out.
--
-- `without` leaves one movement out, and `as_it_was` puts it back as it was before a change.
create function private.stock_left(stock uuid, without uuid default null, as_it_was jsonb default null)
returns table (left_now numeric, was_there boolean, unplaced bigint, unplaced_in boolean)
language sql stable set search_path = '' as $$
  with noted as (
    select m.id, m.kind, m.quantity, m.day, m.happened_at, m.is_count, m.on_hand, m.created_at
    from private.stock_movements m where m.stock_id = stock and m.deleted_at is null and m.id is distinct from without
    union all
    select (w.said ->> 'id')::uuid, w.said ->> 'kind', (w.said ->> 'quantity')::numeric, coalesce(w.said ->> 'recorded_on', w.said ->> 'done_on')::date,
      (w.said ->> 'happened_at')::timestamptz, w.said ->> 'counted_after' is not null, (w.said ->> 'on_hand')::numeric, (w.said ->> 'created_at')::timestamptz
    from (values (as_it_was)) w(said) where w.said is not null and w.said ->> 'deleted_at' is null
  ), counted as (
    select c.* from noted c where c.is_count
    order by c.day desc, c.happened_at desc nulls first, c.created_at desc, c.id desc limit 1
  ), placed as (
    select n.*, c.id is not null as has_count, c.on_hand as seen, case
      when c.id is null or n.day > c.day then 'after'
      when n.day < c.day or c.happened_at is null or n.happened_at <= c.happened_at or (n.happened_at is null and n.created_at <= c.happened_at) then 'before'
      when n.happened_at is null then 'unknown' else 'after' end as place
    from noted n left join counted c on true
  )
  select case when bool_or(p.has_count) then max(p.seen) + coalesce(sum(m.moved) filter (where p.place = 'after'), 0)
      when bool_or(p.kind = 'purchase') then sum(m.moved) end,
    coalesce(bool_or(case when p.is_count then p.on_hand > 0 else p.kind = 'purchase' or p.place <> 'after' end), false),
    count(*) filter (where p.place = 'unknown' and not p.is_count),
    coalesce(bool_or(p.place = 'unknown' and p.kind = 'purchase' and not p.is_count), false)
  from placed p cross join lateral (select case when p.is_count then 0 when p.kind = 'purchase' then p.quantity else -p.quantity end as moved) m
$$;
revoke all on function private.stock_left(uuid, uuid, jsonb) from public, anon, authenticated, service_role;

-- What there is to see to -----------------------------------------------------------------------
-- As in 0039, but for the stocks: they are what was counted last, and what came after it.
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
    select i.id, i.name, i.low_stock_days, l.left_now as stock, l.was_there,
      least(
        case when m.used > 0 then div(l.left_now * c.days, m.used) end,
        case when c.days > 3 and m.used > 3 * m.today then div(l.left_now * (c.days - 3), m.used - 3 * m.today) end) as days_left
    from public.feed_items i cross join lateral private.stock_left(i.id) l cross join lateral (
      select sum(f.quantity * case when f.recorded_on > on_day - 7 then 3 when f.recorded_on > on_day - 14 then 2 else 1 end)
          filter (where f.recorded_on > on_day - 30) as used,
        coalesce(sum(f.quantity) filter (where f.recorded_on = on_day), 0) as today,
        on_day - min(f.recorded_on) + 1 as days_known
      from public.feed_movements f where f.feed_item_id = i.id and f.deleted_at is null and f.kind = 'usage' and f.recorded_on <= on_day) m
      cross join lateral (select least(30, m.days_known) + least(14, m.days_known) + least(7, m.days_known) as days) c
    -- Where nobody can tell whether some came in after the last count, it may well not be out.
    where i.farm_id = for_farm and i.deleted_at is null and i.stopped_on is null and l.left_now is not null and not l.unplaced_in
  ), upkeep as (
    select i.*, r.last_done, l.left_now as stock, l.was_there, l.unplaced_in,
      case when r.last_done is not null then r.last_done + i.every_days
        when i.every_days is not null or i.kind = 'washing' then i.first_due_on end as due_on
    from public.upkeep_items i cross join lateral (
      select max(u.done_on) filter (where u.kind = 'done') as last_done
      from public.upkeep_records u where u.item_id = i.id and u.deleted_at is null) r
      left join lateral private.stock_left(i.id) l on i.kind = 'supply'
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
  select 'supply', 'supply:' || u.id, null, case when u.stock <= 0 then 'empty' else 'low' end, u.essential and u.was_there, null, null,
    jsonb_build_object('id', u.id, 'name', u.name, 'left', greatest(u.stock, 0), 'unit', u.unit)
  from upkeep u where u.kind = 'supply' and u.stock is not null and not u.unplaced_in and (u.stock <= 0 or u.stock <= u.low_stock)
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

-- As in 0039, by the same stock.
create or replace function private.turned_urgent(source text, before jsonb, after jsonb) returns boolean
language plpgsql stable set search_path = '' as $$
declare
  thing constant uuid := (after ->> case source when 'feed_movements' then 'feed_item_id' when 'upkeep_records' then 'item_id' else 'id' end)::uuid;
  -- In use before, and after: neither removed nor stopped.
  was_there constant boolean := coalesce(before ->> 'deleted_at' is null and before ->> 'stopped_on' is null and before is not null, false);
  is_there constant boolean := after ->> 'deleted_at' is null and after ->> 'stopped_on' is null;
  is_stock constant boolean := source = 'feed_movements' or source = 'feed_items'
    or (source = 'upkeep_records' and after ->> 'kind' in ('purchase', 'usage')) or (source = 'upkeep_items' and after ->> 'kind' = 'supply');
  was boolean;
  is_now boolean;
begin
  if source = 'sheep_health_records' then
    was := was_there and before ->> 'emergency' is not distinct from 'open';
    is_now := is_there and after ->> 'emergency' is not distinct from 'open';
  elsif is_stock then
    if source = 'upkeep_records' and not exists (select 1 from public.upkeep_items i where i.id = thing and i.essential) then
      return null;
    end if;
    -- It has run out where some of it was there once (see private.reminder_items). What was used
    -- before the last count has emptied nothing.
    is_now := (select coalesce(l.left_now <= 0 and l.was_there and not l.unplaced_in, false) from private.stock_left(thing) l);
    was := case when source in ('feed_movements', 'upkeep_records')
      then (select coalesce(l.left_now <= 0 and l.was_there and not l.unplaced_in, false) from private.stock_left(thing, (after ->> 'id')::uuid, before) l)
      else is_now end;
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
