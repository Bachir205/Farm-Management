-- Feed: what the farm feeds its animals with, what it buys of it and what it
-- uses each day. The stock of an item is never stored: it is the purchases
-- minus the usage, computed where it is shown, on the phone as on the server.
-- What a purchase cost is the owner's alone, in a table of its own, as the
-- prices of an animal are (0005).

-- Feed items ----------------------------------------------------------------------
-- One row per kind of feed the farm keeps: hay, concentrate, mineral blocks.
-- `species` says which animals it is for; empty, it is for the whole farm and
-- shows under every species. `low_stock_days` is when the app starts to warn:
-- the days of stock left under which an order is due.

create table public.feed_items (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  name text not null,
  -- How it is counted: kg, bags, blocks. Free words, as the farm says them.
  unit text not null,
  species text,
  low_stock_days integer not null default 14,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  -- Lets other tables reference an item together with its farm.
  constraint feed_items_id_farm_key unique (id, farm_id),
  constraint feed_items_name_length check (length(btrim(name)) between 1 and 60),
  constraint feed_items_unit_length check (length(btrim(unit)) between 1 and 20),
  constraint feed_items_species_check check (species is null or species in ('sheep', 'poultry')),
  constraint feed_items_low_stock_days_check check (low_stock_days >= 1 and low_stock_days <= 365)
);
create index feed_items_updated_idx on public.feed_items (farm_id, updated_at, id);
create trigger feed_items_updated_at before insert or update on public.feed_items
  for each row execute function public.set_updated_at();

-- Feed movements --------------------------------------------------------------------
-- What goes in and out of the stock of an item: a purchase, or the feed given
-- to the animals on a day (`usage`). The quantity is in the unit of the item.
-- `species` on a usage says which animals ate it when it matters; empty, the
-- feed went to the farm. A day is the farm's own day (no time zone): the app
-- keeps it from going after today.

create table public.feed_movements (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  feed_item_id uuid not null,
  kind text not null,
  quantity numeric(12,2) not null,
  recorded_on date not null default current_date,
  species text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  -- The movement must belong to the same farm as the item.
  constraint feed_movements_item_fkey
    foreign key (feed_item_id, farm_id) references public.feed_items (id, farm_id) on delete cascade,
  -- Lets the costs reference a movement together with its farm.
  constraint feed_movements_id_farm_key unique (id, farm_id),
  constraint feed_movements_kind_check check (kind in ('purchase', 'usage')),
  constraint feed_movements_quantity_check check (quantity > 0),
  constraint feed_movements_species_check check (species is null or species in ('sheep', 'poultry'))
);
create index feed_movements_item_idx on public.feed_movements (feed_item_id, recorded_on);
create index feed_movements_updated_idx on public.feed_movements (farm_id, updated_at, id);
create trigger feed_movements_updated_at before insert or update on public.feed_movements
  for each row execute function public.set_updated_at();

-- Feed purchase costs -------------------------------------------------------------
-- What a purchase cost, for the owner of the farm only, as the prices of an
-- animal (0005): one row per purchase, under the purchase's own id, so that a
-- phone that sets the cost twice without a connection sends one row. A worker's
-- phone never asks for these rows, and the server would give it none.

create table public.feed_purchase_costs (
  movement_id uuid primary key,
  farm_id uuid not null references public.farms (id) on delete cascade,
  total_cost numeric(12,2) not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  -- The cost must belong to the same farm as the purchase.
  constraint feed_purchase_costs_movement_fkey
    foreign key (movement_id, farm_id) references public.feed_movements (id, farm_id) on delete cascade,
  constraint feed_purchase_costs_total_cost_check check (total_cost >= 0)
);
create index feed_purchase_costs_updated_idx on public.feed_purchase_costs (farm_id, updated_at, movement_id);
create trigger feed_purchase_costs_updated_at before insert or update on public.feed_purchase_costs
  for each row execute function public.set_updated_at();

-- Access ------------------------------------------------------------------------
-- The same two layers as the other tables: privileges, then Row Level Security.
-- Farm members read, add and change the items and the movements. The costs ask
-- for the owner of the farm: a worker's request is answered with no row. There
-- is no delete privilege and no delete policy: the app removes a row by setting
-- deleted_at, so that every phone learns of it.

revoke all on public.feed_items, public.feed_movements, public.feed_purchase_costs
  from anon, authenticated, service_role;
grant select, insert, update on public.feed_items, public.feed_movements, public.feed_purchase_costs
  to authenticated;

alter table public.feed_items enable row level security;
alter table public.feed_movements enable row level security;
alter table public.feed_purchase_costs enable row level security;

create policy feed_items_select on public.feed_items for select to authenticated
  using (private.is_farm_member(farm_id));
create policy feed_items_insert on public.feed_items for insert to authenticated
  with check (private.is_farm_member(farm_id));
create policy feed_items_update on public.feed_items for update to authenticated
  using (private.is_farm_member(farm_id))
  with check (private.is_farm_member(farm_id));

create policy feed_movements_select on public.feed_movements for select to authenticated
  using (private.is_farm_member(farm_id));
create policy feed_movements_insert on public.feed_movements for insert to authenticated
  with check (private.is_farm_member(farm_id));
create policy feed_movements_update on public.feed_movements for update to authenticated
  using (private.is_farm_member(farm_id))
  with check (private.is_farm_member(farm_id));

create policy feed_purchase_costs_select on public.feed_purchase_costs for select to authenticated
  using (private.is_farm_owner(farm_id));
create policy feed_purchase_costs_insert on public.feed_purchase_costs for insert to authenticated
  with check (private.is_farm_owner(farm_id));
create policy feed_purchase_costs_update on public.feed_purchase_costs for update to authenticated
  using (private.is_farm_owner(farm_id))
  with check (private.is_farm_owner(farm_id));
