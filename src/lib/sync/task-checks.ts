// A group decision owns its new dose until Postgres accepts both. Ordinary
// independent health entries never go through this path.
import type { DatabaseCalls } from "../db/local-database";
import { acknowledge, attempted, type Attempt } from "./attempts.ts";
import { careColumns, sidesOfQuestion } from "./care-answers.ts";
import { changeRowIn, dropChangesIn, tryAgainIn } from "./local-changes.ts";
import type { Refusal } from "./push.ts";
import { has, readChanges, sameValue, takeBackRemoval, takeServerRow, toRow, type ServerRow } from "./rows.ts";
import { syncedTables } from "./tables.ts";

// The care of a tick that this phone took back, as the person had it in view:
// as the farm gave it or, when no answer to the tick had come, as this phone
// sent it. `review` is the id of the question it carried, and `version` that of
// the checklist's row, null when the farm had given it none. The server takes
// the undo only of that care: one that someone corrected since, or reported as
// well, does not go with it. An undo that waits since an earlier version of the
// app names no version. One of a care that this phone has not read yet names
// nothing else.
export type RemovedCare = {
  kind: string | null;
  title: string | null;
  day: string | null;
  due: string | null;
  until: string | null;
  review: string | null;
  version?: string | null;
};

// The dates the task planned when the animal was ticked, and what an undo removed.
type ObservedPlan = { due?: string | null; until?: string | null; removed?: RemovedCare };
const observedIn = (text: string | null | undefined): ObservedPlan => (text ? (JSON.parse(text) as ObservedPlan) : {});

export type TaskCheck = {
  item: ServerRow;
  event: ServerRow | null;
  generatedId: string | null;
  observedPlan: ObservedPlan | null;
  removed: string | null;
  removedRevision: number | null;
};

export async function checkFor(tx: DatabaseCalls, row: ServerRow): Promise<TaskCheck | null> {
  const link = await tx.first<{ health_id: string | null; removed_id: string | null; observed_plan: string | null }>(
    "select health_id,removed_id,observed_plan from task_checks where item_id=? and farm_id=?",
    [row.id, row.farm_id],
  );
  if (!link) return null;
  const event = link.health_id ? await tx.first<ServerRow>("select * from sheep_health_records where id=?", [link.health_id]) : null;
  const item: ServerRow = {};
  for (const column of syncedTables.farm_task_animals.columns) item[column] = row[column];
  const prior = link.removed_id
    ? await tx.first<{ local_revision: number }>("select local_revision from sheep_health_records where id=?", [link.removed_id])
    : null;
  // v9's last pending change records exactly which UUID the tick introduced.
  // Only attest a locally created, unedited provisional event. After a receipt
  // the original phone time has been replaced by the server's insert time.
  const history = readChanges(typeof row.local_changes === "string" ? row.local_changes : null, syncedTables.farm_task_animals);
  const generatedId =
    event &&
    typeof event.id === "string" &&
    row.health_record_id === event.id &&
    event.farm_id === row.farm_id &&
    event.sheep_id === row.sheep_id &&
    (row.updated_at === null || (history.done_at === null && history.health_record_id === null)) &&
    event.local_revision === 1 &&
    event.deleted_at === null &&
    (event.updated_at === null ? event.created_at === row.done_at : event.updated_at === event.created_at)
      ? event.id
      : null;
  return {
    item,
    event,
    generatedId,
    observedPlan: link.observed_plan ? JSON.parse(link.observed_plan) : null,
    removed: link.removed_id,
    removedRevision: prior?.local_revision ?? null,
  };
}

// The row of an animal on a checklist, as far as an undo needs it.
export type ChecklistRow = { id: string; health_record_id: string | null; updated_at: string | null };

// What an undo that waits for this row was for: a new tick on top of it keeps that.
export async function removedCareOf(tx: DatabaseCalls, itemId: string): Promise<RemovedCare | undefined> {
  const check = await tx.first<{ observed_plan: string | null }>("select observed_plan from task_checks where item_id = ?", [itemId]);
  return observedIn(check?.observed_plan).removed;
}

