// What somebody planned of a cleaning or of a service, beside the day on which that comes back by
// itself. The plan is a task (see planned.ts). As long as the two are for one day they are one thing to
// do, and the task stands for it, with what was written on it. Nobody writes down that they are one: it
// is worked out from the two days, here and on the server (0046_one_work_a_day.sql), whoever changed
// either of them. When the days are two, there are two to do.
//
// Done by this app, one such work is two rows: the task is done, and the entry has a record of that day,
// under the id of the press that said so. By that id they go together, also when they are taken back. An
// app of before ends the task alone: the entry goes by that as well, once the day of the task is its own.
// And where whoever noted the work had not heard of the task, or whoever planned it that it was done, the
// farm ends the task by that record: then it is as if they had known.
import type { DatabaseCalls } from "@/lib/db/local-database";
import type { TaskPlan } from "../../tasks/task-records";

import { dayAfter, dayOf, daysBetween } from "../../../lib/calendar-date.ts";
import { farmsRows } from "../../../lib/sync/farms-rows.ts";
import { addRow, changeRowIn } from "../../../lib/sync/local-changes.ts";
import { notesByEach, notesIn, textOfNotes, type NoteBy } from "../../../lib/sync/planned.ts";
import { notesOf, wordIn } from "../../../lib/sync/shared-work.ts";
import { endIn, isSaidHere, takeBackIn, takeBackRowIn } from "../../../lib/sync/take-back.ts";
import { expectNext, followingColumns, type Following } from "../../tasks/finish-task.ts";

// What is written beside a task, and by whom, where several people wrote it (see planned.ts).
export type PlanNotes = { notes: string | null; notesBy?: readonly NoteBy[] };
export function planNotes(notes: string | null, by: string | null): PlanNotes {
  const notesBy = notesByEach({ notes, notes_by: by });
  return { notes, ...(notesBy === null ? {} : { notesBy }) };
}
// The same of all that one record ended: the farm can have two tasks of that day by then.
export function notesOfPlans(plans: readonly Record<"notes" | "notes_by", string | null>[]): PlanNotes {
  if (plans.length === 1) {
    return planNotes(plans[0].notes, plans[0].notes_by);
  }
  const notesBy = plans.flatMap(notesIn).flatMap(({ by, text }) => (text === null ? [] : [{ by, text }]));
  return { notes: textOfNotes(notesBy.map((note) => ({ plans: [], ...note }))), ...(notesBy.length > 1 ? { notesBy } : {}) };
}

// The task that stands for the next turn of an entry, and what was said of it.
export type TurnPlan = TaskPlan & PlanNotes & { taskId: string };

// Where an entry stands: the last day it was done and the day it is due next. The task that was planned for that very day. And
// those that are done without a record, and that its days go by, each with the day it was done: its history says so.
export type Turn = { lastDoneOn: string | null; dueOn: string | null; plan?: TurnPlan; ended?: Ended[] };
export type Ended = { taskId: string; day: string };

// Whether the record `r` is of a press that ended the task `t`. It can be one that waits to be told to the farm.
export const isRecordOf = (r: string, t: string) =>
  `(${r}.item_id = ${t}.planned_item_id and ${r}.kind = 'done' and ${r}.deleted_at is null
    and (${r}.id = ${t}.note_id or instr(${t}.also_noted, ${r}.id) > 0 or instr(${t}.my_word, ${r}.id) > 0))`;

// What was planned of the entry `i` and can change where it stands, as the farm has it: what is still to do, and what is
// done without a record of its own. `records` is what was noted of the entries, and `lastDone` the last day of them.
export const plansSql = (records: string, lastDone: string) => `(
    select json_group_array(json_object('taskId', p.id, 'day', p.due_on, 'doneAt', p.completed_at, 'notes', p.notes, 'notesBy', p.notes_by, 'dueAt', p.due_at,
      'remindBefore', p.remind_before, 'repeatDays', p.repeat_days, 'isImportant', p.important, 'assignedTo', p.assigned_to))
    from ${farmsRows("farm_tasks")} p
    where p.planned_item_id = i.id and p.farm_id = i.farm_id and p.planned_act = 'done' and p.deleted_at is null and (p.completed_at is null
      or (p.due_on > coalesce(${lastDone}, '') and not exists (select 1 from ${records} r where ${isRecordOf("r", "p")}))))`;

