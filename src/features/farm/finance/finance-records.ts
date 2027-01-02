// The money of a farm, for its owner: what it spends and what it gets. Most of
// it is entered elsewhere and counts by itself: what an animal cost and was sold
// for, what the feed, a treatment, a tool, a service, a repair or a purchase of
// fuel cost. The rest is typed here. A line of money is never stored: it is
// worked out from those rows, here and nowhere else, so that a month, a year and
// an animal always say the same. Money counts on the day it was paid or received:
// what a buyer still owes is not an income yet.
//
// What counts is what the farm has (see farmsRows): what waits to be sent counts at
// once, and where the server refused what this phone said, its own version stands
// until the owner has settled it. An entry that it refused as a new one is shown to
// be put right, and counts nowhere.
//
// Only the owner's phone holds any of this (see tables.ts): on a worker's phone
// everything here is empty. Like every "...-records.ts" file, this one is run by
// the tests in Node on a real SQLite: it imports types with "import type", and
// values from files named by their path with the ".ts" at the end.
import type { DatabaseCalls, LocalDatabase } from "@/lib/db/local-database";

import { dayAfter, dayFromParts, partsOfDay, shiftMonth } from "../../../lib/calendar-date.ts";
import { belongsTo, ownsFarm } from "../../../lib/db/account.ts";
import { answerId } from "../../../lib/db/shared-ids.ts";
import { farmsRows, refusedNewRows } from "../../../lib/sync/farms-rows.ts";
import { addRow, changeRowIn, dropChanges, ownAnswers, tryAgainIn } from "../../../lib/sync/local-changes.ts";
import { isApart } from "../../../lib/sync/payments.ts";
import type { SheepSex, SheepStatus } from "../../sheep/sheep-records";
import { standingPayments, termsIn, termsOf } from "../../sheep/sale-terms.ts";
import { toHundredths } from "../feed/feed-quantities.ts";
import { highestCost, type FeedFilter, type FeedSpecies } from "../feed/feed-records.ts";

// The tables the money depends on: read it again when one of them changes.
export const financeTables = [
  "finance_entries",
  "sheep",
  "sheep_prices",
  "sheep_health_records",
  "feed_items",
  "feed_movements",
  "feed_purchase_costs",
  "upkeep_items",
  "upkeep_records",
] as const;

export type MoneyKind = "expense" | "income";

// What an entry that the owner types can be for. The animals that are bought and
// sold are not among them: they count from their own pages.
export const entryCategories = {
  expense: ["feed", "care", "equipment", "fuel", "wages", "transport", "rent", "other"],
  income: ["milk", "manure", "mating", "other"],
} as const;
export type Category = "animals" | (typeof entryCategories)[MoneyKind][number];

// The category under which an amount is counted. One that a later version of the
// app knows, and this one does not, is among the others.
export const categoryOf = (kind: MoneyKind, category: string): Category =>
  category === "animals" || (entryCategories[kind] as readonly string[]).includes(category) ? (category as Category) : "other";

// The limits the forms hold to. The server has the same rules.
export const highestAmount = highestCost;
export const longestEntryNotes = 1000;

// An animal as the lines name it.
export type SheepName = { id: string; tag: string; name: string | null };

// Where a line of money comes from, which says what opens it:
//   entry    typed here
//   bought   what an animal cost
//   sold     what was received on the day an animal was sold
//   payment  what its buyer paid after that day
//   feed     a purchase of feed
//   care     a vaccination, a treatment, a deworming or a visit of the vet
//   upkeep   a service or a repair of a tool
//   supply   a purchase of fuel, oil or another supply
//   tool     what a tool cost
export type MoneySource = "entry" | "bought" | "sold" | "payment" | "feed" | "care" | "upkeep" | "supply" | "tool";

export type MoneyLine = {
  source: MoneySource;
  // The row it comes from: the animal for what it cost and was sold for, else the record itself.
  id: string;
  kind: MoneyKind;
  category: Category;
  amount: number;
  // In the server's words ("2026-12-14").
  day: string;
  // The moment it was noted: of one day, the last one comes first.
  at: string;
  // Which animals it is for. Null is the whole farm.
  species: FeedSpecies | null;
  sheep: SheepName | null;
  // What was paid for, when it has a name: the treatment, the feed, the tool.
  what: string | null;
  notes: string | null;
  // The server refused what this phone said of this entry: the line says what the farm has.
  refused: boolean;
  // The farm has no such entry: the line is there to be put right, and counts nowhere.
  uncounted?: true;
};

// A stretch of days: from the first one until the day before `to`.
export type Period = { from: string; to: string };

const twoDigits = (value: number) => String(value).padStart(2, "0");
const monthText = ({ year, month }: { year: number; month: number }) => `${year}-${twoDigits(month)}`;

// A month is written as the first part of its days: "2026-12".
export const monthOf = (day: string) => day.slice(0, 7);
export function monthBeside(month: string, months: number): string {
  const [year, number] = month.split("-").map(Number);
  return monthText(shiftMonth(year, number, months));
}
export const periodOfMonth = (month: string): Period => ({ from: `${month}-01`, to: `${monthBeside(month, 1)}-01` });
// The amounts of a month are looked at, written "2026-12", or those of a year, "2026".
export const isYear = (period: string) => period.length === 4;
export const daysOf = (period: string): Period => (isYear(period) ? { from: `${period}-01-01`, to: `${Number(period) + 1}-01-01` } : periodOfMonth(period));
// All that the farm ever spent and got: days are texts, and none comes after this sign.
export const allDays: Period = { from: "", to: "~" };

const speciesOf = (species: string | null): FeedSpecies | null => (species === "sheep" || species === "poultry" ? species : null);

type NamedRow = { sheep_id: string | null; tag_number: string | null; name: string | null };
const sheepOf = (row: NamedRow): SheepName | null =>
  row.sheep_id === null || row.tag_number === null ? null : { id: row.sheep_id, tag: row.tag_number, name: row.name };
