// The changes made on this phone: how a screen writes a new row or a change,
// takes one back, and how many wait for the server.
//
// A feature never writes a synced table by itself. It calls addRow for a row
// it makes and changeRow for a row that exists, which also note what the push
// needs: that the row is new, or which columns changed and what the server
// had in them.
import type { DatabaseCalls, LocalDatabase, SqlValue } from "../db/local-database";

import { belongsTo, emptyEveryTable } from "../db/account.ts";
import { attempted, acknowledge, eventsOfChecks, unanswered } from "./attempts.ts";
import { isFollowing } from "./following.ts";
import { isPlanned } from "./planned.ts";
import { has, isMadeHere, keyOf, readChanges, sameValue, whereKey, type ServerRow } from "./rows.ts";
import { pushedTables, readingMarks, syncedTables, type SyncedTable, type SyncedTableName } from "./tables.ts";

// Writes a row of the phone's own making, with the state the sync reads.
async function writeNewRow(calls: DatabaseCalls, tableName: SyncedTableName, values: Record<string, SqlValue>, state: "pending" | "synced"): Promise<void> {
  const table: SyncedTable = syncedTables[tableName];
  const columns = Object.keys(values);
  for (const column of columns) {
    if (!table.columns.includes(column)) {
      throw new Error(`${tableName} has no column "${column}".`);
    }
  }
  if (values.updated_at != null) {
    throw new Error(`Only the server sets updated_at: a row of ${tableName} made on the phone has none.`);
  }
  for (const column of table.key) {
    if (typeof values[column] !== "string" || values[column] === "") {
      throw new Error(`A new row of ${tableName} needs its "${column}".`);
    }
  }
  await calls.run(
    `insert into ${tableName} (${[...columns, "local_state", "local_revision"].join(", ")})
     values (${[...columns, "local_state", "local_revision"].map(() => "?").join(", ")})`,
    [...columns.map((column) => values[column]), state, state === "pending" ? 1 : 0],
  );
  calls.changed([tableName]);
}

// Writes a row that this phone makes. It shows at once and waits to be sent
// ('pending'), whole: the server has never had it, which its empty updated_at
// says. The values are the row as the phone knows it: its key (see newId),
// what the person typed, and what the phone's table requires until the
// server's answer takes its place (created_at, by the phone's clock).
//
// It takes the calls of a transaction, so that a feature writes the rows that
// belong together as a whole. It throws for a table the phone makes no row of.
export async function addRow(calls: DatabaseCalls, tableName: SyncedTableName, values: Record<string, SqlValue>): Promise<void> {
  if (syncedTables[tableName].creatable.length === 0) {
    throw new Error(`The phone does not make rows of ${tableName}.`);
  }
  await writeNewRow(calls, tableName, values, "pending");
}

// Writes a row the way the server will make it by itself when it takes
// another one (the owner's membership, which the server adds to a new farm),
// so that the screens have it in the meantime. Nothing of it is sent and it
// does not count as waiting: the server's own row takes its place at the next
// reading. Whoever takes the other row off the phone takes this one off too.
export async function addExpectedRow(calls: DatabaseCalls, tableName: SyncedTableName, values: Record<string, SqlValue>): Promise<void> {
  await writeNewRow(calls, tableName, values, "synced");
}

// Changes columns of a row on this phone. The row shows its new values at
// once and waits to be sent ('pending'). Putting a column back to what the
// server has takes that change back: a row with none left is 'synced' again.
// A row the server had refused gets another try with its new values.
//
// A row this phone made and has not sent yet just takes the new values: it
// goes whole, as it then is.
//
// False when the phone has no such row.
export function changeRow(
  database: LocalDatabase,
  tableName: SyncedTableName,
  key: Record<string, string>,
  values: Record<string, SqlValue>,
): Promise<boolean> {
  return database.inOneTransaction((transaction) => changeRowIn(transaction, tableName, key, values));
}

