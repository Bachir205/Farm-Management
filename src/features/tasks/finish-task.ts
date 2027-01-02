// What follows from a task that is done, on the phone that says so. It is apart from
// task-records.ts for the upkeep, which ends a task that somebody planned of it (see
// ../farm/upkeep/planned-work.ts), and which the tasks read themselves.
import type { DatabaseCalls } from "@/lib/db/local-database";

import { dayOf } from "../../lib/calendar-date.ts";
import { dropExpectedAfter, followingDay, followingId } from "../../lib/sync/following.ts";
import { addExpectedRow } from "../../lib/sync/local-changes.ts";

export type Following = Record<"id" | "farm_id" | "title" | "kind" | "due_on", string> &
  Record<"species" | "notes" | "due_at" | "assigned_to" | "assigned_by" | "health_kind", string | null> &
  Record<"remind_before" | "repeat_days", number | null> & { important: number };
export const followingColumns =
  "id, farm_id, title, kind, species, due_on, notes, due_at, remind_before, repeat_days, important, assigned_to, assigned_by, health_kind";

// A task that comes back has a next one as soon as it is done. The server makes it
// (0029_tasks_that_come_back.sql): the phone writes down the one it expects, so that it is
// there without a connection, and the server's own takes its place. Taken back, what is only
// expected goes; what the server has made is the server's to take away. The next one of a
// task for several animals comes with the connection.
export async function expectNext(transaction: DatabaseCalls, task: Following, doneAt: string | null): Promise<void> {
  const next = { id: followingId(task.id) };
  // One that was expected before.
  if ((await dropExpectedAfter(transaction, task.id)) > 0) {
    transaction.changed(["farm_tasks"]);
  }
  if (doneAt === null || task.repeat_days === null || task.health_kind !== null) {
    return;
  }
  const isKnown =
    (await transaction.first("select 1 as found from farm_tasks where id = ?", [next.id])) ??
    (await transaction.first("select 1 as found from farm_task_animals where task_id = ? and deleted_at is null", [task.id]));
  if (isKnown) {
    return;
  }
  const { due_on: dueOn, repeat_days: everyDays, health_kind: _health, ...same } = task;
  await addExpectedRow(transaction, "farm_tasks", {
    ...same,
    ...next,
    repeat_days: everyDays,
    due_on: followingDay(dueOn, everyDays, dayOf(new Date(doneAt))),
    created_at: doneAt,
  });
}
