begin;

-- A sheep may be sold twice, even on the same day. Its id and its date
-- cannot distinguish those decisions. No amounts go on the shared animal.
lock table public.sheep, public.sheep_prices in share row exclusive mode;
alter table public.sheep add column sale_id uuid;
alter table public.sheep_prices add column sale_id uuid;

-- Remember used ids even for sales without a price. Never allow an old id
-- to become current again. This registry is not available through the API.
create table private.sale_decisions (
  id uuid primary key,
  farm_id uuid not null,
  sheep_id uuid not null,
  foreign key (sheep_id,farm_id) references public.sheep(id,farm_id) on delete cascade
);
alter table private.sale_decisions enable row level security;
revoke all on private.sale_decisions from public, anon, authenticated, service_role;

-- Give the already accepted sale and its accepted amount the same identity.
-- Do not infer anything about proposals on disconnected devices.
update public.sheep set sale_id=gen_random_uuid() where status='sold';
insert into private.sale_decisions(id,farm_id,sheep_id)
  select sale_id,farm_id,id from public.sheep where sale_id is not null;
update public.sheep_prices p set sale_id=s.sale_id from public.sheep s
  where s.id=p.sheep_id and s.farm_id=p.farm_id and p.deleted_at is null and p.sale_price is not null;

create function private.identify_sale() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status<>'sold' then
    new.sale_id:=null;
  elsif new.sale_id is null or (tg_op='UPDATE' and new.sale_date is distinct from old.sale_date and new.sale_id=old.sale_id) then
    new.sale_id:=gen_random_uuid();
  end if;
  return new;
end $$;
revoke execute on function private.identify_sale() from public, anon, authenticated, service_role;
create trigger identify_sale before insert or update of status,sale_date,sale_id on public.sheep
  for each row execute function private.identify_sale();

create function private.register_sale() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='INSERT' or old.sale_id is distinct from new.sale_id then
    insert into private.sale_decisions(id,farm_id,sheep_id) values(new.sale_id,new.farm_id,new.id);
  end if;
  return null;
end $$;
revoke execute on function private.register_sale() from public, anon, authenticated, service_role;
create trigger register_sale after insert or update of status,sale_date,sale_id on public.sheep
  for each row when (new.sale_id is not null) execute function private.register_sale();

-- Also handle a return and resale coalesced into one offline patch. Preserve
-- the archive policy of 0012 and leave the independent purchase untouched.
create or replace function private.withdraw_sale() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.withdrawn_sales(farm_id,sheep_id,sale_date,sale_price)
    select p.farm_id,p.sheep_id,old.sale_date,p.sale_price from public.sheep_prices p
    where p.sheep_id=new.id and p.farm_id=new.farm_id and p.sale_price is not null and p.deleted_at is null for update;
  update public.sheep_prices set
    deleted_at=case when purchase_price is null and sale_price is not null then now() end,
    sale_id=case when purchase_price is null and sale_price is not null then sale_id end,
    sale_price=case when purchase_price is null then sale_price end
    where sheep_id=new.id and farm_id=new.farm_id and sale_id=old.sale_id and deleted_at is null;
  return null;
end $$;
revoke execute on function private.withdraw_sale() from public, anon, authenticated, service_role;
create trigger retire_replaced_sale after update of status,sale_date,sale_id on public.sheep
  for each row when (old.status='sold' and new.status='sold' and old.sale_id is distinct from new.sale_id)
  execute function private.withdraw_sale();

-- Serialize with the animal transition. The API still has exactly the
-- owner-only privileges and RLS of 0005. Check clears as well as amounts.
create function private.check_price_decision() returns trigger
language plpgsql set search_path = '' as $$
declare
  decision uuid;
begin
  if new.deleted_at is not null then return null; end if;
  if new.sale_id is null and new.sale_price is null and
     (tg_op='INSERT' or old.sale_price is null or old.deleted_at is not null or pg_trigger_depth()>1) then
    return null;
  end if;
  select sale_id into decision from public.sheep where id=new.sheep_id and farm_id=new.farm_id for update;
  if not found then raise exception 'unknown animal' using errcode='23503'; end if;
  if decision is distinct from new.sale_id then
    raise exception 'sale changed: review the price' using errcode='23514';
  end if;
  return null;
end $$;
revoke execute on function private.check_price_decision() from public, anon, authenticated, service_role;
create trigger verify_sale_price after insert or update on public.sheep_prices
  for each row execute function private.check_price_decision();

commit;
