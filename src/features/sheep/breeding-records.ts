// The breeding of the flock as the screens show it, read from the phone's own
// database, and what a person enters about it there: a mating of a ewe, with
// the ram when it is known, the lambing expected about 150 days later, and
// the birth, which enters the lambs as animals of the flock with their
// parents. Like every "...-records.ts" file, this one is run by the tests in
// Node on a real SQLite: it imports types with "import type", and values from
// files named by their path with the ".ts" at the end.
import type { DatabaseCalls, LocalDatabase } from "@/lib/db/local-database";

import { dayAfter, dayFromParts, daysBetween, partsOfDay } from "../../lib/calendar-date.ts";
import { belongsTo } from "../../lib/db/account.ts";
import { farmsRows } from "../../lib/sync/farms-rows.ts";
import { addRow, changeRow, changeRowIn, dropChanges, ownAnswers, tryAgainIn } from "../../lib/sync/local-changes.ts";
import { isMadeHere } from "../../lib/sync/rows.ts";
import { syncedTables } from "../../lib/sync/tables.ts";
import { isUnborn, readLaterBirth } from "./birth-day.ts";
import { compareTags, createSheepIn, type NewSheep, type SheepResult } from "./sheep-records.ts";
import { heaviestKg } from "./weight-records.ts";

// The tables the breeding depends on: read them again when one changes.
export const breedingTables = ["sheep", "sheep_matings"] as const;

// A ewe lambs about five months after the mating.
export const gestationDays = 150;
// A lambing due within this many days is said to be soon.
export const lambingSoonDays = 14;
// The limits the forms hold to. The server has the same rules.
export const mostStillborn = 10;
export const longestBreedingNotes = 1000;

export type MatingStatus = "mated" | "pregnant" | "lambed" | "failed";
export const matingStatuses: readonly MatingStatus[] = ["mated", "pregnant", "lambed", "failed"];

// Where the day of a mating comes from. It was said by a person, or worked out from the birth
// when no mating had been recorded. Of a mating that lambed and was noted with an app of before
// this, nobody can tell any more. One that did not lamb was always entered by a person.
export type DayOrigin = "said" | "estimated" | "unknown";

// Why the server would not take what this phone said of a mating.
export type RefusedMating = {
  // The server never had this mating: giving it up takes it off the phone.
  isNew: boolean;
  // The mating is removed on this phone, and the server keeps it.
  removal: boolean;
  // The farm has one of the two born after the day of the mating.
  unborn?: true;
};

// One of the two animals of a mating, as the screens name it.
export type MatingAnimal = { id: string; tag: string; name: string | null };

export type Mating = {
  id: string;
  ewe: MatingAnimal;
  // She was sold or died: no lambing is awaited from her in this flock.
  eweIsGone?: true;
  // Null when the ram is not known, or no longer on this phone.
  ram: MatingAnimal | null;
  ramId: string | null;
  // In the server's words ("2026-07-15").
  matedOn: string;
  dayIs: DayOrigin;
  expectedOn: string;
  status: MatingStatus;
  lambedOn: string | null;
  stillborn: number;
  notes: string | null;
  // Set when the server refused what this phone said of this mating.
  refused: RefusedMating | null;
};

type MatingRow = {
  id: string;
  ewe_id: string;
  ewe_tag: string;
  ewe_name: string | null;
  ewe_status: string;
  ram_id: string | null;
  ram_tag: string | null;
  ram_name: string | null;
  mated_on: string;
  mated_on_estimated: number | null;
  expected_lambing_on: string;
  status: string;
  lambed_on: string | null;
  stillborn_count: number;
  notes: string | null;
  updated_at: string | null;
  deleted_at: string | null;
  local_state: string;
  local_error: string | null;
};

const matingSelectOf = (
  matings: string,
  sheep: string,
  said = "null as local_error",
) => `select m.id, m.ewe_id, ewe.tag_number as ewe_tag, ewe.name as ewe_name, ewe.status as ewe_status,
    m.ram_id, ram.tag_number as ram_tag, ram.name as ram_name,
    m.mated_on, m.mated_on_estimated, m.expected_lambing_on, m.status, m.lambed_on, m.stillborn_count, m.notes, m.updated_at, m.deleted_at,
    m.local_state,
    ${said}
  from ${matings} m
  join ${sheep} ewe on ewe.id = m.ewe_id
  left join ${sheep} ram on ram.id = m.ram_id and ram.deleted_at is null`;