const itsName = "s.id as sheep_id, s.tag_number, s.name";

// --- The sales ------------------------------------------------------------------------

export type Payment = { id: string; amount: number; day: string; at: string; notes: string | null; refused: boolean; uncounted?: true };

// An animal that was sold and is still said to be.
export type Sale = {
  sheep: SheepName;
  day: string;
  at: string;
  // What it was sold for. Null when nobody has said it.
  price: number | null;
  // What was received on the day of the sale: the whole price, unless the owner said otherwise.
  received: number;
  // What the owner said when not everything was paid: what the payments point to, and who owes the rest.
  termsId: string | null;
  buyer: string | null;
  // The day by which the rest is to be paid, when they have agreed on one.
  due?: string;
  // What was paid since, the first payment first, and what the farm would not take of it.
  payments: Payment[];
  refusedPayments?: Payment[];
  // What the buyer still owes. Less than 0 when more than the price was paid.
  owed: number;
  // What was said of who owes is about another sale of this animal, and counts for nothing.
  outdated: boolean;
};

// A payment whose sale is gone: it was taken back, or another one has taken its place.
// `isChecking` as long as this phone has not read the sales since the payment came: the
// sale may only not be here yet (see payments.ts). Nobody is asked what it was before that.
export type LoosePayment = Payment & { sheep: SheepName; currentTerms: string | null; isChecking?: true };

type PaymentRow = NamedRow & {
  id: string;
  sale_terms_id: string;
  amount: number;
  day: string;
  at: string;
  notes: string | null;
  local_state: string;
  to_check: number;
};

// Every sale of the farm, the first one first, and the payments that belong to none of them.
export async function readSales(calls: Pick<DatabaseCalls, "all">, farmId: string): Promise<{ sales: Sale[]; loose: LoosePayment[] }> {
  const rows = await calls.all<
    NamedRow & {
      sheep_id: string;
      tag_number: string;
      day: string | null;
      at: string;
      sale_id: string | null;
      sale_price: number | null;
      sale_terms: string | null;
    }
  >(
    `select ${itsName}, s.sale_date as day, coalesce(p.created_at, s.created_at) as at, s.sale_id,
       case when p.sale_id is s.sale_id then p.sale_price end as sale_price, p.sale_terms
     from ${farmsRows("sheep")} s left join ${farmsRows("sheep_prices")} p on p.sheep_id = s.id and p.deleted_at is null
     where s.farm_id = ? and s.deleted_at is null and s.status = 'sold'
     order by s.sale_date, at, s.id`,
    [farmId],
  );
  const paymentsIn = (source: string) =>
    calls.all<PaymentRow>(
      `select f.id, f.sale_terms_id, f.amount, f.entered_on as day, f.created_at as at, f.notes, f.local_state, ${itsName},
         exists (select 1 from payments_to_check c where c.id = f.id) or ${isApart("f.sheep_id")} as to_check
       from ${source} f join sheep s on s.id = f.sheep_id
       where f.farm_id = ? and f.sale_terms_id is not null and f.deleted_at is null
       order by f.entered_on, f.created_at, f.id`,
      [farmId],
    );
  const paid = await paymentsIn(standingPayments);
  const refused = await paymentsIn(refusedNewRows("finance_entries"));
  const paymentOf = ({ id, amount, day, at, notes, local_state }: PaymentRow): Payment => ({ id, amount, day, at, notes, refused: local_state === "refused" });

  const sales = rows.map((row): Sale => {
    const terms = termsOf(row);
    const payments = terms ? paid.filter((payment) => payment.sale_terms_id === terms.id).map(paymentOf) : [];
    const refusedPayments = refused
      .filter((payment) => terms !== null && payment.sale_terms_id === terms.id)
      .map((payment): Payment => ({ ...paymentOf(payment), uncounted: true }));
    const received = terms ? terms.received : (row.sale_price ?? 0);
    return {
      sheep: { id: row.sheep_id, tag: row.tag_number, name: row.name },
      day: row.day ?? "",
      at: row.at,
      price: row.sale_price,
      received,
      termsId: terms?.id ?? null,
      buyer: terms?.buyer ?? null,
      ...(terms?.due ? { due: terms.due } : {}),
      payments,
      ...(refusedPayments.length > 0 ? { refusedPayments } : {}),
      owed: terms ? toHundredths((row.sale_price ?? 0) - received - payments.reduce((sum, payment) => sum + payment.amount, 0)) : 0,
      outdated: terms === null && row.sale_price !== null && termsIn(row.sale_terms) !== null,
    };
  });
  const standing = new Set(sales.map((sale) => sale.termsId));
  const loose = paid
    .filter((payment) => !standing.has(payment.sale_terms_id))
    .map((row): LoosePayment => ({
      ...paymentOf(row),
      sheep: { id: row.sheep_id ?? "", tag: row.tag_number ?? "", name: row.name },
      currentTerms: sales.find((sale) => sale.sheep.id === row.sheep_id)?.termsId ?? null,
      ...(row.to_check ? { isChecking: true } : {}),
    }));
  return { sales, loose };
}

// Those who still owe something, each with their sales, the oldest one first. Whoever agreed on a
// day comes first, by that day: what is late or due today is on top. The others follow, by their
// oldest sale. A name is one buyer whatever its capitals. A buyer who was not named is one for each sale.
export type Debt = { key: string; buyer: string | null; owed: number; sales: Sale[] };
export const saleKey = (sale: Pick<Sale, "buyer" | "sheep">): string => (sale.buyer === null ? `#${sale.sheep.id}` : sale.buyer.trim().toLocaleLowerCase());

