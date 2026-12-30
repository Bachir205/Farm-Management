// The weights of an animal as the screens show them, read from the phone's
// own database, and what a person enters about them there. Like every
// "...-records.ts" file, this one is run by the tests in Node on a real SQLite:
// it imports types with "import type", and values from files named by their
// path with the ".ts" at the end.
import type { LocalDatabase } from "@/lib/db/local-database";

import { dayFromParts, partsOfDay } from "../../lib/calendar-date.ts";
import { belongsTo } from "../../lib/db/account.ts";
import { addRow, changeRow, changeRowIn, dropChanges, dropChangesIn, ownAnswers } from "../../lib/sync/local-changes.ts";
import { isMadeHere } from "../../lib/sync/rows.ts";
import { syncedTables } from "../../lib/sync/tables.ts";
import { takeBackRowIn } from "../../lib/sync/take-back.ts";
import { isUnborn } from "./birth-day.ts";
import { acceptedWeights, compareTags } from "./sheep-records.ts";

// The tables the weights of an animal depend on: read them again when one changes.
export const weightTables = ["sheep", "sheep_weight_records"] as const;

// The heaviest weight the form takes, in kilograms. The largest rams stay well
// under it, and "545" typed for "54.5" is above it.
export const heaviestKg = 250;

// What a person may type for a weight: up to three digits, then a comma or a
// point and one digit. The server keeps a tenth of a kilogram.
const typedWeight = /^(\d{1,3})(?:[.,](\d)?)?$/;

// Keeps what can be part of a weight while it is typed: digits and one decimal
// sign, the comma of a French keyboard like the point of an English one.
export function weightAsTyped(text: string): string {
  const kept = text.replace(/[^\d.,]/g, "");
  const sign = kept.search(/[.,]/);
  if (sign === -1) {
    return kept.slice(0, 3);
  }
  const whole = kept.slice(0, sign).slice(0, 3);
  const tenths = kept
    .slice(sign + 1)
    .replace(/[.,]/g, "")
    .slice(0, 1);
  // A sign typed first has a zero before it: ",5" is half a kilogram.
  return `${whole === "" ? "0" : whole}${kept[sign]}${tenths}`;
}

// The weight that was typed, in kilograms: "54,5" and "54.5" are the same.
// Null for what is not a weight: nothing, letters, a second decimal, zero.
export function kilogramsFrom(typed: string): number | null {
  const parts = typedWeight.exec(typed.trim());
  if (!parts) {
    return null;
  }
  const kilograms = Number(`${parts[1]}.${parts[2] ?? "0"}`);
  return kilograms > 0 ? kilograms : null;
}

// A weight as a person types it again, with the decimal sign of their language.
export const weightToType = (kilograms: number, decimalSign: string) => String(kilograms).replace(".", decimalSign);

// The difference between two weights, to a tenth of a kilogram.
export const changeBetween = (kilograms: number, before: number) => Math.round((kilograms - before) * 10) / 10;

// A weight more than twice the last one, or less than half of it, is more
// often a slip of the thumb ("545" or "5.4" for "54") than a fact: the screen
// then asks once. A lamb that was not weighed for months does double its
// weight, which is why it is a question and not a refusal.
export const isFarFrom = (kilograms: number, last: number) => kilograms > last * 2 || kilograms < last / 2;

// Why the server would not take what this phone said of a weight.
export type RefusedWeight = {
  // The server never had this weight: giving it up takes it off the phone.
  isNew: boolean;
  // The weight is removed on this phone, and the server keeps it.
  removal: boolean;
  // The farm has the animal born after the day of the weighing.
  unborn?: true;
};

export type WeightRecord = {
  id: string;
  // The day of the weighing, in the server's words ("2026-12-14").
  day: string;
  kilograms: number;
  // The change since the weighing before this one, and the day of that one.
  change: { kilograms: number; since: string } | null;
  // Set when the server refused what this phone said of this weight.
  refused: RefusedWeight | null;
};

