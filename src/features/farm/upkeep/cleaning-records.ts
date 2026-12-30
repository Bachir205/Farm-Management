// The cleaning of the farm in one place, wherever it was entered: on the page of
// the cleaning or among the tasks. What is to do once, what is cleaned or washed
// again and again, what the farm no longer cleans, and what was done once.
//
// Nothing is kept twice. A place to clean once is a task of the Tasks tab, as it
// always was; a place that is cleaned regularly is an entry of the upkeep (see
// upkeep-records.ts); and the sheep are washed once or regularly, sheep by sheep
// (see washing-records.ts). Both screens show all of them. Like every
// "...-records.ts" file, this one is run by the tests in Node on a real SQLite:
// it imports types with "import type", and values from files named by their
// path with the ".ts" at the end.
import type { LocalDatabase } from "@/lib/db/local-database";

import { dayOf, daysBetween } from "../../../lib/calendar-date.ts";
import { changeRowIn } from "../../../lib/sync/local-changes.ts";
import { written } from "../../../lib/sync/shared-work.ts";
import { createTask, isAsOpened, isBegun, readTaskEntry, readTasks, taskTables, type Task, type TaskAnimal, type TaskPlan } from "../../tasks/task-records.ts";
import { inSpecies, type FeedFilter, type FeedSpecies } from "../feed/feed-records.ts";
import { byUrgency, createUpkeepItem, createUpkeepItemIn, readUpkeepOverview, type FlockGroup, type NewUpkeep, type Upkeep } from "./upkeep-records.ts";
import { isOver, readWashings, type Hand, type Washing } from "./washing-records.ts";

// The tables the page of the cleaning depends on: read it again when one of them changes.
export const cleaningTables = taskTables;

// Something cleaned again and again: a place, or the sheep.
export type Regular = Upkeep | Washing;
export const isWashing = (entry: Regular): entry is Washing => entry.kind === "washing";

// Something to do once, or that was: a task, or a washing. `day` is the day it
// is due or, once it is done, the day it was.
export type Once = ({ source: "task"; task: Task } | { source: "washing"; washing: Washing }) & { day: string };

export type CleaningOverview = {
  // To do, the soonest first.
  once: Once[];
  // What asks for someone first (see byUrgency).
  regular: Regular[];
  // What the farm no longer cleans, by name.
  stopped: Regular[];
  // Done, the latest first.
  done: Once[];
};

// The page of the cleaning on `today`. A task that the server refused is
// settled among the tasks, and is not here meanwhile. An entry with something
// refused is in the lists of what is to do, whatever it says.
export async function readCleaning(database: LocalDatabase, farmId: string, today: string): Promise<CleaningOverview> {
  const places = await readUpkeepOverview(database, farmId, "cleaning", today);
  const washings = await readWashings(database, farmId, today);
  const tasks = (await readTasks(database, farmId)).filter((task) => task.kind === "cleaning" && task.refused === null);
  const isSettled = (washing: Washing) => washing.refused === null && washing.toReview === 0;
  const isStopped = (washing: Washing) => washing.stoppedOn !== null && isSettled(washing);
  const isDone = (washing: Washing) => isOver(washing) && isSettled(washing);
  const inUse = washings.filter((washing) => !isStopped(washing) && !isDone(washing));

  const ofTask = (task: Task): Once => ({ source: "task", task, day: task.completedAt === null ? task.dueOn : dayOf(new Date(task.completedAt)) });
  const ofWashing = (washing: Washing): Once => ({ source: "washing", washing, day: isDone(washing) ? (washing.lastDoneOn ?? today) : washing.firstDueOn });
  const isRefused = (one: Once) => one.source === "washing" && !isSettled(one.washing);
  const once = [...tasks.filter((task) => task.completedAt === null).map(ofTask), ...inUse.filter((washing) => washing.everyDays === null).map(ofWashing)];
  const done = [
    ...tasks.filter((task) => task.completedAt !== null).map(ofTask),
    ...washings.filter((washing) => isDone(washing) && !isStopped(washing)).map(ofWashing),
  ];
  return {
    once: once.sort((one, other) => Number(isRefused(other)) - Number(isRefused(one)) || one.day.localeCompare(other.day)),
    regular: [...places.inUse, ...inUse.filter((washing) => washing.everyDays !== null)].sort(byUrgency),
    stopped: [...places.stopped, ...washings.filter(isStopped)],
    done: done.sort((one, other) => other.day.localeCompare(one.day)),
  };
}

// The page for the animals looked at: what is for the whole farm is under every choice.
export function cleaningFor(overview: CleaningOverview, filter: FeedFilter): CleaningOverview {
  const isFor = (one: Once) => inSpecies(one.source === "task" ? one.task.species : one.washing.species, filter);
  return {
    once: overview.once.filter(isFor),
    regular: overview.regular.filter((entry) => inSpecies(entry.species, filter)),
    stopped: overview.stopped.filter((entry) => inSpecies(entry.species, filter)),
    done: overview.done.filter(isFor),
  };
}

