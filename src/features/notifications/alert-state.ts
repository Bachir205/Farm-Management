// What can truly be said of an alert that somebody asks for on this phone: an animal in danger,
// a breakdown that cannot wait, the end of something the farm cannot do without. Nobody is
// alerted before the farm has the record. Then it is the server that decides whom it tells, by
// what each of them chose, and never whoever made the record. This phone does not know who was
// told, and even less who heard it. The tests run this file in Node: it imports types alone.
import type { LocalDatabase } from "@/lib/db/local-database";

//   off      nothing asks for one
//   on       it is asked for with the next sync
//   offline  the same, and there is no connection as far as this phone knows
//   alone    nobody else is in the farm: there is nobody to tell
export type AlertState = "off" | "on" | "offline" | "alone";

export const alertStateOf = ({ asks, isAlone, isOffline }: { asks: boolean; isAlone: boolean; isOffline: boolean }): AlertState =>
  !asks ? "off" : isAlone ? "alone" : isOffline ? "offline" : "on";

// Once the record is written: "asked" when the farm has taken it, "refused" when it would not,
// and "waits" for as long as it is on this phone alone.
export type AlertOutcome = "asked" | "waits" | "refused";

export type AlertingTable = "sheep_health_records" | "upkeep_records" | "upkeep_items";

export async function alertOutcomeOf(database: Pick<LocalDatabase, "first">, table: AlertingTable, id: string): Promise<AlertOutcome> {
  const row = await database.first<{ local_state: string }>(`select local_state from ${table} where id = ?`, [id]);
  return row === null || row.local_state === "refused" ? "refused" : row.local_state === "synced" ? "asked" : "waits";
}
