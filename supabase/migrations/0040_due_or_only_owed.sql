begin;

-- What is owed, by the day that was agreed on for it.
--
-- A payment was told with the first day on which anything of it was to be paid and, to an owner
-- who wants the amounts, with all that the buyer owes: of 70,000, of which 20,000 were due that
-- day, the phone said 70,000. And a sale for which nobody had said a day was told as due a month
-- after it, and as late from the day after that.
--
-- From here on only a day that was agreed on makes a payment due or late. For a sale without one
-- it is suggested to ask, from a month after it on: its stage is 'follow', it is never late, and
-- it has a line of its own only beside something that the same buyer has a day for. What is late,
-- what is due today, what comes next and what is owed in all go to the sender apart from each
-- other, by the day of whoever reads them, and only for an owner who wants names and amounts on a
-- locked phone. As before, no amount is written down.
--
-- No row of a farm changes. What a sender of before asks for is there as it was: it says less
-- well what is due of an amount, and the new one goes first (docs/NOTIFICATIONS.md).

-- What buyers still owe, as of a day, for the owner of the farm alone: one line for a buyer, or
-- for a sale whose buyer was not named. `day` is the first one they have agreed on, or a month
-- after the first of the sales that have none. The app counts the same on the phone
-- (src/features/farm/finance/finance-records.ts), and the tests compare the two. Whoever names no
-- day asks as of today.
drop function private.money_owed(uuid);
create function private.money_owed(for_farm uuid, on_day date default current_date)
returns table (item_key text, day date, state text, owed numeric, details jsonb, amounts jsonb)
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
    select s.*, coalesce(lower(s.buyer), '#' || s.id::text) as who, s.sale_price - (s.terms ->> 'received')::numeric - coalesce((
      select sum(e.amount) from public.finance_entries e
      where e.farm_id = for_farm and e.sale_terms_id = (s.terms ->> 'id')::uuid and e.deleted_at is null), 0) as owed
    from sales s
  ), buyers as (
    select d.who, sum(d.owed) as total, bool_or(d.due is not null) as has_a_day, min(d.due) filter (where d.due > on_day) as next_day
    from debts d where d.owed > 0 group by d.who
  )
  select case when d.due is null and b.has_a_day then 'follow:' else 'payment:' end || b.who, min(coalesce(d.due, d.sale_date + 30)),
    case when d.due is null then 'follow' else 'due' end, b.total,
    jsonb_build_object('count', count(*)) || case when min(d.buyer collate "C") is null then '{}' else jsonb_build_object('buyer', min(d.buyer collate "C")) end
      || case when count(*) = 1 then jsonb_build_object('sheep', min(d.id::text), 'tag', min(d.tag_number)) else '{}' end,
    jsonb_strip_nulls(jsonb_build_object('late', sum(d.owed) filter (where d.due < on_day), 'since', min(d.due) filter (where d.due < on_day),
      'today', sum(d.owed) filter (where d.due = on_day), 'next', sum(d.owed) filter (where d.due = b.next_day), 'nextDay', min(d.due) filter (where d.due > on_day),
      'undated', sum(d.owed) filter (where d.due is null), 'total', b.total))
  from debts d join buyers b on b.who = d.who
  where d.owed > 0
  group by b.who, b.total, b.has_a_day, b.next_day, d.due is null
$$;

-- As in 0028, but for the payments that nobody agreed on a day for. They come last.
create or replace function private.things_to_tell(for_farm uuid, for_user uuid, on_day date, ahead boolean default true, items jsonb default null) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('kind', t.kind, 'category', private.notice_category(t.kind), 'key', t.item_key, 'stage', t.stage,
      'priority', t.priority, 'day', t.day, 'details', t.details)
    order by array_position(array['critical', 'high', 'normal'], t.priority),
      array_position(array['open', 'urgent', 'empty', 'overdue', 'late', 'today', 'broken', 'low', 'soon', 'follow'], t.stage), t.day, t.item_key collate "C"), '[]')
  from private.people_to_tell(for_farm, for_user) w
    cross join lateral (
      select i.* from jsonb_to_recordset(coalesce(items, private.items_of(for_farm, on_day)))
        as i(kind text, item_key text, day date, state text, pressing boolean, person uuid, details jsonb)
      union all
      select 'payment', m.item_key, m.day, m.state, false, null, m.details from private.money_owed(for_farm, on_day) m where w.money and m.day <= on_day + 14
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


-- As in 0035. Where a day is agreed on at last, the line says so at once, also when it is the very
-- day on which it was suggested to ask.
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
      and (w.stage = n.stage or (not whole and w.priority <> 'critical' and (w.day is distinct from n.day or n.stage = 'follow')))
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


-- The amounts beside the payments of a summary, as of the day of whoever reads it. They are
-- looked up as the message goes out and written down nowhere.
drop function private.with_amounts(uuid, text);
create function private.with_amounts(for_farm uuid, details text, on_day date) returns text
language sql stable set search_path = '' as $$
  select case when d.said #> '{lines}' @> '[{"kind":"payment"}]' then (
    select (d.said || jsonb_build_object('lines', jsonb_agg(case when m.item_key is null then l.line else l.line || jsonb_build_object(
      'owed', m.owed, 'details', l.line -> 'details' || jsonb_build_object('amounts', m.amounts)) end order by l.place)))::text
    from jsonb_array_elements(d.said -> 'lines') with ordinality l(line, place)
      left join private.money_owed(for_farm, on_day) m on l.line ->> 'kind' = 'payment' and m.item_key = l.line ->> 'key') else details end
  from (select details::jsonb as said) d
$$;

-- As in 0035, with what is due of a payment apart from what is owed in all.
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
    n.stage, n.day, here.today,
    case when n.kind = 'summary' and w.money and w.money_details then private.with_amounts(n.farm_id, n.details, here.today)
      when alone.amounts is not null then (n.details::jsonb || jsonb_build_object('amounts', alone.amounts))::text else n.details end, w.money_details,
    (alone.amounts ->> 'total')::numeric, c.expires_at
  from taken c join public.notifications n on n.id = c.notification_id join public.farms f on f.id = n.farm_id
    cross join lateral private.people_to_tell(n.farm_id, n.user_id) w
    cross join lateral (select (at at time zone coalesce(private.known_zone(c.time_zone), w.zone))::date as today) here
    cross join lateral (select case when n.kind = 'payment' and w.money and w.money_details then (
      select m.amounts from private.money_owed(n.farm_id, here.today) m where m.item_key = n.item_key) end as amounts) alone
  order by array_position(array['critical', 'high', 'normal'], n.priority), c.delivery;
end $$;

revoke all on function private.money_owed(uuid, date), private.with_amounts(uuid, text, date) from public, anon, authenticated, service_role;

commit;
