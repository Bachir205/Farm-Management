// What the farm has to do, as the Tasks tab shows it, read from the phone's own
// database: the tasks someone entered, by their day, and what the app reminds
// of by itself from what it already knows (a vaccine or a deworming due, a
// lambing expected, a feed or a supply that runs out, a cleaning, a washing or a
// service due, a tool to repair). And what a person enters there: a task, for
// one thing or for several animals, ticked one by one, with the health event
// each tick writes when the task says so. What is done has the person who did
// it. Like every
// "...-records.ts" file, this one is run by the tests in Node on a real SQLite:
// it imports types with "import type", and values from files named by their
// path with the ".ts" at the end.
import type { DatabaseCalls, LocalDatabase, SqlValue } from "@/lib/db/local-database";

import { dayAfter, dayFromParts, dayOf, daysBetween, partsOfDay } from "../../lib/calendar-date.ts";
import { accountOn, belongsTo } from "../../lib/db/account.ts";
import { farmsRows } from "../../lib/sync/farms-rows.ts";
import { dropExpectedAfter, followingId } from "../../lib/sync/following.ts";
import { addRow, changeRow, changeRowIn, dropChangesIn, tryAgainIn } from "../../lib/sync/local-changes.ts";
import { isMadeHere, readChanges } from "../../lib/sync/rows.ts";
import { notesApart } from "../../lib/sync/merge.ts";
import { freePlanId } from "../../lib/sync/planned.ts";
import { momentInOrderSql } from "../../lib/sync/server-time.ts";
import { written } from "../../lib/sync/shared-work.ts";
import { syncedTables } from "../../lib/sync/tables.ts";
import { endIn, hasPartIn, isSaidHere, sayAgainIn, takeBackIn } from "../../lib/sync/take-back.ts";
import { removedCareOf, tickedAgain, undoTick, type ChecklistRow } from "../../lib/sync/task-checks.ts";
import { readFeedOverview, stocksToCount, stocksToWarnOf, type FeedSpecies } from "../farm/feed/feed-records.ts";
import { isRecordOf, noteAgainIn, planNotes, pressesOn, recordTurnIn, takeOffRecordsIn, type PlanNotes } from "../farm/upkeep/planned-work.ts";
import { notedRecords, readTurn, readUpkeepDone, readUpkeepDue, upkeepTables, type UpkeepDone, type UpkeepDue } from "../farm/upkeep/upkeep-records.ts";
import { readWashingBoard, type WashingDone, type WashingDue } from "../farm/upkeep/washing-records.ts";
import { lambingSoonDays, readExpectedLambings, type Carrying } from "../sheep/breeding-records.ts";
import {
  careKey,
  countingRows,
  healthColumnsOf,
  latestOfEachCare,
  recordOf,
  standingCare,
  withdrawalOf,
  type HealthKind,
  type HealthRecord,
  type HealthRow,
} from "../sheep/health-records.ts";
import { compareTags, type SheepSex } from "../sheep/sheep-records.ts";
import { expectNext, followingColumns, type Following } from "./finish-task.ts";

// The tables the tasks depend on: read them again when one changes. The
// reminders come from the animals, their health, their matings, the feed and the upkeep.
export const taskTables = [
  "farm_task_animals",
  "sheep",
  "sheep_health_records",
  "sheep_matings",
  "feed_items",
  "feed_movements",
  "feed_purchase_costs",
  // With the tasks themselves.
  ...upkeepTables,
  "sheep_washes",
] as const;

export type TaskKind = "health" | "breeding" | "feed" | "cleaning" | "maintenance" | "general";
export const taskKinds: readonly TaskKind[] = ["health", "breeding", "feed", "cleaning", "maintenance", "general"];
export type TaskSpecies = FeedSpecies;
export type TaskFilter = "all" | TaskSpecies;

// The limits the form holds to. The server has the same rules.
export const longestTaskTitle = 100;
export const longestTaskNotes = 1000;
// A task due within this many days after today is for this week.
export const weekDays = 7;
// A task comes back after at most two years, and is spoken of at most a week before.
export const mostRepeatDays = 730;
export const mostRemindBefore = 7 * 24 * 60;

// Why the server would not take what this phone said of a task.
export type RefusedTask = {
  isNew: boolean;
  removal: boolean;
  // It was to be made regular, and somebody had ticked an animal of it, or done it: it stays, and nothing is in its place.
  begun?: true;
  // The same work is to do on that day already, and the two do not say the same of it.
  planned?: true;
  // Or what both wrote beside it is too long for one task.
  notes?: true;
};

// What a task writes on the health card of each animal when it is ticked.
export type TaskHealth = {
  kind: HealthKind;
  title: string;
  nextDueOn: string | null;
  withdrawalUntil: string | null;
};

// What can be said of a task beside what it is and when, so that the right person does it
// in time. None of it is asked.
export type TaskPlan = {
  // The hour on the clock of the farm ("15:00").
  dueAt: string | null;
  // How many minutes before its hour someone is reminded of it: or before the hour of their
  // morning summary, when the task has none.
  remindBefore: number | null;
  // After how many days it comes back, once it is done. A cleaning has its own way for that
  // (see cleaning-records.ts), and so has what is written on the health cards.
  repeatDays: number | null;
  isImportant: boolean;
  // The account of whoever does it. Nobody in particular when it is null.
  assignedTo: string | null;
};

// What was planned from an entry of the upkeep: which entry, and which work of it. With its day
// that says whether the same is planned already, in any language (see planned.ts).
export type PlannedFrom = { item: string; act: UpkeepDone["act"] };
// The cleaning or the service whose own turn it is, where it was planned for the day on which that comes back by itself.
export type OwnTurn = Pick<UpkeepDue, "itemId" | "kind" | "name" | "everyDays">;
export const noPlan: TaskPlan = { dueAt: null, remindBefore: null, repeatDays: null, isImportant: false, assignedTo: null };
export const samePlan = (one: TaskPlan, other: TaskPlan) => (Object.keys(noPlan) as (keyof TaskPlan)[]).every((part) => one[part] === other[part]);

export type Task = TaskPlan &
  PlanNotes & {
    id: string;
    title: string;
    kind: TaskKind;
    // Null for the whole farm.
    species: TaskSpecies | null;
    // In the server's words ("2026-12-20").
    dueOn: string;
    // The moment it was done, or null while it waits.
    completedAt: string | null;
    // The accounts of those who did it: of a task for several animals, everyone
    // who ticked one, in that order. None when nobody knows.
    people: string[];
    health: TaskHealth | null;
    // Null for one that somebody typed.
    planned: PlannedFrom | null;
    // It stands for that as well, as long as the two are of one day: there is one thing to do (see planned-work.ts).
    turn?: OwnTurn;
    // What its entry has of it, once it is done: the records of the presses that ended it, in the same order on every phone.
    records?: readonly string[];
    // The animals of a task for several animals: how many, and how many are ticked.
    animals: { total: number; done: number };
    noEligibleAnimals?: boolean;
    refused: RefusedTask | null;
    // What the farm has of a task whose correction or removal was refused.
    accepted?: Pick<Task, "title" | "dueOn" | "health"> | "removed";
    // Then the whole task as the farm has it. Null when it has none (any more).
    farms?: Task | null;
  };

// Whether it is for several animals, ticked one by one, also when none of them is left.
export const isChecklist = (task: Task) => task.noEligibleAnimals === true || task.animals.total > 0;

type TaskRow = {
  id: string;
  title: string;
  kind: string;
  species: string | null;
  due_on: string;
  completed_at: string | null;
  health_kind: string | null;
  health_title: string | null;
  health_next_due_on: string | null;
  health_withdrawal_until: string | null;
  notes: string | null;
  due_at: string | null;
  remind_before: number | null;
  repeat_days: number | null;
  important: number;
  assigned_to: string | null;
  // The same in the farm's version, where this phone gave it to someone else.
  farms_doer: string | null;
  planned_item_id: string | null;
  planned_act: string | null;
  notes_by: string | null;
  updated_at: string | null;
  deleted_at: string | null;
  local_state: string;
  local_changes: string | null;
  begun: number;
  taken: number;
  apart: number;
  animals_total: number;
  assigned: number;
  last_tick: string | null;
  created_at: string;
  animals_done: number;
  done_by: string | null;
  ticked_by: string | null;
  records: string | null;
};

