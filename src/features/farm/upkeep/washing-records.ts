// The washing of the sheep: which of them are washed for the time that is under
// way, when it is over and when the next one is due, and the washes of one
// sheep, with whoever did them. And what a person notes there: sheep ticked one
// by one or all together, a washing of another day, a sheep washed by itself.
//
// Three things are written down, and nothing else: the washing itself, an entry
// of the upkeep (see upkeep-records.ts); a wash, which is one sheep on one day;
// and that the washing was over on a day, a record `done` of the entry. The next
// one is counted from the last day it was over. Which washes belong to which
// time is worked out from their days, so that two people who each wash a part
// of the flock without a connection have nothing to settle: what they noted adds
// up. The server counts in the same way for the morning summary (0024_washing.sql).
//
// Like every "...-records.ts" file, this one is run by the tests in Node on a
// real SQLite: it imports types with "import type", and values from files named
// by their path with the ".ts" at the end.
import type { DatabaseCalls, LocalDatabase } from "@/lib/db/local-database";

import { dayAfter, daysBetween } from "../../../lib/calendar-date.ts";
import { belongsTo } from "../../../lib/db/account.ts";
import { farmsRows } from "../../../lib/sync/farms-rows.ts";
import { addRow, changeRowIn, dropChanges, ownAnswers, tryAgainIn } from "../../../lib/sync/local-changes.ts";
import { isMadeHere, readChanges } from "../../../lib/sync/rows.ts";
import { momentInOrderSql } from "../../../lib/sync/server-time.ts";
import { syncedTables } from "../../../lib/sync/tables.ts";
import { isBornBy, isUnborn, readLaterBirth } from "../../sheep/birth-day.ts";
import { compareTags, groupOf, stageOf, type SheepSex } from "../../sheep/sheep-records.ts";
import {
  asTheFarmHas,
  byUrgency,
  checkedDay,
  checkedNotes,
  doneListDays,
  notedRecords,
  pickedSheep,
  readItems,
  stillTheirs,
  washingNameOf,
  type FarmsVersion,
  type FlockGroup,
  type RefusedUpkeep,
  type Upkeep,
} from "./upkeep-records.ts";

// The tables the washing depends on: read it again when one of them changes.
export const washingTables = ["sheep", "upkeep_items", "upkeep_item_animals", "sheep_washes", "upkeep_records"] as const;

// How many of the last times the history of a washing lists, and how many are read for that.
export const timesListed = 20;
const timesRead = 30;
// How many times before a day are read with it. The one before is what the day
// is measured from; and two words close to each other can be one time.
const timesBefore = 3;

// --- Which time a day belongs to -------------------------------------------------------------

// The time a wash of that day is for: the day that time was over, or null for
// the one that is under way or to come. `over` are the days it was over, the
// first first. A wash after the last of them is for the next time, unless it is
// nearer to the last one: then a sheep was late for it. A washing to do once has
// one time.
export function timeOf(day: string, over: readonly string[], everyDays: number | null): string | null {
  if (over.includes(day)) {
    return day;
  }
  const before = over.filter((one) => one < day).at(-1);
  const after = over.find((one) => one > day) ?? null;
  return before !== undefined && isLateFor(before, day, everyDays) ? before : after;
}

// Whether a day after the one a washing was over is nearer to it than to the next one.
const isLateFor = (over: string, day: string, everyDays: number | null) => everyDays === null || (daysBetween(over, day) ?? 0) * 2 < everyDays;

// --- Reading ---------------------------------------------------------------------------------

// Whoever washed a sheep, by their account. Null in its place when nobody knows.
type Person = string;

type WashRow = { id: string; item_id: string | null; sheep_id: string; washed_on: string; done_by: Person | null; created_at: string };

const washColumns = "id, item_id, sheep_id, washed_on, done_by, created_at";

type AnimalRow = { id: string; tag_number: string; name: string | null; sex: string; birth_date: string | null; in_flock: number };

// One washing with all its days are worked out from.
type Plan = {
  item: Upkeep;
  // The days it was over, one for each time, the first first.
  over: string[];
  // The days someone said so, by the time they belong to (see timesOf).
  said: Map<string, string[]>;
  // The washes for it, the first first.
  washes: WashRow[];
  // The sheep it is for on this day.
  sheep: AnimalRow[];
};

// The times of a washing, from the days someone said that it was over. Two
// people can say so of one time, a day or two apart: one without the last sheep,
// the other with her. Then the sheep that were washed before the first word were
// not washed again before the second. That is the last day of one washing, not a
// second one of a sheep or two. Where all of them were washed again, it was one more.
function timesOf(said: readonly string[], washes: readonly WashRow[], sheep: readonly AnimalRow[], everyDays: number | null): Map<string, string[]> {
  const stillHere = new Set(sheep.map((animal) => animal.id));
  const times = new Map<string, string[]>();
  for (const day of said) {
    const before = [...times.keys()].at(-1);
    let days = [day];
    if (before !== undefined && isLateFor(before, day, everyDays)) {
      const over = [...times.keys(), day];
      const washedFor = (time: string) => washes.filter((wash) => timeOf(wash.washed_on, over, everyDays) === time).map((wash) => wash.sheep_id);
      const again = new Set(washedFor(day));
      if (everyDays === null || washedFor(before).some((id) => stillHere.has(id) && !again.has(id))) {
        days = [...(times.get(before) ?? []), day];
        times.delete(before);
      }
    }
    times.set(day, days);
  }
  return times;
}