// The weights of an animal, the latest first, each with the change since the
// one before it. A weight noted on this phone is there at once, before the
// server knows. One that was removed is gone, unless the server refused its
// removal: it is then still the animal's, and waits for someone.
export async function readWeights(database: LocalDatabase, farmId: string, sheepId: string): Promise<WeightRecord[]> {
  const rows = await database.all<{
    id: string;
    measured_on: string;
    weight_kg: number;
    updated_at: string | null;
    deleted_at: string | null;
    local_state: string;
    local_error: string | null;
  }>(
    `select id, measured_on, weight_kg, updated_at, deleted_at, local_state, local_error
     from sheep_weight_records
     where sheep_id = ? and farm_id = ? and (deleted_at is null or local_state = 'refused')
     order by measured_on desc, created_at desc, id desc`,
    [sheepId, farmId],
  );
  return rows.map((row, place) => {
    let older = place + 1;
    while (rows[older]?.local_state === "refused") older++;
    const before = rows[older];
    return {
      id: row.id,
      day: row.measured_on,
      kilograms: row.weight_kg,
      change: before ? { kilograms: changeBetween(row.weight_kg, before.weight_kg), since: before.measured_on } : null,
      refused:
        row.local_state === "refused"
          ? {
              ...{ isNew: isMadeHere(syncedTables.sheep_weight_records, row), removal: row.deleted_at !== null },
              ...(isUnborn(row.local_error) ? { unborn: true as const } : {}),
            }
          : null,
    };
  });
}

// One animal of a weighing session, in which the flock is weighed one animal
// after the other on the same day.
export type WeighingAnimal = {
  id: string;
  tag: string;
  name: string | null;
  sex: "female" | "male";
  // The day it was born, in the server's words, when it is known.
  birthDay: string | null;
  // The weight noted for it on the day of the session, and the moment it was
  // noted: an animal that has one is done, and can be weighed again to correct it.
  weighed: { kilograms: number; at: string } | null;
  // Its last weight before that day, which the new one is compared with.
  before: { kilograms: number; day: string } | null;
};

// The animals of a weighing session held on that day: the living animals of
// the farm, by tag number as a person counts, each with the weight it already
// has for that day and its last weight before it. An animal the server has
// refused waits to be put right first: its weight would be refused with it.
export async function readWeighing(database: LocalDatabase, farmId: string, day: string): Promise<WeighingAnimal[]> {
  const thatDay = "w.sheep_id = s.id and w.deleted_at is null and w.measured_on = ? order by w.created_at desc, w.id desc limit 1";
  const before = "w.sheep_id = s.id and w.deleted_at is null and w.measured_on < ? order by w.measured_on desc, w.created_at desc, w.id desc limit 1";
  const rows = await database.all<{
    id: string;
    tag_number: string;
    name: string | null;
    sex: string;
    birth_date: string | null;
    weighed_kg: number | null;
    weighed_at: string | null;
    before_kg: number | null;
    before_day: string | null;
  }>(
    `select s.id, s.tag_number, s.name, s.sex, s.birth_date,
            (select w.weight_kg from ${acceptedWeights} w where ${thatDay}) as weighed_kg,
            (select w.created_at from ${acceptedWeights} w where ${thatDay}) as weighed_at,
            (select w.weight_kg from ${acceptedWeights} w where ${before}) as before_kg,
            (select w.measured_on from ${acceptedWeights} w where ${before}) as before_day
     from sheep s
     where s.farm_id = ? and s.deleted_at is null and s.status = 'alive' and s.local_state <> 'refused'`,
    [day, day, day, day, farmId],
  );
  return rows
    .map((row): WeighingAnimal => ({
      id: row.id,
      tag: row.tag_number,
      name: row.name,
      sex: row.sex === "male" ? "male" : "female",
      birthDay: row.birth_date,
      weighed: row.weighed_kg !== null && row.weighed_at !== null ? { kilograms: row.weighed_kg, at: row.weighed_at } : null,
      before: row.before_kg !== null && row.before_day !== null ? { kilograms: row.before_kg, day: row.before_day } : null,
    }))
    .sort((one, other) => compareTags(one.tag, other.tag));
}

// The animals of a session in the order its list shows them: those that are
// still to weigh first, by tag number, then those that are done, the one
// weighed last first. The moments are compared as moments: the phone and the
// server do not write them the same way.
export function inSessionOrder(animals: readonly WeighingAnimal[]): WeighingAnimal[] {
  const done = animals
    .filter((animal) => animal.weighed !== null)
    .sort((one, other) => Date.parse(other.weighed?.at ?? "") - Date.parse(one.weighed?.at ?? ""));
  return [...animals.filter((animal) => animal.weighed === null), ...done];
}

export type WeightEntry = { id: string; sheepId: string; day: string; kilograms: number };

