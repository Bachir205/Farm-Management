// Work that several people can note without knowing of each other: a feeding of a round, and
// that a task is done. The farm keeps it once (0033_work_noted_twice.sql). Each press that
// notes it is a note of its own, with an id drawn here: the row is credited to one note, and
// remembers the others. An Undo is of a note, never of the row: what somebody else noted
// stays, however the two met, and whatever became of the row while the button was there.
//
// Nothing here reads or writes: merge.ts weighs with it, and take-back.ts writes.
import type { SqlValue } from "../db/local-database";

type Row = Readonly<Record<string, SqlValue>>;

// Whoever noted it, by their account, and the id of the note. One that an app of before made has none.
export type Note = { person: string | null; id: string | null };

type Shared = {
  // The column that says whom the row is credited to, and the one that ends it.
  person: string;
  ends: "deleted_at" | "completed_at";
};
const sharedTables: Readonly<Record<string, Shared>> = {
  feed_movements: { person: "done_by", ends: "deleted_at" },
  farm_tasks: { person: "completed_by", ends: "completed_at" },
};
export const sharedIn = (tableName: string): Shared | null => sharedTables[tableName] ?? null;

// The columns that say who noted what: no question for a person, whatever two sides have there.
export const noteColumns: readonly string[] = ["note_id", "noted_with", "my_word"];

// Whether it was done, and still is.
export const isDone = (tableName: string, row: Row): boolean =>
  row.deleted_at === null && (sharedIn(tableName)?.ends === "deleted_at" || row.completed_at !== null);

const textOf = (value: SqlValue | undefined) => (typeof value === "string" ? value : null);

// The notes of a row in the order they came, the one it is credited to first.
export function notesOf(tableName: string, row: Row): Note[] {
  const shared = sharedIn(tableName);
  const others = textOf(row.also_noted)?.split(" ").filter(Boolean) ?? [];
  return [
    { person: shared && textOf(row[shared.person]), id: textOf(row.note_id) },
    ...others.map((one): Note => {
      const [person, id] = one.split("/");
      return { person: person || null, id: !id || id === "-" ? null : id };
    }),
  ];
}
export const isNote =
  ({ person, id }: Note) =>
  (other: Note) =>
    other.person === person && other.id === id;
export const hasNote = (tableName: string, row: Row, note: Note): boolean => notesOf(tableName, row).some(isNote(note));

// What the phone asks of the server beside the values of a row: that this person noted the
// same, that they take back these notes of theirs and nothing else, or that they looked at the
// work and end it, whoever noted it. The server takes back the first of the notes that are
// named: the phone goes on asking for the others as long as they are there (see merge.ts).
export type Word = { asks: "also"; note: string | null } | { asks: "back"; notes: readonly (string | null)[] } | { asks: "all" } | { asks: "unbegun" };

export const written = (word: Word): string =>
  [word.asks, ...("notes" in word ? word.notes : "note" in word ? [word.note] : []).map((note) => note ?? "-")].join(" ");

export function wordIn(text: SqlValue | undefined): Word | null {
  const [asks, first, ...others] = textOf(text)?.split(" ") ?? [];
  const noteIn = (one: string | undefined) => (!one || one === "-" ? null : one);
  if (asks === "also") {
    return { asks, note: noteIn(first) };
  }
  if (asks === "back") {
    return { asks, notes: [first, ...others].map(noteIn) };
  }
  return asks === "all" || asks === "unbegun" ? { asks } : null;
}
