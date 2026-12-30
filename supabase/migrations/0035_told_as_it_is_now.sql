begin;

-- What people are told is true at the moment it goes out.
--
-- A summary was written down once. What was done, put right or no longer wanted after that,
-- while it waited for the end of somebody's quiet hours, was still in it. And whoever had
-- touched a feed in the same minute in which somebody else emptied it was taken for the one
-- who knows: a new name for the hay kept the word that it is out from its owner.
--
-- From here on each person that something waits for is looked at once more before it goes
-- (private.check_again), and only the one whose change made a thing urgent is taken to know
-- of it. What a person was told keeps up with the day, the weight and the words of the thing.
--
-- The function on the edge is handed the same columns as before. What a buyer owes stands
-- beside the lines of a summary now, for an owner who wants to read it on a locked phone:
-- a function of before this reads over it.

-- Whose change it was ----------------------------------------------------------------------
-- True where this very change made its thing urgent, false where it ended that, and nothing
-- where it did neither: a name, a day, a feeding of which there was enough.
alter table private.farm_changes add column urgent boolean;

create function private.turned_urgent(source text, before jsonb, after jsonb) returns boolean
language plpgsql stable set search_path = '' as $$
declare
  thing constant uuid := (after ->> case source when 'feed_movements' then 'feed_item_id' when 'upkeep_records' then 'item_id' else 'id' end)::uuid;
  -- In use before, and after: neither removed nor stopped.
  was_there constant boolean := coalesce(before ->> 'deleted_at' is null and before ->> 'stopped_on' is null and before is not null, false);
  is_there constant boolean := after ->> 'deleted_at' is null and after ->> 'stopped_on' is null;
  is_stock constant boolean := source = 'feed_movements' or source = 'feed_items'
    or (source = 'upkeep_records' and after ->> 'kind' in ('purchase', 'usage')) or (source = 'upkeep_items' and after ->> 'kind' = 'supply');
  -- What is left now, of how many entries, and what this one row adds to both.
  stock numeric;
  entries bigint;
  added numeric := 0;
  counted integer := 0;
  was boolean;
  is_now boolean;
begin
  if source = 'sheep_health_records' then
    was := was_there and before ->> 'emergency' is not distinct from 'open';
    is_now := is_there and after ->> 'emergency' is not distinct from 'open';
  elsif is_stock then
    if source in ('feed_movements', 'feed_items') then
      select coalesce(sum(case when m.kind = 'purchase' then m.quantity else -m.quantity end), 0), count(*) into stock, entries
      from public.feed_movements m where m.feed_item_id = thing and m.deleted_at is null;
    elsif source = 'upkeep_items' or exists (select 1 from public.upkeep_items i where i.id = thing and i.essential) then
      select coalesce(sum(case when r.kind = 'purchase' then r.quantity else -r.quantity end), 0), count(*) into stock, entries
      from public.upkeep_records r where r.item_id = thing and r.deleted_at is null and r.kind in ('purchase', 'usage');
    else
      return null;
    end if;
    if source in ('feed_movements', 'upkeep_records') then
      select coalesce(sum(s.sign * case when s.row ->> 'kind' = 'purchase' then 1 else -1 end * (s.row ->> 'quantity')::numeric), 0), coalesce(sum(s.sign), 0)
        into added, counted
      from (values (1, after), (-1, before)) as s (sign, row) where s.row is not null and s.row ->> 'deleted_at' is null;
    end if;
    is_now := entries > 0 and stock <= 0;
    was := entries - counted > 0 and stock - added <= 0;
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

create or replace function private.note_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.farm_changes (farm_id, subject, actor, urgent) values (new.farm_id, (to_jsonb(new) ->> tg_argv[0])::uuid, auth.uid(),
    private.turned_urgent(tg_table_name, case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new)));
  return null;
exception when others then
  raise warning 'A change was not noted for the notifications: %', sqlerrm;
  return null;
end $$;

-- Who made a thing urgent in the changes that nobody was told of yet. Nobody, when it was
-- put right after that: then it is another one who has made it so once more.
create function private.made_urgent(for_farm uuid, thing uuid) returns uuid[]
language sql stable set search_path = '' as $$
  select coalesce(array_agg(c.actor), '{}') from private.farm_changes c
  where c.farm_id = for_farm and c.subject = thing and c.urgent
    and not exists (select 1 from private.farm_changes l where l.farm_id = c.farm_id and l.subject = c.subject and l.id > c.id and not l.urgent)