// The sheep that are washed, those that are picked for it and the flock count as
// the farm has them: what the server refused of them waits to be put right first.
const washRows = farmsRows("sheep_washes", { table: "upkeep_items", by: "item_id" });
const pickRows = farmsRows("upkeep_item_animals", { table: "upkeep_items", by: "item_id" });
const animalSelect = `select id, tag_number, name, sex, birth_date, status = 'alive' as in_flock
  from ${farmsRows("sheep")} where farm_id = ? and deleted_at is null`;

const sexOf = (sex: string): SheepSex => (sex === "male" ? "male" : "female");
const isLiving = (animal: AnimalRow) => animal.in_flock === 1;

// Of a farm that has washed for years, what a list or a tick needs is read, and
// not all of it: the times from the day `from` on, with a few before them. Null
// for the history, which has the last ones.
function firstTimeRead(said: readonly string[], from: string | null): number {
  if (from === null) {
    return Math.max(0, said.length - timesRead);
  }
  const next = said.findIndex((day) => day >= from);
  return Math.max(0, (next < 0 ? said.length : next) - timesBefore);
}

async function plansOf(calls: DatabaseCalls, items: readonly Upkeep[], animals: readonly AnimalRow[], today: string, from: string | null): Promise<Plan[]> {
  const plans: Plan[] = [];
  for (const item of items) {
    const group = item.flockGroup ?? "all";
    const picked = group === "picked" ? new Set(await pickedSheep(calls, item.id, pickRows)) : null;
    const isOneOfThem = (animal: AnimalRow) =>
      picked ? picked.has(animal.id) : group === "all" || groupOf(stageOf({ sex: sexOf(animal.sex), birthDay: animal.birth_date }, today).stage) === group;
    const records = await calls.all<{ done_on: string }>(
      `select distinct done_on from ${notedRecords} where item_id = ? and kind = 'done' and deleted_at is null order by done_on`,
      [item.id],
    );
    const all = records.map((record) => record.done_on);
    const first = firstTimeRead(all, from);
    const last = all.slice(first);
    const washes = await calls.all<WashRow>(
      `select ${washColumns} from ${washRows}
       where item_id = ? and deleted_at is null and washed_on >= ? order by washed_on, ${momentInOrderSql("created_at")}, id`,
      [item.id, first > 0 ? (last[0] ?? "") : ""],
    );
    const sheep = animals.filter((animal) => isLiving(animal) && isOneOfThem(animal));
    const said = timesOf(last, washes, sheep, item.everyDays);
    plans.push({ item, over: [...said.keys()], said, washes, sheep });
  }
  return plans;
}

// Whether a wash counts for one time. It is worth the days between two times:
// where a washing was left half done for so long, the sheep that were washed are
// to wash again with the others.
function countsFor({ item, over }: Pick<Plan, "item" | "over">, wash: WashRow, time: string | null, today: string): boolean {
  const { everyDays } = item;
  return timeOf(wash.washed_on, over, everyDays) === time && (everyDays === null || (daysBetween(wash.washed_on, time ?? today) ?? 0) < everyDays);
}

// The washes that count for one time, the last of each sheep.
const washesFor = (plan: Pick<Plan, "item" | "over" | "washes">, time: string | null, today: string): Map<string, WashRow> =>
  new Map(plan.washes.filter((wash) => countsFor(plan, wash, time, today)).map((wash) => [wash.sheep_id, wash]));

const lastDayOf = (washes: Map<string, WashRow>): string | null =>
  [...washes.values()].reduce<string | null>((last, wash) => (last === null || wash.washed_on > last ? wash.washed_on : last), null);
const leftToWash = (plan: Plan, washes: Map<string, WashRow>) => plan.sheep.filter((animal) => !washes.has(animal.id));

// The day a washing ended that nobody has written down as over: the last wash,
// once no sheep is left. Two people each washed a part of the flock, or the last
// one was sold (see closeWashed). Null as long as a sheep is left, or none was washed.
function endOf(plan: Plan, today: string): string | null {
  const underWay = washesFor(plan, null, today);
  return leftToWash(plan, underWay).length === 0 ? lastDayOf(underWay) : null;
}

// Where a washing stands on `today`.
type Standing = {
  // The days it was over, with one that only this phone has worked out.
  over: string[];
  dueOn: string | null;
  // The time that shows: the day it was over, as long as the day is nearer to it than to the next one, or null for that one.
  time: string | null;
  washes: Map<string, WashRow>;
};

function standingOf(plan: Plan, today: string): Standing {
  const { everyDays, firstDueOn } = plan.item;
  const end = endOf(plan, today);
  const over = end === null ? plan.over : [...plan.over, end];
  const last = over.at(-1) ?? null;
  // Without a sheep to wash it is never due.
  const dueOn = plan.sheep.length === 0 ? null : last === null ? firstDueOn : everyDays === null ? null : dayAfter(last, everyDays);
  const time = timeOf(today, over, everyDays);
  return { over, dueOn, time, washes: washesFor({ ...plan, over }, time, today) };
}

// Who shows: the sheep it is for, and those that were washed for it and that it
// is no longer for, sold since or of another group by now. Of a washing that was
// to do once and is over, only those that were washed.
function shownOf(plan: Plan, standing: Standing, animals: readonly AnimalRow[]): AnimalRow[] {
  const isPast = standing.time !== null && plan.item.everyDays === null;
  const isFor = new Set(isPast ? [] : plan.sheep.map((animal) => animal.id));
  return animals.filter((animal) => isFor.has(animal.id) || standing.washes.has(animal.id));
}

