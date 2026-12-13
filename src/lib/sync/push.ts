// The push: sends to the server what was changed on this phone.
//
// Each row that waits is sent by itself, with only the columns the phone
// changed: the server keeps what others have written in the rest of the row.
// The server answers with the row as it now is, and the phone takes it.
//
// Like the pull, this file does not know how the server is reached: it is
// handed a function that sends one change. The app gives it Supabase
// (server-requests.ts), the tests a Postgres in memory.
import type { DatabaseCalls, LocalDatabase, SqlValue } from "../db/local-database";

import { belongsTo } from "../db/account.ts";
import { keyOf, readChanges, takeServerRow, toRow, whereKey, type ServerRow } from "./rows.ts";
import { pushedTables, syncedTables, type SyncedTable, type SyncedTableName } from "./tables.ts";

export type ChangeRequest = {
  table: SyncedTableName;
  // The row to change.
  key: Record<string, string>;
  // Its new values: only the columns this phone changed.
  values: Record<string, SqlValue>;
  // The columns of the row to send back.
  columns: readonly string[];
};

// Why the server would not take a change: its own code (the one of the rule
// that said no, such as 23514 for a value out of bounds) and its message, in
// English, for whoever looks into it. A screen shows a text of its own.
export type Refusal = { code: string; message: string };

// offline  the request did not reach the server, or no answer came back in time
// unknown  the answer says nothing about this row: the server is busy or down,
//          the session has to be renewed, or the answer is not the API's
export type PushError = "offline" | "unknown";

export type ChangeAnswer =
  // The rows the server changed, as they now are: the one that was asked for,
  // or none when the server found no such row that this account may change.
  | { ok: true; rows: unknown }
  // The server refuses this change, and would refuse it again.
  | { ok: false; refused: Refusal }
  | { ok: false; error: PushError };

export type SendChange = (request: ChangeRequest) => Promise<ChangeAnswer>;

// "stopped": the phone's database changed hands on the way (someone signed
// out), so nothing more was sent or written.
export type PushResult = { ok: true } | { ok: false; error: PushError | "stopped" };

// The code of a refusal that the server did not word itself: it changed no row.
export const noSuchRow = "noRow";

// The codes of the database's own rules are five letters and digits.
const databaseCode = /^[0-9A-Z]{5}$/;

// What a request that failed means, from the status of its answer and the
// code that came with it.
//   * No answer at all (status 0): no connection.
//   * The database said no to this change (one of its rules, a right this
//     account does not have): a 4xx with the code of the rule. Sending it
//     again would get the same answer, so the row waits for the user and the
//     next ones are sent.
//   * Anything else says nothing about the row: the session has to be renewed
//     (401), the server is busy or down (408, 429, 5xx), the API does not know
//     the table yet (its own codes start with "PGRST"), or the answer is not
//     the API's at all (the sign-in page of a Wi-Fi). The row stays as it is,
//     to be sent again later.
export function answerOfFailure(status: number, error: { code?: unknown; message?: unknown } | null): ChangeAnswer {
  if (status === 0) {
    return { ok: false, error: "offline" };
  }
  const code = typeof error?.code === "string" ? error.code : "";
  const aboutTheRow = status >= 400 && status < 500 && ![401, 408, 429].includes(status) && databaseCode.test(code);
  if (!aboutTheRow) {
    return { ok: false, error: "unknown" };
  }
  return { ok: false, refused: { code, message: typeof error?.message === "string" ? error.message : "" } };
}

type WaitingRow = ServerRow & { place: number; local_revision: number; local_changes: string | null };

// How the sending of one row ended: the server took it and gives the row as it
// now is, the server refuses it, or nothing can be said yet.
type Settled = { serverRow: ServerRow } | { refusal: Refusal } | { error: PushError };

