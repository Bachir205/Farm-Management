import { useAuth } from "@/features/auth/auth-context";
import { useFarm } from "@/features/farm/farm-context";
import { useSync } from "@/features/sync/sync-context";
import { dayOf } from "@/lib/calendar-date";
import { useDatabase } from "@/lib/db/database-context";
import { newId } from "@/lib/db/new-id";
import { countId } from "@/lib/db/shared-ids";
import { useLocalQuery } from "@/lib/db/use-local-query";

import { nobody, rationTables, readGroupCounts } from "./feed-rations";
import {
  correctFeedItem,
  correctMovement,
  correctCount,
  countFeed,
  countRefusedFeed,
  createFeedItem,
  feedTables,
  hasFeedItems,
  readFeedItem,
  readFeedItems,
  readFeedMovement,
  readFeedMovements,
  readFeedOverview,
  readLastGiven,
  readLastPrices,
  recordMovement,
  removeFeedItem,
  removeMovement,
  resumeFeedItem,
  stopFeedItem,
  undoFeedItemChange,
  undoMovementChange,
  type FeedItemValues,
  type FeedResult,
  type MovementKind,
  type MovementValues,
  type NewFeedItem,
} from "./feed-records";
import {
  correctRound,
  createRound,
  givePortions,
  readFedOn,
  readFeedRound,
  readFeedRounds,
  readYesterday,
  removeFeedings,
  removeRound,
  roundTables,
  undoRoundChange,
  type PlacedPortion,
  type RoundValues,
} from "./feed-rounds";
import type { InItsDay } from "./stock-counts";

// The feed of the current farm as the Feed screen shows it on that day (see
// readFeedOverview), read from the phone's own database and kept up to date:
// a purchase or a feeding noted on this phone, or brought by the sync, counts
// at once. Undefined for the moment the first reading takes.
export function useFeedOverview(today: string) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(feedTables, (local) => (farmId ? readFeedOverview(local, farmId, today) : Promise.resolve(null)), `${farmId ?? "no farm"} ${today}`)
    .data;
}

// True once the current farm has a kind of feed. Undefined for the moment the reading takes.
export function useHasFeedItems(): boolean | undefined {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(feedTables, (local) => (farmId ? hasFeedItems(local, farmId) : Promise.resolve(false)), farmId ?? "no farm").data;
}

// What the server can refuse of the feed.
const refusableTables = [...feedTables, "feed_rounds", "feed_round_items"] as const;

// How many items, movements and rounds of the current farm the server refused and that wait for someone.
// Undefined while they are counted.
export function useRefusedFeedCount(): number | undefined {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(refusableTables, (local) => (farmId ? countRefusedFeed(local, farmId) : Promise.resolve(0)), farmId ?? "no farm").data;
}

// How much of each feed was given the last time, and on the owner's phone what one unit of it cost the last time.
export function useLastGiven(today: string) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    feedTables,
    (local) => (farmId ? readLastGiven(local, farmId, today) : Promise.resolve<Record<string, number>>({})),
    `${farmId ?? "no farm"} ${today}`,
  ).data;
}
export function useLastPrices() {
  const { farm } = useFarm();
  const farmId = farm?.role === "owner" ? farm.id : null;

  return useLocalQuery(feedTables, (local) => (farmId ? readLastPrices(local, farmId) : Promise.resolve<Record<string, number>>({})), farmId ?? "not the owner")
    .data;
}

// The animals of the flock on a day, in the groups that a feeding can be counted for.
export function useGroupCounts(today: string) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(rationTables, (local) => (farmId ? readGroupCounts(local, farmId, today) : Promise.resolve(nobody)), `${farmId ?? "no farm"} ${today}`)
    .data;
}

// What was given on a day, the last first, each with whoever gave it.
export function useFedOn(day: string) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(feedTables, (local) => (farmId ? readFedOn(local, farmId, day) : Promise.resolve([])), `${farmId ?? "no farm"} ${day}`).data;
}

// What yesterday had, to be given again today.
export function useYesterday(today: string) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(roundTables, (local) => (farmId ? readYesterday(local, farmId, today) : Promise.resolve([])), `${farmId ?? "no farm"} ${today}`).data;
}

// The rounds of the farm by name.
export function useFeedRounds() {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(roundTables, (local) => (farmId ? readFeedRounds(local, farmId) : Promise.resolve([])), farmId ?? "no farm").data;
}

// One round, to correct it or to give it. Undefined for the moment the reading takes, null when the farm has no such round (any more).
export function useFeedRound(roundId: string | null) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    roundTables,
    (local) => (farmId && roundId ? readFeedRound(local, farmId, roundId) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${roundId ?? "no round"}`,
  ).data;
}

// The kinds of feed a new movement can be of, by name: those the farm uses.
export function useFeedItems() {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(feedTables, (local) => (farmId ? readFeedItems(local, farmId) : Promise.resolve([])), farmId ?? "no farm").data;
}

// One kind of feed, for the form that corrects it. Undefined for the moment
// the reading takes, null when the farm has no such item (any more).
export function useFeedItemEntry(itemId: string | null) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    feedTables,
    (local) => (farmId && itemId ? readFeedItem(local, farmId, itemId) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${itemId ?? "no item"}`,
  ).data;
}

// Every purchase and feeding of the current farm, the latest first: the history.
export function useFeedMovements() {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(feedTables, (local) => (farmId ? readFeedMovements(local, farmId) : Promise.resolve([])), farmId ?? "no farm").data;
}

