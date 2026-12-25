// Resolve a refusal in the farm where it happened. Money is never even
// queried in the worker branch. Compare revisions again on confirmation.
import type { DatabaseCalls, LocalDatabase } from "../db/local-database";
import { acknowledge } from "./attempts.ts";
import { dropChangesIn } from "./local-changes.ts";
import { dropCheckIn, releaseCare, reportedCare } from "./task-checks.ts";

export type Conflict = {
  type: "check" | "price" | "feed" | "weight" | "health" | "mating" | "wash" | "task";
  id: string;
  label: string;
  revision: number;
  // An undo the server refused, as someone else reported or corrected the same care since.
  reported?: number;
  saleChanged?: number;
  currentSale?: string | null;
  amount?: number | null;
  serverAmount?: number | null;
  sheep?: string;
  // The care this phone recorded with a tick the server refused, when it can be kept on the animal's card.
  care?: { kind: string; title: string; day: string };
};

export const conflictTables = [
  "farm_task_animals",
  "farm_tasks",
  "sheep_health_records",
  "sheep_prices",
  "sheep_weight_records",
  "sheep_matings",
  "sheep_washes",
  "feed_purchase_costs",
  "sheep",
];

export async function reviewConflict(db: DatabaseCalls, farm: string, owner: boolean): Promise<Conflict | null> {
  const first = (query: string) => db.first<Conflict>(query + " order by 2 limit 1", [farm]);
  const check = await first(`select 'check' as type,a.id,t.title||' · #'||s.tag_number as label,a.local_revision as revision,
    case when json_valid(a.local_error) then json_extract(a.local_error,'$.code')='careReported' else 0 end as reported from farm_task_animals a
    join farm_tasks t on t.id=a.task_id join sheep s on s.id=a.sheep_id where a.farm_id=? and a.local_state='refused'`);
  if (check) {
    const { reported, ...conflict } = check;
    const given = await reportedCare(db, farm, { item: check.id });
    return {
      ...conflict,
      ...(reported ? { reported } : {}),
      ...(given ? { care: { kind: given.kind, title: given.title, day: given.day } } : {}),
    };
  }
  if (owner) {
    // A purchase price on the row that an old sale left says nothing of a sale.
    const aboutSale = `json_type(p.local_changes,'$.sale_price') is not null
      and not (p.sale_price is null and p.sale_id is null and json_type(p.local_changes,'$.deleted_at') is 'text')`;
    const price = await first(`select 'price' as type,p.sheep_id as id,'#'||s.tag_number as label,p.local_revision as revision,
      json_extract(p.local_error,'$.code')='saleChanged' as saleChanged, s.sale_id as currentSale,
      case when json_extract(p.local_error,'$.code')='saleChanged' or (${aboutSale}) or (p.updated_at is null and p.sale_price is not null)
        then p.sale_price else p.purchase_price end as amount,
      case when json_extract(p.local_error,'$.code')='saleChanged' then
        case when json_extract(p.local_changes,'$.sale_id')=s.sale_id and json_extract(p.local_changes,'$.deleted_at') is null
          then json_extract(p.local_changes,'$.sale_price') end
        when ${aboutSale} then json_extract(p.local_changes,'$.sale_price')
        else json_extract(p.local_changes,'$.purchase_price') end as serverAmount
      from sheep_prices p join sheep s on s.id=p.sheep_id where p.farm_id=? and p.local_state='refused'`);
    if (price) return price;
    // A cost that was taken off is no amount, on either side.
    const cost = await first(`select 'feed' as type,c.movement_id as id,i.name||' · '||m.recorded_on as label,c.local_revision as revision,
      case when c.deleted_at is null then c.total_cost end as amount,
      case when c.updated_at is null or json_type(c.local_changes,'$.deleted_at')='text' then null
        when json_type(c.local_changes,'$.total_cost') is not null then json_extract(c.local_changes,'$.total_cost')
        else c.total_cost end as serverAmount
      from feed_purchase_costs c join feed_movements m on m.id=c.movement_id
      join feed_items i on i.id=m.feed_item_id where c.farm_id=? and c.local_state='refused'`);
    if (cost) return cost;
  }
  return (
    (await first(`select 'weight' as type,w.id,'#'||s.tag_number||' · '||w.measured_on as label,w.local_revision as revision,w.sheep_id as sheep
    from sheep_weight_records w join sheep s on s.id=w.sheep_id where w.farm_id=? and w.local_state='refused'`)) ??
    (await first(`select 'health' as type,h.id,'#'||s.tag_number||' · '||h.title as label,h.local_revision as revision,h.sheep_id as sheep
      from sheep_health_records h join sheep s on s.id=h.sheep_id where h.farm_id=? and h.local_state='refused'`)) ??
    (await first(`select 'mating' as type,m.id,'#'||s.tag_number||' · '||m.mated_on as label,m.local_revision as revision,m.ewe_id as sheep
      from sheep_matings m join sheep s on s.id=m.ewe_id where m.farm_id=? and m.local_state='refused'`)) ??
    // One that waits for its washing, which the server refused as well, is settled with it.
    (await first(`select 'wash' as type,w.id,'#'||s.tag_number||' · '||w.washed_on as label,w.local_revision as revision,w.sheep_id as sheep
      from sheep_washes w join sheep s on s.id=w.sheep_id where w.farm_id=? and w.local_state='refused'
      and not exists(select 1 from upkeep_items i where i.id=w.item_id and i.local_state='refused')`)) ??
    (await first(`select 'task' as type,id,title as label,local_revision as revision from farm_tasks where farm_id=? and local_state='refused'`))
  );
}