$$;

-- Writing it down ------------------------------------------------------------------------------
-- As in 0028, with two differences. Of what is urgent, whoever made it so has read it, and
-- nobody else has. And what is there already keeps up: its day, which can be corrected, its
-- weight, its stage where the day was corrected, and its words. Something that was told
-- with the rest and has become urgent since is told as such, like something new.
create or replace function private.write_down(for_farm uuid, for_user uuid, things jsonb, whole boolean, at timestamptz) returns uuid[]
language sql set search_path = '' as $$
  with wanted as (
    select w.*, coalesce(cardinality(m.people) > 0, false) as turned, coalesce(for_user = any (m.people), false) as knows
    from jsonb_to_recordset(things) as w(kind text, category text, key text, stage text, priority text, day date, details jsonb)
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
      set details = w.details::text, day = w.day, stage = w.stage, priority = w.priority,
        read_at = case when w.turned and w.priority = 'critical' and was.priority <> 'critical' then case when w.knows then coalesce(n.read_at, at) end else n.read_at end
    from wanted w, public.notifications was
    where was.id = n.id and n.farm_id = for_farm and n.user_id = for_user and n.resolved_at is null and n.item_key = w.key
      and (w.stage = n.stage or (not whole and w.priority <> 'critical' and w.day is distinct from n.day))
      and (n.details::jsonb, n.day, n.stage, n.priority) is distinct from (w.details, w.day, w.stage, w.priority)
    returning n.id, w.turned and not w.knows and w.priority = 'critical' and was.priority <> 'critical' as to_tell
  ), new as (
    insert into public.notifications (farm_id, user_id, kind, category, priority, item_key, stage, day, details, created_at, read_at)
    select for_farm, for_user, w.kind, w.category, w.priority, w.key, w.stage, w.day, w.details::text, at, case when w.knows then at end
    from wanted w where (whole or w.priority = 'critical')
      and not exists (select 1 from public.notifications n where n.farm_id = for_farm and n.user_id = for_user and n.resolved_at is null and n.item_key = w.key and n.stage = w.stage)
    on conflict do nothing
    returning id, priority, read_at
  )
  select coalesce(array_agg(t.id), '{}') from (
    select n.id from new n where n.priority = 'critical' and n.read_at is null union all select c.id from changed c where c.to_tell) t
$$;

-- What a summary holds: how many things, and the first of them, each under its key.
create function private.summary_of(this_slot text, things jsonb) returns text
language sql immutable set search_path = '' as $$
  select jsonb_build_object('slot', this_slot, 'count', jsonb_array_length(things), 'lines', (
    select jsonb_agg(jsonb_build_object('kind', l.line -> 'kind', 'key', l.line -> 'key', 'stage', l.line -> 'stage', 'priority', l.line -> 'priority',
      'day', l.line -> 'day', 'details', l.line -> 'details') order by l.place)
    from jsonb_array_elements(things) with ordinality l(line, place) where l.place <= 4))::text
$$;

-- Notifications as things, for a summary of what is urgent.
create function private.things_in(ids uuid[]) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('kind', n.kind, 'key', n.item_key, 'stage', n.stage, 'priority', n.priority, 'day', n.day, 'details', n.details::jsonb)
    order by n.item_key), '[]')
  from public.notifications n where n.id = any (ids)
$$;

-- As in 0028. Sends what is urgent by itself, and more than three things together.
create or replace function private.alert(for_farm uuid, for_user uuid, ids uuid[], at timestamptz) returns void
language plpgsql set search_path = '' as $$
declare
  one uuid;
begin
  if coalesce(cardinality(ids), 0) = 0 then
    return;
  end if;
  perform private.note_told(ids, at);
  if cardinality(ids) > 3 then
    insert into public.notifications (farm_id, user_id, kind, category, priority, item_key, stage, day, details, created_at)
    values (for_farm, for_user, 'summary', 'summary', 'critical', 'summary:urgent:' || extract(epoch from at)::bigint, 'urgent', (at at time zone 'UTC')::date,
      private.summary_of('urgent', private.things_in(ids)), at)
    on conflict do nothing returning id into one;
    if one is not null then
      perform private.send_out(one, at);
    end if;
  else
    for one in select n.id from public.notifications n where n.id = any (ids) order by n.item_key loop
      perform private.send_out(one, at, (select a.told from private.notification_alerts a where a.notification_id = one));
    end loop;
  end if;