// A washing in a list: an entry of the upkeep, due by what was washed.
export type Washing = Upkeep & {
  // The name it was given. Null for one that is called by its sheep.
  ownName: string | null;
  // How many sheep it is for on this day.
  sheep: number;
  // The time that shows: the day it was over, or null while it is under way or to come, and how many sheep are washed of how many.
  time: string | null;
  washed: number;
  total: number;
  // The accounts of those who washed for it. None when nobody knows.
  people: Person[];
};

const peopleOf = (washes: Iterable<{ done_by: Person | null }>): Person[] => [
  ...new Set([...washes].map((wash) => wash.done_by).filter((person) => person !== null)),
];

function washingOf(plan: Plan, standing: Standing, animals: readonly AnimalRow[], today: string): Washing {
  const shown = shownOf(plan, standing, animals);
  return {
    ...plan.item,
    lastDoneOn: standing.over.at(-1) ?? null,
    dueOn: standing.dueOn,
    daysLeft: standing.dueOn === null ? null : daysBetween(today, standing.dueOn),
    ownName: washingNameOf(plan.item.name),
    sheep: plan.sheep.length,
    time: standing.time,
    washed: shown.filter((animal) => standing.washes.has(animal.id)).length,
    total: shown.length,
    people: peopleOf(standing.washes.values()),
  };
}

// `farms` for what the farm goes by: a washing whose correction was refused is then
// the one the farm has, and not what this person said of it.
async function readPlans(
  calls: DatabaseCalls,
  farmId: string,
  today: string,
  { itemId, from, farms = false }: { itemId?: string; from: string | null; farms?: boolean },
): Promise<{ plans: Plan[]; animals: AnimalRow[] }> {
  const all = await readItems(calls, farmId, today, "washing");
  const items = (farms ? asTheFarmHas(all) : all).filter((item) => itemId === undefined || item.id === itemId);
  if (items.length === 0) {
    return { plans: [], animals: [] };
  }
  const animals = await calls.all<AnimalRow>(animalSelect, [farmId]);
  return { plans: await plansOf(calls, items, animals, today, from), animals };
}

// The washings of the farm as they stand on `today`, what asks for someone first.
export async function readWashings(calls: DatabaseCalls, farmId: string, today: string): Promise<Washing[]> {
  const { plans, animals } = await readPlans(calls, farmId, today, { from: today });
  return plans.map((plan) => washingOf(plan, standingOf(plan, today), animals, today)).sort(byUrgency);
}

// A washing that was to do once and is over: there is no next time.
export const isOver = (washing: Washing) => washing.everyDays === null && washing.lastDoneOn !== null;

// One sheep of the list of a washing.
export type WashingAnimal = {
  sheepId: string;
  tag: string;
  name: string | null;
  sex: SheepSex;
  birthDay: string | null;
  // The wash that counts for the time that shows, with whoever did it. Null while the sheep is to wash.
  wash: { day: string; by: Person | null } | null;
};

// One of the last times it was over: how many sheep were washed for it and by whom, and what was said of it.
export type WashingTime = { day: string; sheep: number; people: Person[]; notes: string | null };

export type WashingEntry = Washing & {
  list: WashingAnimal[];
  // The latest first.
  times: WashingTime[];
  // The sheep that are picked for it, for its form.
  picked: string[];
  // The records of its history that the server refused: "it was over on this day" (see UpkeepEntry).
  refusedTimes: { id: string; day: string; refused: RefusedUpkeep }[];
};

// One washing with its sheep and, unless they are not asked for, its last
// times. Null when the farm has no such washing (any more).
export async function readWashing(
  database: LocalDatabase,
  farmId: string,
  itemId: string,
  today: string,
  { withTimes = true }: { withTimes?: boolean } = {},
): Promise<WashingEntry | null> {
  const { plans, animals } = await readPlans(database, farmId, today, { itemId, from: withTimes ? null : today });
  const plan = plans.at(0);
  if (!plan) {
    return null;
  }
  const standing = standingOf(plan, today);
  const records = await database.all<{
    id: string;
    done_on: string;
    notes: string | null;
    updated_at: string | null;
    deleted_at: string | null;
    local_state: string;
  }>(
    `select id, done_on, notes, updated_at, deleted_at, local_state from upkeep_records
     where item_id = ? and kind = 'done' and (deleted_at is null or local_state = 'refused') order by done_on desc, created_at desc, id desc`,
    [itemId],
  );
  const times = (withTimes ? plan.over : [])
    .slice(-timesListed)
    .reverse()
    .map((day): WashingTime => {
      const washes = washesFor(plan, day, today);
      const days = plan.said.get(day) ?? [day];
      const notes = records.find((record) => days.includes(record.done_on) && record.deleted_at === null && record.notes !== null)?.notes ?? null;
      return { day, sheep: washes.size, people: peopleOf(washes.values()), notes };
    });
  const list = shownOf(plan, standing, animals)
    .map((animal): WashingAnimal => {
      const wash = standing.washes.get(animal.id);
      return {
        sheepId: animal.id,
        tag: animal.tag_number,
        name: animal.name,
        sex: sexOf(animal.sex),
        birthDay: animal.birth_date,
        wash: wash ? { day: wash.washed_on, by: wash.done_by } : null,
      };
    })
    .sort((first, second) => compareTags(first.tag, second.tag));
  return {
    ...washingOf(plan, standing, animals, today),
    list,
    times,
    picked: await pickedSheep(database, itemId),
    refusedTimes: records
      .filter((record) => record.local_state === "refused")
      .map((record) => ({
        id: record.id,
        day: record.done_on,
        refused: { isNew: isMadeHere(syncedTables.upkeep_records, record), removal: record.deleted_at !== null },
      })),
  };
}

