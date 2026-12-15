-- Tasks: what the farm has to do, by its day. A task is one thing ("Clean the
-- barn A", "Buy hay") or the same thing for several animals ("Deworm 4
-- ewes"), which then has one row per animal in farm_task_animals, ticked one
-- by one. A task that cares for the animals can carry what to write on each
-- animal's health card when it is ticked (health_kind and health_title, with
-- the next due day and the withdrawal day): the app then records the event
-- (0007) and keeps its id on the animal's row, so that unticking removes it.
-- The reminders the app derives from what it already knows (a vaccine due, a
-- lambing expected, a feed that runs out) are not rows here: they are read
-- from the health events, the matings and the feed.

create table public.farm_tasks (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  title text not null,
  kind text not null,
  -- The animals it is for: null for the whole farm.
  species text,
  due_on date not null,
  completed_at timestamptz,
  -- What to write on the health card of each animal when it is ticked.
  health_kind text,
  health_title text,
  health_next_due_on date,
  health_withdrawal_until date,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  -- For the pair (task, farm) of the rows of its animals.
  constraint farm_tasks_id_farm_key unique (id, farm_id),
  constraint farm_tasks_title_check check (length(btrim(title)) between 1 and 100),
  constraint farm_tasks_kind_check check (kind in ('health', 'breeding', 'feed', 'cleaning', 'maintenance', 'general')),
  constraint farm_tasks_species_check check (species is null or species in ('sheep', 'poultry')),
  constraint farm_tasks_health_kind_check
    check (health_kind is null or health_kind in ('vaccination', 'treatment', 'deworming', 'vet_visit')),
  constraint farm_tasks_health_title_check check (health_title is null or length(btrim(health_title)) between 1 and 80)
);
create index farm_tasks_updated_idx on public.farm_tasks (farm_id, updated_at, id);
create index farm_tasks_due_idx on public.farm_tasks (farm_id, due_on);
create trigger farm_tasks_updated_at before insert or update on public.farm_tasks
  for each row execute function public.set_updated_at();

-- One row per animal of a task for several animals: ticked when done_at is
-- set, with the health event the app wrote for it, if any (kept by its id,
-- without a key to it: the event is the app's, written and removed with the
-- tick, and an event removed by hand leaves the tick as it was).
create table public.farm_task_animals (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null,
  sheep_id uuid not null,
  farm_id uuid not null references public.farms (id) on delete cascade,
  done_at timestamptz,
  health_record_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  -- The task and the animal must belong to the same farm as the row.
  constraint farm_task_animals_task_fkey
    foreign key (task_id, farm_id) references public.farm_tasks (id, farm_id) on delete cascade,
  constraint farm_task_animals_sheep_fkey
    foreign key (sheep_id, farm_id) references public.sheep (id, farm_id) on delete cascade,
  constraint farm_task_animals_task_sheep_key unique (task_id, sheep_id)
);
create index farm_task_animals_updated_idx on public.farm_task_animals (farm_id, updated_at, id);
create index farm_task_animals_task_idx on public.farm_task_animals (task_id);
create trigger farm_task_animals_updated_at before insert or update on public.farm_task_animals
  for each row execute function public.set_updated_at();

-- Access ------------------------------------------------------------------------
-- The same two layers as the other tables: privileges, then Row Level Security.
-- Every member of the farm reads, adds and changes its tasks and their
-- animals. There is no delete privilege and no delete policy: the app removes
-- a row by setting deleted_at, so that every phone learns of it.

revoke all on public.farm_tasks from anon, authenticated, service_role;
grant select, insert, update on public.farm_tasks to authenticated;
revoke all on public.farm_task_animals from anon, authenticated, service_role;
grant select, insert, update on public.farm_task_animals to authenticated;

alter table public.farm_tasks enable row level security;
alter table public.farm_task_animals enable row level security;

create policy farm_tasks_select on public.farm_tasks for select to authenticated
  using (private.is_farm_member(farm_id));
create policy farm_tasks_insert on public.farm_tasks for insert to authenticated
  with check (private.is_farm_member(farm_id));
create policy farm_tasks_update on public.farm_tasks for update to authenticated
  using (private.is_farm_member(farm_id))
  with check (private.is_farm_member(farm_id));

create policy farm_task_animals_select on public.farm_task_animals for select to authenticated
  using (private.is_farm_member(farm_id));
create policy farm_task_animals_insert on public.farm_task_animals for insert to authenticated
  with check (private.is_farm_member(farm_id));
create policy farm_task_animals_update on public.farm_task_animals for update to authenticated
  using (private.is_farm_member(farm_id))
  with check (private.is_farm_member(farm_id));