// True for an event that the farm never had, or has as removed.
async function goneAtTheFarm(tx: DatabaseCalls, id: string): Promise<boolean> {
  const event = await tx.first<{ updated_at: string | null; deleted_at: string | null; local_changes: string | null }>(
    "select updated_at, deleted_at, local_changes from sheep_health_records where id = ?",
    [id],
  );
  if (!event) {
    return false;
  }
  const before = readChanges(event.local_changes, syncedTables.sheep_health_records);
  return event.updated_at === null || (has(before, "deleted_at") ? before.deleted_at : event.deleted_at) !== null;
}

// The care the line holds, before anything of it changes. `asked` is the
// request about the line that has no answer yet. Null for a care that the farm
// can know nothing of: its tick was never sent.
async function careInView(tx: DatabaseCalls, item: ChecklistRow, asked: Attempt | null): Promise<RemovedCare | null> {
  const table = syncedTables.sheep_health_records;
  const event = await tx.first<ServerRow & { local_changes: string | null }>(
    `select ${table.columns.join(", ")}, local_changes from sheep_health_records where id = ?`,
    [item.health_record_id],
  );
  if (!event) {
    // The connection ended after the farm's line had been read, and before the
    // care it names: the person takes a tick back without having seen its care.
    return item.updated_at === null ? null : { kind: null, title: null, day: null, due: null, until: null, review: null, version: item.updated_at };
  }
  const care = event.updated_at === null ? asked?.check?.event : { ...event, ...readChanges(event.local_changes, table) };
  if (!care || care.id !== event.id) {
    return null;
  }
  const question = typeof care.plan_review === "string" ? (JSON.parse(care.plan_review) as { id?: string }).id : null;
  return {
    kind: String(care.kind),
    title: String(care.title),
    day: String(care.recorded_on),
    due: care.next_due_on as string | null,
    until: care.withdrawal_until as string | null,
    review: question ?? null,
    version: item.updated_at,
  };
}

// What a tick writes on the card of an animal.
export type GivenCare = Record<"kind" | "title" | "recorded_on" | "next_due_on" | "withdrawal_until", string | null>;

// Ticks an animal whose undo the farm did not take, as someone else reported
// that care too: the animal is done there, and the person now says the same.
// The undo is given up. True when that is all: only a care of another product,
// another day or other dates is still something to tell the farm.
export async function tickedAgain(tx: DatabaseCalls, itemId: string, care: GivenCare | null): Promise<boolean> {
  const item = await tx.first<{ updated_at: string | null; local_state: string; local_changes: string | null }>(
    "select updated_at, local_state, local_changes from farm_task_animals where id = ?",
    [itemId],
  );
  if (item?.local_state !== "refused" || item.updated_at === null || !readChanges(item.local_changes, syncedTables.farm_task_animals).done_at) {
    return false;
  }
  const link = await tx.first<{ removed_id: string | null }>("select removed_id from task_checks where item_id = ?", [itemId]);
  await tx.run("delete from task_checks where item_id = ?", [itemId]);
  await dropChangesIn(tx, "farm_task_animals", { id: itemId });
  if (link?.removed_id) await takeBackRemoval(tx, link.removed_id);
  if (!care) {
    return true;
  }
  const table = syncedTables.sheep_health_records;
  const event = await tx.first<ServerRow & { local_changes: string | null }>(
    `select ${table.columns.join(", ")}, local_changes from sheep_health_records
     where id = (select health_record_id from farm_task_animals where id = ?)`,
    [itemId],
  );
  const standing = event ? { ...event, ...readChanges(event.local_changes, table) } : null;
  return standing !== null && standing.deleted_at === null && Object.entries(care).every(([column, value]) => standing[column as keyof GivenCare] === value);
}

