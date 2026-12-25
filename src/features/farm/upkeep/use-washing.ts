import { useAuth } from "@/features/auth/auth-context";
import { useFarm } from "@/features/farm/farm-context";
import { useSync } from "@/features/sync/sync-context";
import { dayOf } from "@/lib/calendar-date";
import { useDatabase } from "@/lib/db/database-context";
import type { LocalDatabase } from "@/lib/db/local-database";
import { newId } from "@/lib/db/new-id";
import { useLocalQuery } from "@/lib/db/use-local-query";

import { cleaningTables, createCleaning, makeRegular, readCleaning, type CleaningValues } from "./cleaning-records";
import {
  correctTime,
  correctWash,
  countLeftOn,
  finishWashing,
  noteWash,
  readSheepWash,
  readSheepWashing,
  readWashing,
  removeTime,
  removeWash,
  undoWashChange,
  unwashSheep,
  washAllOn,
  washingTables,
  washSheep,
  type Hand,
  type WashVersion,
} from "./washing-records";
import type { Task } from "@/features/tasks/task-records";

// The cleaning of the current farm in one place (see readCleaning), read from
// the phone's own database and kept up to date. Undefined for the moment the
// first reading takes.
export function useCleaning(today: string) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(cleaningTables, (local) => (farmId ? readCleaning(local, farmId, today) : Promise.resolve(null)), `${farmId ?? "no farm"} ${today}`)
    .data;
}

// One washing with its sheep, without its last times (see useWashingTimes).
// Undefined for the moment the reading takes, null when the farm has no such
// washing (any more).
export function useWashing(itemId: string | null, today: string) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    washingTables,
    (local) => (farmId && itemId ? readWashing(local, farmId, itemId, today, { withTimes: false }) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${itemId ?? "no washing"} ${today}`,
  ).data;
}

// The last times a washing was over, the latest first. They take every wash of
// some months to work out: only the screen that shows them asks. Undefined for
// the moment the reading takes, and for no washing.
export function useWashingTimes(itemId: string | null, today: string) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    washingTables,
    async (local) => (farmId && itemId ? ((await readWashing(local, farmId, itemId, today))?.times ?? []) : undefined),
    `${farmId ?? "no farm"} ${itemId ?? "no washing"} ${today}`,
  ).data;
}

// How many sheep are noted when all of them were washed on that day. Undefined
// for the moment the reading takes, and without a day.
export function useLeftOn(itemId: string, day: string | null, today: string) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    washingTables,
    (local) => (farmId && day ? countLeftOn(local, farmId, itemId, day, today) : Promise.resolve(undefined)),
    `${farmId ?? "no farm"} ${itemId} ${day ?? "no day"} ${today}`,
  ).data;
}

// The washes of one sheep, with its next one. Undefined for the moment the reading takes.
export function useSheepWashing(sheepId: string | null, today: string) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    washingTables,
    (local) => (farmId && sheepId ? readSheepWashing(local, farmId, sheepId, today) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${sheepId ?? "no animal"} ${today}`,
  ).data;
}

// One wash, for the form that corrects it. The same undefined and null.
export function useSheepWash(washId: string | null) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    washingTables,
    (local) => (farmId && washId ? readSheepWash(local, farmId, washId) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${washId ?? "no wash"}`,
  ).data;
}

type Written = { ok: true } | { ok: false; error: string };

// What the screens write about the cleaning and the washing. All of it is
// written on this phone, under the name of whoever is signed in, shows at once
// and is sent when there is a connection: nothing waits for one.
export function useWashingWriter() {
  const database = useDatabase();
  const { user } = useAuth();
  const { farm } = useFarm();
  const { syncAfterChange } = useSync();

  const written = async <Result extends Written>(
    write: (local: LocalDatabase, hand: Hand) => Promise<Result>,
  ): Promise<Result | { ok: false; error: "notHere" }> => {
    if (!farm || !user) {
      return { ok: false, error: "notHere" };
    }
    let result: Result;
    try {
      result = await write(database, { farmId: farm.id, userId: user.id, today: dayOf(new Date()), newId });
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

  return {
    // Enters a place to clean or the sheep to wash, once or regularly.
    create: (values: CleaningValues) => written((local, hand) => createCleaning(local, hand, values)),
    // Cleans regularly what was a task to do once.
    makeRegular: (opened: Task, values: CleaningValues) => written((local, hand) => makeRegular(local, hand, opened, values)),
    // Ticks sheep of a washing as washed today, or takes one of them back.
    wash: (itemId: string, sheepIds: readonly string[]) => written((local, hand) => washSheep(local, hand, itemId, sheepIds, hand.today)),
    unwash: (itemId: string, sheepId: string) => written((local, hand) => unwashSheep(local, hand, itemId, sheepId)),
    // The washing is over for this time without the sheep that are left.
    finish: (itemId: string) => written((local, hand) => finishWashing(local, hand, itemId)),
    // All of them were washed on a day; one of the last times is corrected, or taken back.
    washAllOn: (itemId: string, version: WashVersion) => written((local, hand) => washAllOn(local, hand, itemId, version)),
    correctTime: (itemId: string, version: WashVersion & { opened: WashVersion }) => written((local, hand) => correctTime(local, hand, itemId, version)),
    removeTime: (itemId: string, day: string) => written((local, hand) => removeTime(local, hand, itemId, day)),
    // One sheep was washed, on its own page; a wash is corrected, or removed.
    note: (sheepId: string, version: WashVersion) => written((local, hand) => noteWash(local, hand, sheepId, version)),
    correct: (washId: string, version: WashVersion & { opened: WashVersion }) => written((local, hand) => correctWash(local, hand, washId, version)),
    remove: (washId: string) => written((local, hand) => removeWash(local, hand, washId)),
    // Gives up what the server refused of a wash.
    giveUp: (washId: string) => undoWashChange(database, washId),
  };
}