// Who did it: the server says so of what it has. What was done on this phone
// and is not sent yet was done by whoever the phone belongs to.
const doneBy = (row: string, moment: string, person: string) =>
  `case when ${row}.updated_at is null or json_type(${row}.local_changes, '$.${moment}') is not null
     then (select value from local_meta where key = 'account') else ${row}.${person} end`;

// Whom a task was given to. What was given to someone who has left the farm since is everyone's.
const doer = (person: string) => `(select m.user_id from farm_members m where m.farm_id = t.farm_id and m.user_id = ${person} and m.deleted_at is null)`;

const eligible = "(a.done_at is not null or (s.status='alive' and s.deleted_at is null))";
// How far a task is, as the farm has it: a tick that the server refused leaves it to do.
const lines = farmsRows("farm_task_animals", { table: "farm_tasks", by: "task_id" });
const taskSelect = `select t.id,t.created_at, t.title, t.kind, t.species, t.due_on, t.completed_at, t.health_kind, t.health_title, t.health_next_due_on,
    t.health_withdrawal_until, t.notes, t.due_at, t.remind_before, t.repeat_days, t.important, t.planned_item_id, t.planned_act, t.notes_by,
    ${doer("t.assigned_to")} as assigned_to, ${doer("json_extract(t.local_changes, '$.assigned_to')")} as farms_doer,
    t.updated_at, t.deleted_at, t.local_state, t.local_changes, coalesce(t.local_error like '%the task was begun%', 0) as begun,
    coalesce(t.local_error like '%the work is planned for that day%', 0) as taken, coalesce(t.local_error like '%"${notesApart.code}"%', 0) as apart,
    (select count(*) from ${lines} a where a.task_id=t.id and a.deleted_at is null) as assigned,
    (select max(a.done_at) from ${lines} a where a.task_id=t.id and a.deleted_at is null) as last_tick,
    (select count(*) from ${lines} a join ${farmsRows("sheep")} s on s.id=a.sheep_id and s.farm_id=t.farm_id where a.task_id=t.id and a.deleted_at is null and ${eligible}) as animals_total,
    (select count(*) from ${lines} a where a.task_id = t.id and a.deleted_at is null and a.done_at is not null) as animals_done,
    ${doneBy("t", "completed_at", "completed_by")} as done_by,
    (select group_concat(person, ' ') from (
      select ${doneBy("a", "done_at", "done_by")} as person from ${lines} a
      where a.task_id = t.id and a.deleted_at is null and a.done_at is not null order by a.done_at, a.id)) as ticked_by,
    case when t.planned_act = 'done' and t.completed_at is not null then (select group_concat(r.id, ' ') from ${notedRecords} r where ${isRecordOf("r", "t")}) end as records
  from farm_tasks t`;

type Planned = Pick<TaskRow, "health_kind" | "health_title" | "health_next_due_on" | "health_withdrawal_until">;
const healthIn = (row: Planned): TaskHealth | null =>
  row.health_kind !== null && row.health_title !== null
    ? { kind: row.health_kind as HealthKind, title: row.health_title, nextDueOn: row.health_next_due_on, withdrawalUntil: row.health_withdrawal_until }
    : null;

type PlannedRow = Pick<TaskRow, "planned_item_id" | "planned_act">;
const plannedIn = (row: PlannedRow): PlannedFrom | null =>
  row.planned_item_id === null ? null : { item: row.planned_item_id, act: row.planned_act === "repair" ? "repair" : "done" };

// The farm's version of a task, kept beside what this phone said of it.
function acceptedOf(row: TaskRow): Task["accepted"] {
  const before = readChanges(row.local_changes, syncedTables.farm_tasks);
  if (row.local_state !== "refused" || row.updated_at === null || Object.keys(before).length === 0) {
    return undefined;
  }
  const farms = { ...row, ...before } as TaskRow;
  return farms.deleted_at !== null ? "removed" : { title: farms.title, dueOn: farms.due_on, health: healthIn(farms) };
}

// The whole task as the farm goes by it, where something of it was refused.
function farmsTask(row: TaskRow): Task | null {
  const before = readChanges(row.local_changes, syncedTables.farm_tasks);
  const givenTo = "assigned_to" in before ? { assigned_to: row.farms_doer } : {};
  const farms = { ...row, ...before, ...givenTo, local_state: "synced", local_changes: null } as TaskRow;
  return isMadeHere(syncedTables.farm_tasks, row) || farms.deleted_at !== null ? null : taskOf(farms);
}

const taskOf = (row: TaskRow): Task => ({
  id: row.id,
  title: row.title,
  kind: taskKinds.includes(row.kind as TaskKind) ? (row.kind as TaskKind) : "general",
  species: row.species === "sheep" || row.species === "poultry" ? row.species : null,
  dueOn: row.due_on,
  completedAt: !row.assigned ? row.completed_at : row.animals_done === row.animals_total ? (row.last_tick ?? row.completed_at ?? row.created_at) : null,
  people: [...new Set((row.assigned ? row.ticked_by : row.completed_at !== null ? row.done_by : null)?.split(" ") ?? [])],
  ...(row.assigned && row.animals_total === 0 ? { noEligibleAnimals: true } : {}),
  health: healthIn(row),
  ...planNotes(row.notes, row.notes_by),
  planned: plannedIn(row),
  ...(row.records === null ? {} : { records: row.records.split(" ").sort() }),
  dueAt: row.due_at,
  remindBefore: row.remind_before,
  repeatDays: row.repeat_days,
  isImportant: row.important !== 0,
  assignedTo: row.assigned_to,
  animals: { total: row.animals_total, done: row.animals_done },
  refused:
    row.local_state === "refused"
      ? {
          ...{ isNew: isMadeHere(syncedTables.farm_tasks, row), removal: row.deleted_at !== null },
          ...(row.begun ? { begun: true as const } : {}),
          ...(row.taken ? { planned: true as const } : {}),
          ...(row.apart ? { notes: true as const } : {}),
        }
      : null,
  ...(acceptedOf(row) ? { accepted: acceptedOf(row) } : {}),
  ...(row.local_state === "refused" ? { farms: farmsTask(row) } : {}),
});

// The tasks of the farm, the soonest first: those still to do and those done.
// One entered on this phone is there at once, before the server knows. One
// that was removed is gone, unless the server refused its removal. And one that
// this phone expects of the server, as the one before it is done here, is there
// for as long as that one is.
export const readTasks = async (database: LocalDatabase, farmId: string): Promise<Task[]> => (await taskRows(database, farmId)).map(taskOf);

async function taskRows(database: LocalDatabase, farmId: string, also = "", values: readonly string[] = []): Promise<TaskRow[]> {
  const rows = await database.all<TaskRow>(
    `${taskSelect} where t.farm_id = ? and (t.deleted_at is null or t.local_state = 'refused') ${also}
     order by t.due_on, t.due_at is null, t.due_at, t.created_at, t.id`,
    [farmId, ...values],
  );
  const isExpected = (row: TaskRow) => row.updated_at === null && row.local_state === "synced";
  if (!rows.some(isExpected)) {
    return rows;
  }
  // As the farm goes by them: one whose word that it is done was refused has none after it.
  const before = await database.all<{ id: string }>(
    `select id from ${farmsRows("farm_tasks")} where farm_id = ? and completed_at is not null and repeat_days is not null and deleted_at is null`,
    [farmId],
  );
  const following = new Set(before.map(({ id }) => followingId(id)));
  return rows.filter((row) => !isExpected(row) || following.has(row.id));
}

// Those that are to do and that someone wants to be reminded of, from a day on: each as the
// farm has it, with the moment it was entered.
export async function readTasksToRemindOf(database: LocalDatabase, farmId: string, from: string): Promise<{ task: Task; enteredAt: string }[]> {
  const rows = await taskRows(
    database,
    farmId,
    `and (t.local_state = 'refused' or (t.remind_before is not null and t.due_on >= ?
       and (t.completed_at is null or exists (select 1 from farm_task_animals a where a.task_id = t.id and a.deleted_at is null))))`,
    [from],
  );
  return rows.flatMap((row) => {
    const said = taskOf(row);
    const task = said.refused ? said.farms : said;
    return task && task.completedAt === null && task.remindBefore !== null && task.dueOn >= from ? [{ task, enteredAt: row.created_at }] : [];
  });
}

