begin;

-- A list of animals is summed up once for all that is written of it in one go.
--
-- The task of a list says whether every animal of it is done (0013). That was worked out anew
-- for each line that was written, and each time over the whole list: the work grew with the
-- square of the animals. A list that comes back is where it shows. Whoever ticks the last animal
-- waits while the next list is written, line after line: with 1,000 animals it was counted 1,000
-- times over, and took four times as long as with 500.
--
-- From here on each line is still held against the flock by itself, and its list is summed up
-- once, when all of its lines are written. The order is the same: first the animals, then the
-- task, and only then what follows from it. A line that is written alone, as the phones do, has
-- the very same done for it as before.

-- As in 0022, without the task: that is for what comes next.
create or replace function private.reconcile_checklist() returns trigger
language plpgsql set search_path = '' as $$
declare
  target uuid;
  finished timestamptz;
  remaining boolean;
begin
  if tg_table_name = 'farm_tasks' then
    select bool_or(a.done_at is null and s.status='alive' and s.deleted_at is null), max(a.done_at)
      into remaining,finished from public.farm_task_animals a join public.sheep s on s.id=a.sheep_id
      where a.task_id=new.id and a.deleted_at is null;
    if remaining is not null then
      new.completed_at := case when not remaining then coalesce(finished,old.completed_at,now()) end;
    end if;
    return new;
  end if;
  if tg_table_name='farm_task_animals' then
    if tg_op='UPDATE' and (old.farm_id,old.task_id,old.sheep_id) is distinct from (new.farm_id,new.task_id,new.sheep_id) then
      raise exception 'a checklist item cannot move' using errcode='23514';
    end if;
    if new.done_at is not null and new.deleted_at is null and
       (tg_op='INSERT' or old.done_at is null or old.health_record_id is distinct from new.health_record_id) then
      perform 1 from public.sheep where id=new.sheep_id and farm_id=new.farm_id and deleted_at is null and status='alive' for update;
      if not found then raise exception 'not in the flock' using errcode='23514'; end if;
    elsif tg_op='INSERT' then
      perform 1 from public.sheep where id=new.sheep_id and farm_id=new.farm_id for share;
    end if;
  else
    for target in select a.task_id from public.farm_task_animals a where a.sheep_id=new.id and a.deleted_at is null order by a.task_id loop
      perform 1 from public.farm_tasks where id=target for update;
      update public.farm_tasks set completed_at=completed_at where id=target;
    end loop;
  end if;
  return null;
end $$;

create function private.sum_up_lists() returns trigger
language plpgsql set search_path = '' as $$
declare
  list record;
begin
  for list in select distinct l.task_id, l.farm_id from lines l order by l.task_id loop
    -- A separate statement after the row lock sees the last committed tick.
    perform 1 from public.farm_tasks t where t.id = list.task_id and t.farm_id = list.farm_id for update;
    update public.farm_tasks t set completed_at = t.completed_at where t.id = list.task_id and t.farm_id = list.farm_id;
  end loop;
  return null;
end $$;
revoke all on function private.sum_up_lists() from public, anon, authenticated, service_role;

-- After the checks of each line, whatever their names: what is of the whole statement comes last.
create trigger sum_up_added after insert on public.farm_task_animals
  referencing new table as lines for each statement execute function private.sum_up_lists();
create trigger sum_up_changed after update on public.farm_task_animals
  referencing new table as lines for each statement execute function private.sum_up_lists();

commit;
