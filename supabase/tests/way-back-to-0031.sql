-- The way back from migrations 0032 to 0047: the database as 0031 left it.
--
-- Only as long as no phone has an app after version 0.7.0: that one asks for the columns that
-- go here, and could not sync any more. Versions 0.5.0 to 0.7.0 work before and after.
--
-- No row is removed, and nothing that a person typed changes. What goes is what only the new
-- app and the new server say of a row: which payment an entry of the money is the answer to,
-- who else noted the same feeding or the same task, what was noted together, of which list a
-- washing was made, that a summary was put to a later hour, that a stock was counted and not
-- bought, with what was seen and at which moment of the day, that the day of a mating was worked
-- out from the birth, for which animals a notification was and what of each of them asked for it, and
-- from which entry of the upkeep a task was planned: it is a task like the others then, also beside the
-- cleaning that comes back by itself on its day. Of notes that two people wrote beside it the text
-- stays, one under the other, and not who wrote which.
--
-- A count is a purchase to an app of before, of what was seen and what had been used until then:
-- where some of that use was only noted after the count, it is not in it, and the stock has to be
-- counted once more. One thing has no place in the database of before: that somebody counted a
-- stock and found nothing. Those counts go. An app of before says the same without them, as it
-- takes a stock of which nothing was noted for an empty one.
--
-- With the owner's word, after a copy of the data, and in one go:
--   psql "<address of the database>" -v ON_ERROR_STOP=1 -f supabase/tests/way-back-to-0031.sql
--   npx supabase migration repair --status reverted 0032 0033 0034 0035 0036 0037 0038 0039 0040 0041 0042 0043 0044 0045 0046 0047
-- To go forward again the sixteen files are applied like any new migration. The sender of version
-- 0.7.0 goes back with them (see docs/NOTIFICATIONS.md).
--
-- The tests of the migrations run this on a farm that has used them, and compare what is left
-- with a database that never had them.
begin;

drop trigger born_first on public.sheep;
drop trigger born_first on public.sheep_weight_records;
drop trigger born_first on public.sheep_health_records;
drop trigger born_first on public.sheep_matings;
drop trigger born_first on public.sheep_washes;
drop trigger born_first on public.farm_task_animals;
drop trigger carry_washes on public.farm_task_animals;
drop trigger carry_washes on public.upkeep_items;
drop trigger settle_payment on public.finance_entries;
drop trigger takes_the_place on public.upkeep_items;
drop trigger sum_up_added on public.farm_task_animals;
drop trigger sum_up_changed on public.farm_task_animals;
drop trigger mating_day_said on public.sheep_matings;
drop trigger sign_work_anew on public.upkeep_records;
drop trigger count_as_seen on public.feed_movements;
drop trigger count_as_seen on public.upkeep_records;
drop trigger bought_after_all on public.feed_purchase_costs;
drop trigger bought_after_all on public.finance_entries;
drop trigger to_do_once on public.farm_tasks;
drop trigger sign_notes on public.farm_tasks;
drop trigger was_done on public.farm_tasks;
drop trigger not_done on public.farm_tasks;
drop trigger end_plan on public.upkeep_records;
drop trigger end_plan_or_not on public.upkeep_records;

