// What something cost: a treatment, a service, a repair, a purchase of fuel, a
// tool. It is a row of the money of the farm (finance_entries) under the id of
// that very thing, so that two phones of the owner that both set it make one row.
// Only the owner of the farm says it, and only the owner's phone holds it: the
// forms of the health and of the upkeep write it here, in the same transaction as
// the rest. What the feed cost has a table of its own (see feed-records.ts). Like
// every "...-records.ts" file, this one is run by the tests in Node.
import type { DatabaseCalls } from "@/lib/db/local-database";

import { ownsFarm } from "../../../lib/db/account.ts";
import { dayFromParts, partsOfDay } from "../../../lib/calendar-date.ts";
import { addRow, changeRowIn, ownAnswers } from "../../../lib/sync/local-changes.ts";
import { highestCost } from "../feed/feed-records.ts";

// The column that names what was paid for.
const nameOf = { sheep_health_records: "health_record_id", upkeep_records: "upkeep_record_id", upkeep_items: "upkeep_item_id" } as const;

// What a form says of a cost. No amount: the cost is not known, or no longer
// said. Nothing at all (0) is an amount: the owner is not asked again. A tool has
// the day it was bought beside it: anything else has its own day.
export type Cost = { amount: number | null; boughtOn?: string };

// One thing that was paid for.
export type PaidFor = { table: keyof typeof nameOf; id: string; farmId: string };

// What the farm spent on it, by the words of the app.
export type CostCategory = "care" | "equipment" | "fuel";

export function checkedCost(cost: Cost | undefined, needsDay = false): void {
  if (!cost || cost.amount === null) {
    return;
  }
  if (!Number.isInteger(cost.amount) || cost.amount < 0 || cost.amount > highestCost) {
    throw new Error(`A cost is a whole number of the farm's money, up to ${highestCost}.`);
  }
  if (needsDay !== (cost.boughtOn !== undefined) || (cost.boughtOn !== undefined && dayFromParts(partsOfDay(cost.boughtOn)) !== cost.boughtOn)) {
    throw new Error("The price of a tool has the day it was bought, and no other cost has a day.");
  }
}

// What the phone has of a cost. No row on a worker's phone: money is never sent there.
export async function readCost(calls: Pick<DatabaseCalls, "first">, id: string): Promise<Cost | null> {
  const row = await calls.first<{ amount: number; entered_on: string | null }>(
    "select amount, entered_on from finance_entries where id = ? and deleted_at is null",
    [id],
  );
  return row && { amount: row.amount, ...(row.entered_on === null ? {} : { boughtOn: row.entered_on }) };
}

const columnsOf = (cost: Cost | null | undefined) => ({ amount: cost?.amount ?? null, entered_on: cost?.amount == null ? null : (cost.boughtOn ?? null) });

// The columns of a cost that the person changed in a form that was opened with
// `opened` (see ownAnswers): none when they left it alone, or when the form says
// nothing of it, and null when another phone changed it in the meantime. An
// amount and its day are one answer.
export async function ownCost(transaction: DatabaseCalls, id: string, typed: Cost | undefined, opened: Cost | null | undefined): Promise<Cost | "same" | null> {
  if (typed === undefined) {
    return "same";
  }
  const mine = ownAnswers(columnsOf(await readCost(transaction, id)), opened === undefined ? undefined : columnsOf(opened), columnsOf(typed), [
    ["amount", "entered_on"],
  ]);
  return mine === null ? null : Object.keys(mine).length === 0 ? "same" : typed;
}

// Writes what something cost: in its row when it has one, in a new row
// otherwise. No amount takes the row away, marked as deleted, and nothing is
// made to hold none.
export async function writeCost(
  transaction: DatabaseCalls,
  { table, id, farmId }: PaidFor,
  category: CostCategory,
  cost: Cost | "same" | undefined,
  at: string,
): Promise<void> {
  if (cost === undefined || cost === "same" || !(await ownsFarm(transaction, farmId))) {
    return;
  }
  const { amount, boughtOn = null } = cost;
  if ((await transaction.first("select 1 as found from finance_entries where id = ?", [id])) !== null) {
    await changeRowIn(
      transaction,
      "finance_entries",
      { id },
      amount === null ? { deleted_at: at } : { amount, category, entered_on: boughtOn, deleted_at: null },
    );
  } else if (amount !== null) {
    await addRow(transaction, "finance_entries", {
      id,
      farm_id: farmId,
      kind: "expense",
      category,
      amount,
      entered_on: boughtOn,
      species: null,
      sheep_id: null,
      health_record_id: null,
      upkeep_record_id: null,
      upkeep_item_id: null,
      sale_terms_id: null,
      notes: null,
      [nameOf[table]]: id,
      created_at: at,
      deleted_at: null,
    });
  }
}
