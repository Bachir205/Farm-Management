// What somebody plans from an entry of the upkeep: a cleaning or a service, for another day than
// the one on which it comes back by itself. It is a task like the others, that knows which entry
// it is of, which work, and its day: these say whether two are the same, and never the title,
// which is in the words of whoever planned it. On one day such a work is to do once
// (0044_planned_once.sql).
//
// Two people who plan the same without a connection make one row: both phones work out the same
// id for it (see plannedId). Each plan has an id of its own beside that, by which a phone knows
// whether the row that the farm has is the one it sent, also when it never had an answer. Where
// the farm has made something else of that row by then, for the first one was put off or removed,
// what is planned here is another one, and takes the next id.
import type { DatabaseCalls, SqlValue } from "../db/local-database";

import { plannedId } from "../db/shared-ids.ts";

type Row = Readonly<Record<string, SqlValue>>;

export const isPlanned = (tableName: string, row: Row): boolean => tableName === "farm_tasks" && row.planned_item_id != null;

// Two rows of one id that two people planned, each without knowing of the other.
export const isPlannedTwice = (tableName: string, mine: Row, theirs: Row): boolean => isPlanned(tableName, mine) && mine.plan_id !== theirs.plan_id;

// The first id of this work on this day that the phone does not have.
export async function freePlanId(calls: Pick<DatabaseCalls, "first">, itemId: string, act: string, day: string): Promise<string> {
  let time = 1;
  let id = plannedId(itemId, act, day, time);
  while ((await calls.first("select 1 as found from farm_tasks where id = ?", [id])) !== null) {
    time += 1;
    id = plannedId(itemId, act, day, time);
  }
  return id;
}

// Gives what was planned on this phone, and was never sent, an id that the farm has not used.
export async function planApart(transaction: DatabaseCalls, row: Row): Promise<void> {
  const id = await freePlanId(transaction, String(row.planned_item_id), String(row.planned_act), String(row.due_on));
  await transaction.run("update farm_tasks set id = ? where id = ? and updated_at is null", [id, row.id]);
  transaction.changed(["farm_tasks"]);
}

// The notes of two people beside one work: both, one under the other, unless one of them has said
// it all. Null where they are too long for one task: a person shortens them.
export const longestNotes = 1000;
export function notesOfBoth(theirs: string, mine: string): string | null {
  if (theirs.includes(mine)) {
    return theirs;
  }
  const both = mine.includes(theirs) ? mine : `${theirs}\n${mine}`;
  return both.length > longestNotes ? null : both;
}
