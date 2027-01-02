// How many animals a feeding is for, group by group, to type a ration for each of them and
// to say what each one gets. The groups are those of the list of the animals, but for the ewes
// that carry and those that were mated and may: they are fed alike, in one group, which says
// how many of each it holds. Nothing of it is kept: a feeding is the whole of what was given.
import type { LocalDatabase } from "@/lib/db/local-database";

import { farmsRows } from "../../../lib/sync/farms-rows.ts";
import { readCarrying, type Carrying } from "../../sheep/breeding-records.ts";
import { countFlock, type SheepSex } from "../../sheep/sheep-records.ts";
import { toHundredths } from "./feed-quantities.ts";

export const rationTables = ["sheep", "sheep_matings"] as const;

export const feedGroups = ["all", "ewes", "matedOrPregnant", "lambs", "rams"] as const;
export type FeedGroup = (typeof feedGroups)[number];
export type GroupCounts = Record<FeedGroup, number> & {
  // Of the ewes that were mated: how many are known to carry, and of how many nobody has said so.
  carrying: Record<Carrying, number>;
};

export const nobody: GroupCounts = { all: 0, ewes: 0, matedOrPregnant: 0, lambs: 0, rams: 0, carrying: { confirmed: 0, unconfirmed: 0 } };

// The animals of the flock on a day, in each group. A ewe that carries is among the ewes too.
export async function readGroupCounts(database: LocalDatabase, farmId: string, today: string): Promise<GroupCounts> {
  const rows = await database.all<{ id: string; sex: string; birth_date: string | null }>(
    `select s.id, s.sex, s.birth_date from ${farmsRows("sheep")} s where s.farm_id = ? and s.deleted_at is null and s.status = 'alive'`,
    [farmId],
  );
  const flock = rows.map((row) => ({
    id: row.id,
    sex: (row.sex === "male" ? "male" : "female") as SheepSex,
    birthDay: row.birth_date,
    status: "alive" as const,
  }));
  const { all, ewes, pregnant, mated, lambs, rams } = countFlock(flock, today, await readCarrying(database, farmId));
  return { all, ewes, matedOrPregnant: pregnant + mated, lambs, rams, carrying: { confirmed: pregnant, unconfirmed: mated } };
}

// What one animal gets of a quantity, to a gram of a kilogram. Null when there is nobody.
export const eachOf = (quantity: number, animals: number): number | null => (animals > 0 ? Math.round((quantity / animals) * 1000) / 1000 : null);

// What so much for each comes to, as a feeding is kept: to a hundredth.
export const forAll = (each: number, animals: number): number => toHundredths(each * animals);