type PlanRow = Omit<TurnPlan, "isImportant" | "notesBy"> & { notesBy: string | null; day: string; doneAt: string | null; isImportant: number };
const planOf = ({ taskId, notes, notesBy, dueAt, remindBefore, repeatDays, isImportant, assignedTo }: PlanRow): TurnPlan => ({
  ...{ taskId, dueAt, remindBefore, repeatDays, assignedTo },
  ...planNotes(notes, notesBy),
  isImportant: isImportant !== 0,
});
const momentOf = ({ doneAt }: PlanRow): number => (doneAt === null ? 0 : Date.parse(doneAt));
type Schedule = { lastDone: string | null; everyDays: number | null; firstDueOn: string };

// An entry is due so many days after it was done last. Where what was planned for that day is done, without a record, that turn
// is over: it was done on the day somebody said so, and the next one is counted from there. It is never the day that is over,
// also when it was done on the same day as the turn before.
export function turnOf({ lastDone, everyDays, firstDueOn }: Schedule, plans: string | null): Turn {
  if (everyDays === null) {
    return { lastDoneOn: lastDone, dueOn: null };
  }
  // What was done last is first, as in the history of an entry: in the same order on every phone, whichever came there first.
  const planned = (plans === null ? [] : (JSON.parse(plans) as PlanRow[])).sort(
    (one, other) => momentOf(other) - momentOf(one) || (one.taskId < other.taskId ? -1 : 1),
  );
  const ended: Ended[] = [];
  let lastDoneOn = lastDone;
  let dueOn = lastDone === null ? firstDueOn : dayAfter(lastDone, everyDays);
  for (;;) {
    const due = dueOn;
    const ofThatDay = planned.filter((plan) => plan.day === due);
    const done = ofThatDay.flatMap(({ taskId, doneAt }) => (doneAt === null ? [] : [{ taskId, day: dayOf(new Date(doneAt)) }]));
    const last = done
      .map(({ day }) => day)
      .sort()
      .at(-1);
    if (due === null || last === undefined) {
      const open = ofThatDay.find(({ doneAt }) => doneAt === null);
      return { lastDoneOn, dueOn, ...(open ? { plan: planOf(open) } : {}), ...(ended.length > 0 ? { ended } : {}) };
    }
    ended.push(...done);
    lastDoneOn = lastDoneOn === null || lastDoneOn < last ? last : lastDoneOn;
    const next: string | null = dayAfter(lastDoneOn, everyDays);
    dueOn = next !== null && next > due ? next : dayAfter(due, everyDays);
  }
}

// Whether what was done on that day is for the turn that is due: where it is nearer to it than to the one before, as
// with the wash of a sheep (see washing-records.ts). A record of long ago that somebody adds does not end what is planned.
export function isOfTurn(day: string, { lastDoneOn, dueOn }: Turn, everyDays: number): boolean {
  const before = lastDoneOn ?? (dueOn === null ? null : dayAfter(dueOn, -everyDays));
  return before !== null && (lastDoneOn === null || day > lastDoneOn) && (daysBetween(before, day) ?? 0) * 2 >= everyDays;
}

// --- The two rows of one work ---------------------------------------------------------------------

// Who says it, by the id of their press, and the moment by the phone's clock.
type Press = { me: string; note: string; at: string };

// Ends the task that was planned for this turn, by the press that noted the work of its entry. One that the server
// refused something of waits for the person who wrote that, and one for several animals is done with the last of them.
export async function finishPlanIn(transaction: DatabaseCalls, { taskId }: TurnPlan, { note, at }: Press): Promise<void> {
  const task = await transaction.first<Following>(
    `select ${followingColumns} from farm_tasks where id = ? and completed_at is null and deleted_at is null and local_state <> 'refused'
       and not exists (select 1 from farm_task_animals a where a.task_id = farm_tasks.id and a.deleted_at is null)`,
    [taskId],
  );
  if (task) {
    await changeRowIn(transaction, "farm_tasks", { id: taskId }, { completed_at: at, note_id: note, my_word: null });
    await expectNext(transaction, task, at);
  }
}

