begin;

-- Telling people what a farm has to see to.
--
-- Until now one push a day said how many things there were (0010). Nobody could say when
-- or of what, nothing was kept of it, and a push that did not go was lost. From here on
-- each thing that a person is told is a row of theirs, written before anything is sent:
-- the bell of the app shows them, and a run that is made twice finds them there and
-- tells nothing twice.
--
--   what is urgent  (an emergency, a feed that has run out, ...) goes out by itself,
--                   within a minute of reaching the server
--   the rest        is said together in the summary, at the hour of the person
--   a task          can have a reminder of its own, and is told to whoever it is given to
--
-- This migration changes nothing that people receive: the summary of 0010 goes on. The
-- last one (0030) starts the minute that calls all this.

-- What each person wants to be told ---------------------------------------------------
-- One row for a person in a farm, for all their phones. An empty value is the usual one,
-- and somebody without a row has never changed anything: they get what they always did,
-- the summary at 07:00 universal time. The hours that they choose are those of the clock
-- where they are, in `time_zone`, also when that clock changes for the summer.
create table public.notification_preferences (
  farm_id uuid not null,
  user_id uuid not null,
  -- Anything at all from this farm. The usual: yes.
  enabled boolean,
  -- What it is about. The usual: all of it, but for the money, which only the owner can ask for.
  urgent boolean,
  health boolean,
  breeding boolean,
  stocks boolean,
  cleaning boolean,
  equipment boolean,
  tasks boolean,
  money boolean,
  -- How many days before. The usual: 3 for a care, 7 for a lambing, 0 for a cleaning, 3 for a service, 0 for a task, 3 for a payment.
  health_days integer constraint notification_preferences_health_days_check check (health_days between 0 and 14),
  breeding_days integer constraint notification_preferences_breeding_days_check check (breeding_days between 0 and 14),
  cleaning_days integer constraint notification_preferences_cleaning_days_check check (cleaning_days between 0 and 14),
  equipment_days integer constraint notification_preferences_equipment_days_check check (equipment_days between 0 and 14),
  task_days integer constraint notification_preferences_task_days_check check (task_days between 0 and 14),
  money_days integer constraint notification_preferences_money_days_check check (money_days between 0 and 14),
  -- The summaries. The usual: one in the morning, at 07:00 universal time, and none in the evening.
  morning boolean,
  morning_at text constraint notification_preferences_morning_at_check check (morning_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  evening_at text constraint notification_preferences_evening_at_check check (evening_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  -- The hours when nothing comes, both or none. What is urgent comes all the same, unless the person says no.
  quiet_from text constraint notification_preferences_quiet_from_check check (quiet_from ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  quiet_until text constraint notification_preferences_quiet_until_check check (quiet_until ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  urgent_anytime boolean,
  -- Names and amounts of money on a locked phone, and a word on the money of each month. The usual: no.
  money_details boolean,
  money_monthly boolean,
  -- How long what was told is kept. The usual: 90 days.
  keep_days integer constraint notification_preferences_keep_days_check check (keep_days between 7 and 365),
  time_zone text constraint notification_preferences_time_zone_check check (length(time_zone) between 1 and 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (farm_id, user_id),
  constraint notification_preferences_member_fkey foreign key (farm_id, user_id)
    references public.farm_members (farm_id, user_id) on delete cascade
);
create index notification_preferences_updated_idx on public.notification_preferences (farm_id, updated_at, user_id);
create trigger notification_preferences_updated_at before insert or update on public.notification_preferences
  for each row execute function public.set_updated_at();

-- What each person was told -------------------------------------------------------------
-- A row is one word on one thing: `item_key` is the thing (see private.reminder_items) and
-- `stage` how far it has come, so that the same is not said again as long as nothing has
-- changed. When the thing is settled, or a later stage takes its place, `resolved_at`
-- says so. `details` holds what the words are made of, as a text: each phone writes them
-- in its own language.
--
-- The person says that they have read it, opened it from a push, or put it away. The rest
-- is the server's.
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null,
  user_id uuid not null,
  kind text not null constraint notifications_kind_check check (kind ~ '^[a-z]{1,20}$'),
  category text not null constraint notifications_category_check check (category ~ '^[a-z]{1,20}$'),
  priority text not null constraint notifications_priority_check check (priority in ('critical', 'high', 'normal')),
  item_key text not null constraint notifications_item_key_check check (length(item_key) between 1 and 200),
  stage text not null constraint notifications_stage_check check (stage ~ '^[a-z]{1,20}$'),
  day date,
  details text not null constraint notifications_details_check check (length(details) <= 8000 and jsonb_typeof(details::jsonb) = 'object'),
  read_at timestamptz,
  opened_at timestamptz,
  dismissed_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notifications_member_fkey foreign key (farm_id, user_id)
    references public.farm_members (farm_id, user_id) on delete cascade
);
create unique index notifications_once_idx on public.notifications (user_id, farm_id, item_key, stage) where resolved_at is null;
-- A summary and a reminder are of one moment: once, whatever becomes of them.
create unique index notifications_moment_idx on public.notifications (user_id, farm_id, item_key) where kind in ('summary', 'reminder', 'month');
create index notifications_updated_idx on public.notifications (farm_id, user_id, updated_at, id);
create trigger notifications_updated_at before insert or update on public.notifications
  for each row execute function public.set_updated_at();

-- What a phone says of itself, beside its token: its clock, whether it wants a sound and a
-- vibration, and the reminders of tasks that it gives by itself, without the server, by
-- their keys. `app_level` is what its app understands: an app of before this sends none
-- of it, and is written to as it always was.
alter table public.push_tokens
  add column app_level integer not null default 1,
  add column time_zone text constraint push_tokens_time_zone_check check (length(time_zone) between 1 and 64),
  add column sound boolean not null default true,
  add column vibration boolean not null default true,
  add column own_reminders text[] not null default '{}' constraint push_tokens_own_reminders_check check (cardinality(own_reminders) <= 100);

-- Someone who signs out without a connection leaves their registration behind. It goes when
-- the next person registers the phone (0020). A person who signs in there and wants no
-- notifications registers nothing: their app says by this that the phone is no longer the
-- other's. `phone` is a name that the app made up for the phone, and that only the phone knows.
create function public.release_phone(phone text) returns void
language sql security definer set search_path = '' as $$
  delete from public.push_tokens t where t.device_id = phone and t.user_id <> (select auth.uid())
$$;

-- What the server keeps for itself --------------------------------------------------------

-- When each person is looked at next, and for which summary: of the morning or of the
-- evening of `on_day`. Without a `slot` it is only to be worked out, as somebody has
-- joined or chosen another hour. `looked_at` is the hour of the last summary.
create table private.notification_people (
  farm_id uuid not null,
  user_id uuid not null,
  looked_at timestamptz not null default now(),
  next_at timestamptz not null default now(),
  slot text constraint notification_people_slot_check check (slot in ('morning', 'evening')),
  on_day date,
  primary key (farm_id, user_id),
  constraint notification_people_member_fkey foreign key (farm_id, user_id)
    references public.farm_members (farm_id, user_id) on delete cascade
);
create index notification_people_next_idx on private.notification_people (next_at);

-- Where something changed since the last minute, and who changed it: that person knows.
-- Rows are only added and taken away: two phones that write at the same time never wait
-- for each other here.
create table private.farm_changes (
  id bigint generated always as identity primary key,
  farm_id uuid not null,
  subject uuid,
  actor uuid,
  at timestamptz not null default now()
);

-- How many times something urgent was told to its person, by itself or in a summary, and
-- when it last was.
create table private.notification_alerts (
  notification_id uuid primary key references public.notifications (id) on delete cascade,
  told smallint not null default 1,
  told_at timestamptz not null
);

-- One row for each phone that a notification goes to.
--   queued     to send, from `next_at` on
--   sending    handed to the function that sends, which has until `next_at` to say how it went
--   accepted   Expo has taken it and given a ticket: it has reached no phone yet
--   passed_on  Google or Apple has taken it from Expo. Nobody says whether the phone showed it
--   failed     it was refused for good, or tried too many times
--   expired    its time had passed
--   cancelled  what it was about was settled first, or that phone is no longer written to
--   unknown    Expo never said what became of it
create table private.notification_deliveries (
  id bigint generated always as identity primary key,
  notification_id uuid not null references public.notifications (id) on delete cascade,
  registration uuid not null,
  -- The first time it is told is 1. What is urgent can be told again.
  round smallint not null default 1,
  status text not null default 'queued' constraint notification_deliveries_status_check
    check (status in ('queued', 'sending', 'accepted', 'passed_on', 'failed', 'expired', 'cancelled', 'unknown')),
  attempts smallint not null default 0,
  next_at timestamptz not null,
  expires_at timestamptz not null,
  -- The token it was sent to, which can be another one by the time the answer comes.
  token text,
  ticket text,
  error text,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  settled_at timestamptz,
  unique (notification_id, registration, round)
);
create index notification_deliveries_next_idx on private.notification_deliveries (next_at) where status in ('queued', 'sending', 'accepted');

-- What went wrong, for whoever looks after the server.
create table private.notification_failures (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  step text not null,
  farm_id uuid,
  message text
);
-- The last minute that ran and the last time the sender answered: one row.
create table private.notification_state (
  only_one boolean primary key default true constraint notification_state_only_one_check check (only_one),
  last_run_at timestamptz,
  last_sent_at timestamptz
);
insert into private.notification_state default values;

-- Access ------------------------------------------------------------------------------------
-- The same two layers as the other tables. A person sees and changes what is theirs, and
-- only in a farm they are in today. Of a notification they change the three moments.

revoke all on public.notification_preferences, public.notifications from anon, authenticated, service_role;
revoke all on private.notification_people, private.farm_changes, private.notification_alerts, private.notification_deliveries,
  private.notification_failures, private.notification_state from public, anon, authenticated, service_role;
grant select, insert, update on public.notification_preferences to authenticated;
grant select on public.notifications to authenticated;
grant update (read_at, opened_at, dismissed_at) on public.notifications to authenticated;

alter table public.notification_preferences enable row level security;
alter table public.notifications enable row level security;
alter table private.notification_people enable row level security;
alter table private.farm_changes enable row level security;
alter table private.notification_alerts enable row level security;
alter table private.notification_deliveries enable row level security;
alter table private.notification_failures enable row level security;
alter table private.notification_state enable row level security;

create policy notification_preferences_select on public.notification_preferences for select to authenticated
  using (user_id = (select auth.uid()) and private.is_farm_member(farm_id));
create policy notification_preferences_insert on public.notification_preferences for insert to authenticated
  with check (user_id = (select auth.uid()) and private.is_farm_member(farm_id));
create policy notification_preferences_update on public.notification_preferences for update to authenticated
  using (user_id = (select auth.uid()) and private.is_farm_member(farm_id))
  with check (user_id = (select auth.uid()) and private.is_farm_member(farm_id));

create policy notifications_select on public.notifications for select to authenticated
  using (user_id = (select auth.uid()) and private.is_farm_member(farm_id));
create policy notifications_update on public.notifications for update to authenticated
  using (user_id = (select auth.uid()) and private.is_farm_member(farm_id))
  with check (user_id = (select auth.uid()) and private.is_farm_member(farm_id));

-- Time ---------------------------------------------------------------------------------------

-- A time zone that the database knows, or nothing: a phone can have one of its own making.
create function private.known_zone(zone text) returns text
language plpgsql stable set search_path = '' as $$
begin
  perform now() at time zone zone;
  return zone;
exception when others then
  return null;
end $$;

-- The moment itself, or the end of the quiet hours it falls in. They can go over midnight.
create function private.after_quiet(moment timestamptz, quiet_from text, quiet_until text, zone text) returns timestamptz
language sql stable set search_path = '' as $$
  select case
    when quiet_from is null or quiet_until is null or quiet_from = quiet_until then moment
    when quiet_from < quiet_until then case when hour >= quiet_from and hour < quiet_until then (day + quiet_until::time) at time zone zone else moment end
    when hour >= quiet_from then ((day + 1) + quiet_until::time) at time zone zone
    when hour < quiet_until then (day + quiet_until::time) at time zone zone
    else moment end
  from (select to_char(moment at time zone zone, 'HH24:MI') as hour, (moment at time zone zone)::date as day) here
$$;

-- What there is to tell -----------------------------------------------------------------------

-- The people of a farm today, with what each has chosen, or the usual in its place. The
-- clock is that of their preferences, or of the phone they used last.
create function private.people_to_tell(for_farm uuid, for_user uuid default null)
returns table (user_id uuid, is_owner boolean, enabled boolean, urgent boolean, health boolean, breeding boolean, stocks boolean, cleaning boolean,
  equipment boolean, tasks boolean, money boolean, health_days integer, breeding_days integer, cleaning_days integer, equipment_days integer,
  task_days integer, money_days integer, morning boolean, morning_at text, evening_at text, quiet_from text, quiet_until text, urgent_anytime boolean,
  money_details boolean, money_monthly boolean, keep_days integer, zone text)
language sql stable set search_path = '' as $$
  select m.user_id, f.owner_id = m.user_id, coalesce(p.enabled, true), coalesce(p.urgent, true), coalesce(p.health, true), coalesce(p.breeding, true),
    coalesce(p.stocks, true), coalesce(p.cleaning, true), coalesce(p.equipment, true), coalesce(p.tasks, true),
    f.owner_id = m.user_id and coalesce(p.money, false),
    coalesce(p.health_days, 3), coalesce(p.breeding_days, 7), coalesce(p.cleaning_days, 0), coalesce(p.equipment_days, 3), coalesce(p.task_days, 0),
    coalesce(p.money_days, 3), coalesce(p.morning, true), p.morning_at, p.evening_at, p.quiet_from, p.quiet_until, coalesce(p.urgent_anytime, true),
    coalesce(p.money_details, false), coalesce(p.money_monthly, false), coalesce(p.keep_days, 90),
    coalesce(private.known_zone(p.time_zone), private.known_zone(
      (select t.time_zone from public.push_tokens t where t.user_id = m.user_id and t.time_zone is not null order by t.updated_at desc limit 1)), 'UTC')
  from public.farm_members m
    join public.farms f on f.id = m.farm_id and f.deleted_at is null
    left join public.notification_preferences p on p.farm_id = m.farm_id and p.user_id = m.user_id
  where m.farm_id = for_farm and m.deleted_at is null and (for_user is null or m.user_id = for_user)
$$;

-- What buyers still owe, for the owner of the farm alone: one line for a buyer, or for a
-- sale whose buyer was not named. `day` is the first day the owner gave to be paid by,
-- or a month after the sale. The amounts are never part of a notification.
create function private.money_owed(for_farm uuid)
returns table (item_key text, day date, owed numeric, details jsonb)
language sql stable set search_path = '' as $$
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
$$;

-- Whether a task is for this person: given to them, to nobody, or to someone who has left.
create function private.is_task_of(t public.farm_tasks, person uuid) returns boolean
language sql stable set search_path = '' as $$
  select t.assigned_to is null or t.assigned_to = person or not exists (
    select 1 from public.farm_members m where m.farm_id = t.farm_id and m.user_id = t.assigned_to and m.deleted_at is null)
$$;

-- The one reminder that a task as it stands has. Put on another day or hour it has another
-- one. The phone makes the same key (src/features/notifications/own-notifications.ts).
create function private.reminder_key(t public.farm_tasks) returns text
language sql stable set search_path = '' as $$
  select 'reminder:' || t.id || ':' || to_char(t.due_on, 'YYYY-MM-DD') || ':' || coalesce(t.due_at, 'day') || ':' || t.remind_before
$$;

-- How far a thing has come on a day:
--   soon, today, late   by its day
--   overdue             a lambing that is more than three days late: someone has to look
--   low, empty          a stock
--   broken, urgent      a tool to repair, and one that cannot wait
--   open                an emergency
create function private.notice_stage(kind text, state text, day date, on_day date, pressing boolean) returns text
language sql immutable set search_path = '' as $$
  select case
    when state = 'broken' and pressing then 'urgent'
    when state <> 'due' then state
    when day > on_day then 'soon'
    when day = on_day then 'today'
    when kind = 'lambing' and on_day - day > 3 then 'overdue'
    else 'late' end
$$;

-- What is said at once, what comes first, and the rest. A lambing that nobody has noted
-- for two weeks is a matter of the farm's notes, no longer of the ewe.
create function private.notice_priority(kind text, stage text, day date, on_day date, pressing boolean) returns text
language sql immutable set search_path = '' as $$
  select case
    when kind = 'emergency' or stage = 'urgent' then 'critical'
    when stage = 'empty' and pressing then 'critical'
    when stage = 'overdue' and on_day - day <= 14 then 'critical'
    when kind = 'care' and stage in ('today', 'late') then 'high'
    when kind in ('lambing', 'feed', 'supply', 'service', 'repair') then 'high'
    when kind = 'task' and pressing and stage in ('today', 'late') then 'high'
    when kind = 'payment' and stage = 'late' then 'high'
    else 'normal' end
$$;

create function private.notice_category(kind text) returns text
language sql immutable set search_path = '' as $$
  select case kind
    when 'care' then 'health' when 'emergency' then 'health' when 'lambing' then 'breeding' when 'feed' then 'stocks' when 'supply' then 'stocks'
    when 'cleaning' then 'cleaning' when 'washing' then 'cleaning' when 'service' then 'equipment' when 'repair' then 'equipment'
    when 'payment' then 'money' when 'month' then 'money' when 'summary' then 'summary' else 'tasks' end
$$;

-- What a farm has to see to on a day, as one value: it is the same for all its people, and
-- the longest part of the work on a big farm. Whoever tells several of them asks for it once.
create function private.items_of(for_farm uuid, on_day date) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(i) - 'animals'), '[]') from private.reminder_items(for_farm, on_day, 14) i
$$;

-- What a person is to be told of on a day, as they have chosen: what is urgent whatever it
-- is about, and the rest by what it is about and how many days before. To someone who
-- wants nothing at once, what is urgent is one of the others. Without `ahead` only what is
-- for that day or before it. `items` is what the farm has to see to on that day, when it is
-- known already. A list of objects, the most pressing first.
create function private.things_to_tell(for_farm uuid, for_user uuid, on_day date, ahead boolean default true, items jsonb default null) returns jsonb
language sql stable set search_path = '' as $$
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
$$;

-- Writing it down -----------------------------------------------------------------------------

-- Puts a notification on its way to the phones of its person: after their quiet hours,
-- unless it is urgent and they let that through, and for as long as it is worth
-- something. A reminder is not sent to a phone that gives it by itself.
create function private.send_out(notification uuid, at timestamptz, this_round integer default 1) returns void
language sql set search_path = '' as $$
  insert into private.notification_deliveries (notification_id, registration, round, next_at, expires_at)
  select n.id, t.id, this_round, q.from_then, q.from_then + case n.kind when 'reminder' then interval '3 hours' when 'summary' then interval '12 hours' else interval '24 hours' end
  from public.notifications n
    cross join lateral private.people_to_tell(n.farm_id, n.user_id) w
    join public.push_tokens t on t.farm_id = n.farm_id and t.user_id = n.user_id
    cross join lateral (select case when n.priority = 'critical' and w.urgent_anytime then at
      else private.after_quiet(at, w.quiet_from, w.quiet_until, w.zone) end as from_then) q
  where n.id = notification and w.enabled and not (n.kind = 'reminder' and n.item_key = any (t.own_reminders))
  on conflict do nothing
$$;

-- Notes that these were told once more.
create function private.note_told(ids uuid[], at timestamptz) returns void
language sql set search_path = '' as $$
  insert into private.notification_alerts as a (notification_id, told_at) select id, at from unnest(ids) id
  on conflict (notification_id) do update set told = a.told + 1, told_at = excluded.told_at
$$;

-- Sends what is urgent by itself, and more than three things together.
create function private.alert(for_farm uuid, for_user uuid, ids uuid[], at timestamptz) returns void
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
end $$;

-- Brings what a person was told in step with what there is to tell. What is settled, and
-- what a later stage has replaced, is over; what is new is written down: all of it for a
-- summary (`whole`), or only what is urgent. This person is told nothing about what they
-- have just written themselves: the changes are looked up here, after the things, as
-- somebody can write one while the run is under way. Gives the urgent ones that are new to
-- them.
create function private.write_down(for_farm uuid, for_user uuid, things jsonb, whole boolean, at timestamptz) returns uuid[]
language sql set search_path = '' as $$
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
$$;

-- The summary of a person, at their hour. What is new by then is written down with it,
-- and the most urgent of it comes first: the two never ring one after the other. In the
-- evening it is for the day after. Nothing to see to, nothing is sent. Someone who wants
-- no summary in the morning is still told of what is urgent: once, and again after a day
-- as long as they have not read it and it is not settled, three times in all.
create function private.tell(for_farm uuid, for_user uuid, this_slot text, this_day date, at timestamptz, items jsonb default null) returns void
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
end $$;

-- What a change means for the people of a farm: what it settles is over for all of them,
-- what is urgent goes out, and whoever was given a task hears of it. `changes` are the
-- things that changed, each with who changed it.
create function private.look_again(for_farm uuid, changes jsonb, at timestamptz) returns void
language plpgsql set search_path = '' as $$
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
end $$;

-- The reminders of tasks, each at its moment: so long before the hour of the task, or
-- before the hour of the person's morning when it has none. The moment is worked out from
-- the task as it stands: one that is done, removed or put off reminds of nothing by itself.
-- The people of a farm are asked for once, however many of its tasks are near.
create function private.remind_of_tasks(at timestamptz) returns void
language plpgsql set search_path = '' as $$
declare
  found_one record;
  written uuid;
begin
  for found_one in
    with near as materialized (
      -- Only what is near in any time zone is looked at more closely.
      select t as task, t.farm_id from public.farm_tasks t
      where t.remind_before is not null and t.completed_at is null and t.deleted_at is null
        and t.due_on between ((at at time zone 'UTC') - interval '2 days')::date and ((at at time zone 'UTC') + interval '9 days')::date
        and t.due_on + coalesce(t.due_at, '07:00')::time - make_interval(mins => t.remind_before)
          between (at at time zone 'UTC') - interval '35 hours' and (at at time zone 'UTC') + interval '35 hours'
    ), people as materialized (
      select f.farm_id, w.user_id, w.morning_at, w.zone
      from (select distinct n.farm_id from near n) f cross join lateral private.people_to_tell(f.farm_id) w where w.enabled and w.tasks
    )
    select n.farm_id, p.user_id, private.reminder_key(n.task) as item_key, (n.task).important, (n.task).due_on,
      jsonb_strip_nulls(jsonb_build_object('id', (n.task).id, 'title', (n.task).title, 'at', (n.task).due_at)) as details
    from near n join people p on p.farm_id = n.farm_id
      cross join lateral (select ((n.task).due_on + coalesce((n.task).due_at, p.morning_at, '07:00')::time)
        at time zone (case when (n.task).due_at is null and p.morning_at is null then 'UTC' else p.zone end) - make_interval(mins => (n.task).remind_before) as moment) r
    where r.moment <= at and r.moment > at - interval '3 hours'
      -- A task that was entered after the moment had passed: whoever entered it knows.
      and r.moment >= (n.task).created_at - interval '5 minutes'
      and private.is_task_of(n.task, p.user_id)
      and not exists (select 1 from public.notifications x where x.farm_id = n.farm_id and x.user_id = p.user_id and x.item_key = private.reminder_key(n.task))
  loop
    written := null;
    insert into public.notifications (farm_id, user_id, kind, category, priority, item_key, stage, day, details, created_at)
    values (found_one.farm_id, found_one.user_id, 'reminder', 'tasks', case when found_one.important then 'high' else 'normal' end, found_one.item_key,
      'sent', found_one.due_on, found_one.details::text, at)
    on conflict do nothing returning id into written;
    if written is not null then
      perform private.send_out(written, at);
    end if;
  end loop;
end $$;

-- Every minute -----------------------------------------------------------------------------------

create function private.note_failure(this_step text, this_farm uuid, words text) returns void
language sql set search_path = '' as $$
  insert into private.notification_failures (step, farm_id, message) values (this_step, this_farm, left(words, 500))
$$;

-- The next summary of a person after a moment, and the day it is of where they are.
create function private.next_summary(for_farm uuid, for_user uuid, after timestamptz) returns table (moment timestamptz, slot text, on_day date)
language sql stable set search_path = '' as $$
  select s.moment, s.slot, (s.moment at time zone w.zone)::date
  from private.people_to_tell(for_farm, for_user) w cross join lateral (
    -- Without an hour of their own the summary comes when it always did, by the universal clock.
    select ((after at time zone w.zone)::date + n + coalesce(w.morning_at, '07:00')::time)
      at time zone (case when w.morning_at is null then 'UTC' else w.zone end) as moment, 'morning' as slot
    from generate_series(-1, 2) n
    union all
    select ((after at time zone w.zone)::date + n + w.evening_at::time) at time zone w.zone, 'evening'
    from generate_series(-1, 2) n where w.evening_at is not null) s
  where s.moment > after order by s.moment, s.slot desc limit 1
$$;

-- Calls the function that sends, when something waits for it. Its address and its key are
-- in the vault, as before (0010). Embedded Postgres has neither a vault nor a network.
create function private.call_sender() returns boolean
language plpgsql set search_path = '' as $$
declare
  endpoint text;
  auth_key text;
begin
  if to_regclass('vault.decrypted_secrets') is null or to_regnamespace('net') is null then
    return false;
  end if;
  select max(s.decrypted_secret) filter (where s.name = 'reminders_url'), max(s.decrypted_secret) filter (where s.name = 'reminders_cron_secret')
    into endpoint, auth_key from vault.decrypted_secrets s where s.name in ('reminders_url', 'reminders_cron_secret');
  if endpoint is null or auth_key is null then
    return false;
  end if;
  perform net.http_post(url := endpoint, headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', auth_key),
    body := '{"mode":"run"}'::jsonb, timeout_milliseconds := 60000);
  return true;
end $$;

-- What is done each minute: the farms where something changed, the reminders of tasks
-- whose moment has come, and the people whose hour it is. With nothing to do it asks a
-- few empty tables and ends. One run at a time; a farm that fails is noted and holds
-- nobody else back; and it stops after some seconds, so that phones which read in the
-- meantime miss nothing (see secondsReadAgain in pull.ts): the next minute goes on. The
-- changes have a part of that time, so that a busy minute leaves some for the summaries.
create function private.notifications_tick(at timestamptz default now(), longest interval default '15 seconds') returns void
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
end $$;

-- Once a night: what is older than the person wants to keep, unless it still waits for
-- someone who is in the farm, and what the server noted for itself. The run of each minute
-- takes the changes away as it goes: those of a day ago are left from a time when it was
-- turned off, and nobody is to hear of them any more.
create function private.notifications_clean(at timestamptz default now()) returns void
language plpgsql set search_path = '' as $$
begin
  delete from public.notifications n
  where (n.resolved_at is not null or n.kind in ('summary', 'reminder', 'month') or not exists (
      select 1 from public.farm_members m join public.farms f on f.id = m.farm_id
      where m.farm_id = n.farm_id and m.user_id = n.user_id and m.deleted_at is null and f.deleted_at is null))
    and n.created_at < at - make_interval(days => coalesce(
      (select p.keep_days from public.notification_preferences p where p.farm_id = n.farm_id and p.user_id = n.user_id), 90));
  delete from private.notification_deliveries d where d.settled_at < at - interval '30 days';
  delete from private.notification_failures f where f.at < notifications_clean.at - interval '30 days';
  delete from private.farm_changes c where c.at < notifications_clean.at - interval '1 day';
  -- The scheduler keeps a line for each run, and one runs each minute.
  if to_regclass('cron.job_run_details') is not null then
    begin
      execute $clean$delete from cron.job_run_details d using cron.job j
        where j.jobid = d.jobid and j.jobname in ('notifications', 'notifications-clean') and d.start_time < now() - interval '3 days'$clean$;
    exception when others then
      perform private.note_failure('clean', null, sqlerrm);
    end;
  end if;
end $$;

-- What the sender asks and answers ---------------------------------------------------------------
-- The function on the edge holds no rule: it is handed what to send, and says how it went.

-- Hands over what is to send now, the most urgent first. What has expired, was settled or
-- read in the meantime, or is for a phone or a person that is no longer written to, ends
-- here. What was handed over and never answered for comes again after three minutes: the
-- phone shows the two as one (see `tag` in messages.ts).
create function public.claim_notification_deliveries(most integer default 500, at timestamptz default now())
returns table (delivery bigint, token text, app_level integer, platform text, language text, sound boolean, vibration boolean, notification uuid,
  farm uuid, person uuid, farm_name text, kind text, priority text, item_key text, stage text, day date, today date, details text,
  money_details boolean, owed numeric, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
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
end $$;

-- How the sending went, for each of them: a ticket when Expo has taken it, or an error, and
-- whether to try again. The pause doubles each time, up to an hour, and is never the same
-- for all; eight times is enough. A token that Expo no longer knows is forgotten, unless
-- the phone has registered another one since.
create function public.settle_notification_deliveries(results jsonb, at timestamptz default now()) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update private.notification_deliveries d
    set status = 'accepted', ticket = r.ticket, error = null, accepted_at = at, next_at = at + interval '15 minutes'
  from jsonb_to_recordset(results) as r(delivery bigint, ticket text) where r.ticket is not null and d.id = r.delivery and d.status = 'sending';
  perform private.settle_failed_deliveries(results, 'sending', at);
  update private.notification_state set last_sent_at = at where only_one;
end $$;

create function private.settle_failed_deliveries(results jsonb, from_status text, at timestamptz) returns void
language sql set search_path = '' as $$
  with failed as (
    update private.notification_deliveries d
      set status = case when r.retry and d.attempts < 8 then 'queued' else 'failed' end, error = r.error, ticket = null,
        next_at = at + make_interval(secs => greatest(coalesce(r.after, 0), least(60 * 2 ^ (d.attempts - 1), 3600) * (1 + random() * 0.25))),
        settled_at = case when r.retry and d.attempts < 8 then null else at end
    from jsonb_to_recordset(results) as r(delivery bigint, error text, retry boolean, after integer)
    where r.error is not null and d.id = r.delivery and d.status = from_status
    returning d.registration, d.token, d.error)
  delete from public.push_tokens t using failed f where f.error = 'DeviceNotRegistered' and t.id = f.registration and t.token = f.token
$$;

-- The tickets to ask Expo about, a quarter of an hour after it took them. It keeps the
-- answer for a day.
create function public.claim_notification_receipts(most integer default 1000, at timestamptz default now()) returns table (delivery bigint, ticket text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  update private.notification_deliveries d set status = 'unknown', settled_at = at
  where d.status = 'accepted' and d.next_at <= at and d.accepted_at <= at - interval '23 hours';
  return query
  update private.notification_deliveries d set next_at = at + interval '15 minutes'
  where d.id in (select q.id from private.notification_deliveries q where q.status = 'accepted' and q.next_at <= at order by q.next_at, q.id limit most for update skip locked)
  returning d.id, d.ticket;
end $$;

create function public.settle_notification_receipts(results jsonb, at timestamptz default now()) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update private.notification_deliveries d set status = 'passed_on', error = null, settled_at = at
  from jsonb_to_recordset(results) as r(delivery bigint, ok boolean) where r.ok and d.id = r.delivery and d.status = 'accepted';
  perform private.settle_failed_deliveries(results, 'accepted', at);
end $$;

-- How the sending does, for whoever looks after the server.
create function public.notification_health(at timestamptz default now()) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'last_run_at', (select last_run_at from private.notification_state),
    'last_sent_at', (select last_sent_at from private.notification_state),
    'waiting', (select count(*) from private.notification_deliveries where status in ('queued', 'sending')),
    'waiting_since', (select min(next_at) from private.notification_deliveries where status in ('queued', 'sending')),
    'last_day', (select coalesce(jsonb_object_agg(status, total), '{}') from (
      select status, count(*) as total from private.notification_deliveries where created_at > at - interval '1 day' group by status) s),
    'errors', (select coalesce(jsonb_object_agg(error, total), '{}') from (
      select error, count(*) as total from private.notification_deliveries where created_at > at - interval '1 day' and error is not null group by error) e),
    'written_down', (select count(*) from public.notifications where created_at > at - interval '1 day'),
    'opened', (select count(*) from public.notifications where opened_at > at - interval '1 day'),
    'failures', (select coalesce(jsonb_agg(jsonb_build_object('at', f.at, 'step', f.step, 'message', f.message) order by f.at desc), '[]')
      from (select * from private.notification_failures order by id desc limit 5) f))
$$;

-- What starts it -----------------------------------------------------------------------------------

-- Notes that something of a farm changed, and who changed it. Whatever goes wrong here,
-- the farm's own row is written, and the log of the database says what it was.
create function private.note_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.farm_changes (farm_id, subject, actor) values (new.farm_id, (to_jsonb(new) ->> tg_argv[0])::uuid, auth.uid());
  return null;
exception when others then
  raise warning 'A change was not noted for the notifications: %', sqlerrm;
  return null;
end $$;

-- Only what can settle something, or be urgent. Of an animal, that it has left the flock.
create trigger note_change after insert or update on public.sheep_health_records for each row execute function private.note_change('id');
create trigger note_change after insert or update on public.sheep_matings for each row execute function private.note_change('id');
create trigger note_change after insert or update on public.feed_items for each row execute function private.note_change('id');
create trigger note_change after insert or update on public.feed_movements for each row execute function private.note_change('feed_item_id');
create trigger note_change after insert or update on public.upkeep_items for each row execute function private.note_change('id');
create trigger note_change after insert or update on public.upkeep_records for each row execute function private.note_change('item_id');
create trigger note_change after insert or update on public.sheep_washes for each row execute function private.note_change('item_id');
create trigger note_change after insert or update on public.farm_tasks for each row execute function private.note_change('id');
create trigger note_change after insert or update on public.sheep_prices for each row execute function private.note_change('sheep_id');
create trigger note_change after insert or update on public.finance_entries for each row execute function private.note_change('sheep_id');
create trigger note_change after update of status, deleted_at on public.sheep for each row
  when (old.status is distinct from new.status or old.deleted_at is distinct from new.deleted_at) execute function private.note_change('id');

-- Somebody who joins, leaves, or chooses something else is looked at in the next minute.
create function private.plan_again() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if to_jsonb(new) ->> 'deleted_at' is not null then
    delete from private.notification_people p where p.farm_id = new.farm_id and p.user_id = new.user_id;
  else
    insert into private.notification_people (farm_id, user_id) values (new.farm_id, new.user_id)
    on conflict (farm_id, user_id) do update set next_at = now(), slot = null, on_day = null;
  end if;
  return null;
exception when others then
  raise warning 'A person was not looked at again for the notifications: %', sqlerrm;
  return null;
end $$;
create trigger plan_again after insert or update of deleted_at on public.farm_members for each row execute function private.plan_again();
create trigger plan_again after insert or update on public.notification_preferences for each row execute function private.plan_again();

-- The people of today. The hour that has passed is not made up for.
insert into private.notification_people (farm_id, user_id)
  select m.farm_id, m.user_id from public.farm_members m join public.farms f on f.id = m.farm_id
  where m.deleted_at is null and f.deleted_at is null;

-- Nobody calls any of this but the scheduler, the triggers and, for the last five, the sender.
revoke all on function public.release_phone(text) from public, anon, authenticated, service_role;
grant execute on function public.release_phone(text) to authenticated;
revoke all on function
  private.known_zone(text), private.after_quiet(timestamptz, text, text, text), private.people_to_tell(uuid, uuid), private.money_owed(uuid),
  private.is_task_of(public.farm_tasks, uuid), private.reminder_key(public.farm_tasks), private.notice_stage(text, text, date, date, boolean),
  private.notice_priority(text, text, date, date, boolean), private.notice_category(text), private.items_of(uuid, date),
  private.things_to_tell(uuid, uuid, date, boolean, jsonb),
  private.send_out(uuid, timestamptz, integer), private.note_told(uuid[], timestamptz), private.alert(uuid, uuid, uuid[], timestamptz),
  private.write_down(uuid, uuid, jsonb, boolean, timestamptz), private.tell(uuid, uuid, text, date, timestamptz, jsonb),
  private.look_again(uuid, jsonb, timestamptz), private.remind_of_tasks(timestamptz), private.note_failure(text, uuid, text),
  private.next_summary(uuid, uuid, timestamptz), private.call_sender(), private.notifications_tick(timestamptz, interval),
  private.notifications_clean(timestamptz), private.settle_failed_deliveries(jsonb, text, timestamptz), private.note_change(), private.plan_again(),
  public.claim_notification_deliveries(integer, timestamptz), public.settle_notification_deliveries(jsonb, timestamptz),
  public.claim_notification_receipts(integer, timestamptz), public.settle_notification_receipts(jsonb, timestamptz), public.notification_health(timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function
  public.claim_notification_deliveries(integer, timestamptz), public.settle_notification_deliveries(jsonb, timestamptz),
  public.claim_notification_receipts(integer, timestamptz), public.settle_notification_receipts(jsonb, timestamptz), public.notification_health(timestamptz)
  to service_role;

commit;