// Takes a tick back: the animal is to do again, and the event the tick wrote
// leaves it. Both wait as one decision, which says what care it was about.
//
// A tick that was never sent leaves nothing behind: what waits then is the undo
// of the one before it, if there was one. A tick that was sent may be on the
// farm, heard of or not, so the undo names it. What that request was to remove
// in its turn stays with the request, until it is known what became of it (see
// hearLine).
export async function undoTick(tx: DatabaseCalls, farmId: string, item: ChecklistRow, at: string): Promise<void> {
  const link = await tx.first<{ health_id: string | null; removed_id: string | null; observed_plan: string | null }>(
    "select health_id, removed_id, observed_plan from task_checks where item_id = ?",
    [item.id],
  );
  const asked = await attempted(tx, "farm_task_animals", [item.id]);
  const event = item.health_record_id;
  let removed = link?.removed_id ?? null;
  let care = observedIn(link?.observed_plan).removed ?? null;
  if (event !== null) {
    const sent = asked?.check?.event?.id === event;
    // An earlier version of the app kept no plan beside a tick, and sent its event by itself.
    if (!sent && link?.health_id === event && link.observed_plan !== null && (await goneAtTheFarm(tx, event))) {
      await dropChangesIn(tx, "sheep_health_records", { id: event });
    } else {
      const inView = await careInView(tx, item, asked);
      await changeRowIn(tx, "sheep_health_records", { id: event }, { deleted_at: at });
      if (sent || removed === null) {
        removed = event;
        care = inView;
      }
    }
  }
  await changeRowIn(tx, "farm_task_animals", { id: item.id }, { done_at: null, health_record_id: null });
  // Nothing is left to say, or only that the animal is on the list: that goes
  // like any new row.
  const settled = await tx.first("select 1 from farm_task_animals where id = ? and local_state = 'synced'", [item.id]);
  if (settled || (item.updated_at === null && !asked && removed === null)) {
    await tx.run("delete from task_checks where item_id = ?", [item.id]);
    if (link?.removed_id) await takeBackRemoval(tx, link.removed_id);
    return;
  }
  await tx.run(
    `insert into task_checks (item_id, farm_id, removed_id, observed_plan) values (?, ?, ?, ?)
     on conflict (item_id) do update set health_id = null, removed_id = excluded.removed_id, observed_plan = excluded.observed_plan`,
    [item.id, farmId, removed, care ? JSON.stringify({ removed: care }) : null],
  );
  // An older undo that the farm refused under the tick is asked again with the row.
  if (removed !== null && removed !== event) await tryAgainIn(tx, "sheep_health_records", { id: removed });
}

// The farm did not take a tick, or has someone else's event for it, and this
// phone has taken that tick back since: nothing of it is left to undo there.
// What the request was itself to remove waits again, as it did before.
async function forgetTick(tx: DatabaseCalls, sent: TaskCheck): Promise<void> {
  const id = sent.event?.id;
  if (typeof id !== "string") {
    return;
  }
  if ((await tx.first("select 1 from sheep_health_records where id = ? and deleted_at is not null", [id])) && (await goneAtTheFarm(tx, id))) {
    await dropChangesIn(tx, "sheep_health_records", { id });
  }
  const link = await tx.first<{ observed_plan: string | null }>("select observed_plan from task_checks where item_id = ? and removed_id = ?", [
    sent.item.id,
    id,
  ]);
  if (link) {
    const plan = observedIn(link.observed_plan);
    delete plan.removed;
    if (sent.observedPlan?.removed) {
      plan.removed = sent.observedPlan.removed;
    }
    await tx.run("update task_checks set removed_id = ?, observed_plan = ? where item_id = ?", [
      sent.removed,
      Object.keys(plan).length > 0 ? JSON.stringify(plan) : null,
      sent.item.id,
    ]);
  }
}

// The event that an undo was for, once the farm has taken that undo: it is
// removed there too and nothing of it still waits, or someone gave or kept that
// care since, and it stays.
async function hearRemoved(tx: DatabaseCalls, event: ServerRow): Promise<void> {
  if (event.deleted_at === null) {
    await takeBackRemoval(tx, String(event.id));
  }
  await takeServerRow(tx, "sheep_health_records", syncedTables.sheep_health_records, event, undefined, "conflict");
  tx.changed(["sheep_health_records"]);
}