// The same, with the calls of a transaction the caller has open: for a feature
// that changes rows of two tables as a whole (an animal and its price).
export async function changeRowIn(
  transaction: DatabaseCalls,
  tableName: SyncedTableName,
  key: Record<string, string>,
  values: Record<string, SqlValue>,
): Promise<boolean> {
  const table: SyncedTable = syncedTables[tableName];
  const columns = Object.keys(values);
  for (const column of columns) {
    if (!table.changeable.includes(column)) {
      throw new Error(`The phone does not change the column "${column}" of ${tableName}.`);
    }
  }

  const beside = ["updated_at", "local_state", "local_changes", ...(tableName === "farm_tasks" ? ["id", "planned_item_id"] : [])];
  const row = await transaction.first<ServerRow & { local_state: string; local_changes: string | null }>(
    `select ${[...columns, ...beside].join(", ")} from ${tableName} where ${whereKey(table)}`,
    keyOf(table, key),
  );
  if (!row) {
    return false;
  }
  const different = columns.filter((column) => row[column] !== values[column]);
  if (different.length === 0) {
    return true;
  }
  if (isMadeHere(table, row) && !isFollowing(tableName, row)) {
    // Where another phone can have made the row as well, keep evidence of what
    // this person said themselves, even before the first insert has been
    // acknowledged: of the amounts of an animal that they cleared one, and of
    // what they planned each thing that they changed since, with what it was.
    const said = readChanges(row.local_changes, table);
    for (const column of different) {
      if (tableName === "sheep_prices" ? values[column] === null : isPlanned(tableName, row) && !has(said, column)) {
        said[column] = row[column];
      }
    }
    await transaction.run(
      `update ${tableName} set ${different.map((column) => `${column} = ?`).join(", ")},
         local_state = 'pending', local_error = null, local_revision = local_revision + 1,local_changes=?
       where ${whereKey(table)}`,
      [...different.map((column) => values[column]), Object.keys(said).length ? JSON.stringify(said) : null, ...keyOf(table, key)],
    );
    transaction.changed([tableName]);
    return true;
  }
  const changes = readChanges(row.local_changes, table);
  const outstanding = await attempted(transaction, tableName, keyOf(table, key));
  const asked = outstanding ? unanswered(outstanding) : [];
  for (const column of different) {
    if (!has(changes, column)) {
      // The first change of this column: what it holds is what the server has.
      changes[column] = row[column];
    } else if (changes[column] === values[column] && !asked.some((request) => has(request, column))) {
      // Back to what the server has. Not when this phone sent another value
      // that may have arrived: then putting it back is a change too.
      delete changes[column];
    }
  }
  const waits = Object.keys(changes).length > 0;

  await transaction.run(
    `update ${tableName} set ${different.map((column) => `${column} = ?`).join(", ")},
       local_state = ?, local_error = null, local_changes = ?, local_revision = local_revision + 1
     where ${whereKey(table)}`,
    [...different.map((column) => values[column]), waits ? "pending" : "synced", waits ? JSON.stringify(changes) : null, ...keyOf(table, key)],
  );
  transaction.changed([tableName]);
  return true;
}

// What a person changed in a form, out of everything the form writes. A form
// stays open while other phones correct the same row, and still shows what the
// row held when it was opened: what they left as it was is not theirs to
// write. The answer is the columns that are, or null when one of them was
// changed elsewhere in the meantime: the form then writes nothing, and the
// person looks at the row again.
//
// `together` names the columns that only make sense side by side (the day of a
// birth and that of a purchase): an answer to one is not put beside another's
// answer to the other. Without `opened` every value is the person's.
export function ownAnswers<Values extends Record<string, SqlValue>>(
  current: Readonly<Record<string, unknown>>,
  opened: Readonly<Record<string, SqlValue>> | undefined,
  values: Values,
  together: readonly (readonly string[])[] = [],
): Partial<Values> | null {
  if (!opened) {
    return values;
  }
  // The farm writes a moment otherwise than the phone that noted it: it is the same one.
  const differs = (column: string, one: unknown, other: unknown) => !sameValue(column, one as SqlValue, other as SqlValue);
  const mine = Object.keys(values).filter((column) => differs(column, values[column], opened[column]) && differs(column, values[column], current[column]));
  const theirs = Object.keys(opened).filter((column) => differs(column, current[column], opened[column]));
  const answeredTwice = mine.some((column) => theirs.includes(column));
  const answeredApart = together.some((group) => group.some((column) => mine.includes(column)) && group.some((column) => theirs.includes(column)));
  return answeredTwice || answeredApart ? null : (Object.fromEntries(mine.map((column) => [column, values[column]])) as Partial<Values>);
}

