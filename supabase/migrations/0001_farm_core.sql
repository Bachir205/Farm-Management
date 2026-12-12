-- Farm core: farms, membership, invitations and shared helpers.
-- Species modules (sheep, later poultry) build on this.
--
-- Rules shared by every table the app keeps offline and syncs:
--   * id is a UUID, so a device can create rows without a connection
--   * updated_at is always set by the server, never trusted from a device
--   * the app never hard-deletes: deleted_at marks a row as removed, so the
--     other devices learn about it on their next sync
--   * a device pulls changes in pages ordered by (updated_at, id): every row
--     written in one transaction has the same updated_at, so the id breaks ties
--   * the migration that creates a table or a function also says who may use
--     it (see "Access" below): nothing is open by default

-- Server-side timestamp -----------------------------------------------------

create function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- Farms and members ---------------------------------------------------------

create table public.farms (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index farms_owner_idx on public.farms (owner_id);
create trigger farms_updated_at before insert or update on public.farms
  for each row execute function public.set_updated_at();

-- One row per user and farm. This table is managed by the server (owner
-- trigger and invitations), so it keeps its natural key instead of a
-- client-generated id. Removing a member sets deleted_at.
create table public.farm_members (
  farm_id uuid not null references public.farms (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'worker' check (role in ('owner', 'worker')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (farm_id, user_id)
);
create index farm_members_user_idx on public.farm_members (user_id);
create index farm_members_updated_idx on public.farm_members (farm_id, updated_at, user_id);
create trigger farm_members_updated_at before insert or update on public.farm_members
  for each row execute function public.set_updated_at();

create function public.is_farm_member(fid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.farm_members
    where farm_id = fid and user_id = auth.uid() and deleted_at is null
  );
$$;

create function public.is_farm_owner(fid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.farms
    where id = fid and owner_id = auth.uid() and deleted_at is null
  );
$$;

create function public.add_owner_as_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.farm_members (farm_id, user_id, role)
  values (new.id, new.owner_id, 'owner');
  return new;
end $$;

create trigger farms_add_owner after insert on public.farms
  for each row execute function public.add_owner_as_member();

-- Invitations ---------------------------------------------------------------
-- The owner creates a short code and shares it. A signed-in user who enters
-- the code joins the farm as a worker. Codes are single-use and expire.
-- Invitations are only used online and are not synced to devices.

create table public.farm_invites (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  code text not null unique
    default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  created_by uuid not null default auth.uid() references auth.users (id),
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_by uuid references auth.users (id),
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);
create index farm_invites_farm_idx on public.farm_invites (farm_id);

create function public.accept_farm_invite(p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_invite public.farm_invites;
begin
  if auth.uid() is null then
    raise exception 'you must be signed in to accept an invitation';
  end if;

  select * into v_invite
  from public.farm_invites
  where code = upper(trim(p_code))
  for update;

  if not found or v_invite.accepted_at is not null or v_invite.expires_at < now() then
    raise exception 'this invitation code is not valid or has expired';
  end if;

  -- A member who was removed earlier is restored instead of duplicated.
  insert into public.farm_members (farm_id, user_id, role)
  values (v_invite.farm_id, auth.uid(), 'worker')
  on conflict (farm_id, user_id) do update set deleted_at = null;

  update public.farm_invites
  set accepted_by = auth.uid(), accepted_at = now()
  where id = v_invite.id;

  return v_invite.farm_id;
end $$;

-- Access --------------------------------------------------------------------
-- Two layers decide what the app can do through the API. Privileges say what
-- a role may do on a table at all, and Row Level Security says on which rows.
--   anon           a visitor who is not signed in: nothing
--   authenticated  a signed-in user: the grants below, on the rows the
--                  policies allow
--   service_role   server code that holds the secret key: nothing yet, a later
--                  migration grants what its server code needs
-- What a Supabase project gives these roles on a new table has changed over
-- time. Taking everything back first makes the result the same on any project.

revoke all on public.farms, public.farm_members, public.farm_invites
  from anon, authenticated, service_role;

alter table public.farms enable row level security;
alter table public.farm_members enable row level security;
alter table public.farm_invites enable row level security;

-- Farms: members read, only the owner changes. There is no delete privilege
-- and no delete policy: the owner removes a farm by setting deleted_at.
grant select, insert, update on public.farms to authenticated;
create policy farms_select on public.farms for select to authenticated
  using (owner_id = (select auth.uid()) or public.is_farm_member(id));
create policy farms_insert on public.farms for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy farms_update on public.farms for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

-- Members: a user always sees their own rows (also after being removed, so
-- the device can react) and the other members of their farms. New members
-- only join through accept_farm_invite. The owner removes or restores a
-- worker by changing deleted_at, which is the only column the app may update.
grant select on public.farm_members to authenticated;
grant update (deleted_at) on public.farm_members to authenticated;
create policy members_select on public.farm_members for select to authenticated
  using (user_id = (select auth.uid()) or public.is_farm_member(farm_id));
create policy members_update on public.farm_members for update to authenticated
  using (public.is_farm_owner(farm_id) and role <> 'owner')
  with check (public.is_farm_owner(farm_id) and role <> 'owner');

-- Invitations: only the owner of the farm creates, lists and cancels them.
grant select, insert, delete on public.farm_invites to authenticated;
create policy invites_select on public.farm_invites for select to authenticated
  using (public.is_farm_owner(farm_id));
create policy invites_insert on public.farm_invites for insert to authenticated
  with check (public.is_farm_owner(farm_id) and created_by = (select auth.uid()));
create policy invites_delete on public.farm_invites for delete to authenticated
  using (public.is_farm_owner(farm_id));

-- Functions: Postgres lets every role call a new function, and these live in
-- the schema the API exposes. Signed-in users call three of them: the two
-- membership tests, which the policies use, and accept_farm_invite. Nobody
-- calls a trigger function directly.
revoke execute on function
  public.set_updated_at(),
  public.add_owner_as_member(),
  public.is_farm_member(uuid),
  public.is_farm_owner(uuid),
  public.accept_farm_invite(text)
from public, anon, authenticated, service_role;

grant execute on function
  public.is_farm_member(uuid),
  public.is_farm_owner(uuid),
  public.accept_farm_invite(text)
to authenticated;