// --- What the Tasks tab takes from here ------------------------------------------------------

// What a washing is called: its own name, or its sheep.
export type WashingName = Pick<Washing, "ownName" | "sheep"> & { group: FlockGroup };
export const nameOf = (washing: Washing): WashingName => ({ ownName: washing.ownName, sheep: washing.sheep, group: washing.flockGroup ?? "all" });

// A washing on the day it is due, with how far it is.
export type WashingDue = WashingName & {
  itemId: string;
  everyDays: number | null;
  washed: number;
  total: number;
  // It was over today: what is due is the next time.
  doneToday: boolean;
  day: string;
};

// A washing that was over on a day of the last weeks.
export type WashingDone = WashingName & { itemId: string; day: string; at: string; washed: number; people: Person[] };

export async function readWashingBoard(database: LocalDatabase, farmId: string, today: string): Promise<{ due: WashingDue[]; done: WashingDone[] }> {
  const first = dayAfter(today, -doneListDays) ?? today;
  const { plans, animals } = await readPlans(database, farmId, today, { from: first, farms: true });
  const due: WashingDue[] = [];
  const done: WashingDone[] = [];
  for (const plan of plans) {
    const { item } = plan;
    const standing = standingOf(plan, today);
    const washing = washingOf(plan, standing, animals, today);
    if (item.stoppedOn === null && washing.dueOn !== null) {
      // The time that is due, not the last one: that shows on its page for a while.
      const next = washesFor({ ...plan, over: standing.over }, null, today);
      const washed = plan.sheep.filter((animal) => next.has(animal.id)).length;
      due.push({
        ...nameOf(washing),
        itemId: item.id,
        everyDays: item.everyDays,
        washed,
        total: plan.sheep.length,
        doneToday: washing.lastDoneOn === today,
        day: washing.dueOn,
      });
    }
    for (const day of standing.over.filter((one) => one >= first)) {
      const washes = washesFor({ ...plan, over: standing.over }, day, today);
      const noted = await database.first<{ at: string | null }>(
        `select max(created_at) as at from ${notedRecords} where item_id = ? and kind = 'done' and done_on = ? and deleted_at is null`,
        [item.id, day],
      );
      done.push({
        ...nameOf(washing),
        itemId: item.id,
        day,
        at: noted?.at ?? `${day}T12:00:00.000Z`,
        washed: washes.size,
        people: peopleOf(washes.values()),
      });
    }
  }
  return { due, done };
}

// --- The washes of one sheep -----------------------------------------------------------------

export type WashVersion = { day: string; notes: string | null };
export type SheepWash = WashVersion & {
  id: string;
  by: Person | null;
  refused: RefusedUpkeep | null;
  accepted?: FarmsVersion<WashVersion>;
};

export type SheepWashing = {
  // The latest first. Two notes of one day are one wash. One that the server refused stands by itself, to be settled.
  washes: SheepWash[];
  last: SheepWash | null;
  // The next washing this sheep is part of. Null when there is none, and for a sheep that has left the flock.
  next: { day: string; daysLeft: number; everyDays: number | null } | null;
};

type SheepWashRow = {
  id: string;
  washed_on: string;
  notes: string | null;
  done_by: Person | null;
  updated_at: string | null;
  deleted_at: string | null;
  local_state: string;
  local_changes: string | null;
  local_error: string | null;
};
const sheepWashColumns = "id, washed_on, notes, done_by, updated_at, deleted_at, local_state, local_changes, local_error";

function sheepWashOf(row: SheepWashRow): SheepWash {
  const isRefused = row.local_state === "refused";
  const theirs = readChanges(row.local_changes, syncedTables.sheep_washes);
  const farms = isRefused && Object.keys(theirs).length > 0 ? { ...row, ...theirs } : null;
  return {
    id: row.id,
    day: row.washed_on,
    by: row.done_by,
    notes: row.notes,
    refused: isRefused
      ? {
          ...{ isNew: isMadeHere(syncedTables.sheep_washes, row), removal: row.deleted_at !== null },
          ...(isUnborn(row.local_error) ? { unborn: true as const } : {}),
        }
      : null,
    ...(farms && { accepted: farms.deleted_at !== null ? "removed" : { day: farms.washed_on, notes: farms.notes } }),
  };
}

export async function readSheepWashing(database: LocalDatabase, farmId: string, sheepId: string, today: string): Promise<SheepWashing> {
  const rows = await database.all<SheepWashRow>(
    `select ${sheepWashColumns} from sheep_washes
     where sheep_id = ? and farm_id = ? and (deleted_at is null or local_state = 'refused') order by washed_on desc, created_at desc, id desc`,
    [sheepId, farmId],
  );
  const days = new Set<string>();
  const washes = rows.map(sheepWashOf).filter((wash) => {
    if (wash.refused) {
      return true;
    }
    const isFirst = !days.has(wash.day);
    days.add(wash.day);
    return isFirst;
  });
  const { plans } = await readPlans(database, farmId, today, { from: today, farms: true });
  const next = plans
    .filter(({ item, sheep }) => item.stoppedOn === null && sheep.some((animal) => animal.id === sheepId))
    .flatMap((plan) => {
      const { everyDays } = plan.item;
      const { over, dueOn } = standingOf(plan, today);
      const underWay = washesFor({ ...plan, over }, null, today);
      // Washed already, while others of its group are left: its next time is the one after.
      const last = underWay.has(sheepId) ? lastDayOf(underWay) : null;
      const day = last === null ? dueOn : everyDays === null ? null : dayAfter(last, everyDays);
      return day === null ? [] : [{ day, daysLeft: daysBetween(today, day) ?? 0, everyDays }];
    })
    .sort((one, other) => one.day.localeCompare(other.day))
    .at(0);
  return { washes, last: washes.find((wash) => wash.refused === null) ?? null, next: next ?? null };
}

