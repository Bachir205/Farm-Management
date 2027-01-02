// The task that comes after one that comes back. The server makes it when a task is done
// (0029_tasks_that_come_back.sql), under an id and for a day that follow from the task: so
// this phone can show it at once, without a connection, and two phones that finish the same
// task have one next task, not two. The tests hold the two against each other.
import { dayAfter, daysBetween } from "../calendar-date.ts";
import type { DatabaseCalls } from "../db/local-database";
import { isWorkedOut } from "../db/shared-ids.ts";

// The place in an id of the digit that says how it was made: 4 is by chance, 8 was worked out.
const version = 14;
const lastPart = 24;

export const followingId = (id: string): string =>
  `${id.slice(0, version)}8${id.slice(version + 1, lastPart)}${((parseInt(id.slice(lastPart), 16) + 1) % 2 ** 48).toString(16).padStart(12, "0")}`;

// Whether a row is the task after another one: its id was worked out. As long as it has no
// moment of the server, it is the server's to make, and this phone only expects it: what
// a person says of it in the meantime is a change of that task, and not a task of its own.
// One that somebody planned has such an id too, and is a task of theirs (see planned.ts).
export const isFollowing = (tableName: string, row: Readonly<Record<string, unknown>>): boolean =>
  tableName === "farm_tasks" && typeof row.id === "string" && isWorkedOut(row.id) && row.planned_item_id == null;

// So many days after the day of the one before, as often as it takes to be after the day
// that one was done.
export function followingDay(dueOn: string, everyDays: number, doneOn: string): string {
  const late = daysBetween(dueOn, doneOn) ?? 0;
  return dayAfter(dueOn, everyDays * Math.max(1, Math.ceil((late + 1) / everyDays))) ?? dueOn;
}

// Takes the task that this phone expected after this one off it, for the farm has none:
// one that somebody has written on since is a task of its own, and stays. How many went.
export const dropExpectedAfter = (calls: DatabaseCalls, taskId: string): Promise<number> =>
  calls.run("delete from farm_tasks where id = ? and updated_at is null and local_state = 'synced'", [followingId(taskId)]);

// Once the phone has read all that the farm has, a task that it still only expects is none
// of the farm's: the one before it was removed or taken back by someone else, or the word
// that it is done was refused. Unless that word has not been sent yet.
export async function dropUnexpected(calls: DatabaseCalls): Promise<void> {
  const madeHere = await calls.all<{ id: string; local_state: string }>("select id, local_state from farm_tasks where updated_at is null");
  const expected = madeHere.filter(({ local_state: state }) => state === "synced");
  if (expected.length === 0) {
    return;
  }
  const waiting = await calls.all<{ id: string }>(
    `select id from farm_tasks where local_state <> 'synced' and local_state = 'pending'
       and completed_at is not null and repeat_days is not null and deleted_at is null`,
  );
  const awaited = new Set(waiting.map(({ id }) => followingId(id)));
  const unexpected = expected.filter(({ id }) => !awaited.has(id));
  for (const { id } of unexpected) {
    await calls.run("delete from farm_tasks where id = ? and updated_at is null and local_state = 'synced'", [id]);
  }
  if (unexpected.length > 0) {
    calls.changed(["farm_tasks"]);
  }
}
