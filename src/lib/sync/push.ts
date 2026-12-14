// The push: sends to the server what was made and changed on this phone.
//
// Each row that waits is sent by itself. A row the server has goes with only
// the columns the phone changed: the server keeps what others have written in
// the rest of the row. A row this phone made goes whole, once: its id was made
// here, so sending it again after a lost answer cannot make a second one. The
// server answers with the row as it now is, and the phone takes it.
//
// Like the pull, this file does not know how the server is reached: it is
// handed a function that sends one request about one row. The app gives it
// Supabase (server-requests.ts), the tests a Postgres in memory.
import type { DatabaseCalls, LocalDatabase, SqlValue } from "../db/local-database";

import { belongsTo } from "../db/account.ts";
import { isMadeHere, keyOf, readChanges, takeServerRow, toRow, whereKey, type ServerRow } from "./rows.ts";
import { pushedTables, syncedTables, type SyncedTable, type SyncedTableName } from "./tables.ts";

export type ChangeRequest = {
  // What is asked of the server about one row:
  //   change  give these columns of the row their new values
  //   add     make the row, which this phone made. If a row with this key is
  //           already there, nothing is written and no row comes back: this
  //           phone sent it before and never had the answer
  //   read    change nothing and give the row, after an "add" that found it there
  action: "change" | "add" | "read";
  table: SyncedTableName;
  // The row.
  key: Record<string, string>;
  // For a change, the columns this phone changed. For a new row, all that the
  // phone sends of it, its key included. Nothing for a reading.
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
  // The rows the server changed, made or found, as they now are: the one that
  // was asked for, or none (no such row that this account may change or read;
  // for a new row, a row that was already there).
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

type WaitingRow = ServerRow & { place: number; local_state: string; local_revision: number; local_changes: string | null };

// How one request about a row ended: the server gives the row as it now is,
// it gives no row, it refuses, or nothing can be said yet.
type Settled = { serverRow: ServerRow } | { noRow: true } | { refusal: Refusal } | { error: PushError };

function settle(answer: ChangeAnswer, table: SyncedTable, key: SqlValue[]): Settled {
  if (!answer.ok) {
    return "error" in answer ? { error: answer.error } : { refusal: answer.refused };
  }
  if (!Array.isArray(answer.rows) || answer.rows.length > 1) {
    return { error: "unknown" };
  }
  if (answer.rows.length === 0) {
    return { noRow: true };
  }
  const serverRow = toRow(answer.rows[0], table);
  // An answer that is not the row that was sent is not an answer.
  if (!serverRow || keyOf(table, serverRow).some((value, index) => value !== key[index])) {
    return { error: "unknown" };
  }
  return { serverRow };
}

// How the sending of one row ended. `sent` is what the server's row answers:
// without it the row is taken as a reading, and what the phone says otherwise
// goes on waiting.
type Outcome =
  | { serverRow: ServerRow; sent?: { values: Record<string, SqlValue>; revision: number } }
  | { refusal: Refusal }
  | { error: PushError };

const pick = (row: Record<string, SqlValue>, columns: readonly string[]): Record<string, SqlValue> =>
  Object.fromEntries(columns.map((column) => [column, row[column]]));

// The key of a row, as it goes into a request.
const keyFor = (table: SyncedTable, row: Record<string, SqlValue>): Record<string, string> =>
  Object.fromEntries(table.key.map((column) => [column, String(row[column])]));

const stopped: PushResult = { ok: false, error: "stopped" };

// Sends a row this phone made, whole. The server makes it unless a row with
// its key is already there: then an earlier sending arrived and only its
// answer was lost (or, which a random id rules out in practice, the key is
// someone else's). The row is read instead, and what the phone has changed in
// it since goes at the next run.
async function sendNewRow(sendChange: SendChange, tableName: SyncedTableName, table: SyncedTable, row: WaitingRow): Promise<Outcome> {
  const key = keyOf(table, row);
  const request = { table: tableName, key: keyFor(table, row), columns: table.columns };
  const values = pick(row, table.creatable);

  const added = settle(await sendChange({ ...request, action: "add", values }), table, key);
  if ("serverRow" in added) {
    return { serverRow: added.serverRow, sent: { values, revision: row.local_revision } };
  }
  if (!("noRow" in added)) {
    return added;
  }
  const found = settle(await sendChange({ ...request, action: "read", values: {} }), table, key);
  if ("noRow" in found) {
    return { refusal: { code: noSuchRow, message: "The server has a row with this key that this account cannot read." } };
  }
  return found;
}

// Sends the columns this phone changed in a row the server has.
async function sendChangedColumns(
  sendChange: SendChange,
  tableName: SyncedTableName,
  table: SyncedTable,
  row: WaitingRow,
  changed: string[],
): Promise<Outcome> {
  const values = pick(row, changed);
  const answer = await sendChange({ action: "change", table: tableName, key: keyFor(table, row), values, columns: table.columns });
  const settled = settle(answer, table, keyOf(table, row));
  if ("serverRow" in settled) {
    return { serverRow: settled.serverRow, sent: { values, revision: row.local_revision } };
  }
  return "noRow" in settled ? { refusal: { code: noSuchRow, message: "The server changed no row." } } : settled;
}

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
      // "<> 'synced'" says nothing more than "= 'pending'": those are the
      // words of the index on the rows that wait, which SQLite then uses
      // instead of reading a whole table of animals or weights.
      const next = await whileMine((transaction) =>
        transaction.first<WaitingRow>(
          `select rowid as place, ${table.columns.join(", ")}, local_state, local_revision, local_changes
           from ${tableName} where local_state <> 'synced' and local_state = 'pending' and rowid > ? order by rowid limit 1`,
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

      let outcome: Outcome;
      if (isMadeHere(table, row)) {
        outcome = await sendNewRow(sendChange, tableName, table, row);
      } else {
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
        if (row.updated_at === null) {
          // A row the server makes itself and has not given yet (see
          // addExpectedRow): there is nothing to change over there. The change
          // waits for the server's row, which a reading brings.
          continue;
        }
        outcome = await sendChangedColumns(sendChange, tableName, table, row, changed);
      }
      if ("error" in outcome) {
        return { ok: false, error: outcome.error };
      }

      const settled = outcome;
      const noted = await write(async (transaction) => {
        if ("serverRow" in settled) {
          return takeServerRow(transaction, tableName, table, settled.serverRow, settled.sent);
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
