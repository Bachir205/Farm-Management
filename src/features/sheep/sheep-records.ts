import type { Carrying } from "./breeding-records";
import type { PhotoChange } from "./sheep-photos";
// What the phone's own database says about the animals of a farm, and what a
// person enters about them there. Like every "...-records.ts" file, this one is
// run by the tests in Node on a real SQLite: it imports types with "import
// type", and values from files named by their path with the ".ts" at the end.
import type { DatabaseCalls, LocalDatabase } from "@/lib/db/local-database";

import { ageOn, dayFromParts, partsOfDay, type Age } from "../../lib/calendar-date.ts";
import { belongsTo, ownsFarm } from "../../lib/db/account.ts";
import { farmsRows } from "../../lib/sync/farms-rows.ts";
import { addRow, changeRow, changeRowIn, dropChangesIn, ownAnswers, tryAgainIn } from "../../lib/sync/local-changes.ts";
import { saleFirst } from "../../lib/sync/merge.ts";
import { isMadeHere } from "../../lib/sync/rows.ts";
import { bothSay, differences, type SaleFacts } from "../../lib/sync/sale-facts.ts";
import { syncedTables } from "../../lib/sync/tables.ts";
import { bornBeforeParent, notBornYet, notedBeforeBirth, readNotedBefore, readYoungerParent, type Noted } from "./birth-day.ts";
import { holdsSeen, readHealth, saleHoldsOn } from "./health-records.ts";
import { longestBuyer, standingPayments, standingPrice, standingTerms, termsOf, termsText, type SaleTerms } from "./sale-terms.ts";

export type SheepSex = "female" | "male";

// What became of an animal. The flock is the animals that are alive.
export type SheepStatus = "alive" | "sold" | "dead";

export const statusOf = (status: string): SheepStatus => (status === "sold" ? "sold" : status === "dead" ? "dead" : "alive");
// The day an animal left the flock: the day of its sale or of its death, when it was noted.
export const leftOnOf = (row: { status: string; sale_date: string | null; death_date: string | null }): string | null =>
  row.status === "sold" ? row.sale_date : row.status === "dead" ? row.death_date : null;

// Why the server would not take what this phone said of an animal. "tagTaken":
// another animal of the farm already has its tag number, entered on another
// phone in the meantime. "hasOffspring": it was deleted here, and the server
// knows a lamb of it. "notedBefore": something was noted of it before the birth
// date that this phone gives it. "parentYounger": one of its parents was born after it.
export type SheepRefusal = "tagTaken" | "hasOffspring" | "cycle" | "conflict" | "notedBefore" | "parentYounger" | "other";

// What the server refused about an animal, which then waits for the person to
// correct it or to give it up. `isNew`: the animal was entered on this phone
// and the server has never had it, so giving it up takes it off the phone.
// `removal`: on this phone the animal is deleted, so there is nothing to
// correct: giving up puts it back in the flock.
export type RefusedSheep = { reason: SheepRefusal; isNew: boolean; removal: boolean };

export type FlockAnimal = {
  photoPath?: string;
  id: string;
  tag: string;
  name: string | null;
  sex: SheepSex;
  // The day it was born, in the server's words ("2026-06-14"), when it is known.
  birthDay: string | null;
  // The last weight noted for it, in kilograms.
  lastWeightKg: number | null;
  status: SheepStatus;
  // The day it was sold or died, in the server's words, when that is known.
  leftOn: string | null;
  // Set when the server refused what this phone said of the animal.
  refused: RefusedSheep | null;
};

// The tables the flock depends on: read it again when one of them changes.
// A refused new daily reading is only a proposal. A refused correction
// still has an accepted reading, preserved in the local change set. Project
// that reading in charts, flock rows and weighing counts until review.
const acceptedField = (field: string) => `case when local_state='refused' and json_type(local_changes,'$.${field}') is not null
  then json_extract(local_changes,'$.${field}') else ${field} end as ${field}`;
export const acceptedWeights = `(select id,sheep_id,farm_id,created_at,${acceptedField("weight_kg")},${acceptedField("measured_on")},${acceptedField("deleted_at")}
  from sheep_weight_records where local_state <> 'refused' or updated_at is not null)`;

export const flockTables = ["sheep", "sheep_weight_records"] as const;
// The same for the profile of an animal, which also shows what it was sold for and what its buyer still owes.
export const profileTables = ["sheep", "sheep_weight_records", "sheep_prices", "finance_entries"] as const;

// The longest texts the form takes. The server has no rule of its own for them.
export const longestTag = 20;
export const longestSheepText = 40;
// What is said of its colours and of its traits, and the notes kept of it.
export const longestRemark = 80;
export const longestNotes = 1000;
// The largest measure the form takes, in centimetres: no sheep is that tall or
// that long, and "650" typed for "65.0" is above it.
export const largestCm = 300;

// Compares two tag numbers the way a person orders them: "9" before "10",
// "A2" before "A10", whatever the capitals. No tool of the phone's language is
// used, so every phone and the tests order alike.
export function compareTags(first: string, second: string): number {
  const parts = (tag: string) => tag.toLowerCase().match(/\d+|\D+/g) ?? [];
  const firstParts = parts(first);
  const secondParts = parts(second);
  for (let index = 0; index < Math.min(firstParts.length, secondParts.length); index += 1) {
    const one = firstParts[index];
    const other = secondParts[index];
    if (one === other) {
      continue;
    }
    if (/^\d/.test(one) && /^\d/.test(other)) {
      // Two numbers: the one with more digits is the greater, zeros in front apart.
      const oneDigits = one.replace(/^0+(?=\d)/, "");
      const otherDigits = other.replace(/^0+(?=\d)/, "");
      if (oneDigits.length !== otherDigits.length) {
        return oneDigits.length - otherDigits.length;
      }
      if (oneDigits !== otherDigits) {
        return oneDigits < otherDigits ? -1 : 1;
      }
      // The same number written with more zeros: the shorter writing first.
      return one.length - other.length;
    }
    return one < other ? -1 : 1;
  }
  return firstParts.length - secondParts.length || (first < second ? -1 : first > second ? 1 : 0);
}

function reasonOf(error: string | null): SheepRefusal {
  try {
    const reason = JSON.parse(error ?? "null") as { code?: unknown; message?: unknown } | null;
    const message = typeof reason?.message === "string" ? reason.message : "";
    // The rule of the server that keeps a tag number to one animal of the farm.
    if (reason?.code === "23505" && message.includes("sheep_tag_key")) {
      return "tagTaken";
    }
    if (reason?.code === "23514" && message.includes("ancestry cycle")) return "cycle";
    if (message === notedBeforeBirth) return "notedBefore";
    if (message === bornBeforeParent) return "parentYounger";
    if (reason?.code === "conflict") return "conflict";
    // Its rule about lineages: no animal of a family tree is ever a deleted one.
    if (reason?.code === "23514" && message.includes("offspring cannot be deleted")) {
      return "hasOffspring";
    }
    return "other";
  } catch {
    return "other";
  }
}

// The phone's own columns of an animal, and whether it is deleted there.
type RefusalColumns = { local_state: string; local_error: string | null; updated_at: string | null; deleted_at: string | null };

// What they say of a row the server refused.
const refusalOf = (row: RefusalColumns): RefusedSheep | null =>
  row.local_state === "refused" ? { reason: reasonOf(row.local_error), isNew: isMadeHere(syncedTables.sheep, row), removal: row.deleted_at !== null } : null;

// The animals of this farm that were not entered by mistake, each with its
// last weight and what became of it: the flock is those that are alive, and
// the ones that were sold or died are kept beside it (see searchFlock). The
// animals the server refused come first, since they wait for someone, then the
// others by tag number. An animal entered on this phone is there at once,
// before the server knows.
//
// A refusal is in the list whatever it was about: an animal that was deleted
// here, and that the server keeps, is still there to be put back.
export async function readFlock(database: LocalDatabase, farmId: string): Promise<FlockAnimal[]> {
  const rows = await database.all<
    RefusalColumns & {
      id: string;
      tag_number: string;
      photo_path: string | null;
      name: string | null;
      sex: string;
      birth_date: string | null;
      status: string;
      sale_date: string | null;
      death_date: string | null;
      last_weight_kg: number | null;
    }
  >(
    `select s.id, s.tag_number, s.photo_path, s.name, s.sex, s.birth_date, s.status, s.sale_date, s.death_date,
       s.local_state, s.local_error, s.updated_at, s.deleted_at,
       (select w.weight_kg from ${acceptedWeights} w
        where w.sheep_id = s.id and w.deleted_at is null
        order by w.measured_on desc, w.created_at desc, w.id desc limit 1) as last_weight_kg
     from sheep s
     where s.farm_id = ? and (s.deleted_at is null or s.local_state = 'refused')`,
    [farmId],
  );
  return rows
    .map((row): FlockAnimal => ({
      id: row.id,
      tag: row.tag_number,
      ...(row.photo_path ? { photoPath: row.photo_path } : {}),
      name: row.name,
      sex: row.sex === "male" ? "male" : "female",
      birthDay: row.birth_date,
      lastWeightKg: row.last_weight_kg,
      status: statusOf(row.status),
      leftOn: leftOnOf(row),
      refused: refusalOf(row),
    }))
    .sort((first, second) => Number(second.refused !== null) - Number(first.refused !== null) || compareTags(first.tag, second.tag));
}

