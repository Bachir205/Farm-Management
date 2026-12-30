// What a task to do once becomes when somebody makes it regular (see makeRegular): an entry of
// the upkeep, under an id that every phone works out for it (see regularId). It takes the place
// of the task, and the two are one decision: the farm has the entry once the task is gone, and
// one for each task (0037_made_regular_once.sql).
import type { DatabaseCalls, SqlValue } from "../db/local-database";

import { addRow, dropChangesIn } from "./local-changes.ts";

// The farm keeps the task, as somebody has begun it or done it: there is no entry either.
export const taskStays = "taskStays";

// Why the server does not take such an entry, in its own words.
export const refusedEntries: Record<string, string> = {
  "the task is still there": taskStays,
  "the task was made regular already": "madeTwice",
};

// Takes off the phone what was noted here of an entry that the farm never had. But the sheep
// that were washed for it were washed: each of them by itself, from then on.
export async function forgetNotedIn(transaction: DatabaseCalls, itemId: string): Promise<void> {
  for (const table of ["upkeep_records", "upkeep_item_animals"] as const) {
    const unsent = await transaction.all<{ id: string }>(`select id from ${table} where item_id = ? and updated_at is null`, [itemId]);
    for (const { id } of unsent) {
      await dropChangesIn(transaction, table, { id });
    }
  }
  const washes = await transaction.all<Record<string, SqlValue> & { id: string }>(
    "select id, farm_id, sheep_id, washed_on, notes, done_by, created_at, deleted_at from sheep_washes where item_id = ? and updated_at is null",
    [itemId],
  );
  for (const wash of washes) {
    await dropChangesIn(transaction, "sheep_washes", { id: wash.id });
    await addRow(transaction, "sheep_washes", { ...wash, item_id: null });
  }
}

// Takes an entry off the phone whose task the farm keeps. The person is asked about the task
// alone. False when they have noted what it cost by then: that is theirs to give up.
export async function forgetEntryIn(transaction: DatabaseCalls, itemId: string): Promise<boolean> {
  const cost = await transaction.first(
    `select 1 as found from finance_entries where updated_at is null and deleted_at is null
       and (upkeep_item_id = ? or upkeep_record_id in (select id from upkeep_records where item_id = ?))`,
    [itemId, itemId],
  );
  if (cost) {
    return false;
  }
  await forgetNotedIn(transaction, itemId);
  return dropChangesIn(transaction, "upkeep_items", { id: itemId });
}
