// Resolve a refusal in the farm where it happened. Money is never even
// queried in the worker branch. Compare revisions again on confirmation.
import type { DatabaseCalls, LocalDatabase } from "../db/local-database";
import { markOf } from "../db/shared-ids.ts";
import { acknowledge } from "./attempts.ts";
import { dropChangesIn, tryAgainIn } from "./local-changes.ts";
import { saleFirst } from "./merge.ts";
import { settledBy } from "./payments.ts";
import { has, readChanges, type ServerRow } from "./rows.ts";
import { saleIn } from "./sale-facts.ts";
import { syncedTables } from "./tables.ts";
import { dropCheckIn, releaseCare, reportedCare } from "./task-checks.ts";

// What one side says, fact by fact, for the person who compares them. A fact that is not
// there is not in question.
export type Version = {
  // An entry that this side took back says nothing else.
  isRemoved?: true;
  // What a payment is whose sale was taken back: another income of the farm, for the sale
  // the animal has now, or money that was given back.
  answer?: "income" | "sale" | "givenBack";
  // Null when nobody has said one.
  amount?: number | null;
  // Of a sale: what was received on its day, null when that was the whole price; who bought
  // the animal; by which day the rest is to be paid; and the day of the sale, null for
  // another sale than the one the animal has now.
  received?: number | null;
  buyer?: string | null;
  due?: string | null;
  soldOn?: string | null;
  // What the animal was bought for.
  bought?: number | null;
  category?: string;
  day?: string | null;
  // Whom an entry is for: the tag number of an animal, a species, or the whole farm when both are null.
  sheep?: string | null;
  species?: string | null;
  notes?: string | null;
};

// Why the farm keeps a payment as it is (see answerOfFailure).
const paymentReasons = ["paymentSettled", "saleStands", "noSale", "paymentCorrected"] as const;

export type Conflict = {
  type: "check" | "price" | "feed" | "entry" | "weight" | "health" | "mating" | "wash" | "task";
  id: string;
  label: string;
  revision: number;
  // An undo the server refused, as someone else reported or corrected the same care since.
  reported?: number;
  saleChanged?: number;
  currentSale?: string | null;
  amount?: number | null;
  serverAmount?: number | null;
  // What was received of a sale price on the day of the sale, when the buyer did not pay it whole.
  received?: number | null;
  serverReceived?: number | null;
  // By which day the rest is to be paid, where the two sides do not say the same.
  due?: string | null;
  serverDue?: string | null;
  // Another phone wrote an amount there too: the person says which one is right.
  choice?: number;
  // What this phone says, and what the farm has: null when it has nothing there.
  mine?: Version;
  farm?: Version | null;
  // The farm keeps the payment as it is, for a reason of its own.
  reason?: (typeof paymentReasons)[number];
  // An entry of the money of the farm. Its label is what it is about, when it
  // has one: the category is the app's word. With what the farm has instead.
  entry?: { kind: string; category: string; day: string | null; farmCategory: string; farmDay: string | null };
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
  "finance_entries",
  "sheep",
];

// Which rows are looked at: `except` those that the person has put off, or `only` some of them.
export type Which = { except?: readonly string[] } | { only: readonly string[] };

