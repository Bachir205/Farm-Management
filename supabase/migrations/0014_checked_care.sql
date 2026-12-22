begin;

-- Stop for a human decision about any already broken links. The preflight
-- reports the farm/item ids, never guesses which half should be restored.
lock table public.farm_tasks, public.farm_task_animals, public.sheep_health_records in share row exclusive mode;
do $$
begin
  if exists (
    select 1 from public.farm_task_animals c
      join public.farm_tasks t on t.id=c.task_id and t.farm_id=c.farm_id
      join public.sheep_health_records h on h.id=c.health_record_id and h.farm_id=c.farm_id and h.sheep_id=c.sheep_id
    where t.deleted_at is null and c.deleted_at is null and c.done_at is not null and h.deleted_at is not null
  ) then raise exception 'deleted_check_event: review the preflight before upgrading' using errcode='23514'; end if;
end $$;

-- Keep the original and current calendar instructions where every phone can
-- see them. The ordinary date columns hold the conservative values until review.
alter table public.sheep_health_records add column plan_review text
  constraint care_review_dates check (plan_review is null or (
    jsonb_typeof(plan_review::jsonb)='object' and
    plan_review::jsonb ?& array['wasDue','nowDue','wasUntil','nowUntil'] and
    plan_review::jsonb=jsonb_build_object(
      'wasDue',(plan_review::jsonb->>'wasDue')::date,'nowDue',(plan_review::jsonb->>'nowDue')::date,
      'wasUntil',(plan_review::jsonb->>'wasUntil')::date,'nowUntil',(plan_review::jsonb->>'nowUntil')::date)
  ));

-- A tick and its event are one operation. Defer the check until both halves
-- of an undo have been written. Serialize link changes against event removal.
create function private.keep_checked_care() returns trigger
language plpgsql set search_path = '' as $$
declare
  event_id uuid;
  restored_task uuid;
begin
  if tg_table_name='sheep_health_records' then
    event_id:=new.id;
  elsif tg_table_name='farm_task_animals' then
    event_id:=new.health_record_id;
    perform 1 from public.sheep_health_records where id=event_id for update;
  else
    restored_task:=new.id;
    perform 1 from public.sheep_health_records h join public.farm_task_animals a on a.health_record_id=h.id
      where a.task_id=restored_task order by h.id for update of h;
  end if;
  if exists (
    select 1 from public.farm_task_animals c
      join public.farm_tasks t on t.id=c.task_id and t.farm_id=c.farm_id
      join public.sheep_health_records h on h.id=c.health_record_id and h.farm_id=c.farm_id and h.sheep_id=c.sheep_id
    where (h.id=event_id or t.id=restored_task) and t.deleted_at is null
      and c.deleted_at is null and c.done_at is not null and h.deleted_at is not null
  ) then raise exception 'undo the checklist before removing its event' using errcode='23514'; end if;
  return null;
end $$;
revoke execute on function private.keep_checked_care() from public, anon, authenticated, service_role;
create constraint trigger keep_checked_event after update of deleted_at on public.sheep_health_records
  deferrable initially deferred for each row when (new.deleted_at is not null) execute function private.keep_checked_care();
create constraint trigger keep_active_event after insert or update of done_at,health_record_id,deleted_at on public.farm_task_animals
  deferrable initially deferred for each row when (new.health_record_id is not null) execute function private.keep_checked_care();
create constraint trigger check_restored_task after update of deleted_at on public.farm_tasks
  deferrable initially deferred for each row when (old.deleted_at is not null and new.deleted_at is null) execute function private.keep_checked_care();

-- A form on an older phone may not know that dates are disputed. It can
-- still edit notes, but must not silently change a date under a review.
create function private.keep_review_dates() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.plan_review is not null and new.plan_review is not null and
      (new.withdrawal_until,new.next_due_on) is distinct from (old.withdrawal_until,old.next_due_on) then
    raise exception 'confirm the care dates first' using errcode='23514';
  end if;
  return new;
