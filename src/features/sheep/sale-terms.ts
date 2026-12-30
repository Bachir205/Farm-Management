// The terms of a sale whose buyer did not pay everything at once: what was
// received on the day of the sale, and who owes the rest. They are one text
// beside the price of the sale, in the same row and for the owner alone, so that
// a connection that drops never brings one without the other. A sale without
// terms was paid whole.
import { dayFromParts, partsOfDay } from "../../lib/calendar-date.ts";
import { farmsRows } from "../../lib/sync/farms-rows.ts";

export type SaleTerms = {
  // What the later payments of the buyer point to (sale_terms_id of
  // finance_entries). It stays when the day or the price of the sale is corrected.
  id: string;
  // The sale these terms are of (sale_id). A corrected day makes another sale of it.
  sale: string;
  // What was received on the day of the sale, in the farm's money.
  received: number;
  // Who bought the animal, when the owner has said so.
  buyer: string | null;
  // The day by which the rest is to be paid, when they have agreed on one.
  due?: string;
};

// As many characters as the server takes for a name.
export const longestBuyer = 60;

// The day is always said, also when there is none: version 0.5.0 does not know it and leaves
// it out, and the server then keeps the one it has (keep_due in 0027_what_cannot_wait.sql).
export const termsText = ({ id, sale, received, buyer, due }: SaleTerms): string => JSON.stringify({ id, sale, received, buyer, due: due ?? null });

// A day as the server writes one.
const isDay = (text: unknown): text is string => typeof text === "string" && dayFromParts(partsOfDay(text)) === text;

// What the text says, whatever sale it is of. Null for no text, and for one that says nothing of a sale.
export function termsIn(text: string | null | undefined): SaleTerms | null {
  try {
    const said = JSON.parse(text ?? "null") as Partial<Record<keyof SaleTerms, unknown>> | null;
    if (typeof said?.id !== "string" || typeof said.sale !== "string" || typeof said.received !== "number") {
      return null;
    }
    const { id, sale, received, buyer, due } = said;
    return { id, sale, received, buyer: typeof buyer === "string" ? buyer : null, ...(isDay(due) ? { due } : {}) };
  } catch {
    return null;
  }
}

// What an animal was sold for and on which terms, in SQL, from the row of its
// prices (p) and its own (s). A price that a person still has to look at, as the
// sale has changed, is only a proposal of this phone: what the farm has counts.
const isProposal = "p.local_state = 'refused' and json_extract(p.local_error, '$.code') = 'saleChanged'";
export const standingPrice = `case
  when ${isProposal} then case when coalesce(json_extract(p.local_changes, '$.sale_id'), p.sale_id) is s.sale_id
    and json_extract(p.local_changes, '$.deleted_at') is null then json_extract(p.local_changes, '$.sale_price') end
  when p.sale_id is s.sale_id then p.sale_price end`;
export const standingTerms = `case
  when ${isProposal} and json_type(p.local_changes, '$.sale_terms') is not null then json_extract(p.local_changes, '$.sale_terms')
  else p.sale_terms end`;

// What buyers paid after the day of their sales, in SQL, as the farm has it (see farmsRows).
// A payment whose sale was taken back is no longer one from the moment the owner has said
// what it was: what they said counts in its place (see settlePayment). The farm puts the
// payment away as it takes that. If it refuses it, the payment is there again.
export const standingPayments = `(select f.* from ${farmsRows("finance_entries")} f where f.sale_terms_id is not null and not exists (
  select 1 from finance_entries a where a.replaces_id = f.id and (a.local_state <> 'refused' or a.updated_at is not null)))`;

// The terms that a row of the prices has of the sale its price is of. Those of
// another sale say nothing of this one: an earlier version of the app wrote the
// price of a new sale beside them.
export function termsOf(row: { sale_price: number | null; sale_id: string | null; sale_terms: string | null }): SaleTerms | null {
  const terms = row.sale_price === null || row.sale_id === null ? null : termsIn(row.sale_terms);
  return terms?.sale === row.sale_id ? terms : null;
}
