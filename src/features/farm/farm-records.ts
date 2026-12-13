// What the phone's own database says about the farms of whoever is signed in.
//
// Like every "...-records.ts" file, this one is run by the tests in Node on a
// real SQLite: it imports types with "import type", and values from files
// named by their path with the ".ts" at the end (see src/lib/sync/tables.ts).
import type { DatabaseCalls, LocalDatabase } from "@/lib/db/local-database";

import { belongsTo } from "../../lib/db/account.ts";
import { addExpectedRow, addRow } from "../../lib/sync/local-changes.ts";
import { wasPulled } from "../../lib/sync/pull.ts";
import { feedsOfFarm, membershipsOf } from "../../lib/sync/tables.ts";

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
  // True once the server has said which farms this person has, and has been
  // asked for each of them. Before that, "none on this phone" only means that
  // it is not known yet.
  asked: boolean;
};

// The tables this reading depends on: read it again when one of them changes.
export const farmTables = ["farms", "farm_members", "local_meta", "sync_cursors"] as const;

// The row of local_meta that holds the farm this phone is on.
const currentFarmKey = "current-farm";

// The server answers in several requests: this person's memberships first,
// then each farm. A connection that drops in between leaves a phone that knows
// of a farm and does not have it. That is not "no farm": someone who signs in
// on a new phone with a bad connection must be told that the app could not
// check, never be offered to create the farm they already have. So the server
// has only "said" once it has also been asked for the farm of every membership
// that still holds.
async function serverHasSaid(calls: DatabaseCalls, userId: string): Promise<boolean> {
  if (!(await wasPulled(calls, membershipsOf(userId)))) {
    return false;
  }
  const memberships = await calls.all<{ farm_id: string }>("select farm_id from farm_members where user_id = ? and deleted_at is null", [userId]);
  for (const membership of memberships) {
    for (const feed of feedsOfFarm(membership.farm_id)) {
      // The feed that brings the farm itself.
      if (feed.table === "farms" && !(await wasPulled(calls, feed))) {
        return false;
      }
    }
  }
  return true;
}

export async function readMyFarms(database: LocalDatabase, userId: string): Promise<MyFarms> {
  return database.inOneTransaction(async (transaction) => {
    // What another account left on the phone is not this person's to see, and
    // an empty phone knows nothing yet. The sync makes the database theirs
    // (see claimFor) before it brings their own rows: a reading never does, or
    // the reading that follows a sign-out would mark the phone as still
    // belonging to the person who left.
    if (!(await belongsTo(transaction, userId))) {
      return { farm: null, asked: false };
    }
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
      asked: await serverHasSaid(transaction, userId),
    };
  });
}

const chooseFarmSql = "insert into local_meta (key, value) values (?, ?) on conflict (key) do update set value = excluded.value";

// Makes this farm the one the app opens on.
export async function chooseFarm(database: LocalDatabase, farmId: string): Promise<void> {
  await database.run(chooseFarmSql, [currentFarmKey, farmId]);
  database.changed(["local_meta"]);
}

// The longest name a farm can have, in characters. The server has the same rule.
export const longestFarmName = 60;

export type NewFarm = {
  // Made on the phone (see newId): the farm keeps it on the server.
  id: string;
  name: string;
  ownerId: string;
  // The moment by the phone's clock, which stands in until the server gives its own.
  at?: string;
};

// Creates this person's farm, on the phone: it is theirs at once, with or
// without a connection, and the sync sends it when it can. The app opens on it.
//
// The server adds the owner to the members of a farm it takes. The phone
// writes that membership ahead of it, so that the farm opens and lists its
// owner in the meantime: the server's own row takes its place at the next
// reading. (A farm that is ever taken off the phone before the server has it
// takes that membership with it.)
//
// False when the phone's database is not this person's: they have signed out.
// It throws for a name the server would refuse, which the screen checks first.
export async function createFarm(database: LocalDatabase, farm: NewFarm): Promise<boolean> {
  const name = farm.name.trim();
  // Counted as the server counts: a letter with an accent, or a sign made of two halves, is one.
  const length = [...name].length;
  if (length === 0 || length > longestFarmName) {
    throw new Error(`The name of a farm has 1 to ${longestFarmName} characters.`);
  }
  const at = farm.at ?? new Date().toISOString();

  return database.inOneTransaction(async (transaction) => {
    if (!(await belongsTo(transaction, farm.ownerId))) {
      return false;
    }
    await addRow(transaction, "farms", { id: farm.id, name, owner_id: farm.ownerId, created_at: at, deleted_at: null });
    await addExpectedRow(transaction, "farm_members", {
      farm_id: farm.id,
      user_id: farm.ownerId,
      role: "owner",
      name: null,
      created_at: at,
      deleted_at: null,
    });
    await transaction.run(chooseFarmSql, [currentFarmKey, farm.id]);
    transaction.changed(["local_meta"]);
    return true;
  });
}
