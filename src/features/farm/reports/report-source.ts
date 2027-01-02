// What a report on the screen is about: who reads it, in which farm and as what, what of it, and
// on which day. A file is of that very thing. Before it is given to anybody, the same is read
// once more from the phone's database, as it is and with what that person may see by then.
//
// Like the "...-records.ts" files, this one is run by the tests in Node on a real SQLite.
import type { LocalDatabase } from "@/lib/db/local-database";

import { isWhole, readMyFarms, type Farm } from "../farm-records.ts";
import { readFlockReport, readMoneyReport, readSheepReport, type FlockReport, type MoneyReport, type SheepReport } from "./report-records.ts";

export type Reports = { money: MoneyReport; flock: FlockReport; sheep: SheepReport };
export type Kind = keyof Reports;

export type Asked<Of extends Kind = Kind> = {
  person: string;
  farm: Pick<Farm, "id" | "name" | "role">;
  of: Of;
  // The month or the year of the money, the month of the flock, or the animal.
  which: string;
  today: string;
};

// The same in one text: two that are not the same are about something else.
export const aboutOf = ({ person, farm, of, which, today }: Asked): string => [person, farm.id, farm.role, farm.name, of, which, today].join(" ");

// What it says. The money is for the owner of the farm alone, and an animal can be gone: null then.
const readers: { [Of in Kind]: (database: LocalDatabase, asked: Asked, today: string) => Promise<Reports[Of] | null> } = {
  money: async (database, { farm, which }, today) => (farm.role === "owner" ? readMoneyReport(database, farm.id, which, today) : null),
  flock: (database, { farm, which }, today) => readFlockReport(database, farm.id, which, today),
  sheep: (database, { farm, which }, today) => readSheepReport(database, farm.id, which, today),
};
export const readReport = <Of extends Kind>(database: LocalDatabase, asked: Asked<Of>): Promise<Reports[Of] | null> =>
  readers[asked.of](database, asked, asked.today);

// The same as of this very moment, for a file that is about to leave the app. Null as soon as it
// is not this person's to give any more: they have signed out, are no longer in the farm, are
// something else in it, look at another one, or the phone may not have the whole of it.
export async function readReportNow<Of extends Kind>(database: LocalDatabase, asked: Asked<Of>, today: string): Promise<Reports[Of] | null> {
  const { farm } = await readMyFarms(database, asked.person);
  const isTheSame = farm !== null && farm.id === asked.farm.id && farm.role === asked.farm.role && farm.name === asked.farm.name;
  return isTheSame && (await isWhole(database, farm)) ? readers[asked.of](database, asked, today) : null;
}
