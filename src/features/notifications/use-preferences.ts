import { useAuth } from "@/features/auth/auth-context";
import { useFarm } from "@/features/farm/farm-context";
import { useSync } from "@/features/sync/sync-context";
import { useDatabase } from "@/lib/db/database-context";
import { useLocalQuery } from "@/lib/db/use-local-query";

import { zoneOfPhone } from "./phone-side";
import { choose, preferenceTables, readPreferences, usual, type PreferenceChange } from "./preference-records";

// What this person wants to be told of in the farm that is open, and how to change it. A
// choice counts at once, with or without a connection. Undefined for the moment it is read.
export function usePreferences() {
  const database = useDatabase();
  const { user } = useAuth();
  const { farm } = useFarm();
  const { syncAfterChange } = useSync();
  const userId = user?.id;
  const farmId = farm?.id;

  const { data: preferences } = useLocalQuery(
    preferenceTables,
    (local) => (userId && farmId ? readPreferences(local, farmId, userId) : Promise.resolve(usual)),
    `${userId} ${farmId}`,
  );

  const change = async (next: PreferenceChange) => {
    if (userId && farmId && (await choose(database, { farmId, userId, zone: zoneOfPhone() }, next))) {
      void syncAfterChange();
    }
  };
  return { preferences, change };
}
