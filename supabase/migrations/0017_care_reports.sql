begin;

-- A treatment ticked on a checklist is a report of what a person gave. It was
-- refused, or dropped without a word, when the owner had changed the task
-- since: another product, another kind of care, or no care at all. And the
-- day of an event travelled beside an answer instead of inside it, so the
-- same answer sent twice wrote the day twice. Both end here.
lock table public.sheep_health_records in share row exclusive mode;

-- A question may now also say that the care itself differs, or the day, each
-- as a whole pair of sides: all of its keys or none.
alter table public.sheep_health_records drop constraint care_review_dates;
alter table public.sheep_health_records add constraint care_review_dates check (plan_review is null or (
    jsonb_typeof(plan_review::jsonb)='object' and
    plan_review::jsonb->>'id' is not null and
    jsonb_typeof(coalesce(plan_review::jsonb->'more','[]'::jsonb))='array' and
    coalesce(plan_review::jsonb->'choices','true'::jsonb)='true'::jsonb and
    (plan_review::jsonb ?& array['wasKind','wasTitle','nowKind','nowTitle'] or
      not plan_review::jsonb ?| array['wasKind','wasTitle','nowKind','nowTitle']) and
    (plan_review::jsonb ?& array['wasDay','nowDay'] or not plan_review::jsonb ?| array['wasDay','nowDay']) and
    plan_review::jsonb-array['more','choices','wasKind','wasTitle','nowKind','nowTitle','wasDay','nowDay']=
      jsonb_build_object('id',(plan_review::jsonb->>'id')::uuid,
        'wasDue',(plan_review::jsonb->>'wasDue')::date,'nowDue',(plan_review::jsonb->>'nowDue')::date,
        'wasUntil',(plan_review::jsonb->>'wasUntil')::date,'nowUntil',(plan_review::jsonb->>'nowUntil')::date)
  ));

-- The care of an event under a question is what was given, the day it was
-- given, the day the next is due and the day the withdrawal ends. It changes
-- as a whole or not at all. A writer says one of three things in plan_review,
-- in ONE update, and never sets the stored value:
--   {"wasDue",..}                a first question about an event that has none
--   {"seen":{"due","until","kind","title"}}
--                                what another person gave, and the plan their
--                                phone showed, when completing the same item
--   {"answer":id,"due","until","day","kind","title"}
--                                the whole answer to the question with that id
-- Every report and every answer is weighed once. An answer to the open
-- question is taken whole, its day and its care included. One the server
-- already has writes nothing at all: a retry cannot bring back a day someone
-- has corrected since. A different one is kept whole beside what stands, for
-- a person to decide, with the later withdrawal and the earlier next care
-- meanwhile. Entries of 0016 name no care: they stand for the event's own.
create or replace function private.keep_review_dates() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  was jsonb := case when tg_op='UPDATE' then old.plan_review::jsonb end;
  said jsonb := new.plan_review::jsonb;
  held jsonb;
  told jsonb;
  shown jsonb;
  asked private.care_reviews;
  review uuid;
  chosen boolean := false;
  other_care boolean := false;
  other_day boolean := false;
