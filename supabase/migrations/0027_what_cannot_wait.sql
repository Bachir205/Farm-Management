begin;

-- What the farm says of a thing, so that the right person is told of it in time: the
-- hour of a task, how long before, whether it comes back, who does it and whether it
-- matters; that an animal needs help now; that a breakdown cannot wait; that the farm
-- cannot do without a supply; and by which day a buyer is to pay the rest.
--
-- All of it is optional. What is there already says none of it, and neither does an app
-- of before this: its rows are as valid as they were.

-- The tasks ------------------------------------------------------------------------
-- An hour is the farm's own, as a day is: a text with no time zone, so that nobody's
-- phone moves it. `remind_before` is in minutes, before the hour of the task, or before
-- the hour of the person's morning summary when it has none.
--
-- A task that comes back is done like any other and stays among what was done. The next
-- one is a task of its own, so many days later (0029).
alter table public.farm_tasks
  add column due_at text constraint farm_tasks_due_at_check check (due_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  add column remind_before integer constraint farm_tasks_remind_before_check check (remind_before between 0 and 10080),
  add column repeat_days integer constraint farm_tasks_repeat_days_check check (repeat_days between 1 and 730),
  add column important boolean not null default false,
  -- Nobody in particular when it is empty. The account of someone who is deleted leaves the task to everyone.
  add column assigned_to uuid,
  add column assigned_by uuid,
  add constraint farm_tasks_assigned_fkey foreign key (farm_id, assigned_to)
    references public.farm_members (farm_id, user_id) on delete set null (assigned_to);
create index farm_tasks_assigned_idx on public.farm_tasks (farm_id, assigned_to) where assigned_to is not null;
-- The reminders that are still to come (see private.remind_of_tasks).
create index farm_tasks_remind_idx on public.farm_tasks (due_on) where remind_before is not null and completed_at is null and deleted_at is null;

-- The id of the task that comes after another one. It follows from the id of that one, so
-- that a phone without a connection shows the next task under the very id that the server
-- gives it, and two phones that finish the same task make one, not two (the phone has the
-- same in src/lib/sync/following.ts). The version says that it was worked out: 8,
-- where those that are drawn by chance have 4. The last twelve digits count.
create function private.following_id(id uuid) returns uuid
language sql immutable set search_path = '' as $$
  select (left(t, 14) || '8' || substr(t, 16, 9)
    || lpad(to_hex((('x' || right(t, 12))::bit(48)::bigint + 1) & 281474976710655), 12, '0'))::uuid
  from (select id::text as t) given
$$;

-- The day it is for: so many days after the day of the one before, as often as it takes to
-- be after the day that one was done.
create function private.following_day(due date, every integer, done date) returns date
language sql immutable set search_path = '' as $$
  select due + every * greatest(1, ceil((done - due + 1)::numeric / every)::integer)
$$;
revoke all on function private.following_id(uuid), private.following_day(date, integer, date) from public, anon, authenticated, service_role;

-- As in 0024, with whoever gave the task to someone: the server writes it, from the
-- account, whatever the phone says. A task that comes back by itself (0029) stays given by
-- whoever gave the first one: the trigger that makes it says who.
create or replace function private.sign_work() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'farm_tasks' then
    if new.completed_at is null then
      new.completed_by := null;
    elsif tg_op = 'INSERT' or new.completed_at is distinct from old.completed_at then
      new.completed_by := auth.uid();
    else
      new.completed_by := old.completed_by;
    end if;
    if new.assigned_to is null then
      new.assigned_by := null;
    elsif tg_op = 'UPDATE' and new.assigned_to is not distinct from old.assigned_to then
      new.assigned_by := old.assigned_by;
    elsif tg_op = 'UPDATE' or pg_trigger_depth() = 1 then
      new.assigned_by := auth.uid();
    end if;
  elsif tg_table_name = 'farm_task_animals' then
    if new.done_at is null then
      new.done_by := null;
    elsif tg_op = 'INSERT' or new.done_at is distinct from old.done_at then
      new.done_by := auth.uid();
    else
      new.done_by := old.done_by;
    end if;
  elsif tg_op = 'INSERT' then
    new.done_by := auth.uid();
  else
    new.done_by := old.done_by;
  end if;
  return new;
end $$;

-- What cannot wait -------------------------------------------------------------------
-- An animal in danger is an event of its health like the others, with what is wrong as
-- its title: 'open' until someone says that it is over. It stays on the card then.
alter table public.sheep_health_records
  add column emergency text constraint sheep_health_records_emergency_check check (emergency in ('open', 'over'));
create index sheep_health_records_emergency_idx on public.sheep_health_records (farm_id) where emergency = 'open' and deleted_at is null;
-- A breakdown that stops the farm, until the tool is repaired. It says nothing of any other record.
alter table public.upkeep_records add column urgent boolean not null default false;
-- A supply that the farm cannot do without.
alter table public.upkeep_items add column essential boolean not null default false;
-- The terms of a sale can say by which day the rest is to be paid: "due": "2027-01-15" (0025).
-- An app that knows this always says it, also when there is none: "due": null.
alter table public.sheep_prices add constraint sheep_prices_sale_due_check check (
  sale_terms is null or sale_terms::jsonb ->> 'due' is null
  or (sale_terms::jsonb ->> 'due' ~ '^\d{4}-\d{2}-\d{2}$' and (sale_terms::jsonb ->> 'due')::date is not null));

-- An app of before does not know that day, and leaves it out of the terms that it corrects.
-- It stays: from the terms as they were, or from those of the sale that this one took the
-- place of, when it is the day of the sale that was corrected (0015). Not when the animal
-- was sold after it: the rest cannot have been due before.
create function private.keep_due() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  debt text := new.sale_terms::jsonb ->> 'id';
  due text;
begin
  if old.sale_terms::jsonb ->> 'id' = debt then
    due := old.sale_terms::jsonb ->> 'due';
  else
    select w.sale_terms::jsonb ->> 'due' into due from private.withdrawn_sales w
    where w.farm_id = new.farm_id and w.sheep_id = new.sheep_id and w.sale_terms::jsonb ->> 'id' = debt
    order by w.withdrawn_at desc limit 1;
  end if;
  if due >= (select s.sale_date::text from public.sheep s where s.id = new.sheep_id and s.farm_id = new.farm_id) then
    -- As the app writes it.
    new.sale_terms := regexp_replace(new.sale_terms, '}\s*$', ',"due":"' || due || '"}');
  end if;
  return new;
end $$;
revoke all on function private.keep_due() from public, anon, authenticated, service_role;
create trigger keep_due before update of sale_terms on public.sheep_prices for each row
  when (new.sale_terms is not null and not new.sale_terms::jsonb ? 'due') execute function private.keep_due();

-- What a farm has to see to, as in 0026, with what is said of it above:
--   pressing  what cannot wait: an emergency, an urgent breakdown, a supply the farm
--             cannot do without, a feed; and a task that matters. A stock that was
--             never there, as nothing was noted of it, has not run out.
--   person    whom a task is for. Nobody in particular when it is empty.
-- And one more kind, `emergency`, whose state is `open` since `day`.
drop function private.reminder_items(uuid, date, integer);
create function private.reminder_items(for_farm uuid, on_day date, ahead integer default 14)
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
    -- Whole days, in one division: the usage of the last thirty days, or since the first
    -- feeding when that is later, by the days it was counted over.
    select i.id, i.name, i.low_stock_days, coalesce(m.stock, 0) as stock, m.stock is not null as was_there,
      case when m.used > 0 then div(m.stock * least(30, on_day - m.first_used + 1), m.used) end as days_left
    from public.feed_items i left join lateral (
      select sum(case when f.kind = 'purchase' then f.quantity else -f.quantity end) as stock,
        sum(f.quantity) filter (where f.kind = 'usage' and f.recorded_on between on_day - 29 and on_day) as used,
        min(f.recorded_on) filter (where f.kind = 'usage' and f.recorded_on <= on_day) as first_used
      from public.feed_movements f where f.feed_item_id = i.id and f.deleted_at is null) m on true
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
