// A durable, per-row write intent. The row revision can advance while a
// request is away. Neither a timeout nor an app restart acknowledges it.
import type { DatabaseCalls, SqlValue } from "../db/local-database";
import type { TaskCheck } from "./task-checks.ts";

type Values = Record<string, SqlValue>;

// The last request about a row that has no answer: the revision the phone's
// row had, the version of the server's row it was for, and what it sent.
// `earlier` is what the ones before it sent, the oldest first, when they had no
// answer either. All were for the same version of the server's row, so the
// server took one of them at most.
export type Attempt = { revision: number; version: string | null; values: Values; earlier?: Values[]; check?: TaskCheck };

// What this phone sent of a row without an answer, the oldest first.
export const unanswered = ({ earlier = [], values }: Attempt): Values[] => [...earlier, values];

export async function attempted(calls: DatabaseCalls, table: string, key: SqlValue[]): Promise<Attempt | null> {
  const row = await calls.first<{ revision: number; version: string | null; sent: string }>(
    "select revision, version, sent from sync_attempts where table_name = ? and row_key = ?",
    [table, JSON.stringify(key)],
  );
  if (!row) return null;
  const { revision, version } = row;
  const sent = JSON.parse(row.sent);
  // Several requests are a list. A single one, and one that an earlier version
  // of the app wrote, is stored as its columns.
  if (Array.isArray(sent)) {
    return { revision, version, values: sent[sent.length - 1], earlier: sent.slice(0, -1) };
  }
  const payload = table === "farm_task_animals" && sent.check ? sent : { values: sent };
  return { revision, version, ...payload };
}

export async function remember(calls: DatabaseCalls, table: string, key: SqlValue[], farmId: string, request: Attempt) {
  // A pull can change or retire the generated event before its receipt.
  // Retain the actual request, not just the checklist's changed columns.
  const { values, check, earlier } = request;
  const payload = check ? { values, check } : earlier?.length ? unanswered(request) : values;
  await calls.run(
    `insert into sync_attempts (table_name,row_key,farm_id,revision,version,sent) values (?,?,?,?,?,?)
    on conflict (table_name,row_key) do update set revision=excluded.revision,version=excluded.version,sent=excluded.sent`,
    [table, JSON.stringify(key), farmId, request.revision, request.version, JSON.stringify(payload)],
  );
}

export async function acknowledge(calls: DatabaseCalls, table: string, key: SqlValue[]) {
  await calls.run("delete from sync_attempts where table_name = ? and row_key = ?", [table, JSON.stringify(key)]);
}

// Takes back the note of a request that certainly changed nothing: only what
// had no answer before it, `before`, is still open. Nothing to do when another
// note stands by now.
export async function forget(calls: DatabaseCalls, table: string, key: SqlValue[], farmId: string, revision: number, before: Attempt | null) {
  if ((await attempted(calls, table, key))?.revision !== revision) return;
  await (before ? remember(calls, table, key, farmId, before) : acknowledge(calls, table, key));
}

// The events that go with a tick or an undo of an animal on a checklist, each
// beside that animal's row: those of the decision that waits, and those of a
// request that never had an answer. They are sent with it, never by themselves.
export const eventsOfChecks = `(
  select item_id, health_id as event_id from task_checks
  union all select item_id, removed_id from task_checks
  union all select json_extract(row_key, '$[0]'), json_extract(sent, '$.check.event.id') from sync_attempts where table_name = 'farm_task_animals'
  union all select json_extract(row_key, '$[0]'), json_extract(sent, '$.check.removed') from sync_attempts where table_name = 'farm_task_animals')`;