// What is due first, for the tile of the Farm tab. Null when nothing is: what waits for someone to settle it does not count.
export function firstToClean(overview: CleaningOverview, today: string): { entry: Once | Regular; day: string; daysLeft: number } | null {
  const isCounted = (entry: Upkeep) => entry.refused === null && !entry.removed && entry.dueOn !== null;
  const due = [
    ...overview.once.filter((one) => one.source === "task" || isCounted(one.washing)).map((one) => ({ entry: one, day: one.day })),
    ...overview.regular.filter(isCounted).map((entry) => ({ entry, day: entry.dueOn ?? today })),
  ].sort((one, other) => one.day.localeCompare(other.day));
  const first = due.at(0);
  return first ? { ...first, daysLeft: daysBetween(today, first.day) ?? 0 } : null;
}

// --- What a person enters --------------------------------------------------------------------

export type CleaningValues = {
  // The sheep to wash, or null for a place to clean.
  flockGroup: FlockGroup | null;
  // The place. A washing can do without a name.
  name: string;
  // Which animals a place is for. Null is the whole farm.
  species: FeedSpecies | null;
  // The days after which it is due again. Null for something to do once.
  everyDays: number | null;
  // The day it is to do, or to do first.
  day: string;
  // The sheep that were picked, when the group says so.
  picked: readonly string[];
  // The hour, the reminder and who does it, of a place to clean once.
  plan?: TaskPlan;
  notes: string | null;
};

// notHere  the phone has no such task (any more), or is no longer this person's
// changed  the task, or the animals of its list, are no longer what the form showed
// begun    somebody has ticked an animal of its list: that would be lost
export type CleaningResult = { ok: true } | { ok: false; error: "notHere" | "changed" | "begun" };

const entryOf = (hand: Hand, values: CleaningValues): NewUpkeep => ({
  id: hand.newId(),
  farmId: hand.farmId,
  userId: hand.userId,
  kind: values.flockGroup === null ? "cleaning" : "washing",
  name: values.name,
  species: values.flockGroup === null ? values.species : "sheep",
  flockGroup: values.flockGroup,
  everyDays: values.everyDays,
  firstDueOn: values.day,
  notes: values.notes,
  ...(values.flockGroup === "picked" ? { picks: values.picked.map((sheepId) => ({ id: hand.newId(), sheepId })) } : {}),
  at: hand.at,
});

// Enters something to clean or the sheep to wash, once or again and again: the
// same thing from the page of the cleaning and from the tasks. It shows in both
// at once. It throws for what the forms check first.
export async function createCleaning(database: LocalDatabase, hand: Hand, values: CleaningValues): Promise<CleaningResult> {
  const result =
    values.flockGroup === null && values.everyDays === null
      ? await createTask(database, {
          id: hand.newId(),
          farmId: hand.farmId,
          userId: hand.userId,
          title: values.name,
          kind: "cleaning",
          species: values.species,
          dueOn: values.day,
          health: null,
          plan: values.plan,
          notes: values.notes,
          animals: [],
          at: hand.at,
        })
      : await createUpkeepItem(database, entryOf(hand, values));
  return result.ok ? result : { ok: false, error: result.error === "changed" ? "changed" : "notHere" };
}

// Cleans again and again what was a task to do once. The entry takes the place
// of a task that is still to do, in one piece of work: never both, never
// neither. A task that is done stays among what was done. `opened` is the task
// as the form showed it: one that someone changed since is looked at again.
//
// A list of sheep that is half done stays a list: the washing would begin with nobody
// washed. That is asked of what the phone has now, not of what the form showed, and the
// farm asks it once more, for what no sync has brought here (0033_work_noted_twice.sql).
export async function makeRegular(
  database: LocalDatabase,
  hand: Hand,
  opened: Task & { list?: readonly TaskAnimal[] },
  values: CleaningValues,
): Promise<CleaningResult> {
  if (values.everyDays === null) {
    throw new Error("Something that is done regularly is due again after some days.");
  }
  return database.inOneTransaction(async (transaction): Promise<CleaningResult> => {
    const isSame = await isAsOpened(transaction, hand.farmId, opened);
    if (isSame !== true) {
      return { ok: false, error: isSame === null ? "notHere" : "changed" };
    }
    const isToDo = opened.completedAt === null;
    if (isToDo && (await isBegun(transaction, opened.id))) {
      return { ok: false, error: "begun" };
    }
    // The sheep that are washed from then on are those of the list as it is by now.
    const now = await readTaskEntry(transaction, hand.farmId, opened.id);
    const sheepOf = (list: readonly TaskAnimal[] = []) =>
      list
        .map((animal) => animal.sheepId)
        .sort()
        .join();
    if (opened.list && sheepOf(opened.list) !== sheepOf(now?.list)) {
      return { ok: false, error: "changed" };
    }
    const made = await createUpkeepItemIn(transaction, { ...entryOf(hand, values), ...(isToDo ? { fromTaskId: opened.id } : {}) });
    if (!made.ok) {
      return { ok: false, error: "notHere" };
    }
    if (isToDo) {
      const at = hand.at ?? new Date().toISOString();
      await changeRowIn(transaction, "farm_tasks", { id: opened.id }, { deleted_at: at, my_word: written({ asks: "unbegun" }) });
    }
    return { ok: true };
  });
}
