// The changes made on this phone: how a screen writes one, takes one back, and
// how many wait for the server.
//
// A feature never updates a synced table by itself. It calls changeRow, which
// also notes what the push needs: which columns changed, and what the server
// had in them.
import type { LocalDatabase, SqlValue } from "../db/local-database";

import { belongsTo, emptyEveryTable } from "../db/account.ts";
import { has, keyOf, readChanges, whereKey, type ServerRow } from "./rows.ts";
import { pushedTables, syncedTables, type SyncedTable, type SyncedTableName } from "./tables.ts";

// Changes columns of a row on this phone. The row shows its new values at
// once and waits to be sent ('pending'). Putting a column back to what the
// server has takes that change back: a row with none left is 'synced' again.
// A row the server had refused gets another try with its new values.
//
// False when the phone has no such row.
export async function changeRow(
  database: LocalDatabase,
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

  return database.inOneTransaction(async (transaction) => {
    const row = await transaction.first<ServerRow & { local_changes: string | null }>(
      `select ${[...columns, "local_changes"].join(", ")} from ${tableName} where ${whereKey(table)}`,
      keyOf(table, key),
    );
    if (!row) {
      return false;
    }
    const changes = readChanges(row.local_changes, table);
    const different = columns.filter((column) => row[column] !== values[column]);
    if (different.length === 0) {
      return true;
    }
    for (const column of different) {
      if (!has(changes, column)) {
        // The first change of this column: what it holds is what the server has.
        changes[column] = row[column];
      } else if (changes[column] === values[column]) {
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
  });
}

// Takes back every change of a row that the server has not accepted: the row
// is again as the server last gave it. For a change the server has refused and
// that the user gives up. False when the phone has no such row.
export async function dropChanges(database: LocalDatabase, tableName: SyncedTableName, key: Record<string, string>): Promise<boolean> {
  const table: SyncedTable = syncedTables[tableName];

  return database.inOneTransaction(async (transaction) => {
    const row = await transaction.first<{ local_state: string; local_changes: string | null }>(
      `select local_state, local_changes from ${tableName} where ${whereKey(table)}`,
      keyOf(table, key),
    );
    if (!row) {
      return false;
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
  });
}

// The tables to listen to for a count that stays right.
export const waitingTables: readonly string[] = pushedTables;

export type Waiting = {
  // Rows changed on this phone that the server has not received yet.
  waiting: number;
  // Rows whose change the server has refused: they wait for the user.
  refused: number;
};

// How many rows of this account have a change that is only on this phone.
export async function countWaiting(database: LocalDatabase, userId: string): Promise<Waiting> {
  return database.inOneTransaction(async (transaction) => {
    const counts: Waiting = { waiting: 0, refused: 0 };
    // What another account left behind is not this one's to count: it goes when this one reads its farm.
    if (!(await belongsTo(transaction, userId))) {
      return counts;
    }
    for (const tableName of pushedTables) {
      const states = await transaction.all<{ local_state: string; rows: number }>(
        `select local_state, count(*) as rows from ${tableName} where local_state <> 'synced' group by local_state`,
      );
      for (const state of states) {
        if (state.local_state === "refused") {
          counts.refused += state.rows;
        } else {
          counts.waiting += state.rows;
        }
      }
    }
    return counts;
  });
}

// For the day the server ends a session by itself (the account was deleted,
// the session revoked): nobody is signed in any more, and nobody was asked.
// What the phone holds is removed, as at a sign-out, unless a change made on
// it has not reached the server. That is someone's work, and they could not
// be warned: it stays for the day they sign in again, and anyone else who
// signs in finds an empty phone all the same (see claimFor).
//
// True when the phone was emptied.
export async function forgetUnlessChangesWait(database: LocalDatabase): Promise<boolean> {
  return database.inOneTransaction(async (transaction) => {
    for (const tableName of pushedTables) {
      const waits = await transaction.first(`select 1 as waits from ${tableName} where local_state <> 'synced' limit 1`);
      if (waits) {
        return false;
      }
    }
    await emptyEveryTable(transaction);
    return true;
  });
}
