begin;

-- Preflight is deliberately fail-closed. Resolve conflicting identities, days,
-- family links and exits with the farmer before retrying this transaction.
-- PostgreSQL 17+, UTF8: use Unicode simple lower, not the database locale.
lock table public.sheep, public.sheep_weight_records, public.sheep_prices in share row exclusive mode;

alter table public.sheep add constraint sheep_tag_present
  check (deleted_at is not null or btrim(tag_number, U&'\0009\000a\000b\000c\000d\0020\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff') <> '');
create unique index sheep_tag_key_normalized on public.sheep
  (farm_id, lower(btrim(tag_number, U&'\0009\000a\000b\000c\000d\0020\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff') collate pg_catalog.pg_c_utf8))
  where deleted_at is null;
create unique index sheep_weight_day on public.sheep_weight_records(farm_id, sheep_id, measured_on)
  where deleted_at is null;

alter table public.sheep add constraint sheep_exit check (
  (status = 'alive' and sale_date is null and death_date is null) or
  (status = 'sold' and death_date is null and sale_date is not null and isfinite(sale_date)
    and (birth_date is null or sale_date >= birth_date)) or
  (status = 'dead' and sale_date is null and death_date is not null and isfinite(death_date)
    and (birth_date is null or death_date >= birth_date))
);

do $$
begin
  if exists (
    select 1 from public.sheep_prices p join public.sheep s on s.id = p.sheep_id
    where p.deleted_at is null and p.sale_price is not null and s.status <> 'sold'
  ) then
    raise exception 'Review sale prices without a recorded sale before upgrading';
  end if;
  if exists (
    with recursive ancestors(origin, id) as (
      select id, id from public.sheep where deleted_at is null
      union
      select a.origin, parent.id from ancestors a join public.sheep s on s.id = a.id
        cross join lateral (values (s.sire_id), (s.dam_id)) parent(id)
        where s.deleted_at is null and parent.id is not null
    )
    select 1 from ancestors a join public.sheep s on s.id = a.id
    where a.origin in (s.sire_id, s.dam_id) and s.deleted_at is null
  ) then
    raise exception 'Review circular family links before upgrading';
  end if;
end $$;

-- A write conflict, not just a read of the two parents. Concurrent transactions
-- touching a pedigree serialize on its farm. Under snapshot isolation a stale
-- writer gets a serialization failure instead of validating on an old tree.
create table private.pedigree_revisions (
  farm_id uuid primary key references public.farms(id) on delete cascade,
  revision bigint not null
);
alter table private.pedigree_revisions enable row level security;
revoke all on private.pedigree_revisions from public, anon, authenticated, service_role;

create function private.check_pedigree() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.farm_id <> new.farm_id then
    raise exception 'an animal cannot change farm' using errcode = '23514';
  end if;
  insert into private.pedigree_revisions as r values (new.farm_id, 1)
    on conflict (farm_id) do update set revision = r.revision + 1;
  if exists (
    with recursive ancestors(id) as (
      select new.id
      union
      select parent.id from ancestors a join public.sheep s on s.id = a.id
        cross join lateral (values (s.sire_id), (s.dam_id)) parent(id)
        where s.deleted_at is null and s.farm_id = new.farm_id and parent.id is not null
    )
    select 1 from ancestors a join public.sheep s on s.id = a.id
    where new.id in (s.sire_id, s.dam_id) and s.deleted_at is null and s.farm_id = new.farm_id
  ) then
    raise exception 'ancestry cycle: choose another parent' using errcode = '23514';
  end if;
  return null;
end $$;
revoke execute on function private.check_pedigree() from public, anon, authenticated, service_role;
create constraint trigger pedigree_check after insert or update of farm_id, sire_id, dam_id, deleted_at, sex on public.sheep
  deferrable initially deferred for each row execute function private.check_pedigree();

-- Only the owner can ever access prices via the API. When a sale is undone,
-- retain the superseded amount for recovery even if a worker corrected the exit.
create table private.withdrawn_sales (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null,
  sheep_id uuid not null,
  sale_date date not null,
  sale_price numeric(12,2) not null,
  withdrawn_at timestamptz not null default now(),
  foreign key (sheep_id, farm_id) references public.sheep(id, farm_id) on delete cascade
);
alter table private.withdrawn_sales enable row level security;
revoke all on private.withdrawn_sales from public, anon, authenticated, service_role;

create function private.withdraw_sale() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.withdrawn_sales(farm_id,sheep_id,sale_date,sale_price)
    select p.farm_id,p.sheep_id,old.sale_date,p.sale_price from public.sheep_prices p
    where p.sheep_id = new.id and p.farm_id = new.farm_id and p.sale_price is not null and p.deleted_at is null for update;
  update public.sheep_prices set
    deleted_at = case when purchase_price is null then now() end,
    sale_price = case when purchase_price is null then sale_price end
    where sheep_id = new.id and farm_id = new.farm_id and sale_price is not null and deleted_at is null;
  return null;
end $$;
revoke execute on function private.withdraw_sale() from public, anon, authenticated, service_role;
create trigger retire_sale after update of status on public.sheep
  for each row when (old.status = 'sold' and new.status <> 'sold') execute function private.withdraw_sale();

create function private.require_sale() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform 1 from public.sheep where id = new.sheep_id and farm_id = new.farm_id and status = 'sold' for update;
  if not found then
    raise exception 'sale requires a sold animal' using errcode = '23514';
  end if;
  return null;
end $$;
revoke execute on function private.require_sale() from public, anon, authenticated, service_role;
create trigger check_sale after insert or update on public.sheep_prices
  for each row when (new.sale_price is not null and new.deleted_at is null) execute function private.require_sale();

commit;