export function debtsOf(sales: readonly Sale[]): Debt[] {
  const debts = new Map<string, Debt>();
  for (const sale of sales) {
    if (sale.owed <= 0) {
      continue;
    }
    const key = saleKey(sale);
    const debt = debts.get(key) ?? { key, buyer: sale.buyer, owed: 0, sales: [] };
    debt.owed = toHundredths(debt.owed + sale.owed);
    debt.sales.push(sale);
    debts.set(key, debt);
  }
  const firstDue = (debt: Debt) => debt.sales.flatMap(({ due }) => due ?? []).sort(inOrder)[0] ?? allDays.to;
  return [...debts.values()].sort((one, other) => inOrder(firstDue(one), firstDue(other)));
}

export const owedInAll = (sales: readonly Sale[]) => toHundredths(sales.reduce((sum, sale) => sum + Math.max(sale.owed, 0), 0));

// Where nobody agreed on a day, it is suggested to ask a month after the sale. That is no day on
// which anything is due, and none of it is ever late.
const followUpDays = 30;
export const followUpOn = ({ day }: Pick<Sale, "day">): string => dayAfter(day, followUpDays) ?? day;

// What is left of these sales, by the day that was agreed on for each: never the first day
// beside all of it. The server tells of it by the same sums (private.money_owed).
export type Balance = {
  // What was to be paid before today, the first of its days, and how many days that is. Of
  // several, the first one is not the day of all of it.
  late: number;
  since: string | null;
  lateDays: number;
  today: number;
  // What is still to come, one line for a day, the first one first.
  coming: { day: string; amount: number }[];
  // What nobody agreed on a day for, and from which day on it is suggested to ask.
  undated: number;
  followUp: string | null;
  total: number;
};

export function balanceOf(sales: readonly Sale[], today: string): Balance {
  const left = sales.filter((sale) => sale.owed > 0);
  const byDay = new Map<string, number>();
  for (const { due, owed } of left) {
    if (due !== undefined) byDay.set(due, toHundredths((byDay.get(due) ?? 0) + owed));
  }
  const days = [...byDay.entries()].map(([day, amount]) => ({ day, amount })).sort((one, other) => inOrder(one.day, other.day));
  const late = days.filter(({ day }) => day < today);
  const undated = left.filter((sale) => sale.due === undefined);
  return {
    late: toHundredths(late.reduce((sum, { amount }) => sum + amount, 0)),
    since: late[0]?.day ?? null,
    lateDays: late.length,
    today: byDay.get(today) ?? 0,
    coming: days.filter(({ day }) => day > today),
    undated: owedInAll(undated),
    followUp: undated.map(followUpOn).sort(inOrder)[0] ?? null,
    total: owedInAll(left),
  };
}

// What one amount pays of these sales: the oldest first, each up to what is owed of it.
export function shareOut(amount: number, sales: readonly Sale[]): { sale: Sale; amount: number }[] {
  const shares: { sale: Sale; amount: number }[] = [];
  let left = amount;
  for (const sale of sales) {
    const share = Math.min(left, Math.max(sale.owed, 0));
    if (share > 0) {
      shares.push({ sale, amount: share });
      left = toHundredths(left - share);
    }
  }
  return shares;
}

// --- The lines ------------------------------------------------------------------------

// Days, moments and ids are in the order of their signs. The phone's own way of
// comparing words takes it many times longer, and a farm has thousands of lines.
const inOrder = (one: string, other: string) => (one < other ? -1 : one > other ? 1 : 0);

// The animals as the farm has them, and as this phone says of one that the farm does not have.
const named = farmsRows("sheep", { table: "sheep", by: "id" });

