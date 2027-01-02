// One row of a synced table, on its way between the server and the phone: what
// an answer of the server must look like to be stored, and what the phone's
// row becomes when the server gives its own.
import type { DatabaseCalls, SqlValue } from "../db/local-database";

import { accountOn } from "../db/account.ts";
import { attempted, acknowledge, eventsOfChecks, unanswered, type Attempt } from "./attempts.ts";
import { careColumns } from "./care-answers.ts";
import { isFollowing } from "./following.ts";
import { afterReading, afterReply, conflict, effectOf, has, isOtherPlan, type LocalChanges, type Reading, type Sent, type ServerRow } from "./merge.ts";
import { isOnceMore, isPlanned, planApart } from "./planned.ts";
import { serverTimeInMilliseconds } from "./server-time.ts";
import { sharedIn } from "./shared-work.ts";
import { syncedTables, type SyncedTable } from "./tables.ts";

export { has, sameValue, type LocalChanges, type ServerRow } from "./merge.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isValue = (cell: unknown): cell is SqlValue => cell === null || typeof cell === "string" || typeof cell === "number";

// A row as the phone stores it, or null when the server's answer is not a row
// of this table. The moment and the ids are checked letter by letter: they go
// back to the server inside later requests.
export function toRow(value: unknown, table: SyncedTable): ServerRow | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const given = value as Record<string, unknown>;
  const row: ServerRow = {};
  for (const column of table.columns) {
    const cell = given[column];
    if (isValue(cell)) {
      row[column] = cell;
    } else if (typeof cell === "boolean") {
      row[column] = cell ? 1 : 0;
    } else {
      return null;
    }
  }
  const updatedAt = row.updated_at;
  if (typeof updatedAt !== "string" || serverTimeInMilliseconds(updatedAt) === null) {
    return null;
  }
  for (const column of table.key) {
    const id = row[column];
    if (typeof id !== "string" || !uuid.test(id)) {
      return null;
    }
  }
  return row;
}

// What local_changes says. A text that cannot be read counts as no change.
export function readChanges(text: string | null, table: SyncedTable): LocalChanges {
  if (!text) {
    return {};
  }
  let written: unknown;
  try {
    written = JSON.parse(text);
  } catch {
    return {};
  }
  if (typeof written !== "object" || written === null) {
    return {};
  }
  const changes: LocalChanges = {};
  for (const column of table.changeable) {
    const before = (written as Record<string, unknown>)[column];
    if (has(written, column) && isValue(before)) {
      changes[column] = before;
    }
  }
  return changes;
}

// True for a row that this phone made and the server has not taken yet. Only
// the server sets updated_at: a row without one has never been there. (A row
// the phone wrote ahead of the server has none either, like the owner's
// membership of a new farm: that one is 'synced', it only waits for the
// server's own row.)
export const isMadeHere = (table: SyncedTable, row: { updated_at?: SqlValue; local_state?: SqlValue }) =>
  table.creatable.length > 0 && row.updated_at === null && row.local_state !== "synced";

// The part of an SQL statement that picks one row, and the values that go with it.
export const whereKey = (table: SyncedTable) => table.key.map((column) => `${column} = ?`).join(" and ");
export const keyOf = (table: SyncedTable, row: Record<string, SqlValue>): SqlValue[] => table.key.map((column) => row[column]);

// Writes a row of the server over the phone's, with two exceptions. A row of
// the phone that has a change of its own is not for this statement: its
// changes are kept (see takeServerRow). And a row that the phone already has as
// it is is left alone, so that reading it again counts as no change. That is
// asked of every column, not of updated_at alone: a phone can have read the row
// with an earlier version of the app, which did not know all of them.
export function writeRowSql(tableName: string, table: SyncedTable): string {
  const others = table.columns.filter((column) => !table.key.includes(column));
  const every = (row: string) => `(${others.map((column) => `${row}.${column}`).join(", ")})`;
  return `insert into ${tableName} (${table.columns.join(", ")})
    values (${table.columns.map(() => "?").join(", ")})
    on conflict (${table.key.join(", ")}) do update set ${others.map((column) => `${column} = excluded.${column}`).join(", ")}
    where ${tableName}.local_state = 'synced' and ${every(tableName)} is not ${every("excluded")}`;
}

type PhoneRow = ServerRow & {
  local_state: string;
  local_error: string | null;
  local_revision: number;
  local_changes: string | null;
};

// When a checklist response was lost, the pull may be the first evidence
// of a longer withdrawal, of someone's correction or of a retired provisional
// dose. The checklist itself must still wait for the RPC receipt. Compare only
// this exact event to the sent values so a later, unsent note remains a local
// change.
async function careInFlight(tx: DatabaseCalls, row: ServerRow) {
  // Asked of the request itself: the tick may have been taken back since.
  const asked = await tx.first<{ sent: string }>(
    "select sent from sync_attempts where table_name = 'farm_task_animals' and farm_id = ? and json_extract(sent, '$.check.event.id') = ?",
    [row.farm_id, row.id],
  );
  const event = asked ? (JSON.parse(asked.sent) as Attempt).check?.event : null;
  return event && event.farm_id === row.farm_id && event.sheep_id === row.sheep_id ? event : null;
}

