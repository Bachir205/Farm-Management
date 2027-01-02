begin;

-- What somebody plans from an entry of the upkeep: to do once on a day.
--
-- A cleaning that is over can be planned for one more day. Whether it was planned for that day
-- already, the app told by the title of the task: 'Clean: Shelter A' on one phone, 'Nettoyer :
-- Shelter A' on another one, and the shelter was to clean twice. The farm itself knew nothing of it.
--
-- From here on such a task says of which entry it is and of which work of it. With its day that is
-- what it is, in any language. The app gives the same id to what two phones plan for one day, so
-- that the second one finds the first. Here the farm keeps to it, whatever an app says: also
-- where one of the two was put off to that day, or opened again.
--
--   the second one says no more   it is put away, and what is noted beside it goes to the first
--   it says something else        an hour, a person, a reminder: it is not taken, and whoever
--                                 planned it decides
--
-- Of the tasks that are there nobody can tell from which entry they were planned, and nobody takes
-- one for another because they have the same name: they stay as they are. So do those that somebody
-- types, what was done, and the next time that comes by itself.

alter table public.farm_tasks
  -- Without a key to the entry: a phone can send the task before the entry that it is of.
  add column planned_item_id uuid,
  add column planned_act text,
  -- This plan and no other one, by an id that the phone drew. Two people who plan the same give the
  -- task the same id: by this each phone sees whether the task that is there is its own.
  add column plan_id uuid,
  add constraint farm_tasks_planned_check check (
    (planned_item_id is null) = (planned_act is null) and (planned_item_id is null) = (plan_id is null)
    and (planned_act is null or planned_act in ('done', 'repair')));
create unique index farm_tasks_planned_once on public.farm_tasks (farm_id, planned_item_id, planned_act, due_on)
  where planned_item_id is not null and completed_at is null and deleted_at is null;

create function private.planned_once() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  same public.farm_tasks;
  is_noted boolean;
begin
  -- One that is to do on that day already is only corrected. One that is sent again is not written
  -- again. And anybody who is not of the farm is refused by the rules of the table.
  if (tg_op = 'UPDATE' and old.completed_at is null and old.deleted_at is null and old.due_on = new.due_on)
      or (tg_op = 'INSERT' and exists (select 1 from public.farm_tasks t where t.id = new.id))
      or (auth.uid() is not null and not private.is_farm_member(new.farm_id)) then
    return new;
  end if;
  -- Whoever comes second waits here for the first one.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(concat_ws(' ', new.farm_id, new.planned_item_id, new.planned_act, new.due_on), 0));
  select * into same from public.farm_tasks t
  where t.farm_id = new.farm_id and t.planned_item_id = new.planned_item_id and t.planned_act = new.planned_act and t.due_on = new.due_on
    and t.completed_at is null and t.deleted_at is null and t.id <> new.id for update;
  if not found then
    return new;
  end if;

  is_noted := new.notes is null or position(new.notes in coalesce(same.notes, '')) > 0;
  if (num_nonnulls(new.due_at, new.remind_before, new.repeat_days, new.assigned_to) > 0 or new.important)
      and (new.due_at, new.remind_before, new.repeat_days, new.assigned_to, new.important)
        is distinct from (same.due_at, same.remind_before, same.repeat_days, same.assigned_to, same.important)
      or (not is_noted and length(concat_ws(E'\n', same.notes, new.notes)) > 1000) then
    raise exception 'the work is planned for that day' using errcode = '23514';
  end if;
  if not is_noted then
    update public.farm_tasks t set notes = concat_ws(E'\n', t.notes, new.notes) where t.id = same.id;
  end if;
  new.deleted_at := now();
  return new;
end $$;
revoke all on function private.planned_once() from public, anon, authenticated, service_role;
-- After "sign_work", which says whether a task is still done when somebody takes their word back.
create trigger to_do_once before insert or update on public.farm_tasks
  for each row when (new.planned_item_id is not null and new.completed_at is null and new.deleted_at is null) execute function private.planned_once();

commit;
