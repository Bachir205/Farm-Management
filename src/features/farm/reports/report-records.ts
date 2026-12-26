// What the reports say of a farm, read from the phone's own database: its money
// of a month or of a year, its flock with what happened in a month, and one of
// its sheep. Everything is worked out by what the screens use, so that a report
// says what they say. The flock and the page of one sheep hold no amount of
// money, on the owner's phone either: they are made to be given away. Like every
// "...-records.ts" file, this one is run by the tests in Node on a real SQLite:
// it imports types with "import type", and values from files named by their
// path with the ".ts" at the end.
import type { LocalDatabase } from "@/lib/db/local-database";

import { dayAfter } from "../../../lib/calendar-date.ts";
import { carryingOf, readMatings, readMatingsOf } from "../../sheep/breeding-records.ts";
import { readFamily, type Family } from "../../sheep/family-records.ts";
import {
  careKey,
  disputedWithdrawal,
  latestOfEachCare,
  readHealth,
  readHealthOfAll,
  standingCare,
  withdrawalOf,
  type HealthKind,
  type HealthRecord,
} from "../../sheep/health-records.ts";
import {
  acceptedWeights,
  compareTags,
  countFlock,
  readFlock,
  readSheepProfile,
  type FlockAnimal,
  type FlockFilter,
  type SheepProfile,
  type SheepSex,
} from "../../sheep/sheep-records.ts";
import { readTaskEntry, readTasks } from "../../tasks/task-records.ts";
import {
  allDays,
  byMonth,
  daysOf,
  debtsOf,
  firstMonthOf,
  isYear,
  monthOf,
  readMissing,
  readMoney,
  readSales,
  totalsOf,
  type Debt,
  type Missing,
  type MoneyLine,
  type MonthTotals,
  type Totals,
} from "../finance/finance-records.ts";

// --- The money ------------------------------------------------------------------------

export type MoneyReport = {
  // A month, written "2026-12", or a year, "2026".
  period: string;
  // Every line of these days, the first day first.
  lines: MoneyLine[];
  totals: Totals;
  // Of a year, its months, from the first one the farm had any money in. None for a month.
  months: MonthTotals[];
  // Who still owes something today, whatever the period.
  debts: Debt[];
  // What keeps the result from being whole.
  missing: Missing[];
  // The first month the farm had any money in.
  first: string;
};

export async function readMoneyReport(database: LocalDatabase, farmId: string, period: string, today: string): Promise<MoneyReport> {
  const days = daysOf(period);
  const all = await readMoney(database, farmId, allDays);
  const lines = all.filter((line) => line.day >= days.from && line.day < days.to).reverse();
  const first = firstMonthOf(all, today);
  // A phone with a wrong clock may have noted something for a month to come: it is in the total, and so is its month.
  const lastLine = monthOf(lines.at(-1)?.day ?? today);
  const last = lastLine > monthOf(today) ? lastLine : monthOf(today);
  return {
    period,
    lines,
    totals: totalsOf(lines),
    months: isYear(period)
      ? byMonth(lines, Number(period), last)
          .filter(({ month }) => month >= first)
          .reverse()
      : [],
    debts: debtsOf((await readSales(database, farmId)).sales),
    missing: await readMissing(database, farmId, days),
    first,
  };
}

// --- What both the flock and one sheep say of a health card ------------------------------

// An animal as the reports name it.
export type Named = Pick<FlockAnimal, "id" | "tag" | "name">;
const nameOf = ({ id, tag, name }: Named): Named => ({ id, tag, name });

// An animal that must not be sold: until when, and whether two different days
// were noted for one treatment, which holds it back until someone has checked.
export type Hold = { until: string | null; toCheck: boolean };

function holdOf(records: readonly HealthRecord[], today: string): Hold | null {
  const until = withdrawalOf(records, today)?.until ?? null;
  const toCheck = standingCare(records).some(disputedWithdrawal);
  return until !== null || toCheck ? { until, toCheck } : null;
}

// One thing done for an animal, as the farm goes by it.
export type CareLine = {
  day: string;
  kind: HealthKind;
  title: string;
  // The day the next one is due, unless it was given again since.
  next: string | null;
  // Until when the animal was not to be sold.
  until: string | null;
  notes: string | null;
  // Someone still has to say what was given, or when.
  toCheck: boolean;
};

// The events of an animal, the latest first. One that the farm took back while
// this phone corrected it is no care that was given.
function careOf(records: readonly HealthRecord[]): CareLine[] {
  const latest = new Set(latestOfEachCare(records).map((record) => record.id));
  return standingCare(records)
    .filter((record) => !record.farmRemoved)
    .map((record) => ({
      day: record.day,
      kind: record.kind,
      title: record.title.trim(),
      next: latest.has(record.id) ? record.nextDueOn : null,
      until: record.withdrawalUntil,
      notes: record.notes,
      toCheck: record.review !== undefined,
    }));
}

