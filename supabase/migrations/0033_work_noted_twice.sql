begin;

-- What several people noted of one thing, each without knowing of the others.
--
-- Two people who give one round without a connection have given it once: both phones work out
-- the same id for each feeding (0031). Two who finish one task have finished it once. The
-- farm keeps one row, credited to whoever was first. When the other one then pressed Undo,
-- it took away the word of the first: the hay was in the store again, and the task was to do
-- again, without the one that comes after it.
--
-- From here on each press that notes such a thing is a note of its own, with an id that the
-- phone draws. The row is credited to one note and remembers the others. Whoever takes
-- theirs back takes back that note, whatever became of the row since: the feeding, or the
-- end of the task, goes with the last one.
--
-- An app of before this says nothing of it, and its rows are as valid as they were. When it
-- takes something back, that is first what its own person noted.

alter table public.feed_movements
  -- The note it is credited to, beside done_by.
  add column note_id uuid,
  -- The others that say the same: "account/note", one after the other.
  add column also_noted text,
  -- The ids of the feedings that were noted in one press, this one among them. The others can
  -- still be on their way: until they are there, the round was not given whole.
  add column noted_with text constraint feed_movements_noted_with_check
    check (length(noted_with) <= 8000 and noted_with ~ '^[0-9a-f-]{36}( [0-9a-f-]{36})*$'),
  -- What a phone asks beside the values of the columns. It is heard and never kept:
  --   also <note>  this person noted the same, under that id
  --   back <note>  they take back that note of theirs, and nothing else
  --   all          they saw who noted it, and end it all the same
  add column my_word text constraint feed_movements_my_word_check check (my_word is null);
alter table public.farm_tasks
  add column note_id uuid,
  add column also_noted text,
  --   unbegun      the task is removed as a thing that nobody has begun
  add column my_word text constraint farm_tasks_my_word_check check (my_word is null);

-- The notes of a row in the order they came, the one it is credited to first. One that an app
-- of before made has no id: "account/-".
create function private.notes_of(person uuid, note uuid, others text) returns text[]
language sql immutable set search_path = '' as $$
  select array_prepend(coalesce(person::text, '') || '/' || coalesce(note::text, '-'), string_to_array(others, ' '))
$$;

-- The others, with one more. Said twice, it is there once.
create function private.with_note(person uuid, note uuid, others text, me uuid, said text) returns text
language sql immutable set search_path = '' as $$
  select case when me is null or me::text || '/' || said = any (n.every) or cardinality(n.every) >= 50 then others
    else concat_ws(' ', others, me::text || '/' || said) end
  from (select private.notes_of(person, note, others) as every) n
$$;

-- What is left once somebody has taken back a note of theirs, or all of theirs when none is
-- named: whom the row is credited to then, and the others. "mine" says whether there was any.
create function private.without_note(
  person uuid, note uuid, others text, me uuid, said text,
  out mine boolean, out stays boolean, out left_person uuid, out left_note uuid, out left_others text)
language plpgsql immutable set search_path = '' as $$
declare
  every text[] := private.notes_of(person, note, others);
  kept text[];
begin
  select coalesce(array_agg(n.one order by n.place), '{}') into kept from unnest(every) with ordinality as n (one, place)
  where me is null or split_part(n.one, '/', 1) <> me::text or (said is not null and split_part(n.one, '/', 2) <> said);
  mine := cardinality(kept) < cardinality(every);
  stays := cardinality(kept) > 0;
  left_person := nullif(split_part(kept[1], '/', 1), '')::uuid;
  left_note := nullif(nullif(split_part(kept[1], '/', 2), '-'), '')::uuid;
  left_others := nullif(array_to_string(kept[2:], ' '), '');
end $$;

