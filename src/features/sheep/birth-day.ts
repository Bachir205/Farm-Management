// The day an animal was born, held against what is noted of it.
//
// Nobody weighs, treats, mates, washes, buys, sells or loses an animal that is not born yet,
// and no lamb is older than its dam. Where the two days say so, one of them is wrong, and
// only a person knows which: nothing is noted against a birth, and no birth is corrected
// against what is noted, until one of the two is put right. The person is told what it is.
//
// The farm holds to the same (0034_born_first.sql), for two people who each knew one half of
// it. Only what is new or changes is looked at: what an animal already has stays as it is, for
// a person to put right.
import type { DatabaseCalls } from "@/lib/db/local-database";

import { dayAfter, dayOf } from "../../lib/calendar-date.ts";
import { farmsRows } from "../../lib/sync/farms-rows.ts";

// What the server says of the one that comes second.
export const notBornYet = "the animal was not born yet";
export const notedBeforeBirth = "the animal has records from before its birth";
export const bornBeforeParent = "an animal is not born before its parents";

// Whether the server refused a row because its day is before the birth of the animal.
export const isUnborn = (error: string | null): boolean => error?.includes(notBornYet) ?? false;

// Days written the server's way compare as texts. Nobody knows better of an animal without a birth day.
export const isBornBy = (birthDay: string | null, day: string): boolean => birthDay === null || birthDay <= day;

// Something that is noted of an animal, by its day.
export type Noted =
  | { kind: "weight"; day: string; kilograms: number }
  | { kind: "health"; day: string; care: string; title: string }
  | { kind: "task"; day: string; title: string }
  | { kind: "mating" | "lambing" | "wash" | "purchase" | "sale" | "death"; day: string }
  // The birth of another animal of its family.
  | { kind: "lamb" | "sire" | "dam"; day: string; tag: string };

type Calls = Pick<DatabaseCalls, "all" | "first">;

// What the farm has of an animal from before a day, the first first. The lines of a list that
// is gone, and what the farm would not take, stand in nobody's way.
export async function readNotedBefore(calls: Calls, farmId: string, sheepId: string, day: string): Promise<Noted[]> {
  const of = (table: "sheep_weight_records" | "sheep_health_records" | "sheep_washes", dated: string, columns: string) =>
    calls.all<Record<string, string | number>>(
      `select ${dated} as day, ${columns} from ${farmsRows(table)} where sheep_id = ? and farm_id = ? and deleted_at is null and ${dated} < ?`,
      [sheepId, farmId, day],
    );
  const weights = await of("sheep_weight_records", "measured_on", "weight_kg");
  const cares = await of("sheep_health_records", "recorded_on", "kind, title");
  const washes = await of("sheep_washes", "washed_on", "id");
  const matings = await calls.all<{ mated_on: string; lambed_on: string | null }>(
    `select mated_on, lambed_on from ${farmsRows("sheep_matings")} where (ewe_id = ? or ram_id = ?) and farm_id = ? and deleted_at is null and mated_on < ?`,
    [sheepId, sheepId, farmId, day],
  );
  // The moment of a tick is written in universal time: with a day to spare, it is before the birth wherever it was noted.
  const ticks = await calls.all<{ done_at: string; title: string }>(
    `select a.done_at, t.title from ${farmsRows("farm_task_animals", { table: "farm_tasks", by: "task_id" })} a
       join farm_tasks t on t.id = a.task_id and t.deleted_at is null
     where a.sheep_id = ? and a.farm_id = ? and a.deleted_at is null and a.health_record_id is null and substr(a.done_at, 1, 10) < ?`,
    [sheepId, farmId, dayAfter(day, -1) ?? day],
  );
  const lambs = await calls.all<{ birth_date: string; tag_number: string }>(
    `select birth_date, tag_number from ${farmsRows("sheep")} where (sire_id = ? or dam_id = ?) and farm_id = ? and deleted_at is null and birth_date < ?`,
    [sheepId, sheepId, farmId, day],
  );
  const animal = await calls.first<Record<"purchase_date" | "sale_date" | "death_date", string | null>>(
    "select purchase_date, sale_date, death_date from sheep where id = ? and farm_id = ?",
    [sheepId, farmId],
  );
  const once = (kind: "purchase" | "sale" | "death", on: string | null | undefined): Noted[] => (on != null && on < day ? [{ kind, day: on }] : []);
  const noted: Noted[] = [
    ...weights.map((row): Noted => ({ kind: "weight", day: String(row.day), kilograms: Number(row.weight_kg) })),
    ...cares.map((row): Noted => ({ kind: "health", day: String(row.day), care: String(row.kind), title: String(row.title) })),
    ...washes.map((row): Noted => ({ kind: "wash", day: String(row.day) })),
    // A mating that was written with its lambing has a day that nobody typed.
    ...matings.map((row): Noted =>
      row.lambed_on !== null && row.lambed_on < day ? { kind: "lambing", day: row.lambed_on } : { kind: "mating", day: row.mated_on },
    ),
    ...ticks.map((row): Noted => ({ kind: "task", day: dayOf(new Date(row.done_at)), title: row.title })),
    ...lambs.map((row): Noted => ({ kind: "lamb", day: row.birth_date, tag: row.tag_number })),
    ...once("purchase", animal?.purchase_date),
    ...once("sale", animal?.sale_date),
    ...once("death", animal?.death_date),
  ];
  return noted.sort((one, other) => one.day.localeCompare(other.day) || one.kind.localeCompare(other.kind));
}

// The parent of an animal that was born after it, if one of the two was.
export async function readYoungerParent(calls: Calls, birthDay: string, parents: { sire: string | null; dam: string | null }): Promise<Noted | null> {
  for (const kind of ["sire", "dam"] as const) {
    const parent = await calls.first<{ birth_date: string; tag_number: string }>(
      `select birth_date, tag_number from ${farmsRows("sheep")} where id = ? and deleted_at is null and birth_date > ?`,
      [parents[kind], birthDay],
    );
    if (parent) {
      return { kind, day: parent.birth_date, tag: parent.tag_number };
    }
  }
  return null;
}

// The birth of an animal that was not born yet on a day. Null when it was, and when nobody knows.
export async function readLaterBirth(calls: Calls, sheepId: string | null, day: string): Promise<string | null> {
  const animal = await calls.first<{ birth_date: string }>("select birth_date from sheep where id = ? and birth_date > ?", [sheepId, day]);
  return animal?.birth_date ?? null;
}
