// A durable, per-row write intent. The row revision can advance while a
// request is away. Neither a timeout nor an app restart acknowledges it.
import type { DatabaseCalls, SqlValue } from "../db/local-database";
import type { TaskCheck } from "./task-checks.ts";

export type Attempt = { revision: number; version: string | null; values: Record<string, SqlValue>; check?: TaskCheck };

export async function attempted(calls: DatabaseCalls, table: string, key: SqlValue[]): Promise<Attempt | null> {
  const row = await calls.first<{ revision: number; version: string | null; sent: string }>(
    "select revision, version, sent from sync_attempts where table_name = ? and row_key = ?",
    [table, JSON.stringify(key)],
  );
  if (!row) return null;
  // Pre-upgrade attempts and ordinary changes store the column map directly.
  const sent = JSON.parse(row.sent);
  const payload = table === "farm_task_animals" && sent.check ? sent : { values: sent };
  return { revision: row.revision, version: row.version, ...payload };
}

export async function remember(calls: DatabaseCalls, table: string, key: SqlValue[], farmId: string, request: Attempt) {
  // A pull can change or retire the generated event before its receipt.
  // Retain the actual request, not just the checklist's changed columns.
  const payload = request.check ? { values: request.values, check: request.check } : request.values;
  await calls.run(
    `insert into sync_attempts (table_name,row_key,farm_id,revision,version,sent) values (?,?,?,?,?,?)
    on conflict (table_name,row_key) do update set revision=excluded.revision,version=excluded.version,sent=excluded.sent
    where excluded.table_name='farm_task_animals' and json_type(excluded.sent,'$.check')='object'`,
    [table, JSON.stringify(key), farmId, request.revision, request.version, JSON.stringify(payload)],
  );
}

export async function acknowledge(calls: DatabaseCalls, table: string, key: SqlValue[]) {
  await calls.run("delete from sync_attempts where table_name = ? and row_key = ?", [table, JSON.stringify(key)]);
}