// --- The flock ------------------------------------------------------------------------

// The tables this report depends on: read it again when one of them changes.
export const flockReportTables = ["sheep", "sheep_weight_records", "sheep_health_records", "sheep_matings", "farm_tasks", "farm_task_animals"] as const;

// How many days ahead the care to come is listed.
export const daysAhead = 90;

// One animal of the flock, as it is today.
export type FlockLine = Named & {
  sex: SheepSex;
  birthDay: string | null;
  breed: string | null;
  weight: { kilograms: number; day: string } | null;
  // The day a ewe that carries is expected to lamb.
  lambing: string | null;
  hold: Hold | null;
};

// An animal that came into the flock or left it. What it was bought or sold for is said nowhere here.
export type FlockEvent = {
  what: "born" | "bought" | "sold" | "dead";
  day: string;
  sheep: Named;
  sex: SheepSex;
  birthDay: string | null;
  // Of a birth.
  dam: Named | null;
  sire: Named | null;
};

// Care that is due: what a health card says comes next, or a task that plans some.
export type CareToCome = {
  day: string;
  // Null for a task of health that names no care: its title says it all.
  kind: HealthKind | null;
  title: string;
  // The animals it is for. None for a task that names none.
  sheep: Named[];
};

export type FlockReport = {
  month: string;
  // The animals that are alive, by tag number.
  flock: FlockLine[];
  counts: Pick<Record<FlockFilter, number>, "all" | "ewes" | "rams" | "lambs" | "pregnant">;
  // What happened in the month, the first day first.
  events: FlockEvent[];
  stillborn: number;
  care: (CareLine & { sheep: Named })[];
  // From today on, with what is late.
  toCome: CareToCome[];
  // The first month in which anything happened.
  first: string;
};

export async function readFlockReport(database: LocalDatabase, farmId: string, month: string, today: string): Promise<FlockReport> {
  const animals = (await readFlock(database, farmId)).sort((one, other) => compareTags(one.tag, other.tag));
  const byId = new Map(animals.map((animal) => [animal.id, animal]));
  const more = new Map(
    (
      await database.all<{ id: string; breed: string | null; purchase_date: string | null; sire_id: string | null; dam_id: string | null }>(
        "select id, breed, purchase_date, sire_id, dam_id from sheep where farm_id = ?",
        [farmId],
      )
    ).map((row) => [row.id, row]),
  );
  // In the order of the weighings: the last one of an animal takes the place of those before.
  const weights = new Map(
    (
      await database.all<{ sheep_id: string; weight_kg: number; measured_on: string }>(
        `select sheep_id, weight_kg, measured_on from ${acceptedWeights} where farm_id = ? and deleted_at is null order by measured_on, created_at, id`,
        [farmId],
      )
    ).map((row) => [row.sheep_id, { kilograms: row.weight_kg, day: row.measured_on }]),
  );
  const health = await readHealthOfAll(database, farmId);
  const matings = await readMatings(database, farmId);
  const alive = animals.filter((animal) => animal.status === "alive");
  const lambings = new Map(
    alive
      .filter((animal) => animal.sex === "female")
      .flatMap((animal) => {
        const carrying = carryingOf(matings, animal.id);
        return carrying ? [[animal.id, carrying.expectedOn] as const] : [];
      }),
  );

  const everything = animals.flatMap((animal): FlockEvent[] => {
    const { purchase_date: boughtOn = null, dam_id: damId = null, sire_id: sireId = null } = more.get(animal.id) ?? {};
    const parent = (id: string | null) => {
      const found = id === null ? undefined : byId.get(id);
      return found ? nameOf(found) : null;
    };
    const event = (what: FlockEvent["what"], day: string | null): FlockEvent[] =>
      day === null ? [] : [{ what, day, sheep: nameOf(animal), sex: animal.sex, birthDay: animal.birthDay, dam: null, sire: null }];
    return [
      // One that was bought was born somewhere else.
      ...(boughtOn === null
        ? event("born", animal.birthDay).map((birth) => ({ ...birth, dam: parent(damId), sire: parent(sireId) }))
        : event("bought", boughtOn)),
      ...(animal.status === "alive" ? [] : event(animal.status, animal.leftOn)),
    ];
  });
  const cared = animals.flatMap((animal) => careOf(health.get(animal.id) ?? []).map((line) => ({ ...line, sheep: nameOf(animal) })));
  const lambed = matings.filter((mating) => mating.status === "lambed" && mating.lambedOn !== null && !mating.refused?.removal);
  const inMonth = <Dated extends { day: string }>(all: readonly Dated[]) =>
    all.filter((one) => monthOf(one.day) === month).sort((one, other) => one.day.localeCompare(other.day));
  const firstDay = [...everything, ...cared].reduce((first, { day }) => (day < first ? day : first), today);

  return {
    month,
    flock: alive.map((animal) => ({
      ...nameOf(animal),
      sex: animal.sex,
      birthDay: animal.birthDay,
      breed: more.get(animal.id)?.breed ?? null,
      weight: weights.get(animal.id) ?? null,
      lambing: lambings.get(animal.id) ?? null,
      hold: holdOf(health.get(animal.id) ?? [], today),
    })),
    counts: countFlock(animals, today, Object.fromEntries([...lambings.keys()].map((id) => [id, true as const]))),
    events: inMonth(everything),
    stillborn: lambed.filter((mating) => monthOf(mating.lambedOn ?? "") === month).reduce((sum, mating) => sum + mating.stillborn, 0),
    care: inMonth(cared),
    toCome: await readCareToCome(database, farmId, alive, health, today),
    first: monthOf(firstDay),
  };
}

