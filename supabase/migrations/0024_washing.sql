begin;

-- The washing of the sheep, and who did what.
--
-- A washing is one more kind of upkeep (0023), beside the cleaning of a place:
-- some of the sheep, once, or again after so many days. Each sheep that was washed
-- is a row of its own, with the day. When all of them are washed, or the farm says
-- that it is over for this time, a record `done` of that day says so, as for a
-- place: the next washing is counted from there.
--
-- A sheep is also washed by itself, between two washings of the group. That wash
-- belongs to no washing, and moves none of their days.
--
-- A bath with a product against parasites is a care, with days of its own: it
-- stays among the health events (0007).
--
-- No row changes. What the app of before this wrote is as valid as it was.

-- Which sheep a washing is for ------------------------------------------------------
-- A group of the flock as it is that day (a lamb is an animal born less than a year
-- ago, one of an unknown age is grown), or the sheep that were picked one by one.
-- A washing without `every_days` is to do once.

alter table public.upkeep_items
  add column flock_group text,
  drop constraint upkeep_items_kind_check,
  add constraint upkeep_items_kind_check check (kind in ('equipment', 'cleaning', 'supply', 'washing')),
  -- An empty value would pass "flock_group in (...)" and "species = 'sheep'": both are asked for by name.
  add constraint upkeep_items_flock_group_check check (
    case when kind = 'washing'
      then flock_group is not null and flock_group in ('all', 'ewes', 'rams', 'lambs', 'picked') and species is not null and species = 'sheep'
      else flock_group is null end);

-- The sheep that were picked. Two phones can pick the same one: the app counts it once.
create table public.upkeep_item_animals (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  item_id uuid not null,
  sheep_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint upkeep_item_animals_item_fkey
    foreign key (item_id, farm_id) references public.upkeep_items (id, farm_id) on delete cascade,
  constraint upkeep_item_animals_sheep_fkey
    foreign key (sheep_id, farm_id) references public.sheep (id, farm_id) on delete cascade
);
create index upkeep_item_animals_item_idx on public.upkeep_item_animals (item_id);
create index upkeep_item_animals_sheep_idx on public.upkeep_item_animals (sheep_id);
create index upkeep_item_animals_updated_idx on public.upkeep_item_animals (farm_id, updated_at, id);
create trigger upkeep_item_animals_updated_at before insert or update on public.upkeep_item_animals
  for each row execute function public.set_updated_at();

-- The washes --------------------------------------------------------------------
-- One sheep, washed on a day. `item_id` is the washing it was done for, empty when
-- the sheep was washed by itself. Two people who each note the same wash without a
-- connection make two rows of one day: the app shows one, and nobody has a question
-- to answer. A day is the farm's own day (no time zone): the app keeps it from
-- going after today.

create table public.sheep_washes (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  sheep_id uuid not null,
  item_id uuid,
  washed_on date not null default current_date,
  notes text,
  done_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint sheep_washes_sheep_fkey
    foreign key (sheep_id, farm_id) references public.sheep (id, farm_id) on delete cascade,
  constraint sheep_washes_item_fkey
    foreign key (item_id, farm_id) references public.upkeep_items (id, farm_id) on delete cascade
);
create index sheep_washes_sheep_idx on public.sheep_washes (sheep_id, washed_on);
create index sheep_washes_item_idx on public.sheep_washes (item_id, washed_on);
create index sheep_washes_updated_idx on public.sheep_washes (farm_id, updated_at, id);
create trigger sheep_washes_updated_at before insert or update on public.sheep_washes
  for each row execute function public.set_updated_at();

-- Access ------------------------------------------------------------------------
-- The same two layers as the other tables: privileges, then Row Level Security.
-- Every member of the farm reads, adds and changes, and a row is never deleted.

revoke all on public.upkeep_item_animals, public.sheep_washes from anon, authenticated, service_role;
grant select, insert, update on public.upkeep_item_animals, public.sheep_washes to authenticated;

alter table public.upkeep_item_animals enable row level security;
alter table public.sheep_washes enable row level security;

create policy upkeep_item_animals_select on public.upkeep_item_animals for select to authenticated
  using (private.is_farm_member(farm_id));
create policy upkeep_item_animals_insert on public.upkeep_item_animals for insert to authenticated
  with check (private.is_farm_member(farm_id));
create policy upkeep_item_animals_update on public.upkeep_item_animals for update to authenticated
  using (private.is_farm_member(farm_id))
  with check (private.is_farm_member(farm_id));

create policy sheep_washes_select on public.sheep_washes for select to authenticated
  using (private.is_farm_member(farm_id));
create policy sheep_washes_insert on public.sheep_washes for insert to authenticated
  with check (private.is_farm_member(farm_id));
create policy sheep_washes_update on public.sheep_washes for update to authenticated
  using (private.is_farm_member(farm_id))
  with check (private.is_farm_member(farm_id));

-- Who did it --------------------------------------------------------------------
-- The person whose phone sent the work: a task that is done, an animal ticked on a
-- checklist, a cleaning, a service or a wash. The server writes it, from the
-- account, whatever the phone says: nobody signs for someone else, and an app from
-- before this has its name written too. What was done before it has none.
--
-- The name goes with the moment. A tick that is taken back loses it, one that is
-- done again gets that of whoever did it, and a correction leaves it alone. Of a
-- checklist only the lines say who did it: the task itself is completed with the
-- last of them, or when the last animal leaves the flock.
--
-- It points to nobody in particular: work stays when an account is deleted.

alter table public.farm_tasks add column completed_by uuid;
alter table public.farm_task_animals add column done_by uuid;
alter table public.upkeep_records add column done_by uuid;