const matingSelect = matingSelectOf("sheep_matings", "sheep", "m.local_error");

const dayOriginOf = ({ mated_on_estimated: isEstimated, status }: Pick<MatingRow, "mated_on_estimated" | "status">): DayOrigin =>
  isEstimated ? "estimated" : isEstimated === null && status === "lambed" ? "unknown" : "said";

const matingOf = (row: MatingRow): Mating => ({
  id: row.id,
  ewe: { id: row.ewe_id, tag: row.ewe_tag, name: row.ewe_name },
  ...(row.ewe_status === "alive" ? {} : { eweIsGone: true as const }),
  ram: row.ram_id !== null && row.ram_tag !== null ? { id: row.ram_id, tag: row.ram_tag, name: row.ram_name } : null,
  ramId: row.ram_id,
  matedOn: row.mated_on,
  dayIs: dayOriginOf(row),
  expectedOn: row.expected_lambing_on,
  status: row.status as MatingStatus,
  lambedOn: row.lambed_on,
  stillborn: row.stillborn_count,
  notes: row.notes,
  refused:
    row.local_state === "refused"
      ? {
          ...{ isNew: isMadeHere(syncedTables.sheep_matings, row), removal: row.deleted_at !== null },
          ...(isUnborn(row.local_error) ? { unborn: true as const } : {}),
        }
      : null,
});

// The matings of the farm, the latest first. One recorded on this phone is
// there at once, before the server knows. One that was removed is gone,
// unless the server refused its removal: it then waits for someone.
export async function readMatings(database: LocalDatabase, farmId: string): Promise<Mating[]> {
  const rows = await database.all<MatingRow>(
    `${matingSelect}
     where m.farm_id = ? and ewe.deleted_at is null and (m.deleted_at is null or m.local_state = 'refused')
     order by m.mated_on desc, m.created_at desc, m.id desc`,
    [farmId],
  );
  return rows.map(matingOf);
}

// The matings an animal took part in, as the ewe or as the ram, the latest first.
export async function readMatingsOf(database: LocalDatabase, farmId: string, sheepId: string): Promise<Mating[]> {
  const rows = await database.all<MatingRow>(
    `${matingSelect}
     where m.farm_id = ? and (m.ewe_id = ? or m.ram_id = ?) and (m.deleted_at is null or m.local_state = 'refused')
     order by m.mated_on desc, m.created_at desc, m.id desc`,
    [farmId, sheepId, sheepId],
  );
  return rows.map(matingOf);
}

// The matings as the farm has them (see farmsRows), of all its animals or of one of them,
// for what is given to others: what the server refused is not among them.
export async function readFarmsMatings(database: LocalDatabase, farmId: string, sheepId: string | null = null): Promise<Mating[]> {
  const rows = await database.all<MatingRow>(
    `${matingSelectOf(farmsRows("sheep_matings"), farmsRows("sheep"))}
     where m.farm_id = ? and ewe.deleted_at is null and m.deleted_at is null ${sheepId === null ? "" : "and (m.ewe_id = ? or m.ram_id = ?)"}
     order by m.mated_on desc, m.created_at desc, m.id desc`,
    sheepId === null ? [farmId] : [farmId, sheepId, sheepId],
  );
  return rows.map((row) => ({ ...matingOf(row), refused: null }));
}

// One mating, for the form that corrects it. Null when the farm has no such mating.
export async function readMatingEntry(database: LocalDatabase, farmId: string, matingId: string): Promise<Mating | null> {
  const row = await database.first<MatingRow>(`${matingSelect} where m.id = ? and m.farm_id = ? and m.deleted_at is null`, [matingId, farmId]);
  return row ? matingOf(row) : null;
}

// --- What the matings say of the flock ----------------------------------------------------------

// A mating that still waits for its lambing, of a ewe of the flock.
export const awaitsLambing = (mating: Pick<Mating, "status" | "eweIsGone" | "refused">) =>
  (mating.status === "mated" || mating.status === "pregnant") && !mating.eweIsGone && !mating.refused?.removal;

// What is known of a ewe that was mated: someone has seen that she carries, or nobody has said
// so yet. A mating alone says that she may, and is never counted as more than that.
export type Carrying = "confirmed" | "unconfirmed";
export const carryingFrom = ({ status }: Pick<Mating, "status">): Carrying => (status === "pregnant" ? "confirmed" : "unconfirmed");