// One task, with its animals, for the checklist and the form that corrects it.
// Null when the farm has no such task (any more).
export type TaskAnimal = {
  id: string;
  sheepId: string;
  tag: string;
  name: string | null;
  sex: SheepSex;
  birthDay: string | null;
  doneAt: string | null;
  // The account of whoever ticked it. Null for one that is not ticked, and when nobody knows.
  by: string | null;
  healthRecordId: string | null;
  reviewDates?: boolean;
  // What its card has from this task, to set beside what the task says by now
  // (see otherWithdrawalOf). Null when the tick wrote nothing there and
  // nothing else holds the animal back as long as the task says. Not there for
  // an animal still to do, one that has left the flock, and an event that has
  // a question of its own or has not reached this phone.
  onCard?: CardCare | null;
  // What is known of the care that its tick stands for. Not there for an animal still to do.
  care?: CareState;
  // What its card has instead of what the task says by now.
  otherCare?: Pick<TaskHealth, "kind" | "title">;
};

// Whether the care that the task plans is on the health card of a ticked animal: the very event
// that the tick wrote, of that kind and that product, and not that the animal is ticked, nor that
// the task plans a care. An animal that has left the flock since keeps its card, and its state here.
//   recorded  it is there, and the farm has it
//   waits     it is there, and still to be sent
//   other     another care is there: the task was changed to this one after the tick
//   review    somebody has to decide: it is disputed, or the server refused the tick or the care
//   missing   the tick wrote nothing there, or what it wrote was removed since
//   notHere   it has not reached this phone yet
export type CareState = "recorded" | "waits" | "other" | "review" | "missing" | "notHere";

type CardCare = Pick<HealthRecord, "kind" | "title" | "day"> & { until: string | null };

export type TaskEntry = Task & { list: TaskAnimal[] };

type TaskAnimalRow = {
  id: string;
  sheep_id: string;
  tag_number: string;
  name: string | null;
  sex: string;
  birth_date: string | null;
  done_at: string | null;
  done_by: string | null;
  health_record_id: string | null;
  local_state: string;
  in_flock: number;
  // Whether this phone has the event of the tick, whether it stands, and what the sync says of it.
  event_here: number;
  event_stands: number;
  event_state: string | null;
};

export async function readTaskEntry(database: Pick<DatabaseCalls, "all" | "first">, farmId: string, taskId: string): Promise<TaskEntry | null> {
  const row = await database.first<TaskRow>(`${taskSelect} where t.id = ? and t.farm_id = ? and t.deleted_at is null`, [taskId, farmId]);
  if (!row) {
    return null;
  }
  const animals = await database.all<TaskAnimalRow>(
    `select a.id, a.sheep_id, s.tag_number, s.name, s.sex, s.birth_date, a.done_at, ${doneBy("a", "done_at", "done_by")} as done_by, a.health_record_id,
       a.local_state, (s.status = 'alive' and s.deleted_at is null) as in_flock,
       h.deleted_at is null and h.id is not null as event_stands, h.id is not null as event_here, h.local_state as event_state
     from farm_task_animals a join sheep s on s.id = a.sheep_id left join sheep_health_records h on h.id = a.health_record_id
     where a.task_id = ? and a.deleted_at is null and s.farm_id=a.farm_id and ${eligible}`,
    [taskId],
  );
  // The cards of the animals that were ticked.
  const events = await database.all<HealthRow>(
    `select ${healthColumnsOf("h")} from sheep_health_records h
     where h.farm_id = ? and ${countingRows("h")}
       and h.sheep_id in (select sheep_id from farm_task_animals where task_id = ? and deleted_at is null and done_at is not null)`,
    [farmId, taskId],
  );
  const cards = new Map<string, HealthRecord[]>();
  for (const event of events) {
    cards.set(event.sheep_id, [...(cards.get(event.sheep_id) ?? []), recordOf(event)]);
  }
  const task = taskOf(row);
  return {
    ...task,
    ...(await ownTurnOf(database, farmId, task)),
    list: animals
      .map((animal): TaskAnimal => {
        const card = cards.get(animal.sheep_id) ?? [];
        const event = card.find((record) => record.id === animal.health_record_id && !record.refused?.removal);
        const onCard = animal.done_at !== null && animal.in_flock ? cardCareOf(task, animal.health_record_id, event, card) : undefined;
        return {
          id: animal.id,
          sheepId: animal.sheep_id,
          tag: animal.tag_number,
          name: animal.name,
          sex: animal.sex === "male" ? "male" : "female",
          birthDay: animal.birth_date,
          doneAt: animal.done_at,
          by: animal.done_at === null ? null : animal.done_by,
          healthRecordId: animal.health_record_id,
          ...(event?.review ? { reviewDates: true } : {}),
          ...(onCard !== undefined ? { onCard } : {}),
          ...careStateOf(animal, event, task.health),
        };
      })
      .sort((first, second) => compareTags(first.tag, second.tag)),
  };
}

// The turn of its entry that a planned task stands for, where its day is that one.
async function ownTurnOf(database: Pick<DatabaseCalls, "first">, farmId: string, { id, planned, completedAt }: Task): Promise<Pick<Task, "turn">> {
  const entry = planned?.act === "done" && completedAt === null ? await readTurn(database, farmId, planned.item) : null;
  return entry?.plan?.taskId === id ? { turn: { itemId: entry.id, kind: entry.kind, name: entry.name, everyDays: entry.everyDays } } : {};
}

// What became of the care of a tick (see CareState). An undo that the server refused is one
// more thing to decide: the farm keeps that animal ticked. `planned` is what the task says by now.
function careStateOf(animal: TaskAnimalRow, event: HealthRecord | undefined, planned: TaskHealth | null): Pick<TaskAnimal, "care" | "otherCare"> {
  if (animal.local_state === "refused") {
    return { care: "review" };
  }
  if (animal.done_at === null) {
    return {};
  }
  if (animal.event_state === "refused" || event?.review) {
    return { care: "review" };
  }
  if (animal.health_record_id === null || (animal.event_here && !animal.event_stands)) {
    return { care: "missing" };
  }
  if (!animal.event_here || !event) {
    return { care: "notHere" };
  }
  if (planned !== null && careKey(event) !== careKey(planned)) {
    return { care: "other", otherCare: { kind: event.kind, title: event.title } };
  }
  return { care: animal.local_state === "pending" || animal.event_state === "pending" ? "waits" : "recorded" };
}

// How far the care of a checklist is, counted on the health cards. Null for a task that writes
// none: it never says that it did.
//
// All of it is of one set, the animals of the list: those of the flock, and those that were ticked
// before they left it. Each is still to tick, or in one of the states.
export type CareProgress = Record<Exclude<CareState, "other">, number> & {
  // The animals it is for, those still to tick, and those that have this very care on their card, sent or not.
  total: number;
  left: number;
  onCards: number;
  // Cards that name another care than the task does by now: it was changed after their tick.
  others: number;
};

export function careProgressOf(task: Pick<TaskEntry, "health" | "list">): CareProgress | null {
  const { health, list } = task;
  if (health === null) {
    return null;
  }
  const count = (state: CareState) => list.filter((animal) => animal.care === state).length;
  const states = { recorded: count("recorded"), waits: count("waits"), review: count("review"), missing: count("missing"), notHere: count("notHere") };
  return {
    ...states,
    total: list.length,
    left: list.filter((animal) => animal.doneAt === null && animal.care === undefined).length,
    onCards: states.recorded + states.waits,
    others: count("other"),
  };
}

// What the card of a ticked animal has from its task: the event of the tick as
// it counts for the animal, or null for a tick that wrote nothing there.
function cardCareOf(task: Task, eventId: string | null, event: HealthRecord | undefined, card: readonly HealthRecord[]): CardCare | null | undefined {
  if (eventId === null) {
    // Noted by hand since, the care may hold the animal back as long as the task says.
    const planned = task.health?.withdrawalUntil ?? null;
    return planned !== null && withdrawalOf(card, planned) ? undefined : null;
  }
  const [care] = event ? standingCare([event]) : [];
  return care && !care.review ? { kind: care.kind, title: care.title, day: care.day, until: care.withdrawalUntil } : undefined;
}

