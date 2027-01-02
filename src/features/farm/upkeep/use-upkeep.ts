import { useTranslation } from "react-i18next";

import { useAuth } from "@/features/auth/auth-context";
import { useFarm } from "@/features/farm/farm-context";
import { useSayDone } from "@/features/shell/use-say-done";
import { useSync } from "@/features/sync/sync-context";
import { dayOf } from "@/lib/calendar-date";
import { useDatabase } from "@/lib/db/database-context";
import { newId } from "@/lib/db/new-id";
import { countId } from "@/lib/db/shared-ids";
import { useLocalQuery } from "@/lib/db/use-local-query";

import type { InItsDay } from "../feed/stock-counts";
import type { Cost } from "../finance/cost-records";
import {
  correctUpkeepItem,
  correctUpkeepRecord,
  countRefusedUpkeep,
  correctSupplyCount,
  countSupply,
  createUpkeepItem,
  markUpkeepDone,
  readUpkeepEntry,
  readUpkeepOverview,
  readUpkeepRecord,
  recordUpkeep,
  removeUpkeepItem,
  removeUpkeepRecord,
  resumeUpkeepItem,
  stopUpkeepItem,
  takeBackUpkeep,
  undoUpkeepEntries,
  undoUpkeepItemChange,
  undoUpkeepRecordChange,
  upkeepTables,
  type PickChanges,
  type UpkeepAct,
  type UpkeepDone,
  type UpkeepKind,
  type UpkeepRecordValues,
  type UpkeepResult,
  type UpkeepValues,
} from "./upkeep-records";

// The equipment, the cleaning or the supplies of the current farm on that day
// (see readUpkeepOverview), read from the phone's own database and kept up to date:
// what is noted on this phone, or brought by the sync, counts at once.
// Undefined for the moment the first reading takes.
export function useUpkeepOverview(kind: UpkeepKind, today: string) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    upkeepTables,
    (local) => (farmId ? readUpkeepOverview(local, farmId, kind, today) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${kind} ${today}`,
  ).data;
}

// One entry with its log. Undefined for the moment the reading takes, null
// when the farm has no such entry (any more).
export function useUpkeepEntry(itemId: string | null, today: string) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    upkeepTables,
    (local) => (farmId && itemId ? readUpkeepEntry(local, farmId, itemId, today) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${itemId ?? "no entry"} ${today}`,
  ).data;
}

