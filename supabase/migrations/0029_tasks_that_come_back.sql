begin;

-- A task that comes back every so many days (0027). When it is done, the next one is made
-- here, whichever phone and whichever version of the app said that it is done: the same
-- work, for the same person, with its hour and its reminder, and for the same animals but
-- for those that have left the flock. When that is taken back, the next one goes too, as
-- long as nobody has done anything with it.
--
-- A task that writes on the health cards makes no other one: the next day of a care is on
-- the card of each animal.
create function private.follow_on() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  next_id uuid := private.following_id(new.id);
  -- The day it was done, where the person who did it is.
  done_on date;
begin
  if new.completed_at is null then
    if tg_op = 'UPDATE' and old.completed_at is not null then
      -- Made in one moment and never written on since: nobody has touched it.
      update public.farm_tasks n set deleted_at = now()
      where n.id = next_id and n.farm_id = new.farm_id and n.deleted_at is null and n.completed_at is null and n.updated_at = n.created_at;
    end if;
    return null;
  end if;
  if new.repeat_days is null or new.health_kind is not null or new.deleted_at is not null
      or (tg_op = 'UPDATE' and old.completed_at is not null and old.repeat_days is not null) then
    return null;
  end if;
  if exists (select 1 from public.farm_task_animals a where a.task_id = new.id and a.deleted_at is null) and not exists (
      select 1 from public.farm_task_animals a join public.sheep s on s.id = a.sheep_id
      where a.task_id = new.id and a.deleted_at is null and s.status = 'alive' and s.deleted_at is null) then
    return null;
  end if;

  done_on := (new.completed_at at time zone coalesce(
    (select w.zone from private.people_to_tell(new.farm_id, auth.uid()) w where w.user_id = auth.uid()), 'UTC'))::date;
  -- One that was there and went, with the first word on the task or by someone's hand, is
  -- there again: the task was done anew.
  insert into public.farm_tasks as n
    (id, farm_id, title, kind, species, due_on, notes, due_at, remind_before, repeat_days, important, assigned_to, assigned_by)
  values (next_id, new.farm_id, new.title, new.kind, new.species, private.following_day(new.due_on, new.repeat_days, done_on), new.notes,
    new.due_at, new.remind_before, new.repeat_days, new.important, new.assigned_to, new.assigned_by)
  on conflict (id) do update set title = excluded.title, kind = excluded.kind, species = excluded.species, due_on = excluded.due_on, notes = excluded.notes,
    due_at = excluded.due_at, remind_before = excluded.remind_before, repeat_days = excluded.repeat_days, important = excluded.important,
    assigned_to = excluded.assigned_to, completed_at = null, deleted_at = null, created_at = now()
    where n.farm_id = excluded.farm_id and n.deleted_at is not null;
  -- The phone may have made the task by itself, which knows nothing of the animals.
  insert into public.farm_task_animals (id, task_id, sheep_id, farm_id)
  select private.following_id(a.id), n.id, a.sheep_id, n.farm_id
  from public.farm_tasks n join public.farm_task_animals a on a.task_id = new.id and a.deleted_at is null
    join public.sheep s on s.id = a.sheep_id and s.status = 'alive' and s.deleted_at is null
  where n.id = next_id and n.farm_id = new.farm_id and n.deleted_at is null and n.completed_at is null
  on conflict do nothing;
  return null;
end $$;
revoke all on function private.follow_on() from public, anon, authenticated, service_role;
create trigger follow_on after insert or update on public.farm_tasks for each row execute function private.follow_on();

commit;