export type Gestation = {
  // The day of the gestation, from 1 on the day of the mating.
  day: number;
  // Days from today to the expected lambing: under zero when it has passed.
  daysLeft: number;
  // How far along, from 0 to 1.
  progress: number;
  state: "overdue" | "dueToday" | "soon" | "later";
};

// Where a mating stands on `today`: the day of the gestation, the days to the
// expected lambing, and whether it is soon.
export function gestationOf(mating: Pick<Mating, "matedOn" | "expectedOn">, today: string): Gestation {
  // Both are days the server wrote: the counts are never null.
  const day = Math.max(1, (daysBetween(mating.matedOn, today) ?? 0) + 1);
  const daysLeft = daysBetween(today, mating.expectedOn) ?? 0;
  const length = Math.max(1, (daysBetween(mating.matedOn, mating.expectedOn) ?? gestationDays) + 1);
  return {
    day,
    daysLeft,
    progress: Math.min(1, day / length),
    state: daysLeft < 0 ? "overdue" : daysLeft === 0 ? "dueToday" : daysLeft <= lambingSoonDays ? "soon" : "later",
  };
}

// The lambings to come: the matings that wait for theirs, the nearest first.
export function upcomingLambings(matings: readonly Mating[]): Mating[] {
  return matings.filter(awaitsLambing).sort((first, second) => first.expectedOn.localeCompare(second.expectedOn) || compareTags(first.ewe.tag, second.ewe.tag));
}

export type BreedingSummary = { confirmed: number; unconfirmed: number; lambingSoon: number; ramsInUse: number };

// What the numbers of the herd say: the ewes that carry, those that were mated and may carry,
// those due within two weeks or overdue, and the rams named by a mating that waits.
export function breedingSummary(matings: readonly Mating[], today: string): BreedingSummary {
  const waiting = matings.filter(awaitsLambing);
  const mated = new Set(waiting.map((mating) => mating.ewe.id));
  const confirmed = new Set(waiting.filter((mating) => carryingFrom(mating) === "confirmed").map((mating) => mating.ewe.id));
  return {
    confirmed: confirmed.size,
    unconfirmed: mated.size - confirmed.size,
    lambingSoon: new Set(waiting.filter((mating) => gestationOf(mating, today).state !== "later").map((mating) => mating.ewe.id)).size,
    ramsInUse: new Set(waiting.map((mating) => mating.ramId).filter((ramId) => ramId !== null)).size,
  };
}

// The mating a ewe is expected to lamb from: the one she is known to carry from, else the
// latest. Null when none of hers waits for its lambing.
export const openMatingOf = (matings: readonly Mating[], eweId: string): Mating | null =>
  upcomingLambings(matings)
    .filter((mating) => mating.ewe.id === eweId)
    .sort((first, second) => {
      const known = Number(carryingFrom(second) === "confirmed") - Number(carryingFrom(first) === "confirmed");
      return known || second.matedOn.localeCompare(first.matedOn);
    })[0] ?? null;

// The matings that wait for their lambing, of the ewes of the flock, as the farm
// has both: what the server refused of them changes neither the list of the flock
// nor what the app reminds of.
const waitingMatings = `from ${farmsRows("sheep_matings")} m join ${farmsRows("sheep")} ewe on ewe.id = m.ewe_id
  where m.farm_id = ? and m.deleted_at is null and m.status in ('mated', 'pregnant') and ewe.deleted_at is null and ewe.status = 'alive'`;

// The ewes that carry and those that may, by their id, for the list of the flock. A plain
// object, not a Map: a reading is compared with the one before as JSON (see useLocalQuery).
export async function readCarrying(database: LocalDatabase, farmId: string): Promise<Record<string, Carrying>> {
  const rows = await database.all<{ ewe_id: string; is_confirmed: number }>(
    `select m.ewe_id, max(m.status = 'pregnant') as is_confirmed ${waitingMatings} group by m.ewe_id order by m.ewe_id`,
    [farmId],
  );
  return Object.fromEntries(rows.map((row) => [row.ewe_id, row.is_confirmed ? "confirmed" : "unconfirmed"]));
}

// A lambing that is expected on a day, or only possible: nobody has said that the ewe carries.
export type ExpectedLambing = { matingId: string; ewe: MatingAnimal; day: string; carrying: Carrying };

