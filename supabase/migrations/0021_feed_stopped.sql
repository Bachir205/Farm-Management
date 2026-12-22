begin;

-- A kind of feed the farm no longer uses. Deleting it takes its purchases, its
-- feedings and what they cost out of everything the farm reads, which is right
-- for a feed entered by mistake and wrong for one the farm bought and gave. One
-- that is only no longer in use keeps all of it: it leaves the stock and the
-- reminders from this day on, and comes back when the day is taken away.
alter table public.feed_items add column stopped_on date;
comment on column public.feed_items.stopped_on is
  'The day the farm stopped using this feed. Null while it is in use. Its movements and their costs still count in the history.';

-- As in 0018, but a feed the farm no longer uses is not one to buy.
create or replace function public.daily_reminders()
returns table (registration uuid, token text, language text, farm_name text, care bigint, births bigint, feed bigint)
language sql stable security definer set search_path = '' as $$
  with recipients as (
    select p.*, f.name from public.push_tokens p
    join public.farms f on f.id = p.farm_id and f.deleted_at is null
    join public.farm_members m on m.farm_id = p.farm_id and m.user_id = p.user_id and m.deleted_at is null
  ), given as (
    select h.farm_id, h.sheep_id, h.kind, h.next_due_on,
      lower(btrim(h.title,U&'\0009\000a\000b\000c\000d\0020\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff') collate pg_catalog.pg_c_utf8) as product,
      coalesce(h.plan_review::jsonb ? 'wasKind', false) as to_check,
      h.recorded_on, h.created_at, h.id
    from public.sheep_health_records h join public.sheep s on s.id = h.sheep_id
    where h.deleted_at is null and s.deleted_at is null and s.status = 'alive'
      and h.kind in ('vaccination','deworming')
  ), latest as (
    select farm_id, sheep_id, kind, product, next_due_on from (
      select g.*, count(*) filter (where not g.to_check) over (
        partition by g.sheep_id, g.kind, g.product order by g.recorded_on desc, g.created_at desc, g.id desc) as settled
      from given g) ordered
    where settled = 0 or (settled = 1 and not to_check)
  ), stocks as (
    select i.farm_id, i.low_stock_days,
      coalesce(sum(case when m.kind = 'purchase' then m.quantity else -m.quantity end), 0) as stock,
      round(sum(m.quantity) filter (where m.kind = 'usage' and m.recorded_on >= current_date - 29)
        / least(30, current_date - min(m.recorded_on) filter (where m.kind = 'usage') + 1), 2) as daily
    from public.feed_items i left join public.feed_movements m
      on i.id = m.feed_item_id and m.deleted_at is null and m.recorded_on <= current_date
    where i.deleted_at is null and i.stopped_on is null group by i.id
  ), totals as (
    select r.farm_id,
      (select count(*) from (select distinct h.sheep_id, h.kind, h.product from latest h
        where h.farm_id = r.farm_id and h.next_due_on <= current_date + 3) due) as care,
      (select count(*) from public.sheep_matings b join public.sheep s on s.id = b.ewe_id
       where b.farm_id = r.farm_id and b.deleted_at is null and s.deleted_at is null and s.status = 'alive'
         and b.status in ('mated','pregnant') and b.expected_lambing_on <= current_date + 7) as births,
      (select count(*) from stocks i where i.farm_id = r.farm_id and
        (stock <= 0 or floor(stock / nullif(daily, 0)) <= low_stock_days)) as feed
    from (select distinct farm_id from recipients) r
  )
  select p.id, p.token, p.language, p.name, t.care, t.births, t.feed
  from recipients p join totals t using (farm_id)
  where t.care + t.births + t.feed > 0 order by p.id
$$;
revoke all on function public.daily_reminders() from public, anon, authenticated, service_role;
grant execute on function public.daily_reminders() to service_role;

commit;