// An animal as the farm has it, with where it comes from.
export type FarmsAnimal = Omit<FlockAnimal, "photoPath" | "lastWeightKg" | "refused"> & {
  breed: string | null;
  purchaseDay: string | null;
  sireId: string | null;
  damId: string | null;
};

// The same animals by tag number, for what is given to others: without those that the
// server refused, and with what it has of the others (see farmsRows).
export async function readFarmsFlock(database: LocalDatabase, farmId: string): Promise<FarmsAnimal[]> {
  type Said = "name" | "birth_date" | "sale_date" | "death_date" | "breed" | "purchase_date" | "sire_id" | "dam_id";
  const rows = await database.all<Record<"id" | "tag_number" | "sex" | "status", string> & Record<Said, string | null>>(
    `select id, tag_number, name, sex, birth_date, status, sale_date, death_date, breed, purchase_date, sire_id, dam_id
     from ${farmsRows("sheep")} where farm_id = ? and deleted_at is null`,
    [farmId],
  );
  return rows
    .map((row): FarmsAnimal => ({
      id: row.id,
      tag: row.tag_number,
      name: row.name,
      sex: row.sex === "male" ? "male" : "female",
      birthDay: row.birth_date,
      status: statusOf(row.status),
      leftOn: leftOnOf(row),
      breed: row.breed,
      purchaseDay: row.purchase_date,
      sireId: row.sire_id,
      damId: row.dam_id,
    }))
    .sort((one, other) => compareTags(one.tag, other.tag));
}

// How many animals of the farm the server refused and that still wait for someone.
export async function countRefusedSheep(database: LocalDatabase, farmId: string): Promise<number> {
  const found = await database.first<{ refused: number }>(
    // "<> 'synced'" are the words of the index on the rows that wait.
    "select count(*) as refused from sheep where local_state <> 'synced' and local_state = 'refused' and farm_id = ?",
    [farmId],
  );
  return found?.refused ?? 0;
}

// True once the farm has an animal, whatever became of it since.
export async function hasSheep(database: LocalDatabase, farmId: string): Promise<boolean> {
  return (await database.first("select 1 as found from sheep where farm_id = ? and deleted_at is null limit 1", [farmId])) !== null;
}

// --- What the list shows of the flock ------------------------------------------------

// A lamb is an animal born less than a year ago. One whose birth is not known counts as grown.
export const monthsOfALamb = 12;

export type SheepStage = "ewe" | "ram" | "eweLamb" | "ramLamb";

const isLamb = (age: Age | null) => age !== null && age.years * 12 + age.months < monthsOfALamb;

// What an animal is called at its age, and that age. `today` is a day in the
// server's words (see dayOf).
export function stageOf(animal: Pick<FlockAnimal, "sex" | "birthDay">, today: string): { stage: SheepStage; age: Age | null } {
  const age = ageOn(animal.birthDay, today);
  const lamb = isLamb(age);
  return { stage: animal.sex === "male" ? (lamb ? "ramLamb" : "ram") : lamb ? "eweLamb" : "ewe", age };
}

// The choices of the list. "all" is the flock: the animals that are alive.
// "gone" is beside it: those that were sold or died.
export type FlockFilter = "all" | "ewes" | "rams" | "lambs" | "pregnant" | "mated" | "gone";

// The group of the flock an animal belongs to at its age.
export const groupOf = (stage: SheepStage): Exclude<FlockFilter, "all" | "pregnant" | "mated" | "gone"> =>
  stage === "ewe" ? "ewes" : stage === "ram" ? "rams" : "lambs";

// The ewes that are known to carry, and those that were mated and may, by their id (see
// readCarrying): two choices of the list.
export type CarryingEwes = Readonly<Record<string, Carrying>>;
const carryingFilters: Record<Carrying, "pregnant" | "mated"> = { confirmed: "pregnant", unconfirmed: "mated" };

// How many animals each choice of the list holds.
export function countFlock(
  animals: readonly Pick<FlockAnimal, "id" | "sex" | "birthDay" | "status">[],
  today: string,
  carrying: CarryingEwes = {},
): Record<FlockFilter, number> {
  const counts: Record<FlockFilter, number> = { all: 0, ewes: 0, rams: 0, lambs: 0, pregnant: 0, mated: 0, gone: 0 };
  for (const animal of animals) {
    if (animal.status === "alive") {
      counts.all += 1;
      counts[groupOf(stageOf(animal, today).stage)] += 1;
      const known = carrying[animal.id];
      if (known) {
        counts[carryingFilters[known]] += 1;
      }
    } else {
      counts.gone += 1;
    }
  }
  return counts;
}

