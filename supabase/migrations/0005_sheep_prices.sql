-- The prices of an animal are for the owner of the farm only.
-- Workers do the daily work and must not see what an animal cost or what it
-- was sold for. Until now both prices were columns of public.sheep, which every
-- member of the farm reads. A policy decides on rows, not on columns, so the two
-- prices move to a table of their own that only the owner can read and write.
-- Nothing is lost: the prices that exist are copied before the columns go.
-- The dates of purchase and of sale stay on the animal, for everyone.

create table public.sheep_prices (
  -- One row per animal, under the animal's own id. A phone that sets a price
  -- twice without a connection sends the same row twice, never two rows.
  sheep_id uuid primary key,
  farm_id uuid not null references public.farms (id) on delete cascade,
  purchase_price numeric(12,2) check (purchase_price >= 0),
  sale_price numeric(12,2) check (sale_price >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  -- The row must belong to the same farm as the animal.
  constraint sheep_prices_sheep_fkey
    foreign key (sheep_id, farm_id) references public.sheep (id, farm_id) on delete cascade
);
create index sheep_prices_updated_idx on public.sheep_prices (farm_id, updated_at, sheep_id);
create trigger sheep_prices_updated_at before insert or update on public.sheep_prices
  for each row execute function public.set_updated_at();

-- The prices entered so far, also those of animals marked as deleted.
insert into public.sheep_prices (sheep_id, farm_id, purchase_price, sale_price)
select id, farm_id, purchase_price, sale_price
from public.sheep
where purchase_price is not null or sale_price is not null;

alter table public.sheep
  drop column purchase_price,
  drop column sale_price;

-- Access ------------------------------------------------------------------------
-- The same two layers as the other tables. The policies ask for the owner of
-- the farm where those of public.sheep ask for a member: a worker's request is
-- answered with no row, and a worker's phone never receives a price.
-- No delete privilege and no delete policy, as for every table that is synced.

revoke all on public.sheep_prices from anon, authenticated, service_role;
grant select, insert, update on public.sheep_prices to authenticated;

alter table public.sheep_prices enable row level security;

create policy sheep_prices_select on public.sheep_prices for select to authenticated
  using (private.is_farm_owner(farm_id));
create policy sheep_prices_insert on public.sheep_prices for insert to authenticated
  with check (private.is_farm_owner(farm_id));
create policy sheep_prices_update on public.sheep_prices for update to authenticated
  using (private.is_farm_owner(farm_id))
  with check (private.is_farm_owner(farm_id));
