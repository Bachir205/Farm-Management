// A quantity as a person types it on a form of the feed: in the unit of the feed ("120" kg),
// in packs of it ("2,5" bags), or for each animal ("0,4" kg a head). Whatever the way, what is
// kept is the quantity in the unit of the feed, to a hundredth.
import { heldBy } from "./feed-packs.ts";
import { largestQuantity, quantityAsTyped, quantityFrom, quantityToType } from "./feed-quantities.ts";
import { forAll } from "./feed-rations.ts";

export type Measure = "unit" | "pack" | "head";

// What has to be known beside what was typed.
export type Measured = {
  measure: Measure;
  // What one pack holds, for "pack". Null while nobody has said it.
  packSize: number | null;
  // How many animals it is for, for "head".
  animals: number;
};

// quantityRequired  nothing was typed
// quantityInvalid   it is no quantity, or it comes to nothing
// quantityTooLarge  more than one entry can say
// packRequired      what one pack holds is not known
// nobodyToFeed      there is no animal in the group
export type AmountProblem = "quantityRequired" | "quantityInvalid" | "quantityTooLarge" | "packRequired" | "nobodyToFeed";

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
  if (measure === "head" && animals === 0) {
    return { problem: "nobodyToFeed" };
  }
  const quantity = measure === "pack" ? heldBy(amount, packSize ?? 0) : measure === "head" ? forAll(amount, animals) : amount;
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
