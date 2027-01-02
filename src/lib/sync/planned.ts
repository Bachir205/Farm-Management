// What somebody plans from an entry of the upkeep: a cleaning or a service, for another day than
// the one on which it comes back by itself. It is a task like the others, that knows which entry
// it is of, which work, and its day: these say whether two are the same, and never the title,
// which is in the words of whoever planned it. On one day such a work is to do once
// (0044_planned_once.sql).
//
// Two people who plan the same without a connection make one row: both phones work out the same
// id for it (see plannedId). Each plan has an id of its own beside that, by which a phone knows
// whether the row that the farm has is the one it sent, also when it never had an answer. Where
// the farm has made something else of that row by then, for the first one was put off or removed,
// what is planned here is another one, and takes the next id.
import type { DatabaseCalls, SqlValue } from "../db/local-database";

import { plannedId } from "../db/shared-ids.ts";

type Row = Readonly<Record<string, SqlValue>>;

export const isPlanned = (tableName: string, row: Row): boolean => tableName === "farm_tasks" && row.planned_item_id != null;

// Two rows of one id that two people planned, each without knowing of the other.
export const isPlannedTwice = (tableName: string, mine: Row, theirs: Row): boolean => isPlanned(tableName, mine) && mine.plan_id !== theirs.plan_id;

// The first id of this work on this day that the phone does not have.
export async function freePlanId(calls: Pick<DatabaseCalls, "first">, itemId: string, act: string, day: string): Promise<string> {
  let time = 1;
  let id = plannedId(itemId, act, day, time);
  while ((await calls.first("select 1 as found from farm_tasks where id = ?", [id])) !== null) {
    time += 1;
    id = plannedId(itemId, act, day, time);
  }
  return id;
}

// Whether somebody planned this one after they had heard that the work was done by which the farm's one of that id is over:
// then it is planned once more, and not the same.
export const isOnceMore = async (calls: Pick<DatabaseCalls, "first">, mine: Row, theirs: Row): Promise<boolean> =>
  isPlannedTwice("farm_tasks", mine, theirs) &&
  mine.planned_after !== null &&
  theirs.completed_at !== null &&
  (await calls.first("select 1 as found from upkeep_records where id = ? and done_on <= ?", [theirs.note_id, mine.planned_after])) !== null;

// Gives what was planned on this phone, and was never sent, an id that the farm has not used.
export async function planApart(transaction: DatabaseCalls, row: Row): Promise<void> {
  const id = await freePlanId(transaction, String(row.planned_item_id), String(row.planned_act), String(row.due_on));
  await transaction.run("update farm_tasks set id = ? where id = ? and updated_at is null", [id, row.id]);
  transaction.changed(["farm_tasks"]);
}

// --- What is written beside it -----------------------------------------------------------------------

// One note beside a planned work: whole, in the words and the lines of whoever wrote it. `plans` says of
// which plans it is: by these a phone knows whether the farm has its own one already, also when somebody
// has rewritten it since. Two that are not the same text are two notes, however much of one is in the other:
// "move the mats" is a part of "do not move the mats". The farm signs them (0047_each_note_stays.sql).
export type PlanNote = { plans: string[]; by: string | null; text: string | null };

// An app of before reads them as one text, one under the other.
export function textOfNotes(notes: readonly PlanNote[]): string | null {
  const written = notes.flatMap(({ text }) => (text === null ? [] : [text]));
  return written.length === 0 ? null : written.join("\n");
}

function listIn(text: SqlValue | undefined): PlanNote[] {
  try {
    const list: unknown = typeof text === "string" ? JSON.parse(text) : [];
    return Array.isArray(list) ? (list as PlanNote[]) : [];
  } catch {
    return [];
  }
}

// The notes of a planned work, as they are signed. Null where there are none, and where the text beside the work is not theirs:
// then somebody has written it anew on this phone.
export function notesListed({ notes, notes_by: by }: Row): PlanNote[] | null {
  const list = listIn(by);
  return list.length > 0 && textOfNotes(list) === (notes ?? null) ? list : null;
}

// The same in any case. A text that is not theirs is one note, and stands for all of them.
export function notesIn(row: Row): PlanNote[] {
  const listed = notesListed(row);
  const text = typeof row.notes === "string" ? row.notes : null;
  const before = listIn(row.notes_by);
  if (listed !== null || (text === null && before.length === 0)) {
    return listed ?? [];
  }
  const plans = [...before.flatMap((note) => note.plans), ...(typeof row.plan_id === "string" ? [row.plan_id] : [])];
  return [{ plans: [...new Set(plans)], by: null, text }];
}

// The notes that are there, and after them those that are not: of another plan, and in other words.
export function addNotes(there: readonly PlanNote[], more: readonly PlanNote[]): PlanNote[] {
  const both = [...there];
  for (const note of more) {
    if (note.text !== null && !both.some((one) => one.text === note.text || one.plans.some((plan) => note.plans.includes(plan)))) both.push(note);
  }
  return both;
}

// Who wrote which of them, where several people did, each without seeing what the others wrote: a person has to see that
// there are several, and whose each of them is. Null for one alone, which is the text beside the work.
export type NoteBy = { by: string | null; text: string };
export function notesByEach(row: Row): NoteBy[] | null {
  const written = (notesListed(row) ?? []).flatMap(({ by, text }) => (text === null ? [] : [{ by, text }]));
  return written.length > 1 ? written : null;
}

// What this phone has to say beside a work that the farm has: the note of its own plan, as long as the farm does not know of it.
// Null when there is nothing to add: then the notes are weighed like everything else that is said of a task. `text` is its own
// note, for a person to settle where all of them are too long for one task.
export const longestNotes = 1000;
export type Added = { notes: string; notes_by: string; isTooLong: boolean; text: string | null };
export function addedTo(theirs: Row, own: readonly PlanNote[]): Added | null {
  const there = notesIn(theirs);
  const both = addNotes(there, own);
  const text = textOfNotes(both);
  return both.length === there.length || text === null
    ? null
    : { notes: text, notes_by: JSON.stringify(both), isTooLong: text.length > longestNotes, text: textOfNotes(both.slice(there.length)) };
}
