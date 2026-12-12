import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import { useAuth } from "@/features/auth/auth-context";

import { createFarm as createFarmOnServer, joinFarm as joinFarmOnServer, loadMyFarms, type FarmErrorCode } from "./farm-requests";
import { forgetFarm, readRememberedFarm, rememberFarm, type Farm } from "./remembered-farm";

export type { Farm, FarmRole } from "./remembered-farm";
export type { FarmErrorCode } from "./farm-requests";

export type Species = "sheep" | "poultry";

// "all" is the default on the farm's own screens (Home, Tasks, Feed, Finance):
// every species together.
export type SpeciesFilter = Species | "all";

// Where the app is with the farm of whoever is signed in.
//   loading  this phone remembers no farm and the server has not answered yet
//   none     the server says there is no farm: the user creates one or joins one
//   unknown  this phone remembers no farm and the server could not be asked
//   ready    there is a farm
export type FarmStatus = "loading" | "none" | "unknown" | "ready";

export type FarmResult = { ok: true } | { ok: false; error: FarmErrorCode };

// `forUser` says whose farm this is: someone else signing in starts from nothing.
type FarmState =
  | { forUser: string | null; status: "loading" | "none" | "unknown"; farm: null }
  | { forUser: string; status: "ready"; farm: Farm };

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

// What this phone knows before the server answers.
function startFor(userId: string | null): FarmState {
  if (!userId) {
    return { forUser: null, status: "none", farm: null };
  }
  const farm = readRememberedFarm(userId);
  return farm ? { forUser: userId, status: "ready", farm } : { forUser: userId, status: "loading", farm: null };
}

export function FarmProvider({ children }: { children: ReactNode }) {
  const { user, status: authStatus } = useAuth();
  const userId = user?.id ?? null;

  // Someone who has a farm starts on it, with or without a connection: the
  // remembered farm is read at once.
  const [state, setState] = useState<FarmState>(() => startFor(userId));
  const [checks, setChecks] = useState(0);
  const [species, setSpecies] = useState<SpeciesFilter>("all");

  if (state.forUser !== userId) {
    // Another account signed in, or nobody is: start again for them.
    setState(startFor(userId));
  }

  useEffect(() => {
    if (!userId) {
      return;
    }
    let current = true;

    // What the server says, at every start and after each sign-in. It also
    // brings a new name, and the news that a worker was removed from the farm.
    void loadMyFarms(userId, { retry: true }).then((answer) => {
      if (!current) {
        return;
      }
      if (!answer.ok) {
        // The server could not be asked. A remembered farm stays.
        setState((known) => (known.status === "loading" ? { ...known, status: "unknown" } : known));
        return;
      }
      // The farm this phone was on if the user still belongs to it, else their first one.
      const rememberedId = readRememberedFarm(userId)?.id;
      const farm = answer.farms.find((candidate) => candidate.id === rememberedId) ?? answer.farms.at(0);
      if (farm) {
        rememberFarm(userId, farm);
        setState({ forUser: userId, status: "ready", farm });
      } else {
        forgetFarm();
        setState({ forUser: userId, status: "none", farm: null });
      }
    });

    return () => {
      current = false;
    };
  }, [userId, checks]);

  useEffect(() => {
    // The next person to sign in on this phone must not find this farm.
    if (authStatus === "signedOut") {
      forgetFarm();
    }
  }, [authStatus]);

  const openOn = (farm: Farm) => {
    if (userId) {
      rememberFarm(userId, farm);
      setState({ forUser: userId, status: "ready", farm });
    }
  };

  const createFarm = async (name: string): Promise<FarmResult> => {
    if (!userId) {
      return { ok: false, error: "unknown" };
    }
    const answer = await createFarmOnServer(userId, name);
    if (!answer.ok) {
      return answer;
    }
    openOn(answer.farm);
    return { ok: true };
  };

  const joinFarm = async (code: string): Promise<FarmResult> => {
    if (!userId) {
      return { ok: false, error: "unknown" };
    }
    const answer = await joinFarmOnServer(userId, code);
    if (!answer.ok) {
      return answer;
    }
    openOn(answer.farm);
    return { ok: true };
  };

  const checkAgain = () => {
    setState((known) => (known.status === "unknown" ? { ...known, status: "loading" } : known));
    setChecks((count) => count + 1);
  };

  return (
    <FarmContext.Provider
      value={{ status: state.status, farm: state.farm, createFarm, joinFarm, checkAgain, species, setSpecies }}>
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