// Every line of money of these days, the last one first.
export async function readMoney(calls: Pick<DatabaseCalls, "all">, farmId: string, { from, to }: Period): Promise<MoneyLine[]> {
  type Row = NamedRow & { id: string; amount: number; day: string; at: string; what: string | null; species: string | null; local_state: string };
  const inPeriod = (day: string) => `${day} >= ? and ${day} < ?`;
  const lineOf = (row: Row, source: MoneySource, kind: MoneyKind, category: Category, notes: string | null = null): MoneyLine => ({
    source,
    id: row.id,
    kind,
    category,
    amount: row.amount,
    day: row.day,
    at: row.at,
    species: row.sheep_id === null ? speciesOf(row.species) : "sheep",
    sheep: sheepOf(row),
    what: row.what,
    notes,
    refused: row.local_state === "refused",
  });

  // The rows of an amount, with those of what it was paid for: `money` and `of` say where each comes from.
  const linesIn = async (money: (table: MoneyTable) => string, of: (table: PaidFor) => string): Promise<MoneyLine[]> => {
    const rowsOf = <More extends object>(sql: string) => calls.all<Row & More>(sql, [farmId, from, to]);
    const entries = await rowsOf<{ kind: string; category: string; notes: string | null }>(
      `select f.id, f.amount, f.entered_on as day, f.created_at as at, null as what, f.species, f.local_state, f.kind, f.category, f.notes, ${itsName}
       from ${money("finance_entries")} f left join ${named} s on s.id = f.sheep_id
       where f.farm_id = ? and ${inPeriod("f.entered_on")} and f.deleted_at is null and f.sale_terms_id is null and f.upkeep_item_id is null`,
    );
    const tools = await rowsOf<{ category: string }>(
      `select f.id, f.amount, f.entered_on as day, f.created_at as at, i.name as what, i.species, f.local_state, f.category, null as sheep_id, null as tag_number, null as name
       from ${money("finance_entries")} f join ${of("upkeep_items")} i on i.id = f.upkeep_item_id
       where f.farm_id = ? and ${inPeriod("f.entered_on")} and f.deleted_at is null and i.deleted_at is null`,
    );
    const care = await rowsOf<{ category: string }>(
      `select f.id, f.amount, h.recorded_on as day, f.created_at as at, h.title as what, null as species, f.local_state, f.category, ${itsName}
       from ${money("finance_entries")} f join ${of("sheep_health_records")} h on h.id = f.health_record_id join ${of("sheep")} s on s.id = h.sheep_id
       where f.farm_id = ? and ${inPeriod("h.recorded_on")} and f.deleted_at is null and s.deleted_at is null and h.deleted_at is null`,
    );
    const upkeep = await rowsOf<{ category: string; act: string }>(
      `select f.id, f.amount, r.done_on as day, f.created_at as at, i.name as what, i.species, f.local_state, f.category, r.kind as act,
         null as sheep_id, null as tag_number, null as name
       from ${money("finance_entries")} f join ${of("upkeep_records")} r on r.id = f.upkeep_record_id join ${of("upkeep_items")} i on i.id = r.item_id
       where f.farm_id = ? and ${inPeriod("r.done_on")} and f.deleted_at is null and r.deleted_at is null and i.deleted_at is null`,
    );
    const feed = await rowsOf(
      `select m.id, c.total_cost as amount, m.recorded_on as day, c.created_at as at, i.name as what, i.species, c.local_state,
         null as sheep_id, null as tag_number, null as name
       from ${money("feed_purchase_costs")} c join ${of("feed_movements")} m on m.id = c.movement_id join ${of("feed_items")} i on i.id = m.feed_item_id
       where c.farm_id = ? and ${inPeriod("m.recorded_on")} and c.deleted_at is null and m.deleted_at is null and m.kind = 'purchase' and i.deleted_at is null`,
    );
    const bought = await rowsOf(
      `select s.id, p.purchase_price as amount, s.purchase_date as day, p.created_at as at, null as what, 'sheep' as species, p.local_state, ${itsName}
       from ${of("sheep")} s join ${money("sheep_prices")} p on p.sheep_id = s.id
       where s.farm_id = ? and ${inPeriod("s.purchase_date")} and s.deleted_at is null and p.deleted_at is null and p.purchase_price is not null`,
    );
    return [
      ...entries.map((row) => {
        const kind = row.kind === "income" ? "income" : "expense";
        return lineOf(row, "entry", kind, categoryOf(kind, row.category), row.notes);
      }),
      ...tools.map((row) => lineOf(row, "tool", "expense", categoryOf("expense", row.category))),
      ...care.map((row) => lineOf(row, "care", "expense", categoryOf("expense", row.category))),
      ...upkeep.map((row) => lineOf(row, row.act === "purchase" ? "supply" : "upkeep", "expense", categoryOf("expense", row.category))),
      ...feed.map((row) => lineOf(row, "feed", "expense", "feed")),
      ...bought.map((row) => lineOf(row, "bought", "expense", "animals")),
    ];
  };
  const counted = await linesIn(farmsRows, farmsRows);
  // An amount that the farm does not have, as it refused it, or the very thing it was paid for.
  const isCounted = new Set(counted.map((line) => `${line.source} ${line.id}`));
  const others = (
    await linesIn(
      (table) => `(select * from ${table} where local_state <> 'synced' and updated_at is null)`,
      (table) => table,
    )
  ).filter((line) => !isCounted.has(`${line.source} ${line.id}`));

  const { sales } = await readSales(calls, farmId);
  const inside = (day: string) => day >= from && day < to;
  const lines: MoneyLine[] = [
    ...counted,
    ...others.map((line): MoneyLine => ({ ...line, refused: true, uncounted: true })),
    ...sales.flatMap((sale) => {
      const received = (source: "sold" | "payment", payment: Payment): MoneyLine => ({
        ...{ source, ...payment },
        kind: "income",
        category: "animals",
        species: "sheep",
        sheep: sale.sheep,
        what: sale.buyer,
      });
      return [
        ...(sale.price !== null && inside(sale.day)
          ? [received("sold", { id: sale.sheep.id, amount: sale.received, day: sale.day, at: sale.at, notes: null, refused: false })]
          : []),
        ...[...sale.payments, ...(sale.refusedPayments ?? [])].filter((payment) => inside(payment.day)).map((payment) => received("payment", payment)),
      ];
    }),
  ];
  return lines.filter((line) => line.amount !== 0).sort((one, other) => inOrder(other.day, one.day) || inOrder(other.at, one.at) || inOrder(other.id, one.id));
}
type MoneyTable = "finance_entries" | "feed_purchase_costs" | "sheep_prices";
type PaidFor = "sheep" | "sheep_health_records" | "upkeep_items" | "upkeep_records" | "feed_movements" | "feed_items";

// The lines a screen shows under one choice of species. What is for the whole
// farm is of no species: it counts under "All" alone, and the screen says so.
export const linesFor = (lines: readonly MoneyLine[], filter: FeedFilter) => lines.filter((line) => filter === "all" || line.species === filter);
export const linesOfTheFarm = (lines: readonly MoneyLine[]) => lines.filter((line) => line.species === null);

export type Totals = { income: number; expenses: number; result: number };

export function totalsOf(lines: readonly MoneyLine[]): Totals {
  const sumOf = (kind: MoneyKind) => toHundredths(lines.reduce((sum, line) => sum + (line.kind === kind && !line.uncounted ? line.amount : 0), 0));
  const income = sumOf("income");
  const expenses = sumOf("expense");
  return { income, expenses, result: toHundredths(income - expenses) };
}

// Where the money came from, or where it went: the largest amount first.
export function byCategory(lines: readonly MoneyLine[], kind: MoneyKind): { category: Category; amount: number; count: number }[] {
  const sums = new Map<Category, { category: Category; amount: number; count: number }>();
  for (const line of lines) {
    if (line.kind === kind && !line.uncounted) {
      const sum = sums.get(line.category) ?? { category: line.category, amount: 0, count: 0 };
      sums.set(line.category, { ...sum, amount: toHundredths(sum.amount + line.amount), count: sum.count + 1 });
    }
  }
  return [...sums.values()].sort((one, other) => other.amount - one.amount || one.category.localeCompare(other.category));
}

