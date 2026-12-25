// What the phone's own database says about the people of a farm, and what the
// owner changes about them. The tests run this file in Node (see
// farm-records.ts): it imports types, and values from files named by their path.
import type { LocalDatabase } from "@/lib/db/local-database";

import { changeRow, dropChanges } from "../../../lib/sync/local-changes.ts";
import type { FarmRole } from "../farm-records";

export type Member = {
  userId: string;
  role: FarmRole;
  // What the owner called this worker when inviting them. The owner has no name.
  name: string | null;
  // The server would not take the last change made to this person on this
  // phone (a new name, a removal): it waits for the owner to take it back.
  refused: boolean;
};

// The tables this reading depends on: read it again when one of them changes.
export const membersTables = ["farm_members"] as const;

// The people of this farm: its owner first, then the workers in the order they
// joined. A worker removed on this phone is gone from the list at once, before
// the server knows. If the server then refuses the removal, the worker is
// still in the farm and is listed again, as `refused`.
export async function readMembers(database: LocalDatabase, farmId: string): Promise<Member[]> {
  const rows = await database.all<{ user_id: string; role: string; name: string | null; local_state: string }>(
    `select user_id, role, name, local_state from farm_members
     where farm_id = ? and (deleted_at is null or local_state = 'refused')
     order by case role when 'owner' then 0 else 1 end, created_at, user_id`,
    [farmId],
  );
  return rows.map((row) => ({
    userId: row.user_id,
    role: row.role === "owner" ? "owner" : "worker",
    name: row.name,
    refused: row.local_state === "refused",
  }));
}

// Someone who is in the farm, or was: work keeps the name of whoever did it
// after they have left.
export type Person = Pick<Member, "role" | "name">;

// Everyone the farm has had, by their account.
export async function readPeople(database: LocalDatabase, farmId: string): Promise<Record<string, Person>> {
  const rows = await database.all<{ user_id: string; role: string; name: string | null }>("select user_id, role, name from farm_members where farm_id = ?", [
    farmId,
  ]);
  return Object.fromEntries(rows.map((row) => [row.user_id, { role: row.role === "owner" ? "owner" : "worker", name: row.name }]));
}

const member = (farmId: string, userId: string) => ({ farm_id: farmId, user_id: userId });

// The three things below are written on the phone and sent by the sync: they
// work without a connection. Each is false when the phone has no such person.
// The server only takes them from the owner, and never about the owner.

// Gives a worker another name.
export const renameMember = (database: LocalDatabase, farmId: string, userId: string, name: string) =>
  changeRow(database, "farm_members", member(farmId, userId), { name });

// Takes a worker out of the farm. The row stays, marked as removed at this
// moment, so that the worker's phone learns about it.
export const removeMember = (database: LocalDatabase, farmId: string, userId: string, at = new Date().toISOString()) =>
  changeRow(database, "farm_members", member(farmId, userId), { deleted_at: at });

// Gives up what the server has not accepted about this person: they are again
// as the server has them.
export const undoMemberChange = (database: LocalDatabase, farmId: string, userId: string) => dropChanges(database, "farm_members", member(farmId, userId));
