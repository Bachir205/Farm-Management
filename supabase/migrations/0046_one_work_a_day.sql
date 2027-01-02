begin;

-- One work on one day.
--
-- What somebody plans from an entry of the upkeep is a task (0044), and the entry comes back by itself
-- beside it. That the two are not for one day was seen to as the task was entered. But their days can meet
-- later: the shelter that was cleaned every week is cleaned every two days from now on, which makes it the
-- day that somebody had planned it for already. It was to clean twice then, and the farm was reminded of both.
--
-- From here on they are one as long as their days are the same. It is the task that stands for it, with what was
-- written on it, its hour, its reminder and whoever does it, and the entry says nothing beside it. Nothing of that
-- is written down: it follows from the two days, whoever changes either of them and in whatever order the
-- phones come back. When the days are two again, there are two again.
--
--   done as the app does it     the task is done, and the entry has a record of that day, under the id of that press
--   done by an app of before    the task alone. The day it was for is over for the entry all the same (turn_of)
--   noted of the entry alone    by somebody who had not heard of the task: the farm ends it by that record (end_plan, was_done)
--
-- A task for another day leaves the entry as it is: it was cleaned once more.

alter table public.farm_tasks
  -- The last day on which the work was done, as far as whoever planned it knew: empty where they knew of none. Said as it is
  -- planned, and never again. What was noted up to that day does not end what somebody plans once more.
  add column planned_after date,
  add constraint farm_tasks_planned_after_check check (planned_after is null or planned_item_id is not null);
create index farm_tasks_planned_idx on public.farm_tasks (planned_item_id, due_on) where planned_item_id is not null;

-- Where a cleaning or a service stands: the last day it was done, and the day it is due next. That is so many
-- days after the last of its records, `done`, unless what was planned for that very day is done, with no record of
-- its own. Then it was done on the day somebody said so, where they are, and the next time is counted from there:
-- never the day that is over, also where it was done on the day of the time before. The app has the same rule
-- (src/features/farm/upkeep/planned-work.ts). With `before` it is where the entry stood before that day.
create function private.turn_of(for_farm uuid, entry uuid, done date, every integer, first_day date, before date default 'infinity')
returns table (last_done date, due_on date) language sql stable set search_path = '' as $$
  with recursive plans as (
    select p.due_on, max(p.done_on) as done_on from (
      select t.due_on, (t.completed_at at time zone coalesce(
        (select w.zone from private.people_to_tell(for_farm, t.completed_by) w where w.user_id = t.completed_by), 'UTC'))::date as done_on
      from public.farm_tasks t
      where t.farm_id = for_farm and t.planned_item_id = entry and t.planned_act = 'done' and t.completed_at is not null and t.deleted_at is null
        and t.due_on > coalesce(done, '-infinity') and not exists (
          select 1 from public.upkeep_records r where r.item_id = entry and r.kind = 'done' and r.deleted_at is null
            and (r.id = t.note_id or position(r.id::text in t.also_noted) > 0))) p
    where p.done_on < before
    group by p.due_on
  ), turns as (
    select done as last_done, coalesce(done + every, first_day) as due_on
    union all
    select w.done_on, case when w.done_on + every > n.due_on then w.done_on + every else n.due_on + every end
    from turns n join plans p on p.due_on = n.due_on cross join lateral (select greatest(n.last_done, p.done_on) as done_on) w
  )
  select n.last_done, n.due_on from turns n order by n.due_on desc limit 1
$$;

-- The day of the turn that a record ended: the one that there was before its own day, whenever it was noted and by whichever
-- clock. Empty for a cleaning nearer to the time before than to the next one: that ends none (isOfTurn in the app).
create function private.turn_ended(record uuid) returns date
language sql stable set search_path = '' as $$
  select t.due_on
  from public.upkeep_records r join public.upkeep_items i on i.id = r.item_id and i.farm_id = r.farm_id
    cross join lateral (select max(b.done_on) as done from public.upkeep_records b
      where b.item_id = r.item_id and b.kind = 'done' and b.deleted_at is null and b.done_on < r.done_on) b
    cross join lateral private.turn_of(r.farm_id, i.id, b.done, i.every_days, i.first_due_on, r.done_on) t
  where r.id = record and r.kind = 'done' and i.kind in ('equipment', 'cleaning') and i.every_days is not null
    and (r.done_on - coalesce(t.last_done, t.due_on - i.every_days)) * 2 >= i.every_days
$$;

