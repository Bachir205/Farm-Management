// One row of a synced table, on its way between the server and the phone: what
// an answer of the server must look like to be stored, and what the phone's
// row becomes when the server gives its own.
import type { DatabaseCalls, SqlValue } from "../db/local-database";

import { attempted, acknowledge } from "./attempts.ts";
import { answerIn, careColumns } from "./care-answers.ts";
import { serverTimeInMilliseconds } from "./server-time.ts";
import type { SyncedTable } from "./tables.ts";

// A row with the columns of the server.
// The outcome and both dates are one decision, never independent patches.
export function coupledColumns(table: string, fields: string[]) {
  if (table === "sheep_prices" && (fields.includes("sale_id") || fields.includes("sale_price"))) {
    return [...new Set([...fields, "sale_price", "sale_id"])];
  }
  // The answer to a question about a care is the question and the whole care.
  if (table === "sheep_health_records" && fields.includes("plan_review")) {
    return [...new Set([...fields, ...careColumns])];
  }
  const exit = ["status", "sale_date", "death_date", "sale_id"];
  return table === "sheep" && fields.some((field) => exit.includes(field)) ? [...new Set([...fields, ...exit])] : fields;
}
export type ServerRow = Record<string, SqlValue>;

// The columns of a row that the phone has changed, each with the value the
// server had before: what the phone's column local_changes holds, as JSON.
export type LocalChanges = Record<string, SqlValue>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isValue = (cell: unknown): cell is SqlValue => cell === null || typeof cell === "string" || typeof cell === "number";

// True when the object itself has this entry: "toString" is in every object.
export const has = (object: object, name: string) => Object.prototype.hasOwnProperty.call(object, name);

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
// it is (the server gives every change a new updated_at) is left alone, so
// that reading it again counts as no change.
export function writeRowSql(tableName: string, table: SyncedTable): string {
  const updates = table.columns.filter((column) => !table.key.includes(column)).map((column) => `${column} = excluded.${column}`);
  return `insert into ${tableName} (${table.columns.join(", ")})
    values (${table.columns.map(() => "?").join(", ")})
    on conflict (${table.key.join(", ")}) do update set ${updates.join(", ")}
    where ${tableName}.local_state = 'synced' and ${tableName}.updated_at is not excluded.updated_at`;
}

type PhoneRow = ServerRow & {
  local_state: string;
  local_error: string | null;
  local_revision: number;
  local_changes: string | null;
};

// When a checklist response was lost, the pull may be the first evidence
// of a longer withdrawal or of a retired provisional dose. The checklist
// itself must still wait for the RPC receipt. Compare only this exact event
// to the sent values so a later, unsent note remains a local change.
async function careInFlight(tx: DatabaseCalls, row: ServerRow) {
  const link = await tx.first<{ item_id: string }>("select item_id from task_checks where health_id=? and farm_id=?", [row.id, row.farm_id]);
  if (!link) return null;
  const check = (await attempted(tx, "farm_task_animals", [link.item_id]))?.check;
  const event = check?.event;
  if (!event || event.id !== row.id || event.farm_id !== row.farm_id || event.sheep_id !== row.sheep_id) return null;
  return event;
}