// Those that are expected up to a day, and those that are overdue, the first first.
export async function readExpectedLambings(database: LocalDatabase, farmId: string, until: string): Promise<ExpectedLambing[]> {
  const rows = await database.all<Pick<MatingRow, "id" | "ewe_id" | "expected_lambing_on" | "status"> & { tag_number: string; name: string | null }>(
    `select m.id, m.ewe_id, ewe.tag_number, ewe.name, m.expected_lambing_on, m.status ${waitingMatings} and m.expected_lambing_on <= ?
     order by m.expected_lambing_on, ewe.tag_number, m.id`,
    [farmId, until],
  );
  return rows.map((row) => ({
    matingId: row.id,
    ewe: { id: row.ewe_id, tag: row.tag_number, name: row.name },
    day: row.expected_lambing_on,
    carrying: carryingFrom({ status: row.status as MatingStatus }),
  }));
}

// --- What a person enters ----------------------------------------------------------------------

// notAEwe         the ewe is not a female of the flock
// notARam         the ram is not a male of the flock, or is the ewe
// notHere         the phone's database is no longer this person's, they are no
//                 longer in this farm, or the phone has no such mating
// changed         what the person corrected is no longer what the form was opened with
// eweUnborn       the ewe, or the ram, was born after the day of the mating: `born` says when.
// ramUnborn       A mating that was not recorded is dated by the lambing (see recordBirth)
// tagTaken...     what entering a lamb can say (see createSheep)
export type MatingResult =
  { ok: true } | { ok: false; error: "changed" | "notAEwe" | "notARam" | "notHere" } | { ok: false; error: "eweUnborn" | "ramUnborn"; born: string };

export type MatingEntry = {
  ramId: string | null;
  // In the server's words, see dayFromParts.
  matedOn: string;
  // The person typed that day, be it the one that was there: it is theirs from then on.
  saysTheDay?: boolean;
  expectedOn: string;
  status: Exclude<MatingStatus, "lambed">;
  notes: string | null;
};

const isDay = (day: string) => dayFromParts(partsOfDay(day)) === day;
const kept = (notes: string | null) => (notes === null || notes.trim() === "" ? null : notes.trim());

// Throws for what the screen checks first.
function checkedMating(entry: MatingEntry) {
  if (!isDay(entry.matedOn) || !isDay(entry.expectedOn)) {
    throw new Error("A day is a day of the calendar, written as the server writes one.");
  }
  // Days written this way compare as texts.
  if (entry.expectedOn < entry.matedOn) {
    throw new Error("The lambing is not expected before the mating.");
  }
  if (!matingStatuses.includes(entry.status) || (entry.status as MatingStatus) === "lambed") {
    throw new Error("A mating is mated, pregnant or failed: a lambing is recorded as a birth.");
  }
  if (entry.notes !== null && entry.notes.length > longestBreedingNotes) {
    throw new Error(`Notes have at most ${longestBreedingNotes} characters.`);
  }
}

// The two animals of a mating as the phone has them: a female and a male of
// the flock, not deleted, and not the same.
async function animalsFit(
  calls: Pick<DatabaseCalls, "first">,
  farmId: string,
  eweId: string,
  ramId: string | null,
): Promise<{ ok: true } | { ok: false; error: "notAEwe" | "notARam" }> {
  const isOfSex = async (sheepId: string, sex: "female" | "male") =>
    (await calls.first("select 1 as found from sheep where id = ? and farm_id = ? and sex = ? and deleted_at is null", [sheepId, farmId, sex])) !== null;
  if (!(await isOfSex(eweId, "female"))) {
    return { ok: false, error: "notAEwe" };
  }
  if (ramId !== null && (ramId === eweId || !(await isOfSex(ramId, "male")))) {
    return { ok: false, error: "notARam" };
  }
  return { ok: true };
}

// Which of the two was not born yet on that day, if one of them was not.
async function unbornOn(calls: DatabaseCalls, day: string, eweId: string | null, ramId: string | null) {
  const ewe = await readLaterBirth(calls, eweId, day);
  if (ewe !== null) {
    return { ok: false, error: "eweUnborn", born: ewe } as const;
  }
  const ram = await readLaterBirth(calls, ramId, day);
  return ram === null ? null : ({ ok: false, error: "ramUnborn", born: ram } as const);
}

