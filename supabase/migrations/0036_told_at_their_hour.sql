begin;

-- What waits for the end of the quiet hours goes at the hours that its person has now.
--
-- A summary was looked at once more before it went (0035): at what it says, and not at whether
-- its person still wants it, or wants it then. Whoever turned the morning off had the one that
-- waited all the same, and whoever put it to a later hour had two.
--
-- From here on their hours are looked at in the same place: in the minute after they have
-- chosen, and once more as it is handed over, when they chose in that very minute.
--
--   they want none any more      it is over, and stays so when they change their mind
--   their hour is still to come  it is over, and the one of that hour comes then
--   their hour has passed too    it is the one of that hour, as no other comes that day
--
-- Whoever has had theirs by then gets another one that day only for an hour that is still to
-- come when they choose it.
--
-- Nothing that somebody has heard is taken back: then only what still waits for another phone
-- of theirs goes nowhere. No row of a farm changes, and the function on the edge is handed what
-- it was before.

-- The day of a summary that was put to a later hour before anybody had it. When its person goes
-- back to an hour that has passed, it is told after all: once a day, however often they choose.
alter table private.notification_people add column morning_owed date, add column evening_owed date;

-- The moment of a summary of that day, where its person is. Without an hour of their own that of
-- the morning comes when it always did, by the universal clock (see private.next_summary).
create function private.summary_moment(this_day date, hour text, zone text) returns timestamptz
language sql stable set search_path = '' as $$
  select case when hour is not null then (this_day + hour::time) at time zone zone else (
    select min(m.moment) from generate_series(-1, 1) n cross join lateral (select (this_day + n + time '07:00') at time zone 'UTC' as moment) m
    where (m.moment at time zone zone)::date = this_day) end
$$;

-- When something that was told would come by the hours that its person has now: a summary, the
-- word on the money of a month, which comes with the morning, and the reminder of a task without
-- an hour, which is counted from the morning. Never, where they want no summary then, and
-- nothing for what goes by no hour of theirs.
create function private.comes_at(n public.notifications, morning boolean, morning_at text, evening_at text, zone text) returns timestamptz
language sql stable set search_path = '' as $$
  select case
    when n.item_key like 'summary:morning:%' then case when morning then private.summary_moment(n.day, morning_at, zone) else 'infinity' end
    when n.item_key like 'summary:evening:%' then case when evening_at is null then 'infinity' else private.summary_moment(n.day, evening_at, zone) end
    when n.kind = 'month' then private.summary_moment(n.day, morning_at, zone)
    when n.kind = 'reminder' then (select private.summary_moment(t.due_on, morning_at, zone) - make_interval(mins => t.remind_before)
      from public.farm_tasks t where t.id = (n.details::jsonb ->> 'id')::uuid and t.due_at is null) end
$$;

-- Whether somebody has it, as far as anybody can tell: Expo took it for one of their phones, or
-- it was handed over a moment ago and the answer is still to come.
create function private.is_out(notification uuid, at timestamptz) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from private.notification_deliveries d where d.notification_id = notification
    and (d.status in ('accepted', 'passed_on', 'unknown') or (d.status = 'sending' and d.next_at > at)))
$$;

-- What still waits of it goes nowhere. When nobody has it, it is over; and when another one is to
-- come in its place, that one finds its key free. True when it is over.
create function private.call_off(notification uuid, another boolean, at timestamptz) returns boolean
language plpgsql set search_path = '' as $$
declare
  heard constant boolean := private.is_out(notification, at);
begin
  if heard and exists (select 1 from public.notifications n where n.id = notification and n.kind <> 'summary') then
    -- It is of one moment whatever the hour: the other phones of its person hear it as well.
    return false;
  end if;
  update private.notification_deliveries d set status = 'cancelled', settled_at = at
  where d.notification_id = notification and (d.status = 'queued' or (d.status = 'sending' and d.next_at <= at));
  if not heard then
    update public.notifications n set resolved_at = at, item_key = case when another then n.item_key || ':' || n.id else n.item_key end where n.id = notification;
  end if;
  return not heard;
end $$;

-- As in 0035, with the hours. The summary of an evening that waits over the night is left to that
-- of its morning only where there was one or one is still to come.
create or replace function private.check_again(for_farm uuid, for_user uuid, at timestamptz, loudly boolean, known jsonb default '{}') returns jsonb
language plpgsql set search_path = '' as $$
declare
  who record;
  here date;
  waits record;
  about date;
  said jsonb;
  this_slot text;
  -- The key of the summary of that day at the hour they have now.
  key text;
  urgent uuid[];
  -- When the last of those was told that go nowhere now.
  called_off timestamptz;
