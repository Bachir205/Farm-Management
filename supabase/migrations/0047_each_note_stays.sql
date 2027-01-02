begin;

-- What two people wrote beside one cleaning.
--
-- Two people who plan the same cleaning for one day, each without knowing of the other, have one task (0044), with
-- the notes of both. Whether the second one had anything to add was told by looking for its words in the first one:
-- 'move the mats' is in 'do not move the mats', and was gone. Nobody heard that there were two instructions, and that
-- they say the opposite. And where both were kept, nobody could tell who had written which, nor where one ended.
--
-- From here on a planned task keeps its notes one by one beside the text that the apps of before read and write: each
-- whole, with whoever wrote it, and with the plans that it is of. Two are the same where they are the same text, and
-- never because one is a part of the other. By its plan a note that is sent again is known, also once somebody has
-- rewritten them: nothing comes back, and nothing is there twice. Nobody decides here which of the two is right: the
-- app shows both with their names, and whoever writes the notes anew has settled it.

alter table public.farm_tasks
  -- [{"plans": ["..."], "by": "...", "text": "..."}], in the order they came. The text of a task is that of its notes, one under
  -- the other. Of whoever cleared them the text is null.
  add column notes_by text,
  add constraint farm_tasks_notes_by_check check (notes_by is null or (planned_item_id is not null and length(notes_by) <= 20000));

-- The text of a list of notes.
create function private.notes_text(notes jsonb) returns text
language sql immutable set search_path = '' as $$
  select string_agg(n.note ->> 'text', E'\n' order by n.place) from jsonb_array_elements(notes) with ordinality n(note, place)
$$;

-- The notes of a task. Of one that has no list yet, its text is one note, of its own plan, and nobody knows whose.
create function private.notes_in(notes text, notes_by text, plan uuid) returns jsonb
language sql immutable set search_path = '' as $$
  select case when notes_by is not null then notes_by::jsonb when notes is null then '[]'
    else jsonb_build_array(jsonb_build_object('plans', jsonb_build_array(plan), 'by', null, 'text', notes)) end
$$;

-- Those that are there, and after them those that are not: of another plan, and in other words. The app has the same rule
-- (addNotes in src/lib/sync/planned.ts).
create function private.add_notes(there jsonb, more jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  one jsonb;
begin
  for one in select m.note from jsonb_array_elements(more) with ordinality m(note, place) order by m.place loop
    if one ->> 'text' is not null and not exists (
        select 1 from jsonb_array_elements(there) t(note)
        where t.note ->> 'text' = one ->> 'text' or t.note -> 'plans' ?| array(select jsonb_array_elements_text(one -> 'plans'))) then
      there := there || jsonb_build_array(one);
    end if;
  end loop;
  return there;
end $$;

-- Keeps the list beside the text, whatever an app says of either:
--   the task is new                  its text is one note, of whoever sends it
--   a phone adds the note of a plan  it goes after those that are there, signed by whoever sends it. What is there stays
--   the text is written anew         it is one note, of whoever wrote it, and stands for all that were there
create function private.sign_notes() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  there jsonb := private.notes_in(new.notes, null, new.plan_id);
begin
  -- Two that are of one day are put together by the farm itself (planned_once), signed already.
  if pg_catalog.pg_trigger_depth() > 1 then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    there := private.notes_in(old.notes, old.notes_by, old.plan_id);
    if new.notes_by is distinct from old.notes_by and new.notes is not distinct from private.notes_text(new.notes_by::jsonb) then
      there := private.add_notes(there, coalesce((
        select jsonb_agg(jsonb_build_object('by', me, 'text', n.note ->> 'text',
          'plans', array(select p.plan::uuid from jsonb_array_elements_text(n.note -> 'plans') p(plan))) order by n.place)
        from jsonb_array_elements(new.notes_by::jsonb) with ordinality n(note, place)), '[]'));
      new.notes := private.notes_text(there);
    elsif new.notes is distinct from old.notes then
      there := jsonb_build_array(jsonb_build_object('by', me, 'text', new.notes,
        'plans', array(select distinct p.plan from jsonb_array_elements(there) n(note), jsonb_array_elements_text(n.note -> 'plans') p(plan) order by 1)));
    end if;
  elsif there <> '[]' then
    there := jsonb_set(there, '{0,by}', coalesce(to_jsonb(me), 'null'));
  end if;
  new.notes_by := nullif(there, '[]')::text;
  return new;
end $$;

-- As in 0044, and the notes of the second one go beside those of the first, each whole.
create or replace function private.planned_once() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  same public.farm_tasks;
  there jsonb;
  notes_of_both jsonb;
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

  there := private.notes_in(same.notes, same.notes_by, same.plan_id);
  notes_of_both := private.add_notes(there, private.notes_in(new.notes, new.notes_by, new.plan_id));
  if (num_nonnulls(new.due_at, new.remind_before, new.repeat_days, new.assigned_to) > 0 or new.important)
      and (new.due_at, new.remind_before, new.repeat_days, new.assigned_to, new.important)
        is distinct from (same.due_at, same.remind_before, same.repeat_days, same.assigned_to, same.important)
      or (notes_of_both <> there and length(private.notes_text(notes_of_both)) > 1000) then
    raise exception 'the work is planned for that day' using errcode = '23514';
  end if;
  if notes_of_both <> there then
    update public.farm_tasks t set notes = private.notes_text(notes_of_both), notes_by = notes_of_both::text where t.id = same.id;
  end if;
  new.deleted_at := now();
  return new;
end $$;

revoke all on function private.notes_text(jsonb), private.notes_in(text, text, uuid), private.add_notes(jsonb, jsonb), private.sign_notes()
  from public, anon, authenticated, service_role;
-- Before "to_do_once", which puts them beside those of another one.
create trigger sign_notes before insert or update on public.farm_tasks
  for each row when (new.planned_item_id is not null) execute function private.sign_notes();

commit;
