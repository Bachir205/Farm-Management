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
import { checkFor, hearLine, refuseCheck, settleCheck, type StandingCheck, type TaskCheck } from "./task-checks.ts";

import { attempted, remember, acknowledge, eventsOfChecks, forget, unanswered, type Attempt } from "./attempts.ts";
import { answerIn } from "./care-answers.ts";
import { isFollowing } from "./following.ts";
import { belongsTo, ownsFarm } from "../db/account.ts";
import { isWorkedOut } from "../db/shared-ids.ts";
import { forgetEntryIn, refusedEntries, taskStays } from "./made-regular.ts";
import { makesRoomFor, waitsForRoom } from "./making-room.ts";
import { isPlanned } from "./planned.ts";
import { decidedWith, saleFirst, saysNoSale, sentColumns, type Sent } from "./merge.ts";
import { settledBy } from "./payments.ts";
import { isMadeHere, keyOf, readChanges, takeServerRow, toRow, whereKey, type ServerRow } from "./rows.ts";
import { holdsMoney, pushedTables, readingMarks, syncedTables, type SyncedTable, type SyncedTableName } from "./tables.ts";

export type ChangeRequest = {
  // What is asked of the server about one row:
  //   change  give these columns of the row their new values
  //   add     make the row, which this phone made. If a row with this key is
  //           already there, nothing is written and no row comes back: this
  //           phone sent it before and never had the answer
  //   read    change nothing and give the row, when a request found it there
  //           or was refused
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
  // `nothingDone` when the request certainly changed nothing: it never left
  // this phone (see connection-check.ts), or the database gave it up.
  // Otherwise it may have arrived all the same.
  | { ok: false; error: PushError; nothingDone?: true };

export type SendChange = (request: ChangeRequest) => Promise<ChangeAnswer>;

// "stopped": the phone's database changed hands on the way (someone signed
// out), so nothing more was sent or written.
export type PushResult = { ok: true } | { ok: false; error: PushError | "stopped" };

// The code of a refusal that the server did not word itself: it changed no row.
export const noSuchRow = "noRow";

// The codes of the database's own rules are five letters and digits.
const databaseCode = /^[0-9A-Z]{5}$/;

// The codes of a request that the database gave up, and took back whole: it
// stood in another one's way (40, but for 40003, where the database does not
// know itself), it took too long (55P03, 57014), or there was no room or no
// connection left for it (53, PGRST003).
const givenUp = /^(?:40(?!003)[0-9A-Z]{3}|53[0-9A-Z]{3}|55P03|57014|PGRST003)$/;

// Why the server keeps a care that this phone took back: someone else reported
// or corrected the same care since, and that would have gone with it.
const careReported = ["someone else recorded this care", "the event was corrected since", "a newer completion needs review"];

// Why the server keeps a payment as it is, although this phone said what it was after its
// sale was taken back (0032_payments_settled_once.sql).
const paymentStands: Record<string, string> = {
  "the payment was settled": "paymentSettled",
  "the sale of the payment stands": "saleStands",
  "the payment is for no sale that stands": "noSale",
  "the payment was corrected since": "paymentCorrected",
};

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
//     to be sent again later. Whether the request did its work is known only
//     when the database says that it gave it up.
export function answerOfFailure(status: number, error: { code?: unknown; message?: unknown } | null): ChangeAnswer {
  if (status === 0) {
    return { ok: false, error: "offline" };
  }
  const code = typeof error?.code === "string" ? error.code : "";
  const aboutTheRow = status >= 400 && status < 500 && ![401, 408, 429].includes(status) && databaseCode.test(code);
  if (!aboutTheRow) {
    return status >= 500 && givenUp.test(code) ? { ok: false, error: "unknown", nothingDone: true } : { ok: false, error: "unknown" };
  }
  const message = typeof error?.message === "string" ? error.message : "";
  if (code === "23514" && (message.startsWith("sale changed:") || message === "sale requires a sold animal")) {
    return { ok: false, refused: { code: "saleChanged", message } };
  }
  if (code === "23514" && careReported.includes(message)) {
    return { ok: false, refused: { code: "careReported", message } };
  }
  const named = code === "23514" ? (paymentStands[message] ?? refusedEntries[message]) : undefined;
  if (named) {
    return { ok: false, refused: { code: named, message } };
  }
  return { ok: false, refused: { code, message } };
}

// `arrival` is the number that SQLite gives a row as it comes: a name that no table uses (a line of a round has its own `place`).
type WaitingRow = ServerRow & { arrival: number; local_state: string; local_revision: number; local_changes: string | null };

// How one request about a row ended: the server gives the row as it now is,
// it gives no row, it refuses, or nothing can be said yet.
type Settled = { serverRow: ServerRow } | { noRow: true } | { refusal: Refusal } | { error: PushError; nothingDone?: true };

function settle(answer: ChangeAnswer, table: SyncedTable, key: SqlValue[]): Settled {
  if (!answer.ok) {
    return "error" in answer ? { error: answer.error, nothingDone: answer.nothingDone } : { refusal: answer.refused };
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

// How the sending of one row ended. The server took what was sent and gives
// the row as it now is, or the request changed nothing and `newer` is what
// stands there, or the server refuses. The refusal of a tick or an undo comes
// with what the server has instead: the line (`current`) and, for an undo, the
// event it was to remove (`kept`).
type Outcome =
  { serverRow: ServerRow; sent: Sent } | { newer: ServerRow } | { refusal: Refusal; current?: ServerRow; kept?: ServerRow | null } | { error: PushError };

// Sends one request about the row whose turn it is.
type Ask = (action: ChangeRequest["action"], values: ServerRow, version?: string) => Promise<Settled>;

const pick = (row: Record<string, SqlValue>, columns: readonly string[]): Record<string, SqlValue> =>
  Object.fromEntries(columns.map((column) => [column, row[column]]));

// The farm of a row, which is the row itself for a farm.
const farmOf = (row: ServerRow) => String(row.farm_id ?? row.id);

// The key of a row, as it goes into a request.
const keyFor = (table: SyncedTable, row: Record<string, SqlValue>): Record<string, string> =>
  Object.fromEntries(table.key.map((column) => [column, String(row[column])]));

const stopped: PushResult = { ok: false, error: "stopped" };

// A row as the server has it. Null when it has none that this account may read.
async function readRow(sendChange: SendChange, tableName: SyncedTableName, id: SqlValue): Promise<{ row: ServerRow | null } | { error: PushError }> {
  const table: SyncedTable = syncedTables[tableName];
  const request: ChangeRequest = { table: tableName, key: keyFor(table, { id }), columns: table.columns, action: "read", values: {} };
  const found = settle(await sendChange(request), table, [id]);
  return "error" in found ? found : { row: "serverRow" in found ? found.serverRow : null };
}

// The line of an animal on a checklist as the server has it, and the event
// that a request about it was to remove, if it was to remove one.
async function readCheck(sendChange: SendChange, item: SqlValue, removed: string | null): Promise<StandingCheck | { error: PushError }> {
  const line = await readRow(sendChange, "farm_task_animals", item);
  if ("error" in line) return line;
  const event = removed === null ? { row: null } : await readRow(sendChange, "sheep_health_records", removed);
  return "error" in event ? event : { line: line.row, removed: event.row };
}

// What stands on the server where it refused a tick or an undo. A reading of
// this phone leaves the line of a checklist alone while a request about it is
// on its way, and does not come back to it: without this one the phone would
// go on deciding on a line the farm has long changed.
async function refusedCheck(sendChange: SendChange, check: TaskCheck, refusal: Refusal): Promise<Outcome> {
  const stands = await readCheck(sendChange, check.item.id, check.removed);
  return "error" in stands ? stands : { refusal, current: stands.line ?? undefined, kept: stands.removed };
}

// Sends a row this phone made, whole. The server makes it unless a row with
// its key is already there: an earlier sending arrived and only its answer was
// lost, or another phone of the owner made it too (the amounts of an animal,
// the cost of a purchase), or, which a random id rules out in practice, the
// key is someone else's. The row is read instead, and what the phone says
// otherwise goes at the next run.
async function sendNewRow(ask: Ask, table: SyncedTable, row: WaitingRow): Promise<Outcome> {
  const values = pick(row, table.creatable);
  const added = await ask("add", values);
  if ("serverRow" in added) {
    return { serverRow: added.serverRow, sent: { values, revision: row.local_revision } };
  }
  if (!("noRow" in added)) {
    return added;
  }
  const found = await ask("read", {});
  if ("noRow" in found) {
    return { refusal: { code: noSuchRow, message: "The server has a row with this key that this account cannot read." } };
  }
  return "serverRow" in found ? { newer: found.serverRow } : found;
}

// The server has no row to change here, or none that this account may change.
const noRowChanged = { refusal: { code: noSuchRow, message: "The server changed no row." } };

// Reads the row where the phone knows that the server has another version of
// it than its own.
async function readNewer(ask: Ask): Promise<Outcome> {
  const found = await ask("read", {});
  return "serverRow" in found ? { newer: found.serverRow } : "noRow" in found ? noRowChanged : found;
}

// Sends the columns this phone changed, for the version of the row that the
// person had in view. A successful update changes updated_at: sent again, the
// same request can never apply twice, even if the first answer never arrived.
// When the server has another version the row is read. merge.ts says what
// becomes of the two sides, and what still waits then goes once more, for that
// version: `shown` is what the phone showed before. A second collision waits
// for the next run.
async function sendChangedColumns(
  ask: Ask,
  tableName: SyncedTableName,
  table: SyncedTable,
  row: WaitingRow,
  changed: string[],
  previous: Attempt | null,
  shown: ServerRow | undefined,
): Promise<Outcome> {
  const own = Object.keys(readChanges(row.local_changes, table));
  // The rest of a care is compared with the server's, never written: only an
  // answer changes the question about it, and the removal of an event that a
  // checklist gave says something in its place (see care-answers.ts).
  const values = pick(row, decidedWith(tableName, own).length > 0 ? own : changed);
  const version = previous?.version ?? String(row.updated_at);
  // An ordinary new rename is last-writer-wins; a replay is not.
  const freshRename = tableName === "farm_members" && !previous && !shown && !own.includes("deleted_at");
  const patched = await (freshRename ? ask("change", values) : ask("change", values, version));
  if ("serverRow" in patched) {
    return { serverRow: patched.serverRow, sent: { values, revision: row.local_revision, shown } };
  }
  if (!("noRow" in patched)) {
    return patched;
  }
  if (shown) {
    return { error: "unknown" };
  }
  const found = freshRename ? noRowChanged : await readNewer(ask);
  return "newer" in found && found.newer.updated_at === version ? noRowChanged : found;
}

// A user may add records while a request is away. If this run has already
// passed the table of a new dependency, leave the child pending for the next
// run. The same when an animal or a task was changed: the server weighs a row
// against the sale, the sex or the plan it has at that moment. Missing or
// refused parents are not a reason to spin indefinitely. The removal of care
// that a checklist gave waits in the same way for that of its task: the server
// refuses it while the task is there. What something cost is nothing without it:
// it waits for as long as the farm has not taken that very thing, also when the
// farm refused it, and leaves the phone with it when the person gives it up. And
// a corrected birth waits for what makes room for it (see making-room.ts).
async function waitingForParent(tx: DatabaseCalls, table: SyncedTableName, row: WaitingRow, orderedSheep?: Set<number>) {
  const dependencies: [SyncedTableName, SqlValue][] = [];
  if (row.farm_id && table !== "farm_members") dependencies.push(["farms", row.farm_id]);
  if (row.sheep_id) dependencies.push(["sheep", row.sheep_id]);
  if (row.ewe_id) dependencies.push(["sheep", row.ewe_id]);
  if (row.ram_id) dependencies.push(["sheep", row.ram_id]);
  if (row.feed_item_id) dependencies.push(["feed_items", row.feed_item_id]);
  if (row.round_id) dependencies.push(["feed_rounds", row.round_id]);
  if (row.movement_id) dependencies.push(["feed_movements", row.movement_id]);
  if (row.task_id) dependencies.push(["farm_tasks", row.task_id]);
  if (row.item_id) dependencies.push(["upkeep_items", row.item_id]);
  // What a task became goes once the farm has let the task go.
  if (row.from_task_id) dependencies.push(["farm_tasks", row.from_task_id]);
  for (const [parent, id] of dependencies) {
    const unknown = parent === "sheep" || parent === "farm_tasks" ? "" : "and updated_at is null";
    if (!(await tx.first(`select 1 from ${parent} where id=? ${unknown} and local_state='pending'`, [id]))) continue;
    if (parent !== "sheep" || !(await makesRoomFor(tx, table, row, id))) return true;
  }
  if (table === "sheep" && (await waitsForRoom(tx, row.id))) return true;
  if (table === "finance_entries") {
    for (const [paidFor, id] of [
      ["sheep", row.sheep_id],
      ["sheep_health_records", row.health_record_id],
      ["upkeep_records", row.upkeep_record_id],
      ["upkeep_items", row.upkeep_item_id],
    ] as const) {
      if (id && (await tx.first(`select 1 from ${paidFor} where id=? and updated_at is null and local_state <> 'synced'`, [id]))) return true;
    }
    // What a payment is goes after the payment itself, as it was corrected last.
    if (
      settledBy(row) !== null &&
      (await tx.first("select 1 from finance_entries where id=? and local_state <> 'synced' and (updated_at is null or local_state='pending')", [
        row.replaces_id,
      ]))
    ) {
      return true;
    }
  }
  if (table === "sheep_health_records" && row.deleted_at) {
    const task = await tx.first(
      `select 1 from farm_task_animals a join farm_tasks t on t.id = a.task_id
       where a.health_record_id = ? and t.deleted_at is not null and t.local_state = 'pending'`,
      [row.id],
    );
    if (task) return true;
  }
  if (orderedSheep && (row.sire_id || row.dam_id)) {
    const added = await tx.all<{ arrival: number }>("select rowid as arrival from sheep where id in (?,?) and local_state='pending' and updated_at is null", [
      row.sire_id,
      row.dam_id,
    ]);
    return added.some((parent) => !orderedSheep.has(parent.arrival));
  }
  return false;
}

// Within the sheep table a corrected lamb can be older than a new parent.
// A bounded topological walk also handles a chain of offline births. Leave
// genuinely circular proposals for the database to refuse, never spin.
async function parentOrder(calls: DatabaseCalls) {
  const pending = await calls.all<{ arrival: number; id: string; sire_id: string | null; dam_id: string | null }>(
    `select rowid as arrival,id,sire_id,dam_id from sheep where local_state <> 'synced' and local_state='pending' order by rowid`,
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
    order.push(row.arrival);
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
// What is sent is noted first (see attempts.ts). An answer settles the note,
// and a request that certainly changed nothing leaves none. What stays without
// an answer may be on the server or not, and the next reading of the row says.
//
// Health events that had to wait for another row (see waitingForParent) get a
// second turn when every table has had its own: care that is removed together
// with its task goes in the same run, after it. So does a birth that waited for
// what makes room for it, and all that waited for that animal in its turn.
//
// The network is never waited for inside a transaction: the screens read and
// write the phone's database while a request is on its way.
export async function pushChanges(database: LocalDatabase, sendChange: SendChange, userId: string): Promise<PushResult> {
  const turns = [...pushedTables];
  for (const [turn, tableName] of turns.entries()) {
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
    // The rows that were read and go once more, for the version the server
    // has: each as the phone showed it before.
    const merged = new Map<number, ServerRow>();
    let lastArrival = 0;
    for (let position = 0; !animals || position < animals.length; position++) {
      // "<> 'synced'" says nothing more than "= 'pending'": those are the
      // words of the index on the rows that wait, which SQLite then uses
      // instead of reading a whole table of animals or weights.
      const next = await whileMine(async (transaction) => {
        const row = await transaction.first<WaitingRow>(
          `select rowid as arrival, ${table.columns.join(", ")}, local_state, local_revision, local_changes
           from ${tableName} ${animals ? "indexed by sheep_waiting_idx" : ""} where local_state <> 'synced' and local_state = 'pending' and rowid ${animals ? "=" : ">"} ?
           ${tableName === "sheep_health_records" ? `and not exists (select 1 from ${eventsOfChecks} e where e.event_id = sheep_health_records.id)` : ""}
           order by rowid limit 1`,
          [animals?.[position] ?? lastArrival],
        );
        if (!row) return null;
        if (await waitingForParent(transaction, tableName, row, orderedSheep)) return { defer: row.arrival };
        const forbidden = holdsMoney(tableName) && !(await ownsFarm(transaction, String(row.farm_id)));
        const key = keyOf(table, row);
        const previous = await attempted(transaction, tableName, key);
        const own = readChanges(row.local_changes, table);
        const changed = sentColumns(tableName, Object.keys(own));
        const fields = isMadeHere(table, row) ? table.creatable : changed;
        // The row still says what it said in the last request.
        const again = previous?.revision === row.local_revision;
        // Retry the very same tick even if a pull already delivered the
        // retired dose or the server changed the dates for safety.
        const retry = again ? previous.check : undefined;
        const check = tableName === "farm_task_animals" ? (retry ?? (await checkFor(transaction, row))) : null;
        // No answer came to the last request about this line, and the person has
        // ticked or unticked the animal again since: first what the farm made of
        // that request, then the new decision.
        if (check && previous && !again) return { unheard: row, removed: previous.check?.removed ?? null };
        // The same for a change of the event it takes back: whether the farm has
        // it says which care the undo is of.
        if (check?.removed && !retry && (await attempted(transaction, "sheep_health_records", [check.removed]))?.version) {
          return { unsettled: check.removed, before: row.arrival };
        }
        // The answer to a question about the care of an event goes first
        // and alone, as the one value it is (see care-answers.ts). The day
        // and what was given are inside it, never columns beside it: sent
        // twice, a column would be written twice.
        const answer = tableName === "sheep_health_records" && row.updated_at !== null && answerIn(row.plan_review) ? pick(row, ["plan_review"]) : null;
        // A tick gives its task a new version over there, and so does an animal
        // that is put on it. When a line is newer than the task, or a request
        // about one has no answer, the farm's version of the task is read
        // before anything is sent for the one the phone has. And the task after
        // one that comes back was made by the server as that one was done.
        const awaited = isMadeHere(table, row) && isFollowing(tableName, row);
        const outdated =
          awaited ||
          (tableName === "farm_tasks" &&
            row.updated_at !== null &&
            !merged.has(row.arrival) &&
            (await transaction.first(
              `select 1 from farm_task_animals a where a.task_id = ? and (a.updated_at > ?
             or exists (select 1 from sync_attempts t where t.table_name = 'farm_task_animals' and t.row_key = json_array(a.id)))`,
              [row.id, row.updated_at],
            )) !== null);
        if ((!again || (check && !retry)) && !outdated && fields.length && (row.updated_at !== null || table.creatable.length)) {
          await remember(transaction, tableName, key, farmOf(row), {
            revision: row.local_revision,
            version: row.updated_at === null ? null : String(row.updated_at),
            values: answer ?? pick(row, fields),
            ...(check ? { check } : previous ? { earlier: unanswered(previous) } : {}),
          });
        }
        // What is said of a price for a sale, or that the sale and its price are no more.
        const aboutSale =
          tableName === "sheep_prices" &&
          fields.includes("sale_price") &&
          (row.sale_price !== null || row.sale_id !== null || changed.includes("sale_price")) &&
          !saysNoSale(row, own);
        const blockedSale =
          aboutSale &&
          (await transaction.first(
            `select 1 from sheep where id=? and farm_id=? and local_state='refused'
           and (json_type(local_changes,'$.status') is not null or json_type(local_changes,'$.sale_date') is not null or json_type(local_changes,'$.sale_id') is not null)`,
            [row.sheep_id, row.farm_id],
          ));
        const wrongSale =
          aboutSale &&
          (await transaction.first(
            `select 1 from sheep where id=? and farm_id=? and
            (sale_id is not ? or (status='sold' and sale_id is null))`,
            [row.sheep_id, row.farm_id, row.sale_id],
          ));
        return {
          row,
          previous,
          again,
          changed,
          forbidden,
          blockedSale,
          wrongSale,
          check,
          answer,
          outdated,
        };
      });
      if (!next) return stopped;
      if (!next.result) {
        if (animals) continue;
        break;
      }
      if (next.result.defer !== undefined) {
        if (tableName === "sheep_health_records" && turns.length === pushedTables.length) turns.push(tableName);
        // A lamb can wait itself: a few rounds are enough for any family that is corrected at once.
        if (tableName === "sheep" && turns.lastIndexOf(tableName) === turn && turns.length < 4 * pushedTables.length) turns.push(...pushedTables);
        lastArrival = next.result.defer;
        continue;
      }
      if (next.result.unheard !== undefined) {
        const { id, arrival } = next.result.unheard;
        const stands = await readCheck(sendChange, id, next.result.removed);
        if ("error" in stands) return { ok: false, error: stands.error };
        const heard = await write(async (transaction) => {
          await hearLine(transaction, String(id), stands);
          return true;
        });
        if (!heard) return stopped;
        // The same row again: nothing about it is without an answer now.
        lastArrival = arrival - 1;
        continue;
      }
      if (next.result.unsettled !== undefined) {
        const { unsettled, before } = next.result;
        const stands = await readRow(sendChange, "sheep_health_records", unsettled);
        if ("error" in stands) return { ok: false, error: stands.error };
        const heard = await write(async (transaction) => {
          if (stands.row) await takeServerRow(transaction, "sheep_health_records", syncedTables.sheep_health_records, stands.row);
          await acknowledge(transaction, "sheep_health_records", [unsettled]);
          transaction.changed(["sheep_health_records"]);
          return true;
        });
        if (!heard) return stopped;
        lastArrival = before - 1;
        continue;
      }
      const { row, previous, again, changed, check } = next.result;
      lastArrival = row.arrival;

      const key = keyOf(table, row);
      const revision = row.local_revision;
      const madeHere = isMadeHere(table, row);
      // Only what this request adds to the note goes when it changed nothing.
      // The same request sent before may have arrived then: its note stays.
      const changedNothing = async () => {
        if (!again) {
          await write(async (transaction) => {
            await forget(transaction, tableName, key, farmOf(row), revision, previous);
            return false;
          });
        }
      };
      const request = { table: tableName, key: keyFor(table, row), columns: table.columns };
      const ask: Ask = async (action, values, version) => {
        const ended = settle(await sendChange({ ...request, action, values, ...(version === undefined ? {} : { version }) }), table, key);
        // No row for an answer about a care says that the server has it already.
        if (action !== "read" && ("noRow" in ended ? !next.result?.answer : "error" in ended && ended.nothingDone)) await changedNothing();
        return ended;
      };
      // Changes the row only if it is still the one that was read: one that has
      // changed since waits with its new values, and gets its own answer.
      const ifUnchanged = `where ${whereKey(table)} and local_state = 'pending' and local_revision = ?`;

      let outcome: Outcome;
      let checkAnswer: unknown;
      if (next.result.forbidden) {
        outcome = { refusal: { code: "42501", message: "Only the farm owner can send an amount." } };
      } else if (next.result.blockedSale) {
        outcome = { refusal: saleFirst };
      } else if (next.result.wrongSale) {
        outcome = { refusal: { code: "saleChanged", message: "Sale changed." } };
      } else if (check) {
        const values = pick(row, table.changeable);
        const answer = await sendChange({ ...request, action: row.updated_at === null ? "add" : "change", values, check });
        const ruling = settle(answer, table, key);
        if ("noRow" in ruling) return { ok: false, error: "unknown" };
        if ("error" in ruling && ruling.nothingDone) await changedNothing();
        if (answer.ok && Array.isArray(answer.rows)) checkAnswer = answer.rows[0];
        outcome =
          "serverRow" in ruling
            ? { ...ruling, sent: { revision, values } }
            : "refusal" in ruling
              ? await refusedCheck(sendChange, check, ruling.refusal)
              : ruling;
      } else if (next.result.answer) {
        // No version and no merge: the server rules on the whole answer
        // against the question as it stands there at that moment.
        const values = next.result.answer;
        let ruling = await ask("change", values);
        // It writes nothing for an answer it already has: the row is as it stands.
        const known = "noRow" in ruling;
        if (known) ruling = await ask("read", {});
        outcome = "serverRow" in ruling ? { serverRow: ruling.serverRow, sent: { values, revision, known } } : "noRow" in ruling ? noRowChanged : ruling;
      } else if (madeHere) {
        // Of a task that this phone expected, the farm's own is read first. Where it has
        // none, as the one before it was not done there after all, what the person said of it stands as a new one.
        const farms = next.result.outdated ? await ask("read", {}) : { noRow: true as const };
        outcome = "noRow" in farms ? await sendNewRow(ask, table, row) : "serverRow" in farms ? { newer: farms.serverRow } : farms;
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
        outcome = next.result.outdated
          ? await readNewer(ask)
          : await sendChangedColumns(ask, tableName, table, row, changed, previous, merged.get(row.arrival));
      }
      if ("error" in outcome) {
        return { ok: false, error: outcome.error };
      }

      const settled = outcome;
      // A feeding that somebody else noted too, under the same id, or that they had taken back: what is
      // left to say of it goes at once. The farm may count it on another row, and the reading after
      // this brings that one: until the next run the phone would show the feeding twice. The same of
      // what somebody else has planned as well.
      const isShared = (tableName === "feed_movements" && isWorkedOut(String(row.id))) || isPlanned(tableName, row);
      let onceMore = "newer" in settled && (!madeHere || next.result.outdated || isShared);
      const noted = await write(async (transaction) => {
        if ("newer" in settled) {
          return takeServerRow(transaction, tableName, table, settled.newer, undefined, "found");
        }
        if ("serverRow" in settled) {
          if (check && checkAnswer && (await settleCheck(transaction, check, checkAnswer, revision))) {
            // The tick still waits, for the version of the line that the farm has now.
            await takeServerRow(transaction, tableName, table, settled.serverRow, undefined, "conflict");
            await acknowledge(transaction, tableName, key);
            onceMore = true;
            return true;
          }
          return takeServerRow(transaction, tableName, table, settled.serverRow, settled.sent);
        }
        const taken = !!settled.current && (await takeServerRow(transaction, tableName, table, settled.current, undefined, "conflict"));
        if (check) await refuseCheck(transaction, check, settled.refusal, settled.kept ?? null, revision);
        // A request sent before this one may still be on the server, unheard.
        await forget(transaction, tableName, key, farmOf(row), revision, again ? null : previous);
        if (readingMarks.includes(tableName)) {
          // What was read is no longer on the server, which clears old notifications away:
          // it goes from here too, and nobody is asked about it.
          return (await transaction.run(`delete from ${tableName} where ${whereKey(table)}`, key)) > 0;
        }
        if (settled.refusal.code === taskStays && (await forgetEntryIn(transaction, String(row.id)))) {
          return true;
        }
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
      if (onceMore) {
        // The same row again, if something of it still waits.
        merged.set(row.arrival, row);
        if (animals) position -= 1;
        else lastArrival = row.arrival - 1;
      }
    }
  }
  return { ok: true };
}
