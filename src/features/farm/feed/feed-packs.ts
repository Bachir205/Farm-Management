// The packs that a feed comes in: a bag of 50 kg, a bale, a can. They help to count, to
// type and to order. Nothing is kept in packs: a purchase and a feeding are in the unit of
// the feed (see 0031_feed_distribution.sql), so that what is left stays right when a
// supplier brings bags of another weight.
import { largestQuantity, toHundredths } from "./feed-quantities.ts";

export type FeedPack = {
  // The word for one of them, as it is kept: one of knownPacks, or the farm's own.
  unit: string;
  // What one holds, in the unit of the feed.
  size: number;
};

// The words the app has in both languages, for one and for several. Any other word is shown
// as it was typed, as nobody knows its plural.
export const knownPacks = ["bag", "bale", "sack", "box", "can"] as const;
export type KnownPack = (typeof knownPacks)[number];

// What people type for them, in either language and in either number.
const sameWord: Record<string, KnownPack> = {
  ...{ bags: "bag", sac: "bag", sacs: "bag" },
  ...{ bales: "bale", botte: "bale", bottes: "bale", ballot: "bale", ballots: "bale" },
  ...{ sacks: "sack" },
  ...{ boxes: "box", carton: "box", cartons: "box" },
  ...{ cans: "can", bidon: "can", bidons: "can" },
};

export const isKnownPack = (word: string): word is KnownPack => (knownPacks as readonly string[]).includes(word);

// The word as it is kept: "Sacs" and "bag" are one, so that each phone says it in its own language.
export function packWordOf(typed: string): string {
  const word = typed.trim();
  const small = word.toLowerCase();
  return isKnownPack(small) ? small : Object.prototype.hasOwnProperty.call(sameWord, small) ? sameWord[small] : word;
}

// How many packs a quantity makes, to a tenth: 735 kg are 14.7 bags of 50.
export const packsIn = (quantity: number, pack: FeedPack): number => Math.round((quantity / pack.size) * 10) / 10;

// What so many packs hold, in the unit of the feed, to a hundredth. Null when it is nothing, or more than a movement can say.
export function heldBy(packs: number, size: number): number | null {
  const held = toHundredths(packs * size);
  return held > 0 && held <= largestQuantity ? held : null;
}

// How long an order is made to last: a month, or a week more than the warning of the
// feed when that one is longer. Else it would warn again as soon as the bags are there.
export const daysOrderedFor = (lowStockDays: number): number => Math.max(30, lowStockDays + 7);

// How many whole packs to buy of a stock that runs low, and for how many days that is.
// Null when there is no hurry, when nobody knows what is used a day, or without a pack.
export function packsToOrder(stock: {
  item: { pack: FeedPack | null; lowStockDays: number };
  stock: number | null;
  perDay: number | null;
  state: { status: string };
}): { packs: number; days: number } | null {
  const { item, perDay, state } = stock;
  if (!item.pack || perDay === null || (state.status !== "low" && state.status !== "empty")) {
    return null;
  }
  const days = daysOrderedFor(item.lowStockDays);
  // A stock under zero had a purchase that nobody noted: it is counted from nothing.
  const missing = toHundredths(perDay * days - Math.max(stock.stock ?? 0, 0));
  return { packs: Math.max(1, Math.ceil(missing / item.pack.size)), days };
}
