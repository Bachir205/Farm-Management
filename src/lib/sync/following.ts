// The task that comes after one that comes back. The server makes it when a task is done
// (0029_tasks_that_come_back.sql), under an id and for a day that follow from the task: so
// this phone can show it at once, without a connection, and two phones that finish the same
// task have one next task, not two. The tests hold the two against each other.
import { dayAfter, daysBetween } from "../calendar-date.ts";

// The place in an id of the digit that says how it was made: 4 is by chance, 8 was worked out.
const version = 14;
const lastPart = 24;

export const followingId = (id: string): string =>
  `${id.slice(0, version)}8${id.slice(version + 1, lastPart)}${((parseInt(id.slice(lastPart), 16) + 1) % 2 ** 48).toString(16).padStart(12, "0")}`;

// Whether a row is the task after another one: its id was worked out. As long as it has no
// moment of the server, it is the server's to make, and this phone only expects it: what
// a person says of it in the meantime is a change of that task, and not a task of its own.
export const isFollowing = (tableName: string, id: unknown): boolean => tableName === "farm_tasks" && typeof id === "string" && id.charAt(version) === "8";

// So many days after the day of the one before, as often as it takes to be after the day
// that one was done.
export function followingDay(dueOn: string, everyDays: number, doneOn: string): string {
  const late = daysBetween(dueOn, doneOn) ?? 0;
  return dayAfter(dueOn, everyDays * Math.max(1, Math.ceil((late + 1) / everyDays))) ?? dueOn;
}
