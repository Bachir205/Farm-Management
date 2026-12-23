// The answer to a question about the care of an event, as one value.
//
// When a treatment was given under one plan while the task said another, or
// two people confirmed different things, the server keeps both sides in
// plan_review and asks a person. An answer names the question it was given
// for and holds the WHOLE care as that person confirmed it: what was given,
// the day it was given, the day the next is due and the day the withdrawal
// ends. It waits in that one column of the phone's row and is sent as that
// one column, so no merge can take one part from each of two people, and the
// same answer sent twice is the same value twice: the server writes it once.
// The server takes it whole, or keeps it beside another answer for a person
// to decide (see private.keep_review_dates in the migrations).
import type { SqlValue } from "../db/local-database";

// What a person confirms of an event, in the server's words.
export type ConfirmedCare = {
  kind: string;
  title: string;
  // The day the care was given.
  day: string;
  // The day the next care is due and the day the withdrawal ends: null for none.
  due: string | null;
  until: string | null;
};

export type CareAnswer = Pick<ConfirmedCare, "due" | "until"> &
  Partial<Pick<ConfirmedCare, "kind" | "title" | "day">> & {
    // The id the server gave the question this person saw.
    answer: string;
  };

// The columns an answer decides. The server writes all of them or none.
export const careColumns: readonly string[] = ["kind", "title", "recorded_on", "next_due_on", "withdrawal_until", "plan_review"];

export const answerText = (question: string, care: ConfirmedCare) =>
  JSON.stringify({ answer: question, kind: care.kind, title: care.title, day: care.day, due: care.due, until: care.until } satisfies CareAnswer);

// The care of an answer, column by column, as far as it says one.
export const confirmedIn = ({ kind, title, day, due, until }: CareAnswer): Record<string, SqlValue> => ({
  ...(kind === undefined ? {} : { kind }),
  ...(title === undefined ? {} : { title }),
  ...(day === undefined ? {} : { recorded_on: day }),
  next_due_on: due,
  withdrawal_until: until,
});

// The removal of an event that a checklist gave says, in the same column,
// which version of the checklist's line this phone had in view: null when the
// server had not given it one. The server reads it there and never keeps it.
// When someone else reported the same care since, it refuses the removal (see
// private.hear_care_report in the migrations).
export const undoneText = (version: string | null) => JSON.stringify({ undone: version });

// What the column holds, whoever wrote it. Null for a text that is not an object.
function stored(text: SqlValue | undefined): Record<string, unknown> | null {
  if (typeof text !== "string") {
    return null;
  }
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export const saysUndone = (text: SqlValue | undefined) => stored(text)?.undone !== undefined;

// The answer a row of the phone holds while it waits for the server. Null for
// a row with a question still open, or with nothing to check.
export function answerIn(text: SqlValue | undefined): CareAnswer | null {
  const { answer, due, until, day, kind, title } = stored(text) ?? {};
  if (typeof answer !== "string") {
    return null;
  }
  const dayOrNone = (value: unknown) => (typeof value === "string" ? value : null);
  return {
    answer,
    due: dayOrNone(due),
    until: dayOrNone(until),
    ...(typeof day === "string" ? { day } : {}),
    ...(typeof kind === "string" && typeof title === "string" ? { kind, title } : {}),
  };
}