export type MonthTotals = Totals & { month: string };

// Each month of a year until `last`, the last one first.
export function byMonth(lines: readonly MoneyLine[], year: number, last: string): MonthTotals[] {
  return Array.from({ length: 12 }, (_, index) => monthText({ year, month: 12 - index }))
    .filter((month) => month <= last)
    .map((month) => ({ month, ...totalsOf(lines.filter((line) => monthOf(line.day) === month)) }));
}

// The first month with any money or, among what is `missing`, with an amount that nobody
// has said yet. That of `today` without either: there is nothing to see before it.
export const firstMonthOf = (lines: readonly MoneyLine[], today: string, missing: readonly Missing[] = []) =>
  monthOf(missing.reduce((first, one) => ("day" in one && one.day < first ? one.day : first), lines.at(-1)?.day ?? today));

// --- What is missing --------------------------------------------------------------------

// What keeps the money of the farm from being whole, for the owner to complete:
//   feed, supply  a purchase that has no cost: a worker noted it, most often
//   bought, sold  an animal that was bought or sold, without its price
//   noDay         a price that is in no month: the day it was bought is not noted
//   outdated      who still owes was said of another sale of this animal
//   payment       what a buyer paid for a sale that was taken back
//   overpaid      more than the price was paid: one payment may have been noted twice
export type Missing =
  | { type: "feed" | "supply"; id: string; what: string; day: string }
  | { type: "bought" | "sold" | "outdated"; sheep: SheepName; day: string }
  | { type: "noDay" | "overpaid"; sheep: SheepName; amount: number }
  | { type: "payment"; sheep: SheepName; payment: LoosePayment };

// What is missing of these days, and what is of no day at all.
export async function readMissing(calls: Pick<DatabaseCalls, "all">, farmId: string, { from, to }: Period): Promise<Missing[]> {
  const purchases = async (type: "feed" | "supply", sql: string) =>
    (await calls.all<{ id: string; what: string; day: string }>(sql, [farmId, from, to])).map((row): Missing => ({ type, ...row }));
  const feed = await purchases(
    "feed",
    `select m.id, i.name as what, m.recorded_on as day
     from ${farmsRows("feed_movements")} m join ${farmsRows("feed_items")} i on i.id = m.feed_item_id
       left join ${farmsRows("feed_purchase_costs")} c on c.movement_id = m.id and c.deleted_at is null
     where m.farm_id = ? and m.recorded_on >= ? and m.recorded_on < ? and m.kind = 'purchase' and m.counted_after is null and m.deleted_at is null and i.deleted_at is null
       and c.movement_id is null
     order by m.recorded_on desc, m.id`,
  );
  const supplies = await purchases(
    "supply",
    `select r.id, i.name as what, r.done_on as day
     from ${farmsRows("upkeep_records")} r join ${farmsRows("upkeep_items")} i on i.id = r.item_id
       left join ${farmsRows("finance_entries")} f on f.id = r.id and f.deleted_at is null
     where r.farm_id = ? and r.done_on >= ? and r.done_on < ? and r.kind = 'purchase' and r.counted_after is null and r.deleted_at is null and i.deleted_at is null and f.id is null
     order by r.done_on desc, r.id`,
  );
  const animals = await calls.all<NamedRow & { sheep_id: string; tag_number: string; day: string | null; price: number | null }>(
    `select ${itsName}, s.purchase_date as day, p.purchase_price as price
     from ${farmsRows("sheep")} s left join ${farmsRows("sheep_prices")} p on p.sheep_id = s.id and p.deleted_at is null
     where s.farm_id = ? and s.deleted_at is null
       and ((s.purchase_date >= ? and s.purchase_date < ? and p.purchase_price is null) or (s.purchase_date is null and p.purchase_price > 0))
     order by s.purchase_date desc, s.id`,
    [farmId, from, to],
  );
  const { sales, loose } = await readSales(calls, farmId);
  // The price of a sale that is still on its way here comes with it, like the payment that came first.
  const isComing = new Set(loose.filter((payment) => payment.isChecking).map((payment) => payment.sheep.id));
  const nameOf = (row: { sheep_id: string; tag_number: string; name: string | null }): SheepName => ({ id: row.sheep_id, tag: row.tag_number, name: row.name });
  return [
    ...loose.map((payment): Missing => ({ type: "payment", sheep: payment.sheep, payment })),
    ...sales.filter((sale) => sale.owed < 0).map((sale): Missing => ({ type: "overpaid", sheep: sale.sheep, amount: -sale.owed })),
    ...sales
      .filter((sale) => sale.day >= from && sale.day < to && (sale.price === null || sale.outdated) && !isComing.has(sale.sheep.id))
      .reverse()
      .map((sale): Missing => ({ type: sale.price === null ? "sold" : "outdated", sheep: sale.sheep, day: sale.day })),
    ...animals.map((row): Missing =>
      row.day === null ? { type: "noDay", sheep: nameOf(row), amount: row.price ?? 0 } : { type: "bought", sheep: nameOf(row), day: row.day },
    ),
    ...feed,
    ...supplies,
  ];
}

// --- By animal ------------------------------------------------------------------------

// What an animal cost and brought in, in all: the feed is not counted, as nobody
// knows what each one ate.
export type AnimalMoney = {
  sheep: SheepName;
  sex: SheepSex;
  status: SheepStatus;
  // The day it was sold or died.
  leftOn: string | null;
  // What it was sold for, the whole price, also what is still owed of it. Null when nobody has said it.
  sold: number | null;
  owed: number;
  // Null for an animal that was born on the farm, or whose price is not known.
  bought: number | null;
  // Its care, and what was typed for it.
  care: number;
  spent: number;
  got: number;
  // The price of its sale less what was noted of its costs: an estimate, as the feed is not in it,
  // and as not all of the price may be paid. For an animal of the flock, what it cost so far.
  result: number;
  // The prices that nobody has said, of a sale or of a purchase that there was: without them it is not whole.
  missing: ("sold" | "bought")[];
};