-- The functions as 0031 has them, word for word.
CREATE OR REPLACE FUNCTION private.alert(for_farm uuid, for_user uuid, ids uuid[], at timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  one uuid;
begin
  if coalesce(cardinality(ids), 0) = 0 then
    return;
  end if;
  perform private.note_told(ids, at);
  if cardinality(ids) > 3 then
    insert into public.notifications (farm_id, user_id, kind, category, priority, item_key, stage, day, details, created_at)
    select for_farm, for_user, 'summary', 'summary', 'critical', 'summary:urgent:' || extract(epoch from at)::bigint, 'urgent', (at at time zone 'UTC')::date,
      jsonb_build_object('slot', 'urgent', 'count', cardinality(ids), 'lines', (
        select jsonb_agg(jsonb_build_object('kind', l.kind, 'stage', l.stage, 'priority', l.priority, 'day', l.day, 'details', l.details::jsonb))
        from (select * from public.notifications n where n.id = any (ids) order by n.item_key limit 4) l))::text, at
    on conflict do nothing returning id into one;
    if one is not null then
      perform private.send_out(one, at);
    end if;
  else
    for one in select n.id from public.notifications n where n.id = any (ids) order by n.item_key loop
      perform private.send_out(one, at, (select a.told from private.notification_alerts a where a.notification_id = one));
    end loop;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION private.items_of(for_farm uuid, on_day date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(to_jsonb(i) - 'animals'), '[]') from private.reminder_items(for_farm, on_day, 14) i
$function$;

CREATE OR REPLACE FUNCTION private.look_again(for_farm uuid, changes jsonb, at timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  who record;
  given uuid;
  here date;
  -- By day: it can be another one where somebody else is.
  items jsonb := '{}';
begin
  -- The word on a task that is done, gone, given to someone else or put on another day is over.
  update public.notifications n set resolved_at = at
  where n.farm_id = for_farm and n.resolved_at is null and n.kind in ('reminder', 'assigned') and not exists (
    select 1 from public.farm_tasks t
    where t.id = (n.details::jsonb ->> 'id')::uuid and t.completed_at is null and t.deleted_at is null
      and case n.kind when 'assigned' then t.assigned_to = n.user_id else private.is_task_of(t, n.user_id) and n.item_key = private.reminder_key(t) end);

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
end $function$;

CREATE OR REPLACE FUNCTION private.note_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into private.farm_changes (farm_id, subject, actor) values (new.farm_id, (to_jsonb(new) ->> tg_argv[0])::uuid, auth.uid());
  return null;
exception when others then
  raise warning 'A change was not noted for the notifications: %', sqlerrm;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION private.notifications_tick(at timestamp with time zone DEFAULT now(), longest interval DEFAULT '00:00:15'::interval)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
        -- They have just joined, or chosen something else: what they no longer want to hear of is over.
        perform private.write_down(person.farm_id, person.user_id, private.things_to_tell(person.farm_id, person.user_id, (at at time zone w.zone)::date), false, at)
        from private.people_to_tell(person.farm_id, person.user_id) w where w.enabled;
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
end $function$;

CREATE OR REPLACE FUNCTION private.sign_feeding()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'INSERT' or (old.deleted_at is not null and new.deleted_at is null) then
    new.done_by := auth.uid();
  else
    new.done_by := old.done_by;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.sign_work()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION private.tell(for_farm uuid, for_user uuid, this_slot text, this_day date, at timestamp with time zone, items jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
      select for_farm, for_user, 'summary', 'summary', weight, 'summary:' || this_slot || ':' || this_day || ':' || hour, 'sent', this_day, at,
        jsonb_build_object('slot', this_slot, 'count', jsonb_array_length(said), 'lines', (
          select jsonb_agg(jsonb_build_object('kind', l.line -> 'kind', 'stage', l.line -> 'stage', 'priority', l.line -> 'priority', 'day', l.line -> 'day',
            'details', l.line -> 'details') order by l.place)
          from jsonb_array_elements(said) with ordinality l(line, place) where l.place <= 4))::text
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
end $function$;

CREATE OR REPLACE FUNCTION private.write_down(for_farm uuid, for_user uuid, things jsonb, whole boolean, at timestamp with time zone)
 RETURNS uuid[]
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  with wanted as (
    select * from jsonb_to_recordset(things) as w(kind text, category text, key text, stage text, priority text, day date, details jsonb)
  ), over as (
    update public.notifications n set resolved_at = at
    where n.farm_id = for_farm and n.user_id = for_user and n.resolved_at is null and n.kind not in ('summary', 'reminder', 'assigned', 'month')
      and not exists (select 1 from wanted w where w.key = n.item_key
        -- Between two summaries a day that has passed changes nothing yet: the next one says it.
        and (w.stage = n.stage or (not whole and w.stage in ('soon', 'today', 'late', 'overdue') and w.priority <> 'critical')))
    returning n.id
  ), changed as (
    update public.notifications n set details = w.details::text from wanted w
    where n.farm_id = for_farm and n.user_id = for_user and n.resolved_at is null and n.item_key = w.key and n.stage = w.stage and n.details::jsonb <> w.details
    returning n.id
  ), new as (
    insert into public.notifications (farm_id, user_id, kind, category, priority, item_key, stage, day, details, created_at, read_at)
    select for_farm, for_user, w.kind, w.category, w.priority, w.key, w.stage, w.day, w.details::text, at,
      case when exists (select 1 from private.farm_changes c where c.farm_id = for_farm and c.actor = for_user and c.subject = (w.details ->> 'id')::uuid) then at end
    from wanted w where (whole or w.priority = 'critical')
      and not exists (select 1 from public.notifications n where n.farm_id = for_farm and n.user_id = for_user and n.resolved_at is null and n.item_key = w.key and n.stage = w.stage)
    on conflict do nothing
    returning id, priority, read_at
  )
  select coalesce(array_agg(n.id), '{}') from new n where n.priority = 'critical' and n.read_at is null
$function$;

CREATE OR REPLACE FUNCTION public.claim_notification_deliveries(most integer DEFAULT 500, at timestamp with time zone DEFAULT now())
 RETURNS TABLE(delivery bigint, token text, app_level integer, platform text, language text, sound boolean, vibration boolean, notification uuid, farm uuid, person uuid, farm_name text, kind text, priority text, item_key text, stage text, day date, today date, details text, money_details boolean, owed numeric, expires_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  update private.notification_deliveries d set status = 'expired', settled_at = at
  where d.status in ('queued', 'sending') and d.next_at <= at and d.expires_at <= at;
  update private.notification_deliveries d set status = 'cancelled', settled_at = at
  where d.status in ('queued', 'sending') and d.next_at <= at and not exists (
    select 1 from public.notifications n
      join public.push_tokens t on t.id = d.registration and t.farm_id = n.farm_id and t.user_id = n.user_id
      join private.people_to_tell(n.farm_id, n.user_id) w on w.enabled and (n.category <> 'money' or w.is_owner)
    where n.id = d.notification_id and n.resolved_at is null and n.read_at is null);

  return query
  with taken as (
    update private.notification_deliveries d set status = 'sending', attempts = d.attempts + 1, next_at = at + interval '3 minutes', token = t.token
    from public.push_tokens t
    where t.id = d.registration and d.id in (
      select q.id from private.notification_deliveries q join public.notifications n on n.id = q.notification_id
      where q.status in ('queued', 'sending') and q.next_at <= at
      order by array_position(array['critical', 'high', 'normal'], n.priority), q.next_at, q.id limit most for update of q skip locked)
    returning d.id as delivery, d.notification_id, d.expires_at, t.token, t.app_level, t.platform, t.language, t.sound, t.vibration, t.time_zone
  )
  select c.delivery, c.token, c.app_level, c.platform, c.language, c.sound, c.vibration, n.id, n.farm_id, n.user_id, f.name, n.kind, n.priority, n.item_key,
    n.stage, n.day, (at at time zone coalesce(private.known_zone(c.time_zone), w.zone))::date, n.details, w.money_details,
    case when n.kind = 'payment' and w.money_details then (select m.owed from private.money_owed(n.farm_id) m where m.item_key = n.item_key) end, c.expires_at
  from taken c join public.notifications n on n.id = c.notification_id join public.farms f on f.id = n.farm_id
    cross join lateral private.people_to_tell(n.farm_id, n.user_id) w
  order by array_position(array['critical', 'high', 'normal'], n.priority), c.delivery;
end $function$;

CREATE OR REPLACE FUNCTION private.reconcile_checklist()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  target uuid;
  finished timestamptz;
  remaining boolean;
begin
  if tg_table_name = 'farm_tasks' then
    select bool_or(a.done_at is null and s.status='alive' and s.deleted_at is null), max(a.done_at)
      into remaining,finished from public.farm_task_animals a join public.sheep s on s.id=a.sheep_id
      where a.task_id=new.id and a.deleted_at is null;
    if remaining is not null then
      new.completed_at := case when not remaining then coalesce(finished,old.completed_at,now()) end;
    end if;
    return new;
  end if;
  if tg_table_name='farm_task_animals' then
    if tg_op='UPDATE' and (old.farm_id,old.task_id,old.sheep_id) is distinct from (new.farm_id,new.task_id,new.sheep_id) then
      raise exception 'a checklist item cannot move' using errcode='23514';
    end if;
    if new.done_at is not null and new.deleted_at is null and
       (tg_op='INSERT' or old.done_at is null or old.health_record_id is distinct from new.health_record_id) then
      perform 1 from public.sheep where id=new.sheep_id and farm_id=new.farm_id and deleted_at is null and status='alive' for update;
      if not found then raise exception 'not in the flock' using errcode='23514'; end if;
    elsif tg_op='INSERT' then
      perform 1 from public.sheep where id=new.sheep_id and farm_id=new.farm_id for share;
    end if;
    -- A separate statement after the row lock sees the last committed tick.
    perform 1 from public.farm_tasks where id=new.task_id and farm_id=new.farm_id for update;
    update public.farm_tasks set completed_at=completed_at where id=new.task_id and farm_id=new.farm_id;
  else
    for target in select a.task_id from public.farm_task_animals a where a.sheep_id=new.id and a.deleted_at is null order by a.task_id loop
      perform 1 from public.farm_tasks where id=target for update;
      update public.farm_tasks set completed_at=completed_at where id=target;
    end loop;
  end if;
  return null;
end $function$;

-- It has one column less: which entry asks.
drop function private.reminder_items(for_farm uuid, on_day date, ahead integer);
CREATE OR REPLACE FUNCTION private.reminder_items(for_farm uuid, on_day date, ahead integer DEFAULT 14)
 RETURNS TABLE(kind text, item_key text, day date, state text, pressing boolean, person uuid, animals uuid[], details jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
$function$;

revoke all on function private.reminder_items(uuid, date, integer) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.daily_reminders()
 RETURNS TABLE(registration uuid, token text, language text, farm_name text, care bigint, births bigint, feed bigint, cleaning bigint, equipment bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

-- What is owed was one amount, without the day it was asked for.
drop function private.money_owed(for_farm uuid, on_day date);
CREATE OR REPLACE FUNCTION private.money_owed(for_farm uuid)
 RETURNS TABLE(item_key text, day date, owed numeric, details jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with sales as (
    select s.id, s.tag_number, s.sale_date, p.sale_price, t.terms,
      nullif(btrim(t.terms ->> 'buyer'), '') as buyer,
      case when t.terms ->> 'due' ~ '^\d{4}-\d{2}-\d{2}$' then (t.terms ->> 'due')::date end as due
    from public.sheep s join public.sheep_prices p on p.sheep_id = s.id and p.deleted_at is null and p.sale_id = s.sale_id
      cross join lateral (select p.sale_terms::jsonb as terms) t
    where s.farm_id = for_farm and s.deleted_at is null and s.status = 'sold' and p.sale_price is not null
      and (t.terms ->> 'sale')::uuid = s.sale_id
  ), debts as (
    select s.*, s.sale_price - (s.terms ->> 'received')::numeric - coalesce((
      select sum(e.amount) from public.finance_entries e
      where e.farm_id = for_farm and e.sale_terms_id = (s.terms ->> 'id')::uuid and e.deleted_at is null), 0) as owed
    from sales s
  )
  select 'payment:' || coalesce(lower(d.buyer), '#' || min(d.id::text)), min(coalesce(d.due, d.sale_date + 30)), sum(d.owed),
    jsonb_build_object('count', count(*)) || case when d.buyer is null then '{}' else jsonb_build_object('buyer', min(d.buyer collate "C")) end
      || case when count(*) = 1 then jsonb_build_object('sheep', min(d.id::text), 'tag', min(d.tag_number)) else '{}' end
  from debts d where d.owed > 0
  group by lower(d.buyer), d.buyer is null, case when d.buyer is null then d.id end
$function$;
revoke all on function private.money_owed(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.things_to_tell(for_farm uuid, for_user uuid, on_day date, ahead boolean DEFAULT true, items jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('kind', t.kind, 'category', private.notice_category(t.kind), 'key', t.item_key, 'stage', t.stage,
      'priority', t.priority, 'day', t.day, 'details', t.details)
    order by array_position(array['critical', 'high', 'normal'], t.priority),
      array_position(array['open', 'urgent', 'empty', 'overdue', 'late', 'today', 'broken', 'low', 'soon'], t.stage), t.day, t.item_key collate "C"), '[]')
  from private.people_to_tell(for_farm, for_user) w
    cross join lateral (
      select i.* from jsonb_to_recordset(coalesce(items, private.items_of(for_farm, on_day)))
        as i(kind text, item_key text, day date, state text, pressing boolean, person uuid, details jsonb)
      union all
      select 'payment', m.item_key, m.day, 'due', false, null, m.details from private.money_owed(for_farm) m where w.money and m.day <= on_day + 14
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
    when t.kind = 'payment' then t.day <= on_day + case when ahead then w.money_days else 0 end
    else false end
$function$;

-- What only the new ones needed.
drop function private.add_notes(there jsonb, more jsonb);
drop function private.are_standing_terms(terms uuid, for_farm uuid, for_sheep uuid);
drop function private.bought_after_all();
drop function private.call_off(notification uuid, another boolean, at timestamp with time zone);
drop function private.carry_washes();
drop function private.check_again(for_farm uuid, for_user uuid, at timestamp with time zone, loudly boolean, known jsonb);
drop function private.check_birth();
drop function private.check_noted_day();
drop function private.comes_at(n notifications, morning boolean, morning_at text, evening_at text, zone text);
drop function private.count_as_seen();
drop function private.counted_anew();
drop function private.end_plan();
drop function private.follow_tasks(for_farm uuid, at timestamp with time zone, for_user uuid);
drop function private.is_out(notification uuid, at timestamp with time zone);
drop function private.is_undone(task public.farm_tasks);
drop function private.made_urgent(for_farm uuid, thing uuid);
drop function private.mating_day_said();
drop function private.not_done();
drop function private.notes_in(notes text, notes_by text, plan uuid);
drop function private.notes_of(person uuid, note uuid, others text);
drop function private.notes_text(notes jsonb);
drop function private.planned_once();
drop function private.settle_payment();
drop function private.sign_notes();
drop function private.sum_up_lists();
drop function private.summary_moment(this_day date, hour text, zone text);
drop function private.summary_of(this_slot text, things jsonb);
drop function private.takes_the_place();
drop function private.things_in(ids uuid[]);
drop function private.turn_ended(record uuid);
drop function private.turn_of(for_farm uuid, entry uuid, done date, every integer, first_day date, before date);
drop function private.turned_urgent(source text, before jsonb, after jsonb);
drop function private.stock_left(stock uuid, without uuid, as_it_was jsonb);
drop function private.seen_then(stock uuid, count_day date, quantity numeric, counted_after numeric);
drop view private.stock_movements;
drop function private.with_amounts(for_farm uuid, details text, on_day date);
drop function private.with_animals(kept text, now text);
drop function private.with_entries(kept text, now text);
drop function private.with_ids(there text, more text);
drop function private.with_note(person uuid, note uuid, others text, me uuid, said text);
drop function private.without_note(person uuid, note uuid, others text, me uuid, said text, OUT mine boolean, OUT stays boolean, OUT left_person uuid, OUT left_note uuid, OUT left_others text);
drop function private.was_done();
drop function private.word_in(asked text, OUT word text, OUT said text);
alter table private.farm_changes drop column urgent;
alter table private.notification_people drop column evening_owed;
alter table private.notification_people drop column morning_owed;
alter table public.notifications drop column animals;
alter table public.notifications drop column asked_by;
alter table public.farm_tasks drop column notes_by;
alter table public.farm_tasks drop column planned_after;
alter table public.farm_tasks drop column plan_id;
alter table public.farm_tasks drop column planned_act;
alter table public.farm_tasks drop column planned_item_id;
alter table public.farm_tasks drop column also_noted;
alter table public.farm_tasks drop column my_word;
alter table public.farm_tasks drop column note_id;
delete from public.feed_movements where quantity = 0;
delete from public.upkeep_records where quantity = 0;
alter table public.feed_movements drop constraint feed_movements_quantity_check;
alter table public.feed_movements add constraint feed_movements_quantity_check check (quantity > 0);
alter table public.feed_movements drop column on_hand;
alter table public.feed_movements drop column happened_at;
alter table public.feed_movements drop column counted_after;
alter table public.upkeep_records drop constraint upkeep_records_quantity_check;
alter table public.upkeep_records add constraint upkeep_records_quantity_check check (
  case when kind in ('purchase', 'usage') then quantity is not null and quantity > 0 else quantity is null end);
alter table public.upkeep_records drop column on_hand;
alter table public.upkeep_records drop column happened_at;
alter table public.upkeep_records drop column counted_after;
alter table public.sheep_matings drop column mated_on_estimated;
alter table public.feed_movements drop column also_noted;
alter table public.feed_movements drop column my_word;
alter table public.feed_movements drop column note_id;
alter table public.feed_movements drop column noted_with;
alter table public.finance_entries drop column replaces_id;
alter table public.upkeep_items drop column from_task_id;
alter table public.finance_entries drop constraint finance_entries_id_farm_key;

commit;