-- Whether a task is done by nothing but records that are gone, and not planned anew for its day: then it is to do again.
create function private.is_undone(task public.farm_tasks) returns boolean
language sql stable set search_path = '' as $$
  select task.completed_at is not null and task.deleted_at is null and not exists (
      select 1 from unnest(private.notes_of(task.completed_by, task.note_id, task.also_noted)) n(press)
      where not exists (select 1 from public.upkeep_records r where r.id::text = split_part(n.press, '/', 2) and r.deleted_at is not null))
    and not exists (select 1 from public.farm_tasks o where o.farm_id = task.farm_id and o.planned_item_id = task.planned_item_id
      and o.planned_act = task.planned_act and o.due_on = task.due_on and o.completed_at is null and o.deleted_at is null)
$$;

-- Whoever notes the work need not have heard that somebody planned it for that day, and whoever plans it need not have heard
-- that it is done: no phone could say that the task is over. The farm says so, whichever of the two comes first, as the app
-- does where it knows of both: by that record. Where somebody had done the task already, the record says the same of it. What
-- was written on the task stays on it.
create function private.end_plan() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  turn constant date := private.turn_ended(new.id);
begin
  if turn is not null then
    -- Whoever comes second waits here for the first one, as in planned_once.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(concat_ws(' ', new.farm_id, new.item_id, 'done', turn), 0));
  end if;
  if new.deleted_at is not null then
    -- It was not so, says somebody who need not know of the task. Where somebody else says that it is done it stays, as
    -- every task does (0033).
    update public.farm_tasks t set completed_at = null, my_word = 'all'
    where t.farm_id = new.farm_id and t.planned_item_id = new.item_id and t.planned_act = 'done' and private.is_undone(t);
    update public.farm_tasks t set my_word = 'back ' || new.id
    where t.farm_id = new.farm_id and t.planned_item_id = new.item_id and t.planned_act = 'done' and t.completed_at is not null and t.deleted_at is null
      and t.also_noted is not null and new.id::text = any (string_to_array(translate(concat_ws(' ', t.note_id, t.also_noted), '/', ' '), ' '));
    return null;
  end if;
  update public.farm_tasks t set completed_at = coalesce(t.completed_at, new.created_at),
    note_id = case when t.completed_at is null then new.id else t.note_id end, my_word = case when t.completed_at is not null then 'also ' || new.id end
  where t.farm_id = new.farm_id and t.planned_item_id = new.item_id and t.planned_act = 'done' and t.due_on = turn and t.deleted_at is null
    and new.done_on > coalesce(t.planned_after, '-infinity')
    and t.note_id is distinct from new.id and position(new.id::text in coalesce(t.also_noted, '')) = 0;
  return null;
end $$;

create function private.was_done() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  by_then record;
begin
  -- Anybody who is not of the farm is refused by the rules of the table.
  if auth.uid() is not null and not private.is_farm_member(new.farm_id) then
    return new;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(concat_ws(' ', new.farm_id, new.planned_item_id, 'done', new.due_on), 0));
  for by_then in select r.id, r.done_by, r.created_at from public.upkeep_records r
      where r.farm_id = new.farm_id and r.item_id = new.planned_item_id and r.kind = 'done' and r.deleted_at is null and r.id is distinct from new.note_id
        and r.done_on > coalesce(new.planned_after, '-infinity') and private.turn_ended(r.id) = new.due_on order by r.created_at, r.id loop
    if new.completed_at is null then
      new.completed_at := by_then.created_at;
      new.completed_by := by_then.done_by;
      new.note_id := by_then.id;
    else
      new.also_noted := concat_ws(' ', new.also_noted, concat(by_then.done_by, '/', by_then.id));
    end if;
  end loop;
  return new;
end $$;
-- Somebody takes their word back, and the one that is left is of a record that is gone.
create function private.not_done() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if private.is_undone(new) then
    update public.farm_tasks t set completed_at = null, my_word = 'all' where t.id = new.id;
  end if;
  return null;
end $$;
revoke all on function private.turn_of(uuid, uuid, date, integer, date, date), private.turn_ended(uuid), private.is_undone(public.farm_tasks),
  private.end_plan(), private.was_done(), private.not_done() from public, anon, authenticated, service_role;
create trigger end_plan after insert on public.upkeep_records
  for each row when (new.kind = 'done' and new.deleted_at is null) execute function private.end_plan();
create trigger end_plan_or_not after update of deleted_at on public.upkeep_records
  for each row when (new.kind = 'done' and (old.deleted_at is null) <> (new.deleted_at is null)) execute function private.end_plan();
-- After "sign_work", which says who did it, and "to_do_once", which puts one that is to do on that day already away.
create trigger was_done before insert on public.farm_tasks
  for each row when (new.planned_act = 'done' and new.deleted_at is null) execute function private.was_done();
create trigger not_done after update on public.farm_tasks
  for each row when (new.planned_act = 'done' and new.completed_at is not null and (new.note_id, new.also_noted) is distinct from (old.note_id, old.also_noted))
  execute function private.not_done();

