begin;

-- An undo, or a removal, is about the care its phone had in view. Two ways were
-- left in which the report of someone else went with it, without a word.
--
-- Two people gave the same care for one line of a checklist. The second report
-- found the event of the first, said the same, and left no trace. An undo of the
-- first, decided before its phone knew of the second, then took both away, and
-- the withdrawal with them.
--
-- And a second report that arrived while the event was being removed was weighed
-- against an event that was already going.
--
-- The dates of a report had a gap as well. Someone who corrected them on the card
-- before the tick was sent was asked to confirm their own dates. When someone else
-- had ticked first, those dates never reached the farm at all.
--
-- And a checklist made for an animal that left the flock at that very moment stayed
-- open on the farm, with nothing left to do on it.
--
-- No row changes. One table and one trigger are added, two functions are replaced.
lock table public.sheep_health_records in share row exclusive mode;

-- The reports of a care that an event already holds, under the id the phone of
-- each person had given its own. One arrives once, however often it is sent.
-- They belong to the line of the checklist the event was given for: told_over is
-- the version of that line the report found, heard_at the version it left.
create table private.care_reports (
  event_id uuid not null references public.sheep_health_records (id) on delete cascade,
  report_id uuid not null,
  told_over timestamptz not null,
  heard_at timestamptz not null,
  primary key (event_id, report_id)
);
alter table private.care_reports enable row level security;
revoke all on private.care_reports from public, anon, authenticated, service_role;

-- The checklist decision runs with the rights of the person, who can neither read
-- nor write the reports. It says one of two things in plan_review, and neither is
-- ever stored there:
--   {"report":id}         someone else gave the care this event holds
--   {"undone":version}    the event goes, by a phone that had this version of the
--                         line in view, or none when it never had an answer
-- A report leaves the event as it is and its line with a new version, which every
-- phone reads again. An undo decided on an older one is refused, and the person is
-- told. Decided on the new one, it is an undo of both.
create function private.hear_care_report()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  said jsonb := new.plan_review::jsonb;
  line public.farm_task_animals;
  seen timestamptz;
begin
  if said ? 'report' then
    select * into line from public.farm_task_animals where health_record_id = old.id;
    if found then
      insert into private.care_reports (event_id, report_id, told_over, heard_at)
        values (old.id, (said->>'report')::uuid, line.updated_at, now())
        on conflict do nothing;
      -- Sent again after a lost reply, it is known: the line keeps its version.
      if found then
        update public.farm_task_animals set updated_at = now() where id = line.id;
      end if;
    end if;
    return null;
  end if;
  if said ? 'undone' then
    seen := (said->>'undone')::timestamptz;
    new.plan_review := old.plan_review;
  end if;
  -- A removal that says nothing of what its phone had in view counts as well: an
  -- earlier version of the app, or one that was waiting before this. As long as
  -- the line is on its checklist, keep_checked_care refuses that one and says why.
  if new.deleted_at is not null and old.deleted_at is null then
    select a.* into line from public.farm_task_animals a join public.farm_tasks t on t.id = a.task_id
      where a.health_record_id = old.id and a.done_at is not null
        and (said ? 'undone' or t.deleted_at is not null or a.deleted_at is not null);
    -- A version is the moment its writer began. One that began first can be
    -- written last, so a report also counts for the version it was told over.
    if found and seen is distinct from line.updated_at and exists (
      select 1 from private.care_reports r
      where r.event_id = old.id
        and (seen is null or seen < r.heard_at or (seen <= r.told_over and seen <> r.heard_at))
    ) then
      raise exception 'someone else recorded this care' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.hear_care_report() from public, anon, authenticated, service_role;

-- Triggers of one moment run in the order of their names: this one comes before
-- keep_review_dates, which then finds plan_review as it was.
create trigger hear_care_report before update of plan_review, deleted_at on public.sheep_health_records
  for each row execute function private.hear_care_report();

-- The checklist decision of 0019 with four changes. A second report holds the
-- event before it is weighed, and is written down beside it. An undo says which
-- version of the line its phone had. An undo of a tick whose answer never arrived
-- names what was sent, so a correction made since is not undone with it. And the
-- dates a person corrected before the tick was sent are what that person reports.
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
  question jsonb;
  planned boolean;
  reported boolean := false;
  late boolean := false;
  other_care boolean;
  other_plan boolean := false;
  own_dates boolean := false;
  weighed boolean := false;
  told_kind text;
  told_title text;
  undone jsonb := p_check->'observed_plan'->'removed';