// The day until which an animal must not be sold, as its card or its task says
// it: null for none. What was given is named where the two do not agree on it.
export type SaleDay = { until: string | null; kind?: HealthKind; title?: string };

export type OtherWithdrawal = {
  // Null when the tick wrote nothing on the card.
  card: SaleDay | null;
  task: SaleDay;
  // The card lets the animal go before the task does.
  early: boolean;
};

// An animal that is ticked keeps what its card got then: a task changed after
// that speaks for the animals still to do. Nobody would be told that a ticked
// one may be sold sooner than the task now says, or is held back longer. Both
// days are given here for the checklist, as long as one of them still holds
// the animal. Nothing is changed by itself: a person decides on the card.
export function otherWithdrawalOf({ health }: Pick<Task, "health">, { onCard }: Pick<TaskAnimal, "onCard">, today: string): OtherWithdrawal | null {
  if (health === null || onCard === undefined) {
    return null;
  }
  // As at the tick, a day of the task before the day of the care is none.
  const planned = health.withdrawalUntil !== null && health.withdrawalUntil >= (onCard?.day ?? today) ? health.withdrawalUntil : null;
  const given = onCard?.until ?? null;
  const early = planned !== null && (given === null || given < planned);
  const last = early ? planned : given;
  if (given === planned || last === null || last < today) {
    return null;
  }
  const sameCare = onCard === null || careKey(onCard) === careKey(health);
  // The card has the day of what the animal was given. Another product on the
  // task only matters when it would hold the animal longer: its name may be
  // all that was corrected.
  if (!sameCare && !early) {
    return null;
  }
  const named = ({ kind, title }: Pick<TaskHealth, "kind" | "title">) => (sameCare ? {} : { kind, title });
  return { card: onCard === null ? null : { until: given, ...named(onCard) }, task: { until: planned, ...named(health) }, early };
}

// --- What the app reminds of by itself ---------------------------------------------------------

// A reminder read from what the farm already recorded: it is not a row, and
// it goes away by itself once what it is about is done.
export type Reminder =
  | {
      // An animal that needs help now, since a day: for today until someone says that it is over.
      source: "emergency";
      recordId: string;
      care: HealthKind;
      title: string;
      since: string;
      animal: { id: string; tag: string; name: string | null };
      // The server refused what this phone said of it: that is put right first, on its card.
      isRefused?: true;
      // The farm does not know of it yet: nobody was alerted.
      notSent?: true;
      day: string;
    }
  | {
      // A vaccine or a product due again for some animals, on one day.
      source: "health";
      care: HealthKind;
      title: string;
      day: string;
      animals: { id: string; tag: string; name: string | null }[];
    }
  | {
      // A lambing expected within two weeks, or whose day has passed.
      source: "lambing";
      matingId: string;
      ewe: { id: string; tag: string; name: string | null };
      day: string;
      // Whether anyone has said that she carries. She was only mated else, and the lambing is possible.
      carrying: Carrying;
    }
  | {
      // A feed that runs out within the days of its warning, or is out.
      source: "feed";
      itemId: string;
      name: string;
      species: FeedSpecies | null;
      status: "low" | "empty";
      // Whole days of stock left at the daily usage; nothing when it is out.
      daysOfStock: number | null;
      // Nothing was ever noted of it: it has not run out.
      neverStocked?: true;
      // The day it runs out; today when it is out.
      day: string;
    }
  | {
      // Stocks of which nobody knows what is left: someone can count them. That is no alarm, and
      // one line for all the feeds, and one for all the supplies.
      source: "count";
      stock: "feed" | "supply";
      items: { id: string; name: string }[];
      species: FeedSpecies | null;
      day: string;
    }
  // A cleaning or a service on the day it is due, a tool to repair, for today, or a supply to buy.
  | ({ source: "upkeep" } & Exclude<UpkeepDue, { need: "count" }>)
  // A washing of the sheep on the day it is due, with how many are washed.
  | ({ source: "washing" } & WashingDue);

type DueRow = HealthRow & { tag_number: string; name: string | null };
const comesAgain: readonly HealthKind[] = ["vaccination", "deworming"];

// The vaccines and the dewormings due, grouped: one reminder per vaccine or
// product and day, with the living animals it is due for. Only the latest
// event of each animal's vaccine or product counts, and an event whose care is
// still to be checked ends no reminder (see latestOfEachCare). An animal whose
// sale the server refused is still in the flock, and is not forgotten.
async function readHealthReminders(database: LocalDatabase, farmId: string): Promise<Reminder[]> {
  const rows = await database.all<DueRow>(
    `select ${healthColumnsOf("h")}, s.tag_number, s.name
     from sheep_health_records h join ${farmsRows("sheep")} s on s.id = h.sheep_id
     where h.farm_id = ? and ${countingRows("h")} and s.deleted_at is null and s.status = 'alive'
       and s.id in (select sheep_id from sheep_health_records where farm_id = ? and (local_state = 'refused' or (deleted_at is null and next_due_on is not null)))
     order by s.tag_number, h.recorded_on desc, ${momentInOrderSql("h.created_at")} desc, h.id desc`,
    [farmId, farmId],
  );
  const bySheep = new Map<string, { tag: string; name: string | null; records: HealthRecord[] }>();
  for (const row of rows) {
    const animal = bySheep.get(row.sheep_id) ?? { tag: row.tag_number, name: row.name, records: [] };
    animal.records.push(recordOf(row));
    bySheep.set(row.sheep_id, animal);
  }
  const groups = new Map<string, Extract<Reminder, { source: "health" }>>();
  for (const [sheepId, animal] of bySheep) {
    for (const record of latestOfEachCare(animal.records)) {
      if (record.nextDueOn === null || !comesAgain.includes(record.kind)) {
        continue;
      }
      const key = `${careKey(record)}\n${record.nextDueOn}`;
      const title = record.title.trim();
      const group = groups.get(key) ?? { source: "health", care: record.kind, title, day: record.nextDueOn, animals: [] };
      // Of the ways it was written, the same one on every phone and on the server.
      group.title = title < group.title ? title : group.title;
      // Two of its events can ask for one day, where somebody still has to check the later one: it is one animal.
      if (!group.animals.some(({ id }) => id === sheepId)) {
        group.animals.push({ id: sheepId, tag: animal.tag, name: animal.name });
      }
      groups.set(key, group);
    }
  }
  return [...groups.values()].map((group) => ({ ...group, animals: group.animals.sort((first, second) => compareTags(first.tag, second.tag)) }));
}

// The animals of the flock that need help now, the first one noted first.
async function readEmergencies(database: LocalDatabase, farmId: string, today: string): Promise<Reminder[]> {
  const rows = await database.all<
    Record<"id" | "kind" | "title" | "recorded_on" | "sheep_id" | "tag_number", string> & { name: string | null; is_refused: number; is_unsent: number }
  >(
    `select h.id, h.kind, h.title, h.recorded_on, h.sheep_id, s.tag_number, s.name,
       (select e.local_state = 'refused' from sheep_health_records e where e.id = h.id) as is_refused,
       (select e.local_state = 'pending' and (e.updated_at is null or coalesce(json_type(e.local_changes, '$.emergency') is not null, 0))
        from sheep_health_records e where e.id = h.id) as is_unsent
     from ${farmsRows("sheep_health_records", { table: "sheep", by: "sheep_id" })} h join ${farmsRows("sheep")} s on s.id = h.sheep_id
     where h.farm_id = ? and h.emergency = 'open' and h.deleted_at is null and s.deleted_at is null and s.status = 'alive'
     order by h.recorded_on, ${momentInOrderSql("h.created_at")}, h.id`,
    [farmId],
  );
  return rows.map((row) => ({
    source: "emergency",
    recordId: row.id,
    care: row.kind as HealthKind,
    title: row.title.trim(),
    since: row.recorded_on,
    animal: { id: row.sheep_id, tag: row.tag_number, name: row.name },
    ...(row.is_refused ? { isRefused: true } : {}),
    ...(row.is_unsent ? { notSent: true } : {}),
    day: today,
  }));
}

