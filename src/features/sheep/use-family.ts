import { useFarm } from "@/features/farm/farm-context";
import { useLocalQuery } from "@/lib/db/use-local-query";

import { familyTables, readFamily, readMatingChoices } from "./family-records";

// The family of one animal of the current farm, read from the phone's own
// database and kept up to date: its parents and grandparents by their place
// in the tree, and its offspring. Undefined for the moment the reading takes,
// null when the farm has no such animal on this phone (any more).
export function useFamily(sheepId: string | null) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    familyTables,
    (local) => (farmId && sheepId ? readFamily(local, farmId, sheepId) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${sheepId ?? "no animal"}`,
  ).data;
}

// The animals of the farm this one could be mated with, each with what the
// check over three generations says of the pair (see readMatingChoices). It
// reads the trees of half the flock: only while `wanted`, which a screen that
// does not show them leaves false. Undefined while it is not read, null when
// the farm has no such animal.
export function useMatingChoices(sheepId: string | null, wanted: boolean) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;
  const asked = wanted && farmId !== null && sheepId !== null;

  const read = useLocalQuery(
    familyTables,
    (local) => (asked ? readMatingChoices(local, farmId, sheepId) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${sheepId ?? "no animal"} ${asked ? "asked" : "not asked"}`,
  ).data;
  return asked ? read : undefined;
}
