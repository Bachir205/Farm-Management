begin;

-- What asked for a notification.
--
-- A notification of a vaccination keeps its animals (0042), and the app looked on the card of each of
-- them for what was given after the event that had asked. Which event that was it had to guess: it took
-- the last one that named the day. The day of a sheep was moved, somebody entered an old vaccination that
-- had named the day of before as well, and the one of September, which had asked all along, counted as
-- the dose of December. "Done", of a dose that nobody gave.
--
-- From here on the row keeps, for each animal, the entry that asks: the event of its card with that next
-- day, or the mating that a lambing is expected of. That one alone says whether its day still stands, and
-- only what came after it can be the answer (src/features/notifications/notice-outcomes.ts). Of the rows
-- that are there nobody can tell any more what asked: they stay empty, and nothing is said of them.
--
-- As the animals, this leaves the farm with no push.

-- "animal/entry", in their order, with a space between two. A ewe that was mated twice for one day is there twice.
alter table public.notifications add column asked_by text
  constraint notifications_asked_by_check check (asked_by ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}( [0-9a-f-]{36}/[0-9a-f-]{36})*$');

-- What asks now, for each animal that is still asked for, and what asked last for the others. A row that
-- never knew it does not begin to.
create function private.with_entries(kept text, now text) returns text
language sql immutable set search_path = '' as $$
  select case when kept is null or now is null then kept else (
    select string_agg(e.one, ' ' order by e.one collate "C") from (
      select n.one from unnest(string_to_array(now, ' ')) n(one)
      union
      select k.one from unnest(string_to_array(kept, ' ')) k(one)
      where split_part(k.one, '/', 1) not in (select split_part(n.one, '/', 1) from unnest(string_to_array(now, ' ')) n(one))) e) end
$$;
revoke all on function private.with_entries(text, text) from public, anon, authenticated, service_role;