end $$;

-- As in 0028, but for the lines of the summary, which have their keys now.
create or replace function private.tell(for_farm uuid, for_user uuid, this_slot text, this_day date, at timestamptz, items jsonb default null) returns void
language plpgsql set search_path = '' as $$
declare
  who record;
  things jsonb;
  said jsonb;
  hour text;
  weight text;
  summary uuid;
begin
  select * into who from private.people_to_tell(for_farm, for_user);
  if not found or not who.enabled then
    return;
  end if;
  things := private.things_to_tell(for_farm, for_user, this_day, true, items);
  perform private.write_down(for_farm, for_user, things, true, at);

  if this_slot = 'morning' and not who.morning then
    perform private.alert(for_farm, for_user, array(
      select n.id from public.notifications n left join private.notification_alerts a on a.notification_id = n.id
      where n.farm_id = for_farm and n.user_id = for_user and n.priority = 'critical' and n.kind <> 'summary' and n.resolved_at is null
        and n.read_at is null and (a.told is null or (a.told < 3 and a.told_at <= at - interval '20 hours'))), at);
  else
    said := case this_slot when 'evening' then private.things_to_tell(for_farm, for_user, this_day + 1, false) else things end;
    hour := coalesce(case this_slot when 'evening' then who.evening_at else who.morning_at end, 'usual');
    -- Urgent only when it brings something urgent that this person has not heard of.
    weight := case
      when exists (select 1 from public.notifications n where n.farm_id = for_farm and n.user_id = for_user and n.priority = 'critical'
        and n.kind <> 'summary' and n.resolved_at is null and n.read_at is null
        and not exists (select 1 from private.notification_alerts a where a.notification_id = n.id)) then 'critical'
      when said -> 0 ->> 'priority' = 'normal' then 'normal' else 'high' end;
    if jsonb_array_length(said) > 0 then
      insert into public.notifications (farm_id, user_id, kind, category, priority, item_key, stage, day, created_at, details)
      values (for_farm, for_user, 'summary', 'summary', weight, 'summary:' || this_slot || ':' || this_day || ':' || hour, 'sent', this_day, at,
        private.summary_of(this_slot, said))
      on conflict do nothing returning id into summary;
      if summary is not null then
        -- What the summary has said is not said again by itself before a day has passed.
        perform private.note_told(array(select n.id from public.notifications n
          where n.farm_id = for_farm and n.user_id = for_user and n.priority = 'critical' and n.kind <> 'summary' and n.resolved_at is null), at);
        perform private.send_out(summary, at);
      end if;
    end if;
  end if;

  -- On the first day of a month, that its owner can look at the money of the one before.
  if this_slot = 'morning' and who.money and who.money_monthly and extract(day from this_day) = 1 then
    summary := null;
    insert into public.notifications (farm_id, user_id, kind, category, priority, item_key, stage, day, details, created_at)
    values (for_farm, for_user, 'month', 'money', 'normal', 'month:' || to_char(this_day - 1, 'YYYY-MM'), 'sent', this_day,
      jsonb_build_object('month', to_char(this_day - 1, 'YYYY-MM'))::text, at)
    on conflict do nothing returning id into summary;
    if summary is not null then
      perform private.send_out(summary, at);
    end if;
  end if;
end $$;

-- What was said of a task follows it: it is over once the task is done, gone, given to
-- someone else or, for its reminder, put on another day. Until then it says what the task says.
create function private.follow_tasks(for_farm uuid, at timestamptz, for_user uuid default null) returns void
language sql set search_path = '' as $$
  update public.notifications n set resolved_at = at
  where n.farm_id = for_farm and (for_user is null or n.user_id = for_user) and n.resolved_at is null and n.kind in ('reminder', 'assigned') and not exists (
    select 1 from public.farm_tasks t
    where t.id = (n.details::jsonb ->> 'id')::uuid and t.completed_at is null and t.deleted_at is null
      and case n.kind when 'assigned' then t.assigned_to = n.user_id else private.is_task_of(t, n.user_id) and n.item_key = private.reminder_key(t) end);
  update public.notifications n set day = s.day, priority = s.priority, details = s.details::text
  from public.farm_tasks t cross join lateral (
    select x.id, t.due_on as day, case when t.important then 'high' else 'normal' end as priority,
      x.details::jsonb - 'at' || jsonb_strip_nulls(jsonb_build_object('title', t.title, 'at', t.due_at)) as details
    from public.notifications x
    where x.farm_id = for_farm and (for_user is null or x.user_id = for_user) and x.resolved_at is null and x.kind in ('reminder', 'assigned')
      and x.item_key like x.kind || ':' || t.id || '%') s
  where t.farm_id = for_farm and n.id = s.id and (n.day, n.priority, n.details::jsonb) is distinct from (s.day, s.priority, s.details)
