begin;

-- Two people can complete one checklist item under different instructions, and
-- two people can answer one question about its dates. Remember every pair of
-- days put side by side for an event and every answer a question received.
-- Reached only by the trigger below: no API role has the schema or the table.
lock table public.sheep_health_records in share row exclusive mode;

create table private.care_reviews (
  id uuid primary key,
  farm_id uuid not null references public.farms(id) on delete cascade,
  event_id uuid not null,
  plans jsonb not null,
  accepted jsonb,
  others jsonb not null default '[]'::jsonb
);
create index care_reviews_event on private.care_reviews(event_id);
alter table private.care_reviews enable row level security;
revoke all on private.care_reviews from public, anon, authenticated, service_role;

-- A plan as it applies to an event of that day. A day already past when the
-- care was given was never a restriction on it.
create function private.care_plan(p_due date, p_until date, p_day date) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('due', case when p_due >= p_day then p_due end, 'until', case when p_until >= p_day then p_until end)
$$;
revoke execute on function private.care_plan(date, date, date) from public, anon, authenticated, service_role;

-- A question is identified, so an answer says which one it answers. Further
-- pairs go in "more"; "choices" says both sides were confirmed by a person.
alter table public.sheep_health_records drop constraint care_review_dates;
update public.sheep_health_records set plan_review=(plan_review::jsonb||jsonb_build_object('id',gen_random_uuid()))::text
  where plan_review is not null;
insert into private.care_reviews(id,farm_id,event_id,plans)
  select (h.plan_review::jsonb->>'id')::uuid,h.farm_id,h.id,jsonb_build_array(
      private.care_plan((h.plan_review::jsonb->>'wasDue')::date,(h.plan_review::jsonb->>'wasUntil')::date,h.recorded_on),
      private.care_plan((h.plan_review::jsonb->>'nowDue')::date,(h.plan_review::jsonb->>'nowUntil')::date,h.recorded_on))
    from public.sheep_health_records h where h.plan_review is not null;
alter table public.sheep_health_records add constraint care_review_dates check (plan_review is null or (
    jsonb_typeof(plan_review::jsonb)='object' and
    plan_review::jsonb->>'id' is not null and
    jsonb_typeof(coalesce(plan_review::jsonb->'more','[]'::jsonb))='array' and
    coalesce(plan_review::jsonb->'choices','true'::jsonb)='true'::jsonb and
    plan_review::jsonb-'more'-'choices'=jsonb_build_object('id',(plan_review::jsonb->>'id')::uuid,
      'wasDue',(plan_review::jsonb->>'wasDue')::date,'nowDue',(plan_review::jsonb->>'nowDue')::date,
      'wasUntil',(plan_review::jsonb->>'wasUntil')::date,'nowUntil',(plan_review::jsonb->>'nowUntil')::date)
  ));

-- The only way dates under a question change. A writer does not set the
-- stored value. It says one of three things in plan_review, in ONE update:
--   {"wasDue",..}            a first question about an event that has none
--   {"seen":{"due","until"}} the plan another person had when completing the
--                            same checklist item
--   {"answer":id,"due","until"}  the whole answer to the question with that id
-- An answer to the open question is taken whole. The same answer again changes
-- nothing. A different answer to a question already answered, or replaced, is
-- kept beside the dates in force for a person to decide: the later withdrawal
-- and the earlier next care apply meanwhile. Nothing here trusts a clock.
create or replace function private.keep_review_dates() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  was jsonb := case when tg_op='UPDATE' then old.plan_review::jsonb end;
  said jsonb := new.plan_review::jsonb;
  held jsonb;
  pair jsonb;
  shown jsonb;
  asked private.care_reviews;
  review uuid;
  chosen boolean := false;
