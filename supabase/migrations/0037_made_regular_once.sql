begin;

-- What a task to do once becomes when somebody makes it regular: once.
--
-- The phone enters the washing, or the cleaning of a place, and removes the task (0024, 0033).
-- Two people who both did that without a connection made two of one list: both stood, and both
-- reminded everybody of the same sheep. And where somebody had ticked an animal first, the list
-- stayed, and so did the washing beside it.
--
-- The app gives the same id to what two phones make of one task, so that the second one finds
-- the first, with its sheep and all that was washed. Here the farm keeps to it, whatever an app
-- says:
--
--   the task is still there      somebody had begun it, or done it, and it stays (0033). Then
--                                there is nothing in its place
--   it was made regular already  one entry takes the place of a task. Another one can when that
--                                one was removed
--
-- What a farm has already stays: it is corrected, stopped and removed as before, and only its
-- people can say which of two they go by (supabase/tests/contradictions-preflight.sql lists
-- them). An app of before does not say what it made an entry of, and nobody takes two of them
-- for one because they have the same name.
create function private.takes_the_place() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  task record;
begin
  -- One that stands is only corrected. And anybody who is not of the farm is refused by the rules of the table.
  if (tg_op = 'UPDATE' and old.deleted_at is null and new.from_task_id is not distinct from old.from_task_id)
      or (auth.uid() is not null and not private.is_farm_member(new.farm_id)) then
    return new;
  end if;
  -- Whoever comes second waits here for the first one, and whoever ticks an animal of the list as well (see private.carry_washes).
  select t.deleted_at into task from public.farm_tasks t where t.id = new.from_task_id and t.farm_id = new.farm_id for update;
  if found and task.deleted_at is null then
    raise exception 'the task is still there' using errcode = '23514';
  end if;
  if exists (select 1 from public.upkeep_items i where i.from_task_id = new.from_task_id and i.farm_id = new.farm_id and i.id <> new.id and i.deleted_at is null) then
    raise exception 'the task was made regular already' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function private.takes_the_place() from public, anon, authenticated, service_role;
create trigger takes_the_place before insert or update of from_task_id, deleted_at on public.upkeep_items
  for each row when (new.from_task_id is not null and new.deleted_at is null) execute function private.takes_the_place();

commit;