-- The feedings that two presses noted together, once the farm keeps one row for both of them:
-- the rest of either can still be on its way.
create function private.with_ids(there text, more text) returns text
language sql immutable set search_path = '' as $$
  select case when there is null or more is null then coalesce(there, more) else (
    select case when length(n.ids) <= 8000 then n.ids else there end
    from (select string_agg(i.id, ' ' order by i.place) as ids from (
      select u.id, min(u.place) as place from unnest(string_to_array(there || ' ' || more, ' ')) with ordinality as u (id, place) group by u.id) i) n) end
$$;

-- The two parts of what a phone asks: "back 1f0e...". A note that is not one is no id.
create function private.word_in(asked text, out word text, out said text)
language sql immutable set search_path = '' as $$
  select nullif(split_part(asked, ' ', 1), ''),
    case when split_part(asked, ' ', 2) ~ '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$' then split_part(asked, ' ', 2) else '-' end
$$;
revoke all on function private.notes_of(uuid, uuid, text), private.with_note(uuid, uuid, text, uuid, text),
  private.without_note(uuid, uuid, text, uuid, text), private.with_ids(text, text), private.word_in(text) from public, anon, authenticated, service_role;

-- The feedings ------------------------------------------------------------------------
-- As in 0031, with the notes. The last four digits of an id that was worked out say which
-- feeding of its line it is that day: the last two of them the first, the second and so on,
-- and the two before how often it was taken back and noted anew. Two people of whom one did
-- that have two rows of one feeding: the second is put away, and its note goes to the first.
create or replace function private.sign_feeding() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  me constant uuid := auth.uid();
  asked record;
  rest record;
  same record;
  line constant text := left(new.id::text, 32);
  turn constant text := right(new.id::text, 2);
begin
  select * into asked from private.word_in(new.my_word);
  new.my_word := null;

  if tg_op = 'INSERT' or (old.deleted_at is not null and new.deleted_at is null) then
    -- Noted, or there again as the other's when the first of two has taken theirs back.
    new.done_by := me;
    new.also_noted := null;
    if tg_op = 'UPDATE' and new.note_id is not distinct from old.note_id then
      new.note_id := null;
    end if;
    -- Anybody who is not of the farm is refused by the rules of the table, with all that this did.
    if new.deleted_at is null and new.kind = 'usage' and substr(new.id::text, 15, 1) = '8' and (me is null or private.is_farm_member(new.farm_id)) then
      -- Whoever comes second waits here for the first one.
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(line || turn, 0));
      select m.id, m.quantity into same from public.feed_movements m
      where m.id between (line || '0000')::uuid and (line || 'ffff')::uuid and right(m.id::text, 2) = turn
        and m.farm_id = new.farm_id and m.kind = 'usage' and m.deleted_at is null and (tg_op = 'INSERT' or m.id <> new.id)
      order by m.id limit 1;
      if found and same.quantity = new.quantity then
        -- Not when it is that very note: a request whose answer was lost is sent again.
        update public.feed_movements m set my_word = 'also ' || coalesce(new.note_id::text, '-'), noted_with = new.noted_with where m.id = same.id
          and coalesce(me::text, '') || '/' || coalesce(new.note_id::text, '-') <> all (private.notes_of(m.done_by, m.note_id, m.also_noted));
        -- Under the same id nothing is written after this: the row is there.
        new.deleted_at := now();
      elsif found and same.id <> new.id then
        raise exception 'the feeding was noted otherwise' using errcode = '23514';
      end if;
    end if;
    return new;
  end if;

  new.done_by := old.done_by;
  new.note_id := old.note_id;
  new.also_noted := old.also_noted;
  if old.deleted_at is not null then
    -- It was put away for another one of the same turn, and the note went there. Whoever takes
    -- it back need not have heard of that one: their word is passed on. When it is the last
    -- note there, the feeding goes with it, unless somebody has corrected it since.
    if asked.word = 'back' and substr(new.id::text, 15, 1) = '8' then
      update public.feed_movements m set my_word = 'back ' || asked.said
      where m.id between (line || '0000')::uuid and (line || 'ffff')::uuid and right(m.id::text, 2) = turn and m.id <> new.id
        and m.farm_id = new.farm_id and m.kind = 'usage' and m.deleted_at is null
        and coalesce(me::text, '') || '/' || asked.said = any (private.notes_of(m.done_by, m.note_id, m.also_noted))
        and (m.also_noted is not null or (m.quantity, m.recorded_on, m.notes) is not distinct from (old.quantity, old.recorded_on, old.notes));
    end if;
    return new;
  end if;
  if asked.word = 'also' then
    new.also_noted := private.with_note(old.done_by, old.note_id, old.also_noted, me, asked.said);
    new.noted_with := private.with_ids(old.noted_with, new.noted_with);
  elsif asked.word = 'back' or (new.deleted_at is not null and asked.word is distinct from 'all') then
    new.noted_with := old.noted_with;
    select * into rest from private.without_note(old.done_by, old.note_id, old.also_noted, me, case when asked.word = 'back' then asked.said end);
    -- Somebody who noted none of it and asks for no note removes it: they saw it and it was wrong.
    if rest.stays and (rest.mine or asked.word = 'back') then
      new.deleted_at := null;
      new.done_by := rest.left_person;
      new.note_id := rest.left_note;
      new.also_noted := rest.left_others;
    else
      new.deleted_at := coalesce(new.deleted_at, now());
    end if;
  end if;
  return new;
