-- Breeding: one row per mating of a ewe, from the day she was put to the ram to
-- the day she lambed. The ram is named when it is known. The lambing is
-- expected about 150 days after the mating: the app writes the expected day
-- and the farm can correct it. What became of it is its status: mated, then
-- pregnant once it is seen, then lambed or failed. The lambs themselves are
-- animals of the flock, entered with the ewe as their dam and the ram as their
-- sire (0002): this table keeps the mating and the lambing, not the lambs.

create table public.sheep_matings (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  ewe_id uuid not null,
  ram_id uuid,
  mated_on date not null default current_date,
  expected_lambing_on date not null,
  status text not null default 'mated',
  lambed_on date,
  -- Lambs born dead, counted here since they are not entered as animals.
  stillborn_count integer not null default 0,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  -- The ewe and the ram must belong to the same farm as the mating.
  constraint sheep_matings_ewe_fkey
    foreign key (ewe_id, farm_id) references public.sheep (id, farm_id) on delete cascade,
  constraint sheep_matings_ram_fkey
    foreign key (ram_id, farm_id) references public.sheep (id, farm_id) on delete cascade,
  constraint sheep_matings_status_check check (status in ('mated', 'pregnant', 'lambed', 'failed')),
  constraint sheep_matings_expected_check check (expected_lambing_on >= mated_on),
  constraint sheep_matings_lambed_check check (lambed_on is null or lambed_on >= mated_on),
  constraint sheep_matings_stillborn_check check (stillborn_count >= 0 and stillborn_count <= 10)
);
create index sheep_matings_ewe_idx on public.sheep_matings (ewe_id, mated_on);
create index sheep_matings_updated_idx on public.sheep_matings (farm_id, updated_at, id);
create trigger sheep_matings_updated_at before insert or update on public.sheep_matings
  for each row execute function public.set_updated_at();

-- The ewe must be a female and the ram a male, both of the farm and not
-- deleted, and not the same animal. The check runs at the end of the
-- transaction and looks at the final state, as the check of the parents does
-- (0002), so a device can send a mating and the animals it names in one
-- request, in any order.
create function public.check_sheep_mating() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_mating public.sheep_matings;
begin
  select * into v_mating from public.sheep_matings where id = new.id;
  if not found or v_mating.deleted_at is not null then
    return null;
  end if;

  if v_mating.ram_id is not null and v_mating.ram_id = v_mating.ewe_id then
    raise exception 'the ewe and the ram of a mating are two animals'
      using errcode = 'check_violation';
  end if;

  if not exists (
    select 1 from public.sheep
    where id = v_mating.ewe_id and sex = 'female' and farm_id = v_mating.farm_id and deleted_at is null
  ) then
    raise exception 'the ewe of a mating must be a female animal of the same farm'
      using errcode = 'check_violation';
  end if;

  if v_mating.ram_id is not null and not exists (
    select 1 from public.sheep
    where id = v_mating.ram_id and sex = 'male' and farm_id = v_mating.farm_id and deleted_at is null
  ) then
    raise exception 'the ram of a mating must be a male animal of the same farm'
      using errcode = 'check_violation';
  end if;

  return null;
end $$;

create constraint trigger sheep_matings_check_animals
  after insert or update of ewe_id, ram_id, farm_id, deleted_at on public.sheep_matings
  deferrable initially deferred
  for each row execute function public.check_sheep_mating();

-- Access ------------------------------------------------------------------------
-- The same two layers as the other tables: privileges, then Row Level Security.
-- Every member of the farm reads, adds and changes its matings. There is no
-- delete privilege and no delete policy: the app removes a row by setting
-- deleted_at, so that every phone learns of it. Nobody calls the trigger
-- function directly.

revoke all on public.sheep_matings from anon, authenticated, service_role;
grant select, insert, update on public.sheep_matings to authenticated;
revoke execute on function public.check_sheep_mating() from public, anon, authenticated, service_role;

alter table public.sheep_matings enable row level security;

create policy sheep_matings_select on public.sheep_matings for select to authenticated
  using (private.is_farm_member(farm_id));
create policy sheep_matings_insert on public.sheep_matings for insert to authenticated
  with check (private.is_farm_member(farm_id));
create policy sheep_matings_update on public.sheep_matings for update to authenticated
  using (private.is_farm_member(farm_id))
  with check (private.is_farm_member(farm_id));