// One movement, for the form that corrects it. Undefined for the moment the
// reading takes, null when the farm has no such movement (any more).
export function useFeedMovementEntry(movementId: string | null) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    feedTables,
    (local) => (farmId && movementId ? readFeedMovement(local, farmId, movementId) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${movementId ?? "no movement"}`,
  ).data;
}

// What one press noted: its own id, the feedings, how much of each it was, the day and the words. It is taken back by those.
export type Noted = { ok: true; note: string; ids: string[]; quantities: number[]; day: string; notes: string | null };

export type OpeningStock = { quantity: number; day: string; cost?: number | null };

// What the screens write about the feed. All of it is written on this phone,
// shows at once and is sent when there is a connection: nothing waits for
// one. What a purchase cost is the owner's: a worker's screen never gives one,
// and this takes it out of what a worker's screen would give all the same.
export function useFeedWriter() {
  const database = useDatabase();
  const { user } = useAuth();
  const { farm } = useFarm();
  const { syncAfterChange } = useSync();
  const isOwner = farm?.role === "owner";

  type Failed = Extract<FeedResult, { ok: false }>;
  const written = async <Result extends { ok: boolean }>(write: (farmId: string, userId: string) => Promise<Result>): Promise<Result | Failed> => {
    if (!farm || !user) {
      return { ok: false, error: "notHere" };
    }
    let result: Result;
    try {
      result = await write(farm.id, user.id);
    } catch {
      // The phone could not write it.
      return { ok: false, error: "notHere" };
    }
    if (result.ok) {
      // On its way to the server, which nobody waits for.
      void syncAfterChange();
    }
    return result;
  };
  const costOf = (cost: number | null | undefined) => (isOwner ? cost : undefined);

  return {
    // What a day has already, for a form that is saved before its screen could read that.
    fedOn: (day: string) => (farm ? readFedOn(database, farm.id, day) : Promise.resolve([])),
    // Enters a kind of feed, under an id made here that it keeps on the server, with its opening stock if there is one.
    createItem: (values: FeedItemValues, openingStock?: OpeningStock) =>
      written((farmId, userId) => {
        const item: NewFeedItem = { ...values, id: newId(), farmId, userId };
        if (openingStock) {
          item.openingStock = { movementId: newId(), quantity: openingStock.quantity, day: openingStock.day, cost: costOf(openingStock.cost) };
        }
        return createFeedItem(database, item);
      }),
    // Notes a count of a feed: the first one, or one more, which has an id made on the phone. And takes it back right after.
    countItem: (itemId: string, onHand: number, day: string, more: { id?: string; order?: InItsDay } = {}) =>
      written((farmId, userId) => countFeed(database, { farmId, itemId, userId, onHand, day, ...more })),
    takeBackCount: (itemId: string, id = countId(itemId)) => written((farmId) => removeMovement(database, farmId, id)),
    correctCount: (correction: Parameters<typeof correctCount>[2]) => written((farmId) => correctCount(database, farmId, correction)),
    // Corrects an item, or a movement, from what the form was opened with.
    correctItem: (itemId: string, values: FeedItemValues & { opened: FeedItemValues }) =>
      written((farmId) => correctFeedItem(database, farmId, itemId, values)),
    // The farm no longer uses it, from today on: what was bought and given of it stays. Or uses it again.
    stopItem: (itemId: string) => written((farmId) => stopFeedItem(database, farmId, itemId, dayOf(new Date()))),
    resumeItem: (itemId: string) => written((farmId) => resumeFeedItem(database, farmId, itemId)),
    removeItem: (itemId: string) => written((farmId) => removeFeedItem(database, farmId, itemId)),
    // Gives up what the server refused of an item: a change is taken back, and an item the server never had leaves the phone.
    giveUpItem: (itemId: string) => undoFeedItemChange(database, itemId),
    // Records a purchase, or what was given on a day, under an id made here, which is given back to take it away again.
    record: (itemId: string, kind: MovementKind, values: MovementValues) =>
      written<Noted | Failed>(async (farmId, userId) => {
        const [id, note] = [newId(), newId()];
        const result = await recordMovement(database, { ...values, cost: costOf(values.cost), id, farmId, itemId, kind, userId, noteId: note });
        return result.ok ? { ok: true, note, ids: [id], quantities: [values.quantity], day: values.day, notes: values.notes?.trim() || null } : result;
      }),
    // Records all that is given together: every feeding, or none. Their ids are given back too.
    give: (portions: readonly PlacedPortion[], day: string) =>
      written<Noted | Failed>(async (farmId, userId) => {
        const note = newId();
        const result = await givePortions(database, { farmId, userId, day, portions, noteId: note });
        return result.ok ? { ...result, note, quantities: portions.map(({ quantity }) => quantity), day, notes: null } : result;
      }),
    // Takes back what one of these two noted, and only that: what somebody else noted as well stays.
    takeBack: ({ ids, note, quantities, day, notes }: Omit<Noted, "ok">) =>
      written((farmId) => removeFeedings(database, farmId, ids, { note, quantities, day, notes })),
    correctMovement: (movementId: string, values: MovementValues & { opened: MovementValues }) =>
      written((farmId) => correctMovement(database, farmId, movementId, { ...values, cost: costOf(values.cost) })),
    removeMovement: (movementId: string) => written((farmId) => removeMovement(database, farmId, movementId)),
    giveUpMovement: (movementId: string) => undoMovementChange(database, movementId),
    // The rounds: kept, corrected from what the form was opened with, deleted.
    keepRound: (values: RoundValues) => written((farmId, userId) => createRound(database, { ...values, id: newId(), farmId, userId })),
    correctRound: (roundId: string, values: RoundValues & { opened: RoundValues }) => written((farmId) => correctRound(database, farmId, roundId, values)),
    removeRound: (roundId: string) => written((farmId) => removeRound(database, farmId, roundId)),
    giveUpRound: (roundId: string) => undoRoundChange(database, roundId),
  };
}
