-- Health: what is done for an animal's health, one row per event. A
-- vaccination, a treatment, a deworming or a visit of the vet, with the day it
-- was done, the day the next one is due when there is one (the reminders come
-- from it), and the day until which the animal must not be sold after a
-- treatment (the withdrawal period). Nothing of money here: what a treatment
-- cost belongs to the finance, later.

create table public.sheep_health_records (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  sheep_id uuid not null,
  kind text not null,
  -- The vaccine, the product or the reason, as the farm names it.
  title text not null,
  recorded_on date not null default current_date,
  -- The next vaccination or deworming, when the farm plans it.
  next_due_on date,
  -- Until when the animal must not be sold, after a treatment.
  withdrawal_until date,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  -- The event must belong to the same farm as the animal.
  constraint sheep_health_records_sheep_fkey
    foreign key (sheep_id, farm_id) references public.sheep (id, farm_id) on delete cascade,
  constraint sheep_health_records_kind_check check (kind in ('vaccination', 'treatment', 'deworming', 'vet_visit')),
  constraint sheep_health_records_title_length check (length(btrim(title)) between 1 and 80),
  constraint sheep_health_records_next_due_check check (next_due_on is null or next_due_on >= recorded_on),
  constraint sheep_health_records_withdrawal_check check (withdrawal_until is null or withdrawal_until >= recorded_on)
);
create index sheep_health_records_sheep_idx on public.sheep_health_records (sheep_id, recorded_on);
create index sheep_health_records_updated_idx on public.sheep_health_records (farm_id, updated_at, id);
create trigger sheep_health_records_updated_at before insert or update on public.sheep_health_records
  for each row execute function public.set_updated_at();

-- Access ------------------------------------------------------------------------
-- The same two layers as the other tables: privileges, then Row Level Security.
-- Every member of the farm reads, adds and changes the health events of its
-- animals. There is no delete privilege and no delete policy: the app removes
-- a row by setting deleted_at, so that every phone learns of it.

revoke all on public.sheep_health_records from anon, authenticated, service_role;
grant select, insert, update on public.sheep_health_records to authenticated;

alter table public.sheep_health_records enable row level security;

create policy sheep_health_records_select on public.sheep_health_records for select to authenticated
  using (private.is_farm_member(farm_id));
create policy sheep_health_records_insert on public.sheep_health_records for insert to authenticated
  with check (private.is_farm_member(farm_id));
create policy sheep_health_records_update on public.sheep_health_records for update to authenticated
  using (private.is_farm_member(farm_id))
  with check (private.is_farm_member(farm_id));