end $$;

-- The tasks -----------------------------------------------------------------------------
-- As in 0027, with the notes of who says that a task is done. A task for several animals is
-- done with the last of them (0013): nobody's word makes or ends that.
create or replace function private.sign_work() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  asked record;
  rest record;
begin
  if tg_table_name = 'farm_tasks' then
    select * into asked from private.word_in(new.my_word);
    new.my_word := null;
    if tg_op = 'UPDATE' and asked.word = 'unbegun' and old.deleted_at is null and new.deleted_at is not null then
      -- It becomes a washing that comes back, which begins with nobody washed. Whoever ticks an animal waits here, or this does.
      perform 1 from public.farm_task_animals a where a.task_id = new.id for share;
      if new.completed_at is not null
          or exists (select 1 from public.farm_task_animals a where a.task_id = new.id and a.deleted_at is null and a.done_at is not null) then
        raise exception 'the task was begun' using errcode = '23514';
      end if;
    end if;

    if tg_op = 'UPDATE' and old.completed_at is not null and old.deleted_at is null and new.deleted_at is null
        and (asked.word in ('also', 'back') or (new.completed_at is null and asked.word is distinct from 'all'))
        and not exists (select 1 from public.farm_task_animals a where a.task_id = new.id and a.deleted_at is null) then
      if asked.word = 'also' then
        new.completed_at := old.completed_at;
        old.also_noted := private.with_note(old.completed_by, old.note_id, old.also_noted, auth.uid(), asked.said);
      else
        select * into rest
        from private.without_note(old.completed_by, old.note_id, old.also_noted, auth.uid(), case when asked.word = 'back' then asked.said end);
        if rest.stays and (rest.mine or asked.word = 'back') then
          new.completed_at := old.completed_at;
          old.completed_by := rest.left_person;
          old.note_id := rest.left_note;
          old.also_noted := rest.left_others;
        else
          new.completed_at := null;
        end if;
      end if;
    end if;
    if new.completed_at is null then
      new.completed_by := null;
      new.note_id := null;
      new.also_noted := null;
    elsif tg_op = 'INSERT' or new.completed_at is distinct from old.completed_at then
      new.completed_by := auth.uid();
      new.also_noted := null;
      if tg_op = 'UPDATE' and new.note_id is not distinct from old.note_id then
        new.note_id := null;
      end if;
    else
      new.completed_by := old.completed_by;
      new.note_id := old.note_id;
      new.also_noted := old.also_noted;
    end if;

    if new.assigned_to is null then
      new.assigned_by := null;
    elsif tg_op = 'UPDATE' and new.assigned_to is not distinct from old.assigned_to then
      new.assigned_by := old.assigned_by;
    elsif tg_op = 'UPDATE' or pg_trigger_depth() = 1 then
      new.assigned_by := auth.uid();
    end if;
  elsif tg_table_name = 'farm_task_animals' then
    if new.done_at is null then
      new.done_by := null;
    elsif tg_op = 'INSERT' or new.done_at is distinct from old.done_at then
      new.done_by := auth.uid();
    else
      new.done_by := old.done_by;
    end if;
  elsif pg_trigger_depth() = 1 or new.done_by is null then
    -- What the server writes down by itself says who it was (see below). Nobody else signs for another person.
    new.done_by := case when tg_op = 'INSERT' then auth.uid() else old.done_by end;
  end if;
  return new;
