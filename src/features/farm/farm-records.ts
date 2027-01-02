// What the phone's own database says about the farms of whoever is signed in.
//
// Like every "...-records.ts" file, this one is run by the tests in Node on a
// real SQLite: it imports types with "import type", and values from files
// named by their path with the ".ts" at the end (see src/lib/sync/tables.ts).
import type { DatabaseCalls, LocalDatabase } from "@/lib/db/local-database";

import { belongsTo } from "../../lib/db/account.ts";
import { addExpectedRow, addRow } from "../../lib/sync/local-changes.ts";
import { wasPulled } from "../../lib/sync/pull.ts";
import { isMadeHere } from "../../lib/sync/rows.ts";
import { feedsOfFarm, membershipsOf, syncedTables } from "../../lib/sync/tables.ts";

export type FarmRole = "owner" | "worker";

export type Farm = {
  id: string;
  name: string;
  // What the signed-in user is on this farm.
  role: FarmRole;
  // Only on a farm made on this phone that the server would not accept.
  creationRefused?: true;
};

export type MyFarms = {
  // The farm the app is on: the one chosen on this phone if the person still
  // belongs to it, else their first one. null when they have none.
  farm: Farm | null;
  // Every farm this person is in, the one they joined first at the start: the
  // farm the app is on is one of them, and another one can be chosen.
  farms: Farm[];
  // True once the server has said which farms this person has, and has been
  // asked for each of them. Before that, "none on this phone" only means that
  // it is not known yet.
  asked: boolean;
  // True when this person has no farm because they were taken out of the last
  // one they joined: its owner ended their membership. The phone keeps that
  // membership, which is how it knows, and nothing else of the farm.
  removed: boolean;
};

// The tables this reading depends on: read it again when one of them changes.
export const farmTables = ["farms", "farm_members", "local_meta", "sync_cursors"] as const;

// The row of local_meta that holds the farm this phone is on.
const currentFarmKey = "current-farm";

// The server answers in several requests: this person's memberships first,
// then each farm, which is put on the phone once the rest of it was read (see
// pullFarm in pull.ts). A connection that drops in between leaves a phone that
// knows of a farm and does not have it. That is not "no farm": someone who signs in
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
    // The feed that brings the farm itself, which everyone in it may read.
    const farmItself = feedsOfFarm(membership.farm_id, false).filter((feed) => feed.table === "farms");
    for (const feed of farmItself) {
      if (!(await wasPulled(calls, feed))) {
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
      return { farm: null, farms: [], asked: false, removed: false };
    }
    // The oldest membership first. A farm its owner has deleted is still on
    // the phone, marked as deleted: it no longer counts.
    const farms = await transaction.all<{ id: string; name: string; role: string; local_state: string; updated_at: string | null }>(
      `select farms.id, farms.name, farm_members.role, farms.local_state, farms.updated_at
       from farm_members join farms on farms.id = farm_members.farm_id
       where farm_members.user_id = ? and farm_members.deleted_at is null and farms.deleted_at is null
       order by farm_members.created_at, farms.id`,
      [userId],
    );
    const mine = farms.map((row): Farm => {
      const one: Farm = { id: row.id, name: row.name, role: row.role === "owner" ? "owner" : "worker" };
      if (one.role === "owner" && row.local_state === "refused" && isMadeHere(syncedTables.farms, row)) {
        one.creationRefused = true;
      }
      return one;
    });
    const chosen = await transaction.first<{ value: string }>("select value from local_meta where key = ?", [currentFarmKey]);
    const farm = mine.find((one) => one.id === chosen?.value) ?? mine.at(0) ?? null;
    // The membership of the last farm they joined, whatever became of it.
    const last = await transaction.first<{ deleted_at: string | null }>(
      "select deleted_at from farm_members where user_id = ? order by created_at desc, farm_id desc limit 1",
      [userId],
    );
    return { farm, farms: mine, asked: await serverHasSaid(transaction, userId), removed: farm === null && last != null && last.deleted_at !== null };
  });
}

// Where the app is with the farm of whoever is signed in.
//   starting  the phone's own database is being read: a moment, at the start
//   loading   this phone knows no farm and the server has not answered yet
//   none      the server says there is no farm: the user creates one or joins one
//   unknown   this phone knows no farm and the server could not be asked, whatever kept it from answering
//   ready     there is a farm
export type FarmStatus = "starting" | "loading" | "none" | "unknown" | "ready";

