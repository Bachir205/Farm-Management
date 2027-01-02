// A quantity as a person types it on a form of the feed: in the unit of the feed ("120" kg),
// in packs of it ("2,5" bags), or for each animal ("0,4" kg a head). Whatever the way, what is
// kept is the quantity in the unit of the feed, to a hundredth.
import { heldBy, type FeedPack } from "./feed-packs.ts";
import { largestQuantity, quantityAsTyped, quantityFrom, quantityToType } from "./feed-quantities.ts";
import { forAll, nobody, type FeedGroup, type GroupCounts } from "./feed-rations.ts";

export type Measure = "unit" | "pack" | "head";

// What has to be known beside what was typed.
export type Measured = {
  measure: Measure;
  // What one pack holds, for "pack". Null while nobody has said it.
  packSize: number | null;
  // How many animals it is for, for "head". Null while nobody has said how many ate on a day that
  // has passed: the flock of today is not that of then.
  animals: number | null;
};

// quantityRequired  nothing was typed
// quantityInvalid   it is no quantity, or it comes to nothing
// quantityTooLarge  more than one entry can say
// packRequired      what one pack holds is not known
// nobodyToFeed      there is no animal in the group
// headsRequired     how many were fed that day is not known
export type AmountProblem = "quantityRequired" | "quantityInvalid" | "quantityTooLarge" | "packRequired" | "nobodyToFeed" | "headsRequired";

// How many animals were fed, as it was typed: a whole number of them, at least one.
const mostHeads = 99_999;
export const headsAsTyped = (text: string): string => text.replace(/\D/g, "").slice(0, String(mostHeads).length);
export function headsFrom(typed: string): number | null {
  const heads = Number(typed);
  return typed.trim() !== "" && Number.isInteger(heads) && heads >= 1 && heads <= mostHeads ? heads : null;
}

// For each animal down to a gram of a kilogram, as for minerals; else to a hundredth.
export const decimalsOf = (measure: Measure): number => (measure === "head" ? 3 : 2);

export const amountAsTyped = (text: string, measure: Measure): string => quantityAsTyped(text, decimalsOf(measure));

// The quantity that was typed, in the unit of the feed, or what is wrong with it.
export function amountOf(typed: string, { measure, packSize, animals }: Measured): { quantity: number } | { problem: AmountProblem } {
  if (typed.trim() === "") {
    return { problem: "quantityRequired" };
  }
  const amount = quantityFrom(typed, decimalsOf(measure));
  if (amount === null) {
    return { problem: "quantityInvalid" };
  }
  if (measure === "pack" && packSize === null) {
    return { problem: "packRequired" };
  }
  if (measure === "head" && !animals) {
    return { problem: animals === null ? "headsRequired" : "nobodyToFeed" };
  }
  const quantity = measure === "pack" ? heldBy(amount, packSize ?? 0) : measure === "head" ? forAll(amount, animals ?? 0) : amount;
  if (quantity === null || quantity > largestQuantity) {
    return { problem: amount > 1 ? "quantityTooLarge" : "quantityInvalid" };
  }
  return quantity > 0 ? { quantity } : { problem: "quantityInvalid" };
}

// What stands in the field when the way to type changes: the same quantity, said the other
// way ("2" bags are "100" kg). Nothing when it cannot be said so without another quantity
// coming out: 10 kg are not a whole number of hundredths of a bag of 30.
export function amountIn(typed: string, before: Measured, after: Measured, decimalSign: string): string {
  const said = amountOf(typed, before);
  if (!("quantity" in said)) {
    return "";
  }
  const share = after.measure === "pack" ? after.packSize : after.measure === "head" ? after.animals : 1;
  if (!share) {
    return "";
  }
  const factor = 10 ** decimalsOf(after.measure);
  const amount = quantityToType(Math.round((said.quantity / share) * factor) / factor, decimalSign);
  const again = amountOf(amount, after);
  return "quantity" in again && again.quantity === said.quantity ? amount : "";
}

// What stands in the field, and how it is to be read.
export type TypedAmount = {
  // As typed, with the comma or the point of the keyboard.
  amount: string;
  measure: Measure;
  // For whom, when it is typed for each animal.
  group: FeedGroup;
  // And how many of them were fed, on a day that has passed: it is asked, whatever the flock has today.
  heads: string;
  // What one pack holds this time, as typed. Null: what the feed says.
  packSize: string | null;
};

export const emptyAmount: TypedAmount = { amount: "", measure: "unit", group: "all", heads: "", packSize: null };

// `isPast`: it is of a day before today, for which the flock of today says nothing.
export const measuredOf = (
  { measure, group, heads, packSize }: TypedAmount,
  pack: FeedPack | null,
  counts: GroupCounts = nobody,
  isPast: boolean = false,
): Measured => ({
  measure,
  packSize: packSize === null ? (pack?.size ?? null) : quantityFrom(packSize),
  animals: isPast ? headsFrom(heads) : counts[group],
});