// The lambings expected within two weeks, and those whose day has passed, of the ewes that carry or may.
async function readLambingReminders(database: LocalDatabase, farmId: string, today: string): Promise<Reminder[]> {
  const lambings = await readExpectedLambings(database, farmId, dayAfter(today, lambingSoonDays) ?? today);
  return lambings.map((lambing) => ({ source: "lambing", ...lambing }));
}

// The feed that runs out within the days of its warning, or is out, and the feeds that nobody has counted.
async function readFeedReminders(database: LocalDatabase, farmId: string, today: string): Promise<Reminder[]> {
  const overview = await readFeedOverview(database, farmId, today);
  const toBuy = stocksToWarnOf(overview).map((stock): Reminder => ({
    source: "feed",
    itemId: stock.item.id,
    name: stock.item.name,
    species: stock.item.species,
    status: stock.state.status === "empty" ? "empty" : "low",
    daysOfStock: stock.state.daysLeft,
    ...(stock.neverStocked ? { neverStocked: true } : {}),
    day: stock.state.runsOutOn ?? today,
  }));
  return [
    ...toBuy,
    ...toCount(
      "feed",
      stocksToCount(overview).map(({ item }) => item),
      today,
    ),
  ];
}

// One line for all the stocks of a kind that nobody has counted, for today. None when there are none.
function toCount(stock: "feed" | "supply", items: readonly { id: string; name: string; species: FeedSpecies | null }[], today: string): Reminder[] {
  const [first] = items;
  if (!first) {
    return [];
  }
  const species = items.every((item) => item.species === first.species) ? first.species : null;
  return [{ source: "count", stock, items: items.map(({ id, name }) => ({ id, name })), species, day: today }];
}

// What the upkeep asks for, with the supplies that nobody has counted in one line.
async function readUpkeepReminders(database: LocalDatabase, farmId: string, today: string): Promise<Reminder[]> {
  const uncounted: { id: string; name: string; species: FeedSpecies | null }[] = [];
  const reminders: Reminder[] = [];
  for (const due of await readUpkeepDue(database, farmId, today)) {
    if (due.need === "count") {
      uncounted.push({ id: due.itemId, name: due.name, species: due.species });
    } else {
      reminders.push({ source: "upkeep", ...due });
    }
  }
  return [...reminders, ...toCount("supply", uncounted, today)];
}

// --- The board: the tasks and the reminders by their day ----------------------------------------

// "urgent" is for what someone said cannot wait: an animal in danger, a breakdown that stops the farm.
// "week" is the next seven days, from tomorrow on, and "upcoming" what comes after them.
export type Bucket = "urgent" | "late" | "today" | "week" | "upcoming";

// Where a day falls from today: before it, on it, within the next seven days, or later. Every
// list, every title and every number of the app goes by this one rule.
export function bucketOf(day: string, today: string): Exclude<Bucket, "urgent"> {
  const daysLeft = daysBetween(today, day) ?? 0;
  return daysLeft < 0 ? "late" : daysLeft === 0 ? "today" : daysLeft <= weekDays ? "week" : "upcoming";
}

// A day, the whole days until then, less than 0 when it is late, and the part of the board it is in.
export type Standing = { day: string; daysLeft: number; bucket: Bucket };
export const standsOn = (day: string, today: string): Standing => ({ day, daysLeft: daysBetween(today, day) ?? 0, bucket: bucketOf(day, today) });

// One entry of the board: a task, or a reminder, with the day it is due.
export type BoardItem = ({ source: "task"; task: Task } | Reminder) & Standing;

export type Board = {
  urgent: BoardItem[];
  late: BoardItem[];
  today: BoardItem[];
  week: BoardItem[];
  upcoming: BoardItem[];
  // The tasks that were done, the latest first.
  done: Task[];
  // The cleanings, the services and the repairs of the last weeks, the latest first.
  upkeepDone: UpkeepDone[];
  // The washings that were over in the last weeks.
  washingDone: WashingDone[];
  // The tasks the server refused, to be dealt with first.
  refused: Task[];
};

// Everything that is to do, the most pressing part first.
export const itemsOf = (board: Pick<Board, Bucket>): BoardItem[] => [...board.urgent, ...board.late, ...board.today, ...board.week, ...board.upcoming];

// The tasks that are to do in the farm, each as the farm has it, also where this
// phone said something else that was refused.
export const tasksToDo = (board: Board): Task[] =>
  [...itemsOf(board).flatMap((item) => (item.source === "task" ? [item.task] : [])), ...board.refused.flatMap((task) => task.farms ?? [])].filter(
    (task) => task.completedAt === null,
  );

// Whether a task or a reminder is for the animals looked at.
const inFilter = (species: TaskSpecies | null, filter: TaskFilter) => filter === "all" || species === null || species === filter;
const speciesOf = (item: BoardItem): TaskSpecies | null =>
  item.source === "task" ? item.task.species : item.source === "feed" || item.source === "count" || item.source === "upkeep" ? item.species : "sheep";

// What somebody planned for the very day on which its entry comes back by itself is one thing to do: the task, which says
// then whose turn it is, and not what the app reminds of beside it. Of a task that the server refused something of, that is
// the one the farm has.
function asOneWork(tasks: readonly Task[], reminders: readonly Reminder[]): { tasks: Task[]; reminders: Reminder[] } {
  const turns = new Map<string, OwnTurn>();
  const others = reminders.filter((reminder) => {
    if (reminder.source !== "upkeep" || reminder.need !== "done" || !reminder.plan) {
      return true;
    }
    const { itemId, kind, name, everyDays } = reminder;
    turns.set(reminder.plan.taskId, { itemId, kind, name, everyDays });
    return false;
  });
  const withTurn = (task: Task): Task => {
    const turn = turns.get(task.id);
    return turn ? { ...task, turn } : task;
  };
  return { tasks: tasks.map((task) => (task.refused === null ? withTurn(task) : { ...task, farms: task.farms && withTurn(task.farms) })), reminders: others };
}

// The board of the farm on `today`: the tasks to do and the reminders in
// their four parts, the tasks done, and those the server refused.
export async function readBoard(database: LocalDatabase, farmId: string, today: string): Promise<Board> {
  const washings = await readWashingBoard(database, farmId, today);
  const { tasks, reminders } = asOneWork(await readTasks(database, farmId), [
    ...(await readEmergencies(database, farmId, today)),
    ...(await readHealthReminders(database, farmId)),
    ...(await readLambingReminders(database, farmId, today)),
    ...(await readFeedReminders(database, farmId, today)),
    ...(await readUpkeepReminders(database, farmId, today)),
    ...washings.due.map((due): Reminder => ({ source: "washing", ...due })),
  ]);
  const isUrgent = (item: { source: "task" } | Reminder) => item.source === "emergency" || (item.source === "upkeep" && item.problem?.isUrgent === true);
  // Each is where its day puts it, and nowhere else: also the next time of what was done today, which can be tomorrow.
  const placed = (item: { source: "task"; task: Task } | Reminder, day: string): BoardItem => ({
    ...item,
    ...standsOn(day, today),
    ...(isUrgent(item) ? { bucket: "urgent" } : {}),
  });
  const items = [
    ...tasks.filter((task) => task.completedAt === null && task.refused === null).map((task) => placed({ source: "task", task }, task.dueOn)),
    ...reminders.map((reminder) => placed(reminder, reminder.day)),
  ].sort(
    (first, second) => first.day.localeCompare(second.day) || hourOf(first).localeCompare(hourOf(second)) || titleOf(first).localeCompare(titleOf(second)),
  );
  return {
    // The animals before the tools.
    urgent: [...items.filter((item) => item.source === "emergency"), ...items.filter((item) => item.bucket === "urgent" && item.source !== "emergency")],
    late: items.filter((item) => item.bucket === "late"),
    today: items.filter((item) => item.bucket === "today"),
    week: items.filter((item) => item.bucket === "week"),
    upcoming: items.filter((item) => item.bucket === "upcoming"),
    done: tasks
      .filter((task) => task.completedAt !== null && task.refused === null)
      .sort((first, second) => (second.completedAt ?? "").localeCompare(first.completedAt ?? "")),
    upkeepDone: await readUpkeepDone(database, farmId, today),
    washingDone: washings.done,
    refused: tasks.filter((task) => task.refused !== null),
  };
}