const stillTheirs = async (calls: DatabaseCalls, farmId: string, userId: string) =>
  (await belongsTo(calls, userId)) &&
  (await calls.first("select 1 as member from farm_members where farm_id = ? and user_id = ? and deleted_at is null", [farmId, userId])) !== null;

export type NewMating = MatingEntry & {
  // Made on the phone, see newId.
  id: string;
  farmId: string;
  eweId: string;
  // Who records it: nothing is written when the phone is no longer theirs.
  userId: string;
  // The moment by the phone's clock.
  at?: string;
};

// Records a mating, on the phone: it shows at once, with or without a
// connection, and the sync sends it when it can.
export async function recordMating(database: LocalDatabase, mating: NewMating): Promise<MatingResult> {
  checkedMating(mating);
  const at = mating.at ?? new Date().toISOString();

  return database.inOneTransaction(async (transaction): Promise<MatingResult> => {
    if (!(await stillTheirs(transaction, mating.farmId, mating.userId))) {
      return { ok: false, error: "notHere" };
    }
    const fit = await animalsFit(transaction, mating.farmId, mating.eweId, mating.ramId);
    if (!fit.ok) {
      return fit;
    }
    const unborn = await unbornOn(transaction, mating.matedOn, mating.eweId, mating.ramId);
    if (unborn) {
      return unborn;
    }
    await addRow(transaction, "sheep_matings", {
      id: mating.id,
      farm_id: mating.farmId,
      ewe_id: mating.eweId,
      ram_id: mating.ramId,
      mated_on: mating.matedOn,
      mated_on_estimated: 0,
      expected_lambing_on: mating.expectedOn,
      status: mating.status,
      lambed_on: null,
      stillborn_count: 0,
      notes: kept(mating.notes),
      created_at: at,
      deleted_at: null,
    });
    return { ok: true };
  });
}

// Corrects a mating that was recorded: its ram, its days, its status, its
// notes. One the server refused gets another try with its new values. With
// `opened`, the mating as the form showed it, what the person left as it was is
// not written (see ownAnswers).
//
// The form has no word for a mating that lambed: it says "mated" there, which
// is not an answer. Only a birth changes that status.
export async function correctMating(
  database: LocalDatabase,
  farmId: string,
  matingId: string,
  { opened, ...entry }: MatingEntry & { opened?: Mating },
): Promise<MatingResult> {
  checkedMating(entry);

  return database.inOneTransaction(async (transaction): Promise<MatingResult> => {
    const found = await transaction.first<Pick<MatingRow, "ewe_id" | "ram_id" | "mated_on" | "mated_on_estimated" | "lambed_on" | "status" | "local_state">>(
      `select ewe_id, ram_id, mated_on, mated_on_estimated, expected_lambing_on, status, lambed_on, notes, local_state
       from sheep_matings where id = ? and farm_id = ? and deleted_at is null`,
      [matingId, farmId],
    );
    if (!found) {
      return { ok: false, error: "notHere" };
    }
    const lambed = (opened?.status ?? found.status) === "lambed";
    // A day that a person gives is not worked out any more, also where it is the same one.
    const saysTheDay = entry.saysTheDay === true || entry.matedOn !== (opened?.matedOn ?? found.mated_on);
    const mine = ownAnswers(
      found,
      opened && {
        ram_id: opened.ramId,
        mated_on: opened.matedOn,
        expected_lambing_on: opened.expectedOn,
        status: opened.status,
        notes: opened.notes,
      },
      {
        ram_id: entry.ramId,
        mated_on: entry.matedOn,
        ...(saysTheDay && found.mated_on_estimated !== 0 ? { mated_on_estimated: 0 } : {}),
        expected_lambing_on: entry.expectedOn,
        ...(lambed ? {} : { status: entry.status }),
        notes: kept(entry.notes),
      },
      [["mated_on", "mated_on_estimated", "expected_lambing_on"]],
    );
    // A ewe does not lamb before her mating: a birth recorded while the form was open bounds the day.
    if (mine === null || (opened && !lambed && found.lambed_on !== null && (mine.mated_on ?? found.mated_on) > found.lambed_on)) {
      return { ok: false, error: "changed" };
    }
    const ramId = mine.ram_id === undefined ? found.ram_id : mine.ram_id;
    const fit = await animalsFit(transaction, farmId, found.ewe_id, ramId);
    if (!fit.ok) {
      return fit;
    }
    // Only what is said anew is held against the births: what was noted before can always be corrected.
    const saysAnew = mine.mated_on !== undefined || found.local_state === "refused";
    const unborn = await unbornOn(
      transaction,
      mine.mated_on ?? found.mated_on,
      saysAnew ? found.ewe_id : null,
      saysAnew || mine.ram_id !== undefined ? ramId : null,
    );
    if (unborn) {
      return unborn;
    }
    const changed = await changeRowIn(transaction, "sheep_matings", { id: matingId }, mine);
    await tryAgainIn(transaction, "sheep_matings", { id: matingId });
    return changed ? { ok: true } : { ok: false, error: "notHere" };
  });
}

