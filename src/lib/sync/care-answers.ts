// The answer to a question about the dates of a care event, as one value.
//
// When a treatment was given under one plan while the task said another, or
// two people confirmed different dates, the server keeps the pairs of days in
// plan_review and asks a person. An answer names the question it was given
// for and holds BOTH days. It waits in that one column of the phone's row and
// is sent as that one column, so no merge can take one day from each of two
// people. The server takes it whole, or keeps it beside another answer for a
// person to decide (see private.keep_review_dates in the migrations).
import type { SqlValue } from "../db/local-database";

export type CareAnswer = {
  // The id the server gave the question this person saw.
  answer: string;
  // The day the next care is due and the day the withdrawal ends, as confirmed: null for none.
  due: string | null;
  until: string | null;
};

// The columns an answer decides. The server writes all three or none.
export const careColumns: readonly string[] = ["next_due_on", "withdrawal_until", "plan_review"];

export const answerText = (question: string, due: string | null, until: string | null) => JSON.stringify({ answer: question, due, until } satisfies CareAnswer);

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
  const { answer, due, until } = stored as Record<string, unknown>;
  const day = (value: unknown) => (typeof value === "string" ? value : null);
  return typeof answer === "string" ? { answer, due: day(due), until: day(until) } : null;
}
