// Takes back what somebody noted of work that several people can have noted (see
// shared-work.ts): an Undo, which is of one note, and the removal by someone who looked at
// the work and says that it was not so.
import type { DatabaseCalls, SqlValue } from "../db/local-database";

import { attempted } from "./attempts.ts";
import { changeRowIn, dropChangesIn } from "./local-changes.ts";
import { has, isMadeHere, readChanges, type ServerRow } from "./rows.ts";
import { hasNote, isDone, isNote, notesOf, sharedIn, wordIn, written, type Note, type Word } from "./shared-work.ts";
import { syncedTables, type SyncedTable } from "./tables.ts";

type SharedTable = "feed_movements" | "farm_tasks";
type PhoneRow = ServerRow & { local_state: string; local_changes: string | null };

// What became of the work once a note was taken back:
//   gone     nobody else had noted it
//   stays    somebody else noted the same: it is theirs
//   changed  somebody corrected it since, and that would go with it: nothing was taken back
//   nothing  it is not there any more
export type TakenBack = "gone" | "stays" | "changed" | "nothing";

export type Undone = {
  // Whoever takes it back, and the note that they made. Without one it is what they noted of it, whichever it was.
  me: string;
  note?: string | null;
  // The moment by the phone's clock.
  at: string;
  // What they noted: when the row says something else by now, somebody corrected it.
  noted?: Readonly<Record<string, SqlValue>>;
};

async function rowOf(transaction: DatabaseCalls, tableName: SharedTable, id: string): Promise<PhoneRow | null> {
  const { columns }: SyncedTable = syncedTables[tableName];
  return transaction.first<PhoneRow>(`select ${columns.join(", ")}, local_state, local_changes from ${tableName} where id = ?`, [id]);
}

// Whether it is this phone that says that it was done, and the farm does not say so yet.
export async function isSaidHere(transaction: DatabaseCalls, tableName: SharedTable, id: string): Promise<boolean> {
  const row = await rowOf(transaction, tableName, id);
  const table: SyncedTable = syncedTables[tableName];
  return row !== null && isDone(tableName, row) && (isMadeHere(table, row) || has(readChanges(row.local_changes, table), "completed_at"));
}

// Whether this person says that it was done, as far as this phone knows: they noted it, or
// noted the same as somebody else, or have it still to send.
export async function hasPartIn(transaction: DatabaseCalls, tableName: SharedTable, id: string, me: string): Promise<boolean> {
  const row = await rowOf(transaction, tableName, id);
  if (!row || !isDone(tableName, row)) {
    return false;
  }
  const saysTheSame = has(readChanges(row.local_changes, syncedTables[tableName]), "my_word") && wordIn(row.my_word)?.asks === "also";
  return saysTheSame || (await isSaidHere(transaction, tableName, id)) || notesOf(tableName, row).some(({ person }) => person === me);
}

// The end of the work as the row says it: a feeding is deleted, a task is to do again.
const endOf = (tableName: SharedTable, at: string): ServerRow => (sharedIn(tableName)?.ends === "deleted_at" ? { deleted_at: at } : { completed_at: null });

export async function takeBackIn(transaction: DatabaseCalls, tableName: SharedTable, id: string, undone: Undone): Promise<TakenBack> {
  const { me, note, at, noted = {} } = undone;
  const row = await rowOf(transaction, tableName, id);
  if (!row || !isDone(tableName, row)) {
    return "nothing";
  }
  const table: SyncedTable = syncedTables[tableName];
  const key = { id };
  const before = readChanges(row.local_changes, table);
  const madeHere = isMadeHere(table, row);
  const isFeeding = tableName === "feed_movements";
  const isCorrected = Object.keys(noted).some((column) => row[column] !== noted[column]);

  // Nobody else has it, as far as this phone knows: it waits to be sent, or was refused.
  // A request about it can have arrived all the same, so the farm is asked for that very note.
  if (madeHere || (!isFeeding && has(before, "completed_at"))) {
    const own = row.note_id as string | null;
    if (isCorrected || (note !== undefined && note !== own)) {
      return "changed";
    }
    if (isFeeding && row.local_state === "refused") {
      await dropChangesIn(transaction, tableName, key);
      return "gone";
    }
    const isAsked = (await attempted(transaction, tableName, [id])) !== null;
    await changeRowIn(transaction, tableName, key, {
      ...endOf(tableName, at),
      ...(isFeeding ? {} : { note_id: before.note_id ?? null }),
      my_word: isFeeding || isAsked ? written({ asks: "back", notes: [own] }) : null,
    });
    return "gone";
  }

  // What this phone says otherwise of it was refused: with the note, that goes first.
  if (row.local_state === "refused") {
    await dropChangesIn(transaction, tableName, key);
    return (await takeBackIn(transaction, tableName, id, undone)) === "gone" ? "gone" : "stays";
  }
  // Noted anew here after somebody else took theirs back, and not sent yet: it is this person's, whoever the farm has it of.
  const notes = has(before, "note_id") ? [{ person: me, id: row.note_id as string | null }] : notesOf(tableName, row);
  const word = has(before, "my_word") ? wordIn(row.my_word) : null;
  const waits = word?.asks === "also" ? word.note : undefined;
  const isThere = (one: string | null) => notes.some(isNote({ person: me, id: one }));
  // The press that is named. Without one it is all that they said of it, on this phone or on another one of theirs.
  const theirs = notes.filter(({ person }) => person === me).map((one) => one.id);
  const named = note !== undefined ? [note] : waits !== undefined ? [...theirs, waits] : theirs;
  // The one that waits here: the farm has not been told of it, or may have been.
  const isWaiting = waits !== undefined && named.includes(waits);
  const isAsked = isWaiting && (await attempted(transaction, tableName, [id])) !== null;
  // What they took back before this waits as well, and a row has room for one word: that one names them all.
  const earlier = word?.asks === "back" ? word.notes : [];
  const going = [...new Set([...earlier, ...named.filter((one) => isThere(one) || (isAsked && one === waits))])];
  if (named.some(isThere)) {
    const isLast = notes.every(({ person, id: one }) => person === me && going.includes(one));
    if (isLast && isCorrected) {
      return "changed";
    }
    await changeRowIn(transaction, tableName, key, { ...(isLast ? endOf(tableName, at) : {}), my_word: written({ asks: "back", notes: going }) });
    return isLast ? "gone" : "stays";
  }
  if (isWaiting) {
    await changeRowIn(transaction, tableName, key, { my_word: isAsked ? written({ asks: "back", notes: going }) : null });
  }
  return "stays";
}

