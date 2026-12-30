// A birth date and what is noted of the animal, corrected together on this phone.
//
// The farm holds one against the other (0034_born_first.sql), and the rows go to it one by
// one. An animal goes before what is noted of it, as a rule. But where somebody finds that a
// weight was of another day, moves it or takes it away, and then enters the later birth, the
// weight has to go first: until then the farm still has it on the old day, and would refuse
// the birth for it. The same with the birth of a lamb and the later one of its dam.
import type { DatabaseCalls, SqlValue } from "../db/local-database";
import type { ServerRow } from "./rows";
import type { SyncedTableName } from "./tables";

// The day of what is noted, and the columns that name the animals.
const noted: Partial<Record<SyncedTableName, { day: string; of: readonly string[] }>> = {
  sheep_weight_records: { day: "measured_on", of: ["sheep_id"] },
  sheep_health_records: { day: "recorded_on", of: ["sheep_id"] },
  sheep_matings: { day: "mated_on", of: ["ewe_id", "ram_id"] },
  sheep_washes: { day: "washed_on", of: ["sheep_id"] },
  farm_task_animals: { day: "done_at", of: ["sheep_id"] },
  sheep: { day: "birth_date", of: ["sire_id", "dam_id"] },
};

// The day that the farm has, of a row that this phone has changed. A day and a moment compare as texts.
const farmsDay = (day: string) => `case when json_type(local_changes, '$.${day}') is not null then json_extract(local_changes, '$.${day}') else ${day} end`;

// The birth as it was corrected here, of an animal that the farm has. Whether a mating is one of
// a ewe and a ram depends on their sex: an animal whose sex was corrected too goes first.
async function correctedBirth(tx: DatabaseCalls, sheepId: SqlValue): Promise<string | null> {
  const animal = await tx.first<{ birth_date: string | null; local_state: string; updated_at: string | null; birth: string | null; sex: string | null }>(
    `select birth_date, local_state, updated_at, json_type(local_changes, '$.birth_date') as birth, json_type(local_changes, '$.sex') as sex
     from sheep where id = ?`,
    [sheepId],
  );
  const isCorrected = animal?.local_state === "pending" && animal.updated_at !== null && animal.birth !== null && animal.sex === null;
  return isCorrected ? animal.birth_date : null;
}

// Whether the corrected birth of this animal has to wait for something that goes before it.
export async function waitsForRoom(tx: DatabaseCalls, sheepId: SqlValue): Promise<boolean> {
  const birth = await correctedBirth(tx, sheepId);
  if (birth === null) {
    return false;
  }
  for (const [table, { day, of }] of Object.entries(noted)) {
    const goesFirst = await tx.first(
      `select 1 from ${table} where local_state <> 'synced' and local_state = 'pending' and updated_at is not null
         and (${of.map((column) => `${column} = ?`).join(" or ")}) and ${farmsDay(day)} < ?`,
      [...of.map(() => sheepId), birth],
    );
    if (goesFirst) {
      return true;
    }
  }
  return false;
}

// Whether this row is one of those, for that animal.
export async function makesRoomFor(tx: DatabaseCalls, table: SyncedTableName, row: ServerRow, sheepId: SqlValue): Promise<boolean> {
  const { day } = noted[table] ?? {};
  if (!day || row.updated_at === null) {
    return false;
  }
  const birth = await correctedBirth(tx, sheepId);
  return birth !== null && (await tx.first(`select 1 from ${table} where id = ? and ${farmsDay(day)} < ?`, [row.id, birth])) !== null;
}
