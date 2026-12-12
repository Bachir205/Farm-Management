-- Members get a name, and a farm's name gets a rule.
-- Nothing is lost: the two columns are new, and the rules only refuse values
-- the app never sends.

-- Who a member is -----------------------------------------------------------
-- Until now a member was a user id and a role, so a list of members could not
-- say who is who. The owner invites people they know: they type the worker's
-- name when they make the code, and the name follows the code. The list of
-- codes then says who each code is for, and the list of members says who each
-- worker is. The worker only types the code. Emails stay inside Supabase Auth:
-- no member sees another member's address.

alter table public.farm_invites add column member_name text;
-- A code made before this migration has no name. It gets a plain one, so that
-- every invitation can be required to have a name from now on.
update public.farm_invites set member_name = 'Worker' where member_name is null;
alter table public.farm_invites
  alter column member_name set not null,
  add constraint farm_invites_member_name_length
    check (length(btrim(member_name)) between 1 and 60);

-- Empty for the owner, and for a worker who joined before this migration.
-- accept_farm_invite writes it when a worker joins.
alter table public.farm_members
  add column name text,
  add constraint farm_members_name_length
    check (name is null or length(btrim(name)) between 1 and 60);

-- The owner can correct it afterwards: a typing mistake, or a second Moussa
-- joins. The update policy of 0001 already says who may change a membership
-- and which one: the owner of the farm, on the rows of its workers. So a
-- worker renames nobody, and the owner's own row keeps no name.
grant update (name) on public.farm_members to authenticated;

-- The function of 0001, with two changes.
--   * The name goes from the invitation to the membership.
--   * Someone who already belongs to the farm gets the farm back and the code
--     is not used up. Before, the code was spent for nothing. Now it would also
--     give them the name that was meant for someone else.
-- Replacing a function keeps its owner and who may call it.
create or replace function public.accept_farm_invite(p_code text) returns uuid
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

  -- The owner, or a worker who is still in the farm: nothing changes, and the
  -- code stays good for the person it was made for.
  if exists (
    select 1 from public.farm_members
    where farm_id = v_invite.farm_id and user_id = auth.uid() and deleted_at is null
  ) then
    return v_invite.farm_id;
  end if;

  -- A member who was removed earlier is restored instead of duplicated, under
  -- the name of this invitation.
  insert into public.farm_members (farm_id, user_id, role, name)
  values (v_invite.farm_id, auth.uid(), 'worker', v_invite.member_name)
  on conflict (farm_id, user_id) do update
  set deleted_at = null, name = excluded.name;

  update public.farm_invites
  set accepted_by = auth.uid(), accepted_at = now()
  where id = v_invite.id;

  return v_invite.farm_id;
end $$;

-- A farm's name ---------------------------------------------------------------
-- The app refuses an empty name and stops at 60 characters. The server now says
-- the same, for a request that does not come from the app's own screen.

alter table public.farms
  add constraint farms_name_length check (length(btrim(name)) between 1 and 60);