// What the farm has now, where a request about an animal on a checklist had no
// answer or was refused: the animal's row, and the event the request was to
// remove. Null for what it does not have, or was not asked for.
export type StandingCheck = { line: ServerRow | null; removed: ServerRow | null };

// What became of the last request about an animal on a checklist, when no
// answer came to it and the person has ticked or unticked the animal again
// since. The new decision goes after this, so never two requests wait for an
// answer. When the farm says something else than what was asked, the decision
// still goes with the version this phone knew: the server rules on it.
export async function hearLine(tx: DatabaseCalls, itemId: string, { line, removed }: StandingCheck): Promise<void> {
  const asked = await attempted(tx, "farm_task_animals", [itemId]);
  if (!asked) {
    return;
  }
  const said = asked.check?.item ?? asked.values;
  const doneAt = said.done_at ?? null;
  const arrived = line !== null && sameValue("done_at", line.done_at, doneAt) && (doneAt === null || line.health_record_id === (said.health_record_id ?? null));
  if (arrived) {
    if (removed) await hearRemoved(tx, removed);
    await takeServerRow(tx, "farm_task_animals", syncedTables.farm_task_animals, line, undefined, "conflict");
  } else if (asked.check) {
    await forgetTick(tx, asked.check);
  }
  await acknowledge(tx, "farm_task_animals", [itemId]);
}

export function checkPayload(check: TaskCheck) {
  const { item, event, removed } = check;
  return {
    ...item,
    removed_id: removed,
    generated_id: check.generatedId,
    observed_plan: check.observedPlan,
    event: event ? Object.fromEntries(syncedTables.sheep_health_records.creatable.map((name) => [name, event[name]])) : null,
  };
}

// Only replace the provisional local id of an automatic dose. If another
// person got there first, Postgres returns their event as the canonical one,
// and says that it weighed what this phone reported beside it. True when the
// person corrected that report after it was sent: the farm has to hear it as it
// is now, so the event stays and the line is sent once more.
export async function settleCheck(tx: DatabaseCalls, check: TaskCheck, answer: unknown, revision: number): Promise<boolean> {
  const table = syncedTables.sheep_health_records;
  const result = answer as { health?: unknown; retired?: unknown; weighed?: unknown };
  const health = toRow(result.health, table);
  const retired = toRow(result.retired, table);
  const same = await tx.first("select 1 from farm_task_animals where id=? and local_revision=?", [check.item.id, revision]);
  for (const row of [retired, health]) {
    if (!row || row.farm_id !== check.item.farm_id || row.sheep_id !== check.item.sheep_id) continue;
    const event = check.event;
    const sent =
      event?.id === row.id
        ? { revision: Number(event.local_revision), values: event }
        : row.id === check.removed && check.removedRevision !== null
          ? { revision: check.removedRevision, values: { deleted_at: row.deleted_at } }
          : undefined;
    await takeServerRow(tx, "sheep_health_records", table, row, sent);
  }
  // An undo sent again after its answer was lost: the farm took it then, and
  // has the event all the same. Someone gave or kept that care since.
  if (check.removed !== null && health?.id !== check.removed && retired?.id !== check.removed) {
    await takeBackRemoval(tx, check.removed);
  }
  if (same) {
    const reported = result.weighed === true && health && health.id !== check.event?.id ? check.event : null;
    if (reported) {
      const said = await tx.first<ServerRow>(
        `select ${careColumns.join(", ")} from sheep_health_records where id = ? and updated_at is null and deleted_at is null`,
        [reported.id],
      );
      if (said && careColumns.some((column) => said[column] !== reported[column])) {
        tx.changed(["sheep_health_records"]);
        return true;
      }
    }
    for (const id of [check.event?.id, check.removed]) {
      if (id && health?.id !== id && retired?.id !== id) {
        // The transaction confirmed this phone's generated event was not used.
        // Never remove a known server event or a subsequent local correction
        // that the farm has not weighed.
        await tx.run(
          `delete from sheep_health_records where id=? and farm_id=? and sheep_id=? and updated_at is null
          and (deleted_at is not null or local_revision=1 or (? and notes is null))`,
          [id, check.item.farm_id, check.item.sheep_id, id === reported?.id ? 1 : 0],
        );
        // Notes entered on the provisional dose must not become a second
        // injection. Leave them for the person to reconcile, not the sender.
        await tx.run(
          `update sheep_health_records set local_state='refused', local_error=?
            where id=? and farm_id=? and sheep_id=? and updated_at is null and local_revision>1`,
          [JSON.stringify({ code: "otherDose", message: "Already recorded by another device." }), id, check.item.farm_id, check.item.sheep_id],
        );
      }
    }
    await tx.run("delete from task_checks where item_id=?", [check.item.id]);
  } else if (check.event && health?.id !== check.event.id) {
    // Someone else's event stands for a tick that this phone has taken back since.
    await forgetTick(tx, check);
  }
  tx.changed(["sheep_health_records"]);
  return false;
}

