import { createContext, useContext, useState, type ReactNode } from "react";

import { useAuth } from "@/features/auth/auth-context";
import { useSync } from "@/features/sync/sync-context";
import { useDatabase } from "@/lib/db/database-context";
import { useLocalQuery } from "@/lib/db/use-local-query";

import { chooseFarm, farmTables, readMyFarms, type Farm, type MyFarms } from "./farm-records";
import { createFarm as createFarmOnServer, joinFarm as joinFarmOnServer, type FarmAnswer, type FarmErrorCode } from "./farm-requests";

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
  // Both need a connection, and both open the app on the farm when they succeed.
  createFarm: (name: string) => Promise<FarmResult>;
  joinFarm: (code: string) => Promise<FarmResult>;
  // Asks the server again, after "unknown".
  checkAgain: () => void;
  species: SpeciesFilter;
  setSpecies: (species: SpeciesFilter) => void;
};

const FarmContext = createContext<FarmContextValue | null>(null);

const nobody: MyFarms = { farm: null, asked: false };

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

  const mine = useLocalQuery(
    farmTables,
    (local) => (userId ? readMyFarms(local, userId) : Promise.resolve(nobody)),
    userId ?? "nobody",
  );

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

  // After the server has created or joined the farm: bring it to the phone, and open on it.
  const openOn = async (answer: FarmAnswer): Promise<FarmResult> => {
    if (!userId) {
      return { ok: false, error: "unknown" };
    }
    if (!answer.ok) {
      return answer;
    }
    await chooseFarm(database, answer.farm.id);
    const brought = await syncAfterChange();
    if (!brought.ok) {
      // The farm exists on the server. Trying again finds it there and brings it.
      return brought;
    }
    await mine.reload();
    return (await readMyFarms(database, userId)).farm ? { ok: true } : { ok: false, error: "unknown" };
  };

  const createFarm = async (name: string): Promise<FarmResult> =>
    userId ? openOn(await createFarmOnServer(userId, name)) : { ok: false, error: "unknown" };

  const joinFarm = async (code: string): Promise<FarmResult> =>
    userId ? openOn(await joinFarmOnServer(userId, code)) : { ok: false, error: "unknown" };

  const checkAgain = () => {
    void syncNow();
  };

  return (
    <FarmContext.Provider
      value={{ status, farm: mine.data?.farm ?? null, createFarm, joinFarm, checkAgain, species, setSpecies }}>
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
