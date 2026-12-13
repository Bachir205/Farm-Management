// What the phone's own database says about the farms of whoever is signed in.
//
// Like every "...-records.ts" file, this one is run by the tests in Node on a
// real SQLite: it imports types with "import type", and values from files
// named by their path with the ".ts" at the end (see src/lib/sync/tables.ts).
import type { LocalDatabase } from "@/lib/db/local-database";

import { claimFor } from "../../lib/db/account.ts";
import { wasPulled } from "../../lib/sync/pull.ts";
import { membershipsOf } from "../../lib/sync/tables.ts";

export type FarmRole = "owner" | "worker";

export type Farm = {
  id: string;
  name: string;
  // What the signed-in user is on this farm.
  role: FarmRole;
};

export type MyFarms = {
  // The farm the app is on: the one chosen on this phone if the person still
  // belongs to it, else their first one. null when they have none.
  farm: Farm | null;
  // True once the server has said which farms this person has. Before that,
  // "none on this phone" only means that it is not known yet.
  asked: boolean;
};

// The tables this reading depends on: read it again when one of them changes.
export const farmTables = ["farms", "farm_members", "local_meta", "sync_cursors"] as const;

// The row of local_meta that holds the farm this phone is on.
const currentFarmKey = "current-farm";

export async function readMyFarms(database: LocalDatabase, userId: string): Promise<MyFarms> {
  // Before anything of this account is read: whatever another account left is removed.
  await claimFor(database, userId);

  return database.inOneTransaction(async (transaction) => {
    // The oldest membership first. A farm its owner has deleted is still on
    // the phone, marked as deleted: it no longer counts.
    const farms = await transaction.all<{ id: string; name: string; role: string }>(
      `select farms.id, farms.name, farm_members.role
       from farm_members join farms on farms.id = farm_members.farm_id
       where farm_members.user_id = ? and farm_members.deleted_at is null and farms.deleted_at is null
       order by farm_members.created_at, farms.id`,
      [userId],
    );
    const chosen = await transaction.first<{ value: string }>("select value from local_meta where key = ?", [currentFarmKey]);
    const current = farms.find((farm) => farm.id === chosen?.value) ?? farms.at(0);

    return {
      farm: current ? { id: current.id, name: current.name, role: current.role === "owner" ? "owner" : "worker" } : null,
      asked: await wasPulled(transaction, membershipsOf(userId)),
    };
  });
}

// Makes this farm the one the app opens on.
export async function chooseFarm(database: LocalDatabase, farmId: string): Promise<void> {
  await database.run("insert into local_meta (key, value) values (?, ?) on conflict (key) do update set value = excluded.value", [
    currentFarmKey,
    farmId,
  ]);
  database.changed(["local_meta"]);
}