// The press by which a person stands for the work once more, when they took it back and the farm
// has not heard that yet: the same one, so that they are not there twice. Null when nothing of
// theirs waits to go: then their new press is one of its own.
export async function sayAgainIn(transaction: DatabaseCalls, tableName: SharedTable, id: string): Promise<string | null> {
  const row = await rowOf(transaction, tableName, id);
  const word = row && has(readChanges(row.local_changes, syncedTables[tableName]), "my_word") ? wordIn(row.my_word) : null;
  const going = word?.asks === "back" ? word.notes : [];
  const note = going.at(-1);
  if (!note) {
    return null;
  }
  // The farm hears of them one by one: only the first of them can have gone already, and it is said again then.
  const rest: Word = going.length > 1 ? { asks: "back", notes: going.slice(0, -1) } : { asks: "also", note };
  await changeRowIn(transaction, tableName, { id }, { my_word: written(rest) });
  return note;
}

// Whether a row holds this very note, as far as this phone knows.
export async function holdsNote(transaction: DatabaseCalls, tableName: SharedTable, id: string, note: Note): Promise<boolean> {
  const row = await rowOf(transaction, tableName, id);
  return row !== null && hasNote(tableName, row, note);
}

// Takes back a feeding whose own row the farm has put away, as it counts the note on somebody
// else's row of the same turn. Which one that is by now, only the farm knows: this phone may not
// have read it. The word goes to its own row, and the farm passes it on
// (0033_work_noted_twice.sql). When somebody had removed the feeding instead, nothing is there to be taken back.
export async function takeBackElsewhereIn(transaction: DatabaseCalls, id: string, note: string): Promise<"stays" | "nothing"> {
  const row = await rowOf(transaction, "feed_movements", id);
  if (!row || row.deleted_at === null || row.updated_at === null) {
    return "nothing";
  }
  await changeRowIn(transaction, "feed_movements", { id }, { my_word: written({ asks: "back", notes: [note] }) });
  // Put away in the moment in which it came, not removed by a person.
  return row.note_id === note && row.deleted_at === row.updated_at ? "stays" : "nothing";
}

// Takes back a row that somebody has just noted, and that nobody else can have noted: a
// weight, a repair. What it said goes beside its removal, as if it was said once more: when
// somebody has corrected that in the meantime, which this phone may not have read, a person
// is asked, and the correction is not lost with it (see weigh in merge.ts). Whoever removes
// a row from its page has looked at it: that is a removal, without any of this.
export async function takeBackRowIn(
  transaction: DatabaseCalls,
  tableName: "sheep_weight_records" | "upkeep_records",
  id: string,
  { said, at }: { said: readonly string[]; at: string },
): Promise<void> {
  await changeRowIn(transaction, tableName, { id }, { deleted_at: at });
  const row = await transaction.first<ServerRow & { local_changes: string | null }>(`select ${said.join(", ")}, local_changes from ${tableName} where id = ?`, [
    id,
  ]);
  const before = readChanges(row?.local_changes ?? null, syncedTables[tableName]);
  // One that the farm does not have goes whole, or not at all.
  if (row && has(before, "deleted_at")) {
    const same = Object.fromEntries(said.map((column) => [column, row[column]]));
    await transaction.run(`update ${tableName} set local_changes = ? where id = ?`, [JSON.stringify({ ...same, ...before }), id]);
  }
}

// Ends the work, whoever noted it: a person looked at it, with the names of those who did.
// Somebody who noted the same without a connection is not among them: the farm keeps what
// they say. False when the phone has no such work.
export async function endIn(transaction: DatabaseCalls, tableName: SharedTable, id: string, { me, at }: { me: string; at: string }): Promise<boolean> {
  const row = await rowOf(transaction, tableName, id);
  if (!row || !isDone(tableName, row)) {
    return false;
  }
  const isWaiting =
    isMadeHere(syncedTables[tableName], row) || (tableName === "farm_tasks" && has(readChanges(row.local_changes, syncedTables.farm_tasks), "completed_at"));
  if (isWaiting && row.local_state !== "refused") {
    return (await takeBackIn(transaction, tableName, id, { me, at })) === "gone";
  }
  const notes = notesOf(tableName, row);
  const isShared = notes.some(({ person }) => person === me) && notes.some(({ person }) => person !== me);
  return changeRowIn(transaction, tableName, { id }, { ...endOf(tableName, at), ...(isShared ? { my_word: written({ asks: "all" }) } : {}) });
}