export async function reviewConflict(db: DatabaseCalls, farm: string, owner: boolean, which: Which = {}): Promise<Conflict | null> {
  const [some, ids] = "only" in which ? ["in", which.only] : ["not in", which.except ?? []];
  const among = (id: string) => `and ${id} ${some} (select value from json_each(?))`;
  const values = [farm, JSON.stringify(ids)];
  const first = (query: string, id: string) => db.first<Conflict>(`${query} ${among(id)} order by 2 limit 1`, values);
  const check = await first(
    `select 'check' as type,a.id,t.title||' · #'||s.tag_number as label,a.local_revision as revision,
    case when json_valid(a.local_error) then json_extract(a.local_error,'$.code')='careReported' else 0 end as reported from farm_task_animals a
    join farm_tasks t on t.id=a.task_id join sheep s on s.id=a.sheep_id where a.farm_id=? and a.local_state='refused'`,
    "a.id",
  );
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
    const aboutSale = `(json_type(p.local_changes,'$.sale_price') is not null or json_type(p.local_changes,'$.sale_terms') is not null)
      and not (p.sale_price is null and p.sale_id is null and json_type(p.local_changes,'$.deleted_at') is 'text')`;
    // What the farm has there: what this phone found when it changed it, else what both have.
    const farms = (column: string) =>
      `case when json_type(p.local_changes,'$.${column}') is not null then json_extract(p.local_changes,'$.${column}') else p.${column} end`;
    // What the terms of that very sale say: what was received on its day, or by which day the rest is to be paid.
    const inTerms = (name: "received" | "due", from: (column: string) => string) =>
      `case when (${from("sale_price")}) is not null and json_extract((${from("sale_terms")}),'$.sale')=(${from("sale_id")})
        then json_extract((${from("sale_terms")}),'$.${name}') end`;
    const mine = (column: string) => `p.${column}`;
    const price = await first(
      `select 'price' as type,p.sheep_id as id,'#'||s.tag_number as label,p.local_revision as revision,
      json_extract(p.local_error,'$.code')='saleChanged' as saleChanged, s.sale_id as currentSale,
      case when json_extract(p.local_error,'$.code')='saleChanged' or (${aboutSale}) or (p.updated_at is null and p.sale_price is not null)
        then p.sale_price else p.purchase_price end as amount,
      case when json_extract(p.local_error,'$.code')='saleChanged' then
        case when json_extract(p.local_changes,'$.sale_id')=s.sale_id and json_extract(p.local_changes,'$.deleted_at') is null
          then json_extract(p.local_changes,'$.sale_price') end
        when ${aboutSale} then ${farms("sale_price")}
        else json_extract(p.local_changes,'$.purchase_price') end as serverAmount,
      json_extract(p.local_error,'$.code')='conflict' and json_extract(p.local_error,'$.message') is not '${saleFirst.message.replaceAll("'", "''")}' as choice,
      case when ${aboutSale} then ${inTerms("received", mine)} end as received,
      case when ${aboutSale} then ${inTerms("received", farms)} end as serverReceived,
      case when ${aboutSale} then ${inTerms("due", mine)} end as due,
      case when ${aboutSale} then ${inTerms("due", farms)} end as serverDue
      from sheep_prices p join sheep s on s.id=p.sheep_id where p.farm_id=? and p.local_state='refused'`,
      "p.sheep_id",
    );
    if (price) {
      const { due, serverDue, ...conflict } = price;
      return { ...conflict, ...(due === serverDue ? {} : { due, serverDue }), ...(await pricesOf(db, price)) };
    }
    // A cost that was taken off is no amount, on either side.
    const cost = await first(
      `select 'feed' as type,c.movement_id as id,i.name||' · '||m.recorded_on as label,c.local_revision as revision,
      case when c.deleted_at is null then c.total_cost end as amount,
      case when c.updated_at is null or json_type(c.local_changes,'$.deleted_at')='text' then null
        when json_type(c.local_changes,'$.total_cost') is not null then json_extract(c.local_changes,'$.total_cost')
        else c.total_cost end as serverAmount,
      json_extract(c.local_error,'$.code')='conflict' as choice
      from feed_purchase_costs c join feed_movements m on m.id=c.movement_id
      join feed_items i on i.id=m.feed_item_id where c.farm_id=? and c.local_state='refused'`,
      "c.movement_id",
    );
    if (cost) {
      return { ...cost, mine: { amount: cost.amount ?? null }, farm: { amount: cost.serverAmount ?? null } };
    }
    // An entry, or what something else than feed cost. What the farm would not take of that thing itself comes with it.
    const farmHas = (column: string) =>
      `case when json_type(f.local_changes,'$.${column}') is not null then json_extract(f.local_changes,'$.${column}') else f.${column} end`;
    const entry = await db.first<Conflict & NonNullable<Conflict["entry"]>>(
      `select 'entry' as type,f.id,coalesce(h.title,i.name,'#'||s.tag_number,'') as label,f.local_revision as revision,
      f.kind,f.category,coalesce(h.recorded_on,r.done_on,f.entered_on) as day,
      ${farmHas("category")} as farmCategory,coalesce(h.recorded_on,r.done_on,${farmHas("entered_on")}) as farmDay,
      json_extract(f.local_error,'$.code')='conflict' as choice,
      case when f.deleted_at is null then f.amount end as amount,
      case when f.updated_at is null or json_type(f.local_changes,'$.deleted_at')='text' then null
        when json_type(f.local_changes,'$.amount') is not null then json_extract(f.local_changes,'$.amount')
        else f.amount end as serverAmount
      from finance_entries f left join sheep_health_records h on h.id=f.health_record_id
      left join upkeep_records r on r.id=f.upkeep_record_id left join upkeep_items i on i.id=coalesce(f.upkeep_item_id,r.item_id)
      left join sheep s on s.id=f.sheep_id where f.farm_id=? and f.local_state='refused' ${among("f.id")} order by f.id limit 1`,
      values,
    );
    if (entry) {
      const { kind, category, day, farmCategory, farmDay, ...conflict } = entry;
      return { ...conflict, entry: { kind, category, day, farmCategory, farmDay }, ...(await entriesOf(db, entry.id, { day, farmDay })) };
    }
  }
  return (
    (await first(
      `select 'weight' as type,w.id,'#'||s.tag_number||' · '||w.measured_on as label,w.local_revision as revision,w.sheep_id as sheep
    from sheep_weight_records w join sheep s on s.id=w.sheep_id where w.farm_id=? and w.local_state='refused'`,
      "w.id",
    )) ??
    (await first(
      `select 'health' as type,h.id,'#'||s.tag_number||' · '||h.title as label,h.local_revision as revision,h.sheep_id as sheep
      from sheep_health_records h join sheep s on s.id=h.sheep_id where h.farm_id=? and h.local_state='refused'`,
      "h.id",
    )) ??
    (await first(
      `select 'mating' as type,m.id,'#'||s.tag_number||' · '||m.mated_on as label,m.local_revision as revision,m.ewe_id as sheep
      from sheep_matings m join sheep s on s.id=m.ewe_id where m.farm_id=? and m.local_state='refused'`,
      "m.id",
    )) ??
    // One that waits for its washing, which the server refused as well, is settled with it.
    (await first(
      `select 'wash' as type,w.id,'#'||s.tag_number||' · '||w.washed_on as label,w.local_revision as revision,w.sheep_id as sheep
      from sheep_washes w join sheep s on s.id=w.sheep_id where w.farm_id=? and w.local_state='refused'
      and not exists(select 1 from upkeep_items i where i.id=w.item_id and i.local_state='refused')`,
      "w.id",
    )) ??
    (await first(`select 'task' as type,id,title as label,local_revision as revision from farm_tasks where farm_id=? and local_state='refused'`, "id"))
  );
}