// Gives the phone's row what the server says, and keeps what the phone has
// changed and the server has not taken yet. True when the phone's row changed.
//
// Without `sent`, the row comes from a reading of the server. The columns the
// phone has changed keep the phone's value, and remember the server's new one
// as what was there before. A change the server already has (made on another
// phone too, or sent in a request whose answer was lost) is no longer one.
//
// With `sent`, the row is the server's answer to what this phone sent: the
// values, and the revision the phone's row had then. If the row has not
// changed since, the server has everything. If it has, each of those columns
// that no longer says what the server says is a change again, to send next
// time: the last thing the user did is what counts, also when it was to put a
// value back.
//
// A row this phone made (see isMadeHere) has no list of changes: the server
// had nothing. When the server's row meets it, as the answer to its sending
// or in a reading (the row got there in a request whose answer was lost),
// whatever the phone may change and says otherwise is a change from then on.
export async function takeServerRow(
  transaction: DatabaseCalls,
  tableName: string,
  table: SyncedTable,
  serverRow: ServerRow,
  sent?: { values: Record<string, SqlValue>; revision: number },
  source: "pull" | "collision" | "reply" | "saleChanged" = "pull",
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
    return false;
  }

  const first = isMadeHere(table, phoneRow);
  const before = readChanges(phoneRow.local_changes, table);
  const flight = await attempted(transaction, tableName, key);
  // An answer about a care waits whole. A reading in the meantime leaves what
  // the person confirmed together: the care, its day and its two dates. Only
  // the server's ruling on that very answer takes their place, all at once.
  const answering = tableName === "sheep_health_records" && answerIn(phoneRow.plan_review) !== null;
  const ruled = answering && !!sent && sent.values.plan_review === phoneRow.plan_review;
  // A reading is not the receipt for an atomic checklist request: the
  // receipt carries the canonical health id and any retired dose as well.
  // Retry the same RPC until that receipt arrives or the server refuses it.
  if (
    source === "pull" &&
    !sent &&
    flight &&
    tableName === "farm_task_animals" &&
    phoneRow.local_state === "pending" &&
    (await transaction.first("select 1 from task_checks where item_id=?", key))
  )
    return false;
  await acknowledge(transaction, tableName, key);
  const stillChanged: LocalChanges = {};
  const provisional =
    !sent && source === "pull" && tableName === "sheep_health_records" && (serverRow.plan_review || serverRow.deleted_at)
      ? await careInFlight(transaction, serverRow)
      : null;
  // A pull can succeed immediately after an ambiguous write failure. Do not
  // silently rebase a removal onto a new membership or an old edit onto a
  // confirmed correction made on a different device.
  const uncertain = source === "pull" && !first && !sent && flight && flight.version !== serverRow.updated_at;
  const newMembership = uncertain && tableName === "farm_members" && has(flight.values, "deleted_at") && !serverRow.deleted_at;
  // A change can arrive after its table was pushed but before the pull.
  // Do not silently refresh the timestamp under a competing proposal: the
  // next push would then match, although the user never saw this decision.
  const beforeFirstSend = source === "pull" && !flight && !sent && !first && phoneRow.local_state === "pending";
  const protectProposal = beforeFirstSend && ["sheep", "sheep_weight_records", "sheep_prices", "feed_purchase_costs"].includes(tableName);
  let overwritten = !!(beforeFirstSend && tableName === "farm_members" && has(before, "deleted_at") && !serverRow.deleted_at);
  if (!sent || phoneRow.local_revision !== sent.revision || answering) {
    const columns = first ? table.changeable : new Set(coupledColumns(tableName, [...Object.keys(before), ...Object.keys(sent?.values ?? {})]));
    for (const column of columns) {
      if (phoneRow[column] === serverRow[column]) continue;
      if (answering && careColumns.includes(column)) {
        if (!ruled) stillChanged[column] = serverRow[column];
        continue;
      }
      // The checklist transaction can lengthen the withdrawal period and
      // add a review. A newer local revision (e.g. a note typed during the
      // request) does not mean the user changed every field of this event.
      const recorded = sent?.values ?? provisional;
      if (recorded && tableName === "sheep_health_records" && has(recorded, column) && phoneRow[column] === recorded[column]) continue;
      if (newMembership && column === "deleted_at" && phoneRow[column] === flight.values[column]) continue;
      if (protectProposal && (!has(before, column) || before[column] !== serverRow[column])) overwritten = true;
      if (
        uncertain &&
        has(flight.values, column) &&
        serverRow[column] !== flight.values[column] &&
        (flight.revision === phoneRow.local_revision || serverRow[column] !== before[column])
      ) {
        overwritten = true;
      }
      // The companion row has a shared key, not a random id of its own.
      // Null defaults are not instructions to erase the other phone's price.
      if (first && tableName === "sheep_prices" && phoneRow[column] === null && !has(before, column)) continue;
      // For a newly created record, only edits since the outstanding add
      // are local changes. Never replay all original values over newer ones.
      if (
        first &&
        source !== "collision" &&
        flight &&
        tableName !== "sheep_prices" &&
        tableName !== "feed_purchase_costs" &&
        phoneRow[column] === flight.values[column]
      )
        continue;
      stillChanged[column] = serverRow[column];
    }
  }
  // Keep a refused sale proposal and its identity together even when the
  // other sale happens to have the same price. The farm's accepted values
  // remain in local_changes for the profile and the owner's discard action.
  const saleProposal =
    tableName === "sheep_prices" &&
    !sent &&
    (has(before, "sale_price") || has(before, "sale_id") || (first && (phoneRow.sale_price !== null || phoneRow.sale_id !== null)));
  const replaced =
    saleProposal &&
    (source === "saleChanged" ||
      (phoneRow.local_state === "refused" && phoneRow.local_error && JSON.parse(phoneRow.local_error).code === "saleChanged") ||
      (phoneRow.sale_id !== serverRow.sale_id && serverRow.sale_id !== null && !serverRow.deleted_at && serverRow.sale_id !== before.sale_id) ||
      !!(await transaction.first("select 1 from sheep where id=? and farm_id=? and sale_id is not ?", [
        phoneRow.sheep_id,
        phoneRow.farm_id,
        phoneRow.sale_id,
      ])));
  if (replaced) {
    stillChanged.sale_id = serverRow.sale_id;
    stillChanged.sale_price = serverRow.sale_price;
    stillChanged.deleted_at = serverRow.deleted_at;
  }
  const waits = Object.keys(stillChanged).length > 0;
  // A change the server has refused stays refused until the user does something about it.
  const amountConflict =
    first &&
    Object.keys(stillChanged).some(
      (column) =>
        (tableName === "feed_purchase_costs" || tableName === "sheep_prices") &&
        column !== "deleted_at" &&
        column !== "sale_id" &&
        // A companion inserted elsewhere can still have an unspecified
        // amount. But after a lost reply a later clear is indistinguishable
        // from an untouched null on an edited row. Require an owner decision.
        (serverRow[column] !== null || (source !== "collision" && flight && serverRow.created_at !== serverRow.updated_at)) &&
        serverRow[column] !== flight?.values[column],
    );
  const refused = waits && !sent && (phoneRow.local_state === "refused" || amountConflict || overwritten || replaced);
  const others = table.columns.filter((column) => !table.key.includes(column));

  await transaction.run(
    `update ${tableName} set ${others.map((column) => `${column} = ?`).join(", ")}, local_state = ?, local_error = ?, local_changes = ?
     where ${whereKey(table)}`,
    [
      ...others.map((column) => (has(stillChanged, column) ? phoneRow[column] : serverRow[column])),
      !waits ? "synced" : refused ? "refused" : "pending",
      replaced
        ? JSON.stringify({ code: "saleChanged", message: "Sale changed." })
        : amountConflict || overwritten
          ? JSON.stringify({ code: "conflict", message: "Another device changed this value." })
          : refused
            ? phoneRow.local_error
            : null,
      waits ? JSON.stringify(stillChanged) : null,
      ...key,
    ],
  );
  // Only retire a queued file after our deletion was accepted, never on a
  // refusal or while the outcome is uncertain. A remote deletion alone is
  // not approval to discard a capture on this phone.
  if (tableName === "sheep" && serverRow.deleted_at && phoneRow.deleted_at && (sent?.values.deleted_at || flight?.values.deleted_at)) {
    const path = `${serverRow.farm_id}/${serverRow.id}.jpg`;
    if (await transaction.run("delete from pending_photo_uploads where photo_path=? and farm_id=?", [path, serverRow.farm_id])) {
      transaction.changed(["pending_photo_uploads"]);
    }
  }
  return true;
}