// Of one day, what has an hour comes first, in the order of the clock.
const hourOf = (item: BoardItem) => (item.source === "task" ? (item.task.dueAt ?? "all day") : "all day");

const titleOf = (item: BoardItem) =>
  item.source === "task"
    ? item.task.title
    : item.source === "health" || item.source === "emergency"
      ? item.title
      : item.source === "lambing"
        ? item.ewe.tag
        : item.source === "washing"
          ? (item.ownName ?? item.group)
          : item.source === "count"
            ? (item.items[0]?.name ?? "")
            : item.name;

// The board for the animals looked at: a task or a reminder of the whole farm shows under every choice.
export function boardFor(board: Board, filter: TaskFilter): Board {
  const kept = (items: BoardItem[]) => items.filter((item) => inFilter(speciesOf(item), filter));
  return {
    urgent: kept(board.urgent),
    late: kept(board.late),
    today: kept(board.today),
    week: kept(board.week),
    upcoming: kept(board.upcoming),
    done: board.done.filter((task) => inFilter(task.species, filter)),
    upkeepDone: board.upkeepDone.filter((done) => inFilter(done.species, filter)),
    washingDone: inFilter("sheep", filter) ? board.washingDone : [],
    refused: board.refused.filter((task) => inFilter(task.species, filter)),
  };
}

// What was done, as one list, the latest day first: the tasks, the upkeep, and the washings. A cleaning or a service
// that was done as somebody had planned it is there once, with the tasks that it ended.
export type DoneItem =
  { source: "task"; task: Task; day: string; at: string } | ({ source: "upkeep"; plans?: Task[] } & UpkeepDone) | ({ source: "washing" } & WashingDone);

export function doneOf(board: Board): DoneItem[] {
  const isDoneWith = (task: Task, { entries }: UpkeepDone) => entries.some(({ id }) => task.records?.includes(id));
  const ended = board.done.filter((task) => board.upkeepDone.some((done) => isDoneWith(task, done)));
  const tasks = board.done
    .filter((task) => !ended.includes(task))
    .map((task): DoneItem => {
      const at = task.completedAt ?? "";
      return { source: "task", task, day: at === "" ? task.dueOn : dayOf(new Date(at)), at };
    });
  const upkeep = board.upkeepDone.map((done): DoneItem => {
    const plans = ended.filter((task) => isDoneWith(task, done));
    return { source: "upkeep", ...done, ...(plans.length > 0 ? { plans } : {}) };
  });
  const washings = board.washingDone.map((done): DoneItem => ({ source: "washing", ...done }));
  // Of one day, what was noted last. Moments are written by the phone and by the server: they compare as moments.
  return [...tasks, ...upkeep, ...washings].sort((first, second) => second.day.localeCompare(first.day) || Date.parse(second.at) - Date.parse(first.at));
}

// What is to do today: what cannot wait, what is late and what is for today. The Tasks tab has it on its badge, whatever the animals.
export const countToDo = (board: Pick<Board, "urgent" | "late" | "today">) => board.urgent.length + board.late.length + board.today.length;
// What asks for someone, as Home and the first list of the Tasks tab have it: that, and what comes in the next seven days.
export const toAttend = (board: Pick<Board, Bucket>): BoardItem[] => [...board.urgent, ...board.late, ...board.today, ...board.week];
export const attendBuckets = ["urgent", "late", "today", "week"] as const satisfies readonly Bucket[];
// The last of those seven days.
export const lastDayOfWeek = (today: string): string => dayAfter(today, weekDays) ?? today;

// --- What a person enters ----------------------------------------------------------------------

// notHere         the phone's database is no longer this person's, they are no
//                 longer in this farm, or the phone has no such task or animal
// changed  the task is no longer what the form was opened with
// planned  the same work is to do on that day already: `task` is the one that says so, null where
//          the entry comes back by itself on that day
export type TaskResult = { ok: true } | { ok: false; error: "notHere" | "changed" } | AlreadyPlanned;
type AlreadyPlanned = { ok: false; error: "planned"; task: string | null };

export type TaskValues = {
  title: string;
  kind: TaskKind;
  species: TaskSpecies | null;
  // In the server's words, see dayFromParts.
  dueOn: string;
  health: TaskHealth | null;
  notes: string | null;
  // Left out where a form does not speak of it: a task that is corrected keeps what it has.
  plan?: TaskPlan;
};

const isDay = (day: string) => dayFromParts(partsOfDay(day)) === day;
const kept = (text: string | null) => (text === null || text.trim() === "" ? null : text.trim());

// Throws for what the form checks first.
function checkedTask(values: TaskValues) {
  const title = values.title.trim();
  if (title.length === 0 || title.length > longestTaskTitle) {
    throw new Error(`A task has a title of 1 to ${longestTaskTitle} characters.`);
  }
  if (!taskKinds.includes(values.kind)) {
    throw new Error("The kind of a task is one of the six the app knows.");
  }
  if (!isDay(values.dueOn)) {
    throw new Error("The day of a task is a day of the calendar, written as the server writes one.");
  }
  if (values.health) {
    const healthTitle = values.health.title.trim();
    if (healthTitle.length === 0 || healthTitle.length > 80) {
      throw new Error("What a task writes on the health cards has a title of 1 to 80 characters.");
    }
    for (const later of [values.health.nextDueOn, values.health.withdrawalUntil]) {
      if (later !== null && !isDay(later)) {
        throw new Error("A next due day or a withdrawal day is a day of the calendar.");
      }
    }
  }
  if (values.notes !== null && values.notes.length > longestTaskNotes) {
    throw new Error(`Notes have at most ${longestTaskNotes} characters.`);
  }
  if (values.plan) {
    const { dueAt, remindBefore, repeatDays } = values.plan;
    const isWhole = (number: number | null, least: number, most: number) => number === null || (Number.isInteger(number) && number >= least && number <= most);
    if (dueAt !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(dueAt)) {
      throw new Error("The hour of a task is one of the clock, written as the server writes one.");
    }
    if (!isWhole(remindBefore, 0, mostRemindBefore) || !isWhole(repeatDays, 1, mostRepeatDays)) {
      throw new Error("A task comes back, and is spoken of, after and before a whole number.");
    }
  }
}

const columnsOf = (values: TaskValues) => ({
  title: values.title.trim(),
  kind: values.kind,
  species: values.species,
  due_on: values.dueOn,
  health_kind: values.health?.kind ?? null,
  health_title: values.health ? values.health.title.trim() : null,
  health_next_due_on: values.health?.nextDueOn ?? null,
  health_withdrawal_until: values.health?.withdrawalUntil ?? null,
  notes: kept(values.notes),
  ...(values.plan
    ? {
        due_at: values.plan.dueAt,
        remind_before: values.plan.remindBefore,
        // What is written on the health cards comes back by itself, and a cleaning in its own way.
        repeat_days: values.health || values.kind === "cleaning" ? null : values.plan.repeatDays,
        important: Number(values.plan.isImportant),
        assigned_to: values.plan.assignedTo,
      }
    : {}),
});

const stillTheirs = async (calls: DatabaseCalls, farmId: string, userId: string) =>
  (await belongsTo(calls, userId)) &&
  (await calls.first("select 1 as member from farm_members where farm_id = ? and user_id = ? and deleted_at is null", [farmId, userId])) !== null;

export type NewTask = TaskValues & {
  // Made on the phone, see newId.
  id: string;
  farmId: string;
  // Who enters it: nothing is written when the phone is no longer theirs.
  userId: string;
  // The entry of the upkeep that it is planned from. Then its id is worked out, and the one above says which plan it is.
  planned?: PlannedFrom;
  // The animals it is for, each row under an id made on the phone. None for one thing to do.
  animals: readonly { id: string; sheepId: string }[];
  // The moment by the phone's clock.
  at?: string;
};

// The task that says that this work is to do on that day, another one than `except`. Null when there is none.
async function plannedOn(calls: Pick<DatabaseCalls, "first">, farmId: string, planned: PlannedFrom, day: string, except = ""): Promise<string | null> {
  const found = await calls.first<{ id: string }>(
    `select id from farm_tasks where planned_item_id = ? and due_on = ? and planned_act = ? and farm_id = ?
       and completed_at is null and deleted_at is null and id <> ? order by id limit 1`,
    [planned.item, day, planned.act, farmId, except],
  );
  return found?.id ?? null;
}