-- As in 0041, with the entry that asks for a care and for a lambing: one more column, so it is made anew.
drop function private.reminder_items(uuid, date, integer);
create function private.reminder_items(for_farm uuid, on_day date, ahead integer default 14)
returns table (kind text, item_key text, day date, state text, pressing boolean, person uuid, animals uuid[], asked_by text, details jsonb)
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
    -- The last event of each product, and before it whatever one that is to check has not settled. Where
    -- two of them name one day, it is asked by the one that is not to check.
    select g.*, row_number() over (partition by g.sheep_id, g.kind, g.product, g.next_due_on
      order by g.to_check, g.recorded_on desc, g.created_at desc, g.id desc) = 1 as asks
    from (
      select o.*, lower(o.title collate pg_catalog.pg_c_utf8) as product, count(*) filter (where not o.to_check) over (
        partition by o.sheep_id, o.kind, lower(o.title collate pg_catalog.pg_c_utf8)
        order by o.recorded_on desc, o.created_at desc, o.id desc) as settled
      from given o) g
    where g.settled = 0 or (g.settled = 1 and not g.to_check)
  ), care as (
    select l.kind, l.product, l.next_due_on, min(l.title collate "C") as title,
      array_agg(distinct l.sheep_id) as animals, min(l.tag_number) as tag,
      string_agg(concat_ws('/', l.sheep_id, l.id), ' ' order by l.sheep_id) filter (where l.asks) as asked_by
    from latest l where l.next_due_on <= on_day + ahead
    group by l.kind, l.product, l.next_due_on
  ), lambings as (
    -- A ewe carries where someone has said so of one of her matings of that day. The others may.
    select m.expected_lambing_on, array_agg(distinct m.ewe_id) as animals,
      count(distinct m.ewe_id) - count(distinct m.ewe_id) filter (where m.status = 'pregnant') as unconfirmed,
      array_agg(distinct s.tag_number collate "C" order by s.tag_number collate "C") as tags,
      string_agg(concat_ws('/', m.ewe_id, m.id), ' ' order by m.ewe_id, m.id) as asked_by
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
  select 'emergency', 'emergency:' || h.id, h.recorded_on, 'open', true, null::uuid, array[h.sheep_id], null::text,
    jsonb_build_object('id', h.id, 'care', h.kind, 'title', btrim(h.title), 'sheep', h.sheep_id, 'tag', s.tag_number)
  from public.sheep_health_records h join flock s on s.id = h.sheep_id
  where h.farm_id = for_farm and h.deleted_at is null and h.emergency = 'open'
  union all
  select 'care', 'care:' || c.kind || ':' || c.next_due_on || ':' || c.product, c.next_due_on, 'due', false, null, c.animals, c.asked_by,
    jsonb_build_object('care', c.kind, 'title', c.title, 'count', cardinality(c.animals))
      || case when cardinality(c.animals) = 1 then jsonb_build_object('sheep', c.animals[1], 'tag', c.tag) else '{}' end
  from care c
  union all
  select 'lambing', 'lambing:' || l.expected_lambing_on, l.expected_lambing_on, 'due', false, null, l.animals, l.asked_by,
    jsonb_build_object('count', cardinality(l.animals), 'tags', to_jsonb(l.tags[1:3]))
      || case when l.unconfirmed > 0 then jsonb_build_object('unconfirmed', l.unconfirmed) else '{}' end
      || case when cardinality(l.animals) = 1 then jsonb_build_object('sheep', l.animals[1]) else '{}' end
  from lambings l
  union all
  select 'feed', 'feed:' || f.id, null, case when f.stock <= 0 then 'empty' else 'low' end, f.was_there, null, null, null,
    jsonb_build_object('id', f.id, 'name', f.name) || case when f.stock > 0 then jsonb_build_object('days', f.days_left) else '{}' end
  from feeds f where f.stock <= 0 or f.days_left <= f.low_stock_days
  union all
  select 'supply', 'supply:' || u.id, null, case when u.stock <= 0 then 'empty' else 'low' end, u.essential and u.was_there, null, null, null,
    jsonb_build_object('id', u.id, 'name', u.name, 'left', greatest(u.stock, 0), 'unit', u.unit)
  from upkeep u where u.kind = 'supply' and u.stock is not null and not u.unplaced_in and (u.stock <= 0 or u.stock <= u.low_stock)
  union all
  -- What was done on that day is not asked for again on it, however near the next time is.
  select case u.kind when 'equipment' then 'service' else 'cleaning' end,
    case u.kind when 'equipment' then 'service:' else 'cleaning:' end || u.id || ':' || u.due_on, u.due_on, 'due', false, null, null, null,
    jsonb_build_object('id', u.id, 'name', u.name)
  from upkeep u where u.kind in ('equipment', 'cleaning') and u.due_on <= on_day + ahead and u.last_done is distinct from on_day
  union all
  -- A washing without a name of its own has the word of its group there.
  select 'washing', 'washing:' || u.id || ':' || u.due_on, u.due_on, 'due', false, null, w.animals, null,
    jsonb_build_object('id', u.id, 'group', u.flock_group, 'count', cardinality(w.animals))
      || case when u.name in ('all', 'ewes', 'rams', 'lambs', 'picked') then '{}' else jsonb_build_object('name', u.name) end
  from upkeep u join to_wash w on w.id = u.id
  union all
  -- The last of the problems and the repairs says whether a tool is to repair. A problem that
  -- cannot wait goes before what was noted after it, until the tool is repaired: someone else
  -- who notes the same breakdown can leave that out.
  select 'repair', 'repair:' || p.id, p.done_on, 'broken', p.urgent, null, null, null, jsonb_build_object('id', u.id, 'name', u.name)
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
    (select m.user_id from public.farm_members m where m.farm_id = t.farm_id and m.user_id = t.assigned_to and m.deleted_at is null), null, null,
    jsonb_build_object('id', t.id, 'title', t.title) || case when t.due_at is null then '{}' else jsonb_build_object('at', t.due_at) end
  from public.farm_tasks t
  where t.farm_id = for_farm and t.deleted_at is null and t.completed_at is null and t.due_on <= on_day + ahead
$$;
revoke all on function private.reminder_items(uuid, date, integer) from public, anon, authenticated, service_role;

-- As in 0042, and the entries go along with the animals. A summary has neither: it is made of what the lines say.
create or replace function private.things_to_tell(for_farm uuid, for_user uuid, on_day date, ahead boolean default true, items jsonb default null) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('kind', t.kind, 'category', private.notice_category(t.kind), 'key', t.item_key, 'stage', t.stage,
      'priority', t.priority, 'day', t.day, 'details', t.details) || case when t.animals is null then '{}' else jsonb_build_object('animals', t.animals, 'asked_by', t.asked_by) end
    order by array_position(array['critical', 'high', 'normal'], t.priority),
      array_position(array['open', 'urgent', 'empty', 'overdue', 'late', 'today', 'broken', 'low', 'soon', 'follow'], t.stage), t.day, t.item_key collate "C"), '[]')
  from private.people_to_tell(for_farm, for_user) w
    cross join lateral (
      select i.* from jsonb_to_recordset(coalesce(items, private.items_of(for_farm, on_day)))
        as i(kind text, item_key text, day date, state text, pressing boolean, person uuid, details jsonb, animals text, asked_by text)
      union all
      select 'payment', m.item_key, m.day, m.state, false, null, m.details, null, null from private.money_owed(for_farm, on_day) m where w.money and m.day <= on_day + 14
    ) i
    cross join lateral (select i.*, private.notice_stage(i.kind, i.state, i.day, on_day, i.pressing) as stage) s
    cross join lateral (select private.notice_priority(s.kind, s.stage, s.day, on_day, s.pressing) as priority) p
    cross join lateral (select s.*, case when p.priority = 'critical' and not w.urgent then 'high' else p.priority end as priority) t
  where (t.person is null or t.person = for_user) and case
    when t.priority = 'critical' then true
    when t.kind = 'emergency' then w.health
    when t.kind = 'care' then w.health and t.day <= on_day + case when ahead then w.health_days else 0 end
    when t.kind = 'lambing' then w.breeding and t.day <= on_day + case when ahead then w.breeding_days else 0 end
    when t.kind in ('feed', 'supply') then w.stocks
    when t.kind in ('cleaning', 'washing') then w.cleaning and t.day <= on_day + case when ahead then w.cleaning_days else 0 end
    when t.kind = 'service' then w.equipment and t.day <= on_day + case when ahead then w.equipment_days else 0 end
    when t.kind = 'repair' then w.equipment
    when t.kind = 'task' then w.tasks and t.day <= on_day + case when ahead then w.task_days else 0 end
    -- A day that nobody agreed on is told of on that day, and not before it.
    when t.kind = 'payment' then t.day <= on_day + case when ahead and t.stage <> 'follow' then w.money_days else 0 end
    else false end