// Gives a row the server refused another try as it stands. Someone who opens
// it with the farm's version in view and saves it unchanged has decided:
// changeRow finds nothing to write there, and it must not wait for ever.
export async function tryAgainIn(transaction: DatabaseCalls, tableName: SyncedTableName, key: Record<string, string>): Promise<void> {
  const table: SyncedTable = syncedTables[tableName];
  const again = await transaction.run(
    `update ${tableName} set local_state = 'pending', local_error = null, local_revision = local_revision + 1
     where ${whereKey(table)} and local_state = 'refused' and (updated_at is null or local_changes is not null)`,
    keyOf(table, key),
  );
  if (again > 0) {
    transaction.changed([tableName]);
  }
}

// The tables whose rows can have a cost of their own, for the owner of the farm.
const canCost: readonly SyncedTableName[] = ["sheep_health_records", "upkeep_records", "upkeep_items"];

// Takes back every change of a row that the server has not accepted: the row
// is again as the server last gave it. For a change the server has refused and
// that the user gives up. A row this phone made and the server never took was
// never the server's: it leaves the phone, and what it cost, under the same id
// (see 0025_finance.sql), leaves with it. False when the phone has no such row.
export async function dropChanges(database: LocalDatabase, tableName: SyncedTableName, key: Record<string, string>): Promise<boolean> {
  return database.inOneTransaction((transaction) => dropChangesIn(transaction, tableName, key));
}

export async function dropChangesIn(transaction: DatabaseCalls, tableName: SyncedTableName, key: Record<string, string>): Promise<boolean> {
  const table: SyncedTable = syncedTables[tableName];
  const row = await transaction.first<{ updated_at: string | null; local_state: string; local_changes: string | null }>(
    `select updated_at, local_state, local_changes from ${tableName} where ${whereKey(table)}`,
    keyOf(table, key),
  );
  if (!row) {
    return false;
  }
  await acknowledge(transaction, tableName, keyOf(table, key));
  if (isMadeHere(table, row)) {
    await transaction.run(`delete from ${tableName} where ${whereKey(table)}`, keyOf(table, key));
    transaction.changed([tableName]);
    if (canCost.includes(tableName) && (await transaction.run("delete from finance_entries where id = ? and updated_at is null", [key.id])) > 0) {
      await acknowledge(transaction, "finance_entries", [key.id]);
      transaction.changed(["finance_entries"]);
    }
    return true;
  }
  const changes = readChanges(row.local_changes, table);
  const columns = Object.keys(changes);
  if (columns.length === 0 && row.local_state === "synced") {
    return true;
  }
  // The revision goes up: an answer still on its way was for values the row no longer has.
  await transaction.run(
    `update ${tableName} set ${columns.map((column) => `${column} = ?, `).join("")}
         local_state = 'synced', local_error = null, local_changes = null, local_revision = local_revision + 1
       where ${whereKey(table)}`,
    [...columns.map((column) => changes[column]), ...keyOf(table, key)],
  );
  transaction.changed([tableName]);
  return true;
}

// The tables that hold someone's work: what they only read is none (see readingMarks).
const workTables = pushedTables.filter((tableName) => !readingMarks.includes(tableName));
// The tables to listen to for a count that stays right.
export const waitingTables: readonly string[] = [...workTables, "pending_photo_uploads"];

export type Waiting = {
  // Changes made on this phone that the server has not received yet.
  waiting: number;
  // Changes the server has refused: they wait for the user.
  refused: number;
};

// A tick of an animal is two rows, the checklist's and the event it writes or
// removes, but one thing the person did and one question if it is refused. The
// checklist's row stands for both. The event is left out only while that row
// is itself in the count, in the same state: otherwise it is work of its own
// (a note on care the farm has) and the count must not fall to zero over it.
const countedWithItsTick = `exists (
  select 1 from ${eventsOfChecks} e join farm_task_animals a on a.id = e.item_id
  where e.event_id = sheep_health_records.id
    and a.farm_id = sheep_health_records.farm_id and a.local_state = sheep_health_records.local_state)`;