// The server did not take a tick or an undo. The checklist's row has its base
// from the farm already (see push.ts); this is for the events. The one a tick
// wrote waits for the person, unless the farm has it as removed. The one an
// undo removed is the farm's again, `kept`, whatever someone made of it since:
// what it says of the animal has to show on this phone at once. When the farm
// never had it, the tick itself never arrived, and nothing of it is left.
export async function refuseCheck(tx: DatabaseCalls, check: TaskCheck, refusal: Refusal, kept: ServerRow | null, revision: number): Promise<void> {
  const item = await tx.first<{ local_state: string; local_revision: number }>("select local_state, local_revision from farm_task_animals where id = ?", [
    check.item.id,
  ]);
  if (!item) {
    return;
  }
  if (item.local_revision !== revision) {
    // The person ticked or unticked again meanwhile: that is sent next, whole.
    // It may be nothing, when the farm's line says the same already: then no
    // undo is left to take the event with it either.
    await forgetTick(tx, check);
    if (kept && !(await tx.first("select 1 from task_checks where item_id = ? and removed_id = ?", [check.item.id, check.removed]))) {
      await hearRemoved(tx, kept);
    }
    return;
  }
  const reason = JSON.stringify(refusal);
  if (check.event && item.local_state !== "synced") {
    // Also when the person has written on it since it was sent. It only goes
    // with its tick: left waiting by itself, it would wait for ever.
    await tx.run(
      `update sheep_health_records set local_state = 'refused', local_error = ?
       where id = ? and not (local_state = 'synced' and deleted_at is not null)`,
      [reason, check.event.id],
    );
  }
  if (check.removed !== null) {
    if (kept) {
      await takeServerRow(tx, "sheep_health_records", syncedTables.sheep_health_records, kept, undefined, "conflict");
    } else {
      await tx.run("delete from sheep_health_records where id = ? and updated_at is null and deleted_at is not null", [check.removed]);
    }
    await tx.run(
      `update sheep_health_records set local_state = 'refused', local_error = ?
       where id = ? and local_revision = ? and local_state <> 'synced' and updated_at is not null`,
      [reason, check.removed, check.removedRevision],
    );
  }
  if (item.local_state === "synced") {
    await tx.run("delete from task_checks where item_id = ?", [check.item.id]);
  }
  tx.changed(["sheep_health_records"]);
}

// Gives up what this phone said of an animal's row, with the events that go
// with it: all are again as the farm has them, and an event the farm never had
// leaves the phone. False when the phone has no such row.
export async function dropCheckIn(tx: DatabaseCalls, itemId: string): Promise<boolean> {
  const link = await tx.first<{ health_id: string | null; removed_id: string | null }>("select health_id, removed_id from task_checks where item_id = ?", [
    itemId,
  ]);
  for (const id of [link?.health_id, link?.removed_id]) {
    if (id) {
      await dropChangesIn(tx, "sheep_health_records", { id });
    }
  }
  await tx.run("delete from task_checks where item_id = ?", [itemId]);
  return dropChangesIn(tx, "farm_task_animals", { id: itemId });
}

