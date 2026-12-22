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
import { checkFor, settleCheck, type TaskCheck } from "./task-checks.ts";

import { attempted, remember, acknowledge, type Attempt } from "./attempts.ts";
import { answerIn } from "./care-answers.ts";
import { belongsTo, ownsFarm } from "../db/account.ts";
import {
  bothRemoved,
  coupledColumns,
  decidedAlike,
  decidedWith,
  isMadeHere,
  keyOf,
  readChanges,
  sameValue,
  stoppedAlike,
  takeServerRow,
  toRow,
  whereKey,
  type ServerRow,
} from "./rows.ts";
import { pushedTables, syncedTables, type SyncedTable, type SyncedTableName } from "./tables.ts";

export type ChangeRequest = {
  // What is asked of the server about one row:
  //   change  give these columns of the row their new values
  //   add     make the row, which this phone made. If a row with this key is
  //           already there, nothing is written and no row comes back: this
  //           phone sent it before and never had the answer
  //   read    change nothing and give the row, after an "add" that found it there
  action: "change" | "add" | "read";
  check?: TaskCheck;
  // Compare in Postgres, with the original microsecond precision, not the phone's clock.
  version?: string;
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
  const message = typeof error?.message === "string" ? error.message : "";
  if (code === "23514" && (message.startsWith("sale changed:") || message === "sale requires a sold animal")) {
    return { ok: false, refused: { code: "saleChanged", message } };
  }
  return { ok: false, refused: { code, message } };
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
  { serverRow: ServerRow; sent?: { values: Record<string, SqlValue>; revision: number } } | { refusal: Refusal; current?: ServerRow } | { error: PushError };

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

// A successful update changes updated_at. A retry of the same request can
// therefore never apply twice, even if the first answer never arrived.
async function sendChangedColumns(
  sendChange: SendChange,
  tableName: SyncedTableName,
  table: SyncedTable,
  row: WaitingRow,
  changed: string[],
  previous: Attempt | null,
  derivedCompletion: boolean,
): Promise<Outcome> {
  const own = readChanges(row.local_changes, table);
  // The rest of a care is compared with the server's, never written: only an
  // answer changes the question about it (see care-answers.ts).
  const decision = decidedWith(tableName, Object.keys(own));
  const seen = pick(row, changed);
  const values = decision.length > 0 ? pick(row, Object.keys(own)) : seen;
  const original: Record<string, SqlValue> = { ...seen, ...own };
  const request = { table: tableName, key: keyFor(table, row), columns: table.columns };
  const key = keyOf(table, row);
  const sent = { values, revision: row.local_revision };
  const patch = async (version: string) => settle(await sendChange({ ...request, action: "change", values, version }), table, key);
  const version = previous?.version ?? String(row.updated_at);
  // An ordinary new rename is last-writer-wins; a replay is not.
  const freshRename = tableName === "farm_members" && !previous && !changed.includes("deleted_at");
  let answer = freshRename ? settle(await sendChange({ ...request, action: "change", values }), table, key) : await patch(version);
  if (freshRename && "noRow" in answer) return { refusal: { code: noSuchRow, message: "The server changed no row." } };
  if ("noRow" in answer) {
    const read = settle(await sendChange({ ...request, action: "read", values: {} }), table, key);
    if ("error" in read || "refusal" in read) return read;
    if ("noRow" in read || read.serverRow.updated_at === version) {
      return { refusal: { code: noSuchRow, message: "The server changed no row." } };
    }
    const current = read.serverRow;
    // A return and resale can arrive in one animal patch. Its trigger has
    // just archived the preceding price (or cleared only the sale half of a
    // purchase). The new sale must explicitly reopen that companion. The
    // CAS and the server's decision check still apply to the second patch.
    const replacingSale =
      tableName === "sheep_prices" && changed.includes("sale_price") && row.sale_id != null && original.sale_id != null && row.sale_id !== original.sale_id;
    if (replacingSale && current.deleted_at && current.sale_id === original.sale_id && current.sale_price === original.sale_price) {
      values.deleted_at = null;
    }
    if (replacingSale && !current.deleted_at && current.sale_id === null && current.sale_price === null) {
      original.sale_id = null;
      original.sale_price = null;
    }

    // A price correction (even a clear) cannot be rebased onto a different
    // sale. An unchanged base id can be an archived preceding sale while
    // this same phone records its replacement.
    if (
      tableName === "sheep_prices" &&
      changed.includes("sale_price") &&
      current.sale_id !== row.sale_id &&
      current.sale_id !== original.sale_id &&
      current.sale_id !== null
    ) {
      return { refusal: { code: "saleChanged", message: "Sale changed." }, current };
    }
    const same = (name: string, value: SqlValue) =>
      sameValue(name, current[name], value) || (value === seen[name] && stoppedAlike(tableName, name, value, current[name], original[name]));
    // Someone else removed it too, or decided the same of it.
    if (bothRemoved(tableName, row, current) || decidedAlike(tableName, Object.keys(own), row, current)) return { serverRow: current, sent };
    // v9 sent the summary too. Once another phone has checked the item,
    // its server timestamp is authoritative, not a competing manual edit.
    if (changed.every((name) => (derivedCompletion && name === "completed_at") || same(name, seen[name]))) return { serverRow: current, sent };
    // A membership key can be used again. A previous removal, even if the
    // name is unchanged, never authorizes removal of a newer membership.
    if (tableName === "farm_members" && changed.includes("deleted_at") && previous && previous.revision === row.local_revision) {
      return { serverRow: current, sent };
    }
    const conflicts =
      previous?.revision === row.local_revision ||
      changed.some(
        (name) =>
          !(derivedCompletion && name === "completed_at") &&
          !same(name, seen[name]) &&
          !same(name, original[name]) &&
          !(previous && previous.revision !== row.local_revision && same(name, previous.values[name])),
      );
    const competingExit =
      tableName === "sheep" &&
      changed.includes("status") &&
      ["status", "sale_date", "death_date", "sale_id"].some((name) => !same(name, original[name])) &&
      !(
        previous &&
        previous.revision !== row.local_revision &&
        ["status", "sale_date", "death_date", "sale_id"].every((name) => same(name, previous.values[name]))
      );
    // Two corrections of one care are two decisions, also when each changed
    // another part of it. What this phone sent before counts as its own.
    const competingCare =
      decision.some((name) => !same(name, original[name])) &&
      !(
        previous &&
        previous.revision !== row.local_revision &&
        decision.every((name) => same(name, name in previous.values ? previous.values[name] : original[name]))
      );
    if (conflicts || competingExit || competingCare || (tableName === "farm_members" && changed.includes("deleted_at") && !current.deleted_at)) {
      return { refusal: { code: "conflict", message: "Another device changed this value." }, current };
    }
    // The day someone else stopped using the feed stands: only the rest is sent.
    if (stoppedAlike(tableName, "stopped_on", values.stopped_on, current.stopped_on, original.stopped_on)) {
      sent.values = { ...values };
      delete values.stopped_on;
    }
    // Rebase disjoint changes once. A second collision waits for the next run.
    answer = await patch(String(current.updated_at));
  }
  if ("serverRow" in answer) return { serverRow: answer.serverRow, sent };
  return "noRow" in answer ? { error: "unknown" } : answer;
}

// A user may add records while a request is away. If this run has already
// passed the table of a new dependency, leave the child pending for the next
// run. Missing or refused parents are not a reason to spin indefinitely.
async function waitingForParent(tx: DatabaseCalls, table: SyncedTableName, row: WaitingRow, orderedSheep?: Set<number>) {
  const dependencies: [SyncedTableName, SqlValue][] = [];
  if (row.farm_id && table !== "farm_members") dependencies.push(["farms", row.farm_id]);
  if (row.sheep_id) dependencies.push(["sheep", row.sheep_id]);
  if (row.ewe_id) dependencies.push(["sheep", row.ewe_id]);
  if (row.ram_id) dependencies.push(["sheep", row.ram_id]);
  if (row.feed_item_id) dependencies.push(["feed_items", row.feed_item_id]);
  if (row.movement_id) dependencies.push(["feed_movements", row.movement_id]);
  if (row.task_id) dependencies.push(["farm_tasks", row.task_id]);
  for (const [parent, id] of dependencies) {
    if (await tx.first(`select 1 from ${parent} where id=? and updated_at is null and local_state='pending'`, [id])) return true;
  }
  if (orderedSheep && (row.sire_id || row.dam_id)) {
    const added = await tx.all<{ place: number }>("select rowid as place from sheep where id in (?,?) and local_state='pending' and updated_at is null", [
      row.sire_id,
      row.dam_id,
    ]);
    return added.some((parent) => !orderedSheep.has(parent.place));
  }
  return false;
}

// Within the sheep table a corrected lamb can be older than a new parent.
// A bounded topological walk also handles a chain of offline births. Leave
// genuinely circular proposals for the database to refuse, never spin.
async function parentOrder(calls: DatabaseCalls) {
  const pending = await calls.all<{ place: number; id: string; sire_id: string | null; dam_id: string | null }>(
    `select rowid as place,id,sire_id,dam_id from sheep where local_state <> 'synced' and local_state='pending' order by rowid`,
  );
  const incoming = new Map(pending.map((animal) => [animal.id, animal]));
  const order: number[] = [];
  const visit = (id: string | null) => {
    if (!id) return;
    const row = incoming.get(id);
    if (!row) return;
    incoming.delete(id);
    visit(row.sire_id);
    visit(row.dam_id);
    order.push(row.place);
  };
  for (const row of pending) visit(row.id);
  return order;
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
    const animals = tableName === "sheep" ? (await whileMine(parentOrder))?.result : undefined;
    if (tableName === "sheep" && !animals) return stopped;
    const orderedSheep = animals ? new Set(animals) : undefined;
    let lastPlace = 0;
    for (let position = 0; !animals || position < animals.length; position++) {
      // "<> 'synced'" says nothing more than "= 'pending'": those are the
      // words of the index on the rows that wait, which SQLite then uses
      // instead of reading a whole table of animals or weights.
      const next = await whileMine(async (transaction) => {
        const row = await transaction.first<WaitingRow>(
          `select rowid as place, ${table.columns.join(", ")}, local_state, local_revision, local_changes
           from ${tableName} ${animals ? "indexed by sheep_waiting_idx" : ""} where local_state <> 'synced' and local_state = 'pending' and rowid ${animals ? "=" : ">"} ?
           ${tableName === "sheep_health_records" ? "and not exists (select 1 from task_checks c where c.health_id=sheep_health_records.id or c.removed_id=sheep_health_records.id)" : ""}
           order by rowid limit 1`,
          [animals?.[position] ?? lastPlace],
        );
        if (!row) return null;
        if (await waitingForParent(transaction, tableName, row, orderedSheep)) return { defer: row.place };
        const forbidden = (tableName === "sheep_prices" || tableName === "feed_purchase_costs") && !(await ownsFarm(transaction, String(row.farm_id)));
        const key = keyOf(table, row);
        const previous = await attempted(transaction, tableName, key);
        const changed = coupledColumns(tableName, Object.keys(readChanges(row.local_changes, table)));
        const fields = isMadeHere(table, row) ? table.creatable : changed;
        // Retry the very same tick even if a pull already delivered the
        // retired dose or the server changed the dates for safety.
        const retry = previous?.revision === row.local_revision ? previous.check : undefined;
        const check = tableName === "farm_task_animals" ? (retry ?? (await checkFor(transaction, row))) : null;
        // The answer to a question about the care of an event goes first
        // and alone, as the one value it is (see care-answers.ts). The day
        // and what was given are inside it, never columns beside it: sent
        // twice, a column would be written twice.
        const answer = tableName === "sheep_health_records" && row.updated_at !== null && answerIn(row.plan_review) ? pick(row, ["plan_review"]) : null;
        if ((!previous || (check && !retry)) && fields.length && (row.updated_at !== null || table.creatable.length)) {
          await remember(transaction, tableName, key, String(row.farm_id ?? row.id), {
            revision: row.local_revision,
            version: row.updated_at === null ? null : String(row.updated_at),
            values: answer ?? pick(row, fields),
            ...(check ? { check } : {}),
          });
        }
        const blockedSale =
          tableName === "sheep_prices" &&
          fields.includes("sale_price") &&
          row.sale_price !== null &&
          (await transaction.first(
            `select 1 from sheep where id=? and farm_id=? and local_state='refused'
           and (json_type(local_changes,'$.status') is not null or json_type(local_changes,'$.sale_date') is not null or json_type(local_changes,'$.sale_id') is not null)`,
            [row.sheep_id, row.farm_id],
          ));
        const wrongSale =
          tableName === "sheep_prices" &&
          fields.includes("sale_price") &&
          (row.sale_price !== null || row.sale_id !== null || changed.includes("sale_price")) &&
          (await transaction.first(
            `select 1 from sheep where id=? and farm_id=? and
            (sale_id is not ? or (status='sold' and sale_id is null))`,
            [row.sheep_id, row.farm_id, row.sale_id],
          ));
        const derivedCompletion =
          tableName === "farm_tasks" &&
          changed.includes("completed_at") &&
          !!(await transaction.first("select 1 from farm_task_animals where task_id=? and farm_id=? and deleted_at is null", [row.id, row.farm_id]));
        return {
          row,
          previous,
          changed,
          forbidden,
          blockedSale,
          wrongSale,
          derivedCompletion,
          check,
          answer,
        };
      });
      if (!next) return stopped;
      if (!next.result) {
        if (animals) continue;
        break;
      }
      if (next.result.defer !== undefined) {
        lastPlace = next.result.defer;
        continue;
      }
      const { row, previous, changed, check } = next.result;
      lastPlace = row.place;

      const key = keyOf(table, row);
      const revision = row.local_revision;
      // Changes the row only if it is still the one that was read: one that has
      // changed since waits with its new values, and gets its own answer.
      const ifUnchanged = `where ${whereKey(table)} and local_state = 'pending' and local_revision = ?`;

      let outcome: Outcome;
      let checkAnswer: unknown;
      if (next.result.forbidden) {
        outcome = { refusal: { code: "42501", message: "Only the farm owner can send an amount." } };
      } else if (next.result.blockedSale) {
        outcome = { refusal: { code: "conflict", message: "Resolve the animal's sale before setting its price." } };
      } else if (next.result.wrongSale) {
        outcome = { refusal: { code: "saleChanged", message: "Sale changed." } };
      } else if (check) {
        const values = pick(row, table.changeable);
        const answer = await sendChange({
          table: tableName,
          key: keyFor(table, row),
          columns: table.columns,
          action: row.updated_at === null ? "add" : "change",
          values,
          check,
        });
        const accepted = settle(answer, table, key);
        if ("noRow" in accepted) return { ok: false, error: "unknown" };
        if (answer.ok && Array.isArray(answer.rows)) checkAnswer = answer.rows[0];
        outcome = "serverRow" in accepted ? { ...accepted, sent: { revision, values } } : accepted;
      } else if (next.result.answer) {
        // No version and no merge: the server rules on the whole answer
        // against the question as it stands there at that moment.
        const values = next.result.answer;
        const request = { table: tableName, key: keyFor(table, row), columns: table.columns };
        let ruling = settle(await sendChange({ ...request, action: "change", values }), table, key);
        // It writes nothing for an answer it already has: the row is as it stands.
        if ("noRow" in ruling) ruling = settle(await sendChange({ ...request, action: "read", values: {} }), table, key);
        outcome =
          "serverRow" in ruling
            ? { serverRow: ruling.serverRow, sent: { values, revision } }
            : "noRow" in ruling
              ? { refusal: { code: noSuchRow, message: "The server changed no row." } }
              : ruling;
      } else if (isMadeHere(table, row)) {
        outcome = await sendNewRow(sendChange, tableName, table, row);
      } else {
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
        outcome = await sendChangedColumns(sendChange, tableName, table, row, changed, previous, next.result.derivedCompletion);
      }
      if ("error" in outcome) {
        return { ok: false, error: outcome.error };
      }

      const settled = outcome;
      const noted = await write(async (transaction) => {
        if ("serverRow" in settled) {
          if (check && checkAnswer) await settleCheck(transaction, check, checkAnswer, revision);
          // An immediate insert collision is not a replay after a lost reply.
          const source = !settled.sent && !previous ? "collision" : "reply";
          return takeServerRow(transaction, tableName, table, settled.serverRow, settled.sent, source);
        }
        const taken =
          !!settled.current &&
          (await takeServerRow(transaction, tableName, table, settled.current, undefined, settled.refusal.code === "saleChanged" ? "saleChanged" : "conflict"));
        if (check?.event) {
          await transaction.run("update sheep_health_records set local_state='refused',local_error=? where id=? and local_revision=?", [
            JSON.stringify(settled.refusal),
            check.event.id,
            check.event.local_revision,
          ]);
          transaction.changed(["sheep_health_records"]);
        }
        // An undo that was refused leaves the event with the farm: what it
        // says of the animal has to show on this phone again.
        if (check?.removed && check.removedRevision !== null) {
          await transaction.run(
            "update sheep_health_records set local_state='refused',local_error=? where id=? and local_revision=? and local_state='pending' and updated_at is not null",
            [JSON.stringify(settled.refusal), check.removed, check.removedRevision],
          );
          transaction.changed(["sheep_health_records"]);
        }
        await acknowledge(transaction, tableName, key);
        const marked = await transaction.run(`update ${tableName} set local_state = 'refused', local_error = ? ${ifUnchanged}`, [
          JSON.stringify(settled.refusal),
          ...key,
          revision,
        ]);
        return taken || marked > 0;
      });
      if (!noted) {
        return stopped;
      }
    }
  }
  return { ok: true };
}
