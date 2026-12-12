-- Sheep module: individual animals, weight history, family tree.

create type public.sheep_sex as enum ('female', 'male');
create type public.sheep_status as enum ('alive', 'sold', 'dead');

-- Sheep -----------------------------------------------------------------------

create table public.sheep (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  tag_number text not null,
  name text,
  breed text,
  colors text,
  traits text,
  sex public.sheep_sex not null,
  birth_date date,
  sire_id uuid references public.sheep (id) on delete set null,
  dam_id uuid references public.sheep (id) on delete set null,
  status public.sheep_status not null default 'alive',
  height_cm numeric(5,1),
  body_length_cm numeric(5,1),
  width_cm numeric(5,1),
  purchase_date date,
  purchase_price numeric(12,2),
  sale_date date,
  sale_price numeric(12,2),
  death_date date,
  photo_path text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  -- Lets other tables reference a sheep together with its farm.
  constraint sheep_id_farm_key unique (id, farm_id),
  -- These pass when a parent is unknown (null).
  constraint sheep_sire_not_self check (sire_id <> id),
  constraint sheep_dam_not_self check (dam_id <> id),
  constraint sheep_sire_not_dam check (sire_id <> dam_id)
);

-- A tag number is unique among the animals that are not deleted, so the tag of
-- an animal entered by mistake and deleted can be used again.
create unique index sheep_tag_key on public.sheep (farm_id, tag_number)
  where deleted_at is null;
create index sheep_sire_idx on public.sheep (sire_id);
create index sheep_dam_idx on public.sheep (dam_id);
create index sheep_updated_idx on public.sheep (farm_id, updated_at, id);

-- Parents must be a male (sire) and a female (dam) of the same farm that are
-- not deleted. An animal that has offspring cannot change sex or farm, and it
-- cannot be deleted: it is marked sold or dead instead. So a lineage never
-- contains a deleted animal.
-- The check runs at the end of the transaction and looks at the final state,
-- so a device can send a lamb and its newly created parents in one request, in
-- any order, or delete a family entered by mistake in one request.
create function public.check_sheep_parents() returns trigger
language plpgsql as $$
declare
  v_sheep public.sheep;
begin
  select * into v_sheep from public.sheep where id = new.id;
  if not found then
    return null;
  end if;

  if v_sheep.deleted_at is not null then
    if exists (
      select 1 from public.sheep child
      where (child.sire_id = v_sheep.id or child.dam_id = v_sheep.id) and child.deleted_at is null
    ) then
      raise exception 'an animal that has offspring cannot be deleted, mark it sold or dead instead'
        using errcode = 'check_violation';
    end if;
    return null;
  end if;

  if v_sheep.sire_id is not null and not exists (
    select 1 from public.sheep
    where id = v_sheep.sire_id and sex = 'male' and farm_id = v_sheep.farm_id and deleted_at is null
  ) then
    raise exception 'sire must be a male animal of the same farm'
      using errcode = 'check_violation';
  end if;

  if v_sheep.dam_id is not null and not exists (
    select 1 from public.sheep
    where id = v_sheep.dam_id and sex = 'female' and farm_id = v_sheep.farm_id and deleted_at is null
  ) then
    raise exception 'dam must be a female animal of the same farm'
      using errcode = 'check_violation';
  end if;

  if exists (
    select 1 from public.sheep child
    where child.deleted_at is null
      and (
        (child.sire_id = v_sheep.id and (v_sheep.sex <> 'male' or child.farm_id <> v_sheep.farm_id))
        or (child.dam_id = v_sheep.id and (v_sheep.sex <> 'female' or child.farm_id <> v_sheep.farm_id))
      )
  ) then
    raise exception 'an animal that has offspring cannot change sex or farm'
      using errcode = 'check_violation';
  end if;

  return null;
end $$;

create constraint trigger sheep_check_parents
  after insert or update of sire_id, dam_id, sex, farm_id, deleted_at on public.sheep
  deferrable initially deferred
  for each row execute function public.check_sheep_parents();