// The animals that cost or brought in something: those that left, the last one
// first, then those of the flock, by what they cost.
export async function readMoneyByAnimal(database: LocalDatabase, farmId: string): Promise<AnimalMoney[]> {
  const typed = (kind: MoneyKind) =>
    `(select coalesce(sum(f.amount), 0) from ${farmsRows("finance_entries")} f where f.sheep_id = s.id and f.kind = '${kind}' and f.sale_terms_id is null and f.deleted_at is null)`;
  const rows = await database.all<
    NamedRow & {
      sheep_id: string;
      tag_number: string;
      sex: string;
      status: string;
      sale_date: string | null;
      death_date: string | null;
      purchase_date: string | null;
      purchase_price: number | null;
      care: number;
      spent: number;
      got: number;
    }
  >(
    `select ${itsName}, s.sex, s.status, s.sale_date, s.death_date, s.purchase_date, p.purchase_price,
       (select coalesce(sum(f.amount), 0) from ${farmsRows("sheep_health_records")} h join ${farmsRows("finance_entries")} f on f.id = h.id
        where h.sheep_id = s.id and f.deleted_at is null and h.deleted_at is null) as care,
       ${typed("expense")} as spent, ${typed("income")} as got
     from ${farmsRows("sheep")} s left join ${farmsRows("sheep_prices")} p on p.sheep_id = s.id and p.deleted_at is null
     where s.farm_id = ? and s.deleted_at is null`,
    [farmId],
  );
  const { sales } = await readSales(database, farmId);
  const saleOf = new Map(sales.map((sale) => [sale.sheep.id, sale]));
  return rows
    .map((row): AnimalMoney => {
      const sale = saleOf.get(row.sheep_id);
      const status = row.status === "sold" ? "sold" : row.status === "dead" ? "dead" : "alive";
      return {
        sheep: { id: row.sheep_id, tag: row.tag_number, name: row.name },
        sex: row.sex === "male" ? "male" : "female",
        status,
        leftOn: status === "sold" ? row.sale_date : status === "dead" ? row.death_date : null,
        sold: sale?.price ?? null,
        owed: sale?.owed ?? 0,
        bought: row.purchase_price,
        care: toHundredths(row.care),
        spent: toHundredths(row.spent),
        got: toHundredths(row.got),
        result: toHundredths((sale?.price ?? 0) + row.got - (row.purchase_price ?? 0) - row.care - row.spent),
        missing: [
          ...(status === "sold" && (sale?.price ?? null) === null ? (["sold"] as const) : []),
          ...(row.purchase_date !== null && row.purchase_price === null ? (["bought"] as const) : []),
        ],
      };
    })
    .filter((animal) => animal.sold !== null || animal.bought || animal.care || animal.spent || animal.got)
    .sort(
      (one, other) =>
        Number(one.status === "alive") - Number(other.status === "alive") ||
        (other.leftOn ?? "").localeCompare(one.leftOn ?? "") ||
        one.result - other.result ||
        one.sheep.id.localeCompare(other.sheep.id),
    );
}

// --- Writing --------------------------------------------------------------------------

// notHere     the phone's database is no longer this person's, they do not own
//             this farm, or the phone has no such entry, animal or sale
// changed     another phone changed the same thing in the meantime
// tooMuch     a payment of more than what is still owed
// beforeSale  a payment from before the day of the sale
// checking    the sale of a payment may only not be here yet: the next sync says
export type FinanceResult = { ok: true } | { ok: false; error: "notHere" | "changed" | "tooMuch" | "beforeSale" | "checking" };
const notHere: FinanceResult = { ok: false, error: "notHere" };

// What the owner types of an entry.
export type EntryValues = {
  category: string;
  amount: number;
  // In the server's words, see dayFromParts.
  day: string;
  // What it is for: one animal, a species, or the whole farm when both are null.
  sheepId: string | null;
  species: FeedSpecies | null;
  notes: string | null;
};

const isCategory = /^[a-z][a-z_]{1,29}$/;

function checkedAmount(amount: number): number {
  if (!Number.isInteger(amount) || amount <= 0 || amount > highestAmount) {
    throw new Error(`An amount is a whole number of the farm's money, more than 0 and up to ${highestAmount}.`);
  }
  return amount;
}

function checkedDay(day: string): string {
  if (dayFromParts(partsOfDay(day)) !== day) {
    throw new Error("The day is not a day of the calendar, written as the server writes one.");
  }
  return day;
}

function checkedNotes(typed: string | null): string | null {
  const notes = typed?.trim() || null;
  if (notes !== null && [...notes].length > longestEntryNotes) {
    throw new Error(`The notes have at most ${longestEntryNotes} characters.`);
  }
  return notes;
}

// What the form checks first, in the columns of the table; the server has the same rules.
function columnsOf(values: EntryValues) {
  if (!isCategory.test(values.category)) {
    throw new Error("A category is a word of the app.");
  }
  return {
    category: values.category,
    amount: checkedAmount(values.amount),
    entered_on: checkedDay(values.day),
    species: values.sheepId === null ? values.species : "sheep",
    sheep_id: values.sheepId,
    notes: checkedNotes(values.notes),
  };
}

const isTheirs = async (calls: DatabaseCalls, farmId: string, userId: string) => (await belongsTo(calls, userId)) && (await ownsFarm(calls, farmId));
const isHere = async (calls: DatabaseCalls, farmId: string, sheepId: string | null) =>
  sheepId === null || (await calls.first("select 1 as found from sheep where id = ? and farm_id = ? and deleted_at is null", [sheepId, farmId])) !== null;