function settle(answer: ChangeAnswer, table: SyncedTable, key: SqlValue[]): Settled {
  if (!answer.ok) {
    return "error" in answer ? { error: answer.error } : { refusal: answer.refused };
  }
  if (!Array.isArray(answer.rows) || answer.rows.length > 1) {
    return { error: "unknown" };
  }
  if (answer.rows.length === 0) {
    return { refusal: { code: noSuchRow, message: "The server changed no row." } };
  }
  const serverRow = toRow(answer.rows[0], table);
  // An answer that is not the row that was sent is not an answer.
  if (!serverRow || keyOf(table, serverRow).some((value, index) => value !== key[index])) {
    return { error: "unknown" };
  }
  return { serverRow };
}

const stopped: PushResult = { ok: false, error: "stopped" };

// Sends every row that waits, table by table (see pushedTables) and, within a
// table, in the order the phone got its rows.
//
// A row the server accepts takes the server's answer and is 'synced', unless
// it was changed again while it was on its way: then what still differs waits
// for the next run. A row the server refuses becomes 'refused' with the
// reason, and the next ones are sent all the same. When the server cannot be
// reached, or answers with an error that is not about the row, the run ends
// there: the rows that are left stay 'pending'.
//
// The network is never waited for inside a transaction: the screens read and
// write the phone's database while a request is on its way.
export async function pushChanges(database: LocalDatabase, sendChange: SendChange, userId: string): Promise<PushResult> {
  for (const tableName of pushedTables) {
    const table: SyncedTable = syncedTables[tableName];

    // Runs the work if the phone's database is still this account's: null when it is not.
    const whileMine = <Result>(work: (transaction: DatabaseCalls) => Promise<Result>) =>
      database.inOneTransaction(async (transaction) => ((await belongsTo(transaction, userId)) ? { result: await work(transaction) } : null));
    // The same for a work that writes, which says whether it changed a row. False when nothing could be written.
    const write = async (work: (transaction: DatabaseCalls) => Promise<boolean>) =>
      (await whileMine(async (transaction) => {
        if (await work(transaction)) {
          transaction.changed([tableName]);
        }
      })) !== null;

    // SQLite numbers the rows of a table as they arrive: the number of the last row dealt with.
    let lastPlace = 0;
    for (;;) {
      const next = await whileMine((transaction) =>
        transaction.first<WaitingRow>(
          `select rowid as place, ${table.columns.join(", ")}, local_revision, local_changes
           from ${tableName} where local_state = 'pending' and rowid > ? order by rowid limit 1`,
          [lastPlace],
        ),
      );
      if (!next) {
        return stopped;
      }
      const row = next.result;
      if (!row) {
        break;
      }
      lastPlace = row.place;

      const key = keyOf(table, row);
      const revision = row.local_revision;
      // Changes the row only if it is still the one that was read: one that has
      // changed since waits with its new values, and gets its own answer.
      const ifUnchanged = `where ${whereKey(table)} and local_state = 'pending' and local_revision = ?`;
      const changed = Object.keys(readChanges(row.local_changes, table));

      if (changed.length === 0) {
        // Marked as waiting with nothing to send.
        const noted = await write(
          async (transaction) => (await transaction.run(`update ${tableName} set local_state = 'synced' ${ifUnchanged}`, [...key, revision])) > 0,
        );
        if (!noted) {
          return stopped;
        }
        continue;
      }

      const values = Object.fromEntries(changed.map((column) => [column, row[column]]));
      const answer = await sendChange({
        table: tableName,
        key: Object.fromEntries(table.key.map((column) => [column, String(row[column])])),
        values,
        columns: table.columns,
      });
      const settled = settle(answer, table, key);
      if ("error" in settled) {
        return { ok: false, error: settled.error };
      }

      const noted = await write(async (transaction) => {
        if ("serverRow" in settled) {
          return takeServerRow(transaction, tableName, table, settled.serverRow, { values, revision });
        }
        const marked = await transaction.run(`update ${tableName} set local_state = 'refused', local_error = ? ${ifUnchanged}`, [
          JSON.stringify(settled.refusal),
          ...key,
          revision,
        ]);
        return marked > 0;
      });
      if (!noted) {
        return stopped;
      }
    }
  }
  return { ok: true };
}