begin
  if tg_op='UPDATE' and said is not distinct from was then
    if was is not null and (new.withdrawal_until,new.next_due_on) is distinct from (old.withdrawal_until,old.next_due_on) then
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
      private.care_plan((said->>'wasDue')::date,(said->>'wasUntil')::date,new.recorded_on),
      private.care_plan((said->>'nowDue')::date,(said->>'nowUntil')::date,new.recorded_on)));
    new.plan_review:=((said-'more'-'choices')||jsonb_build_object('id',review))::text;
    return new;
  end if;
  if tg_op='INSERT' then
    raise exception 'a new event has no care dates to answer' using errcode='23514';
  end if;

  -- From here the three columns are the server's. Start from what it holds.
  held:=jsonb_build_object('due',old.next_due_on,'until',old.withdrawal_until);
  new.plan_review:=old.plan_review;
  new.next_due_on:=old.next_due_on;
  new.withdrawal_until:=old.withdrawal_until;
  if said ? 'seen' then
    shown:=jsonb_build_object('due',(said->'seen'->>'due')::date,'until',(said->'seen'->>'until')::date);
    pair:=private.care_plan((shown->>'due')::date,(shown->>'until')::date,old.recorded_on);
    if exists (select 1 from private.care_reviews r where r.event_id=old.id and
        (r.plans @> jsonb_build_array(pair) or r.accepted=pair or r.others @> jsonb_build_array(pair))) then
      -- Weighed before, also by a question since answered: a retry asks nothing.
      pair:=null;
    elsif was is null and pair=held then
      -- The same instructions. Keep that it was seen, for the day the event is corrected.
      insert into private.care_reviews(id,farm_id,event_id,plans) values(gen_random_uuid(),old.farm_id,old.id,jsonb_build_array(pair));
      pair:=null;
    end if;
  else
    if not said ?& array['due','until'] then
      raise exception 'an answer holds both care dates' using errcode='23514';
    end if;
    review:=(said->>'answer')::uuid;
    pair:=jsonb_build_object('due',(said->>'due')::date,'until',(said->>'until')::date);
    shown:=pair;
    select * into asked from private.care_reviews where id=review and event_id=old.id for update;
    if not found then
      raise exception 'no such question about these care dates' using errcode='23514';
    end if;
    if (was->>'id')::uuid=review then
      update private.care_reviews set accepted=pair where id=review;
      new.plan_review:=null;
      new.next_due_on:=(pair->>'due')::date;
      new.withdrawal_until:=(pair->>'until')::date;
      return new;
    end if;
    if asked.accepted=pair or asked.others @> jsonb_build_array(pair) then
      -- The reply was lost, or someone else chose the very same dates.
      pair:=null;
    else
      update private.care_reviews set others=others||jsonb_build_array(pair) where id=review;
      chosen:=true;
      if (was is null and pair=held) or exists (select 1 from private.care_reviews r
          where r.id=(was->>'id')::uuid and r.plans @> jsonb_build_array(pair)) then
        pair:=null;
      end if;
    end if;
  end if;

  if pair is not null then
    review:=gen_random_uuid();
    if was is null then
      insert into private.care_reviews(id,farm_id,event_id,plans) values(review,old.farm_id,old.id,jsonb_build_array(held,pair));
      new.plan_review:=(case when chosen
        then jsonb_build_object('wasDue',held->'due','wasUntil',held->'until','nowDue',shown->'due','nowUntil',shown->'until','choices',true)
        else jsonb_build_object('wasDue',shown->'due','wasUntil',shown->'until','nowDue',held->'due','nowUntil',held->'until')
        end||jsonb_build_object('id',review))::text;
    else
      insert into private.care_reviews(id,farm_id,event_id,plans) values(review,old.farm_id,old.id,
        coalesce((select r.plans from private.care_reviews r where r.id=(was->>'id')::uuid),'[]'::jsonb)||jsonb_build_array(pair));
      new.plan_review:=(was||jsonb_build_object('id',review,'more',coalesce(was->'more','[]'::jsonb)||jsonb_build_array(shown)))::text;
    end if;
    new.next_due_on:=least(old.next_due_on,(pair->>'due')::date);
    new.withdrawal_until:=greatest(old.withdrawal_until,(pair->>'until')::date);
  end if;
  -- Nothing to write: leave the row, its moment and every reader alone.
  if new is not distinct from old then
    return null;
  end if;
  return new;
end $$;
revoke execute on function private.keep_review_dates() from public, anon, authenticated, service_role;
drop trigger keep_review_dates on public.sheep_health_records;
create trigger keep_review_dates before insert or update on public.sheep_health_records
  for each row execute function private.keep_review_dates();

-- The checklist decision of 0014, unchanged but for its last branch: a second
-- completion of an item no longer drops the instructions its phone had. The
-- first completion still writes the only event.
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
  elsif saved.done_at is not null and wanted.done_at is not null and wanted.health_record_id is not null and
        saved.health_record_id is not null and wanted.health_record_id is distinct from saved.health_record_id then
    -- Someone completed this item first, and theirs stays the only event.
    -- The plan this person's phone showed is still what they went by. The
    -- event weighs it once, however often and in whatever order it arrives.
    if observed ? 'due' and observed ? 'until' then
      seen_due:=(observed->>'due')::date;
      seen_until:=(observed->>'until')::date;
    else
      seen_due:=due_day;
      seen_until:=until_day;
    end if;
    update public.sheep_health_records
      set plan_review=jsonb_build_object('seen',jsonb_build_object('due',seen_due,'until',seen_until))::text
      where id=saved.health_record_id and farm_id=saved.farm_id and sheep_id=saved.sheep_id and deleted_at is null;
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