// The conflict is still the one the person saw.
async function stillThere(tx: DatabaseCalls, farm: string, conflict: Conflict) {
  const owner = await tx.first(
    `select 1 from farm_members where farm_id=? and role='owner' and deleted_at is null
    and user_id=(select value from local_meta where key='account')`,
    [farm],
  );
  const current = await reviewConflict(tx, farm, !!owner);
  return current && JSON.stringify(current) === JSON.stringify(conflict) ? current : null;
}

// Keeps a treatment that was given although its tick cannot be recorded: it
// goes on the animal's health card, and the checklist stays as the farm has it.
export async function keepReportedCare(db: LocalDatabase, farm: string, conflict: Conflict) {
  return db.inOneTransaction(async (tx) => {
    const current = await stillThere(tx, farm, conflict);
    return !!current?.care && current.type === "check" && (await releaseCare(tx, farm, { item: current.id }));
  });
}

export async function restoreConflict(db: LocalDatabase, farm: string, conflict: Conflict) {
  return db.inOneTransaction(async (tx) => {
    const current = await stillThere(tx, farm, conflict);
    if (!current) return false;
    const { id, type } = conflict;
    if (type === "price" && current.saleChanged) {
      // Confirming this refusal discards only the stale sale. Preserve an
      // independent purchase, including a pending clear. Never silently
      // approve a different purchase amount already on the server. A row that
      // the farm has archived holds a sale that is over: the purchase opens it
      // again without that sale.
      const archived = "json_extract(local_changes,'$.deleted_at') is not null";
      const kept = await tx.run(
        `update sheep_prices set
        sale_price=case when ${archived} then null else json_extract(local_changes,'$.sale_price') end,
        sale_id=case when ${archived} then null else json_extract(local_changes,'$.sale_id') end,
        local_state=case when json_extract(local_changes,'$.purchase_price') is not null then 'refused' else 'pending' end,
        local_error=case when json_extract(local_changes,'$.purchase_price') is not null then '{"code":"conflict"}' end,
        local_revision=local_revision+1,
        local_changes=case when updated_at is null then null when ${archived} then local_changes else json_remove(local_changes,'$.sale_price','$.sale_id') end
        where sheep_id=? and farm_id=? and ((updated_at is null and purchase_price is not null)
        or json_type(local_changes,'$.purchase_price') is not null)`,
        [id, farm],
      );
      if (kept) {
        await acknowledge(tx, "sheep_prices", [id]);
        tx.changed(["sheep_prices"]);
        return true;
      }
    }
    if (type === "price") return dropChangesIn(tx, "sheep_prices", { sheep_id: id });
    if (type === "feed") return dropChangesIn(tx, "feed_purchase_costs", { movement_id: id });
    return type === "check" && dropCheckIn(tx, id);
  });
}
