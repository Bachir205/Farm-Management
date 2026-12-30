begin;

-- Nothing is noted of an animal that is not born yet.
--
-- The app never took a weight or a care from before a birth. But it let the birth date be
-- corrected to a day after them, and two people can do the two halves without knowing of each
-- other: one weighs an animal whose birth nobody knew, the other enters that birth.
--
-- From here on the farm holds one against the other, and refuses the one that comes second:
-- a person sees both, and puts right what is wrong. Nothing is removed or moved by itself.
-- Only what is new or changes is looked at. What a farm has already stays as it is, and an
-- app of before this is told in the same way, by its own word for a change that was refused.
--
-- What an animal cost, and what was spent for it, is not among it: whoever corrects a birth
-- need not be the owner, and would learn that there is such an entry.

-- What is noted --------------------------------------------------------------------------
-- The first argument names the column of the day, the others those of the animals. It is told
-- after the rules of the table have had their say: only a member of the farm hears of a birth.
create function private.check_noted_day() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  row_now constant jsonb := to_jsonb(new);
  row_before constant jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
  said constant text[] := tg_argv;
  noted date;
  born date;
  animal text;
begin
  if row_now ->> 'deleted_at' is not null or row_now ->> said[0] is null then
    return null;
  end if;
  if row_before ->> 'deleted_at' is null
      and (select bool_and(row_before -> c.name is not distinct from row_now -> c.name) from unnest(said) as c (name)) then
    return null;
  end if;
  -- A tick is a moment. With a day to spare it is before the birth wherever the person was.
  noted := case when said[0] = 'done_at' then ((row_now ->> 'done_at')::timestamptz at time zone 'UTC')::date + 1 else (row_now ->> said[0])::date end;
  foreach animal in array said[1:] loop
    -- Whoever corrects the birth at this moment waits for this, or this for them.
    select s.birth_date into born from public.sheep s where s.id = (row_now ->> animal)::uuid for share;
    if born > noted then
      raise exception 'the animal was not born yet' using errcode = '23514';
    end if;
  end loop;
  return null;
end $$;

create trigger born_first after insert or update of measured_on, sheep_id, deleted_at on public.sheep_weight_records
  for each row execute function private.check_noted_day('measured_on', 'sheep_id');
create trigger born_first after insert or update of recorded_on, sheep_id, deleted_at on public.sheep_health_records
  for each row execute function private.check_noted_day('recorded_on', 'sheep_id');
create trigger born_first after insert or update of mated_on, ewe_id, ram_id, deleted_at on public.sheep_matings
  for each row execute function private.check_noted_day('mated_on', 'ewe_id', 'ram_id');
create trigger born_first after insert or update of washed_on, sheep_id, deleted_at on public.sheep_washes
  for each row execute function private.check_noted_day('washed_on', 'sheep_id');
create trigger born_first after insert or update of done_at, sheep_id, deleted_at on public.farm_task_animals
  for each row execute function private.check_noted_day('done_at', 'sheep_id');

-- The birth ------------------------------------------------------------------------------
-- The sale and the death of an animal are held against its birth already (0012).
create function private.check_birth() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.birth_date is null or new.deleted_at is not null then
    return null;
  end if;
  if tg_op = 'INSERT' or (new.birth_date, new.sire_id, new.dam_id) is distinct from (old.birth_date, old.sire_id, old.dam_id) then
    -- Two people can each change one end of the same link: they take turns, as for the family tree (0012).
    insert into private.pedigree_revisions as r values (new.farm_id, 1)
      on conflict (farm_id) do update set revision = r.revision + 1;
    if exists (select 1 from public.sheep p where p.id in (new.sire_id, new.dam_id) and p.deleted_at is null and p.birth_date > new.birth_date) then
      raise exception 'an animal is not born before its parents' using errcode = '23514';
    end if;
  end if;
  if new.purchase_date < new.birth_date
      and (tg_op = 'INSERT' or (new.birth_date, new.purchase_date) is distinct from (old.birth_date, old.purchase_date)) then
    raise exception 'the animal has records from before its birth' using errcode = '23514';
  end if;
  -- Of an animal that is entered at this moment nothing is noted yet.
  if tg_op = 'UPDATE' and new.birth_date is distinct from old.birth_date and (
    exists (select 1 from public.sheep_weight_records w where w.sheep_id = new.id and w.deleted_at is null and w.measured_on < new.birth_date)
    or exists (select 1 from public.sheep_health_records h where h.sheep_id = new.id and h.deleted_at is null and h.recorded_on < new.birth_date)
    or exists (select 1 from public.sheep_washes w where w.sheep_id = new.id and w.deleted_at is null and w.washed_on < new.birth_date)
    or exists (
      select 1 from public.sheep_matings m
      where m.farm_id = new.farm_id and (m.ewe_id = new.id or m.ram_id = new.id) and m.deleted_at is null and m.mated_on < new.birth_date)
    or exists (select 1 from public.sheep c where (c.sire_id = new.id or c.dam_id = new.id) and c.deleted_at is null and c.birth_date < new.birth_date)
    or exists (
      select 1 from public.farm_task_animals a join public.farm_tasks t on t.id = a.task_id and t.deleted_at is null
      where a.farm_id = new.farm_id and a.sheep_id = new.id and a.deleted_at is null and (a.done_at at time zone 'UTC')::date + 1 < new.birth_date)
  ) then
    raise exception 'the animal has records from before its birth' using errcode = '23514';
  end if;
  return null;
end $$;
create trigger born_first after insert or update of birth_date, purchase_date, sire_id, dam_id, deleted_at on public.sheep
  for each row execute function private.check_birth();

revoke all on function private.check_noted_day(), private.check_birth() from public, anon, authenticated, service_role;

commit;
