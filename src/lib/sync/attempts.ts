// A durable, per-row write intent. The row revision can advance while a
// request is away. Neither a timeout nor an app restart acknowledges it.
import type { DatabaseCalls, SqlValue } from "../db/local-database";

export type Attempt = { revision: number; version: string | null; values: Record<string, SqlValue> };

export async function attempted(calls: DatabaseCalls, table: string, key: SqlValue[]): Promise<Attempt | null> {
  const row = await calls.first<{ revision: number; version: string | null; sent: string }>(
    "select revision, version, sent from sync_attempts where table_name = ? and row_key = ?",
    [table, JSON.stringify(key)],
  );
  return row && { revision: row.revision, version: row.version, values: JSON.parse(row.sent) };
}

export async function remember(calls: DatabaseCalls, table: string, key: SqlValue[], farmId: string, request: Attempt) {
  await calls.run(
    `insert into sync_attempts (table_name,row_key,farm_id,revision,version,sent) values (?,?,?,?,?,?)
    on conflict (table_name,row_key) do nothing`,
    [table, JSON.stringify(key), farmId, request.revision, request.version, JSON.stringify(request.values)],
  );
}

export async function acknowledge(calls: DatabaseCalls, table: string, key: SqlValue[]) {
  await calls.run("delete from sync_attempts where table_name = ? and row_key = ?", [table, JSON.stringify(key)]);
}
