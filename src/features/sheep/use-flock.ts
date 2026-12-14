import { useAuth } from "@/features/auth/auth-context";
import { useFarm } from "@/features/farm/farm-context";
import { useSync } from "@/features/sync/sync-context";
import { useDatabase } from "@/lib/db/database-context";
import { newId } from "@/lib/db/new-id";
import { useLocalQuery } from "@/lib/db/use-local-query";

import {
  correctSheep,
  countRefusedSheep,
  createSheep,
  flockTables,
  hasSheep,
  readFlock,
  readSheepEntry,
  undoSheepChange,
  type SheepEntry,
  type SheepResult,
} from "./sheep-records";

// What depends on the animals alone, and not on their weights.
const sheepTable = ["sheep"] as const;

// The flock of the current farm, read from the phone's own database and kept
// up to date: an animal entered on this phone, or brought by the sync, is in
// it at once. `animals` is undefined for the moment the first reading takes.
export function useFlock() {
  const database = useDatabase();
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  const flock = useLocalQuery(
    flockTables,
    (local) => (farmId ? readFlock(local, farmId) : Promise.resolve([])),
    farmId ?? "no farm",
  );

  // Gives up what the server refused of an animal: a change is taken back, and
  // an animal the server never had leaves the phone. The list has it when this ends.
  const giveUp = async (sheepId: string): Promise<void> => {
    await undoSheepChange(database, sheepId);
    await flock.reload();
  };

  return { animals: flock.data, giveUp };
}

// What the form writes of an animal. Both are written on this phone, show at
// once and are sent when there is a connection: they never wait for one.
export function useSheepWriter() {
  const database = useDatabase();
  const { user } = useAuth();
  const { farm } = useFarm();
  const { syncAfterChange } = useSync();

  const written = async (write: (farmId: string, userId: string) => Promise<SheepResult>): Promise<SheepResult> => {
    if (!farm || !user) {
      return { ok: false, error: "notHere" };
    }
    let result: SheepResult;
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
    // Enters a new animal, under an id made here that it keeps on the server.
    add: (entry: SheepEntry) => written((farmId, userId) => createSheep(database, { ...entry, id: newId(), farmId, userId })),
    // Corrects what was entered of an animal.
    correct: (sheepId: string, entry: SheepEntry) => written((farmId) => correctSheep(database, farmId, sheepId, entry)),
  };
}

// What was entered of one animal, for the form that corrects it. Undefined
// for the moment the reading takes, null when the farm has no such animal.
export function useSheepEntry(sheepId: string | null) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    sheepTable,
    (local) => (farmId && sheepId ? readSheepEntry(local, farmId, sheepId) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${sheepId ?? "no animal"}`,
  ).data;
}

// True once the current farm has an animal. Undefined for the moment the reading takes.
export function useHasSheep(): boolean | undefined {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    sheepTable,
    (local) => (farmId ? hasSheep(local, farmId) : Promise.resolve(false)),
    farmId ?? "no farm",
  ).data;
}

// How many animals of the current farm the server refused and that wait for someone.
export function useRefusedSheepCount(): number {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return (
    useLocalQuery(
      sheepTable,
      (local) => (farmId ? countRefusedSheep(local, farmId) : Promise.resolve(0)),
      farmId ?? "no farm",
    ).data ?? 0
  );
}