// What the form that corrects a weight shows of it, with the animal it
// belongs to. Null when the farm has no such weight.
export async function readWeight(database: LocalDatabase, farmId: string, weightId: string): Promise<WeightEntry | null> {
  const row = await database.first<{ sheep_id: string; measured_on: string; weight_kg: number }>(
    "select sheep_id, measured_on, weight_kg from sheep_weight_records where id = ? and farm_id = ? and deleted_at is null",
    [weightId, farmId],
  );
  return row ? { id: weightId, sheepId: row.sheep_id, day: row.measured_on, kilograms: row.weight_kg } : null;
}

// dayBeforeBirth  the day of the weighing is before the birth of the animal
// dayTaken        another weight of the animal already has that day
// notHere         the phone's database is no longer this person's, they are no
//                 longer in this farm, or the phone has no such animal or weight
// changed         what the person corrected is no longer what the form was opened with
export type WeightResult = { ok: true; replaced: boolean } | { ok: false; error: "changed" | "dayBeforeBirth" | "dayTaken" | "notHere" };

function checked(day: string, kilograms: number) {
  if (dayFromParts(partsOfDay(day)) !== day) {
    throw new Error("The day is not a day of the calendar, written as the server writes one.");
  }
  if (!(kilograms > 0) || kilograms > heaviestKg || changeBetween(kilograms, 0) !== kilograms) {
    throw new Error(`A weight is more than 0 and at most ${heaviestKg} kg, to a tenth of a kilogram.`);
  }
}

export type NewWeight = {
  // Made on the phone, see newId.
  id: string;
  farmId: string;
  sheepId: string;
  // Who notes it: nothing is written when the phone is no longer theirs.
  userId: string;
  // In the server's words ("2026-12-14"), see dayFromParts.
  day: string;
  kilograms: number;
  // The moment by the phone's clock.
  at?: string;
};

// Notes a weight for an animal, on the phone: it shows at once, with or
// without a connection, and the sync sends it when it can. An animal is weighed
// once a day: when it already has a weight for that day, that one is corrected
// instead (`replaced`), so that a second try at the scale leaves one weight.
//
// It throws for what the screen checks first: a day that is not one, a weight
// out of bounds.
export async function noteWeight(database: LocalDatabase, weight: NewWeight): Promise<WeightResult> {
  checked(weight.day, weight.kilograms);
  const at = weight.at ?? new Date().toISOString();

  return database.inOneTransaction(async (transaction): Promise<WeightResult> => {
    const stillTheirs =
      (await belongsTo(transaction, weight.userId)) &&
      (await transaction.first("select 1 as member from farm_members where farm_id = ? and user_id = ? and deleted_at is null", [
        weight.farmId,
        weight.userId,
      ])) !== null;
    if (!stillTheirs) {
      return { ok: false, error: "notHere" };
    }
    const animal = await transaction.first<{ birth_date: string | null }>("select birth_date from sheep where id = ? and farm_id = ? and deleted_at is null", [
      weight.sheepId,
      weight.farmId,
    ]);
    if (!animal) {
      return { ok: false, error: "notHere" };
    }
    // Days written this way compare as texts.
    if (animal.birth_date !== null && weight.day < animal.birth_date) {
      return { ok: false, error: "dayBeforeBirth" };
    }
    const sameDay = await transaction.first<{ id: string }>(
      "select id from sheep_weight_records where sheep_id = ? and measured_on = ? and deleted_at is null and local_state <> 'refused' order by created_at desc, id desc limit 1",
      [weight.sheepId, weight.day],
    );
    if (sameDay) {
      await changeRowIn(transaction, "sheep_weight_records", { id: sameDay.id }, { weight_kg: weight.kilograms });
      return { ok: true, replaced: true };
    }
    await addRow(transaction, "sheep_weight_records", {
      id: weight.id,
      farm_id: weight.farmId,
      sheep_id: weight.sheepId,
      measured_on: weight.day,
      weight_kg: weight.kilograms,
      notes: null,
      created_at: at,
      deleted_at: null,
    });
    return { ok: true, replaced: false };
  });
}