begin
  select * into who from private.people_to_tell(for_farm, for_user);
  if not found or not who.enabled then
    update private.notification_deliveries d set status = 'cancelled', settled_at = at from public.notifications n
    where n.id = d.notification_id and n.farm_id = for_farm and n.user_id = for_user and d.status in ('queued', 'sending');
    update private.notification_people p set morning_owed = null, evening_owed = null where p.farm_id = for_farm and p.user_id = for_user;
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

  -- A summary that is turned off is owed to nobody any more.
  update private.notification_people p
    set morning_owed = case when who.morning then p.morning_owed end, evening_owed = case when who.evening_at is not null then p.evening_owed end
    where p.farm_id = for_farm and p.user_id = for_user and num_nonnulls(p.morning_owed, p.evening_owed) > 0;

  for waits in
    select n.id, n.day, n.kind, n.priority, n.created_at, n.item_key, n.details::jsonb as details, c.moment
    from public.notifications n cross join lateral (select private.comes_at(n, who.morning, who.morning_at, who.evening_at, who.zone) as moment) c
    where n.farm_id = for_farm and n.user_id = for_user and n.kind in ('summary', 'month', 'reminder') and n.resolved_at is null and n.read_at is null
      and exists (select 1 from private.notification_deliveries d where d.notification_id = n.id and d.status in ('queued', 'sending'))
    order by n.created_at, n.id
  loop
    this_slot := case when waits.kind = 'summary' then split_part(waits.item_key, ':', 2) else 'morning' end;
    if waits.moment > at then
      if private.call_off(waits.id, waits.moment < 'infinity', at) and waits.kind <> 'reminder' then
        called_off := case waits.kind when 'summary' then waits.created_at else called_off end;
        update private.notification_people p
          set morning_owed = case when this_slot = 'morning' then waits.day else p.morning_owed end, evening_owed = case when this_slot = 'evening' then waits.day else p.evening_owed end
          where p.farm_id = for_farm and p.user_id = for_user and waits.moment < 'infinity';
      end if;
      continue;
    end if;
    continue when waits.kind <> 'summary';

    if this_slot = 'urgent' then
      -- What was urgent then and still is, but for what goes out by itself.
      said := private.things_in(array(
        select x.id from public.notifications x
        where x.farm_id = for_farm and x.user_id = for_user and x.kind <> 'summary' and x.priority = 'critical' and x.resolved_at is null and x.read_at is null
          and x.created_at <= waits.created_at and not exists (select 1 from private.notification_deliveries d where d.notification_id = x.id)));
    else
      -- It is that of the hour they have now, unless they have read or heard that one, or it waits as well.
      key := 'summary:' || this_slot || ':' || waits.day || ':' || coalesce(case this_slot when 'evening' then who.evening_at else who.morning_at end, 'usual');
      if key <> waits.item_key then
        if exists (select 1 from public.notifications o where o.farm_id = for_farm and o.user_id = for_user and o.kind = 'summary' and o.item_key = key
            and (o.read_at is not null or exists (select 1 from private.notification_deliveries d
              where d.notification_id = o.id and d.status not in ('failed', 'expired', 'cancelled')))) then
          perform private.call_off(waits.id, false, at);
          continue;
        end if;
        update public.notifications n set item_key = key where n.id = waits.id
          and not exists (select 1 from public.notifications o where o.farm_id = for_farm and o.user_id = for_user and o.kind = 'summary' and o.item_key = key);
      end if;
      -- The evening speaks of the day after. When that day has come by the time it goes, the
      -- summary of its morning says it, or this one does, as of today.
      about := greatest(here, waits.day + case this_slot when 'evening' then 1 else 0 end);
      if not known ? about::text then
        known := known || jsonb_build_object(about::text, private.items_of(for_farm, about));
      end if;
      said := case when this_slot = 'evening' and about = here and who.morning and (private.summary_moment(here, who.morning_at, who.zone) > at
          or exists (select 1 from public.notifications m where m.farm_id = for_farm and m.user_id = for_user and m.kind = 'summary'
            and m.item_key like 'summary:morning:' || here || ':%' and (m.resolved_at is null or private.is_out(m.id, at)))) then '[]'
        else private.things_to_tell(for_farm, for_user, about, this_slot = 'morning', known -> about::text) end;
      this_slot := case when this_slot = 'evening' and about > here then 'evening' else 'morning' end;
    end if;
    if jsonb_array_length(said) = 0 then
      update public.notifications n set resolved_at = at where n.id = waits.id;
    else
      update public.notifications n
        set details = private.summary_of(this_slot, said),
          priority = case when waits.priority = 'critical' and said -> 0 ->> 'priority' = 'critical' then 'critical'
            when said -> 0 ->> 'priority' = 'normal' then 'normal' else 'high' end
      where n.id = waits.id and n.details::jsonb is distinct from private.summary_of(this_slot, said)::jsonb;
    end if;
  end loop;

  -- What was urgent, and was said nowhere but in what goes nowhere now, is said by itself.
  if called_off is not null then
    urgent := array(
      select x.id from public.notifications x
      where x.farm_id = for_farm and x.user_id = for_user and x.kind <> 'summary' and x.priority = 'critical' and x.resolved_at is null and x.read_at is null
        and x.created_at <= called_off and not exists (
          select 1 from public.notifications s join private.notification_deliveries d on d.notification_id = s.id and d.status <> 'cancelled'
          where s.id = x.id or (s.farm_id = for_farm and s.user_id = for_user and s.kind = 'summary' and s.created_at >= x.created_at)));
    update private.notification_alerts a set told = greatest(a.told - 1, 0) where a.notification_id = any (urgent);
    perform private.alert(for_farm, for_user, urgent, at);
  end if;

  -- What was put to a later hour, when the hour they have now has passed: it is told after all,
  -- unless it would have gone hours ago.
  for waits in
    select o.slot, o.on_day, private.after_quiet(m.moment, who.quiet_from, who.quiet_until, who.zone) > at - interval '3 hours' as in_time
    from private.notification_people p cross join lateral (values ('evening', p.evening_owed, who.evening_at), ('morning', p.morning_owed, who.morning_at)) o(slot, on_day, hour)
      cross join lateral (select private.summary_moment(o.on_day, o.hour, who.zone) as moment) m
    where p.farm_id = for_farm and p.user_id = for_user and o.on_day is not null and m.moment <= at
  loop
    if waits.in_time then
      perform private.tell(for_farm, for_user, waits.slot, waits.on_day, at, known -> waits.on_day::text);
    end if;
    update private.notification_people p
      set morning_owed = case when waits.slot <> 'morning' then p.morning_owed end, evening_owed = case when waits.slot <> 'evening' then p.evening_owed end
      where p.farm_id = for_farm and p.user_id = for_user;
  end loop;

  -- What is over by now leaves the queue at once, and not only when its turn comes.
  update private.notification_deliveries d set status = 'cancelled', settled_at = at from public.notifications n
  where n.id = d.notification_id and n.farm_id = for_farm and n.user_id = for_user and n.resolved_at is not null and d.status = 'queued';
  -- What waits for the end of the quiet hours waits for the end of those they have now.
  update private.notification_deliveries d set next_at = q.from_then, expires_at = q.from_then + (d.expires_at - d.next_at)
  from public.notifications n cross join lateral (
    select case when n.priority = 'critical' and who.urgent_anytime then at else private.after_quiet(at, who.quiet_from, who.quiet_until, who.zone) end as from_then) q
  where n.id = d.notification_id and n.farm_id = for_farm and n.user_id = for_user and d.status = 'queued' and d.attempts = 0
    and d.next_at > at and d.next_at <> q.from_then;
  return known;