const noLinks = {
  ...{ sheep_id: null, species: null, health_record_id: null, upkeep_record_id: null, upkeep_item_id: null },
  ...{ sale_terms_id: null, replaces_id: null, notes: null },
};

export type NewEntry = EntryValues & {
  // Made on the phone, see newId.
  id: string;
  farmId: string;
  kind: MoneyKind;
  // Who enters it: nothing is written when the phone is no longer theirs.
  userId: string;
  // The moment by the phone's clock.
  at?: string;
};

// Enters an expense or an income, on the phone: it counts at once, with or
// without a connection, and the sync sends it when it can. It throws for what the
// screen checks first.
export async function createEntry(database: LocalDatabase, entry: NewEntry): Promise<FinanceResult> {
  const columns = columnsOf(entry);
  return database.inOneTransaction(async (transaction): Promise<FinanceResult> => {
    if (!(await isTheirs(transaction, entry.farmId, entry.userId)) || !(await isHere(transaction, entry.farmId, columns.sheep_id))) {
      return notHere;
    }
    await addRow(transaction, "finance_entries", {
      id: entry.id,
      farm_id: entry.farmId,
      kind: entry.kind,
      ...noLinks,
      ...columns,
      created_at: entry.at ?? new Date().toISOString(),
      deleted_at: null,
    });
    return { ok: true };
  });
}

// An entry as the form that corrects it shows it, with the animal it is for when the phone can name it.
export type Entry = EntryValues & { id: string; kind: MoneyKind; sheep: SheepName | null; termsId: string | null; refused: boolean };

export async function readEntry(database: LocalDatabase, farmId: string, id: string): Promise<Entry | null> {
  const row = await database.first<{
    id: string;
    kind: string;
    category: string;
    amount: number;
    entered_on: string;
    species: string | null;
    entry_sheep: string | null;
    sale_terms_id: string | null;
    notes: string | null;
    local_state: string;
    sheep_id: string | null;
    tag_number: string | null;
    name: string | null;
  }>(
    `select f.id, f.kind, f.category, f.amount, f.entered_on, f.species, f.sheep_id as entry_sheep, f.sale_terms_id, f.notes, f.local_state, ${itsName}
     from finance_entries f left join sheep s on s.id = f.sheep_id
     where f.id = ? and f.farm_id = ? and f.deleted_at is null
       and f.health_record_id is null and f.upkeep_record_id is null and f.upkeep_item_id is null`,
    [id, farmId],
  );
  return (
    row && {
      id: row.id,
      kind: row.kind === "income" ? "income" : "expense",
      category: row.category,
      amount: row.amount,
      day: row.entered_on,
      species: speciesOf(row.species),
      sheepId: row.entry_sheep,
      sheep: sheepOf(row),
      termsId: row.sale_terms_id,
      notes: row.notes,
      refused: row.local_state === "refused",
    }
  );
}

type EntryRow = Record<string, unknown> & { sheep_id: string | null; sale_terms_id: string | null; amount: number };
const entryRow = (calls: DatabaseCalls, farmId: string, id: string) =>
  calls.first<EntryRow>(
    "select category, amount, entered_on, species, sheep_id, notes, sale_terms_id from finance_entries where id = ? and farm_id = ? and deleted_at is null",
    [id, farmId],
  );

// Corrects an entry that was typed. One the server refused gets another try, also
// as it is. With `opened`, the entry as the form showed it, what the person left
// as it was is not written (see ownAnswers).
export async function correctEntry(
  database: LocalDatabase,
  farmId: string,
  id: string,
  { opened, ...typed }: EntryValues & { opened?: EntryValues },
): Promise<FinanceResult> {
  const columns = columnsOf(typed);
  return database.inOneTransaction(async (transaction): Promise<FinanceResult> => {
    const found = await entryRow(transaction, farmId, id);
    if (!found || found.sale_terms_id !== null || !(await ownsFarm(transaction, farmId))) {
      return notHere;
    }
    const mine = ownAnswers(found, opened && columnsOf(opened), columns, [["species", "sheep_id"]]);
    if (mine === null) {
      return { ok: false, error: "changed" };
    }
    if (mine.sheep_id && !(await isHere(transaction, farmId, mine.sheep_id))) {
      return notHere;
    }
    await changeRowIn(transaction, "finance_entries", { id }, mine);
    await tryAgainIn(transaction, "finance_entries", { id });
    return { ok: true };
  });
}

// Takes back an entry or a payment that was a mistake. It leaves the phone's
// screens at once, and those of the owner's other phones when the sync has sent
// it: the server keeps the row, marked as deleted. Of a payment whose sale was taken
// back this says what it was, as settlePayment does: the money was given back.
export async function removeEntry(database: LocalDatabase, farmId: string, id: string, at: string = new Date().toISOString()): Promise<FinanceResult> {
  return database.inOneTransaction(async (transaction): Promise<FinanceResult> => {
    const entry = await entryRow(transaction, farmId, id);
    if (!entry || !(await ownsFarm(transaction, farmId))) {
      return notHere;
    }
    if (entry.sale_terms_id !== null) {
      const { loose } = await readSales(transaction, farmId);
      const payment = loose.find((one) => one.id === id);
      if (payment) return answerFor(transaction, farmId, payment, { termsId: null, givenBack: true, at });
    }
    await changeRowIn(transaction, "finance_entries", { id }, { deleted_at: at });
    return { ok: true };
  });
}

// Gives up what the server has not accepted of an entry: it is again as the
// server has it, and one the server never had leaves the phone.
export const undoEntryChange = (database: LocalDatabase, id: string): Promise<boolean> => dropChanges(database, "finance_entries", { id });

// --- What a buyer pays later ---------------------------------------------------------------

// One amount that a buyer gives, for one sale or for several of theirs: each has
// its own row, under an id made on the phone.
export type NewPayment = {
  farmId: string;
  userId: string;
  shares: readonly { id: string; termsId: string; amount: number }[];
  day: string;
  notes: string | null;
  at?: string;
};

