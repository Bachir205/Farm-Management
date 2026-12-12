import { createContext, useContext, useState, type ReactNode } from "react";

export type Species = "sheep" | "poultry";

// "all" is the default on the farm's own screens (Home, Tasks, Feed, Finance):
// every species together.
export type SpeciesFilter = Species | "all";

export type Farm = {
  id: string;
  name: string;
};

type FarmContextValue = {
  // null until the user has created or joined a farm.
  farm: Farm | null;
  species: SpeciesFilter;
  setSpecies: (species: SpeciesFilter) => void;
};

const FarmContext = createContext<FarmContextValue | null>(null);

export function FarmProvider({ children }: { children: ReactNode }) {
  // The farm arrives with sign-in and the local database. Until then there is none.
  const [farm] = useState<Farm | null>(null);
  const [species, setSpecies] = useState<SpeciesFilter>("all");

  return <FarmContext.Provider value={{ farm, species, setSpecies }}>{children}</FarmContext.Provider>;
}

// The current farm and the species the user is looking at.
export function useFarm() {
  const value = useContext(FarmContext);
  if (!value) {
    throw new Error("useFarm must be used inside <FarmProvider>.");
  }
  return value;
}
