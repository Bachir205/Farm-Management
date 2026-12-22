begin;

-- Two things a report of care still lost. The one event of a tick took the
-- product the task PLANNED when the task had changed, so a vaccine nobody
-- gave looked given and its reminder went. And a second report of the same
-- tick lost its day: whichever phone synced first decided when the care was
-- given. No table, column or row changes: three functions are replaced.
lock table public.sheep_health_records in share row exclusive mode;

-- A report now has a day, as an answer has: {"seen":{"due","until","kind",
-- "title","day"}}. The same care on another day is another report. It is kept
-- beside the event with both days, for a person to choose: the event keeps the
-- day it has meanwhile, and the item stays one item with one dose.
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
        'title',case when said ? 'wasTitle' then said->>'wasTitle' else new.title end,
        'day',new.recorded_on),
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
  held:=jsonb_build_object('due',old.next_due_on,'until',old.withdrawal_until,'kind',old.kind,'title',old.title,'day',old.recorded_on);
  new.plan_review:=old.plan_review;
  new.next_due_on:=old.next_due_on;
  new.withdrawal_until:=old.withdrawal_until;
  new.recorded_on:=old.recorded_on;
  new.kind:=old.kind;
  new.title:=old.title;
  if said ? 'seen' then
    shown:=jsonb_build_object('due',(said->'seen'->>'due')::date,'until',(said->'seen'->>'until')::date);
    told:=private.care_plan((shown->>'due')::date,(shown->>'until')::date,old.recorded_on)||jsonb_build_object(
      'kind',coalesce(said->'seen'->>'kind',old.kind),'title',coalesce(said->'seen'->>'title',old.title),
      'day',coalesce((said->'seen'->>'day')::date,old.recorded_on));
    other_care:=(told->>'kind',told->>'title') is distinct from (old.kind,old.title);
    other_day:=(told->>'day')::date is distinct from old.recorded_on;
    -- A side that names no care or no day (a plan of the task, an entry of an
    -- earlier version) stands for the event's own.
    if exists (select 1 from private.care_reviews r,
          jsonb_array_elements(r.plans||r.others||jsonb_build_array(r.accepted)) known(care)
        where r.event_id=old.id and known.care @> (told-array['kind','title','day']) and
          case when known.care ? 'kind' then (known.care->>'kind',known.care->>'title') is not distinct from (told->>'kind',told->>'title')
            else not other_care end and
          case when known.care ? 'day' then (known.care->>'day')::date=(told->>'day')::date else not other_day end) then
      -- Weighed before, also by a question since answered: a retry asks nothing.
      told:=null;
    elsif was is null and told=held then
      -- The same care on the same day under the same plan. Keep that it was seen, for the day the event is corrected.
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
        ||case when not other_day then '{}'::jsonb
          when chosen then jsonb_build_object('wasDay',old.recorded_on,'nowDay',told->'day')
          else jsonb_build_object('wasDay',told->'day','nowDay',old.recorded_on) end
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

-- The checklist decision of 0017 with two changes. The event of a first
-- completion says what was reported, never what the task plans instead. And
-- every report carries the day it was given.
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
      -- What this person gave, the day they gave it and the plan their phone
      -- showed is still their report. The event weighs it once, however often
      -- it arrives: a different product or a different day is never dropped.
      update public.sheep_health_records
        set plan_review=jsonb_build_object('seen',jsonb_build_object('due',seen_due,'until',seen_until,
          'kind',dose->>'kind','title',dose->>'title','day',given_on))::text
        where id=saved.health_record_id and farm_id=saved.farm_id and sheep_id=saved.sheep_id and deleted_at is null;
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
    current_due:=case when planned and plan.health_next_due_on>=given_on then plan.health_next_due_on end;
    current_until:=case when planned and plan.health_withdrawal_until>=given_on then plan.health_withdrawal_until end;
    other_care:=(told_kind,told_title) is distinct from (plan.health_kind,plan.health_title) or not planned;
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
  return to_jsonb(saved)||jsonb_build_object('health',to_jsonb(care),'retired',to_jsonb(retired));
end $$;
revoke execute on function public.apply_task_check(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.apply_task_check(jsonb) to authenticated;

-- What is due, as the phone counts it. An event whose care a person still has
-- to check (the task planned something else, or someone reported another
-- product) settles nothing: what was due before it stays due until someone
-- decides, and a line of care with several such events still counts once.
create or replace function public.daily_reminders()
returns table (registration uuid, token text, language text, farm_name text, care bigint, births bigint, feed bigint)
language sql stable security definer set search_path = '' as $$
  with recipients as (
    select p.*, f.name from public.push_tokens p
    join public.farms f on f.id = p.farm_id and f.deleted_at is null
    join public.farm_members m on m.farm_id = p.farm_id and m.user_id = p.user_id and m.deleted_at is null
  ), given as (
    select h.farm_id, h.sheep_id, h.kind, h.next_due_on,
      lower(btrim(h.title,U&'\0009\000a\000b\000c\000d\0020\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff') collate pg_catalog.pg_c_utf8) as product,
      coalesce(h.plan_review::jsonb ? 'wasKind', false) as to_check,
      h.recorded_on, h.created_at, h.id
    from public.sheep_health_records h join public.sheep s on s.id = h.sheep_id
    where h.deleted_at is null and s.deleted_at is null and s.status = 'alive'
      and h.kind in ('vaccination','deworming')
  ), latest as (
    select farm_id, sheep_id, kind, product, next_due_on from (
      select g.*, count(*) filter (where not g.to_check) over (
        partition by g.sheep_id, g.kind, g.product order by g.recorded_on desc, g.created_at desc, g.id desc) as settled
      from given g) ordered
    where settled = 0 or (settled = 1 and not to_check)
  ), stocks as (
    select i.farm_id, i.low_stock_days,
      coalesce(sum(case when m.kind = 'purchase' then m.quantity else -m.quantity end), 0) as stock,
      round(sum(m.quantity) filter (where m.kind = 'usage' and m.recorded_on >= current_date - 29)
        / least(30, current_date - min(m.recorded_on) filter (where m.kind = 'usage') + 1), 2) as daily
    from public.feed_items i left join public.feed_movements m
      on i.id = m.feed_item_id and m.deleted_at is null and m.recorded_on <= current_date
    where i.deleted_at is null group by i.id
  ), totals as (
    select r.farm_id,
      (select count(*) from (select distinct h.sheep_id, h.kind, h.product from latest h
        where h.farm_id = r.farm_id and h.next_due_on <= current_date + 3) due) as care,
      (select count(*) from public.sheep_matings b join public.sheep s on s.id = b.ewe_id
       where b.farm_id = r.farm_id and b.deleted_at is null and s.deleted_at is null and s.status = 'alive'
         and b.status in ('mated','pregnant') and b.expected_lambing_on <= current_date + 7) as births,
      (select count(*) from stocks i where i.farm_id = r.farm_id and
        (stock <= 0 or floor(stock / nullif(daily, 0)) <= low_stock_days)) as feed
    from (select distinct farm_id from recipients) r
  )
  select p.id, p.token, p.language, p.name, t.care, t.births, t.feed
  from recipients p join totals t using (farm_id)
  where t.care + t.births + t.feed > 0 order by p.id
$$;
revoke all on function public.daily_reminders() from public, anon, authenticated, service_role;
grant execute on function public.daily_reminders() to service_role;

commit;