// What the person looked at and put off, on this phone: by the row, a mark of what both sides said
// then, without an amount or a name in it, as it is kept beside the phone's database. It decides
// nothing: the change stays on this phone, not applied, and the farm keeps what it has.
export type PutOff = Readonly<Record<string, string>>;
export const saidBy = (conflict: Conflict): string => markOf(JSON.stringify(conflict));
// Only these are looked at in the place where they are shown: the others lead to their own page.
export const canPutOff = ({ type }: Conflict): boolean => type === "check" || type === "price" || type === "feed" || type === "entry";

// What there is to review now, and what was put off and still stands as it was then. When either
// side says something else since, it is asked about anew.
export async function readReviews(db: DatabaseCalls, farm: string, owner: boolean, putOff: PutOff): Promise<{ next: Conflict | null; later: Conflict[] }> {
  const later: Conflict[] = [];
  for (const [id, said] of Object.entries(putOff)) {
    const conflict = await reviewConflict(db, farm, owner, { only: [id] });
    if (conflict && canPutOff(conflict) && saidBy(conflict) === said) {
      later.push(conflict);
    }
  }
  return { next: await reviewConflict(db, farm, owner, { except: later.map(({ id }) => id) }), later };
}

// Both sides of the amounts of an animal: its sale, what it was bought for, or both.
async function pricesOf(db: DatabaseCalls, { id, saleChanged }: Conflict): Promise<Pick<Conflict, "mine" | "farm">> {
  const row = await db.first<ServerRow & { local_changes: string | null; current_sale: string | null; sale_date: string | null }>(
    "select p.*, s.sale_id as current_sale, s.sale_date from sheep_prices p join sheep s on s.id = p.sheep_id where p.sheep_id = ?",
    [id],
  );
  if (!row) return {};
  const before = readChanges(row.local_changes, syncedTables.sheep_prices);
  const farms: ServerRow = { ...row, ...before };
  // A row that the farm has put away holds a sale that is over.
  const farmsSale =
    farms.deleted_at === null && (!saleChanged || farms.sale_id === row.current_sale) ? farms : { ...farms, sale_price: null, sale_terms: null };
  const isNew = row.updated_at === null;
  const ofSale = Boolean(saleChanged) || (isNew ? row.sale_price !== null : (has(before, "sale_price") || has(before, "sale_terms")) && row.sale_id !== null);
  const ofPurchase = isNew ? row.purchase_price !== null : has(before, "purchase_price");
  const amount = (value: unknown) => (typeof value === "number" ? value : null);
  const version = (said: ServerRow, sale: ServerRow): Version => {
    const { price, ...others } = saleIn(sale);
    return {
      ...(ofSale ? { amount: price, ...others } : {}),
      ...(saleChanged ? { soldOn: said.sale_id === row.current_sale ? row.sale_date : null } : {}),
      ...(ofPurchase || !ofSale ? { bought: amount(said.purchase_price) } : {}),
    };
  };
  const farm = isNew && !saleChanged ? null : version(farms, farmsSale);
  return { mine: version(row, row), farm: farm && saleChanged ? { ...farm, soldOn: row.sale_date } : farm };
}

