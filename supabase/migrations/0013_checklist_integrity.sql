begin;

-- Reject inconsistent historical links. Never match a product by name and
-- assume that an independent vaccination belonged to a task.
alter table public.sheep_health_records add constraint health_identity unique (id,sheep_id,farm_id);
alter table public.farm_task_animals add constraint farm_task_animals_health_fkey
  foreign key (health_record_id,sheep_id,farm_id) references public.sheep_health_records(id,sheep_id,farm_id)
  deferrable initially immediate;
create unique index one_check_per_event on public.farm_task_animals(health_record_id) where health_record_id is not null;

-- Serialize checks of one task. The parent is a derived summary for group
-- tasks only. An empty eligible set has no remaining work. Preserve single tasks.
create function private.reconcile_checklist() returns trigger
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
revoke execute on function private.reconcile_checklist() from public, anon, authenticated, service_role;
create trigger derive_completion before update of completed_at on public.farm_tasks
  for each row execute function private.reconcile_checklist();
create trigger reconcile_items after insert or update on public.farm_task_animals
  for each row execute function private.reconcile_checklist();
create trigger reconcile_eligibility after update of status,deleted_at on public.sheep
  for each row when (old.status is distinct from new.status or old.deleted_at is distinct from new.deleted_at)
  execute function private.reconcile_checklist();

-- Re-evaluate populated checklists once. No deletion of completed rows.
update public.farm_tasks t set completed_at=t.completed_at where t.deleted_at is null and exists
  (select 1 from public.farm_task_animals a where a.task_id=t.id and a.deleted_at is null);

-- One authenticated, RLS-bound transaction for a checklist decision. The
-- caller supplies the offline ids and local calendar date. Never replace a
-- different completed tick or delete an event merely because its title fits.
create function public.apply_task_check(p_check jsonb) returns jsonb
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
  if saved.done_at is null and wanted.done_at is not null then
    -- Do not resurrect a tick already accepted and subsequently undone.
    if existing and saved.updated_at is distinct from wanted.updated_at and retired.id is null then
      raise exception 'checklist changed since last reading' using errcode='23514';
    end if;
    if wanted.health_record_id is not null then
      if dose->>'title' is distinct from plan.health_title or dose->>'kind' is distinct from plan.health_kind then
        raise exception 'health plan changed' using errcode='23514';
      end if;
      insert into public.sheep_health_records(id,farm_id,sheep_id,kind,title,recorded_on,next_due_on,withdrawal_until,notes)
        values(wanted.health_record_id,wanted.farm_id,wanted.sheep_id,plan.health_kind,plan.health_title,
          (dose->>'recorded_on')::date,(dose->>'next_due_on')::date,(dose->>'withdrawal_until')::date,dose->>'notes')
        on conflict (id) do nothing;
      -- An upgraded phone may have already delivered the event before the
      -- check. Reuse only that exact, still-active dose. Never infer identity
      -- from an animal, product or day alone.
      if not found and not exists (
        select 1 from public.sheep_health_records h
          where h.id=wanted.health_record_id and h.id=(dose->>'id')::uuid
          and h.sheep_id=wanted.sheep_id and h.farm_id=wanted.farm_id and h.deleted_at is null
          and h.kind=plan.health_kind and h.title=plan.health_title and h.recorded_on=(dose->>'recorded_on')::date
          and h.next_due_on is not distinct from (dose->>'next_due_on')::date
          and h.withdrawal_until is not distinct from (dose->>'withdrawal_until')::date
          and h.notes is not distinct from (dose->>'notes')
      ) then raise exception 'dose needs review' using errcode='23514'; end if;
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

-- Match the phone's trim and Unicode lowercase rules without changing windows or permissions.
create or replace function public.daily_reminders()
returns table (registration uuid, token text, language text, farm_name text, care bigint, births bigint, feed bigint)
language sql stable security definer set search_path = '' as $$
  with recipients as (
    select p.*, f.name from public.push_tokens p
    join public.farms f on f.id = p.farm_id and f.deleted_at is null
    join public.farm_members m on m.farm_id = p.farm_id and m.user_id = p.user_id and m.deleted_at is null
  ), latest as (
    select distinct on (h.sheep_id, h.kind, lower(btrim(h.title,U&'\0009\000a\000b\000c\000d\0020\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff') collate pg_catalog.pg_c_utf8)) h.farm_id, h.next_due_on
    from public.sheep_health_records h join public.sheep s on s.id = h.sheep_id
    where h.deleted_at is null and s.deleted_at is null and s.status = 'alive'
      and h.kind in ('vaccination','deworming')
    order by h.sheep_id, h.kind, lower(btrim(h.title,U&'\0009\000a\000b\000c\000d\0020\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff') collate pg_catalog.pg_c_utf8), h.recorded_on desc, h.created_at desc, h.id desc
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
      (select count(*) from latest h where h.farm_id = r.farm_id and h.next_due_on <= current_date + 3) as care,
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

commit;