// A text as someone types it in the search: no capitals, no accents, no "#"
// in front of a tag number, one space between words.
export function searchWords(text: string): string {
  let plain = text.toLowerCase();
  try {
    plain = plain.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  } catch {
    // A phone that cannot take the accents off still finds what is typed with them.
  }
  return plain.replace(/#/g, "").replace(/\s+/g, " ").trim();
}

// The animals of a list whose tag number or name holds what was typed,
// whatever became of them: for a list to pick one animal from.
export function findAnimals<Animal extends Pick<FlockAnimal, "tag" | "name">>(animals: readonly Animal[], typed: string): Animal[] {
  const wanted = searchWords(typed);
  return animals.filter(
    (animal) => wanted === "" || searchWords(animal.tag).includes(wanted) || (animal.name !== null && searchWords(animal.name).includes(wanted)),
  );
}

// Why a list to choose from has nobody, by all the animals of the farm:
//   none       it has none at all: the first one is still to be entered
//   left       all of them were sold or died
//   toCorrect  those of the flock are to be put right first: the server refused them
//   other      there are some, and none of them fits
export type NobodyWhy = "none" | "left" | "toCorrect" | "other";
export function whyNobody(animals: readonly Pick<FlockAnimal, "status" | "refused">[]): NobodyWhy {
  const living = animals.filter((animal) => animal.status === "alive");
  if (living.length === 0) {
    return animals.length === 0 ? "none" : "left";
  }
  return living.every((animal) => animal.refused !== null) ? "toCorrect" : "other";
}

// The animals of one choice whose tag number or name holds what was typed.
export function searchFlock(animals: readonly FlockAnimal[], filter: FlockFilter, typed: string, today: string, carrying: CarryingEwes = {}): FlockAnimal[] {
  return findAnimals(animals, typed).filter((animal) => {
    // An animal that was sold or died is in its own choice and in no other.
    if ((animal.status !== "alive") !== (filter === "gone")) {
      return false;
    }
    if (filter === "pregnant" || filter === "mated") {
      const known = carrying[animal.id];
      return known !== undefined && carryingFilters[known] === filter;
    }
    return filter === "all" || filter === "gone" || groupOf(stageOf(animal, today).stage) === filter;
  });
}

// --- What a person enters -------------------------------------------------------------

// What the form says of an animal. Its first fields are always said: one that
// is left out is emptied. The others belong to the closed sections of the
// form: one that is left out stays as it is (and is empty for a new animal).
export type SheepEntry = {
  tag: string;
  sex: SheepSex;
  name?: string | null;
  breed?: string | null;
  // In the server's words ("2026-06-14"), see dayFromParts.
  birthDay?: string | null;
  // Its parents: a male and a female of the farm, by their ids.
  sireId?: string | null;
  damId?: string | null;
  colors?: string | null;
  traits?: string | null;
  // In centimetres, to a tenth.
  heightCm?: number | null;
  bodyLengthCm?: number | null;
  widthCm?: number | null;
  // The day it was bought, in the server's words.
  purchaseDay?: string | null;
  notes?: string | null;
  // What it cost, a whole number of the farm's money. Only the owner of the
  // farm says it: left out (a worker), the price is left alone, on a phone
  // that holds none.
  purchasePrice?: number | null;
};

// One of the two parents of an animal, as the screens name it.
export type SheepParent = { id: string; tag: string; name: string | null };

export type NewSheep = SheepEntry & {
  // Made on the phone (see newId): the animal keeps it on the server.
  id: string;
  farmId: string;
  // Whoever is signed in: an owner or a worker of the farm.
  userId: string;
  // The moment by the phone's clock, which stands in until the server gives its own.
  at?: string;
};

// tagTaken        another animal of the farm, on this phone, has this tag number
// hasOffspring    the animal has a lamb on this phone: it cannot be deleted
// sexFixed        the animal has a lamb or a mating on this phone: its sex cannot change
// sireUnfit       the sire that was chosen cannot be one: it is no longer in the
// damUnfit        farm, is not of the right sex, or descends from the animal
//                 itself (the same for the dam)
// dayBeforeBirth  the day given for its sale or its death is before its birth
// notedBefore     something is noted of it from before the birth date it was given: `noted` says what
// parentYounger   the sire or the dam was born after it: `noted` says which, and when
// notHere         the phone's database is no longer this person's, they are no
//                 longer in this farm, or the phone has no such animal: they
//                 signed out, were removed, or the animal left the phone meanwhile
// changed         something the person corrected is no longer what the form was opened with
// paidSince       the same of a sale, and what changed is that its buyer has paid something since
// hold            the care of the animal holds it back on the day of the sale, and the person has not
//                 looked at that, or has looked at something else than what there is now
export type SheepResult =
  | { ok: true }
  | {
      ok: false;
      error:
        "changed" | "paidSince" | "hold" | "tagTaken" | "hasOffspring" | "sexFixed" | "sireUnfit" | "damUnfit" | "dayBeforeBirth" | "notHere" | "saleChanged";
    }
  | { ok: false; error: "notedBefore" | "parentYounger"; noted: Noted[] };

const lengthOf = (text: string) => [...text].length;

// A text of the form as it is kept: without the spaces around it, nothing when it is empty.
const kept = (text: string | null | undefined) => {
  const trimmed = (text ?? "").trim();
  return trimmed === "" ? null : trimmed;
};

// The columns of the closed sections of the form: the ones an entry may leave out.
type SectionColumns = {
  sire_id?: string | null;
  dam_id?: string | null;
  colors?: string | null;
  traits?: string | null;
  height_cm?: number | null;
  body_length_cm?: number | null;
  width_cm?: number | null;
  purchase_date?: string | null;
  notes?: string | null;
};

// A measure as the table takes it: more than nothing, to a tenth of a centimetre.
function checkedCm(measure: number | null): number | null {
  if (measure !== null && (!(measure > 0) || measure > largestCm || Math.round(measure * 10) / 10 !== measure)) {
    throw new Error(`A measure is more than 0 and at most ${largestCm} cm, to a tenth of a centimetre.`);
  }
  return measure;
}

// A price as the table takes it: a whole number of the farm's money.
function checkedPrice(price: number | null): number | null {
  if (price !== null && (!Number.isInteger(price) || price < 0 || price > highestPrice)) {
    throw new Error(`A price is a whole number from 0 to ${highestPrice}.`);
  }
  return price;
}

// The values of the form as the table takes them: its first fields, and of
// the closed sections the ones the entry says. It throws for what the screen
// checks first: an empty tag number, a day that is not a day, a text that is
// too long, a measure that is not one, a purchase before the birth.
function columnsOf(entry: SheepEntry) {
  const tag = entry.tag.trim();
  if (lengthOf(tag) === 0 || lengthOf(tag) > longestTag) {
    throw new Error(`A tag number has 1 to ${longestTag} characters.`);
  }
  const name = kept(entry.name);
  const breed = kept(entry.breed);
  if (lengthOf(name ?? "") > longestSheepText || lengthOf(breed ?? "") > longestSheepText) {
    throw new Error(`A name and a breed have ${longestSheepText} characters at most.`);
  }
  const birthDay = entry.birthDay ?? null;
  if (birthDay !== null && dayFromParts(partsOfDay(birthDay)) !== birthDay) {
    throw new Error("The birth day is not a day of the calendar, written as the server writes one.");
  }
  if (entry.sex !== "female" && entry.sex !== "male") {
    throw new Error("An animal is female or male.");
  }

  const sections: SectionColumns = {};
  if (entry.sireId !== undefined) {
    sections.sire_id = entry.sireId;
  }
  if (entry.damId !== undefined) {
    sections.dam_id = entry.damId;
  }
  if (entry.sireId != null && entry.sireId === entry.damId) {
    throw new Error("The sire and the dam of an animal are two animals.");
  }
  if (entry.colors !== undefined) {
    sections.colors = kept(entry.colors);
  }
  if (entry.traits !== undefined) {
    sections.traits = kept(entry.traits);
  }
  if (lengthOf(sections.colors ?? "") > longestRemark || lengthOf(sections.traits ?? "") > longestRemark) {
    throw new Error(`Colours and traits have ${longestRemark} characters at most.`);
  }
  if (entry.heightCm !== undefined) {
    sections.height_cm = checkedCm(entry.heightCm);
  }
  if (entry.bodyLengthCm !== undefined) {
    sections.body_length_cm = checkedCm(entry.bodyLengthCm);
  }
  if (entry.widthCm !== undefined) {
    sections.width_cm = checkedCm(entry.widthCm);
  }
  if (entry.purchaseDay !== undefined) {
    const purchaseDay = entry.purchaseDay;
    if (purchaseDay !== null && dayFromParts(partsOfDay(purchaseDay)) !== purchaseDay) {
      throw new Error("The day of the purchase is not a day of the calendar, written as the server writes one.");
    }
    // Days written this way compare as texts.
    if (purchaseDay !== null && birthDay !== null && purchaseDay < birthDay) {
      throw new Error("An animal is not bought before it is born.");
    }
    sections.purchase_date = purchaseDay;
  }
  if (entry.notes !== undefined) {
    sections.notes = kept(entry.notes);
    if (lengthOf(sections.notes ?? "") > longestNotes) {
      throw new Error(`Notes have ${longestNotes} characters at most.`);
    }
  }
  return { tag_number: tag, name, breed, sex: entry.sex, birth_date: birthDay, ...sections };
}

// Says which of the two parents given to an animal cannot be one, if any: a
// parent is a male (the sire) or a female (the dam) of the same farm that is
// not deleted, as the server has it. It is not the animal itself, and none of
// its descendants: a family tree has no circle, which the server does not look for.
async function unfitParent(
  calls: Pick<DatabaseCalls, "first">,
  farmId: string,
  sheepId: string,
  parents: { sire?: string | null; dam?: string | null },
): Promise<"sireUnfit" | "damUnfit" | null> {
  for (const [parentId, sex, problem] of [
    [parents.sire, "male", "sireUnfit"],
    [parents.dam, "female", "damUnfit"],
  ] as const) {
    if (parentId == null) {
      continue;
    }
    const fits =
      parentId !== sheepId &&
      (await calls.first("select 1 as found from sheep where id = ? and farm_id = ? and sex = ? and deleted_at is null", [parentId, farmId, sex])) !== null &&
      !(await descendsFrom(calls, parentId, sheepId));
    if (!fits) {
      return problem;
    }
  }
  return null;
}

// True when the first animal descends from the second, however many
// generations down. "union" and not "union all": a circle in what the phone
// was given must not keep the question going for ever.
const descendsFrom = async (calls: Pick<DatabaseCalls, "first">, sheepId: string, ancestorId: string) =>
  (await calls.first(
    `with recursive offspring(id) as (
       select id from sheep where deleted_at is null and (sire_id = ? or dam_id = ?)
       union
       select child.id from sheep child join offspring on child.sire_id = offspring.id or child.dam_id = offspring.id
       where child.deleted_at is null
     )
     select 1 as found from offspring where id = ? limit 1`,
    [ancestorId, ancestorId, sheepId],
  )) !== null;

// True when another animal of the farm has this tag number, whatever its
// capitals. The server keeps a tag number to one animal among those that were
// not entered by mistake, sold and dead ones included.
// SQLite lower() is ASCII-only. Compare simple lowercase code points like
// Postgres pg_c_utf8, irrespective of the language of the phone.
export const tagKey = (tag: string) => Array.from(tag.trim(), (letter) => (letter === "İ" ? "i" : letter.toLowerCase())).join("");
const tagIsTaken = async (calls: Pick<LocalDatabase, "all">, farmId: string, tag: string, exceptId: string | null) => {
  const tags = await calls.all<{ tag_number: string }>("select tag_number from sheep where farm_id=? and deleted_at is null and id <> ?", [
    farmId,
    exceptId ?? "",
  ]);
  const wanted = tagKey(tag);
  return tags.some((row) => tagKey(row.tag_number) === wanted);
};

// Enters an animal, on the phone: it is in the list at once, with or without a
// connection, and the sync sends it when it can.
export async function createSheep(database: LocalDatabase, sheep: NewSheep, photo?: PhotoChange): Promise<SheepResult> {
  const columns = columnsOf(sheep);
  const purchasePrice = checkedPrice(sheep.purchasePrice ?? null);
  return database.inOneTransaction(async (transaction) => {
    const result = await createSheepIn(transaction, sheep, columns, purchasePrice);
    if (result.ok) await photo?.(transaction);
    return result;
  });
}

// The same, inside a transaction that writes more than the animal: the lambs
// of a birth go with the lambing, as a whole. It throws for what the form
// checks first, as createSheep does before its transaction.
export async function createSheepIn(
  transaction: DatabaseCalls,
  sheep: NewSheep,
  columns = columnsOf(sheep),
  purchasePrice = checkedPrice(sheep.purchasePrice ?? null),
): Promise<SheepResult> {
  const at = sheep.at ?? new Date().toISOString();
  const stillTheirs =
    (await belongsTo(transaction, sheep.userId)) &&
    (await transaction.first("select 1 as member from farm_members where farm_id = ? and user_id = ? and deleted_at is null", [sheep.farmId, sheep.userId])) !==
      null;
  if (!stillTheirs) {
    return { ok: false, error: "notHere" };
  }
  if (await tagIsTaken(transaction, sheep.farmId, columns.tag_number, null)) {
    return { ok: false, error: "tagTaken" };
  }
  const unfit = await unfitParent(transaction, sheep.farmId, sheep.id, { sire: columns.sire_id, dam: columns.dam_id });
  if (unfit) {
    return { ok: false, error: unfit };
  }
  const younger =
    columns.birth_date && (await readYoungerParent(transaction, columns.birth_date, { sire: columns.sire_id ?? null, dam: columns.dam_id ?? null }));
  if (younger) {
    return { ok: false, error: "parentYounger", noted: [younger] };
  }
  await addRow(transaction, "sheep", {
    id: sheep.id,
    farm_id: sheep.farmId,
    // What the closed sections of the form did not say is empty.
    colors: null,
    traits: null,
    sire_id: null,
    dam_id: null,
    height_cm: null,
    body_length_cm: null,
    width_cm: null,
    purchase_date: null,
    notes: null,
    ...columns,
    status: "alive",
    sale_date: null,
    death_date: null,
    photo_path: null,
    created_at: at,
    deleted_at: null,
  });
  if (purchasePrice !== null) {
    // The owner's price is a row of its own, written with the animal as a whole.
    await writePrices(transaction, sheep.farmId, sheep.id, { purchase_price: purchasePrice }, at);
  }
  return { ok: true };
}

// True when the phone knows a lamb of this animal. The server keeps such an
// animal: a family tree never holds a deleted one.
const hasOffspring = async (calls: Pick<LocalDatabase, "first">, sheepId: string) =>
  (await calls.first("select 1 as found from sheep where deleted_at is null and (sire_id = ? or dam_id = ?) limit 1", [sheepId, sheepId])) !== null;

// The sex an animal has to keep, or null when it can be corrected.
//
// A lamb that names it as its sire or as its dam says what it is. The server
// keeps the sex of such an animal, so the phone does too: also for one whose sex
// was changed here before its lamb arrived, which can only be put back.
//
// A mating keeps the sex the animal has: else a ram would be shown as pregnant.
// Where the two disagree, because one phone recorded the mating while another
// changed the sex, the animal can still be put right.
async function sexToKeep(calls: Pick<LocalDatabase, "first">, sheepId: string, sex: string): Promise<SheepSex | null> {
  const isNamed = async (table: "sheep" | "sheep_matings", column: string) =>
    (await calls.first(`select 1 as found from ${table} where deleted_at is null and ${column} = ? limit 1`, [sheepId])) !== null;
  if (await isNamed("sheep", "sire_id")) {
    return "male";
  }
  if (await isNamed("sheep", "dam_id")) {
    return "female";
  }
  if (sex === "male") {
    return (await isNamed("sheep_matings", "ram_id")) ? "male" : null;
  }
  return (await isNamed("sheep_matings", "ewe_id")) ? "female" : null;
}

// One parent of an animal as the screens name it, when the phone has it and it is not deleted.
const readParent = async (calls: Pick<DatabaseCalls, "first">, parentId: string | null): Promise<SheepParent | null> => {
  const parent =
    parentId === null
      ? null
      : await calls.first<{ tag_number: string; name: string | null }>("select tag_number, name from sheep where id = ? and deleted_at is null", [parentId]);
  return parent && parentId !== null ? { id: parentId, tag: parent.tag_number, name: parent.name } : null;
};

// The columns of the closed sections, as the form and the profile read them.
type SectionRow = {
  sire_id: string | null;
  dam_id: string | null;
  colors: string | null;
  traits: string | null;
  height_cm: number | null;
  body_length_cm: number | null;
  width_cm: number | null;
  purchase_date: string | null;
  notes: string | null;
};
const sectionColumns = "sire_id, dam_id, colors, traits, height_cm, body_length_cm, width_cm, purchase_date, notes";

// What the form shows of an animal that is corrected: what was entered, why
// the server refused it if it did, and whether it has offspring (the form then
// does not offer to delete it). `sexFixed` is the sex it has to keep, which the
// form does not let change. `sire` and `dam` are the parents the phone can
// name: `sireId` and `damId` are what the animal says, also when the phone does
// not have that parent (yet). The price is the owner's: a worker's phone holds
// none. Null when the farm has no such animal.
export type SheepEntryRead = Required<SheepEntry> & {
  photoPath?: string;
  sire: SheepParent | null;
  dam: SheepParent | null;
  refused: RefusedSheep | null;
  // What stands in the way of the birth date it has here, where the server refused the animal.
  noted?: Noted[];
  hasOffspring: boolean;
  sexFixed: SheepSex | null;
};

export async function readSheepEntry(database: LocalDatabase, farmId: string, sheepId: string): Promise<SheepEntryRead | null> {
  const row = await database.first<
    RefusalColumns &
      SectionRow & {
        tag_number: string;
        photo_path: string | null;
        name: string | null;
        breed: string | null;
        sex: string;
        birth_date: string | null;
      }
  >(
    `select tag_number, photo_path, name, breed, sex, birth_date, ${sectionColumns}, local_state, local_error, updated_at, deleted_at
     from sheep where id = ? and farm_id = ? and deleted_at is null`,
    [sheepId, farmId],
  );
  if (!row) {
    return null;
  }
  // No row on a worker's phone: the prices are never sent there.
  const price = await database.first<{ purchase_price: number | null }>("select purchase_price from sheep_prices where sheep_id = ? and deleted_at is null", [
    sheepId,
  ]);
  const refused = refusalOf(row);
  const birthDay = refused ? row.birth_date : null;
  const younger = birthDay !== null && (await readYoungerParent(database, birthDay, { sire: row.sire_id, dam: row.dam_id }));
  const noted = birthDay === null ? [] : [...(await readNotedBefore(database, farmId, sheepId, birthDay)), ...(younger ? [younger] : [])];
  return {
    tag: row.tag_number,
    ...(row.photo_path ? { photoPath: row.photo_path } : {}),
    name: row.name,
    breed: row.breed,
    sex: row.sex === "male" ? "male" : "female",
    birthDay: row.birth_date,
    sireId: row.sire_id,
    damId: row.dam_id,
    sire: await readParent(database, row.sire_id),
    dam: await readParent(database, row.dam_id),
    colors: row.colors,
    traits: row.traits,
    heightCm: row.height_cm,
    bodyLengthCm: row.body_length_cm,
    widthCm: row.width_cm,
    purchaseDay: row.purchase_date,
    notes: row.notes,
    purchasePrice: price?.purchase_price ?? null,
    refused,
    ...(noted.length > 0 ? { noted } : {}),
    hasOffspring: await hasOffspring(database, sheepId),
    sexFixed: await sexToKeep(database, sheepId, row.sex),
  };
}

// The animals that can be chosen as the sire (the males) or as the dam (the
// females) of an animal: those of the farm that are not deleted, sold and dead
// ones too, since a parent may be gone. Not the animal itself, nor one that
// descends from it, nor one the server has refused (it would refuse the lamb
// with it). The living come first, each group in the order of the list.
// `sheepId` is null for an animal that is being entered: it has no descendants.
export async function readParentChoices(database: LocalDatabase, farmId: string, sex: SheepSex, sheepId: string | null): Promise<FlockAnimal[]> {
  const descendants =
    sheepId === null
      ? []
      : await database.all<{ id: string }>(
          `with recursive offspring(id) as (
             select id from sheep where deleted_at is null and (sire_id = ? or dam_id = ?)
             union
             select child.id from sheep child join offspring on child.sire_id = offspring.id or child.dam_id = offspring.id
             where child.deleted_at is null
           )
           select id from offspring`,
          [sheepId, sheepId],
        );
  const barred = new Set([sheepId, ...descendants.map((animal) => animal.id)]);
  const fit = (await readFlock(database, farmId)).filter((animal) => animal.sex === sex && animal.refused === null && !barred.has(animal.id));
  return [...fit.filter((animal) => animal.status === "alive"), ...fit.filter((animal) => animal.status !== "alive")];
}

// What the profile shows of one animal.
export type SheepProfile = {
  photoPath?: string;
  id: string;
  tag: string;
  name: string | null;
  sex: SheepSex;
  breed: string | null;
  // The day it was born, in the server's words, when it is known.
  birthDay: string | null;
  status: SheepStatus;
  // The day it was sold or died, when that is known.
  leftOn: string | null;
  // What it was sold for, in the farm's money. Only the owner's phone holds it.
  salePrice: number | null;
  // When the buyer did not pay everything on the day of the sale: what was
  // received then, who owes the rest, and what was paid since in how many times.
  saleTerms?: { id: string; received: number; buyer: string | null; due?: string; paidSince: number; payments: number };
  saleId?: string;
  // Its parents, when the phone can name them.
  sire: SheepParent | null;
  dam: SheepParent | null;
  colors: string | null;
  traits: string | null;
  // In centimetres.
  heightCm: number | null;
  bodyLengthCm: number | null;
  widthCm: number | null;
  // The day it was bought, when it was.
  purchaseDay: string | null;
  // What it cost, in the farm's money. Only the owner's phone holds it.
  purchasePrice: number | null;
  notes: string | null;
  // Every weight noted for it with the day it was weighed, the first weighing
  // first: its curve is drawn from them.
  weights: { day: string; kilograms: number }[];
  // The last of them, with the change since the weighing before it, in
  // kilograms, when there was one.
  lastWeight: { kilograms: number; day: string; change: { kilograms: number; since: string } | null } | null;
  // Set when the server refused what this phone said of the animal.
  refused: RefusedSheep | null;
};

// One animal of the farm, whatever became of it: a sold or a dead one still
// has its profile. Null when the farm has no such animal on this phone, or
// when it was deleted. One whose deletion the server refused is still read: it
// waits there to be put back.
export async function readSheepProfile(database: LocalDatabase, farmId: string, sheepId: string): Promise<SheepProfile | null> {
  const row = await database.first<
    RefusalColumns &
      SectionRow & {
        tag_number: string;
        photo_path: string | null;
        name: string | null;
        breed: string | null;
        sex: string;
        birth_date: string | null;
        status: string;
        sale_id: string | null;
        sale_date: string | null;
        death_date: string | null;
      }
  >(
    `select tag_number, photo_path, name, breed, sex, birth_date, status, sale_id, sale_date, death_date, ${sectionColumns}, local_state, local_error, updated_at, deleted_at
     from sheep where id = ? and farm_id = ? and (deleted_at is null or local_state = 'refused')`,
    [sheepId, farmId],
  );
  if (!row) {
    return null;
  }
  // No row on a worker's phone: the prices are never sent there.
  const price = await database.first<{ purchase_price: number | null; sale_price: number | null; sale_id: string | null; sale_terms: string | null }>(
    `select p.purchase_price, ${standingPrice} as sale_price, s.sale_id, ${standingTerms} as sale_terms
     from sheep_prices p join sheep s on s.id = p.sheep_id where p.sheep_id = ? and p.farm_id = ? and p.deleted_at is null`,
    [sheepId, farmId],
  );
  const terms = price && row.status === "sold" ? termsOf(price) : null;
  const paid = terms
    ? await database.first<{ total: number; payments: number }>(
        `select coalesce(sum(f.amount), 0) as total, count(*) as payments from ${standingPayments} f where f.sale_terms_id = ? and f.farm_id = ? and f.deleted_at is null`,
        [terms.id, farmId],
      )
    : null;
  // Its weights, in the order of the list of weights turned round (see weight-records.ts): the last one is last.
  const weights = await database.all<{ weight_kg: number; measured_on: string }>(
    `select weight_kg, measured_on from ${acceptedWeights}
     where sheep_id = ? and deleted_at is null
     order by measured_on, created_at, id`,
    [sheepId],
  );
  const weight = weights.at(-1);
  const before = weights.at(-2);
  return {
    id: sheepId,
    tag: row.tag_number,
    ...(row.photo_path ? { photoPath: row.photo_path } : {}),
    name: row.name,
    sex: row.sex === "male" ? "male" : "female",
    breed: row.breed,
    birthDay: row.birth_date,
    status: statusOf(row.status),
    leftOn: leftOnOf(row),
    ...(row.sale_id ? { saleId: row.sale_id } : {}),
    // A price only means something for an animal that was sold.
    salePrice: row.status === "sold" ? (price?.sale_price ?? null) : null,
    ...(terms && paid
      ? {
          saleTerms: {
            id: terms.id,
            received: terms.received,
            buyer: terms.buyer,
            ...(terms.due ? { due: terms.due } : {}),
            paidSince: paid.total,
            payments: paid.payments,
          },
        }
      : {}),
    sire: await readParent(database, row.sire_id),
    dam: await readParent(database, row.dam_id),
    colors: row.colors,
    traits: row.traits,
    heightCm: row.height_cm,
    bodyLengthCm: row.body_length_cm,
    widthCm: row.width_cm,
    purchaseDay: row.purchase_date,
    purchasePrice: price?.purchase_price ?? null,
    notes: row.notes,
    weights: weights.map((weighed) => ({ day: weighed.measured_on, kilograms: weighed.weight_kg })),
    lastWeight: weight
      ? {
          kilograms: weight.weight_kg,
          day: weight.measured_on,
          // To a tenth of a kilogram, as weights are noted.
          change: before ? { kilograms: Math.round((weight.weight_kg - before.weight_kg) * 10) / 10, since: before.measured_on } : null,
        }
      : null,
    refused: refusalOf(row),
  };
}

// The tables whose rows belong to one animal, under its id: the server takes
// none of them for an animal it does not have.
const rowsOfAnAnimal = ["sheep_weight_records", "sheep_prices", "sheep_health_records", "farm_task_animals", "upkeep_item_animals", "sheep_washes"] as const;

// What is said of a row that names an animal the farm has otherwise than this
// phone: gone from the flock, of the other sex, born later, or without its sale.
const animalIsOtherwise = [
  "not in the flock",
  "sire must be a male animal of the same farm",
  "dam must be a female animal of the same farm",
  "the ewe of a mating must be a female animal of the same farm",
  "the ram of a mating must be a male animal of the same farm",
  notBornYet,
  bornBeforeParent,
  saleFirst.message,
].map((message) => `'${message.replaceAll("'", "''")}'`);

// The rows refused because of the animal they name: the farm did not have it
// (23503), or had it otherwise.
const refusedForItsAnimal = `local_state='refused' and json_valid(local_error) and
  (json_extract(local_error,'$.code')='23503' or json_extract(local_error,'$.message') in (${animalIsOtherwise.join(",")}))`;

// Once the animal is entered as it should be, these rows get another try, after
// it. A duplicate tag or a competing amount is a separate decision for the farmer.
async function retryFamily(tx: DatabaseCalls, rootId: string) {
  const queue = new Set([rootId]);
  for (const sheepId of queue) {
    const retry = async (table: string, filter: string, values: string[]) => {
      const count = await tx.run(
        `update ${table} set local_state='pending',local_error=null,local_revision=local_revision+1 where (${filter}) and ${refusedForItsAnimal}`,
        values,
      );
      if (count) tx.changed([table]);
    };
    for (const table of rowsOfAnAnimal) await retry(table, "sheep_id=?", [sheepId]);
    await retry("sheep_matings", "ewe_id=? or ram_id=?", [sheepId, sheepId]);
    const children = await tx.all<{ id: string }>(`select id from sheep where (sire_id=? or dam_id=?) and ${refusedForItsAnimal}`, [sheepId, sheepId]);
    for (const child of children) {
      await retry("sheep", "id=?", [child.id]);
      queue.add(child.id);
    }
  }
}

// This is only called for an animal never accepted by the server. Preserve
// existing children (including unrelated edits) and any established history.
async function discardNewFamily(tx: DatabaseCalls, id: string) {
  const children = await tx.all<{ id: string; sire_id: string | null; dam_id: string | null; local_changes: string | null }>(
    "select id,sire_id,dam_id,local_changes from sheep where sire_id=? or dam_id=?",
    [id, id],
  );
  for (const child of children) {
    const column = child.sire_id === id ? "sire_id" : "dam_id";
    const original = JSON.parse(child.local_changes ?? "{}");
    await changeRowIn(tx, "sheep", { id: child.id }, { [column]: original[column] ?? null });
    await retryFamily(tx, child.id);
  }
  const matings = await tx.all<{ id: string; ram_id: string | null; updated_at: string | null; local_changes: string | null }>(
    "select id,ram_id,updated_at,local_changes from sheep_matings where ewe_id=? or ram_id=?",
    [id, id],
  );
  for (const mating of matings) {
    if (mating.ram_id === id) {
      await changeRowIn(tx, "sheep_matings", { id: mating.id }, { ram_id: JSON.parse(mating.local_changes ?? "{}").ram_id ?? null });
    } else if (!mating.updated_at) await dropChangesIn(tx, "sheep_matings", { id: mating.id });
  }
  // What was spent for it, or got from it, stays true: it is no longer said of
  // one animal. What its care cost and what its buyer paid go with them.
  const entries = await tx.all<{ id: string; sale_terms_id: string | null; local_changes: string | null }>(
    "select id,sale_terms_id,local_changes from finance_entries where sheep_id=?",
    [id],
  );
  for (const entry of entries) {
    if (entry.sale_terms_id) await dropChangesIn(tx, "finance_entries", { id: entry.id });
    else await changeRowIn(tx, "finance_entries", { id: entry.id }, { sheep_id: JSON.parse(entry.local_changes ?? "{}").sheep_id ?? null });
  }
  await tx.run("delete from task_checks where item_id in (select id from farm_task_animals where sheep_id=? and updated_at is null)", [id]);
  for (const table of rowsOfAnAnimal) {
    const key = table === "sheep_prices" ? "sheep_id" : "id";
    const unsent = await tx.all<{ row_key: string }>(`select ${key} as row_key from ${table} where sheep_id=? and updated_at is null`, [id]);
    for (const item of unsent) await dropChangesIn(tx, table, { [key]: item.row_key });
  }
  await tx.run("delete from pending_photo_uploads where photo_path=(select photo_path from sheep where id=?)", [id]);
  tx.changed(["pending_photo_uploads"]);
}

// The animal as a form was opened with it, in the columns of its table.
const openedColumns = (opened: SheepEntryRead) => ({
  tag_number: opened.tag,
  name: opened.name,
  breed: opened.breed,
  sex: opened.sex,
  birth_date: opened.birthDay,
  sire_id: opened.sireId,
  dam_id: opened.damId,
  colors: opened.colors,
  traits: opened.traits,
  height_cm: opened.heightCm,
  body_length_cm: opened.bodyLengthCm,
  width_cm: opened.widthCm,
  purchase_date: opened.purchaseDay,
  notes: opened.notes,
});

// Corrects what was entered of an animal. The change is written on the phone
// and sent by the sync: an animal the server refused gets another try with
// its new values. Saying again what the phone already has changes nothing.
// What the owner says it cost is a row of its own: both are written as a
// whole, or neither.
//
// With `opened`, the animal as the form showed it, only what the person
// changed is written (see ownAnswers): the rest stays as it is by now, and the
// checks are about the animal as it will be.
export async function correctSheep(
  database: LocalDatabase,
  farmId: string,
  sheepId: string,
  { opened, ...entry }: SheepEntry & { opened?: SheepEntryRead },
  // The moment by the phone's clock, for a price that is noted for the first time.
  at: string = new Date().toISOString(),
  photo?: PhotoChange,
): Promise<SheepResult> {
  const columns = columnsOf(entry);
  const typedPrice = entry.purchasePrice === undefined ? undefined : checkedPrice(entry.purchasePrice);

  return database.inOneTransaction(async (transaction): Promise<SheepResult> => {
    const animal = await transaction.first<
      SectionRow & { tag_number: string; name: string | null; breed: string | null; sex: string; birth_date: string | null; local_state: string }
    >(`select tag_number, name, breed, sex, birth_date, ${sectionColumns}, local_state from sheep where id = ? and farm_id = ? and deleted_at is null`, [
      sheepId,
      farmId,
    ]);
    if (!animal) {
      return { ok: false, error: "notHere" };
    }
    const mine = ownAnswers(animal, opened && openedColumns(opened), columns, [["birth_date", "purchase_date"]]);
    const price = await ownPrice(transaction, sheepId, opened?.purchasePrice, typedPrice);
    if (mine === null || price === null) {
      return { ok: false, error: "changed" };
    }
    if (await tagIsTaken(transaction, farmId, mine.tag_number ?? animal.tag_number, sheepId)) {
      return { ok: false, error: "tagTaken" };
    }
    const fixed = await sexToKeep(transaction, sheepId, animal.sex);
    if (fixed !== null && (mine.sex ?? animal.sex) !== fixed) {
      return { ok: false, error: "sexFixed" };
    }
    // A parent is looked at when it is given and is another than before: what
    // the animal already says of its parents does not keep the rest from being corrected.
    const unfit = await unfitParent(transaction, farmId, sheepId, {
      sire: mine.sire_id === animal.sire_id ? undefined : mine.sire_id,
      dam: mine.dam_id === animal.dam_id ? undefined : mine.dam_id,
    });
    if (unfit) {
      return { ok: false, error: unfit };
    }
    const contradicted = await againstItsBirth(transaction, farmId, sheepId, animal, mine);
    if (contradicted) {
      return contradicted;
    }
    if (!(await changeRowIn(transaction, "sheep", { id: sheepId }, mine))) {
      return { ok: false, error: "notHere" };
    }
    await tryAgainIn(transaction, "sheep", { id: sheepId });
    if (Object.hasOwn(price, "purchase_price")) {
      await writePrices(transaction, farmId, sheepId, price, at);
    }
    await photo?.(transaction);
    await retryFamily(transaction, sheepId);
    return { ok: true };
  });
}

// What speaks against the birth date that a correction gives an animal, or leaves it: what is
// noted of it from before that day, and a parent that was born after it. Only what the person
// changes is looked at, and all of it where the server has refused the animal.
async function againstItsBirth(
  tx: DatabaseCalls,
  farmId: string,
  sheepId: string,
  animal: Record<"birth_date" | "purchase_date" | "sire_id" | "dam_id", string | null> & { local_state: string },
  mine: Partial<Record<"birth_date" | "purchase_date" | "sire_id" | "dam_id", string | null>>,
): Promise<Extract<SheepResult, { noted: Noted[] }> | null> {
  const birthDay = mine.birth_date === undefined ? animal.birth_date : mine.birth_date;
  const isRefused = animal.local_state === "refused";
  if (birthDay === null) {
    return null;
  }
  if (isRefused || mine.birth_date !== undefined) {
    // The day it was bought is on the same form, which holds the two against each other.
    const noted = (await readNotedBefore(tx, farmId, sheepId, birthDay)).filter((one) => one.kind !== "purchase" || mine.purchase_date === undefined);
    if (noted.length > 0) {
      return { ok: false, error: "notedBefore", noted };
    }
  }
  if (isRefused || mine.birth_date !== undefined || mine.sire_id !== undefined || mine.dam_id !== undefined) {
    const parents = { sire: mine.sire_id === undefined ? animal.sire_id : mine.sire_id, dam: mine.dam_id === undefined ? animal.dam_id : mine.dam_id };
    const younger = await readYoungerParent(tx, birthDay, parents);
    if (younger) {
      return { ok: false, error: "parentYounger", noted: [younger] };
    }
  }
  return null;
}

// The same question about what it cost, which is a row of its own.
async function ownPrice(tx: DatabaseCalls, sheepId: string, opened: number | null | undefined, typed: number | null | undefined) {
  if (typed === undefined) {
    return {};
  }
  const row = await tx.first<{ purchase_price: number | null }>("select purchase_price from sheep_prices where sheep_id = ? and deleted_at is null", [sheepId]);
  return ownAnswers({ purchase_price: row?.purchase_price ?? null }, opened === undefined ? undefined : { purchase_price: opened }, { purchase_price: typed });
}

// --- An animal that leaves the flock ---------------------------------------------------

// The highest price the form takes, in the farm's money: nine digits.
export const highestPrice = 999_999_999;

// Make a distinct offline decision even for a return and resale in the
// same millisecond. SQLite supplies random bytes on all three platforms.
async function newSaleId(tx: DatabaseCalls): Promise<string> {
  const row = await tx.first<{ id: string }>(`select lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||
    '-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))) as id`);
  if (!row) throw new Error("Missing sale id");
  return row.id;
}

// What was received on the day of a sale, as the form gives it: a part of the
// price, a whole number of the farm's money too, who owes the rest and until when.
function checkedTerms({ salePrice, terms, day }: Pick<SheepLeaving, "salePrice" | "terms" | "day">): SheepLeaving["terms"] {
  if (!terms) {
    return terms;
  }
  const buyer = kept(terms.buyer);
  if (salePrice == null || checkedPrice(terms.received) === null || terms.received >= salePrice) {
    throw new Error("What was received of a price is less than the price.");
  }
  if (lengthOf(buyer ?? "") > longestBuyer) {
    throw new Error(`The name of a buyer has ${longestBuyer} characters at most.`);
  }
  // Days written this way compare as texts.
  const due = terms.due ?? null;
  if (due !== null && (dayFromParts(partsOfDay(due)) !== due || due < day)) {
    throw new Error("The rest is to be paid by a day of the calendar, not before the day of the sale.");
  }
  return { received: terms.received, buyer, due };
}

// The terms of a sale as they are written beside its price. Those that the sale
// had before a correction keep their id, which the later payments point to.
// Null when it was paid whole, and "paid" when that is said of a sale whose buyer
// has paid something since: the person has not seen those payments.
async function termsToWrite(tx: DatabaseCalls, sheepId: string, sale: { before: string | null; now: string }, terms: SheepLeaving["terms"]) {
  const row = await tx.first<{ sale_price: number | null; sale_id: string | null; sale_terms: string | null }>(
    "select sale_price, sale_id, sale_terms from sheep_prices where sheep_id = ? and deleted_at is null",
    [sheepId],
  );
  const known = row && sale.before !== null && row.sale_id === sale.before ? termsOf(row) : null;
  // What says the same stays as it was written, also by another version of the app: nothing is to be sent.
  const written = (said: SaleTerms) => (row && known && termsText(said) === termsText(known) ? row.sale_terms : termsText(said));
  if (terms === undefined) {
    return known && written({ ...known, sale: sale.now });
  }
  if (terms === null) {
    const payment = known && (await tx.first(`select 1 as found from ${standingPayments} f where f.sale_terms_id = ? and f.deleted_at is null`, [known.id]));
    return payment ? ("paid" as const) : null;
  }
  const { received, buyer, due } = terms;
  return written({ id: known?.id ?? (await newSaleId(tx)), sale: sale.now, received, buyer, ...(due ? { due } : {}) });
}

// Neither an ordinary correction nor a return to the flock is permission to
// throw away a refused price. That decision belongs to the owner's review.
async function hasSaleProposal(tx: DatabaseCalls, farmId: string, sheepId: string) {
  if (!(await ownsFarm(tx, farmId))) return false;
  return !!(await tx.first(
    `select 1 from sheep_prices where sheep_id=? and farm_id=? and local_state='refused'
    and json_extract(local_error,'$.code')='saleChanged'`,
    [sheepId, farmId],
  ));
}

// How an animal left the flock, and the day it did.
export type SheepLeaving = {
  // Pin a form to its initial decision across background refreshes.
  expectedSaleId?: string | null;
  // The animal as the form showed it when it was opened: what the person left as it was is
  // not written, and what somebody else corrected since stays (see asItIsNow).
  opened?: Pick<SheepProfile, "status" | "leftOn" | "salePrice" | "saleTerms">;
  kind: "sold" | "dead";
  // In the server's words ("2026-12-14"), see dayFromParts.
  day: string;
  // What holds the animal back on that day, as the person has looked at it before they said that
  // the sale has taken place all the same (see holdsSeen).
  holdsSeen?: string;
  // What it was sold for, a whole number, or null when it is not known. Only
  // the owner of the farm says it: without it (a worker) the price is left
  // alone, on a phone that holds none.
  salePrice?: number | null;
  // How it was paid, said with the price. Null: whole, on the day of the sale.
  // Else what was received on that day, who owes the rest, and by which day they
  // are to pay it. Left out, what was said of this sale before stays.
  terms?: { received: number; buyer: string | null; due?: string | null } | null;
};

const nothingSaid: SaleFacts = { price: null, received: null, buyer: null, due: null };
const factsOf = ({ salePrice, terms }: Pick<SheepLeaving, "salePrice" | "terms">): SaleFacts => ({
  price: salePrice ?? null,
  received: terms?.received ?? null,
  buyer: terms?.buyer ?? null,
  due: terms?.due ?? null,
});

// What a form says of an animal that left the flock, on top of what the phone has by now. It
// stays open while the owner's other phones correct the same sale, and still holds all that it
// showed when it was opened: the price too, when somebody only corrects the name of the buyer.
// So what the person changed is told from what they left as it was. Null when they changed
// what someone else changed as well: nothing is written then, and they look at it again.
async function asItIsNow(tx: DatabaseCalls, sheepId: string, animal: ExitRow, leaving: SheepLeaving): Promise<SheepLeaving | null> {
  const { opened, expectedSaleId } = leaving;
  const status = statusOf(animal.status);
  const day = leftOnOf(animal);
  const isPriced = leaving.kind === "sold" && leaving.salePrice !== undefined;
  const shown = status === "sold" && leaving.salePrice !== undefined ? await saleShown(tx, sheepId) : nothingSaid;
  const said = { ...factsOf(leaving), ...(leaving.terms === undefined ? { received: shown.received, buyer: shown.buyer, due: shown.due } : {}) };
  if (!opened) {
    // A form that says which sale it is about, and not what it showed of it, can be one from
    // before the last correction. Of one fact that is another here the person may have
    // typed it. Of several, nobody knows which are theirs.
    const isStale = expectedSaleId !== undefined && isPriced && shown.price !== null && differences(said, shown) > 1;
    return isStale ? null : leaving;
  }

  const changedHere = leaving.kind !== opened.status || leaving.day !== opened.leftOn;
  const changedElsewhere = status !== opened.status || day !== opened.leftOn;
  if (changedElsewhere && ((changedHere && (leaving.kind !== status || leaving.day !== day)) || status === "alive" || day === null)) {
    return null;
  }
  const exit = changedHere || status === "alive" || day === null ? { kind: leaving.kind, day: leaving.day } : { kind: status, day };
  if (leaving.salePrice === undefined) {
    return { ...leaving, ...exit };
  }
  const before = opened.status === "sold" ? factsOf({ salePrice: opened.salePrice, terms: opened.saleTerms }) : nothingSaid;
  if (exit.kind !== "sold") {
    // The sale goes with what was said of it: with what the person has seen of it.
    return differences(before, shown) > 0 ? null : { ...leaving, ...exit };
  }
  const facts = bothSay(before, said, shown);
  if (!facts || (facts.received !== null && (facts.price === null || facts.received >= facts.price)) || (facts.due !== null && facts.due < exit.day)) {
    return null;
  }
  const { price, received, buyer, due } = facts;
  return { ...leaving, ...exit, salePrice: price, terms: received === null ? null : { received, buyer, due } };
}

// What to say of a sale that is not what the form showed any more. That the buyer has paid is
// only said when it is so: a payment noted since stands on this phone.
async function whatChanged(tx: DatabaseCalls, sheepId: string, { opened, salePrice }: SheepLeaving): Promise<"paidSince" | "changed"> {
  if (salePrice === undefined) {
    return "changed";
  }
  const row = await tx.first<{ sale_price: number | null; sale_id: string | null; sale_terms: string | null }>(
    `select ${standingPrice} as sale_price, s.sale_id, ${standingTerms} as sale_terms
     from sheep_prices p join sheep s on s.id = p.sheep_id where p.sheep_id = ? and p.deleted_at is null`,
    [sheepId],
  );
  const terms = row && termsOf(row);
  const paid =
    terms &&
    (await tx.first<{ payments: number }>(`select count(*) as payments from ${standingPayments} f where f.sale_terms_id = ? and f.deleted_at is null`, [
      terms.id,
    ]));
  const seen = opened?.saleTerms && opened.saleTerms.id === terms?.id ? opened.saleTerms.payments : 0;
  return paid && paid.payments > seen ? "paidSince" : "changed";
}

type ExitRow = { birth_date: string | null; status: string; sale_date: string | null; death_date: string | null; sale_id: string | null };

// What the phone shows of the sale of an animal, on the phone of the owner.
async function saleShown(tx: DatabaseCalls, sheepId: string): Promise<SaleFacts> {
  const row = await tx.first<{ sale_price: number | null; sale_id: string | null; sale_terms: string | null }>(
    `select ${standingPrice} as sale_price, s.sale_id, ${standingTerms} as sale_terms
     from sheep_prices p join sheep s on s.id = p.sheep_id where p.sheep_id = ? and p.deleted_at is null`,
    [sheepId],
  );
  return factsOf({ salePrice: row?.sale_price ?? null, terms: row && termsOf(row) });
}

// Records that an animal was sold or died: it leaves the flock of this phone at
// once and stays among the animals that are gone, with its day. The sync sends
// it like any other change. The owner's price is a row of its own, which only
// the owner's phone holds and sends: both are written as a whole.
//
// It throws for what the screen checks first: a day that is not one, a price
// that is not a whole number of the farm's money, a part of it that is not less.
export async function recordLeaving(
  database: LocalDatabase,
  farmId: string,
  sheepId: string,
  asked: SheepLeaving,
  // The moment by the phone's clock, for a price that is noted for the first time.
  at: string = new Date().toISOString(),
): Promise<SheepResult> {
  if (asked.kind !== "sold" && asked.kind !== "dead") {
    throw new Error("An animal leaves the flock sold or dead.");
  }
  if (dayFromParts(partsOfDay(asked.day)) !== asked.day) {
    throw new Error("The day is not a day of the calendar, written as the server writes one.");
  }
  checkedPrice(asked.salePrice ?? null);
  const checked = { ...asked, terms: checkedTerms(asked) };

  return database.inOneTransaction(async (transaction): Promise<SheepResult> => {
    const animal = await transaction.first<ExitRow>(
      "select birth_date,status,sale_date,death_date,sale_id from sheep where id=? and farm_id=? and deleted_at is null",
      [sheepId, farmId],
    );
    if (!animal) return { ok: false, error: "notHere" };
    if (asked.expectedSaleId !== undefined && asked.expectedSaleId !== animal.sale_id) return { ok: false, error: "saleChanged" };
    if (await hasSaleProposal(transaction, farmId, sheepId)) return { ok: false, error: "saleChanged" };
    const leaving = await asItIsNow(transaction, sheepId, animal, checked);
    if (!leaving) return { ok: false, error: await whatChanged(transaction, sheepId, checked) };
    const { salePrice: price = null, terms } = leaving;
    // Days written this way compare as texts.
    if (animal.birth_date !== null && leaving.day < animal.birth_date) {
      return { ok: false, error: "dayBeforeBirth" };
    }
    const sold = leaving.kind === "sold";
    // Another day, or a sale that is new: a care that holds the animal back then is looked at
    // first. What else is corrected of a sale that is recorded says nothing new of its day.
    if (sold && (animal.status !== "sold" || animal.sale_date !== leaving.day)) {
      const holds = saleHoldsOn(await readHealth(transaction, farmId, sheepId), leaving.day);
      if (holds.length > 0 && asked.holdsSeen !== holdsSeen(holds)) return { ok: false, error: "hold" };
    }
    const decision = !sold ? null : animal.status === "sold" && animal.sale_date === leaving.day ? animal.sale_id : await newSaleId(transaction);
    // Without a price nothing of it can be owed.
    const saleTerms =
      decision === null || leaving.salePrice === undefined
        ? null
        : await termsToWrite(transaction, sheepId, { before: animal.sale_id, now: decision }, price === null ? null : terms);
    if (saleTerms === "paid") return { ok: false, error: "paidSince" };
    if (
      !(await changeRowIn(
        transaction,
        "sheep",
        { id: sheepId },
        { status: leaving.kind, sale_date: sold ? leaving.day : null, death_date: sold ? null : leaving.day, sale_id: decision },
      ))
    ) {
      return { ok: false, error: "notHere" };
    }
    if (leaving.salePrice !== undefined) {
      // An animal that died was not sold: a price noted for an earlier sale goes.
      await writePrices(transaction, farmId, sheepId, { sale_price: sold ? price : null, sale_id: decision, sale_terms: saleTerms }, at);
    }
    return { ok: true };
  });
}

// Puts an animal that was noted as sold or dead back in the flock, alive: for
// what was recorded by mistake. `clearSalePrice` is for the owner, whose phone
// holds the price of the sale that did not happen.
export async function putBackInFlock(
  database: LocalDatabase,
  farmId: string,
  sheepId: string,
  { clearSalePrice, expectedSaleId, at = new Date().toISOString() }: { clearSalePrice: boolean; expectedSaleId?: string | null; at?: string },
): Promise<SheepResult> {
  return database.inOneTransaction(async (transaction): Promise<SheepResult> => {
    const animal = await transaction.first<{ sale_id: string | null }>("select sale_id from sheep where id = ? and farm_id = ? and deleted_at is null", [
      sheepId,
      farmId,
    ]);
    if (!animal) return { ok: false, error: "notHere" };
    if (expectedSaleId !== undefined && animal.sale_id !== expectedSaleId) return { ok: false, error: "saleChanged" };
    if (await hasSaleProposal(transaction, farmId, sheepId)) return { ok: false, error: "saleChanged" };
    if (!(await changeRowIn(transaction, "sheep", { id: sheepId }, { status: "alive", sale_date: null, death_date: null, sale_id: null }))) {
      return { ok: false, error: "notHere" };
    }
    if (clearSalePrice) {
      await writePrices(transaction, farmId, sheepId, { sale_price: null, sale_id: null, sale_terms: null }, at);
    }
    await retryFamily(transaction, sheepId);
    return { ok: true };
  });
}

// Writes what an animal cost, or was sold for, on the owner's phone: in the row
// of its prices when it has one, in a new row otherwise. Nothing is made to
// hold no price.
async function writePrices(
  transaction: DatabaseCalls,
  farmId: string,
  sheepId: string,
  prices: { purchase_price?: number | null; sale_price?: number | null; sale_id?: string | null; sale_terms?: string | null },
  at: string,
): Promise<void> {
  if (!(await ownsFarm(transaction, farmId))) return;
  const previous = await transaction.first<{ deleted_at: string | null }>("select deleted_at from sheep_prices where sheep_id = ?", [sheepId]);
  if (previous) {
    const reviewing = await hasSaleProposal(transaction, farmId, sheepId);
    const archived = previous.deleted_at !== null && !reviewing ? { sale_price: null, purchase_price: null, sale_id: null, sale_terms: null } : {};
    await changeRowIn(transaction, "sheep_prices", { sheep_id: sheepId }, { ...archived, ...prices, deleted_at: null });
    if (reviewing) {
      // An independent purchase correction waits with the proposal until
      // review. It must not requeue an unbound sale amount or clear.
      await transaction.run(`update sheep_prices set local_state='refused',local_error='{"code":"saleChanged"}' where sheep_id=?`, [sheepId]);
    }
  } else if (prices.purchase_price != null || prices.sale_price != null) {
    await addRow(transaction, "sheep_prices", {
      sheep_id: sheepId,
      farm_id: farmId,
      purchase_price: null,
      sale_price: null,
      ...prices,
      created_at: at,
      deleted_at: null,
    });
  }
}

// Deletes an animal that was entered by mistake. It leaves the flock of this
// phone at once, and of the others when the sync has sent it: the server keeps
// the row, marked as deleted, and its tag number is free again. One that has
// offspring stays: the server would refuse, a lineage never holds a deleted
// animal.
//
// An animal this phone made and has not sent yet is not simply taken off the
// phone: its sending may be on its way, and the server's row would bring it
// back at the next reading. It goes, or goes again, as a deleted animal.
export async function removeSheep(
  database: LocalDatabase,
  farmId: string,
  sheepId: string,
  // The moment by the phone's clock.
  at: string = new Date().toISOString(),
): Promise<SheepResult> {
  if ((await database.first("select 1 as found from sheep where id = ? and farm_id = ? and deleted_at is null", [sheepId, farmId])) === null) {
    return { ok: false, error: "notHere" };
  }
  if (await hasOffspring(database, sheepId)) {
    return { ok: false, error: "hasOffspring" };
  }
  return (await changeRow(database, "sheep", { id: sheepId }, { deleted_at: at })) ? { ok: true } : { ok: false, error: "notHere" };
}

// Gives up what the server has not accepted about this animal: it is again as
// the server has it. One that was entered on this phone and never taken by the
// server leaves the phone: it was nowhere else, and neither were the weights
// and the price noted for it, which go with it. False when the phone has no
// such animal.
export async function undoSheepChange(database: LocalDatabase, sheepId: string): Promise<boolean> {
  return database.inOneTransaction(async (transaction) => {
    const animal = await transaction.first<{ updated_at: string | null; local_state: string; local_changes: string | null }>(
      "select updated_at,local_state,local_changes from sheep where id=?",
      [sheepId],
    );
    if (!animal) return false;
    if (isMadeHere(syncedTables.sheep, animal)) {
      await discardNewFamily(transaction, sheepId);
    } else if (animal.local_changes && ["status", "sale_date", "sale_id"].some((field) => Object.hasOwn(JSON.parse(animal.local_changes ?? "{}"), field))) {
      // Only the refused sale belongs to the proposed exit, not a purchase.
      const price = await transaction.first<{
        updated_at: string | null;
        purchase_price: number | null;
        local_changes: string | null;
        sale_price: number | null;
      }>("select * from sheep_prices where sheep_id=? and local_state='refused'", [sheepId]);
      if (price && price.updated_at === null && price.purchase_price === null) await dropChangesIn(transaction, "sheep_prices", { sheep_id: sheepId });
      else if (price) {
        const before = JSON.parse(price.local_changes ?? "{}");
        await changeRowIn(
          transaction,
          "sheep_prices",
          { sheep_id: sheepId },
          { sale_price: before.sale_price ?? null, sale_id: before.sale_id ?? null, sale_terms: before.sale_terms ?? null },
        );
      }
    }
    // On an explicit undo, discard only the capture attached to the
    // disputed path. A pending replacement of an unchanged path stays.
    if (animal.local_changes && Object.hasOwn(JSON.parse(animal.local_changes), "photo_path")) {
      const removed = await transaction.run("delete from pending_photo_uploads where photo_path=(select photo_path from sheep where id=?)", [sheepId]);
      if (removed) transaction.changed(["pending_photo_uploads"]);
    }
    return dropChangesIn(transaction, "sheep", { id: sheepId });
  });
}
