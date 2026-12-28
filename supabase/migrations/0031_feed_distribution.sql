begin;

-- The feed as a farm buys it and gives it: in bags and in kilograms, with the name of
-- whoever gave it, and in rounds that are the same from one day to the next.
--
-- What is there already says none of it, and neither does an app of before this: its rows
-- are as valid as they were. No row changes.

-- The packs ------------------------------------------------------------------------
-- A feed can be bought and given by the bag, the bale, the can. `pack_size` is what one
-- holds, in the unit of the feed: a bag of 50 (kg). It is a help to count and to order,
-- and nothing is counted by it: a movement is always in the unit of the feed, so that what
-- is left, what it cost and what the reminders say stay right when a supplier brings bags
-- of another weight.
alter table public.feed_items
  add column pack_unit text,
  add column pack_size numeric(12,2),
  add constraint feed_items_pack_unit_length check (length(btrim(pack_unit)) between 1 and 20),
  -- Between two bounds, and not only above nothing: "not a number" is above everything.
  add constraint feed_items_pack_size_check check (pack_size between 0.01 and 999999.99),
  add constraint feed_items_pack_whole check ((pack_unit is null) = (pack_size is null));

-- Who gave it ------------------------------------------------------------------------
-- The person whose phone sent the movement, as for the cleanings and the washes (0024):
-- the server writes it, from the account, so that two people do not feed the same animals
-- twice. What was noted before this has none.
--
-- Two people who note one round of a day make one feeding of it: both phones work out the
-- same id. When the first of them takes theirs back, it is there again as the other's.
alter table public.feed_movements add column done_by uuid;
create function private.sign_feeding() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' or (old.deleted_at is not null and new.deleted_at is null) then
    new.done_by := auth.uid();
  else
    new.done_by := old.done_by;
  end if;
  return new;
end $$;
revoke all on function private.sign_feeding() from public, anon, authenticated, service_role;
create trigger sign_feeding before insert or update on public.feed_movements
  for each row execute function private.sign_feeding();

-- The rounds --------------------------------------------------------------------------
-- What is given together, day after day: "Morning sheep round". It is a list to start
-- from, no feeding by itself: what was given is a movement for each line, noted when the
-- round is done. Without a species it is for the whole farm.
create table public.feed_rounds (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  name text not null,
  species text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  -- Lets the lines reference a round together with its farm.
  constraint feed_rounds_id_farm_key unique (id, farm_id),
  constraint feed_rounds_name_check check (length(btrim(name)) between 1 and 60),
  constraint feed_rounds_species_check check (species in ('sheep', 'poultry')),
  constraint feed_rounds_notes_check check (length(notes) <= 1000)
);
create index feed_rounds_updated_idx on public.feed_rounds (farm_id, updated_at, id);
create trigger feed_rounds_updated_at before insert or update on public.feed_rounds
  for each row execute function public.set_updated_at();

-- One line for a feed, with how much of it, in the unit of the feed. `place` is its place
-- in the round, from the first one on. A round has a feed once: a phone makes the id of
-- the line out of those of the round and of the feed, so two people who add the same feed
-- without a connection make one line, not two.
create table public.feed_round_items (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  round_id uuid not null,
  feed_item_id uuid not null,
  quantity numeric(12,2) not null,
  place integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint feed_round_items_round_fkey
    foreign key (round_id, farm_id) references public.feed_rounds (id, farm_id) on delete cascade,
  constraint feed_round_items_item_fkey
    foreign key (feed_item_id, farm_id) references public.feed_items (id, farm_id) on delete cascade,
  constraint feed_round_items_quantity_check check (quantity between 0.01 and 999999.99),
  constraint feed_round_items_place_check check (place between 0 and 999)
);
create unique index feed_round_items_once_idx on public.feed_round_items (round_id, feed_item_id) where deleted_at is null;
create index feed_round_items_feed_idx on public.feed_round_items (feed_item_id);
create index feed_round_items_updated_idx on public.feed_round_items (farm_id, updated_at, id);
create trigger feed_round_items_updated_at before insert or update on public.feed_round_items
  for each row execute function public.set_updated_at();

-- Access ------------------------------------------------------------------------------
-- The same two layers as the other tables: privileges, then Row Level Security. Every
-- member of the farm reads, adds and changes, and a row is never deleted. Nothing here
-- says what a feed cost: that stays with its purchase, for the owner alone (0006).
revoke all on public.feed_rounds, public.feed_round_items from anon, authenticated, service_role;
grant select, insert, update on public.feed_rounds, public.feed_round_items to authenticated;

alter table public.feed_rounds enable row level security;
alter table public.feed_round_items enable row level security;