// Whether it is to do on that day already, by such a task or by itself.
async function alreadyPlanned(calls: Pick<DatabaseCalls, "first">, farmId: string, planned: PlannedFrom, day: string, except?: string) {
  const task = await plannedOn(calls, farmId, planned, day, except);
  const isThere = task !== null || (planned.act === "done" && (await readTurn(calls, farmId, planned.item))?.dueOn === day);
  return isThere ? ({ ok: false, error: "planned", task } satisfies AlreadyPlanned) : null;
}

// Enters a task, with its animals, on the phone: it shows at once, with or
// without a connection, and the sync sends it when it can. An animal that is
// not in the flock is left out. What is planned from an entry of the upkeep is
// entered once for a day, however often and in whatever language it is asked for.
export async function createTask(database: LocalDatabase, task: NewTask): Promise<TaskResult> {
  checkedTask(task);
  const at = task.at ?? new Date().toISOString();

  return database.inOneTransaction(async (transaction): Promise<TaskResult> => {
    if (!(await stillTheirs(transaction, task.farmId, task.userId))) {
      return { ok: false, error: "notHere" };
    }
    const { planned } = task;
    let from: Record<string, SqlValue> = {};
    if (planned) {
      if (!(await transaction.first("select 1 as found from upkeep_items where id = ? and farm_id = ? and deleted_at is null", [planned.item, task.farmId]))) {
        return { ok: false, error: "notHere" };
      }
      const already = await alreadyPlanned(transaction, task.farmId, planned, task.dueOn);
      if (already) {
        return already;
      }
      // With the last day on which it was done: where somebody did it since, and this phone has not heard of that, the farm
      // knows that the task is done (see 0046_one_work_a_day.sql). Planned once more after it was done, it is to do.
      const turn = planned.act === "done" ? await readTurn(transaction, task.farmId, planned.item) : null;
      from = { planned_item_id: planned.item, planned_act: planned.act, plan_id: task.id, planned_after: turn?.lastDoneOn ?? null };
    }
    const id = planned ? await freePlanId(transaction, planned.item, planned.act, task.dueOn) : task.id;
    await addRow(transaction, "farm_tasks", { id, farm_id: task.farmId, ...columnsOf(task), ...from, completed_at: null, created_at: at, deleted_at: null });
    const seen = new Set<string>();
    for (const animal of task.animals) {
      if (seen.has(animal.sheepId)) {
        continue;
      }
      seen.add(animal.sheepId);
      const inFlock = await transaction.first("select 1 as found from sheep where id = ? and farm_id = ? and deleted_at is null and status = 'alive'", [
        animal.sheepId,
        task.farmId,
      ]);
      if (!inFlock) {
        continue;
      }
      await addRow(transaction, "farm_task_animals", {
        id: animal.id,
        task_id: id,
        sheep_id: animal.sheepId,
        farm_id: task.farmId,
        done_at: null,
        health_record_id: null,
        created_at: at,
        deleted_at: null,
      });
    }
    return { ok: true };
  });
}

// What a person has in view of a task when they open it, the farm's version of it included.
const inViewOf = ({ title, kind, species, dueOn, health, notes, accepted, dueAt, remindBefore, repeatDays, isImportant, assignedTo }: Task) =>
  JSON.stringify([title, kind, species, dueOn, health, notes, accepted ?? null, dueAt, remindBefore, repeatDays, isImportant, assignedTo]);

// Whether a task is still what a form showed, and done or not as it was then.
// Null when the farm has no such task (any more).
export async function isAsOpened(calls: DatabaseCalls, farmId: string, opened: Task): Promise<boolean | null> {
  const found = await calls.first<TaskRow>(`${taskSelect} where t.id = ? and t.farm_id = ? and t.deleted_at is null`, [opened.id, farmId]);
  if (!found) {
    return null;
  }
  const now = taskOf(found);
  return inViewOf(opened) === inViewOf(now) && (opened.completedAt === null) === (now.completedAt === null);
}

// Whether anything was done of a task for several animals that is still to do, also what the
// server refused of this phone: somebody has to settle that first.
export const isBegun = async (calls: DatabaseCalls, taskId: string): Promise<boolean> =>
  (await calls.first("select 1 as found from farm_task_animals where task_id = ? and deleted_at is null and done_at is not null", [taskId])) !== null;

// Corrects a task that was entered. Its animals stay as they are. `opened` is
// the task as the form showed it: a version that came since is not written over.
// What was planned from an entry is not put off to a day on which it is to do already.
export async function correctTask(
  database: LocalDatabase,
  farmId: string,
  taskId: string,
  { opened, ...values }: TaskValues & { opened?: Task },
): Promise<TaskResult> {
  checkedTask(values);
  return database.inOneTransaction(async (transaction): Promise<TaskResult> => {
    const found = await transaction.first<TaskRow>(`${taskSelect} where t.id = ? and t.farm_id = ? and t.deleted_at is null`, [taskId, farmId]);
    if (!found) {
      return { ok: false, error: "notHere" };
    }
    if (opened && inViewOf(opened) !== inViewOf(taskOf(found))) {
      return { ok: false, error: "changed" };
    }
    const planned = plannedIn(found);
    const already =
      planned && found.completed_at === null && values.dueOn !== found.due_on ? await alreadyPlanned(transaction, farmId, planned, values.dueOn, taskId) : null;
    if (already) {
      return already;
    }
    if (!(await changeRowIn(transaction, "farm_tasks", { id: taskId }, columnsOf(values)))) {
      return { ok: false, error: "notHere" };
    }
    await tryAgainIn(transaction, "farm_tasks", { id: taskId });
    return { ok: true };
  });
}

// Removes a task that was entered by mistake, or is no longer wanted. The
// server keeps the row, marked as deleted, and every phone learns of it.
export async function removeTask(database: LocalDatabase, farmId: string, taskId: string, at: string = new Date().toISOString()): Promise<TaskResult> {
  if ((await database.first("select 1 as found from farm_tasks where id = ? and farm_id = ? and deleted_at is null", [taskId, farmId])) === null) {
    return { ok: false, error: "notHere" };
  }
  return (await changeRow(database, "farm_tasks", { id: taskId }, { deleted_at: at })) ? { ok: true } : { ok: false, error: "notHere" };
}

// Marks a task done, or to do again. A task for several animals is done
// through its animals: this is for one thing to do.
//
// `note` is the id of the press that says it is done, by which that press can be taken back
// (see shared-work.ts). To do again is first what this person said themselves: when somebody
// else has done it too, the task is theirs then, and stays done (`stays`). Somebody who
// never said that it was done looked at it, and it is to do again whoever did it.
//
// The answer has a `note` where another press than this one stands for them: one that they took
// back, and say again before the farm has heard of that. An Undo is of that one then.
//
// One that was planned for the day on which its entry comes back by itself is that turn of the entry: the press notes it
// there as well, and takes it back with it (see planned-work.ts).
export async function completeTask(
  database: LocalDatabase,
  farmId: string,
  taskId: string,
  done: boolean,
  at: string = new Date().toISOString(),
  note?: string,
): Promise<TaskResult & { stays?: true; note?: string }> {
  return database.inOneTransaction(async (transaction): Promise<TaskResult & { stays?: true; note?: string }> => {
    const found = await transaction.first<Following & PlannedRow & { completed_at: string | null }>(
      `select ${followingColumns}, planned_item_id, planned_act, completed_at from farm_tasks where id = ? and farm_id = ? and deleted_at is null`,
      [taskId, farmId],
    );
    const me = await accountOn(transaction);
    if (!found || me === null) {
      return { ok: false, error: "notHere" };
    }
    // What the next one takes from this one is not that it is done, nor what it was planned from.
    const { completed_at: doneAt, planned_item_id, planned_act, ...task } = found;
    if (!done) {
      if (doneAt !== null) {
        // One press is taken back, or all that this person said, and never what somebody else did.
        const presses = await pressesOn(transaction, taskId, me);
        const isOwn = note !== undefined || (await hasPartIn(transaction, "farm_tasks", taskId, me));
        const became = isOwn && (await takeBackIn(transaction, "farm_tasks", taskId, { me, note, at }));
        if (became === "changed") return { ok: true, stays: true };
        if (became === "stays") {
          const own = presses.filter((press) => press.isMine && (note === undefined || press.id === note));
          await takeOffRecordsIn(transaction, own, at);
          return { ok: true, stays: true };
        }
        if (!became) await endIn(transaction, "farm_tasks", taskId, { me, at });
        await takeOffRecordsIn(transaction, presses, at);
      }
      await expectNext(transaction, task, null);
      return { ok: true };
    }
    // The farm has it done already: that arrived a moment before the press, from somebody else
    // or from another phone of this person, who says the same now.
    const isDoneAlready = doneAt !== null && !(await isSaidHere(transaction, "farm_tasks", taskId));
    const again = isDoneAlready ? await sayAgainIn(transaction, "farm_tasks", taskId) : null;
    if (again !== null) {
      await noteAgainIn(transaction, again);
      return { ok: true, note: again };
    }
    const word: Record<string, SqlValue> = isDoneAlready
      ? { my_word: written({ asks: "also", note: note ?? null }) }
      : { completed_at: at, note_id: note ?? null, my_word: null };
    const planned = plannedIn({ planned_item_id, planned_act });
    const turn = planned?.act === "done" && !isDoneAlready ? await readTurn(transaction, farmId, planned.item) : null;
    await changeRowIn(transaction, "farm_tasks", { id: taskId }, word);
    if (!isDoneAlready) await expectNext(transaction, task, at);
    if (planned && note !== undefined && turn?.plan?.taskId === taskId) {
      await recordTurnIn(transaction, { farmId, itemId: planned.item, lastDoneOn: turn.lastDoneOn }, { me, note, at });
    }
    return { ok: true };
  });
}

