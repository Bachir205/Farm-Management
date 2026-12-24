import { createContext, useContext, useRef, useState, type ReactNode } from "react";

import { useAuth } from "@/features/auth/auth-context";
import { useSync } from "@/features/sync/sync-context";
import { useDatabase } from "@/lib/db/database-context";
import { newId } from "@/lib/db/new-id";
import { useLocalQuery } from "@/lib/db/use-local-query";

import {
  chooseFarm,
  createFarm as createFarmOnPhone,
  discardRefusedFarm as discardOnPhone,
  farmTables,
  isWhole,
  readMyFarms,
  wholeFarmTables,
  type Farm,
  type MyFarms,
} from "./farm-records";
import { joinFarm as joinFarmOnServer, type FarmAnswer, type FarmErrorCode } from "./farm-requests";

export type { Farm, FarmRole } from "./farm-records";
export type { FarmErrorCode } from "./farm-requests";

export type Species = "sheep" | "poultry";

// "all" is the default on the farm's own screens (Home, Tasks, Feed, Finance):
// every species together.
export type SpeciesFilter = Species | "all";

// Where the app is with the farm of whoever is signed in.
//   starting  the phone's own database is being read: a moment, at the start
//   loading   this phone knows no farm and the server has not answered yet
//   none      the server says there is no farm: the user creates one or joins one
//   unknown   this phone knows no farm and the server could not be asked
//   ready     there is a farm
export type FarmStatus = "starting" | "loading" | "none" | "unknown" | "ready";

export type FarmResult = { ok: true } | { ok: false; error: FarmErrorCode };

type FarmContextValue = {
  status: FarmStatus;
  // null until the user has created or joined a farm.
  farm: Farm | null;
  // False as long as the farm may have more than this phone has received of it (see isWhole).
  farmIsWhole: boolean;
  // Every farm the user is in, the one they joined first at the start. The
  // app is on one of them at a time: `farm`.
  farms: Farm[];
  // Opens the app on another of them. Every screen then reads that farm, and
  // what the user is there: its owner, or a worker.
  openFarm: (farmId: string) => Promise<void>;
  // True when the user has no farm because the owner of the one they worked
  // on took them out of it: the screen that offers to create or join one says so.
  wasRemoved: boolean;
  // Both open the app on the farm when they succeed. A farm is created on
  // this phone, with or without a connection, and sent when there is one.
  // Joining needs a connection: the code is the server's to check.
  createFarm: (name: string) => Promise<FarmResult>;
  joinFarm: (code: string) => Promise<FarmResult>;
  // Takes back a new farm the server refused, only after confirmation.
  discardRefusedFarm: () => Promise<boolean>;
  // Asks the server again, after "unknown".
  checkAgain: () => void;
  species: SpeciesFilter;
  setSpecies: (species: SpeciesFilter) => void;
};

const FarmContext = createContext<FarmContextValue | null>(null);

const nobody: MyFarms = { farm: null, farms: [], asked: false, removed: false };

