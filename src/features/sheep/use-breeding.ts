import { useAuth } from "@/features/auth/auth-context";
import { useFarm } from "@/features/farm/farm-context";
import { useSync } from "@/features/sync/sync-context";
import { useDatabase } from "@/lib/db/database-context";
import { newId } from "@/lib/db/new-id";
import { useLocalQuery } from "@/lib/db/use-local-query";

import {
  breedingTables,
  correctMating,
  readCarrying,
  readMatingEntry,
  readMatings,
  readMatingsOf,
  recordBirth,
  recordMating,
  removeMating,
  undoMatingChange,
  type BirthResult,
  type Carrying,
  type Mating,
  type MatingEntry,
  type MatingResult,
  type NewBirth,
} from "./breeding-records";

// The matings of the current farm, the latest first, read from the phone's
// own database and kept up to date. `matings` is undefined for the moment the
// first reading takes.
export function useMatings() {
  const database = useDatabase();
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  const read = useLocalQuery(breedingTables, (local) => (farmId ? readMatings(local, farmId) : Promise.resolve([])), farmId ?? "no farm");

  // Gives up what the server refused of a mating: a change is taken back, and
  // a mating the server never had leaves the phone.
  const giveUp = async (matingId: string): Promise<void> => {
    await undoMatingChange(database, matingId);
    await read.reload();
  };

  return { matings: read.data, giveUp };
}

// The matings one animal took part in, as the ewe or as the ram, the latest first.
export function useMatingsOf(sheepId: string | null) {
  const database = useDatabase();
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  const read = useLocalQuery(
    breedingTables,
    (local) => (farmId && sheepId ? readMatingsOf(local, farmId, sheepId) : Promise.resolve([])),
    `${farmId ?? "no farm"} ${sheepId ?? "no animal"}`,
  );
  const giveUp = async (matingId: string): Promise<void> => {
    await undoMatingChange(database, matingId);
    await read.reload();
  };

  return { matings: read.data, giveUp };
}

// One mating, for the form that corrects it. Undefined for the moment the
// reading takes, null when the farm has no such mating (any more).
export function useMatingEntry(matingId: string | null) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    breedingTables,
    (local) => (farmId && matingId ? readMatingEntry(local, farmId, matingId) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${matingId ?? "no mating"}`,
  ).data;
}

// The ewes of the current farm that carry, or may since they were mated, by their id, for
// the list of the flock. Undefined for the moment the reading takes.
export function useCarryingEwes(): Record<string, Carrying> | undefined {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(breedingTables, (local) => (farmId ? readCarrying(local, farmId) : Promise.resolve({})), farmId ?? "no farm").data;
}

// What the screens write about the breeding. All of it is written on this
// phone, shows at once and is sent when there is a connection: nothing waits for one.
export function useBreedingWriter() {
  const database = useDatabase();
  const { user } = useAuth();
  const { farm } = useFarm();
  const { syncAfterChange } = useSync();

  const written = async <Result extends { ok: boolean }>(write: (farmId: string, userId: string) => Promise<Result>, notHere: Result): Promise<Result> => {
    if (!farm || !user) {
      return notHere;
    }
    let result: Result;
    try {
      result = await write(farm.id, user.id);
    } catch {
      // The phone could not write it.
      return notHere;
    }
    if (result.ok) {
      // On its way to the server, which nobody waits for.
      void syncAfterChange();
    }
    return result;
  };
  const notHere: MatingResult = { ok: false, error: "notHere" };
  const birthNotHere: BirthResult = { ok: false, error: "notHere" };

  return {
    // Records a mating of a ewe, under an id made here that it keeps on the server.
    record: (eweId: string, entry: MatingEntry) =>
      written((farmId, userId) => recordMating(database, { ...entry, id: newId(), farmId, eweId, userId }), notHere),
    // Corrects a mating that was recorded, from what the form was opened with.
    correct: (matingId: string, entry: MatingEntry & { opened: Mating }) => written((farmId) => correctMating(database, farmId, matingId, entry), notHere),
    // Removes a mating that was recorded by mistake.
    remove: (matingId: string) => written((farmId) => removeMating(database, farmId, matingId), notHere),
    // Records a birth: the lambing, and the lambs as animals of the flock.
    birth: (birth: Omit<NewBirth, "farmId" | "userId" | "id">) =>
      written((farmId, userId) => recordBirth(database, { ...birth, id: newId(), farmId, userId }), birthNotHere),
  };
}