end $$;

-- A list that becomes a washing ------------------------------------------------------------
-- A cleaning of some sheep that was to do once can be made a washing that comes back (0024).
-- The phone enters the washing, and removes the list as one that nobody has begun: when
-- somebody has ticked a sheep in the meantime, the list stays (see above). A tick can also
-- arrive after that, from a phone that had no connection. The list is gone then, and the
-- sheep was washed all the same: it counts for the washing that the list has become, until
-- whoever ticked it takes that back. Two people can have made one list regular, neither
-- knowing of the other: it counts once, for the washing that came first.
alter table public.upkeep_items add column from_task_id uuid;
create index upkeep_items_from_task_idx on public.upkeep_items (from_task_id) where from_task_id is not null;

create function private.carry_washes() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  row_now constant jsonb := to_jsonb(new);
  list constant uuid := (row_now ->> case when tg_table_name = 'upkeep_items' then 'from_task_id' else 'task_id' end)::uuid;
begin
  -- Whoever ticks a sheep of a list that is gone and whoever enters the washing it became take
  -- turns: the one who comes second sees what the first one wrote.
  perform 1 from public.farm_tasks t where t.id = list and t.farm_id = new.farm_id and t.deleted_at is not null for update;
  if not found then
    return null;
  end if;
  if tg_table_name = 'farm_task_animals' and row_now ->> 'done_at' is null then
    update public.sheep_washes w set deleted_at = now() where w.id = private.following_id(new.id) and w.deleted_at is null;
    return null;
  end if;
  insert into public.sheep_washes (id, farm_id, sheep_id, item_id, washed_on, done_by)
  select private.following_id(a.id), a.farm_id, a.sheep_id, i.id,
    -- The day it was washed, where the person who did it is.
    (a.done_at at time zone coalesce((select w.zone from private.people_to_tell(a.farm_id, a.done_by) w where w.user_id = a.done_by), 'UTC'))::date, a.done_by
  from public.farm_tasks t
    join public.farm_task_animals a on a.task_id = t.id and a.farm_id = t.farm_id and a.deleted_at is null and a.done_at is not null
    cross join lateral (
      select w.id from public.upkeep_items w where w.from_task_id = t.id and w.farm_id = t.farm_id and w.deleted_at is null and w.kind = 'washing'
      order by w.created_at, w.id limit 1) i
  -- A washing comes with all that was ticked before it, a tick with itself alone: a wash that somebody has removed stays away.
  where t.id = list and t.farm_id = new.farm_id and (tg_table_name = 'upkeep_items' or a.id = new.id)
  on conflict (id) do update set deleted_at = null, washed_on = excluded.washed_on, done_by = excluded.done_by
    where sheep_washes.deleted_at is not null and tg_table_name = 'farm_task_animals';
  return null;
end $$;
revoke all on function private.carry_washes() from public, anon, authenticated, service_role;
create trigger carry_washes after insert or update of done_at on public.farm_task_animals
  for each row execute function private.carry_washes();
create trigger carry_washes after insert on public.upkeep_items
  for each row when (new.from_task_id is not null) execute function private.carry_washes();

commit;
