begin;

-- For whom a person was told.
--
-- A notification of a vaccination says of how many animals it is, and of one alone its number. For
-- which of them it had been written down was nowhere. The app took the last care of that product in
-- the whole farm for an answer: the day of one sheep was moved, another one was vaccinated, and
-- what had been said of the first one was called done.
--
-- From here on the row keeps the animals. It keeps every one of them, also those that were treated
-- since or whose day was moved: that it is done, the app says only where each of them has the care
-- that was asked for (src/features/notifications/notice-outcomes.ts). Of the rows that are there
-- nobody can tell any more for whom they were: they stay empty, and nothing is said of them.
--
-- No number of animals leaves the farm with this: what goes to a phone as a push is as it was.

-- Their ids, in their order, with a space between two. Of a care and of the lambings of a day alone.
alter table public.notifications add column animals text
  constraint notifications_animals_check check (animals ~ '^[0-9a-f-]{36}( [0-9a-f-]{36})*$');

-- Those of a row and those that are told of now, each once. A row that never knew them does not begin to.
create function private.with_animals(kept text, now text) returns text
language sql immutable set search_path = '' as $$
  select case when kept is null or now is null then kept else (
    select string_agg(distinct a.id, ' ' order by a.id) from unnest(string_to_array(kept, ' ') || string_to_array(now, ' ')) a(id)) end
$$;
revoke all on function private.with_animals(text, text) from public, anon, authenticated, service_role;

-- As in 0028, with the animals of what is asked for them.
create or replace function private.items_of(for_farm uuid, on_day date) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(i) - 'animals' || case when i.kind in ('care', 'lambing') then jsonb_build_object('animals', (
    select string_agg(a.id::text, ' ' order by a.id) from unnest(i.animals) a(id))) else '{}' end), '[]') from private.reminder_items(for_farm, on_day, 14) i
$$;

-- As in 0040, and the animals go along. A summary has none of them: it is made of what the lines say.
create or replace function private.things_to_tell(for_farm uuid, for_user uuid, on_day date, ahead boolean default true, items jsonb default null) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('kind', t.kind, 'category', private.notice_category(t.kind), 'key', t.item_key, 'stage', t.stage,
      'priority', t.priority, 'day', t.day, 'details', t.details) || case when t.animals is null then '{}' else jsonb_build_object('animals', t.animals) end
    order by array_position(array['critical', 'high', 'normal'], t.priority),
      array_position(array['open', 'urgent', 'empty', 'overdue', 'late', 'today', 'broken', 'low', 'soon', 'follow'], t.stage), t.day, t.item_key collate "C"), '[]')
  from private.people_to_tell(for_farm, for_user) w
    cross join lateral (
      select i.* from jsonb_to_recordset(coalesce(items, private.items_of(for_farm, on_day)))
        as i(kind text, item_key text, day date, state text, pressing boolean, person uuid, details jsonb, animals text)
      union all
      select 'payment', m.item_key, m.day, m.state, false, null, m.details, null from private.money_owed(for_farm, on_day) m where w.money and m.day <= on_day + 14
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

-- As in 0040, and the row keeps for whom it was.
create or replace function private.write_down(for_farm uuid, for_user uuid, things jsonb, whole boolean, at timestamptz) returns uuid[]
language sql set search_path = '' as $$
  with wanted as (
    select w.*, coalesce(cardinality(m.people) > 0, false) as turned, coalesce(for_user = any (m.people), false) as knows
    from jsonb_to_recordset(things) as w(kind text, category text, key text, stage text, priority text, day date, details jsonb, animals text)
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
        read_at = case when w.turned and w.priority = 'critical' and was.priority <> 'critical' then case when w.knows then coalesce(n.read_at, at) end else n.read_at end
    from wanted w, public.notifications was
    where was.id = n.id and n.farm_id = for_farm and n.user_id = for_user and n.resolved_at is null and n.item_key = w.key
      and (w.stage = n.stage or (not whole and w.priority <> 'critical' and (w.day is distinct from n.day or n.stage = 'follow')))
      and (n.details::jsonb, n.day, n.stage, n.priority, n.animals) is distinct from (w.details, w.day, w.stage, w.priority, private.with_animals(n.animals, w.animals))
    returning n.id, w.turned and not w.knows and w.priority = 'critical' and was.priority <> 'critical' as to_tell
  ), new as (
    insert into public.notifications (farm_id, user_id, kind, category, priority, item_key, stage, day, details, animals, created_at, read_at)
    select for_farm, for_user, w.kind, w.category, w.priority, w.key, w.stage, w.day, w.details::text, w.animals, at, case when w.knows then at end
    from wanted w where (whole or w.priority = 'critical')
      and not exists (select 1 from public.notifications n where n.farm_id = for_farm and n.user_id = for_user and n.resolved_at is null and n.item_key = w.key and n.stage = w.stage)
    on conflict do nothing
    returning id, priority, read_at
  )
  select coalesce(array_agg(t.id), '{}') from (
    select n.id from new n where n.priority = 'critical' and n.read_at is null union all select c.id from changed c where c.to_tell) t
$$;

commit;