// One wash, for the form that corrects it, with the animal. Null when the farm has no such wash (any more).
export type SheepWashEntry = SheepWash & { sheepId: string };

export async function readSheepWash(database: LocalDatabase, farmId: string, washId: string): Promise<SheepWashEntry | null> {
  const row = await database.first<SheepWashRow & { sheep_id: string }>(
    `select ${sheepWashColumns}, sheep_id from sheep_washes where id = ? and farm_id = ? and (deleted_at is null or local_state = 'refused')`,
    [washId, farmId],
  );
  return row ? { ...sheepWashOf(row), sheepId: row.sheep_id } : null;
}

// --- Writing ---------------------------------------------------------------------------------

// notHere  the phone's database is no longer this person's, they are no longer
//          in this farm, or the phone has no such washing, sheep or wash
// changed  the wash is no longer what the form was opened with
// nobody   there is no sheep to wash
// unborn   a sheep that was washed was born after that day: `tag` and `born` say which, and when
export type WashingResult = { ok: true } | { ok: false; error: "notHere" | "changed" | "nobody" } | { ok: false; error: "unborn"; tag: string; born: string };

const notHere: WashingResult = { ok: false, error: "notHere" };

// The first of these sheep that was not born yet on that day, if there is one.
async function unbornOn(tx: DatabaseCalls, sheepIds: Iterable<string>, day: string): Promise<WashingResult | null> {
  for (const sheepId of sheepIds) {
    const born = await readLaterBirth(tx, sheepId, day);
    if (born !== null) {
      const animal = await tx.first<{ tag_number: string }>("select tag_number from sheep where id = ?", [sheepId]);
      return { ok: false, error: "unborn", tag: animal?.tag_number ?? "", born };
    }
  }
  return null;
}
const earlier = (one: string, other: string) => (one < other ? one : other);

// Who notes it, and what the phone gives to every writing.
export type Hand = {
  farmId: string;
  userId: string;
  // The day the phone is at, in the server's words.
  today: string;
  // An id made on the phone (see newId).
  newId: () => string;
  // The moment by the phone's clock.
  at?: string;
};
const momentOf = (hand: Hand) => hand.at ?? new Date().toISOString();

// One washing as it stands in this transaction, for something that is noted of
// `day`. Null when it is not here for this person.
async function planHere(tx: DatabaseCalls, hand: Hand, itemId: string, day: string = hand.today): Promise<Plan | null> {
  if (!(await stillTheirs(tx, hand.farmId, hand.userId))) {
    return null;
  }
  const plan = (await readPlans(tx, hand.farmId, hand.today, { itemId, from: earlier(day, hand.today) })).plans.at(0);
  return plan && !plan.item.removed ? plan : null;
}

const washRow = (hand: Hand, sheepId: string, itemId: string | null, day: string, notes: string | null) => ({
  id: hand.newId(),
  farm_id: hand.farmId,
  sheep_id: sheepId,
  item_id: itemId,
  washed_on: day,
  notes,
  // The server writes the same: the phone sends nobody's name.
  done_by: hand.userId,
  created_at: momentOf(hand),
  deleted_at: null,
});

const overOn = (tx: DatabaseCalls, hand: Hand, itemId: string, day: string, notes: string | null) =>
  addRow(tx, "upkeep_records", {
    id: hand.newId(),
    farm_id: hand.farmId,
    item_id: itemId,
    kind: "done",
    done_on: day,
    quantity: null,
    notes,
    done_by: hand.userId,
    created_at: momentOf(hand),
    deleted_at: null,
  });

// Writes down that a washing is over, once no sheep is left. True when it was.
async function closeIfOver(tx: DatabaseCalls, hand: Hand, itemId: string, notes: string | null = null): Promise<boolean> {
  const plan = await planHere(tx, hand, itemId);
  const end = plan && endOf(plan, hand.today);
  if (!end) {
    return false;
  }
  await overOn(tx, hand, itemId, end, notes);
  return true;
}

// Notes that these sheep were washed for a washing, on `day`. One that is washed
// for that time already is left as it is: a second press, or what the sync
// brought in the meantime, adds nothing. With the last one the washing is over.
export async function washSheep(database: LocalDatabase, hand: Hand, itemId: string, sheepIds: readonly string[], day: string): Promise<WashingResult> {
  checkedDay(day);
  return database.inOneTransaction(async (tx): Promise<WashingResult> => {
    const plan = await planHere(tx, hand, itemId, day);
    if (!plan) {
      return notHere;
    }
    const washed = washesFor(plan, timeOf(day, plan.over, plan.item.everyDays), hand.today);
    // Nothing is written of an animal that is no longer in the flock: the list of this person was out of date.
    const isFor = new Set(plan.sheep.map((animal) => animal.id));
    const asked = [...new Set(sheepIds)].filter((id) => !washed.has(id));
    if (asked.some((id) => !isFor.has(id))) {
      return notHere;
    }
    const unborn = await unbornOn(tx, asked, day);
    if (unborn) {
      return unborn;
    }
    for (const sheepId of asked) {
      await addRow(tx, "sheep_washes", washRow(hand, sheepId, itemId, day, null));
    }
    await closeIfOver(tx, hand, itemId);
    return { ok: true };
  });
}

