begin;

-- The money of the farm, for its owner alone.
--
-- What an animal cost and was sold for (0005) and what a purchase of feed cost
-- (0006) stay where they are, and count by themselves: nothing is entered twice.
-- Here is the rest: what the owner types, what a treatment, a tool, a service, a
-- repair or a purchase of fuel cost, and what a buyer pays later.
--
-- As every amount before it, a worker never receives any of this, and cannot
-- write it.
--
-- No row changes. What the app of before this wrote is as valid as it was, and a
-- sale that is there already counts as paid.

-- The key that a cost points to with its farm, so that it is never that of
-- something of another farm.
alter table public.sheep_health_records add constraint sheep_health_records_id_farm_key unique (id, farm_id);
alter table public.upkeep_records add constraint upkeep_records_id_farm_key unique (id, farm_id);

-- The entries -------------------------------------------------------------------
-- An expense or an income with its amount and its day, for the whole farm, for a
-- species or for one animal. An entry that the owner types stands by itself.
--
-- The others belong to something. What a treatment, a service, a repair or a
-- purchase cost is under the id of that very record, and what a tool cost under the
-- id of the tool: two phones of the owner that both type it without a connection
-- write one row, never two. Its day is that of the record, whoever corrects it
-- later, so it has none of its own. Of a tool the day it was bought is asked for. A
-- cost can be nothing: the owner has said so, and is not asked again.
--
-- What a buyer pays after the sale is an income of the day it is received. It is
-- for the terms of one sale (below), not only for the animal: when that sale is
-- taken back, the money is not that of the next one.
--
-- The categories are the app's: a later version can have one more, without a change
-- here.

create table public.finance_entries (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  kind text not null,
  category text not null,
  amount numeric(12,2) not null,
  entered_on date,
  species text,
  sheep_id uuid,
  health_record_id uuid,
  upkeep_record_id uuid,
  upkeep_item_id uuid,
  sale_terms_id uuid,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint finance_entries_sheep_fkey
    foreign key (sheep_id, farm_id) references public.sheep (id, farm_id) on delete cascade,
  constraint finance_entries_health_record_fkey
    foreign key (health_record_id, farm_id) references public.sheep_health_records (id, farm_id) on delete cascade,
  constraint finance_entries_upkeep_record_fkey
    foreign key (upkeep_record_id, farm_id) references public.upkeep_records (id, farm_id) on delete cascade,
  constraint finance_entries_upkeep_item_fkey
    foreign key (upkeep_item_id, farm_id) references public.upkeep_items (id, farm_id) on delete cascade,
  constraint finance_entries_kind_check check (kind in ('expense', 'income')),
  constraint finance_entries_category_check check (category ~ '^[a-z][a-z_]{1,29}$'),
  constraint finance_entries_amount_check check (amount >= 0),
  constraint finance_entries_species_check check (species is null or species in ('sheep', 'poultry')),
  -- An empty species would pass "species = 'sheep'": it is asked for by name.
  constraint finance_entries_animal_check check (sheep_id is null or (species is not null and species = 'sheep')),
  constraint finance_entries_source_check check (num_nonnulls(health_record_id, upkeep_record_id, upkeep_item_id, sale_terms_id) <= 1),
  constraint finance_entries_cost_check check (
    coalesce(health_record_id, upkeep_record_id, upkeep_item_id) is null
    or (id = coalesce(health_record_id, upkeep_record_id, upkeep_item_id) and kind = 'expense')),
  constraint finance_entries_day_check check (
    (entered_on is null) = (health_record_id is not null or upkeep_record_id is not null)),
  constraint finance_entries_payment_check check (sale_terms_id is null or (kind = 'income' and sheep_id is not null))
);
create index finance_entries_updated_idx on public.finance_entries (farm_id, updated_at, id);
create index finance_entries_sheep_idx on public.finance_entries (sheep_id) where sheep_id is not null;
create index finance_entries_health_record_idx on public.finance_entries (health_record_id) where health_record_id is not null;
create index finance_entries_upkeep_record_idx on public.finance_entries (upkeep_record_id) where upkeep_record_id is not null;
create index finance_entries_upkeep_item_idx on public.finance_entries (upkeep_item_id) where upkeep_item_id is not null;
create trigger finance_entries_updated_at before insert or update on public.finance_entries
  for each row execute function public.set_updated_at();

-- Access ------------------------------------------------------------------------
-- The same two layers as the other tables: privileges, then Row Level Security.
-- Only the owner of the farm reads, adds and changes, as for the prices of an
-- animal, and a row is never deleted.

revoke all on public.finance_entries from anon, authenticated, service_role;
grant select, insert, update on public.finance_entries to authenticated;

alter table public.finance_entries enable row level security;

create policy finance_entries_select on public.finance_entries for select to authenticated
  using (private.is_farm_owner(farm_id));
create policy finance_entries_insert on public.finance_entries for insert to authenticated
  with check (private.is_farm_owner(farm_id));
create policy finance_entries_update on public.finance_entries for update to authenticated
  using (private.is_farm_owner(farm_id))
  with check (private.is_farm_owner(farm_id));

-- The terms of a sale ------------------------------------------------------------
-- A buyer can pay a part, and the rest later. What was received on the day of the
-- sale, and who still owes the rest, is one value beside the price:
--   {"id": …, "sale": …, "received": 50000, "buyer": "Ousmane"}
-- `sale` is the sale it was said of (0015). A row that has gone on to another sale
-- has no terms, also when an earlier version of the app, which does not know them,
-- wrote that sale. `id` is what the later payments point to: it stays when the day
-- of the sale is corrected, which makes another sale of it. Without terms the sale
-- was paid whole.

alter table public.sheep_prices add column sale_terms text
  constraint sheep_prices_sale_terms_check check (sale_terms is null or (
    length(sale_terms) <= 400
    and jsonb_typeof(sale_terms::jsonb) = 'object'
    and sale_terms::jsonb ?& array['id', 'sale', 'received', 'buyer']
    and (sale_terms::jsonb ->> 'id')::uuid is not null
    and (sale_terms::jsonb ->> 'sale')::uuid is not null
    and jsonb_typeof(sale_terms::jsonb -> 'received') = 'number'
    and (sale_terms::jsonb ->> 'received')::numeric between 0 and 9999999999
    and (jsonb_typeof(sale_terms::jsonb -> 'buyer') = 'null'
      or (jsonb_typeof(sale_terms::jsonb -> 'buyer') = 'string' and length(btrim(sale_terms::jsonb ->> 'buyer')) between 1 and 60))
  ));

-- When a sale is taken back, its terms go with its price, and are kept with it
-- among the withdrawn ones. As in 0015 otherwise.
alter table private.withdrawn_sales add column sale_terms text;
create or replace function private.withdraw_sale() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.withdrawn_sales(farm_id,sheep_id,sale_date,sale_price,sale_terms)
    select p.farm_id,p.sheep_id,old.sale_date,p.sale_price,p.sale_terms from public.sheep_prices p
    where p.sheep_id=new.id and p.farm_id=new.farm_id and p.sale_price is not null and p.deleted_at is null for update;
  update public.sheep_prices set
    deleted_at=case when purchase_price is null and sale_price is not null then now() end,
    sale_id=case when purchase_price is null and sale_price is not null then sale_id end,
    sale_terms=case when purchase_price is null and sale_price is not null then sale_terms end,
    sale_price=case when purchase_price is null then sale_price end
    where sheep_id=new.id and farm_id=new.farm_id and sale_id=old.sale_id and deleted_at is null;
  return null;
end $$;

commit;