// Notes the work of the entry by the press that ended its task. What was noted for that day, or for one after it, is there already.
export async function recordTurnIn(
  transaction: DatabaseCalls,
  { farmId, itemId, lastDoneOn }: { farmId: string; itemId: string; lastDoneOn: string | null },
  { me, note, at }: Press,
): Promise<void> {
  const day = dayOf(new Date(at));
  const isNoted =
    (lastDoneOn !== null && day <= lastDoneOn) || (await transaction.first("select 1 as found from upkeep_records where id = ?", [note])) !== null;
  if (!isNoted) {
    const record = { id: note, farm_id: farmId, item_id: itemId, kind: "done", done_on: day, quantity: null, notes: null };
    // The server writes the same: the phone sends nobody's name.
    await addRow(transaction, "upkeep_records", { ...record, done_by: me, created_at: at, deleted_at: null });
  }
}

// What this press had noted is there again, as its person says once more what they took back.
export async function noteAgainIn(transaction: DatabaseCalls, note: string): Promise<void> {
  if (await transaction.first("select 1 as found from upkeep_records where id = ? and deleted_at is not null", [note])) {
    await changeRowIn(transaction, "upkeep_records", { id: note }, { deleted_at: null });
  }
}

type PressOn = { id: string | null; isMine: boolean };

// The presses that say that a task is done, as far as this phone knows. One of an app of before has no id.
export async function pressesOn(transaction: DatabaseCalls, taskId: string, me: string): Promise<PressOn[]> {
  const row = await transaction.first<Record<"completed_by" | "note_id" | "also_noted" | "my_word", string | null>>(
    "select completed_by, note_id, also_noted, my_word from farm_tasks where id = ?",
    [taskId],
  );
  if (!row) {
    return [];
  }
  const isHere = await isSaidHere(transaction, "farm_tasks", taskId);
  const waits = wordIn(row.my_word);
  return [
    ...notesOf("farm_tasks", row).map(({ person, id }) => ({ id, isMine: person === me || (isHere && id === row.note_id) })),
    ...(waits?.asks === "also" ? [{ id: waits.note, isMine: true }] : []),
  ];
}

// Takes back what these presses noted of the entry, as the task is to do again. What somebody has written on a record, or what it
// cost, was said of work that was done: that record stays.
export async function takeOffRecordsIn(transaction: DatabaseCalls, presses: readonly PressOn[], at: string): Promise<void> {
  for (const { id } of presses) {
    const record =
      id === null
        ? null
        : await transaction.first(
            `select 1 as found from upkeep_records r where r.id = ? and r.kind = 'done' and r.deleted_at is null and r.notes is null
               and not exists (select 1 from finance_entries f where f.upkeep_record_id = r.id and f.deleted_at is null)`,
            [id],
          );
    if (id !== null && record) {
      await takeBackRowIn(transaction, "upkeep_records", id, { said: ["kind", "done_on", "quantity", "urgent", "notes"], at });
    }
  }
}

// The other way round: the task that was done with these records is to do again once they are taken back. What somebody else
// said of it stays, as with every task (see take-back.ts), and so does one whose work was planned anew for that day.
export async function reopenPlansIn(transaction: DatabaseCalls, itemId: string, records: readonly string[], { me, at }: Omit<Press, "note">): Promise<void> {
  const tasks = await transaction.all<Following>(
    `select ${followingColumns} from farm_tasks t where planned_item_id = ? and planned_act = 'done' and completed_at is not null and deleted_at is null
       and not exists (select 1 from farm_tasks o where o.planned_item_id = t.planned_item_id and o.planned_act = t.planned_act and o.due_on = t.due_on
         and o.completed_at is null and o.deleted_at is null)`,
    [itemId],
  );
  // A press whose record somebody has removed says nothing any more.
  const stands = async ({ id }: PressOn) =>
    id === null || (!records.includes(id) && (await transaction.first("select 1 from upkeep_records where id = ? and deleted_at is not null", [id])) === null);
  for (const task of tasks) {
    const presses = await pressesOn(transaction, task.id, me);
    const named = presses.filter(({ id }) => id !== null && records.includes(id));
    if (named.length === 0) {
      continue;
    }
    const isOver = !(await Promise.all(presses.map(stands))).includes(true);
    if (isOver && (named.length < presses.length || named.some(({ isMine }) => !isMine))) {
      await endIn(transaction, "farm_tasks", task.id, { me, at });
    } else {
      for (const { id } of named.filter(({ isMine }) => isMine)) {
        await takeBackIn(transaction, "farm_tasks", task.id, { me, note: id, at });
      }
    }
    if (await transaction.first("select 1 as found from farm_tasks where id = ? and completed_at is null", [task.id])) {
      await expectNext(transaction, task, null);
    }
  }
}
