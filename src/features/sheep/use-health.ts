import { useAuth } from "@/features/auth/auth-context";
import { useFarm } from "@/features/farm/farm-context";
import { useSync } from "@/features/sync/sync-context";
import { useDatabase } from "@/lib/db/database-context";
import { newId } from "@/lib/db/new-id";
import { useLocalQuery } from "@/lib/db/use-local-query";

import {
  correctHealth,
  endEmergency,
  healthTables,
  readHealth,
  readHealthCost,
  readHealthEntry,
  readHealthFlags,
  recordHealth,
  removeHealth,
  undoHealthChange,
  type HealthEntry,
  type HealthFlag,
  type HealthResult,
} from "./health-records";

// A cost, and the ticks that may still have to be sent before it can be said.
const costTables = ["finance_entries", "farm_task_animals"] as const;

// The health events of one animal of the current farm, the latest first, read
// from the phone's own database and kept up to date: an event recorded on
// this phone, or brought by the sync, is in them at once. `records` is
// undefined for the moment the first reading takes.
export function useSheepHealth(sheepId: string | null) {
  const database = useDatabase();
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  const read = useLocalQuery(
    healthTables,
    (local) => (farmId && sheepId ? readHealth(local, farmId, sheepId) : Promise.resolve([])),
    `${farmId ?? "no farm"} ${sheepId ?? "no animal"}`,
  );

  // Gives up what the server refused of an event: a change is taken back, and
  // an event the server never had leaves the phone.
  const giveUp = async (recordId: string): Promise<void> => {
    await undoHealthChange(database, recordId);
    await read.reload();
  };

  return { records: read.data, giveUp };
}

// One event, for the form that corrects it. Undefined for the moment the
// reading takes, null when the farm has no such event (any more).
export function useHealthEntry(recordId: string | null) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    healthTables,
    (local) => (farmId && recordId ? readHealthEntry(local, farmId, recordId) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${recordId ?? "no event"}`,
  ).data;
}

// What an event cost, for the form that corrects it, and whether that can be
// said yet (see readHealthCost). The owner's alone: null for a worker, and for no
// event. Undefined for the moment the reading takes.
export function useHealthCost(recordId: string | null) {
  const { farm } = useFarm();
  const isOwner = farm?.role === "owner";

  return useLocalQuery(
    costTables,
    (local) => (isOwner && recordId ? readHealthCost(local, recordId) : Promise.resolve(null)),
    `${isOwner ? farm.id : "no farm"} ${recordId ?? "no event"}`,
  ).data;
}

// What the list of the flock says of each animal's health, by the animal's
// id: a withdrawal period, or a vaccination or a deworming due. An animal
// with nothing to say is not in it. Undefined for the moment the reading takes.
export function useHealthFlags(today: string): Record<string, HealthFlag> | undefined {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(healthTables, (local) => (farmId ? readHealthFlags(local, farmId, today) : Promise.resolve({})), `${farmId ?? "no farm"} ${today}`).data;
}

// What the screens write about a health event. All of it is written on this
// phone, shows at once and is sent when there is a connection: nothing waits for one.
export function useHealthWriter() {
  const database = useDatabase();
  const { user } = useAuth();
  const { farm } = useFarm();
  const { syncAfterChange } = useSync();

  const written = async (write: (farmId: string, userId: string) => Promise<HealthResult>): Promise<HealthResult> => {
    if (!farm || !user) {
      return { ok: false, error: "notHere" };
    }
    let result: HealthResult;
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
    // Records an event for an animal, under an id made here that it keeps on the server.
    record: (sheepId: string, entry: HealthEntry) => written((farmId, userId) => recordHealth(database, { ...entry, id: newId(), farmId, sheepId, userId })),
    // Corrects an event that was recorded.
    correct: (recordId: string, entry: HealthEntry) => written((farmId) => correctHealth(database, farmId, recordId, entry)),
    // Removes an event that was recorded by mistake.
    remove: (recordId: string) => written((farmId) => removeHealth(database, farmId, recordId)),
    // Says that an animal needs no help any more.
    endEmergency: (recordId: string) => written((farmId) => endEmergency(database, farmId, recordId)),
  };
}