// Puts a task among those to do, whoever says that it is done: a person looked at it. Not beside
// another one that says the same work for that day.
export async function reopenTask(database: LocalDatabase, farmId: string, taskId: string, at: string = new Date().toISOString()): Promise<TaskResult> {
  return database.inOneTransaction(async (transaction): Promise<TaskResult> => {
    const row = await transaction.first<Following & PlannedRow>(
      `select ${followingColumns}, planned_item_id, planned_act from farm_tasks where id = ? and farm_id = ? and deleted_at is null`,
      [taskId, farmId],
    );
    const me = await accountOn(transaction);
    if (!row || me === null) {
      return { ok: false, error: "notHere" };
    }
    const { planned_item_id, planned_act, ...found } = row;
    const planned = plannedIn({ planned_item_id, planned_act });
    const task = planned && (await plannedOn(transaction, farmId, planned, found.due_on, taskId));
    if (task) {
      return { ok: false, error: "planned", task };
    }
    const presses = await pressesOn(transaction, taskId, me);
    if (await endIn(transaction, "farm_tasks", taskId, { me, at })) {
      await takeOffRecordsIn(transaction, presses, at);
      await expectNext(transaction, found, null);
    }
    return { ok: true };
  });
}

// Gives up what the server has not accepted about a task. When that was that it is done,
// there is none to expect after it.
export const undoTaskChange = (database: LocalDatabase, taskId: string): Promise<boolean> =>
  database.inOneTransaction(async (transaction) => {
    const isHere = await dropChangesIn(transaction, "farm_tasks", { id: taskId });
    await dropExpectedAfter(transaction, taskId);
    return isHere;
  });

export type Tick = {
  farmId: string;
  taskId: string;
  // The rows of the animals to tick.
  rowIds: readonly string[];
  // Who ticks: nothing is written when the phone is no longer theirs.
  userId: string;
  // The day, in the server's words, that the health event is dated.
  today: string;
  // Ids for the health events, one per animal, made on the phone (see newId).
  newId: () => string;
  // The moment by the phone's clock.
  at?: string;
};

type TaskHealthRow = { health_kind: string | null; health_title: string | null; health_next_due_on: string | null; health_withdrawal_until: string | null };

// Ticks animals of a task: each row gets its moment, and when the task says
// what to write on the health cards, a health event dated today is recorded
// for each animal and kept by its id on the row. Once every animal is ticked
// the task is done. All in one transaction.
export async function tickAnimals(database: LocalDatabase, tick: Tick): Promise<TaskResult> {
  const at = tick.at ?? new Date().toISOString();
  if (!isDay(tick.today)) {
    throw new Error("The day is a day of the calendar, written as the server writes one.");
  }

  return database.inOneTransaction(async (transaction): Promise<TaskResult> => {
    if (!(await stillTheirs(transaction, tick.farmId, tick.userId))) {
      return { ok: false, error: "notHere" };
    }
    const task = await transaction.first<TaskHealthRow>(
      "select health_kind, health_title, health_next_due_on, health_withdrawal_until from farm_tasks where id = ? and farm_id = ? and deleted_at is null",
      [tick.taskId, tick.farmId],
    );
    if (!task) {
      return { ok: false, error: "notHere" };
    }
    // Returning an error does not roll a transaction back. Check the entire
    // selection before writing even the first dose, including bulk actions.
    const selected = new Map<string, string>();
    for (const rowId of new Set(tick.rowIds)) {
      const row = await transaction.first<{ sheep_id: string; done_at: string | null }>(
        `select a.sheep_id,a.done_at from farm_task_animals a join sheep s on s.id=a.sheep_id and s.farm_id=a.farm_id
         where a.id=? and a.task_id=? and a.farm_id=? and a.deleted_at is null and ${eligible}`,
        [rowId, tick.taskId, tick.farmId],
      );
      if (!row) return { ok: false, error: "notHere" };
      if (!row.done_at) selected.set(rowId, row.sheep_id);
    }
    // What the task plans next is kept when it is still to come: the server
    // refuses a next due day or a withdrawal day before the day of the event.
    const later = (day: string | null) => (day !== null && day >= tick.today ? day : null);
    const care =
      task.health_kind !== null && task.health_title !== null
        ? {
            kind: task.health_kind,
            title: task.health_title,
            recorded_on: tick.today,
            next_due_on: later(task.health_next_due_on),
            withdrawal_until: later(task.health_withdrawal_until),
          }
        : null;
    for (const [rowId, sheepId] of selected) {
      if (await tickedAgain(transaction, rowId, care)) continue;
      let healthRecordId: string | null = null;
      if (care) {
        healthRecordId = tick.newId();
        await addRow(transaction, "sheep_health_records", {
          id: healthRecordId,
          farm_id: tick.farmId,
          sheep_id: sheepId,
          ...care,
          notes: null,
          created_at: at,
          deleted_at: null,
        });
      }
      await changeRowIn(transaction, "farm_task_animals", { id: rowId }, { done_at: at, health_record_id: healthRecordId });
      // An undo that waits under this tick keeps the care it was for.
      const removed = await removedCareOf(transaction, rowId);
      const observed = {
        ...(healthRecordId ? { due: task.health_next_due_on, until: task.health_withdrawal_until } : {}),
        ...(removed ? { removed } : {}),
      };
      await transaction.run(
        `insert into task_checks(item_id,farm_id,health_id,observed_plan) values(?,?,?,?)
        on conflict(item_id) do update set health_id=excluded.health_id,observed_plan=excluded.observed_plan`,
        [rowId, tick.farmId, healthRecordId, Object.keys(observed).length > 0 ? JSON.stringify(observed) : null],
      );
    }
    return { ok: true };
  });
}

// Unticks an animal of a task: the row loses its moment, the health event the
// tick wrote leaves the animal (the server keeps it, marked as deleted), and
// the task is to do again.
export async function untickAnimal(database: LocalDatabase, farmId: string, rowId: string, at: string = new Date().toISOString()): Promise<TaskResult> {
  return database.inOneTransaction(async (transaction): Promise<TaskResult> => {
    const row = await transaction.first<ChecklistRow & { done_at: string | null }>(
      "select id, done_at, health_record_id, updated_at from farm_task_animals where id = ? and farm_id = ? and deleted_at is null",
      [rowId, farmId],
    );
    if (!row) {
      return { ok: false, error: "notHere" };
    }
    if (row.done_at !== null) {
      await undoTick(transaction, farmId, row, at);
    }
    return { ok: true };
  });
}
