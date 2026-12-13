// What the phone's own database says about the people of a farm. The tests
// run this file in Node (see farm-records.ts): it imports nothing but types.
import type { LocalDatabase } from "@/lib/db/local-database";

import type { FarmRole } from "../farm-records";

export type Member = {
  userId: string;
  role: FarmRole;
  // What the owner called this worker when inviting them. The owner has no name.
  name: string | null;
};

// The tables this reading depends on: read it again when one of them changes.
export const membersTables = ["farm_members"] as const;

// The people of this farm: its owner first, then the workers in the order they joined.
export async function readMembers(database: LocalDatabase, farmId: string): Promise<Member[]> {
  const rows = await database.all<{ user_id: string; role: string; name: string | null }>(
    `select user_id, role, name from farm_members
     where farm_id = ? and deleted_at is null
     order by case role when 'owner' then 0 else 1 end, created_at, user_id`,
    [farmId],
  );
  return rows.map((row) => ({ userId: row.user_id, role: row.role === "owner" ? "owner" : "worker", name: row.name }));
}

// Notes on the phone what the server has just accepted: this worker is no
// longer in the farm. The list shows it at once, and the next reading of the
// server brings the row as the server wrote it.
export async function noteRemoved(database: LocalDatabase, farmId: string, userId: string, removedAt: string): Promise<void> {
  await database.run(
    "update farm_members set deleted_at = ? where farm_id = ? and user_id = ? and deleted_at is null and local_state = 'synced'",
    [removedAt, farmId, userId],
  );
  database.changed(membersTables);
}