// Takes back that a sheep was washed for the time that shows. Where everyone
// was washed, the washing is to do again, with this sheep left. Where the farm
// had said that it was over without some of them, that stands.
export async function unwashSheep(database: LocalDatabase, hand: Hand, itemId: string, sheepId: string): Promise<WashingResult> {
  return database.inOneTransaction(async (tx): Promise<WashingResult> => {
    const plan = await planHere(tx, hand, itemId);
    if (!plan) {
      return notHere;
    }
    // The time that shows can be over by this phone's count alone: nothing says so in the farm yet.
    const shown = standingOf(plan, hand.today).time;
    const time = shown !== null && plan.over.includes(shown) ? shown : null;
    const rows = plan.washes.filter((wash) => wash.sheep_id === sheepId && countsFor(plan, wash, time, hand.today));
    await takeBack(tx, hand, plan, time, rows);
    return { ok: true };
  });
}

// Takes washes of one time back, and with them the word that it was over when
// that was said because everyone was washed, or when nobody is left who was. What
// was said before these were washed was said without them, and stands.
async function takeBack(tx: DatabaseCalls, hand: Hand, plan: Plan, time: string | null, rows: readonly WashRow[]) {
  const before = washesFor(plan, time, hand.today);
  const wasForAll = leftToWash(plan, before).length === 0;
  const taken = new Set(rows.map((row) => row.id));
  for (const { id } of rows) {
    await changeRowIn(tx, "sheep_washes", { id }, { deleted_at: momentOf(hand) });
  }
  if (time === null || rows.length === 0) {
    return;
  }
  const after = washesFor({ ...plan, washes: plan.washes.filter((wash) => !taken.has(wash.id)) }, time, hand.today);
  const isLast = time === plan.over.at(-1);
  if (after.size === 0) {
    await forgetTime(tx, hand, plan, time);
  } else if (isLast && wasForAll && leftToWash(plan, after).length > 0) {
    await forgetTime(tx, hand, plan, time, Math.min(...rows.map((row) => Date.parse(row.created_at))));
  }
}

// Takes back that a washing was over at that time, whoever said it: all that
// was said, or what was said from a moment on.
async function forgetTime(tx: DatabaseCalls, hand: Hand, plan: Plan, time: string, since: number = -Infinity) {
  for (const { id, created_at: said } of await recordsOf(tx, plan, time)) {
    // Moments are written by the phone and by the server: they compare as moments.
    if (Date.parse(said) >= since) {
      await changeRowIn(tx, "upkeep_records", { id }, { deleted_at: momentOf(hand) });
    }
  }
}

// What was said of one time, the last word first.
async function recordsOf(tx: DatabaseCalls, plan: Plan, time: string) {
  const days = plan.said.get(time) ?? [];
  return tx.all<{ id: string; notes: string | null; created_at: string }>(
    `select id, notes, created_at from ${notedRecords} where item_id = ? and kind = 'done' and done_on in (${days.map(() => "?").join(", ")}) and deleted_at is null
     order by ${momentInOrderSql("created_at")} desc, id desc`,
    [plan.item.id, ...days],
  );
}

// The farm says that a washing is over for this time without the sheep that are
// left. It is counted from the last wash. Nothing is over that was not begun.
export async function finishWashing(database: LocalDatabase, hand: Hand, itemId: string): Promise<WashingResult> {
  return database.inOneTransaction(async (tx): Promise<WashingResult> => {
    const plan = await planHere(tx, hand, itemId);
    if (!plan) {
      return notHere;
    }
    const last = lastDayOf(washesFor(plan, null, hand.today));
    if (last === null) {
      return { ok: false, error: "nobody" };
    }
    await overOn(tx, hand, itemId, last, null);
    return { ok: true };
  });
}

// The sheep that are noted when all of them were washed on a day, today or
// before: those that are left of the time that is under way, or of the one that
// was over on that day. A day beside one that is over is a time of its own, for
// all of them. A lamb that was born since was not washed with them.
function leftOn(plan: Plan, day: string, today: string): AnimalRow[] {
  const time = timeOf(day, plan.over, plan.item.everyDays);
  const born = (animals: AnimalRow[]) => animals.filter((animal) => isBornBy(animal.birth_date, day));
  if (time === null || time === day) {
    return born(leftToWash(plan, washesFor(plan, time, today)));
  }
  const washed = new Set(plan.washes.filter((wash) => wash.washed_on === day).map((wash) => wash.sheep_id));
  return born(plan.sheep.filter((animal) => !washed.has(animal.id)));
}

// How many they are, for the form that asks for the day.
export async function countLeftOn(calls: DatabaseCalls, farmId: string, itemId: string, day: string, today: string): Promise<number> {
  const plan = (await readPlans(calls, farmId, today, { itemId, from: earlier(day, today) })).plans.at(0);
  return plan ? leftOn(plan, day, today).length : 0;
}

// Notes that all the sheep were washed on a day (see leftOn): the washing was over on it.
export async function washAllOn(
  database: LocalDatabase,
  hand: Hand,
  itemId: string,
  { day, notes }: { day: string; notes: string | null },
): Promise<WashingResult> {
  checkedDay(day);
  const said = checkedNotes(notes);
  return database.inOneTransaction(async (tx): Promise<WashingResult> => {
    const plan = await planHere(tx, hand, itemId, day);
    if (!plan) {
      return notHere;
    }
    if (!plan.sheep.some((animal) => isBornBy(animal.birth_date, day))) {
      return { ok: false, error: "nobody" };
    }
    const time = timeOf(day, plan.over, plan.item.everyDays);
    for (const animal of leftOn(plan, day, hand.today)) {
      await addRow(tx, "sheep_washes", washRow(hand, animal.id, itemId, day, null));
    }
    if (time === null) {
      // A wash of today can be there already: the washing was over with the last of them.
      const last = lastDayOf(washesFor(plan, null, hand.today));
      await overOn(tx, hand, itemId, last !== null && last > day ? last : day, said);
    } else if (time !== day) {
      await overOn(tx, hand, itemId, day, said);
    }
    return { ok: true };
  });
}