// Removes a mating that was recorded by mistake. The server keeps the row,
// marked as deleted, and every phone learns of it.
export async function removeMating(database: LocalDatabase, farmId: string, matingId: string, at: string = new Date().toISOString()): Promise<MatingResult> {
  if ((await database.first("select 1 as found from sheep_matings where id = ? and farm_id = ? and deleted_at is null", [matingId, farmId])) === null) {
    return { ok: false, error: "notHere" };
  }
  return (await changeRow(database, "sheep_matings", { id: matingId }, { deleted_at: at })) ? { ok: true } : { ok: false, error: "notHere" };
}

// Gives up what the server has not accepted about a mating.
export const undoMatingChange = (database: LocalDatabase, matingId: string) => dropChanges(database, "sheep_matings", { id: matingId });

// --- A birth -------------------------------------------------------------------------------------

export type NewLamb = {
  // Made on the phone, see newId.
  id: string;
  tag: string;
  sex: "female" | "male";
  name?: string | null;
  // Its weight at birth, when it was weighed, under an id made on the phone too.
  weight?: { id: string; kilograms: number } | null;
};

export type NewBirth = {
  farmId: string;
  eweId: string;
  // The mating the ewe lambed from, when it was recorded; else a mating is
  // written with the birth, under this id, dated 150 days before.
  matingId: string | null;
  id: string;
  // The ram, for a birth without a recorded mating.
  ramId: string | null;
  // Who records it.
  userId: string;
  lambedOn: string;
  stillborn: number;
  notes: string | null;
  lambs: readonly NewLamb[];
  at?: string;
};

// Why a lamb could not be entered: what createSheep says.
export type LambProblem = Exclude<SheepResult, { ok: true }>["error"];

// alreadyLambed   the birth from this mating was recorded meanwhile, with its lambs
// nothingBorn     neither a lamb born alive nor one born dead
// lamb            one of the lambs could not be entered: which, and why; nothing was written
export type BirthResult =
  | { ok: true }
  | { ok: false; error: "alreadyLambed" | "notAEwe" | "notARam" | "notHere" | "nothingBorn" }
  | { ok: false; error: "eweUnborn" | "ramUnborn"; born: string }
  | { ok: false; error: "lamb"; tag: string; reason: LambProblem };

function checkedBirth(birth: NewBirth) {
  if (!isDay(birth.lambedOn)) {
    throw new Error("The day of the lambing is a day of the calendar, written as the server writes one.");
  }
  if (!Number.isInteger(birth.stillborn) || birth.stillborn < 0 || birth.stillborn > mostStillborn) {
    throw new Error(`The lambs born dead are counted from 0 to ${mostStillborn}.`);
  }
  if (birth.notes !== null && birth.notes.length > longestBreedingNotes) {
    throw new Error(`Notes have at most ${longestBreedingNotes} characters.`);
  }
  for (const lamb of birth.lambs) {
    if (lamb.weight != null && !(lamb.weight.kilograms > 0 && lamb.weight.kilograms <= heaviestKg)) {
      throw new Error(`A weight at birth is more than 0 and at most ${heaviestKg} kg.`);
    }
  }
}

// The day that the usual gestation gives a mating nobody recorded, from the day of the birth.
export const estimatedMatingDay = (lambedOn: string): string => dayAfter(lambedOn, -gestationDays) ?? lambedOn;

