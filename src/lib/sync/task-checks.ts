// A group decision owns its new dose until Postgres accepts both. Ordinary
// independent health entries never go through this path.
import type { DatabaseCalls } from "../db/local-database";
import { readChanges, takeServerRow, toRow, type ServerRow } from "./rows.ts";
import { syncedTables } from "./tables.ts";

export type TaskCheck = {
  item: ServerRow;
  event: ServerRow | null;
  generatedId: string | null;
  observedPlan: { due: string | null; until: string | null } | null;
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
// person got there first, Postgres returns their event as the canonical one.
export async function settleCheck(tx: DatabaseCalls, check: TaskCheck, answer: unknown, revision: number) {
  const table = syncedTables.sheep_health_records;
  const result = answer as { health?: unknown; retired?: unknown };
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
  if (same) {
    for (const id of [check.event?.id, check.removed]) {
      if (id && health?.id !== id && retired?.id !== id) {
        // The transaction confirmed this phone's generated event was not used.
        // Never remove a known server event or a subsequent local correction.
        await tx.run(
          `delete from sheep_health_records where id=? and farm_id=? and sheep_id=? and updated_at is null
          and (deleted_at is not null or local_revision=1)`,
          [id, check.item.farm_id, check.item.sheep_id],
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
  }
  tx.changed(["sheep_health_records"]);
}