$$;

-- As in 0028, with what was said of a task that is still to do.
create or replace function private.look_again(for_farm uuid, changes jsonb, at timestamptz) returns void
language plpgsql set search_path = '' as $$
declare
  who record;
  given uuid;
  here date;
  -- By day: it can be another one where somebody else is.
  items jsonb := '{}';
begin
  perform private.follow_tasks(for_farm, at);

  for who in select * from private.people_to_tell(for_farm) loop
    continue when not who.enabled;
    here := (at at time zone who.zone)::date;
    if not items ? here::text then
      items := items || jsonb_build_object(here::text, private.items_of(for_farm, here));
    end if;
    perform private.alert(for_farm, who.user_id, private.write_down(for_farm, who.user_id,
      private.things_to_tell(for_farm, who.user_id, here, true, items -> here::text), false, at), at);

    if who.tasks then
      for given in
        insert into public.notifications (farm_id, user_id, kind, category, priority, item_key, stage, day, details, created_at)
        select t.farm_id, t.assigned_to, 'assigned', 'tasks', case when t.important then 'high' else 'normal' end, 'assigned:' || t.id, 'given', t.due_on,
          jsonb_strip_nulls(jsonb_build_object('id', t.id, 'title', t.title, 'at', t.due_at, 'by', nullif(btrim(m.name), '')))::text, at
        from public.farm_tasks t left join public.farm_members m on m.farm_id = t.farm_id and m.user_id = t.assigned_by
        where t.farm_id = for_farm and t.assigned_to = who.user_id and t.assigned_by is distinct from t.assigned_to
          and t.completed_at is null and t.deleted_at is null
          and t.id in (select (c ->> 'subject')::uuid from jsonb_array_elements(changes) c)
          and not exists (select 1 from public.notifications n where n.farm_id = for_farm and n.user_id = t.assigned_to and n.item_key = 'assigned:' || t.id and n.resolved_at is null)
          -- One that comes back is theirs already: it is in their summary on its day.
          and not exists (select 1 from public.farm_tasks b
            where b.farm_id = t.farm_id and b.assigned_to = t.assigned_to and b.repeat_days is not null and private.following_id(b.id) = t.id)
        on conflict do nothing returning id
      loop
        perform private.send_out(given, at);
      end loop;
    end if;
  end loop;
end $$;

-- Before anything goes out ----------------------------------------------------------------------
-- One person, as the farm and their choices are at this moment: what is settled or no longer
-- wanted is over, and stays so when they change their mind; what waits is written anew from
-- what the farm has to see to now, or goes nowhere when that is nothing; and it waits for the
-- quiet hours they have now. With `loudly` they are told at once of what has become urgent.
--
-- `known` is what the farm has to see to on some days, by day, as far as it was worked out
-- for the people before this one. It comes back with the days that were needed here.
create function private.check_again(for_farm uuid, for_user uuid, at timestamptz, loudly boolean, known jsonb default '{}') returns jsonb
language plpgsql set search_path = '' as $$
declare
  who record;
  here date;
  waits record;
  about date;
  said jsonb;
  slot text;
  urgent uuid[];