// One record, for the form that corrects it. The same undefined and null.
export function useUpkeepRecordEntry(recordId: string | null) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    upkeepTables,
    (local) => (farmId && recordId ? readUpkeepRecord(local, farmId, recordId) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${recordId ?? "no record"}`,
  ).data;
}

const noneRefused: Record<UpkeepKind, number> = { equipment: 0, cleaning: 0, supply: 0, washing: 0 };

// How many entries and records of the current farm the server refused and that wait for someone, of each
// kind. Undefined while they are counted.
export function useRefusedUpkeepCount(): Record<UpkeepKind, number> | undefined {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(upkeepTables, (local) => (farmId ? countRefusedUpkeep(local, farmId) : Promise.resolve(noneRefused)), farmId ?? "no farm").data;
}

// What the screens write about the upkeep. All of it is written on this
// phone, shows at once and is sent when there is a connection: nothing waits
// for one.
export function useUpkeepWriter() {
  const database = useDatabase();
  const { user } = useAuth();
  const { farm } = useFarm();
  const { syncAfterChange } = useSync();

  const written = async <Result extends { ok: boolean }>(
    write: (farmId: string, userId: string) => Promise<Result>,
  ): Promise<Result | { ok: false; error: "notHere" }> => {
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

  return {
    // Enters a tool, something to clean or a supply, under an id made here that it keeps on the server. What there is of a supply is counted today, or was bought when it has a cost.
    createItem: (kind: UpkeepKind, { inStock, ...values }: UpkeepValues & { inStock?: { quantity: number; cost?: Cost } | null; price?: Cost }) =>
      written((farmId, userId) => {
        const openingStock = inStock ? { ...inStock, recordId: newId(), day: dayOf(new Date()) } : undefined;
        return createUpkeepItem(database, { ...values, id: newId(), farmId, userId, kind, openingStock });
      }),
    // Notes the first count of a supply, and takes that back right after.
    countItem: (itemId: string, onHand: number, day: string, more: { id?: string; order?: InItsDay } = {}) =>
      written((farmId, userId) => countSupply(database, { farmId, itemId, userId, onHand, day, ...more })),
    takeBackCount: (itemId: string, id = countId(itemId)) => written((farmId) => removeUpkeepRecord(database, farmId, id)),
    correctCount: (correction: Parameters<typeof correctSupplyCount>[2]) => written((farmId) => correctSupplyCount(database, farmId, correction)),
    // Corrects an entry, or a record, from what the form was opened with.
    correctItem: (itemId: string, values: UpkeepValues & { opened: UpkeepValues; picks?: PickChanges; price?: Cost; openedPrice?: Cost | null }) =>
      written((farmId) => correctUpkeepItem(database, farmId, itemId, values)),
    // The farm no longer uses it, from today on: its log stays. Or uses it again.
    stopItem: (itemId: string) => written((farmId) => stopUpkeepItem(database, farmId, itemId, dayOf(new Date()))),
    resumeItem: (itemId: string) => written((farmId) => resumeUpkeepItem(database, farmId, itemId)),
    removeItem: (itemId: string) => written((farmId) => removeUpkeepItem(database, farmId, itemId)),
    // Gives up what the server refused of an entry: a change is taken back, and an entry the server never had leaves the phone.
    giveUpItem: (itemId: string) => undoUpkeepItemChange(database, itemId),
    // Notes a service, a cleaning, a problem, a repair, a purchase or a usage, under an id made on this phone.
    record: (itemId: string, act: UpkeepAct, values: UpkeepRecordValues & { cost?: Cost }, id: string = newId()) =>
      written((farmId, userId) => recordUpkeep(database, { ...values, id, farmId, itemId, act, userId })),
    // The same in one press: done, or repaired. The record it makes has the `id` that is given. Then that press, taken back.
    markDone: ({ id, itemId, need, day }: { id: string; itemId: string; need: "done" | "repair"; day: string }) =>
      written((farmId, userId) => markUpkeepDone(database, { id, farmId, itemId, userId, need, day })),
    takeBack: (noted: { id: string; day: string }) => written((farmId) => takeBackUpkeep(database, farmId, noted)),
    // Takes back the records that were chosen among those of a day, from the list of what was done.
    undoEntries: (chosen: Pick<UpkeepDone, "itemId" | "act" | "day" | "entries">) => written((farmId) => undoUpkeepEntries(database, farmId, chosen)),
    correctRecord: (recordId: string, values: UpkeepRecordValues & { opened: UpkeepRecordValues; cost?: Cost; openedCost?: Cost | null }) =>
      written((farmId) => correctUpkeepRecord(database, farmId, recordId, values)),
    removeRecord: (recordId: string) => written((farmId) => removeUpkeepRecord(database, farmId, recordId)),
    giveUpRecord: (recordId: string) => undoUpkeepRecordChange(database, recordId),
  };
}

// Marks a place cleaned, a tool looked after or repaired, in one press, and offers to take that
// back: the record of this press alone, not what somebody else noted that day.
export function useFinishUpkeep() {
  const { t } = useTranslation("upkeep");
  const { markDone, takeBack } = useUpkeepWriter();
  const sayDone = useSayDone();

  return async ({ itemId, need, name }: { itemId: string; need: "done" | "repair"; name: string }): Promise<UpkeepResult> => {
    const noted = { id: newId(), day: dayOf(new Date()) };
    const result = await markDone({ ...noted, itemId, need });
    if (result.ok) {
      sayDone(t(need === "repair" ? "saidRepaired" : "saidDone", { name }), () => takeBack(noted));
    }
    return result;
  };
}