create policy feed_rounds_select on public.feed_rounds for select to authenticated
  using (private.is_farm_member(farm_id));
create policy feed_rounds_insert on public.feed_rounds for insert to authenticated
  with check (private.is_farm_member(farm_id));
create policy feed_rounds_update on public.feed_rounds for update to authenticated
  using (private.is_farm_member(farm_id))
  with check (private.is_farm_member(farm_id));

create policy feed_round_items_select on public.feed_round_items for select to authenticated
  using (private.is_farm_member(farm_id));
create policy feed_round_items_insert on public.feed_round_items for insert to authenticated
  with check (private.is_farm_member(farm_id));
create policy feed_round_items_update on public.feed_round_items for update to authenticated
  using (private.is_farm_member(farm_id))
  with check (private.is_farm_member(farm_id));

-- How long a stock lasts -----------------------------------------------------------------
-- What a farm has to see to, as in 0027 but for the usage of a day of a feed. That was the
-- usage of thirty days in equal parts, which took weeks to follow a flock that grows or is
-- sold. The last fourteen of them count twice now, and the last seven three times, or as
-- many of each as there are since the first feeding. A day that is not over is left out for
-- as long as it would lower the usage: what is left never lasts longer because it is morning.
-- The phone counts the same (src/features/farm/feed/feed-records.ts).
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
    select m.expected_lambing_on, array_agg(distinct m.ewe_id) as animals,
      array_agg(distinct s.tag_number collate "C" order by s.tag_number collate "C") as tags
    from public.sheep_matings m join flock s on s.id = m.ewe_id
    where m.farm_id = for_farm and m.deleted_at is null and m.status in ('mated', 'pregnant') and m.expected_lambing_on <= on_day + ahead
    group by m.expected_lambing_on
  ), feeds as (
    -- Whole days, in one division, by the usage of a day (see above).
    select i.id, i.name, i.low_stock_days, coalesce(m.stock, 0) as stock, m.stock is not null as was_there,
      least(
        case when m.used > 0 then div(m.stock * c.days, m.used) end,
        case when c.days > 3 and m.used > 3 * m.today then div(m.stock * (c.days - 3), m.used - 3 * m.today) end) as days_left
    from public.feed_items i left join lateral (
      select sum(case when f.kind = 'purchase' then f.quantity else -f.quantity end) as stock,
        sum(f.quantity * case when f.recorded_on > on_day - 7 then 3 when f.recorded_on > on_day - 14 then 2 else 1 end)
          filter (where f.kind = 'usage' and f.recorded_on between on_day - 29 and on_day) as used,
        coalesce(sum(f.quantity) filter (where f.kind = 'usage' and f.recorded_on = on_day), 0) as today,
        on_day - min(f.recorded_on) filter (where f.kind = 'usage' and f.recorded_on <= on_day) + 1 as days_known
      from public.feed_movements f where f.feed_item_id = i.id and f.deleted_at is null) m on true
      cross join lateral (select least(30, m.days_known) + least(14, m.days_known) + least(7, m.days_known) as days) c
    where i.farm_id = for_farm and i.deleted_at is null and i.stopped_on is null
  ), upkeep as (
    select i.*, r.last_done, r.stock, r.was_there,
      case when r.last_done is not null then r.last_done + i.every_days
        when i.every_days is not null or i.kind = 'washing' then i.first_due_on end as due_on
    from public.upkeep_items i cross join lateral (
      select max(u.done_on) filter (where u.kind = 'done') as last_done,
        coalesce(sum(case u.kind when 'purchase' then u.quantity when 'usage' then -u.quantity end), 0) as stock,
        count(*) filter (where u.kind in ('purchase', 'usage')) > 0 as was_there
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
      || case when cardinality(l.animals) = 1 then jsonb_build_object('sheep', l.animals[1]) else '{}' end
  from lambings l
  union all
  select 'feed', 'feed:' || f.id, null, case when f.stock <= 0 then 'empty' else 'low' end, f.was_there, null, null,
    jsonb_build_object('id', f.id, 'name', f.name) || case when f.stock > 0 then jsonb_build_object('days', f.days_left) else '{}' end
  from feeds f where f.stock <= 0 or f.days_left <= f.low_stock_days
  union all
  select 'supply', 'supply:' || u.id, null, case when u.stock <= 0 then 'empty' else 'low' end, u.essential and u.was_there, null, null,
    jsonb_build_object('id', u.id, 'name', u.name, 'left', greatest(u.stock, 0), 'unit', u.unit)
  from upkeep u where u.kind = 'supply' and (u.stock <= 0 or u.stock <= u.low_stock)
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
revoke all on function private.reminder_items(uuid, date, integer) from public, anon, authenticated, service_role;

commit;