begin
  select * into who from private.people_to_tell(for_farm, for_user);
  if not found or not who.enabled then
    update private.notification_deliveries d set status = 'cancelled', settled_at = at from public.notifications n
    where n.id = d.notification_id and n.farm_id = for_farm and n.user_id = for_user and d.status in ('queued', 'sending');
    return known;
  end if;
  here := (at at time zone who.zone)::date;
  if not known ? here::text then
    known := known || jsonb_build_object(here::text, private.items_of(for_farm, here));
  end if;

  perform private.follow_tasks(for_farm, at, for_user);
  update public.notifications n set resolved_at = at
  where n.farm_id = for_farm and n.user_id = for_user and n.resolved_at is null
    and case when n.kind in ('reminder', 'assigned') then not who.tasks when n.kind = 'month' then not (who.money and who.money_monthly) else false end;
  urgent := private.write_down(for_farm, for_user, private.things_to_tell(for_farm, for_user, here, true, known -> here::text), false, at);
  if loudly then
    perform private.alert(for_farm, for_user, urgent, at);
  end if;

  for waits in
    select n.id, n.day, n.priority, n.created_at, n.details::jsonb as details from public.notifications n
    where n.farm_id = for_farm and n.user_id = for_user and n.kind = 'summary' and n.resolved_at is null and n.read_at is null
      and exists (select 1 from private.notification_deliveries d where d.notification_id = n.id and d.status in ('queued', 'sending'))
    order by n.created_at, n.id
  loop
    slot := waits.details ->> 'slot';
    if slot = 'urgent' then
      -- What was urgent then and still is, but for what goes out by itself.
      said := private.things_in(array(
        select x.id from public.notifications x
        where x.farm_id = for_farm and x.user_id = for_user and x.kind <> 'summary' and x.priority = 'critical' and x.resolved_at is null and x.read_at is null
          and x.created_at <= waits.created_at and not exists (select 1 from private.notification_deliveries d where d.notification_id = x.id)));
    else
      -- The evening speaks of the day after. When that day has come by the time it goes, the
      -- summary of its morning says it, or this one does, as of today.
      about := greatest(here, waits.day + case slot when 'evening' then 1 else 0 end);
      if not known ? about::text then
        known := known || jsonb_build_object(about::text, private.items_of(for_farm, about));
      end if;
      said := case when slot = 'evening' and about = here and who.morning then '[]'
        else private.things_to_tell(for_farm, for_user, about, slot = 'morning', known -> about::text) end;
      slot := case when slot = 'evening' and about > here then 'evening' else 'morning' end;
    end if;
    if jsonb_array_length(said) = 0 then
      update public.notifications n set resolved_at = at where n.id = waits.id;
    else
      update public.notifications n
        set details = private.summary_of(slot, said),
          priority = case when waits.priority = 'critical' and said -> 0 ->> 'priority' = 'critical' then 'critical'
            when said -> 0 ->> 'priority' = 'normal' then 'normal' else 'high' end
      where n.id = waits.id and n.details::jsonb is distinct from private.summary_of(slot, said)::jsonb;
    end if;
  end loop;

  -- What waits for the end of the quiet hours waits for the end of those they have now.
  update private.notification_deliveries d set next_at = q.from_then, expires_at = q.from_then + (d.expires_at - d.next_at)
  from public.notifications n cross join lateral (
    select case when n.priority = 'critical' and who.urgent_anytime then at else private.after_quiet(at, who.quiet_from, who.quiet_until, who.zone) end as from_then) q
  where n.id = d.notification_id and n.farm_id = for_farm and n.user_id = for_user and d.status = 'queued' and d.attempts = 0
    and d.next_at > at and d.next_at <> q.from_then;
  return known;
end $$;

-- What buyers owe, beside their lines in a summary. It is looked up as the message goes out
-- and written down nowhere.
create function private.with_amounts(for_farm uuid, details text) returns text
language sql stable set search_path = '' as $$
  select case when d.said #> '{lines}' @> '[{"kind":"payment"}]' then (
    select (d.said || jsonb_build_object('lines', jsonb_agg(
      case when l.line ->> 'kind' = 'payment' then l.line || jsonb_build_object('owed', m.owed) else l.line end order by l.place)))::text
    from jsonb_array_elements(d.said -> 'lines') with ordinality l(line, place)
      left join private.money_owed(for_farm) m on l.line ->> 'kind' = 'payment' and m.item_key = l.line ->> 'key') else details end
  from (select details::jsonb as said) d
$$;

-- The run of each minute, as in 0028, but for somebody who has just joined or chosen
-- something else: all that waits for them is looked at.
create or replace function private.notifications_tick(at timestamptz default now(), longest interval default '15 seconds') returns void
language plpgsql set search_path = '' as $$
declare
  began timestamptz := clock_timestamp();
  changed record;
  person record;
  planned record;
  -- What the farm of the last person has to see to on that day: often the next one is of the same.
  known_farm uuid;
  known_day date;
  items jsonb;