// Corrects the day a washing was over, or what was said of it. The sheep that
// were washed on that day go with it to the new one. `opened` is what the form
// showed: what the person left as it was is not written (see ownAnswers).
export async function correctTime(
  database: LocalDatabase,
  hand: Hand,
  itemId: string,
  { opened, ...typed }: WashVersion & { opened: WashVersion },
): Promise<WashingResult> {
  const day = checkedDay(typed.day);
  const notes = checkedNotes(typed.notes);
  return database.inOneTransaction(async (tx): Promise<WashingResult> => {
    const plan = await planHere(tx, hand, itemId, opened.day);
    if (!plan) {
      return notHere;
    }
    const records = await recordsOf(tx, plan, opened.day);
    // What was said shows from the first of them that says something.
    const said = records.find((record) => record.notes !== null) ?? records.at(0);
    const mine = said && ownAnswers({ day: opened.day, notes: said.notes }, opened, { day, notes });
    if (!said || mine === null) {
      return { ok: false, error: "changed" };
    }
    const moved = plan.washes.filter((one) => one.washed_on === opened.day);
    const unborn =
      mine?.day === undefined
        ? null
        : await unbornOn(
            tx,
            moved.map((wash) => wash.sheep_id),
            day,
          );
    if (unborn) {
      return unborn;
    }
    for (const { id } of records) {
      await changeRowIn(tx, "upkeep_records", { id }, { done_on: day, ...(id === said.id && mine?.notes !== undefined ? { notes } : {}) });
      await tryAgainIn(tx, "upkeep_records", { id });
    }
    for (const wash of moved) {
      await changeRowIn(tx, "sheep_washes", { id: wash.id }, { washed_on: day });
    }
    return { ok: true };
  });
}

// Takes back a whole time that was noted by mistake: that it was over, and every wash for it.
export async function removeTime(database: LocalDatabase, hand: Hand, itemId: string, day: string): Promise<WashingResult> {
  return database.inOneTransaction(async (tx): Promise<WashingResult> => {
    const plan = await planHere(tx, hand, itemId, day);
    if (!plan || !plan.over.includes(day)) {
      return notHere;
    }
    for (const wash of plan.washes.filter((one) => countsFor(plan, one, day, hand.today))) {
      await changeRowIn(tx, "sheep_washes", { id: wash.id }, { deleted_at: momentOf(hand) });
    }
    await forgetTime(tx, hand, plan, day);
    return { ok: true };
  });
}

// The washing a wash of one sheep counts for, when it is noted on the page of
// that sheep: one that is due that day or under way, the longest due first, or
// one that was over a few days before without her. Null when there is none: she
// was washed by herself, and no washing moves.
async function washingFor(tx: DatabaseCalls, hand: Hand, sheepId: string, day: string): Promise<string | null> {
  const { plans } = await readPlans(tx, hand.farmId, hand.today, { from: earlier(day, hand.today) });
  const waiting = plans.flatMap((plan) => {
    const { item, over, sheep } = plan;
    const time = timeOf(day, over, item.everyDays);
    const washes = washesFor(plan, time, hand.today);
    if (item.stoppedOn !== null || item.removed || !sheep.some((animal) => animal.id === sheepId) || washes.has(sheepId)) {
      return [];
    }
    const { dueOn } = standingOf(plan, hand.today);
    const isWaiting = time !== null ? item.everyDays !== null && time < day : washes.size > 0 || (dueOn !== null && dueOn <= day);
    return isWaiting ? [{ id: item.id, since: time ?? dueOn ?? day }] : [];
  });
  return waiting.sort((one, other) => one.since.localeCompare(other.since)).at(0)?.id ?? null;
}

// Notes that one sheep was washed, on its own page. Said twice of one day, it is there once.
export async function noteWash(
  database: LocalDatabase,
  hand: Hand,
  sheepId: string,
  { day, notes }: { day: string; notes: string | null },
): Promise<WashingResult> {
  checkedDay(day);
  const said = checkedNotes(notes);
  return database.inOneTransaction(async (tx): Promise<WashingResult> => {
    const inFlock = await tx.first("select 1 as found from sheep where id = ? and farm_id = ? and deleted_at is null and status = 'alive'", [
      sheepId,
      hand.farmId,
    ]);
    if (!inFlock || !(await stillTheirs(tx, hand.farmId, hand.userId))) {
      return notHere;
    }
    const unborn = await unbornOn(tx, [sheepId], day);
    if (unborn) {
      return unborn;
    }
    if (await tx.first("select 1 as found from sheep_washes where sheep_id = ? and washed_on = ? and deleted_at is null", [sheepId, day])) {
      return { ok: true };
    }
    const itemId = await washingFor(tx, hand, sheepId, day);
    await addRow(tx, "sheep_washes", washRow(hand, sheepId, itemId, day, said));
    if (itemId !== null) {
      await closeIfOver(tx, hand, itemId);
    }
    return { ok: true };
  });
}