begin
  perform 1 from public.sheep where id=wanted.sheep_id and farm_id=wanted.farm_id for update;
  if not found then raise exception 'animal not available' using errcode='23503'; end if;
  select * into plan from public.farm_tasks where id=wanted.task_id and farm_id=wanted.farm_id for update;
  if not found then raise exception 'task not available' using errcode='23503'; end if;
  -- A task someone removed plans nothing any more, but it does not undo what
  -- was done: a report of its care goes on the animal, with the question of
  -- any care that no task plans.
  planned:=plan.deleted_at is null and plan.health_kind is not null and plan.health_title is not null;
  if observed ? 'due' and observed ? 'until' then
    seen_due:=(observed->>'due')::date;
    seen_until:=(observed->>'until')::date;
    other_plan:=(seen_due,seen_until) is distinct from (plan.health_next_due_on,plan.health_withdrawal_until);
    -- Other dates than those of the plan the person saw were corrected on the
    -- card before the tick was sent. They are the dates of this report.
    own_dates:=(due_day,until_day) is distinct from
      (case when seen_due>=given_on then seen_due end,case when seen_until>=given_on then seen_until end);
    if own_dates then
      seen_due:=due_day;
      seen_until:=until_day;
    end if;
  else
    seen_due:=due_day;
    seen_until:=until_day;
  end if;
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
    if undone is not null then
      -- The undo names the care it removes. One that someone corrected since,
      -- or that has another question now, is not the one the person undid. A
      -- phone that never had the answer to its tick names what it sent: that
      -- is the event as long as nobody wrote on it since it was made.
      select * into care from public.sheep_health_records where id=prior for update;
      if care.deleted_at is null and care.updated_at<>care.created_at and
          (care.kind,care.title,care.recorded_on,care.next_due_on,care.withdrawal_until,care.plan_review::jsonb->>'id') is distinct from
          (undone->>'kind',undone->>'title',(undone->>'day')::date,(undone->>'due')::date,(undone->>'until')::date,undone->>'review') then
        raise exception 'the event was corrected since' using errcode='23514';
      end if;
    end if;
    -- The version of the line that the phone had in view goes with it: the
    -- event refuses an undo that knows nothing of a report beside it.
    update public.sheep_health_records set deleted_at=now(),plan_review=jsonb_build_object('undone',undone->>'version')::text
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
      reported:=true;
    elsif planned then
      raise exception 'health event required' using errcode='23514';
    end if;
  elsif saved.done_at is not null and wanted.done_at is not null and wanted.health_record_id is not null and
        wanted.health_record_id is distinct from saved.health_record_id then
    -- Held until this report is beside it: a removal of the event at this very
    -- moment is seen here, or meets the report. Never both, never neither.
    select * into care from public.sheep_health_records
      where id=saved.health_record_id and farm_id=saved.farm_id and sheep_id=saved.sheep_id and deleted_at is null for update;
    if not found then
      -- Completed first by someone whose task had no care on it, or with an
      -- event removed after its task was. What this person gave is the only
      -- care of the item: written as a first tick writes it, and tied to the
      -- item that stays completed as it was.
      reported:=true;
      late:=true;
    else
      -- Someone completed this item first, and theirs stays the only event.
      -- What this person gave, the day they gave it and the dates their phone
      -- showed, or that they put in their place, are still their report. The
      -- event weighs it once, however often it arrives: a different product,
      -- a different day or a different date is never dropped.
      -- The same care changes nothing on the event. It is written down beside
      -- it, and the line gets a new version for the phones that hold it.
      update public.sheep_health_records set plan_review=jsonb_build_object('report',wanted.health_record_id)::text where id=care.id;
      update public.sheep_health_records
        set plan_review=jsonb_build_object('seen',jsonb_build_object('due',seen_due,'until',seen_until,
          'kind',dose->>'kind','title',dose->>'title','day',given_on))::text
        where id=care.id;
      weighed:=true;
      select * into saved from public.farm_task_animals where id=saved.id;
    end if;
  end if;
  if reported then
    -- A report is never refused or dropped because the task has changed since
    -- the phone read it. The one event says what was REPORTED: what a task
    -- plans was not given because it is planned, and must not end the
    -- reminder of a vaccine nobody gave. What the task says now is kept
    -- beside the event for a person to check, with whatever else differs.
    told_kind:=dose->>'kind';
    told_title:=dose->>'title';
    -- Compare the plan at the tick (including explicit nulls) to the
    -- locked plan. Older queues only retained effective dates. Do not
    -- compare updated_at: a different animal's tick also changes it.
    -- Dates the person chose are no difference with a plan they had in view.
    -- A plan that changed meanwhile they never saw: that one is beside them.
    current_due:=case when planned and plan.health_next_due_on>=given_on then plan.health_next_due_on end;
    current_until:=case when planned and plan.health_withdrawal_until>=given_on then plan.health_withdrawal_until end;
    other_care:=(told_kind,told_title) is distinct from (plan.health_kind,plan.health_title) or not planned;
    if other_care or (other_plan and not own_dates) or
        ((due_day,until_day) is distinct from (current_due,current_until) and (other_plan or not own_dates)) then
      question:=jsonb_build_object('wasDue',seen_due,'nowDue',case when planned then plan.health_next_due_on end,
                                   'wasUntil',seen_until,'nowUntil',case when planned then plan.health_withdrawal_until end);
      if other_care then
        question:=question||jsonb_build_object('wasKind',told_kind,'wasTitle',told_title,
          'nowKind',case when planned then plan.health_kind end,'nowTitle',case when planned then plan.health_title end);
      end if;
      due_day:=least(due_day,current_due,case when seen_due>=given_on then seen_due end);
      until_day:=greatest(until_day,current_until,case when seen_until>=given_on then seen_until end);
    end if;
    if delivered.id is null then
      insert into public.sheep_health_records(id,farm_id,sheep_id,kind,title,recorded_on,next_due_on,withdrawal_until,notes,plan_review)
        values(wanted.health_record_id,wanted.farm_id,wanted.sheep_id,told_kind,told_title,
          given_on,due_day,until_day,dose->>'notes',question::text);
    elsif question is not null then
      update public.sheep_health_records set next_due_on=due_day,withdrawal_until=until_day,plan_review=question::text where id=delivered.id;
    end if;
    if question is null then
      -- Nothing to check. Keep that this report was weighed, for the day the
      -- event is corrected and the same completion arrives from another phone.
      update public.sheep_health_records set plan_review=jsonb_build_object('seen',
          jsonb_build_object('due',due_day,'until',until_day,'kind',told_kind,'title',told_title,'day',given_on))::text
        where id=wanted.health_record_id;
    end if;
  end if;
  if not existing then
    insert into public.farm_task_animals(id,farm_id,task_id,sheep_id,done_at,health_record_id)
      values(wanted.id,wanted.farm_id,wanted.task_id,wanted.sheep_id,wanted.done_at,wanted.health_record_id) returning * into saved;
  elsif saved.done_at is null and (wanted.done_at is not null or retired.id is not null) or
        (wanted.done_at is null and saved.done_at is not null) then
    update public.farm_task_animals set done_at=wanted.done_at,health_record_id=wanted.health_record_id where id=wanted.id returning * into saved;
  elsif late then
    update public.farm_task_animals set health_record_id=wanted.health_record_id where id=wanted.id returning * into saved;
  end if;
  select * into care from public.sheep_health_records where id=saved.health_record_id;
  if prior is not null and retired.id is null then
    select * into retired from public.sheep_health_records where id=prior and farm_id=saved.farm_id and sheep_id=saved.sheep_id and deleted_at is not null;
  end if;
  -- "weighed" tells the phone that its report is beside the event of someone else.
  return to_jsonb(saved)||jsonb_build_object('health',to_jsonb(care),'retired',to_jsonb(retired),'weighed',weighed);
end $$;
revoke execute on function public.apply_task_check(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.apply_task_check(jsonb) to authenticated;

-- The summary of a checklist, as in 0013 with one change: a new line holds its
-- animal. The departure of an animal looks at the lines it can see, and does not
-- see one that is being written. Now one of the two waits for the other, and the
-- later one finds the animal and its line as they are.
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
    -- A separate statement after the row lock sees the last committed tick.
    perform 1 from public.farm_tasks where id=new.task_id and farm_id=new.farm_id for update;
    update public.farm_tasks set completed_at=completed_at where id=new.task_id and farm_id=new.farm_id;
  else
    for target in select a.task_id from public.farm_task_animals a where a.sheep_id=new.id and a.deleted_at is null order by a.task_id loop
      perform 1 from public.farm_tasks where id=target for update;
      update public.farm_tasks set completed_at=completed_at where id=target;
    end loop;
  end if;
  return null;
end $$;

commit;