begin
  if not pg_try_advisory_xact_lock(20261227) then
    return;
  end if;
  update private.notification_state set last_run_at = at where only_one;

  for changed in
    select c.farm_id, array_agg(c.id) as ids, jsonb_agg(distinct jsonb_build_object('subject', c.subject, 'actor', c.actor)) as changes
    from (select * from private.farm_changes order by id limit 5000) c group by c.farm_id order by min(c.id)
  loop
    exit when clock_timestamp() - began > longest * 0.6;
    begin
      perform private.look_again(changed.farm_id, changed.changes, at);
    exception when others then
      perform private.note_failure('change', changed.farm_id, sqlerrm);
    end;
    delete from private.farm_changes c where c.id = any (changed.ids);
  end loop;

  begin
    perform private.remind_of_tasks(at);
  exception when others then
    perform private.note_failure('reminder', null, sqlerrm);
  end;

  for person in select * from private.notification_people p where p.next_at <= at order by p.next_at, p.farm_id, p.user_id limit 500 for update skip locked loop
    exit when clock_timestamp() - began > longest;
    begin
      if person.slot is null then
        perform private.check_again(person.farm_id, person.user_id, at, false);
      elsif at - person.next_at <= interval '3 hours' then
        if items is null or known_farm <> person.farm_id or known_day <> person.on_day then
          items := private.items_of(person.farm_id, person.on_day);
          known_farm := person.farm_id;
          known_day := person.on_day;
        end if;
        perform private.tell(person.farm_id, person.user_id, person.slot, person.on_day, at, items);
      end if;
    exception when others then
      perform private.note_failure('summary', person.farm_id, sqlerrm);
    end;
    -- A summary that is hours late is not for now any more: the next one is for its own day.
    person.looked_at := case when person.slot is null then person.looked_at when at - person.next_at <= interval '3 hours' then person.next_at else at end;
    select * into planned from private.next_summary(person.farm_id, person.user_id, greatest(person.looked_at, at - interval '3 hours'));
    update private.notification_people p
      set looked_at = person.looked_at, next_at = coalesce(planned.moment, at + interval '1 day'), slot = planned.slot, on_day = planned.on_day
      where p.farm_id = person.farm_id and p.user_id = person.user_id;
  end loop;

  if exists (select 1 from private.notification_deliveries d where d.status in ('queued', 'sending', 'accepted') and d.next_at <= at) then
    begin
      perform private.call_sender();
    exception when others then
      -- What was written down stays, for the bell of the app. Each minute would say the same: once an hour is enough.
      if not exists (select 1 from private.notification_failures f where f.step = 'sender' and f.at > clock_timestamp() - interval '1 hour') then
        perform private.note_failure('sender', null, sqlerrm);
      end if;
    end;
  end if;
end $$;