end $$;

-- As in 0035. With the summary of a day, whatever hour it had before, nothing is owed of it.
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
  -- That of the day is told with this one, whatever hour it had before.
  update private.notification_people p
    set morning_owed = case when this_slot <> 'morning' then p.morning_owed end, evening_owed = case when this_slot <> 'evening' then p.evening_owed end
    where p.farm_id = for_farm and p.user_id = for_user and num_nonnulls(p.morning_owed, p.evening_owed) > 0;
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

-- As in 0035. Whoever had the summary of a day, or did not want it, and then chooses an hour that has
-- passed, has chosen for the days to come.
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
    -- Without a slot, `next_at` is when they chose. An hour that had passed by then brings no second summary of its day.
    while person.slot is null and planned.moment <= person.next_at and exists (
      select 1 from public.notifications n where n.farm_id = person.farm_id and n.user_id = person.user_id and n.kind = 'summary'
        and n.item_key like 'summary:' || planned.slot || ':' || planned.on_day || ':%')
    loop
      select * into planned from private.next_summary(person.farm_id, person.user_id, planned.moment);
    end loop;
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

revoke all on function private.summary_moment(date, text, text), private.comes_at(public.notifications, boolean, text, text, text),
  private.is_out(uuid, timestamptz), private.call_off(uuid, boolean, timestamptz) from public, anon, authenticated, service_role;

commit;