// The care that is late or due in the days ahead, the first day first: what the
// health cards of the living say comes next, and what the farm has planned as a task.
async function readCareToCome(
  database: LocalDatabase,
  farmId: string,
  alive: readonly FlockAnimal[],
  health: ReadonlyMap<string, HealthRecord[]>,
  today: string,
): Promise<CareToCome[]> {
  const last = dayAfter(today, daysAhead) ?? today;
  const found = new Map<string, CareToCome>();
  // The same care on the same day is one line, whether a card or a task asks for it.
  const add = (one: CareToCome) => {
    const key = `${one.day}\n${one.kind === null ? one.title : careKey({ kind: one.kind, title: one.title })}`;
    const known = found.get(key);
    const sheep = new Map([...(known?.sheep ?? []), ...one.sheep].map((animal) => [animal.id, animal]));
    found.set(key, { ...(known ?? one), sheep: [...sheep.values()].sort((first, second) => compareTags(first.tag, second.tag)) });
  };
  for (const animal of alive) {
    for (const { nextDueOn, kind, title } of latestOfEachCare(health.get(animal.id) ?? [])) {
      if (nextDueOn !== null && nextDueOn <= last) {
        add({ day: nextDueOn, kind, title: title.trim(), sheep: [nameOf(animal)] });
      }
    }
  }
  for (const task of await readTasks(database, farmId)) {
    const isCare = task.species !== "poultry" && (task.kind === "health" || task.health !== null);
    if (!isCare || task.completedAt !== null || task.refused !== null || task.dueOn > last) {
      continue;
    }
    const list = task.animals.total === 0 ? [] : ((await readTaskEntry(database, farmId, task.id))?.list ?? []);
    add({
      day: task.dueOn,
      kind: task.health?.kind ?? null,
      title: (task.health?.title ?? task.title).trim(),
      sheep: list.filter((animal) => animal.doneAt === null).map((animal) => ({ id: animal.sheepId, tag: animal.tag, name: animal.name })),
    });
  }
  return [...found.values()].sort((one, other) => one.day.localeCompare(other.day) || one.title.localeCompare(other.title));
}

// --- One sheep --------------------------------------------------------------------------

export const sheepReportTables = ["sheep", "sheep_weight_records", "sheep_health_records", "sheep_matings"] as const;

// Whom the page is for. A buyer is shown the vaccines. The vet is shown every
// care, with its notes, and what is due next.
export type Reader = "buyer" | "vet";

export type SheepReport = Pick<
  SheepProfile,
  "id" | "tag" | "name" | "sex" | "breed" | "birthDay" | "status" | "leftOn" | "colors" | "traits" | "heightCm" | "bodyLengthCm" | "widthCm" | "weights"
> & {
  photoPath: string | null;
  // Its parents and its grandparents, by their place in the tree (see readFamily).
  ancestors: Family["ancestors"];
  care: CareLine[];
  hold: Hold | null;
  lambing: string | null;
};

// Null when the farm has no such animal on this phone. Nothing of what it cost
// or was sold for is taken from the profile, nor the notes kept of it: they are the farm's own.
export async function readSheepReport(database: LocalDatabase, farmId: string, sheepId: string, today: string): Promise<SheepReport | null> {
  const profile = await readSheepProfile(database, farmId, sheepId);
  if (!profile) {
    return null;
  }
  const { id, tag, name, sex, breed, birthDay, status, leftOn, colors, traits, heightCm, bodyLengthCm, widthCm, weights } = profile;
  const records = await readHealth(database, farmId, sheepId);
  const carrying = sex === "female" && status === "alive" ? carryingOf(await readMatingsOf(database, farmId, sheepId), sheepId) : null;
  return {
    ...{ id, tag, name, sex, breed, birthDay, status, leftOn, colors, traits, heightCm, bodyLengthCm, widthCm, weights },
    photoPath: profile.photoPath ?? null,
    ancestors: (await readFamily(database, farmId, sheepId))?.ancestors ?? {},
    // Nothing comes next for an animal that died.
    care: careOf(records).map((line) => (status === "dead" ? { ...line, next: null } : line)),
    hold: holdOf(records, today),
    lambing: carrying?.expectedOn ?? null,
  };
}
