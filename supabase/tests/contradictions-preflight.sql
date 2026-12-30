-- Read-only review before 0032–0035, for a project on 0031. Run on a private copy with
-- all farms visible. Output is sensitive: internal farm and record IDs only. No names,
-- prices, notes or contact details.
--
-- before_birth           something is noted of an animal from before its birth, or a lamb is
--                        older than its parent. It stays as it is: from 0034 on a person who
--                        corrects one of the two is told of the other.
-- possible_payment_twice two incomes of one amount, one day and one animal in the place of one
--                        payment whose sale was taken back. A review prompt, never proof: the
--                        owner knows how often the buyer paid. From 0032 on there is one.
with noted as (
  select id, farm_id, sheep_id, measured_on as day from public.sheep_weight_records where deleted_at is null
  union all
  select id, farm_id, sheep_id, recorded_on from public.sheep_health_records where deleted_at is null
  union all
  select id, farm_id, sheep_id, washed_on from public.sheep_washes where deleted_at is null
  union all
  select m.id, m.farm_id, a.sheep_id, m.mated_on from public.sheep_matings m cross join lateral (values (m.ewe_id), (m.ram_id)) a(sheep_id) where m.deleted_at is null
  union all
  select s.id, s.farm_id, a.sheep_id, s.birth_date from public.sheep s cross join lateral (values (s.sire_id), (s.dam_id)) a(sheep_id) where s.deleted_at is null
  union all
  select id, farm_id, id, purchase_date from public.sheep where deleted_at is null
), incomes as (
  select e.farm_id, e.id, count(*) over (partition by p.id) as times
  from public.finance_entries p join public.finance_entries e on e.farm_id = p.farm_id and e.sheep_id = p.sheep_id and e.amount = p.amount
    and e.entered_on = p.entered_on and e.kind = 'income' and e.sale_terms_id is null and e.deleted_at is null and e.created_at >= p.created_at
    and to_jsonb(e) ->> 'replaces_id' is null
  where p.sale_terms_id is not null and p.deleted_at is not null
)
select distinct 'before_birth' as issue, n.farm_id, n.id as record_id
from noted n join public.sheep s on s.id = n.sheep_id and s.deleted_at is null and n.day < s.birth_date
union all
select distinct 'possible_payment_twice', i.farm_id, i.id from incomes i where i.times > 1
order by issue, farm_id, record_id;