// An undo that waits on the line of a checklist takes the event of that line
// with it. When the line has nothing left to send and the farm still has the
// event, someone gave or kept that care since: it is on the animal again, as
// the farm has it. What else the person wrote on it waits for them to look at.
export async function takeBackRemoval(tx: DatabaseCalls, id: string): Promise<void> {
  const event = await tx.first<{ updated_at: string | null; deleted_at: string | null; local_changes: string | null }>(
    "select updated_at, deleted_at, local_changes from sheep_health_records where id = ?",
    [id],
  );
  const own = readChanges(event?.local_changes ?? null, syncedTables.sheep_health_records);
  if (!event || event.updated_at === null || event.deleted_at === null || !has(own, "deleted_at")) {
    return;
  }
  const { deleted_at: before, ...others } = own;
  const waits = Object.keys(others).length > 0;
  await tx.run(
    `update sheep_health_records set deleted_at = ?, local_state = ?, local_error = ?, local_changes = ?, local_revision = local_revision + 1
     where id = ?`,
    [before, waits ? "refused" : "synced", waits ? JSON.stringify(conflict) : null, waits ? JSON.stringify(others) : null, id],
  );
  tx.changed(["sheep_health_records"]);
}

// The person corrected an event, or answered a question about it, and took the
// tick that gave it back before the answer to that was here. The farm's row
// shows that the change arrived, and nothing else since: the undo is of that
// care, not of the one the farm had before it.
async function undoneAsSent(tx: DatabaseCalls, flight: Attempt, event: ServerRow): Promise<void> {
  const arrived = unanswered(flight)
    .map(effectOf)
    .some((asked) => has(asked, "withdrawal_until") && careColumns.every((column) => !has(asked, column) || asked[column] === event[column]));
  if (!arrived) {
    return;
  }
  await tx.run(
    `update task_checks set observed_plan = json_set(observed_plan, '$.removed.kind', ?, '$.removed.title', ?, '$.removed.day', ?,
       '$.removed.due', ?, '$.removed.until', ?, '$.removed.review', json_extract(?, '$.id'))
     where removed_id = ? and json_type(observed_plan, '$.removed') = 'object'`,
    [...careColumns.map((column) => event[column]), event.id],
  );
}

// What the phone knows beside the two sides of a row that was read (see Reading).
async function circumstances(
  tx: DatabaseCalls,
  tableName: string,
  row: PhoneRow,
  serverRow: ServerRow,
  source: Reading["source"],
): Promise<Pick<Reading, "given" | "ticked" | "hasAnimals" | "saleMoved" | "saleEnded">> {
  const known = { given: null, ticked: false, hasAnimals: false, saleMoved: false, saleEnded: false };
  if (tableName === "sheep_health_records" && source === "pull") {
    const ticked = await tx.first(`select 1 from ${eventsOfChecks} e where e.event_id = ?`, [row.id]);
    return { ...known, given: await careInFlight(tx, serverRow), ticked: !!ticked };
  }
  if (tableName === "farm_tasks") {
    const animal = await tx.first("select 1 from farm_task_animals where task_id = ? and farm_id = ? and deleted_at is null", [row.id, row.farm_id]);
    return { ...known, hasAnimals: !!animal };
  }
  if (tableName === "sheep_prices") {
    const underReview = row.local_state === "refused" && row.local_error !== null && JSON.parse(row.local_error).code === "saleChanged";
    const moved = await tx.first("select 1 from sheep where id = ? and farm_id = ? and sale_id is not ?", [row.sheep_id, row.farm_id, row.sale_id]);
    const ended = await tx.first(
      `select 1 from sheep where id = ? and farm_id = ? and sale_id is not ? and local_state = 'pending' and json_extract(local_changes, '$.sale_id') = ?`,
      [row.sheep_id, row.farm_id, serverRow.sale_id, serverRow.sale_id],
    );
    return { ...known, saleMoved: underReview || !!moved, saleEnded: !!ended };
  }
  return known;
}