// Both sides of an entry of the money. The day of a cost is that of what it was paid for.
async function entriesOf(
  db: DatabaseCalls,
  id: string,
  days: { day: string | null; farmDay: string | null },
): Promise<Pick<Conflict, "mine" | "farm" | "reason">> {
  type Entry = ServerRow & { local_changes: string | null; local_error: string | null };
  const row = await db.first<Entry>("select * from finance_entries where id = ?", [id]);
  if (!row) return {};
  const isLinked = [row.health_record_id, row.upkeep_record_id, row.upkeep_item_id].some((link) => link !== null);
  const version = async (said: ServerRow, day: string | null): Promise<Version> => {
    if (said.deleted_at !== null && settledBy(said) === null) {
      return { isRemoved: true };
    }
    const sheep = await db.first<{ tag_number: string }>("select tag_number from sheep where id = ?", [said.sheep_id]);
    return {
      ...(settledBy(said) === null ? {} : { answer: said.deleted_at !== null ? "givenBack" : said.sale_terms_id === null ? "income" : "sale" }),
      amount: Number(said.amount),
      ...(settledBy(said) === null && said.sale_terms_id === null ? { category: String(said.category) } : {}),
      day,
      ...(isLinked ? {} : { sheep: sheep?.tag_number ?? null, species: said.species as string | null }),
      notes: said.notes as string | null,
    };
  };
  // An answer that was refused as a new one: the farm may have another one to the same payment.
  const other =
    row.updated_at === null && settledBy(row) !== null
      ? await db.first<ServerRow>("select * from finance_entries where replaces_id = ? and id <> ? and updated_at is not null", [settledBy(row), id])
      : null;
  const farms = row.updated_at === null ? other : { ...row, ...readChanges(row.local_changes, syncedTables.finance_entries) };
  const reason = paymentReasons.find((one) => row.local_error?.includes(`"code":"${one}"`));
  return {
    mine: await version(row, days.day),
    farm: farms && (await version(farms, other ? (other.entered_on as string | null) : days.farmDay)),
    ...(reason ? { reason } : {}),
  };
}

// The conflict is still the one the person saw.
async function stillThere(tx: DatabaseCalls, farm: string, conflict: Conflict) {
  const owner = await tx.first(
    `select 1 from farm_members where farm_id=? and role='owner' and deleted_at is null
    and user_id=(select value from local_meta where key='account')`,
    [farm],
  );
  const current = await reviewConflict(tx, farm, !!owner, { only: [conflict.id] });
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

// Keeps an amount of this phone where another phone wrote one too: it is sent
// again, for the version of the farm that the person has seen beside it.
export async function keepAmount(db: LocalDatabase, farm: string, conflict: Conflict) {
  return db.inOneTransaction(async (tx) => {
    const current = await stillThere(tx, farm, conflict);
    if (!current?.choice) return false;
    const { id } = current;
    if (current.type === "price") await tryAgainIn(tx, "sheep_prices", { sheep_id: id });
    else if (current.type === "feed") await tryAgainIn(tx, "feed_purchase_costs", { movement_id: id });
    else if (current.type === "entry") await tryAgainIn(tx, "finance_entries", { id });
    else return false;
    return true;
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
        sale_terms=case when ${archived} then null when json_type(local_changes,'$.sale_terms') is null then sale_terms
          else json_extract(local_changes,'$.sale_terms') end,
        local_state=case when json_extract(local_changes,'$.purchase_price') is not null then 'refused' else 'pending' end,
        local_error=case when json_extract(local_changes,'$.purchase_price') is not null then '{"code":"conflict"}' end,
        local_revision=local_revision+1,
        local_changes=case when updated_at is null then null when ${archived} then local_changes
          else json_remove(local_changes,'$.sale_price','$.sale_id','$.sale_terms') end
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
    if (type === "entry") return dropChangesIn(tx, "finance_entries", { id });
    return type === "check" && dropCheckIn(tx, id);
  });
}