begin
  if tg_op='UPDATE' and said is not distinct from was then
    if was is not null and (new.kind,new.title,new.recorded_on,new.withdrawal_until,new.next_due_on) is distinct from
        (old.kind,old.title,old.recorded_on,old.withdrawal_until,old.next_due_on) then
      raise exception 'confirm the care dates first' using errcode='23514';
    end if;
    return new;
  end if;
  if said is null then
    if tg_op='INSERT' then return new; end if;
    raise exception 'confirm the care dates first' using errcode='23514';
  end if;
  if jsonb_typeof(said)<>'object' then
    raise exception 'care dates to check are an object' using errcode='23514';
  end if;
  if not said ?| array['seen','answer'] then
    if was is not null then
      raise exception 'confirm the care dates first' using errcode='23514';
    end if;
    review:=gen_random_uuid();
    insert into private.care_reviews(id,farm_id,event_id,plans) values(review,new.farm_id,new.id,jsonb_build_array(
      private.care_plan((said->>'wasDue')::date,(said->>'wasUntil')::date,new.recorded_on)||jsonb_build_object(
        'kind',case when said ? 'wasKind' then said->>'wasKind' else new.kind end,
        'title',case when said ? 'wasTitle' then said->>'wasTitle' else new.title end),
      private.care_plan((said->>'nowDue')::date,(said->>'nowUntil')::date,new.recorded_on)||jsonb_build_object(
        'kind',case when said ? 'nowKind' then said->>'nowKind' else new.kind end,
        'title',case when said ? 'nowTitle' then said->>'nowTitle' else new.title end)));
    new.plan_review:=((said-array['more','choices','wasDay','nowDay'])||jsonb_build_object('id',review))::text;
    return new;
  end if;
  if tg_op='INSERT' then
    raise exception 'a new event has no care dates to answer' using errcode='23514';
  end if;

  -- From here the care of the event is the server's. Start from what it holds.
  held:=jsonb_build_object('due',old.next_due_on,'until',old.withdrawal_until,'kind',old.kind,'title',old.title);
  new.plan_review:=old.plan_review;
  new.next_due_on:=old.next_due_on;
  new.withdrawal_until:=old.withdrawal_until;
  new.recorded_on:=old.recorded_on;
  new.kind:=old.kind;
  new.title:=old.title;
  if said ? 'seen' then
    shown:=jsonb_build_object('due',(said->'seen'->>'due')::date,'until',(said->'seen'->>'until')::date);
    told:=private.care_plan((shown->>'due')::date,(shown->>'until')::date,old.recorded_on)||jsonb_build_object(
      'kind',coalesce(said->'seen'->>'kind',old.kind),'title',coalesce(said->'seen'->>'title',old.title));
    other_care:=(told->>'kind',told->>'title') is distinct from (old.kind,old.title);
    if exists (select 1 from private.care_reviews r,
          jsonb_array_elements(r.plans||r.others||jsonb_build_array(r.accepted)) known(care)
        where r.event_id=old.id and known.care @> (told-array['kind','title']) and
          case when known.care ? 'kind' then (known.care->>'kind',known.care->>'title') is not distinct from (told->>'kind',told->>'title')
            else not other_care end) then
      -- Weighed before, also by a question since answered: a retry asks nothing.
      told:=null;
    elsif was is null and told=held then
      -- The same care under the same plan. Keep that it was seen, for the day the event is corrected.
      insert into private.care_reviews(id,farm_id,event_id,plans) values(gen_random_uuid(),old.farm_id,old.id,jsonb_build_array(told));
      told:=null;
    end if;
  else
    if not said ?& array['due','until'] then
      raise exception 'an answer holds both care dates' using errcode='23514';
    end if;
    if (said ? 'kind')<>(said ? 'title') then
      raise exception 'an answer names the care whole' using errcode='23514';
    end if;
    review:=(said->>'answer')::uuid;
    told:=jsonb_build_object('due',(said->>'due')::date,'until',(said->>'until')::date)
      ||case when said ? 'day' then jsonb_build_object('day',(said->>'day')::date) else '{}'::jsonb end
      ||case when said ? 'kind' then jsonb_build_object('kind',said->>'kind','title',said->>'title') else '{}'::jsonb end;
    shown:=told;
    select * into asked from private.care_reviews where id=review and event_id=old.id for update;
    if not found then
      raise exception 'no such question about these care dates' using errcode='23514';
    end if;
    if (was->>'id')::uuid=review then
      update private.care_reviews set accepted=told where id=review;
      new.plan_review:=null;
      new.next_due_on:=(told->>'due')::date;
      new.withdrawal_until:=(told->>'until')::date;
      new.recorded_on:=coalesce((told->>'day')::date,old.recorded_on);
      if told ? 'kind' then
        new.kind:=told->>'kind';
        new.title:=told->>'title';
      end if;
      return new;
    end if;
    other_day:=(told->>'day')::date is distinct from old.recorded_on and told ? 'day';
    other_care:=told ? 'kind' and (told->>'kind',told->>'title') is distinct from (old.kind,old.title);
    if asked.accepted @> told or asked.others @> jsonb_build_array(told) then
      -- The reply was lost, or someone else gave the very same answer.
      told:=null;
    else
      update private.care_reviews set others=others||jsonb_build_array(told) where id=review;
      chosen:=true;
      if not other_day and not other_care and ((was is null and held @> (told-array['day','kind','title'])) or exists (
          select 1 from private.care_reviews r, jsonb_array_elements(r.plans) beside(care)
          where r.id=(was->>'id')::uuid and beside.care @> (told-array['day','kind','title']) and
            (not beside.care ? 'kind' or (beside.care->>'kind',beside.care->>'title') is not distinct from (old.kind,old.title)))) then
        -- It says what stands, or what is already side by side: nothing to add.
        told:=null;
      end if;
    end if;
  end if;

  if told is not null then
    review:=gen_random_uuid();
    if was is null then
      insert into private.care_reviews(id,farm_id,event_id,plans) values(review,old.farm_id,old.id,jsonb_build_array(held,told));
      new.plan_review:=(case when chosen
          then jsonb_build_object('wasDue',held->'due','wasUntil',held->'until','nowDue',shown->'due','nowUntil',shown->'until','choices',true)
          else jsonb_build_object('wasDue',shown->'due','wasUntil',shown->'until','nowDue',held->'due','nowUntil',held->'until') end
        ||case when not other_care then '{}'::jsonb
          when chosen then jsonb_build_object('wasKind',old.kind,'wasTitle',old.title,'nowKind',told->'kind','nowTitle',told->'title')
          else jsonb_build_object('wasKind',told->'kind','wasTitle',told->'title','nowKind',old.kind,'nowTitle',old.title) end
        ||case when other_day then jsonb_build_object('wasDay',old.recorded_on,'nowDay',told->'day') else '{}'::jsonb end
        ||jsonb_build_object('id',review))::text;
    else
      insert into private.care_reviews(id,farm_id,event_id,plans) values(review,old.farm_id,old.id,
        coalesce((select r.plans from private.care_reviews r where r.id=(was->>'id')::uuid),'[]'::jsonb)||jsonb_build_array(told));
      new.plan_review:=(was||jsonb_build_object('id',review,'more',coalesce(was->'more','[]'::jsonb)||jsonb_build_array(
        jsonb_build_object('due',shown->'due','until',shown->'until')
        ||case when other_care then jsonb_build_object('kind',told->'kind','title',told->'title') else '{}'::jsonb end
        ||case when other_day then jsonb_build_object('day',told->'day') else '{}'::jsonb end)))::text;
    end if;
    new.next_due_on:=least(old.next_due_on,case when (told->>'due')::date>=old.recorded_on then (told->>'due')::date end);
    new.withdrawal_until:=greatest(old.withdrawal_until,case when (told->>'until')::date>=old.recorded_on then (told->>'until')::date end);
  end if;
  -- Nothing to write: leave the row, its moment and every reader alone.
  if new is not distinct from old then
    return null;
  end if;
  return new;