// What a payment has to be: of a sale that stands, not from before it, and not more than what is owed.
function problemWith(sale: Sale | undefined, amount: number, day: string, alreadyIn: number): FinanceResult | null {
  if (!sale) {
    return { ok: false, error: "changed" };
  }
  if (day < sale.day) {
    return { ok: false, error: "beforeSale" };
  }
  return amount > sale.owed + alreadyIn ? { ok: false, error: "tooMuch" } : null;
}

export async function recordPayment(database: LocalDatabase, payment: NewPayment): Promise<FinanceResult> {
  const day = checkedDay(payment.day);
  const notes = checkedNotes(payment.notes);
  payment.shares.forEach((share) => checkedAmount(share.amount));
  const at = payment.at ?? new Date().toISOString();

  return database.inOneTransaction(async (transaction): Promise<FinanceResult> => {
    if (!(await isTheirs(transaction, payment.farmId, payment.userId))) {
      return notHere;
    }
    const { sales } = await readSales(transaction, payment.farmId);
    const saleOf = (termsId: string) => sales.find((sale) => sale.termsId === termsId);
    for (const { termsId, amount } of payment.shares) {
      const problem = problemWith(saleOf(termsId), amount, day, 0);
      if (problem) return problem;
    }
    for (const { id, termsId, amount } of payment.shares) {
      await addRow(transaction, "finance_entries", {
        id,
        farm_id: payment.farmId,
        kind: "income",
        ...noLinks,
        category: "animals",
        amount,
        entered_on: day,
        species: "sheep",
        sheep_id: saleOf(termsId)?.sheep.id ?? null,
        sale_terms_id: termsId,
        notes,
        created_at: at,
        deleted_at: null,
      });
    }
    return { ok: true };
  });
}

export type PaymentValues = { amount: number; day: string; notes: string | null };

export async function correctPayment(
  database: LocalDatabase,
  farmId: string,
  id: string,
  { opened, ...typed }: PaymentValues & { opened?: PaymentValues },
): Promise<FinanceResult> {
  const columns = (values: PaymentValues) => ({ amount: checkedAmount(values.amount), entered_on: checkedDay(values.day), notes: checkedNotes(values.notes) });
  const wanted = columns(typed);
  return database.inOneTransaction(async (transaction): Promise<FinanceResult> => {
    const found = await entryRow(transaction, farmId, id);
    if (!found || found.sale_terms_id === null || !(await ownsFarm(transaction, farmId))) {
      return notHere;
    }
    const mine = ownAnswers(found, opened && columns(opened), wanted);
    if (mine === null) {
      return { ok: false, error: "changed" };
    }
    if (mine.amount !== undefined || mine.entered_on !== undefined) {
      const { sales } = await readSales(transaction, farmId);
      const sale = sales.find((one) => one.termsId === found.sale_terms_id);
      const problem = problemWith(sale, mine.amount ?? found.amount, mine.entered_on ?? wanted.entered_on, found.amount);
      if (problem) return problem;
    }
    await changeRowIn(transaction, "finance_entries", { id }, mine);
    await tryAgainIn(transaction, "finance_entries", { id });
    return { ok: true };
  });
}

// A payment whose sale is gone counts nowhere until the owner says what it is:
// another income of the farm, or for the sale the animal has now (`termsId`).
//
// What a row was paid for never changes: the answer is a row of its own, which names the
// payment it takes the place of. Every phone of the owner writes it under the same id, so
// that two of them who say the same have said it once, and two who do not are asked. The
// payment itself is not written on: it is hidden here by its answer (see standingPayments),
// and the farm puts it away in the moment it takes that (0032_payments_settled_once.sql).
export async function settlePayment(
  database: LocalDatabase,
  farmId: string,
  id: string,
  { termsId, at = new Date().toISOString() }: { termsId: string | null; at?: string },
): Promise<FinanceResult> {
  return database.inOneTransaction(async (transaction): Promise<FinanceResult> => {
    const { sales, loose } = await readSales(transaction, farmId);
    const payment = loose.find((one) => one.id === id);
    if (!payment || !(await ownsFarm(transaction, farmId))) {
      return notHere;
    }
    if (termsId !== null && !payment.isChecking) {
      const problem = problemWith(
        sales.find((sale) => sale.termsId === termsId && sale.sheep.id === payment.sheep.id),
        payment.amount,
        payment.day,
        0,
      );
      if (problem) return problem;
    }
    return answerFor(transaction, farmId, payment, { termsId, at });
  });
}

// Writes what a payment is whose sale was taken back. That the money was given back is an
// answer like the others, on a row that is deleted from the start: another phone that says
// something else of the same payment is then asked as well.
async function answerFor(
  transaction: DatabaseCalls,
  farmId: string,
  payment: LoosePayment,
  { termsId, givenBack = false, at }: { termsId: string | null; givenBack?: boolean; at: string },
): Promise<FinanceResult> {
  if (payment.isChecking) {
    return { ok: false, error: "checking" };
  }
  const id = answerId(payment.id);
  const answer = {
    category: termsId === null ? "other" : "animals",
    amount: payment.amount,
    entered_on: payment.day,
    species: "sheep",
    sheep_id: payment.sheep.id,
    sale_terms_id: termsId,
    notes: payment.notes,
    deleted_at: givenBack ? at : null,
  };
  // It was answered before, and then the payment was there again.
  if (await changeRowIn(transaction, "finance_entries", { id }, answer)) {
    await tryAgainIn(transaction, "finance_entries", { id });
    return { ok: true };
  }
  await addRow(transaction, "finance_entries", { id, farm_id: farmId, kind: "income", ...noLinks, ...answer, replaces_id: payment.id, created_at: at });
  return { ok: true };
}