create function private.sign_work() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'farm_tasks' then
    if new.completed_at is null then
      new.completed_by := null;
    elsif tg_op = 'INSERT' or new.completed_at is distinct from old.completed_at then
      new.completed_by := auth.uid();
    else
      new.completed_by := old.completed_by;
    end if;
  elsif tg_table_name = 'farm_task_animals' then
    if new.done_at is null then
      new.done_by := null;
    elsif tg_op = 'INSERT' or new.done_at is distinct from old.done_at then
      new.done_by := auth.uid();
    else
      new.done_by := old.done_by;
    end if;
  elsif tg_op = 'INSERT' then
    new.done_by := auth.uid();
  else
    new.done_by := old.done_by;
  end if;
  return new;
end $$;
revoke all on function private.sign_work() from public, anon, authenticated, service_role;

-- Triggers of one moment run in the order of their names: this one comes after
-- derive_completion, which says whether a checklist is complete.
create trigger sign_work before insert or update on public.farm_tasks
  for each row execute function private.sign_work();
create trigger sign_work before insert or update on public.farm_task_animals
  for each row execute function private.sign_work();
create trigger sign_work before insert or update on public.upkeep_records
  for each row execute function private.sign_work();
create trigger sign_work before insert or update on public.sheep_washes
  for each row execute function private.sign_work();

-- The morning summary ------------------------------------------------------------
-- As in 0023, where the washings that are due are counted with the cleanings: one
-- each, and only while a sheep of the flock is left to wash. The app works out the
-- same (washing-records.ts). A wash is for the washing that is due when it is
-- nearer to it than to the last one, and it is worth the days between two of them.

create or replace function public.daily_reminders()
returns table (registration uuid, token text, language text, farm_name text, care bigint, births bigint, feed bigint, cleaning bigint, equipment bigint)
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
    where i.deleted_at is null and i.stopped_on is null group by i.id
  ), upkeep as (
    select i.id, i.farm_id, i.kind, i.flock_group, i.every_days, l.last_done,
      case when l.last_done is null then case when i.every_days is not null or i.kind = 'washing' then i.first_due_on end
        else l.last_done + i.every_days end as due_on,
      coalesce((select r.kind = 'problem' from public.upkeep_records r
        where r.item_id = i.id and r.deleted_at is null and r.kind in ('problem','repair')
        order by r.done_on desc, r.created_at desc, r.id desc limit 1), false) as to_repair
    from public.upkeep_items i cross join lateral (
      select max(r.done_on) as last_done from public.upkeep_records r
      where r.item_id = i.id and r.deleted_at is null and r.kind = 'done') l
    where i.deleted_at is null and i.stopped_on is null and i.kind <> 'supply'
  ), flock as (
    select s.id, s.farm_id, s.sex,
      s.birth_date is not null and extract(year from age(current_date, s.birth_date)) < 1 as is_lamb
    from public.sheep s where s.deleted_at is null and s.status = 'alive'
  ), supplies as (
    select i.farm_id, i.low_stock, coalesce(sum(case when r.kind = 'purchase' then r.quantity else -r.quantity end), 0) as stock
    from public.upkeep_items i left join public.upkeep_records r
      on r.item_id = i.id and r.deleted_at is null and r.kind in ('purchase','usage')
    where i.deleted_at is null and i.stopped_on is null and i.kind = 'supply' group by i.id
  ), totals as (
    select r.farm_id,
      (select count(*) from (select distinct h.sheep_id, h.kind, h.product from latest h
        where h.farm_id = r.farm_id and h.next_due_on <= current_date + 3) due) as care,
      (select count(*) from public.sheep_matings b join public.sheep s on s.id = b.ewe_id
       where b.farm_id = r.farm_id and b.deleted_at is null and s.deleted_at is null and s.status = 'alive'
         and b.status in ('mated','pregnant') and b.expected_lambing_on <= current_date + 7) as births,
      (select count(*) from stocks i where i.farm_id = r.farm_id and
        (stock <= 0 or floor(stock / nullif(daily, 0)) <= low_stock_days))
      + (select count(*) from supplies i where i.farm_id = r.farm_id and (stock <= 0 or stock <= low_stock)) as feed,
      (select count(*) from upkeep u where u.farm_id = r.farm_id and u.kind = 'cleaning' and u.due_on <= current_date)
      + (select count(*) from upkeep u where u.farm_id = r.farm_id and u.kind = 'washing' and u.due_on <= current_date and exists (
          select 1 from flock s where s.farm_id = u.farm_id
            and case u.flock_group
              when 'all' then true
              when 'lambs' then s.is_lamb
              when 'ewes' then s.sex = 'female' and not s.is_lamb
              when 'rams' then s.sex = 'male' and not s.is_lamb
              else exists (select 1 from public.upkeep_item_animals a where a.item_id = u.id and a.sheep_id = s.id and a.deleted_at is null) end
            and not exists (
              select 1 from public.sheep_washes w
              where w.item_id = u.id and w.sheep_id = s.id and w.deleted_at is null
                and (u.last_done is null or (w.washed_on - u.last_done) * 2 >= u.every_days)
                and (u.every_days is null or w.washed_on + u.every_days > current_date)))) as cleaning,
      (select count(*) from upkeep u where u.farm_id = r.farm_id and u.kind = 'equipment' and (u.due_on <= current_date + 3 or u.to_repair)) as equipment
    from (select distinct farm_id from recipients) r
  )
  select p.id, p.token, p.language, p.name, t.care, t.births, t.feed, t.cleaning, t.equipment
  from recipients p join totals t using (farm_id)
  where t.care + t.births + t.feed + t.cleaning + t.equipment > 0 order by p.id
$$;

commit;