end $$;
revoke execute on function private.keep_review_dates() from public, anon, authenticated, service_role;

-- The checklist decision of 0016 with two changes. A report whose care is not
-- what the task says now is written and kept for a person to check, where it
-- was refused ("health plan changed") or, on an item completed first, dropped.
-- And the first completion leaves a trace of what it reported.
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
  told_kind text;
  told_title text;
  kept_kind text;
  kept_title text;
begin
  perform 1 from public.sheep where id=wanted.sheep_id and farm_id=wanted.farm_id for update;
  if not found then raise exception 'animal not available' using errcode='23503'; end if;
  select * into plan from public.farm_tasks where id=wanted.task_id and farm_id=wanted.farm_id and deleted_at is null for update;
  if not found then raise exception 'task not available' using errcode='23503'; end if;
  planned:=plan.health_kind is not null and plan.health_title is not null;
  if observed ? 'due' and observed ? 'until' then
    seen_due:=(observed->>'due')::date;
    seen_until:=(observed->>'until')::date;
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
      reported:=true;
    elsif planned then
      raise exception 'health event required' using errcode='23514';
    end if;
  elsif saved.done_at is not null and wanted.done_at is not null and wanted.health_record_id is not null and
        wanted.health_record_id is distinct from saved.health_record_id then
    if saved.health_record_id is null then
      -- Completed first by someone whose task had no care on it. What this
      -- person gave is the only care of the item: written as a first tick
      -- writes it, and tied to the item that stays completed as it was.
      reported:=true;
      late:=true;
    else
      -- Someone completed this item first, and theirs stays the only event.
      -- What this person gave, and the plan their phone showed, is still what
      -- they went by. The event weighs it once, however often it arrives.
      update public.sheep_health_records
        set plan_review=jsonb_build_object('seen',jsonb_build_object('due',seen_due,'until',seen_until,
          'kind',dose->>'kind','title',dose->>'title'))::text
        where id=saved.health_record_id and farm_id=saved.farm_id and sheep_id=saved.sheep_id and deleted_at is null;
    end if;
  end if;
  if reported then
    -- A report is never refused or dropped because the task has changed since
    -- the phone read it. The one event says what the task says now, when it
    -- still plans a care, and what was reported when it plans none. Whatever
    -- differs, also the product or the kind of care, is kept beside it for a
    -- person to check: never a second dose, never a lost one.
    told_kind:=dose->>'kind';
    told_title:=dose->>'title';
    kept_kind:=case when planned then plan.health_kind else told_kind end;
    kept_title:=case when planned then plan.health_title else told_title end;
    -- Compare the plan at the tick (including explicit nulls) to the
    -- locked plan. Older queues only retained effective dates. Do not
    -- compare updated_at: a different animal's tick also changes it.
    current_due:=case when planned and plan.health_next_due_on>=given_on then plan.health_next_due_on end;
    current_until:=case when planned and plan.health_withdrawal_until>=given_on then plan.health_withdrawal_until end;
    other_care:=(told_kind,told_title) is distinct from (kept_kind,kept_title) or not planned;
    if other_care or (due_day,until_day) is distinct from (current_due,current_until) or
        (observed ? 'due' and observed ? 'until' and
         (seen_due,seen_until) is distinct from (plan.health_next_due_on,plan.health_withdrawal_until)) then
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
        values(wanted.health_record_id,wanted.farm_id,wanted.sheep_id,kept_kind,kept_title,
          given_on,due_day,until_day,dose->>'notes',question::text);
    elsif question is not null then
      update public.sheep_health_records set next_due_on=due_day,withdrawal_until=until_day,plan_review=question::text where id=delivered.id;
    end if;
    if question is null then
      -- Nothing to check. Keep that this report was weighed, for the day the
      -- event is corrected and the same completion arrives from another phone.
      update public.sheep_health_records set plan_review=jsonb_build_object('seen',
          jsonb_build_object('due',due_day,'until',until_day,'kind',kept_kind,'title',kept_title))::text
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
  return to_jsonb(saved)||jsonb_build_object('health',to_jsonb(care),'retired',to_jsonb(retired));
end $$;
revoke execute on function public.apply_task_check(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.apply_task_check(jsonb) to authenticated;

commit;