// How many changes of this account are only on this phone: a row each, except
// a tick and its event, which are one.
export async function countWaiting(database: LocalDatabase, userId: string): Promise<Waiting> {
  return database.inOneTransaction(async (transaction) => {
    const counts: Waiting = { waiting: 0, refused: 0 };
    // What another account left behind is not this one's to count: it goes when this one reads its farm.
    if (!(await belongsTo(transaction, userId))) {
      return counts;
    }
    for (const tableName of workTables) {
      const states = await transaction.all<{ local_state: string; rows: number }>(
        `select local_state, count(*) as rows from ${tableName} where local_state <> 'synced'
         ${tableName === "sheep_health_records" ? `and not ${countedWithItsTick}` : ""} group by local_state`,
      );
      for (const state of states) {
        if (state.local_state === "refused") {
          counts.refused += state.rows;
        } else {
          counts.waiting += state.rows;
        }
      }
    }
    const photos = await transaction.first<{ total: number }>("select count(*) as total from pending_photo_uploads");
    if (!photos) throw new Error("Could not count pending uploads");
    counts.waiting += photos.total;
    return counts;
  });
}

// Some rows of a table: all of a farm, or those that `that` picks, in SQL, with its values.
export type SomeRows = { table: SyncedTableName; that?: string; values?: readonly SqlValue[] };

// The same of some rows of one farm only: those that something is worked out from, such as a report.
export async function countUnsettled(calls: Pick<DatabaseCalls, "all">, farmId: string, some: readonly SomeRows[]): Promise<Waiting> {
  const counts: Waiting = { waiting: 0, refused: 0 };
  const hasTicks = some.some(({ table }) => table === "farm_task_animals");
  for (const { table, that, values = [] } of some) {
    const states = await calls.all<{ local_state: string; rows: number }>(
      `select local_state, count(*) as rows from ${table} where local_state <> 'synced' and farm_id = ? ${that ? `and (${that})` : ""}
       ${table === "sheep_health_records" && hasTicks ? `and not ${countedWithItsTick}` : ""} group by local_state`,
      [farmId, ...values],
    );
    for (const state of states) {
      counts[state.local_state === "refused" ? "refused" : "waiting"] += state.rows;
    }
  }
  return counts;
}

// Caller holds the write transaction. A read error aborts the whole decision.
export async function allSent(transaction: DatabaseCalls): Promise<boolean> {
  if (await transaction.first("select 1 from pending_photo_uploads limit 1")) return false;
  for (const tableName of workTables) {
    if (await transaction.first(`select 1 from ${tableName} where local_state <> 'synced' limit 1`)) return false;
  }
  return true;
}

// For the day the server ends a session by itself (the account was deleted,
// the session revoked): nobody is signed in any more, and nobody was asked.
// What the phone holds is removed, as at a sign-out, unless a change made on
// it has not reached the server. That is someone's work, and they could not
// be warned: it stays for the day they sign in again, and no other account can
// claim the phone before the owner resolves it (see canOpenAccount).
//
// True when the phone was emptied.
export async function forgetUnlessChangesWait(database: LocalDatabase): Promise<boolean> {
  return database.inOneTransaction(async (transaction) => {
    if (!(await allSent(transaction))) return false;
    await emptyEveryTable(transaction);
    return true;
  });
}

// Unknown is not zero. Even a successful sync needs a fresh reading.
export async function checkBeforeSignOut(database: LocalDatabase, userId: string, sync: () => Promise<unknown>): Promise<number | "unknown"> {
  try {
    let left = await countWaiting(database, userId);
    if (left.waiting) {
      await sync().catch(() => undefined);
      left = await countWaiting(database, userId);
    }
    return left.waiting + left.refused;
  } catch {
    return "unknown";
  }
}

// After session expiry only the same account may recover unsent data.
// Check before exposing a new session to anything that could claim it.
export async function canOpenAccount(database: LocalDatabase, userId: string) {
  try {
    const account = await database.first<{ value: string }>("select value from local_meta where key = 'account'");
    if (!account || account.value === userId) return true;
    const { waiting, refused } = await countWaiting(database, account.value);
    return waiting === 0 && refused === 0;
  } catch {
    return false;
  }
}