// The farm comes from the phone's own database, so someone who has one opens
// on it at once, with or without a connection. The server is asked at every
// start, sign-in and return to the app (see SyncProvider): it brings a new
// name, and the news that a worker was removed from the farm. Only an answer
// of the server without a farm means "no farm": a request that fails never
// takes away a farm the phone knows.
export function FarmProvider({ children }: { children: ReactNode }) {
  const database = useDatabase();
  const { user } = useAuth();
  const { syncing, lastResult, syncNow, syncAfterChange } = useSync();
  const userId = user?.id ?? null;
  const [species, setSpecies] = useState<SpeciesFilter>("all");
  // The farm that is being created, if one is: see createFarm.
  const creating = useRef<Promise<FarmResult> | null>(null);

  const mine = useLocalQuery(farmTables, (local) => (userId ? readMyFarms(local, userId) : Promise.resolve(nobody)), userId ?? "nobody");
  const farm = mine.data?.farm ?? null;
  const whole = useLocalQuery(wholeFarmTables, (local) => (farm ? isWhole(local, farm) : Promise.resolve(true)), farm ? `${farm.id} ${farm.role}` : "no farm");

  let status: FarmStatus;
  if (!userId) {
    status = "none";
  } else if (!mine.data) {
    status = "starting";
  } else if (mine.data.farm) {
    status = "ready";
  } else if (mine.data.asked) {
    status = "none";
  } else {
    // Nothing on the phone, and the server has not said yet whether there is a farm.
    status = !syncing && lastResult && !lastResult.ok ? "unknown" : "loading";
  }

  // After the server has let this person into a farm: bring it to the phone, and open on it.
  const openOn = async (answer: FarmAnswer): Promise<FarmResult> => {
    if (!userId) {
      return { ok: false, error: "unknown" };
    }
    if (!answer.ok) {
      return answer;
    }
    const brought = await syncAfterChange();
    const { farms } = await readMyFarms(database, userId);
    if (!farms.some((known) => known.id === answer.farm.id)) {
      // The farm exists on the server. Trying again finds it there and brings it.
      return brought.ok ? { ok: false, error: "unknown" } : brought;
    }
    // Chosen once it is there: until then the app stays on the farm it is on.
    await chooseFarm(database, answer.farm.id);
    await mine.reload();
    return { ok: true };
  };

  // The farm is written on this phone, under an id made here, and is on screen
  // when this ends. The sync sends it, which nobody waits for: without a
  // connection it goes later, and the same id cannot make a second farm.
  const createOnPhone = async (ownerId: string, name: string): Promise<FarmResult> => {
    try {
      if (!(await createFarmOnPhone(database, { id: newId(), name, ownerId }))) {
        return { ok: false, error: "unknown" };
      }
    } catch {
      // The phone could not write it.
      return { ok: false, error: "unknown" };
    }
    await mine.reload();
    void syncAfterChange();
    return { ok: true };
  };

  const createFarm = (name: string): Promise<FarmResult> => {
    if (!userId) {
      return Promise.resolve({ ok: false, error: "unknown" });
    }
    // A second press while the first is being written gets the answer of the first: one farm, not two.
    creating.current ??= createOnPhone(userId, name).finally(() => {
      creating.current = null;
    });
    return creating.current;
  };

  // The farms this phone knows the user is in say which one a code has just added.
  const joinFarm = async (code: string): Promise<FarmResult> =>
    userId
      ? openOn(
          await joinFarmOnServer(
            userId,
            code,
            (mine.data?.farms ?? []).map((known) => known.id),
          ),
        )
      : { ok: false, error: "unknown" };

  const openFarm = async (farmId: string): Promise<void> => {
    // Only a farm the user is in: the choice of any other one would not hold.
    if (mine.data?.farms.some((known) => known.id === farmId)) {
      await chooseFarm(database, farmId);
      await mine.reload();
    }
  };

  const discardRefusedFarm = async (): Promise<boolean> => {
    if (!userId || !farm?.creationRefused) {
      return false;
    }
    const removed = await discardOnPhone(database, farm.id, userId).catch(() => false);
    await mine.reload();
    return removed;
  };

  const checkAgain = () => {
    void syncNow();
  };

  return (
    <FarmContext.Provider
      value={{
        status,
        farm,
        // Not known yet, for a moment: nothing is said of it.
        farmIsWhole: whole.data ?? true,
        farms: mine.data?.farms ?? [],
        openFarm,
        wasRemoved: mine.data?.removed ?? false,
        createFarm,
        joinFarm,
        discardRefusedFarm,
        checkAgain,
        species,
        setSpecies,
      }}>
      {children}
    </FarmContext.Provider>
  );
}

// The current farm, how to get one, and the species the user is looking at.
export function useFarm() {
  const value = useContext(FarmContext);
  if (!value) {
    throw new Error("useFarm must be used inside <FarmProvider>.");
  }
  return value;
}
