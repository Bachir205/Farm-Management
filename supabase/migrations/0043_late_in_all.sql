begin;

-- How many days what is late was to be paid on.
--
-- What a buyer is late with went to the sender as one amount with the first of its days: of 20,000
-- for the first of the month and 50,000 for the 14th, a phone said that 70,000 were overdue since
-- the first. The amount is right, and the day is that of the smaller part of it alone.
--
-- From here on the number of those days goes along. Of one day the words are what they were. Of
-- several, what is late in all and the oldest of the days are said apart from each other, by the
-- app as well (src/features/farm/finance/finance-records.ts) and by the sender, which says the
-- same of a server that does not count them (supabase/functions/send-reminders/words.ts).
--
-- No row of a farm changes, and as before no amount is written down.

-- As in 0040, with the number of the days in what is late.
create or replace function private.money_owed(for_farm uuid, on_day date default current_date)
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
      'lateDays', nullif(count(distinct d.due) filter (where d.due < on_day), 0),
      'today', sum(d.owed) filter (where d.due = on_day), 'next', sum(d.owed) filter (where d.due = b.next_day), 'nextDay', min(d.due) filter (where d.due > on_day),
      'undated', sum(d.owed) filter (where d.due is null), 'total', b.total))
  from debts d join buyers b on b.who = d.who
  where d.owed > 0
  group by b.who, b.total, b.has_a_day, b.next_day, d.due is null
$$;

commit;
