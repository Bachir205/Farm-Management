begin;

-- What a farm has to see to, by the rules of the app.
--
-- The morning summary counted by a question of its own (0010, last in 0024), and the
-- phone by another one. They did not always say the same: a purchase dated by a phone
-- that is a few hours ahead was not counted here, a usage a day rounded to the hundredth
-- took a day off a stock that lasts exactly so long, and a service was asked for again on
-- the day it was done. Here is one list, which the phone works out in the same way from
-- its own rows (src/features/notifications/reminder-items.ts). The tests compare the two
-- on farms made at random.
--
-- Nothing is stored and no row changes.

-- One line for each thing, with a key that stays the same for as long as it is the same
-- thing: a care for all the animals it is due for on one day, the lambings expected on
-- one day, a feed, a supply, a cleaning, a washing or a service that is due, a tool to
-- repair, a task. `on_day` is the day it is asked for, and nothing is listed that is due
-- more than `ahead` days after it.
--
--   state    due       on `day`
--            low       a feed that runs out within the days of its warning, or a supply
--                      that is down to the quantity the farm gave
--            empty     nothing is left of it
--            broken    since `day`
--   animals  those it is about: due for the care, expected to lamb, left to wash
create function private.reminder_items(for_farm uuid, on_day date, ahead integer default 14)
returns table (kind text, item_key text, day date, state text, animals uuid[], details jsonb)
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
    -- Whole days, in one division: the usage of the last thirty days, or since the first
    -- feeding when that is later, by the days it was counted over.
    select i.id, i.name, i.low_stock_days, coalesce(m.stock, 0) as stock,
      case when m.used > 0 then div(m.stock * least(30, on_day - m.first_used + 1), m.used) end as days_left
    from public.feed_items i left join lateral (
      select sum(case when f.kind = 'purchase' then f.quantity else -f.quantity end) as stock,
        sum(f.quantity) filter (where f.kind = 'usage' and f.recorded_on between on_day - 29 and on_day) as used,
        min(f.recorded_on) filter (where f.kind = 'usage' and f.recorded_on <= on_day) as first_used
      from public.feed_movements f where f.feed_item_id = i.id and f.deleted_at is null) m on true
    where i.farm_id = for_farm and i.deleted_at is null and i.stopped_on is null
  ), upkeep as (
    select i.*, r.last_done, r.stock,
      case when r.last_done is not null then r.last_done + i.every_days
        when i.every_days is not null or i.kind = 'washing' then i.first_due_on end as due_on
    from public.upkeep_items i cross join lateral (
      select max(u.done_on) filter (where u.kind = 'done') as last_done,
        coalesce(sum(case u.kind when 'purchase' then u.quantity when 'usage' then -u.quantity end), 0) as stock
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
  select 'care', 'care:' || c.kind || ':' || c.next_due_on || ':' || c.product, c.next_due_on, 'due', c.animals,
    jsonb_build_object('care', c.kind, 'title', c.title, 'count', cardinality(c.animals))
      || case when cardinality(c.animals) = 1 then jsonb_build_object('sheep', c.animals[1], 'tag', c.tag) else '{}' end
  from care c
  union all
  select 'lambing', 'lambing:' || l.expected_lambing_on, l.expected_lambing_on, 'due', l.animals,
    jsonb_build_object('count', cardinality(l.animals), 'tags', to_jsonb(l.tags[1:3]))
      || case when cardinality(l.animals) = 1 then jsonb_build_object('sheep', l.animals[1]) else '{}' end
  from lambings l
  union all
  select 'feed', 'feed:' || f.id, null, case when f.stock <= 0 then 'empty' else 'low' end, null,
    jsonb_build_object('id', f.id, 'name', f.name) || case when f.stock > 0 then jsonb_build_object('days', f.days_left) else '{}' end
  from feeds f where f.stock <= 0 or f.days_left <= f.low_stock_days
  union all
  select 'supply', 'supply:' || u.id, null, case when u.stock <= 0 then 'empty' else 'low' end, null,
    jsonb_build_object('id', u.id, 'name', u.name, 'left', greatest(u.stock, 0), 'unit', u.unit)
  from upkeep u where u.kind = 'supply' and (u.stock <= 0 or u.stock <= u.low_stock)
  union all
  -- What was done on that day is not asked for again on it, however near the next time is.
  select case u.kind when 'equipment' then 'service' else 'cleaning' end,
    case u.kind when 'equipment' then 'service:' else 'cleaning:' end || u.id || ':' || u.due_on, u.due_on, 'due', null,
    jsonb_build_object('id', u.id, 'name', u.name)
  from upkeep u where u.kind in ('equipment', 'cleaning') and u.due_on <= on_day + ahead and u.last_done is distinct from on_day
  union all
  -- A washing without a name of its own has the word of its group there.
  select 'washing', 'washing:' || u.id || ':' || u.due_on, u.due_on, 'due', w.animals,
    jsonb_build_object('id', u.id, 'group', u.flock_group, 'count', cardinality(w.animals))
      || case when u.name in ('all', 'ewes', 'rams', 'lambs', 'picked') then '{}' else jsonb_build_object('name', u.name) end
  from upkeep u join to_wash w on w.id = u.id
  union all
  -- The last of the problems and the repairs says whether a tool is to repair.
  select 'repair', 'repair:' || p.id, p.done_on, 'broken', null, jsonb_build_object('id', u.id, 'name', u.name)
  from upkeep u cross join lateral (
    select r.id, r.kind, r.done_on from public.upkeep_records r
    where r.item_id = u.id and r.deleted_at is null and r.kind in ('problem', 'repair')
    order by r.done_on desc, r.created_at desc, r.id desc limit 1) p
  where u.kind = 'equipment' and p.kind = 'problem'
  union all
  select 'task', 'task:' || t.id || ':' || t.due_on, t.due_on, 'due', null, jsonb_build_object('id', t.id, 'title', t.title)
  from public.farm_tasks t
  where t.farm_id = for_farm and t.deleted_at is null and t.completed_at is null and t.due_on <= on_day + ahead
$$;
revoke all on function private.reminder_items(uuid, date, integer) from public, anon, authenticated, service_role;

-- The morning summary, counted from that list. The days before are those it always had:
-- three for a care and a service, seven for a lambing, none for a cleaning. An animal
-- counts once for a product, also when an older event is still open beside one that is to
-- check, and a tool once when it is to repair and to service.
create or replace function public.daily_reminders()
returns table (registration uuid, token text, language text, farm_name text, care bigint, births bigint, feed bigint, cleaning bigint, equipment bigint)
language sql stable security definer set search_path = '' as $$
  with recipients as (
    select p.*, f.name from public.push_tokens p
    join public.farms f on f.id = p.farm_id and f.deleted_at is null
    join public.farm_members m on m.farm_id = p.farm_id and m.user_id = p.user_id and m.deleted_at is null
  ), items as (
    select r.farm_id, i.*, i.day - current_date as days_left
    from (select distinct farm_id from recipients) r cross join lateral private.reminder_items(r.farm_id, current_date, 7) i
  ), totals as (
    select i.farm_id,
      count(distinct (a.animal, i.details ->> 'care', lower(i.details ->> 'title' collate pg_catalog.pg_c_utf8)))
        filter (where i.kind = 'care' and i.days_left <= 3) as care,
      count(distinct (i.item_key, a.animal)) filter (where i.kind = 'lambing') as births,
      count(distinct i.item_key) filter (where i.kind in ('feed', 'supply')) as feed,
      count(distinct i.item_key) filter (where i.kind in ('cleaning', 'washing') and i.days_left <= 0) as cleaning,
      count(distinct i.details ->> 'id') filter (where i.kind = 'repair' or (i.kind = 'service' and i.days_left <= 3)) as equipment
    from items i left join lateral unnest(i.animals) a(animal) on true
    group by i.farm_id
  )
  select p.id, p.token, p.language, p.name, t.care, t.births, t.feed, t.cleaning, t.equipment
  from recipients p join totals t using (farm_id)
  where t.care + t.births + t.feed + t.cleaning + t.equipment > 0 order by p.id
$$;

commit;
