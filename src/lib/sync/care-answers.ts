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

// The answer a row of the phone holds while it waits for the server. Null for
// a row with a question still open, or with nothing to check.
export function answerIn(text: SqlValue | undefined): CareAnswer | null {
  if (typeof text !== "string") {
    return null;
  }
  let stored: unknown;
  try {
    stored = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof stored !== "object" || stored === null) {
    return null;
  }
  const { answer, due, until, day, kind, title } = stored as Record<string, unknown>;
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
