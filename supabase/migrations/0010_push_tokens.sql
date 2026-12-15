-- A registration belongs to the person and phone, not to the offline mirror.
create table public.push_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  farm_id uuid not null references public.farms (id) on delete cascade,
  device_id text not null check (length(btrim(device_id)) between 1 and 120),
  token text not null check (length(btrim(token)) between 1 and 255),
  platform text not null check (platform in ('android', 'ios')),
  language text not null default 'fr' check (language in ('en', 'fr')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, farm_id, device_id)
);
create index push_tokens_farm on public.push_tokens (farm_id);
create index push_tokens_user on public.push_tokens (user_id);
create trigger push_tokens_updated before insert or update on public.push_tokens
  for each row execute function public.set_updated_at();
revoke all on public.push_tokens from anon, authenticated, service_role;
grant select, insert, update, delete on public.push_tokens to authenticated;
alter table public.push_tokens enable row level security;
create policy read_registration on public.push_tokens for select to authenticated
  using (user_id = (select auth.uid()) and private.is_farm_member(farm_id));
create policy add_registration on public.push_tokens for insert to authenticated
  with check (user_id = (select auth.uid()) and private.is_farm_member(farm_id));
create policy change_registration on public.push_tokens for update to authenticated
  using (user_id = (select auth.uid()) and private.is_farm_member(farm_id))
  with check (user_id = (select auth.uid()) and private.is_farm_member(farm_id));
create policy remove_registration on public.push_tokens for delete to authenticated
  using (user_id = (select auth.uid()));

-- The job needs counts, not access to the underlying tables. Check membership
-- again at delivery time. Only the last event for each product is a reminder.
create function public.daily_reminders()
returns table (registration uuid, token text, language text, farm_name text, care bigint, births bigint, feed bigint)
language sql stable security definer set search_path = '' as $$
  with recipients as (
    select p.*, f.name from public.push_tokens p
    join public.farms f on f.id = p.farm_id and f.deleted_at is null
    join public.farm_members m on m.farm_id = p.farm_id and m.user_id = p.user_id and m.deleted_at is null
  ), latest as (
    select distinct on (h.sheep_id, h.kind, lower(btrim(h.title))) h.farm_id, h.next_due_on
    from public.sheep_health_records h join public.sheep s on s.id = h.sheep_id
    where h.deleted_at is null and s.deleted_at is null and s.status = 'alive'
      and h.kind in ('vaccination','deworming')
    order by h.sheep_id, h.kind, lower(btrim(h.title)), h.recorded_on desc, h.created_at desc, h.id desc
  ), stocks as (
    select i.farm_id, i.low_stock_days,
      coalesce(sum(case when m.kind = 'purchase' then m.quantity else -m.quantity end), 0) as stock,
      round(sum(m.quantity) filter (where m.kind = 'usage' and m.recorded_on >= current_date - 29)
        / least(30, current_date - min(m.recorded_on) filter (where m.kind = 'usage') + 1), 2) as daily
    from public.feed_items i left join public.feed_movements m
      on i.id = m.feed_item_id and m.deleted_at is null and m.recorded_on <= current_date
    where i.deleted_at is null group by i.id
  ), totals as (
    select r.farm_id,
      (select count(*) from latest h where h.farm_id = r.farm_id and h.next_due_on <= current_date + 3) as care,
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

-- Do not discard a newer token obtained while a batch was in flight.
create function public.retire_push_token(registration uuid, invalid_token text)
returns void language sql security definer set search_path = '' as $$
  delete from public.push_tokens where id = registration and token = invalid_token
$$;
revoke all on function public.daily_reminders(), public.retire_push_token(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.daily_reminders(), public.retire_push_token(uuid, text) to service_role;

-- Embedded Postgres has no scheduler. On Supabase keep both the endpoint
-- and authorization in Vault. Nothing is sent until both are provisioned.
do $setup$
begin
  if exists (select 1 from pg_available_extensions where name = 'supabase_vault') then
    create extension if not exists pg_cron;
    create extension if not exists pg_net with schema extensions;
    perform cron.schedule('send-reminders', '0 7 * * *', $job$
      select net.http_post(url := endpoint.decrypted_secret,
        headers := jsonb_build_object('Content-Type','application/json','x-cron-secret',auth_key.decrypted_secret),
        body := '{"mode":"daily"}'::jsonb, timeout_milliseconds := 60000)
      from vault.decrypted_secrets endpoint, vault.decrypted_secrets auth_key
      where endpoint.name = 'reminders_url' and auth_key.name = 'reminders_cron_secret';
    $job$);
  end if;
end
$setup$;