// Gives the phone's row what the server says, and keeps what the phone has
// changed and the server has not taken yet (merge.ts has the rules). True when
// the phone's row changed.
//
// With `sent`, the row is the server's answer to what this phone sent. Without
// it the row was read, and `source` says on what occasion.
export async function takeServerRow(
  transaction: DatabaseCalls,
  tableName: string,
  table: SyncedTable,
  serverRow: ServerRow,
  sent?: Sent,
  source: Reading["source"] = "pull",
): Promise<boolean> {
  const key = keyOf(table, serverRow);
  const phoneRow = await transaction.first<PhoneRow>(
    `select ${table.columns.join(", ")}, local_state, local_error, local_revision, local_changes
     from ${tableName} where ${whereKey(table)}`,
    key,
  );
  if (!phoneRow) {
    if (sent) {
      // The row left the phone while its change was on the way: nothing to note.
      return false;
    }
    const added = await transaction.run(
      writeRowSql(tableName, table),
      table.columns.map((column) => serverRow[column]),
    );
    return added > 0;
  }
  if (!sent && phoneRow.updated_at === serverRow.updated_at) {
    // Read again: the phone has already been through this row of the server.
    // What it lacks of it, and nobody took away here, is a column that an
    // earlier version of the app did not know.
    const own = readChanges(phoneRow.local_changes, table);
    const missing = table.columns.filter((column) => phoneRow[column] === null && serverRow[column] !== null && !has(own, column));
    if (missing.length === 0) {
      return false;
    }
    const filled = await transaction.run(`update ${tableName} set ${missing.map((column) => `${column} = ?`).join(", ")} where ${whereKey(table)}`, [
      ...missing.map((column) => serverRow[column]),
      ...key,
    ]);
    return filled > 0;
  }

  const flight = await attempted(transaction, tableName, key);
  const waiting = phoneRow.local_state === "pending";
  // A reading is not the receipt for an atomic checklist request: the
  // receipt carries the canonical health id and any retired dose as well.
  // Retry the same RPC until that receipt arrives or the server refuses it.
  if (
    !sent &&
    source === "pull" &&
    flight &&
    waiting &&
    tableName === "farm_task_animals" &&
    (await transaction.first("select 1 from task_checks where item_id=?", key))
  ) {
    return false;
  }
  // Every request without an answer was for an older version of the row: from
  // here on none of them can change it any more.
  await acknowledge(transaction, tableName, key);
  const isPlan = !sent && isPlanned(tableName, phoneRow) && isMadeHere(table, phoneRow);
  if (isPlan && (isOtherPlan(tableName, phoneRow, serverRow) || (await isOnceMore(transaction, phoneRow, serverRow)))) {
    await planApart(transaction, phoneRow);
    await transaction.run(
      writeRowSql(tableName, table),
      table.columns.map((column) => serverRow[column]),
    );
    return true;
  }
  if (flight && tableName === "sheep_health_records") await undoneAsSent(transaction, flight, serverRow);

  const meeting = {
    tableName,
    changeable: table.changeable,
    mine: phoneRow,
    theirs: serverRow,
    before: readChanges(phoneRow.local_changes, table),
    madeHere: isMadeHere(table, phoneRow) && !isFollowing(tableName, phoneRow),
    revision: phoneRow.local_revision,
    me: sharedIn(tableName) ? await accountOn(transaction) : null,
  };
  const { changes, values, refusal } = sent
    ? afterReply(meeting, sent)
    : afterReading({ ...meeting, source, flight, waiting, ...(await circumstances(transaction, tableName, phoneRow, serverRow, source)) });
  const waits = Object.keys(changes).length > 0;
  // A change the server has refused stays refused until the user does something about it.
  const refused = waits && (refusal !== null || (!sent && phoneRow.local_state === "refused"));
  const others = table.columns.filter((column) => !table.key.includes(column));

  await transaction.run(
    `update ${tableName} set ${others.map((column) => `${column} = ?`).join(", ")}, local_state = ?, local_error = ?, local_changes = ?
     where ${whereKey(table)}`,
    [
      ...others.map((column) => (has(values, column) ? values[column] : has(changes, column) ? phoneRow[column] : serverRow[column])),
      !waits ? "synced" : refused ? "refused" : "pending",
      !refused ? null : refusal ? JSON.stringify(refusal) : phoneRow.local_error,
      waits ? JSON.stringify(changes) : null,
      ...key,
    ],
  );
  // The line of an animal that says what the farm says has no decision left to
  // send: what an old one was about must not stand for the next.
  if (tableName === "farm_task_animals" && !waits) {
    const link = await transaction.first<{ removed_id: string | null }>("select removed_id from task_checks where item_id = ?", key);
    await transaction.run("delete from task_checks where item_id = ?", key);
    if (link?.removed_id) await takeBackRemoval(transaction, link.removed_id);
  }
  // Only retire a queued file after our deletion was accepted, never on a
  // refusal or while the outcome is uncertain. The picture of an animal that
  // someone else deleted is settled when the pictures are sent (sheep-photos.ts).
  const removalSent = !!sent?.values.deleted_at || (flight !== null && unanswered(flight).some((request) => request.deleted_at));
  if (tableName === "sheep" && serverRow.deleted_at && phoneRow.deleted_at && removalSent) {
    const path = `${serverRow.farm_id}/${serverRow.id}.jpg`;
    if (await transaction.run("delete from pending_photo_uploads where photo_path=? and farm_id=?", [path, serverRow.farm_id])) {
      transaction.changed(["pending_photo_uploads"]);
    }
  }
  return true;
}