// Records that a ewe lambed, and enters her live lambs as animals of the flock
// with her as their dam and the ram as their sire, with their weight at birth
// when they were weighed: all in one transaction, on the phone, sent in the
// order the server wants (the mating and the lambs, then the weights). A
// birth with nothing born alive still counts the lambs born dead.
export async function recordBirth(database: LocalDatabase, birth: NewBirth): Promise<BirthResult> {
  checkedBirth(birth);
  const at = birth.at ?? new Date().toISOString();
  if (birth.lambs.length === 0 && birth.stillborn === 0) {
    return { ok: false, error: "nothingBorn" };
  }

  return database
    .inOneTransaction(async (transaction): Promise<BirthResult> => {
      if (!(await stillTheirs(transaction, birth.farmId, birth.userId))) {
        return { ok: false, error: "notHere" };
      }
      let ramId = birth.ramId;
      if (birth.matingId !== null) {
        const mating = await transaction.first<Pick<MatingRow, "ewe_id" | "ram_id" | "mated_on" | "mated_on_estimated" | "status">>(
          "select ewe_id, ram_id, mated_on, mated_on_estimated, status from sheep_matings where id = ? and farm_id = ? and ewe_id = ? and deleted_at is null",
          [birth.matingId, birth.farmId, birth.eweId],
        );
        if (!mating) {
          return { ok: false, error: "notHere" };
        }
        // A ewe lambs once from a mating: a second birth would enter the same lambs again.
        if (mating.status === "lambed") {
          return { ok: false, error: "alreadyLambed" };
        }
        if (birth.lambedOn < mating.mated_on) {
          throw new Error("A ewe does not lamb before her mating.");
        }
        ramId = mating.ram_id;
        const unborn = await unbornOn(transaction, birth.lambedOn, birth.eweId, ramId);
        if (unborn) {
          return unborn;
        }
        // What was noted of the mating stays unless the birth has notes of its own.
        const notes = kept(birth.notes);
        await changeRowIn(
          transaction,
          "sheep_matings",
          { id: birth.matingId },
          {
            ...{ status: "lambed", lambed_on: birth.lambedOn, stillborn_count: birth.stillborn, ...(notes === null ? {} : { notes }) },
            // It was there before the birth: a person had entered its day, whatever app they had.
            ...(mating.mated_on_estimated === null ? { mated_on_estimated: 0 } : {}),
          },
        );
      } else {
        const fit = await animalsFit(transaction, birth.farmId, birth.eweId, ramId);
        if (!fit.ok) {
          return fit;
        }
        // The mating was not recorded: it is dated as the usual gestation says, and says so.
        const matedOn = estimatedMatingDay(birth.lambedOn);
        const unborn = await unbornOn(transaction, matedOn, birth.eweId, ramId);
        if (unborn) {
          return unborn;
        }
        await addRow(transaction, "sheep_matings", {
          id: birth.id,
          farm_id: birth.farmId,
          ewe_id: birth.eweId,
          ram_id: ramId,
          mated_on: matedOn,
          mated_on_estimated: 1,
          expected_lambing_on: birth.lambedOn,
          status: "lambed",
          lambed_on: birth.lambedOn,
          stillborn_count: birth.stillborn,
          notes: kept(birth.notes),
          created_at: at,
          deleted_at: null,
        });
      }
      for (const lamb of birth.lambs) {
        const newSheep: NewSheep = {
          id: lamb.id,
          farmId: birth.farmId,
          userId: birth.userId,
          tag: lamb.tag,
          sex: lamb.sex,
          name: lamb.name ?? null,
          birthDay: birth.lambedOn,
          damId: birth.eweId,
          sireId: ramId,
          at,
        };
        const entered = await createSheepIn(transaction, newSheep);
        if (!entered.ok) {
          throw new BirthRefused(lamb.tag, entered.error);
        }
        if (lamb.weight != null) {
          await addRow(transaction, "sheep_weight_records", {
            id: lamb.weight.id,
            farm_id: birth.farmId,
            sheep_id: lamb.id,
            measured_on: birth.lambedOn,
            weight_kg: lamb.weight.kilograms,
            notes: null,
            created_at: at,
            deleted_at: null,
          });
        }
      }
      return { ok: true };
    })
    .catch((error: unknown): BirthResult => {
      if (error instanceof BirthRefused) {
        return { ok: false, error: "lamb", tag: error.tag, reason: error.reason };
      }
      throw error;
    });
}

// A lamb the phone would not enter: the transaction is undone with it, and the form says which lamb and why.
class BirthRefused extends Error {
  readonly tag: string;
  readonly reason: LambProblem;

  constructor(tag: string, reason: LambProblem) {
    super(`lamb ${tag}: ${reason}`);
    this.tag = tag;
    this.reason = reason;
  }
}