$$;

-- As in 0042, and the row keeps what asked for it.
create or replace function private.write_down(for_farm uuid, for_user uuid, things jsonb, whole boolean, at timestamptz) returns uuid[]
language sql set search_path = '' as $$
  with wanted as (
    select w.*, coalesce(cardinality(m.people) > 0, false) as turned, coalesce(for_user = any (m.people), false) as knows
    from jsonb_to_recordset(things) as w(kind text, category text, key text, stage text, priority text, day date, details jsonb, animals text, asked_by text)
      left join lateral (select private.made_urgent(for_farm, (w.details ->> 'id')::uuid) as people) m on w.priority = 'critical'
  ), over as (
    update public.notifications n set resolved_at = at
    where n.farm_id = for_farm and n.user_id = for_user and n.resolved_at is null and n.kind not in ('summary', 'reminder', 'assigned', 'month')
      and not exists (select 1 from wanted w where w.key = n.item_key
        -- Between two summaries a day that has passed changes nothing yet: the next one says it.
        and (w.stage = n.stage or (not whole and w.stage in ('soon', 'today', 'late', 'overdue') and w.priority <> 'critical')))
    returning n.id
  ), changed as (
    update public.notifications n
      set details = w.details::text, day = w.day, stage = w.stage, priority = w.priority, animals = private.with_animals(n.animals, w.animals),
        asked_by = private.with_entries(n.asked_by, w.asked_by),
        read_at = case when w.turned and w.priority = 'critical' and was.priority <> 'critical' then case when w.knows then coalesce(n.read_at, at) end else n.read_at end
    from wanted w, public.notifications was
    where was.id = n.id and n.farm_id = for_farm and n.user_id = for_user and n.resolved_at is null and n.item_key = w.key
      and (w.stage = n.stage or (not whole and w.priority <> 'critical' and (w.day is distinct from n.day or n.stage = 'follow')))
      and (n.details::jsonb, n.day, n.stage, n.priority, n.animals, n.asked_by)
        is distinct from (w.details, w.day, w.stage, w.priority, private.with_animals(n.animals, w.animals), private.with_entries(n.asked_by, w.asked_by))
    returning n.id, w.turned and not w.knows and w.priority = 'critical' and was.priority <> 'critical' as to_tell
  ), new as (
    insert into public.notifications (farm_id, user_id, kind, category, priority, item_key, stage, day, details, animals, asked_by, created_at, read_at)
    select for_farm, for_user, w.kind, w.category, w.priority, w.key, w.stage, w.day, w.details::text, w.animals, w.asked_by, at, case when w.knows then at end
    from wanted w where (whole or w.priority = 'critical')
      and not exists (select 1 from public.notifications n where n.farm_id = for_farm and n.user_id = for_user and n.resolved_at is null and n.item_key = w.key and n.stage = w.stage)
    on conflict do nothing
    returning id, priority, read_at
  )
  select coalesce(array_agg(t.id), '{}') from (
    select n.id from new n where n.priority = 'critical' and n.read_at is null union all select c.id from changed c where c.to_tell) t
$$;

commit;