end $$;
revoke execute on function private.keep_review_dates() from public, anon, authenticated, service_role;
create trigger keep_review_dates before update of withdrawal_until,next_due_on on public.sheep_health_records
  for each row execute function private.keep_review_dates();

-- One authenticated, RLS-bound transaction for a checklist decision. The
-- caller supplies the offline ids and local calendar date. Never replace a
-- different completed tick or delete an event merely because its title fits.
create or replace function public.apply_task_check(p_check jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  wanted public.farm_task_animals := jsonb_populate_record(null::public.farm_task_animals,p_check);
  saved public.farm_task_animals;
  care public.sheep_health_records;
  retired public.sheep_health_records;
  prior uuid := (p_check->>'removed_id')::uuid;
  dose jsonb := p_check->'event';
  plan public.farm_tasks;
  existing boolean;
  delivered public.sheep_health_records;
  given_on date := (dose->>'recorded_on')::date;
  due_day date := (dose->>'next_due_on')::date;
  until_day date := (dose->>'withdrawal_until')::date;
  observed jsonb := p_check->'observed_plan';
  seen_due date;
  seen_until date;
  current_due date;
  current_until date;
  review text;
begin
  perform 1 from public.sheep where id=wanted.sheep_id and farm_id=wanted.farm_id for update;
  if not found then raise exception 'animal not available' using errcode='23503'; end if;
  select * into plan from public.farm_tasks where id=wanted.task_id and farm_id=wanted.farm_id and deleted_at is null for update;
  if not found then raise exception 'task not available' using errcode='23503'; end if;
  select * into saved from public.farm_task_animals where id=wanted.id for update;
  existing := found;
  if existing and ((saved.farm_id,saved.sheep_id,saved.task_id) is distinct from
        (wanted.farm_id,wanted.sheep_id,wanted.task_id) or saved.deleted_at is not null) then
    raise exception 'checklist item not available' using errcode='23514';
  end if;
  if not existing and wanted.updated_at is not null then
    raise exception 'item not available' using errcode='23503';
  end if;
  if prior is not null and saved.health_record_id=prior and saved.done_at is not null then
    update public.sheep_health_records set deleted_at=now()
      where id=prior and sheep_id=saved.sheep_id and farm_id=saved.farm_id and deleted_at is null;
    select * into retired from public.sheep_health_records where id=prior;
    saved.done_at:=null;
  elsif existing and wanted.done_at is null and saved.done_at is not null and
       (saved.health_record_id is not null or wanted.updated_at is distinct from saved.updated_at) then
    raise exception 'a newer completion needs review' using errcode='23514';
  end if;
  -- v9 sent an event before its tick. With or without the receipt, the
  -- upgrading phone knows the exact id from its still-pending link. Look up
  -- ONLY that id. A same-product independent event is never a candidate.
  if wanted.done_at is not null and wanted.health_record_id is not null and
      wanted.health_record_id is distinct from saved.health_record_id then
    select * into delivered from public.sheep_health_records where id=wanted.health_record_id for update;
    if found then
      if (dose->>'id')::uuid is distinct from delivered.id or
          (delivered.farm_id,delivered.sheep_id,delivered.kind,delivered.title,delivered.recorded_on,
           delivered.next_due_on,delivered.withdrawal_until,delivered.notes) is distinct from
          (wanted.farm_id,wanted.sheep_id,dose->>'kind',dose->>'title',given_on,due_day,until_day,dose->>'notes') or
          exists(select 1 from public.farm_task_animals where health_record_id=delivered.id) or
          (p_check->>'generated_id')::uuid is distinct from delivered.id or delivered.plan_review is not null then
        raise exception 'dose needs review' using errcode='23514';
      end if;
      if saved.done_at is not null then
        -- A second phone won the same check. Only retire an unchanged,
        -- proven provisional copy. A retry returns the same tombstone.
        select * into care from public.sheep_health_records where id=saved.health_record_id for update;
        if not found or care.deleted_at is not null or
           (care.kind,care.title,care.recorded_on,care.next_due_on,care.withdrawal_until) is distinct from
           (delivered.kind,delivered.title,delivered.recorded_on,delivered.next_due_on,delivered.withdrawal_until) then
          raise exception 'dose needs review' using errcode='23514';
        end if;
        if delivered.deleted_at is not null then
          retired:=delivered;
        elsif delivered.created_at=delivered.updated_at and delivered.notes is null then
          update public.sheep_health_records set deleted_at=now() where id=delivered.id returning * into retired;
        else
          raise exception 'dose needs review' using errcode='23514';
        end if;
      elsif delivered.deleted_at is not null or delivered.created_at<>delivered.updated_at then
        raise exception 'dose needs review' using errcode='23514';
      end if;
    end if;
  end if;
  if saved.done_at is null and wanted.done_at is not null then
    -- Do not resurrect a tick already accepted and subsequently undone.
    if existing and saved.updated_at is distinct from wanted.updated_at and retired.id is null then
      raise exception 'checklist changed since last reading' using errcode='23514';
    end if;
    if wanted.health_record_id is not null then
      if dose->>'title' is distinct from plan.health_title or dose->>'kind' is distinct from plan.health_kind then
        raise exception 'health plan changed' using errcode='23514';
      end if;
      -- Compare the plan at the tick (including explicit nulls) to the
      -- locked plan. Older queues only retained effective dates. Do not
      -- compare updated_at: a different animal's tick also changes it.
      current_due:=case when plan.health_next_due_on>=given_on then plan.health_next_due_on end;
      current_until:=case when plan.health_withdrawal_until>=given_on then plan.health_withdrawal_until end;
      if observed ? 'due' and observed ? 'until' then
        seen_due:=(observed->>'due')::date;
        seen_until:=(observed->>'until')::date;
      else
        seen_due:=due_day;
        seen_until:=until_day;
      end if;
      if (due_day,until_day) is distinct from (current_due,current_until) or
          (observed ? 'due' and observed ? 'until' and
           (seen_due,seen_until) is distinct from (plan.health_next_due_on,plan.health_withdrawal_until)) then
        review:=jsonb_build_object('wasDue',seen_due,'nowDue',plan.health_next_due_on,
                                   'wasUntil',seen_until,'nowUntil',plan.health_withdrawal_until)::text;
        due_day:=least(due_day,current_due,case when seen_due>=given_on then seen_due end);
        until_day:=greatest(until_day,current_until,case when seen_until>=given_on then seen_until end);
      end if;
      if delivered.id is null then
        insert into public.sheep_health_records(id,farm_id,sheep_id,kind,title,recorded_on,next_due_on,withdrawal_until,notes,plan_review)
          values(wanted.health_record_id,wanted.farm_id,wanted.sheep_id,plan.health_kind,plan.health_title,
            given_on,due_day,until_day,dose->>'notes',review);
      elsif review is not null then
        update public.sheep_health_records set next_due_on=due_day,withdrawal_until=until_day,plan_review=review where id=delivered.id;
      end if;
    elsif plan.health_kind is not null and plan.health_title is not null then
      raise exception 'health event required' using errcode='23514';
    end if;
  end if;
  if not existing then
    insert into public.farm_task_animals(id,farm_id,task_id,sheep_id,done_at,health_record_id)
      values(wanted.id,wanted.farm_id,wanted.task_id,wanted.sheep_id,wanted.done_at,wanted.health_record_id) returning * into saved;
  elsif saved.done_at is null and (wanted.done_at is not null or retired.id is not null) or
        (wanted.done_at is null and saved.done_at is not null) then
    update public.farm_task_animals set done_at=wanted.done_at,health_record_id=wanted.health_record_id where id=wanted.id returning * into saved;
  end if;
  select * into care from public.sheep_health_records where id=saved.health_record_id;
  if prior is not null and retired.id is null then
    select * into retired from public.sheep_health_records where id=prior and farm_id=saved.farm_id and sheep_id=saved.sheep_id and deleted_at is not null;
  end if;
  return to_jsonb(saved)||jsonb_build_object('health',to_jsonb(care),'retired',to_jsonb(retired));
end $$;
revoke execute on function public.apply_task_check(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.apply_task_check(jsonb) to authenticated;

commit;
