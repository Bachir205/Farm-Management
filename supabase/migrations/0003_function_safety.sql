-- Function safety, after the first report of the Supabase Security Advisor.
-- Nothing changes for the app: same tables, same rows, same rules.

-- A fixed search_path -----------------------------------------------------------
-- A function without one looks its names up along the search_path of whoever
-- calls it. These three already write every name in full, so an empty path
-- changes nothing today. It keeps a later edit from depending on the caller.

alter function public.set_updated_at() set search_path = '';
alter function public.check_sheep_parents() set search_path = '';
alter function public.sheep_ancestors(uuid, int) set search_path = '';

-- Membership tests out of the API -------------------------------------------------
-- is_farm_member and is_farm_owner run with the rights of their owner: the
-- policies of farm_members could not read farm_members otherwise. The API
-- offers every function of the public schema as /rpc/<name>, so the two tests
-- move to a schema the API does not expose.
-- The policies keep working unchanged, because a policy remembers the function
-- itself and not its name. Signed-in users keep the right to execute the two
-- functions, which is all a policy needs. No API role gets the schema itself,
-- so nobody can call them by name.

create schema private;
revoke all on schema private from public, anon, authenticated, service_role;

alter function public.is_farm_member(uuid) set schema private;
alter function public.is_farm_owner(uuid) set schema private;

-- From now on:
--   * every function sets search_path = ''
--   * a function that runs with the rights of its owner (security definer) is
--     created in the private schema, unless the app itself calls it, like
--     accept_farm_invite
--   * a policy calls private.is_farm_member(farm_id) or private.is_farm_owner(farm_id)