-- As in 0045, with one line for what is of one day.
create or replace function private.reminder_items(for_farm uuid, on_day date, ahead integer default 14)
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
    -- Of a cleaning and a service, with what was planned of them (see turn_of).
    select i.*, greatest(r.last_done, t.last_done) as last_done, l.left_now as stock, l.was_there, l.unplaced_in,
      case when i.kind in ('equipment', 'cleaning') then t.due_on when r.last_done is not null then r.last_done + i.every_days
        when i.every_days is not null or i.kind = 'washing' then i.first_due_on end as due_on
    from public.upkeep_items i cross join lateral (
      select max(u.done_on) filter (where u.kind = 'done') as last_done
      from public.upkeep_records u where u.item_id = i.id and u.deleted_at is null) r
      left join lateral private.stock_left(i.id) l on i.kind = 'supply'
      left join lateral private.turn_of(for_farm, i.id, r.last_done, i.every_days, i.first_due_on) t on i.kind in ('equipment', 'cleaning') and i.every_days is not null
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
  -- What was done on that day is not asked for again on it, however near the next time is. Nor is
  -- what somebody planned for that very day: the task asks for it, further down.
  select case u.kind when 'equipment' then 'service' else 'cleaning' end,
    case u.kind when 'equipment' then 'service:' else 'cleaning:' end || u.id || ':' || u.due_on, u.due_on, 'due', false, null, null, null,
    jsonb_build_object('id', u.id, 'name', u.name)
  from upkeep u where u.kind in ('equipment', 'cleaning') and u.due_on <= on_day + ahead and u.last_done is distinct from on_day and not exists (
    select 1 from public.farm_tasks p where p.farm_id = for_farm and p.planned_item_id = u.id and p.planned_act = 'done' and p.due_on = u.due_on
      and p.completed_at is null and p.deleted_at is null)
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
  -- One that was planned for the day on which its entry comes back by itself stands for both: it says
  -- which cleaning or which service it is as well, and weighs as much as that one.
  select 'task', 'task:' || t.id || ':' || t.due_on, t.due_on, 'due', t.important or u.kind is not distinct from 'equipment',
    -- Someone who has left the farm does nothing there any more: their tasks are everyone's.
    (select m.user_id from public.farm_members m where m.farm_id = t.farm_id and m.user_id = t.assigned_to and m.deleted_at is null), null, null,
    jsonb_build_object('id', t.id, 'title', t.title) || case when t.due_at is null then '{}' else jsonb_build_object('at', t.due_at) end
      || case when u.id is null then '{}' else jsonb_build_object('also', case u.kind when 'equipment' then 'service' else 'cleaning' end, 'entry', u.id) end
  from public.farm_tasks t
    left join upkeep u on u.id = t.planned_item_id and t.planned_act = 'done' and u.kind in ('equipment', 'cleaning') and u.due_on = t.due_on
  where t.farm_id = for_farm and t.deleted_at is null and t.completed_at is null and t.due_on <= on_day + ahead
$$;

-- As in 0045, and nobody hears less of a cleaning or of a service because somebody planned it too.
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
    -- Of one that is a cleaning or a service as well, whoever wants to hear of either is told, and as many days before.
    when t.kind = 'task' then (w.tasks and t.day <= on_day + case when ahead then w.task_days else 0 end)
      or (t.details ->> 'also' = 'cleaning' and w.cleaning and t.day <= on_day + case when ahead then w.cleaning_days else 0 end)
      or (t.details ->> 'also' = 'service' and w.equipment and t.day <= on_day + case when ahead then w.equipment_days else 0 end)
    -- A day that nobody agreed on is told of on that day, and not before it.
    when t.kind = 'payment' then t.day <= on_day + case when ahead and t.stage <> 'follow' then w.money_days else 0 end
    else false end
$$;

-- As in 0026: the summary of the apps of before counts a cleaning and a service that are planned as a task as what they are.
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
      count(distinct i.item_key) filter (where (i.kind in ('cleaning', 'washing') or i.details ->> 'also' = 'cleaning') and i.days_left <= 0) as cleaning,
      count(distinct coalesce(i.details ->> 'entry', i.details ->> 'id'))
        filter (where i.kind = 'repair' or ((i.kind = 'service' or i.details ->> 'also' = 'service') and i.days_left <= 3)) as equipment
    from items i left join lateral unnest(i.animals) a(animal) on true
    group by i.farm_id
  )
  select p.id, p.token, p.language, p.name, t.care, t.births, t.feed, t.cleaning, t.equipment
  from recipients p join totals t using (farm_id)
  where t.care + t.births + t.feed + t.cleaning + t.equipment > 0 order by p.id
$$;

commit;