-- Hands over what is to send now, as in 0028, once each person it is for was looked at
-- again: where it has waited, where something of the farm changed since the last run of the
-- minute, and where they have just chosen something else. The run and this take turns. What
-- there is no time or no turn for stays for the next minute.
create or replace function public.claim_notification_deliveries(most integer default 500, at timestamptz default now())
returns table (delivery bigint, token text, app_level integer, platform text, language text, sound boolean, vibration boolean, notification uuid,
  farm uuid, person uuid, farm_name text, kind text, priority text, item_key text, stage text, day date, today date, details text,
  money_details boolean, owed numeric, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  began constant timestamptz := clock_timestamp();
  one record;
  has_turn boolean;
  known jsonb;
  known_farm uuid;
  left_farms uuid[] := '{}';
  left_people uuid[] := '{}';
begin
  update private.notification_deliveries d set status = 'expired', settled_at = at
  where d.status in ('queued', 'sending') and d.next_at <= at and d.expires_at <= at;

  for one in
    select n.farm_id, n.user_id from private.notification_deliveries d join public.notifications n on n.id = d.notification_id
    where d.status in ('queued', 'sending') and d.next_at <= at group by n.farm_id, n.user_id
    having min(n.created_at) < at - interval '90 seconds' or exists (select 1 from private.farm_changes c where c.farm_id = n.farm_id)
      or exists (select 1 from private.notification_people p where p.farm_id = n.farm_id and p.user_id = n.user_id and p.slot is null)
    order by n.farm_id, n.user_id
  loop
    has_turn := coalesce(has_turn, pg_try_advisory_xact_lock(20261227));
    if has_turn and clock_timestamp() - began < interval '4 seconds' then
      begin
        known := private.check_again(one.farm_id, one.user_id, at, true, case when known_farm = one.farm_id then known else '{}' end);
        known_farm := one.farm_id;
      exception when others then
        -- It goes as it was written down: what is urgent is not to wait for whoever repairs this.
        perform private.note_failure('check', one.farm_id, sqlerrm);
      end;
    else
      left_farms := left_farms || one.farm_id;
      left_people := left_people || one.user_id;
    end if;
  end loop;

  -- What is tried again, and falls into the quiet hours, waits for their end.
  update private.notification_deliveries d set next_at = q.from_then, expires_at = case when d.attempts = 0 then q.from_then + (d.expires_at - d.next_at) else d.expires_at end
  from public.notifications n cross join lateral private.people_to_tell(n.farm_id, n.user_id) w cross join lateral (
    select case when n.priority = 'critical' and w.urgent_anytime then at else private.after_quiet(at, w.quiet_from, w.quiet_until, w.zone) end as from_then) q
  where n.id = d.notification_id and d.status = 'queued' and d.next_at <= at and q.from_then > at;
  update private.notification_deliveries d set status = 'cancelled', settled_at = at
  where d.status in ('queued', 'sending') and d.next_at <= at and not exists (
    select 1 from public.notifications n
      join public.push_tokens t on t.id = d.registration and t.farm_id = n.farm_id and t.user_id = n.user_id
      join private.people_to_tell(n.farm_id, n.user_id) w on w.enabled and (n.category <> 'money' or w.is_owner)
    where n.id = d.notification_id and n.resolved_at is null and n.read_at is null
      -- One thing by itself goes out as long as it is urgent: the rest is for the summary. A reminder goes to a phone that does not give it.
      and (n.priority = 'critical' or n.kind in ('summary', 'reminder', 'assigned', 'month')) and not (n.kind = 'reminder' and n.item_key = any (t.own_reminders)));

  return query
  with taken as (
    update private.notification_deliveries d set status = 'sending', attempts = d.attempts + 1, next_at = at + interval '3 minutes', token = t.token
    from public.push_tokens t
    where t.id = d.registration and d.id in (
      select q.id from private.notification_deliveries q join public.notifications n on n.id = q.notification_id
      where q.status in ('queued', 'sending') and q.next_at <= at
        and not exists (select 1 from unnest(left_farms, left_people) l(farm_id, user_id) where l.farm_id = n.farm_id and l.user_id = n.user_id)
      order by array_position(array['critical', 'high', 'normal'], n.priority), q.next_at, q.id limit most for update of q skip locked)
    returning d.id as delivery, d.notification_id, d.expires_at, t.token, t.app_level, t.platform, t.language, t.sound, t.vibration, t.time_zone
  )
  select c.delivery, c.token, c.app_level, c.platform, c.language, c.sound, c.vibration, n.id, n.farm_id, n.user_id, f.name, n.kind, n.priority, n.item_key,
    n.stage, n.day, (at at time zone coalesce(private.known_zone(c.time_zone), w.zone))::date,
    case when n.kind = 'summary' and w.money and w.money_details then private.with_amounts(n.farm_id, n.details) else n.details end, w.money_details,
    case when n.kind = 'payment' and w.money and w.money_details then (select m.owed from private.money_owed(n.farm_id) m where m.item_key = n.item_key) end, c.expires_at
  from taken c join public.notifications n on n.id = c.notification_id join public.farms f on f.id = n.farm_id
    cross join lateral private.people_to_tell(n.farm_id, n.user_id) w
  order by array_position(array['critical', 'high', 'normal'], n.priority), c.delivery;
end $$;

revoke all on function private.turned_urgent(text, jsonb, jsonb), private.made_urgent(uuid, uuid), private.summary_of(text, jsonb), private.things_in(uuid[]),
  private.follow_tasks(uuid, timestamptz, uuid), private.check_again(uuid, uuid, timestamptz, boolean, jsonb), private.with_amounts(uuid, text)
  from public, anon, authenticated, service_role;

commit;