// Which of them it is, from what the phone has (null as long as it is being read) and how the last
// run of the sync went. A farm that is on the phone opens, whatever the server says or does not say.
// Only the word of the server makes it "none": what could not be checked is not "no farm".
export function farmStatusOf(userId: string | null, mine: MyFarms | null, { syncing, lastResult }: Asked): FarmStatus {
  if (!userId) {
    return "none";
  }
  if (!mine) {
    return "starting";
  }
  if (mine.farm) {
    return "ready";
  }
  if (mine.asked) {
    return "none";
  }
  return !syncing && lastResult && !lastResult.ok ? "unknown" : "loading";
}
type Asked = { syncing: boolean; lastResult: { ok: boolean } | null };

// The tables that say whether the phone has had the whole farm.
export const wholeFarmTables = ["farms", "sync_cursors"] as const;

// True once the server has been asked for everything the farm is made of. Until
// then the farm may have more than this phone shows: it was read for the first
// time on a slow connection, or one that dropped, or the app was updated to a
// version that keeps more than the one before. A farm that was made here and
// that the server does not have yet is all on this phone.
export async function isWhole(database: LocalDatabase, farm: Pick<Farm, "id" | "role">): Promise<boolean> {
  if (await database.first("select 1 as only_here from farms where id = ? and updated_at is null", [farm.id])) {
    return true;
  }
  for (const feed of feedsOfFarm(farm.id, farm.role === "owner")) {
    if (!(await wasPulled(database, feed))) {
      return false;
    }
  }
  return true;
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

// Undo a refused creation, after the owner confirms. This is not deletion of
// a farm on the server. Check again in the transaction: the server may have
// sent its own row since the question was shown.
//
// What was entered in the farm meanwhile (its first animals) goes with it:
// the server never had the farm, so it never took any of that either, and
// none of it could ever be sent. A row the server does know stops everything:
// then this is not a farm that only this phone has.
export async function discardRefusedFarm(database: LocalDatabase, farmId: string, ownerId: string): Promise<boolean> {
  return database.inOneTransaction(async (transaction) => {
    if (!(await belongsTo(transaction, ownerId))) {
      return false;
    }
    const creation = await transaction.first(
      `select 1 from farms f join farm_members m on m.farm_id = f.id and m.user_id = f.owner_id
       where f.id = ? and f.owner_id = ? and f.local_state = 'refused' and f.updated_at is null
         and m.role = 'owner' and m.local_state = 'synced' and m.updated_at is null`,
      [farmId, ownerId],
    );
    if (!creation) {
      return false;
    }
    // Every feed of the farm: the one who made it is its owner.
    const feeds = feedsOfFarm(farmId, true);
    const itsOwnTables = feeds.filter((feed) => feed.table !== "farms" && feed.table !== "farm_members");
    // Of its people, only the owner's membership, written ahead of the server, can go with the farm.
    if (await transaction.first("select 1 from farm_members where farm_id = ? and user_id <> ? limit 1", [farmId, ownerId])) {
      return false;
    }
    for (const feed of itsOwnTables) {
      if (await transaction.first(`select 1 from ${feed.table} where ${feed.scope.column} = ? and updated_at is not null limit 1`, [farmId])) {
        return false;
      }
    }
    const emptied: string[] = [];
    for (const feed of itsOwnTables) {
      if ((await transaction.run(`delete from ${feed.table} where ${feed.scope.column} = ?`, [farmId])) > 0) {
        emptied.push(feed.table);
      }
    }
    await transaction.run("delete from farm_members where farm_id = ? and user_id = ?", [farmId, ownerId]);
    await transaction.run("delete from sync_attempts where farm_id = ?", [farmId]);
    await transaction.run("delete from task_checks where farm_id=?", [farmId]);
    await transaction.run("delete from pending_photo_uploads where farm_id = ?", [farmId]);
    transaction.changed(["pending_photo_uploads"]);
    await transaction.run("delete from farms where id = ?", [farmId]);
    await transaction.run("delete from local_meta where key = ? and value = ?", [currentFarmKey, farmId]);
    for (const feed of feeds) {
      await transaction.run("delete from sync_cursors where table_name = ? and scope_column = ? and scope_value = ?", [feed.table, feed.scope.column, farmId]);
    }
    transaction.changed([...farmTables, ...emptied]);
    return true;
  });
}

// The tables whose first row gives a farm its day's work on Home.
export const dashboardTables = ["sheep", "feed_items", "farm_tasks", "upkeep_items"] as const;

// Onboarding suggestions do not gate the day's work. A task, a tool or
// something to clean alone also counts, even for a farmer who has no animals
// or feed in the app yet.
export async function dashboardReady(db: DatabaseCalls, farmId: string, dismissed: boolean) {
  if (dismissed) return true;
  const found = dashboardTables.map((table) => `exists(select 1 from ${table} where farm_id=? and deleted_at is null)`);
  return !!(await db.first(
    `select 1 where ${found.join(" or ")}`,
    dashboardTables.map(() => farmId),
  ));
}
