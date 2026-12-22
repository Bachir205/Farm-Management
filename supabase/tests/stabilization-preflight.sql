-- Read-only review before 0012–0020. Run on a private copy with all farms
-- visible. Requires PG 17+, UTF8 and pg_catalog.pg_c_utf8. Output is sensitive:
-- internal farm and record IDs only. No names, prices, notes or contact details.
-- A possible_duplicate_dose is a review prompt, never proof of a duplicate.
with recursive active as (
  select id, farm_id, sire_id, dam_id,
    lower(btrim(tag_number, U&'\0009\000a\000b\000c\000d\0020\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff') collate pg_catalog.pg_c_utf8) as tag
  from public.sheep where deleted_at is null
), ancestry(origin,id) as (
  select id, id from active
  union
  select a.origin, p.id from ancestry a join active s on a.id=s.id
    cross join lateral (values (s.sire_id), (s.dam_id)) p(id) where p.id is not null
), checks as (
  select a.*, count(*) over (partition by health_record_id) as links
    from public.farm_task_animals a where health_record_id is not null
), issues(issue,farm_id,record_id) as (
  select 'empty_tag',farm_id,id from active where tag=''
  union all
  select 'duplicate_tag',farm_id,id from
    (select *,count(*) over (partition by farm_id,tag) as n from active) d where n>1
  union all
  select 'duplicate_weight',farm_id,id from
    (select farm_id,id,count(*) over (partition by farm_id,sheep_id,measured_on) as n
      from public.sheep_weight_records where deleted_at is null) w where n>1
  union all
  select distinct 'ancestry_cycle',s.farm_id,a.origin from ancestry a join active s on a.id=s.id
    where a.origin in (s.sire_id,s.dam_id)
  union all
  select 'exit_dates',farm_id,id from public.sheep where not (
    (status='alive' and sale_date is null and death_date is null) or
    (status='sold' and sale_date is not null and isfinite(sale_date) and death_date is null and (birth_date is null or sale_date>=birth_date)) or
    (status='dead' and death_date is not null and isfinite(death_date) and sale_date is null and (birth_date is null or death_date>=birth_date)))
  union all
  select 'active_sale',s.farm_id,s.id from public.sheep s join public.sheep_prices p on s.id=p.sheep_id
    where p.deleted_at is null and p.sale_price is not null and s.status <> 'sold'
  union all
  select 'invalid_check_link',c.farm_id,c.id from checks c left join public.sheep_health_records h
    on h.id=c.health_record_id and h.sheep_id=c.sheep_id and h.farm_id=c.farm_id
    where h.id is null or c.links>1
  union all
  select 'deleted_check_event',c.farm_id,c.id from checks c
    join public.farm_tasks t on t.id=c.task_id and t.farm_id=c.farm_id
    join public.sheep_health_records h on h.id=c.health_record_id and h.farm_id=c.farm_id and h.sheep_id=c.sheep_id
    where t.deleted_at is null and c.deleted_at is null and c.done_at is not null and h.deleted_at is not null
  union all
  select distinct 'possible_duplicate_dose',d.farm_id,d.id from public.sheep_health_records d
    join public.sheep_health_records known on known.farm_id=d.farm_id and known.sheep_id=d.sheep_id
      and known.recorded_on=d.recorded_on and known.kind=d.kind and known.id<>d.id
      and lower(btrim(known.title) collate pg_catalog.pg_c_utf8)=lower(btrim(d.title) collate pg_catalog.pg_c_utf8)
    join checks c on c.health_record_id=known.id
    where d.deleted_at is null and not exists (select 1 from checks other where other.health_record_id=d.id)
)
select issue, farm_id, record_id from issues order by issue,farm_id,record_id;
