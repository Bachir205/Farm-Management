begin;

-- Upkeep: what the farm looks after again and again. A piece of equipment, with
-- its service, what breaks and what is repaired; a cleaning, of a shelter or of
-- anything else; and a supply, such as the fuel and the oil of the equipment,
-- with what is bought of it and what is used. Each has a name and a list of what
-- was noted of it.
--
-- Where one of them stands is never stored. A service or a cleaning is due so
-- many days after the last one, or on the first day the farm gave as long as it
-- was never done. A tool is to repair when the last of its problems and repairs
-- is a problem. What is left of a supply is what was bought minus what was used,
-- as for the feed (0006). Two phones that each note something without a
-- connection then have nothing to settle.
--
-- What a tool, a repair or the fuel cost is not here: money is the owner's alone,
-- in tables of its own, as for the feed.

-- Upkeep items ----------------------------------------------------------------------
-- `every_days` is empty for a tool that has no service of its own; a cleaning always
-- has one, a supply never. `first_due_on` only counts until the first time it was
-- done. `unit` and `low_stock` are for a supply alone: how it is counted (litres,
-- cans, in the farm's own words), and what is left of it when it is time to buy;
-- empty, it is time once nothing is left. `species` says which animals an entry is
-- for; empty, it is for the whole farm and shows under every species. `stopped_on`
-- is the day the farm stopped using or cleaning it: nobody is reminded of it any
-- more, and what was noted stays.

create table public.upkeep_items (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  kind text not null,
  name text not null,
  species text,
  every_days integer,
  first_due_on date not null default current_date,
  unit text,
  low_stock numeric(12,2),
  notes text,
  stopped_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  -- Lets the records reference an entry together with its farm.
  constraint upkeep_items_id_farm_key unique (id, farm_id),
  constraint upkeep_items_kind_check check (kind in ('equipment', 'cleaning', 'supply')),
  constraint upkeep_items_name_length check (length(btrim(name)) between 1 and 60),
  constraint upkeep_items_species_check check (species is null or species in ('sheep', 'poultry')),
  constraint upkeep_items_every_days_check check (every_days is null or every_days between 1 and 730),
  constraint upkeep_items_cleaning_check check (kind <> 'cleaning' or every_days is not null),
  constraint upkeep_items_supply_check check (
    case when kind = 'supply' then unit is not null and every_days is null else unit is null and low_stock is null end),
  constraint upkeep_items_unit_length check (length(btrim(unit)) between 1 and 20),
  constraint upkeep_items_low_stock_check check (low_stock > 0)
);
create index upkeep_items_updated_idx on public.upkeep_items (farm_id, updated_at, id);
create trigger upkeep_items_updated_at before insert or update on public.upkeep_items
  for each row execute function public.set_updated_at();

-- Upkeep records --------------------------------------------------------------------
-- What happened, and the day: `done` is the service of a tool or the cleaning of a
-- place, a `problem` is something that broke, a `repair` puts it right. For a
-- supply, a `purchase` or a `usage`, with its `quantity` in the unit of the entry;
-- the others have none. A day is the farm's own day (no time zone): the app keeps
-- it from going after today.

create table public.upkeep_records (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  item_id uuid not null,
  kind text not null,
  done_on date not null default current_date,
  quantity numeric(12,2),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  -- The record must belong to the same farm as the entry.
  constraint upkeep_records_item_fkey
    foreign key (item_id, farm_id) references public.upkeep_items (id, farm_id) on delete cascade,
  constraint upkeep_records_kind_check check (kind in ('done', 'problem', 'repair', 'purchase', 'usage')),
  -- An empty quantity would pass "quantity > 0": it is asked for by name.
  constraint upkeep_records_quantity_check check (
    case when kind in ('purchase', 'usage') then quantity is not null and quantity > 0 else quantity is null end)
);
create index upkeep_records_item_idx on public.upkeep_records (item_id, done_on);
create index upkeep_records_updated_idx on public.upkeep_records (farm_id, updated_at, id);
create trigger upkeep_records_updated_at before insert or update on public.upkeep_records
  for each row execute function public.set_updated_at();

-- Access ------------------------------------------------------------------------
-- The same two layers as the other tables: privileges, then Row Level Security.
-- Every member of the farm reads, adds and changes. There is no delete privilege
-- and no delete policy: the app removes a row by setting deleted_at, so that every
-- phone learns of it.

revoke all on public.upkeep_items, public.upkeep_records from anon, authenticated, service_role;
grant select, insert, update on public.upkeep_items, public.upkeep_records to authenticated;

alter table public.upkeep_items enable row level security;
alter table public.upkeep_records enable row level security;

create policy upkeep_items_select on public.upkeep_items for select to authenticated
  using (private.is_farm_member(farm_id));
create policy upkeep_items_insert on public.upkeep_items for insert to authenticated
  with check (private.is_farm_member(farm_id));
create policy upkeep_items_update on public.upkeep_items for update to authenticated
  using (private.is_farm_member(farm_id))
  with check (private.is_farm_member(farm_id));

create policy upkeep_records_select on public.upkeep_records for select to authenticated
  using (private.is_farm_member(farm_id));
create policy upkeep_records_insert on public.upkeep_records for insert to authenticated
  with check (private.is_farm_member(farm_id));
create policy upkeep_records_update on public.upkeep_records for update to authenticated
  using (private.is_farm_member(farm_id))
  with check (private.is_farm_member(farm_id));

-- The morning summary ------------------------------------------------------------
-- As in 0021, with two more counts: the cleanings that are due today or late, and
-- the tools to service within three days, late or to repair. Each entry counts
-- once. The stocks that are low (`feed`) count the supplies to buy with the feed:
-- those with nothing left, or no more than their warning. The type of the answer
-- changes, so the function is made again. The job of an earlier send-reminders
-- leaves the two counts it does not know: it must be replaced before the first
-- entry is made.

drop function public.daily_reminders();
create function public.daily_reminders()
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
    select i.farm_id, i.kind,
      case when i.every_days is not null then coalesce(
        (select max(r.done_on) from public.upkeep_records r
         where r.item_id = i.id and r.deleted_at is null and r.kind = 'done') + i.every_days, i.first_due_on) end as due_on,
      coalesce((select r.kind = 'problem' from public.upkeep_records r
        where r.item_id = i.id and r.deleted_at is null and r.kind in ('problem','repair')
        order by r.done_on desc, r.created_at desc, r.id desc limit 1), false) as to_repair
    from public.upkeep_items i where i.deleted_at is null and i.stopped_on is null and i.kind <> 'supply'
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
      (select count(*) from upkeep u where u.farm_id = r.farm_id and u.kind = 'cleaning' and u.due_on <= current_date) as cleaning,
      (select count(*) from upkeep u where u.farm_id = r.farm_id and u.kind = 'equipment' and (u.due_on <= current_date + 3 or u.to_repair)) as equipment
    from (select distinct farm_id from recipients) r
  )
  select p.id, p.token, p.language, p.name, t.care, t.births, t.feed, t.cleaning, t.equipment
  from recipients p join totals t using (farm_id)
  where t.care + t.births + t.feed + t.cleaning + t.equipment > 0 order by p.id
$$;
revoke all on function public.daily_reminders() from public, anon, authenticated, service_role;
grant execute on function public.daily_reminders() to service_role;

commit;