// Corrects a weight that was noted: its kilograms, its day, or both. A weight
// the server refused gets another try with its new values. With `opened`, the
// weight as the form showed it, what the person left as it was is not written
// (see ownAnswers).
export async function correctWeight(
  database: LocalDatabase,
  farmId: string,
  weightId: string,
  { opened, ...entry }: { day: string; kilograms: number; opened?: Pick<WeightEntry, "day" | "kilograms"> },
): Promise<WeightResult> {
  checked(entry.day, entry.kilograms);

  return database.inOneTransaction(async (transaction): Promise<WeightResult> => {
    const found = await transaction.first<{ sheep_id: string; birth_date: string | null; measured_on: string; weight_kg: number }>(
      `select w.sheep_id, s.birth_date, w.measured_on, w.weight_kg from sheep_weight_records w join sheep s on s.id = w.sheep_id
       where w.id = ? and w.farm_id = ? and w.deleted_at is null`,
      [weightId, farmId],
    );
    if (!found) {
      return { ok: false, error: "notHere" };
    }
    const mine = ownAnswers(found, opened && { measured_on: opened.day, weight_kg: opened.kilograms }, { measured_on: entry.day, weight_kg: entry.kilograms });
    if (mine === null) {
      return { ok: false, error: "changed" };
    }
    const day = mine.measured_on ?? found.measured_on;
    if (found.birth_date !== null && day < found.birth_date) {
      return { ok: false, error: "dayBeforeBirth" };
    }
    // A weight the server refused has no day of the animal: only an accepted one, or one that may be, takes it.
    const otherThatDay = await transaction.first(
      `select 1 as found from ${acceptedWeights} w where w.sheep_id = ? and w.measured_on = ? and w.deleted_at is null and w.id <> ? limit 1`,
      [found.sheep_id, day, weightId],
    );
    if (otherThatDay) {
      return { ok: false, error: "dayTaken" };
    }
    return (await changeRowIn(transaction, "sheep_weight_records", { id: weightId }, mine)) ? { ok: true, replaced: false } : { ok: false, error: "notHere" };
  });
}

// Removes a weight that was noted by mistake. It leaves the animal on this
// phone at once, and on the others when the sync has sent it: the server keeps
// the row, marked as deleted. One this phone made and has not sent yet goes
// the same way: its sending may be on its way (see removeSheep).
export async function removeWeight(
  database: LocalDatabase,
  farmId: string,
  weightId: string,
  // The moment by the phone's clock.
  at: string = new Date().toISOString(),
): Promise<WeightResult> {
  if ((await database.first("select 1 as found from sheep_weight_records where id = ? and farm_id = ? and deleted_at is null", [weightId, farmId])) === null) {
    return { ok: false, error: "notHere" };
  }
  return (await changeRow(database, "sheep_weight_records", { id: weightId }, { deleted_at: at }))
    ? { ok: true, replaced: false }
    : { ok: false, error: "notHere" };
}

// What a press noted: the weight of an animal on a day, and the one it had that day before, if any.
export type NotedWeight = WeightEntry & { replaced: number | null };

// Takes back a weight that was just noted: it goes, or the animal has the one again that it
// had that day. Only as long as it is the one that was noted: a weight that somebody has
// corrected since is not taken away with their correction.
export async function takeBackWeight(
  database: LocalDatabase,
  farmId: string,
  { id, sheepId, day, kilograms, replaced }: NotedWeight,
  // The moment by the phone's clock.
  at: string = new Date().toISOString(),
): Promise<WeightResult> {
  return database.inOneTransaction(async (transaction): Promise<WeightResult> => {
    const of = replaced === null ? { that: "id = ?", values: [id] } : { that: "sheep_id = ? and measured_on = ?", values: [sheepId, day] };
    const row = await transaction.first<{ id: string; measured_on: string; weight_kg: number; updated_at: string | null; local_state: string }>(
      `select id, measured_on, weight_kg, updated_at, local_state from sheep_weight_records
       where ${of.that} and farm_id = ? and deleted_at is null order by created_at desc, id desc limit 1`,
      [...of.values, farmId],
    );
    if (!row) {
      return { ok: false, error: "notHere" };
    }
    if (row.measured_on !== day || row.weight_kg !== kilograms) {
      return { ok: false, error: "changed" };
    }
    // What the farm would not take has nothing to be taken back there.
    if (row.local_state === "refused") {
      await dropChangesIn(transaction, "sheep_weight_records", { id: row.id });
    } else if (replaced === null) {
      await takeBackRowIn(transaction, "sheep_weight_records", row.id, { said: ["measured_on", "weight_kg", "notes"], at });
    } else {
      await changeRowIn(transaction, "sheep_weight_records", { id: row.id }, { weight_kg: replaced });
    }
    return { ok: true, replaced: replaced !== null };
  });
}

// Gives up what the server has not accepted about a weight: it is again as the
// server has it, and one the server never had leaves the phone. False when
// the phone has no such weight.
export const undoWeightChange = (database: LocalDatabase, weightId: string) => dropChanges(database, "sheep_weight_records", { id: weightId });