export type ReportedCare = { itemId: string; healthId: string; kind: string; title: string; day: string };

// The care of a tick that the server refused, when it can still be recorded on
// the animal by itself: the animal has left the flock, its task has changed
// under the tick, or someone else took the tick back before its answer came
// (the farm then has the event as removed). Not when the farm has it as given,
// or when someone else's tick of the same animal stands: that would be a
// second dose.
export async function reportedCare(tx: DatabaseCalls, farmId: string, of: { item: string } | { health: string }): Promise<ReportedCare | null> {
  const [column, id] = "item" in of ? ["item_id", of.item] : ["health_id", of.health];
  const found = await tx.first<ReportedCare & { updated_at: string | null; done_at: string | null; local_changes: string | null }>(
    `select c.item_id as itemId, h.id as healthId, h.kind, h.title, h.recorded_on as day, a.updated_at, a.done_at, a.local_changes
     from task_checks c join farm_task_animals a on a.id = c.item_id and a.farm_id = c.farm_id
       join sheep_health_records h on h.id = c.health_id and h.farm_id = c.farm_id
       join sheep s on s.id = h.sheep_id and s.farm_id = h.farm_id
     where c.${column} = ? and c.farm_id = ? and a.local_state = 'refused' and h.deleted_at is null
       and (h.updated_at is null or json_extract(h.local_changes, '$.deleted_at') is not null) and s.deleted_at is null`,
    [id, farmId],
  );
  if (!found || found.updated_at === null) {
    return null;
  }
  const before = readChanges(found.local_changes, syncedTables.farm_task_animals);
  const doneOnTheFarm = has(before, "done_at") ? before.done_at : found.done_at;
  const { itemId, healthId, kind, title, day } = found;
  return doneOnTheFarm === null ? { itemId, healthId, kind, title, day } : null;
}

// Before the tick was taken back, someone else can have reported that care with
// another date. The farm then has the event as removed, with the question about
// the two, and takes no other care while it asks. What this phone reported is one
// of the sides: the event comes back as the farm has it, with the question and the
// longer "Do not sell", at once also without a connection. False when the person
// has written on it since. The farm would refuse that: it stays with them, beside
// what the farm has, until they answer.
async function comesWithItsQuestion(tx: DatabaseCalls, id: string): Promise<boolean> {
  const table = syncedTables.sheep_health_records;
  const event = await tx.first<ServerRow & { local_changes: string | null }>(
    `select ${table.columns.join(", ")}, local_changes from sheep_health_records where id = ?`,
    [id],
  );
  const before = readChanges(event?.local_changes ?? null, table);
  const own = careColumns.filter((column) => has(before, column));
  const farms = { ...event, ...before };
  const sides = !event || own.length === 0 || own.includes("plan_review") ? null : sidesOfQuestion(event.plan_review, farms);
  if (!event || !sides) {
    return true;
  }
  if (!sides.some((side) => Object.entries(side).every(([column, value]) => event[column] === value))) {
    return false;
  }
  await changeRowIn(tx, "sheep_health_records", { id }, Object.fromEntries(own.map((column) => [column, farms[column]])));
  return true;
}

// Lets that care go on its own: the event is sent like one entered by hand,
// and the animal's row of the task is again as the farm has it.
export async function releaseCare(tx: DatabaseCalls, farmId: string, of: { item: string } | { health: string }): Promise<boolean> {
  const care = await reportedCare(tx, farmId, of);
  if (!care) {
    return false;
  }
  const link = await tx.first<{ removed_id: string | null }>("select removed_id from task_checks where item_id = ?", [care.itemId]);
  await tx.run("delete from task_checks where item_id = ?", [care.itemId]);
  if (link?.removed_id) {
    await dropChangesIn(tx, "sheep_health_records", { id: link.removed_id });
  }
  await dropChangesIn(tx, "farm_task_animals", { id: care.itemId });
  if (await comesWithItsQuestion(tx, care.healthId)) await tryAgainIn(tx, "sheep_health_records", { id: care.healthId });
  return true;
}