create trigger sheep_updated_at before insert or update on public.sheep
  for each row execute function public.set_updated_at();

-- Sheep weight records --------------------------------------------------------

create table public.sheep_weight_records (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  sheep_id uuid not null,
  measured_on date not null default current_date,
  weight_kg numeric(5,1) not null check (weight_kg > 0),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  -- The record must belong to the same farm as the animal.
  constraint sheep_weight_records_sheep_fkey
    foreign key (sheep_id, farm_id) references public.sheep (id, farm_id) on delete cascade
);
create index sheep_weight_records_sheep_idx on public.sheep_weight_records (sheep_id, measured_on);
create index sheep_weight_records_updated_idx on public.sheep_weight_records (farm_id, updated_at, id);
create trigger sheep_weight_records_updated_at before insert or update on public.sheep_weight_records
  for each row execute function public.set_updated_at();

-- Access ------------------------------------------------------------------------
-- The same two layers as the farm tables: privileges, then Row Level Security.
-- Farm members read, add and change. There is no delete privilege and no
-- delete policy: the app removes a row by setting deleted_at.

revoke all on public.sheep, public.sheep_weight_records
  from anon, authenticated, service_role;
grant select, insert, update on public.sheep, public.sheep_weight_records
  to authenticated;

alter table public.sheep enable row level security;
alter table public.sheep_weight_records enable row level security;

create policy sheep_select on public.sheep for select to authenticated
  using (public.is_farm_member(farm_id));
create policy sheep_insert on public.sheep for insert to authenticated
  with check (public.is_farm_member(farm_id));
create policy sheep_update on public.sheep for update to authenticated
  using (public.is_farm_member(farm_id))
  with check (public.is_farm_member(farm_id));

create policy sheep_weight_records_select on public.sheep_weight_records for select to authenticated
  using (public.is_farm_member(farm_id));
create policy sheep_weight_records_insert on public.sheep_weight_records for insert to authenticated
  with check (public.is_farm_member(farm_id));
create policy sheep_weight_records_update on public.sheep_weight_records for update to authenticated
  using (public.is_farm_member(farm_id))
  with check (public.is_farm_member(farm_id));

-- Family tree -------------------------------------------------------------------
-- Ancestors of an animal up to p_max_depth generations (generation 0 is the
-- animal itself). child_id is the descendant the ancestor is attached to, and
-- path gives its place in the tree: 'S' is the sire, 'D' the dam, 'SD' the
-- sire's dam, and so on. An ancestor reached through two branches is returned
-- once per branch, which is what an inbreeding check needs. Deleted animals
-- are never returned as ancestors.
-- The app runs the same query on its local database when it is offline.
create function public.sheep_ancestors(p_sheep uuid, p_max_depth int default 3)
returns table (sheep_id uuid, child_id uuid, generation int, relation text, path text)
language sql stable as $$
  with recursive anc as (
    select s.id, null::uuid as child_id, 0 as generation,
           'self'::text as relation, ''::text as path, s.sire_id, s.dam_id
    from public.sheep s
    where s.id = p_sheep
    union all
    select p.id, anc.id, anc.generation + 1,
           case when p.id = anc.sire_id then 'sire' else 'dam' end,
           anc.path || case when p.id = anc.sire_id then 'S' else 'D' end,
           p.sire_id, p.dam_id
    from anc
    join public.sheep p on p.id in (anc.sire_id, anc.dam_id) and p.deleted_at is null
    where anc.generation < p_max_depth
  )
  select id, child_id, generation, relation, path from anc;
$$;

-- Only signed-in users ask for a family tree, and they get the animals their
-- policies let them read. Nobody calls the trigger function directly.
revoke execute on function
  public.check_sheep_parents(),
  public.sheep_ancestors(uuid, int)
from public, anon, authenticated, service_role;

grant execute on function public.sheep_ancestors(uuid, int) to authenticated;