// The washes of one sheep that are one on its page: those of the same day.
async function sameDay(tx: DatabaseCalls, hand: Hand, washId: string) {
  const wash = await tx.first<{ sheep_id: string; washed_on: string; notes: string | null }>(
    "select sheep_id, washed_on, notes from sheep_washes where id = ? and farm_id = ? and deleted_at is null",
    [washId, hand.farmId],
  );
  if (!wash || !(await stillTheirs(tx, hand.farmId, hand.userId))) {
    return null;
  }
  const rows = await tx.all<WashRow>(`select ${washColumns} from sheep_washes where sheep_id = ? and washed_on = ? and deleted_at is null`, [
    wash.sheep_id,
    wash.washed_on,
  ]);
  return { wash, rows };
}

// Corrects the day of a wash, or what was said of it. One the server refused
// gets another try, also as it is.
export async function correctWash(
  database: LocalDatabase,
  hand: Hand,
  washId: string,
  { opened, ...typed }: WashVersion & { opened: WashVersion },
): Promise<WashingResult> {
  const values = { washed_on: checkedDay(typed.day), notes: checkedNotes(typed.notes) };
  return database.inOneTransaction(async (tx): Promise<WashingResult> => {
    const found = await sameDay(tx, hand, washId);
    if (!found) {
      return notHere;
    }
    const mine = ownAnswers(found.wash, { washed_on: opened.day, notes: opened.notes }, values);
    if (mine === null) {
      return { ok: false, error: "changed" };
    }
    const unborn = await unbornOn(tx, [found.wash.sheep_id], values.washed_on);
    if (unborn) {
      return unborn;
    }
    const plans = await plansWith(tx, hand, found.rows);
    for (const { id } of found.rows) {
      const own = id === washId ? mine : mine.washed_on === undefined ? {} : { washed_on: mine.washed_on };
      await changeRowIn(tx, "sheep_washes", { id }, own);
    }
    await tryAgainIn(tx, "sheep_washes", { id: washId });
    if (mine.washed_on !== undefined) {
      for (const plan of plans) {
        await followTheWashes(tx, hand, plan, found.wash.washed_on, found.wash.sheep_id, mine.washed_on);
        await closeIfOver(tx, hand, plan.item.id);
      }
    }
    return { ok: true };
  });
}

// The washings that some washes are for, as they stand before anything changes.
async function plansWith(tx: DatabaseCalls, hand: Hand, rows: readonly WashRow[]): Promise<Plan[]> {
  const plans: Plan[] = [];
  for (const itemId of new Set(rows.map((row) => row.item_id))) {
    const plan = itemId === null ? null : await planHere(tx, hand, itemId, rows[0]?.washed_on);
    if (plan) {
      plans.push(plan);
    }
  }
  return plans;
}

// A washing is over with the last sheep that was washed for it. When the day of
// that one was wrong, and no other was washed on it, the washing was over on
// the last day that is left.
async function followTheWashes(tx: DatabaseCalls, hand: Hand, plan: Plan, from: string, sheepId: string, to: string) {
  if (!plan.over.includes(from) || plan.washes.some((wash) => wash.washed_on === from && wash.sheep_id !== sheepId)) {
    return;
  }
  const ofThatTime = [...washesFor(plan, from, hand.today).values()].map((wash) => (wash.sheep_id === sheepId ? to : wash.washed_on));
  const last = ofThatTime.sort().at(-1) ?? to;
  for (const { id } of await recordsOf(tx, plan, from)) {
    await changeRowIn(tx, "upkeep_records", { id }, { done_on: last });
  }
}

// Removes a wash that was noted by mistake: the one before it is the last again.
export async function removeWash(database: LocalDatabase, hand: Hand, washId: string): Promise<WashingResult> {
  return database.inOneTransaction(async (tx): Promise<WashingResult> => {
    const found = await sameDay(tx, hand, washId);
    if (!found) {
      return notHere;
    }
    const plans = await plansWith(tx, hand, found.rows);
    for (const plan of plans) {
      const rows = found.rows.filter((row) => row.item_id === plan.item.id);
      await takeBack(tx, hand, plan, timeOf(found.wash.washed_on, plan.over, plan.item.everyDays), rows);
    }
    const known = new Set(plans.map((plan) => plan.item.id));
    for (const row of found.rows) {
      // Washed by itself, or for a washing the farm has deleted since.
      if (row.item_id === null || !known.has(row.item_id)) {
        await changeRowIn(tx, "sheep_washes", { id: row.id }, { deleted_at: momentOf(hand) });
      }
    }
    return { ok: true };
  });
}

// Gives up what the server has not accepted about a wash. False when the phone has no such wash.
export const undoWashChange = (database: LocalDatabase, washId: string): Promise<boolean> => dropChanges(database, "sheep_washes", { id: washId });

// Writes down the washings that are over although nobody said so: two people
// washed a part of the flock each, or the last sheep that was left was sold. The
// screens count them as over already (see endOf); this keeps it so when the next
// lamb is born. Run after a sync, when what the others noted is here. Two phones
// that both write it say the same thing of the same day. True when something was written.
export async function closeWashed(database: LocalDatabase, hand: Omit<Hand, "farmId">): Promise<boolean> {
  return database.inOneTransaction(async (tx) => {
    if (!(await belongsTo(tx, hand.userId))) {
      return false;
    }
    // Of one whose correction was refused nothing is concluded before the person has settled it.
    const washings = await tx.all<{ id: string; farm_id: string }>(
      "select id, farm_id from upkeep_items where kind = 'washing' and deleted_at is null and stopped_on is null and local_state <> 'refused'",
    );
    let isWritten = false;
    for (const washing of washings) {
      isWritten = (await closeIfOver(tx, { ...hand, farmId: washing.farm_id }, washing.id)) || isWritten;
    }
    return isWritten;
  });
}
