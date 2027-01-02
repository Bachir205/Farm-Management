// The health of an animal as the screens show it, read from the phone's own
// database, and what a person enters about it there: a vaccination, a
// treatment, a deworming or a visit of the vet, each with its day, the day the
// next one is due, and the day until which the animal must not be sold. Like
// every "...-records.ts" file, this one is run by the tests in Node on a real
// SQLite: it imports types with "import type", and values from files named by
// their path with the ".ts" at the end.
import type { LocalDatabase } from "@/lib/db/local-database";

import { dayFromParts, daysBetween, partsOfDay } from "../../lib/calendar-date.ts";
import { checkedCost, ownCost, readCost, writeCost, type Cost } from "../farm/finance/cost-records.ts";
import { belongsTo } from "../../lib/db/account.ts";
import { answerIn, answerText, careColumns, saysUndone, undoneText } from "../../lib/sync/care-answers.ts";
import { addRow, changeRowIn, dropChangesIn, tryAgainIn } from "../../lib/sync/local-changes.ts";
import { has, isMadeHere, readChanges, type LocalChanges } from "../../lib/sync/rows.ts";
import { momentInOrder, momentInOrderSql } from "../../lib/sync/server-time.ts";
import { syncedTables } from "../../lib/sync/tables.ts";
import { dropCheckIn, releaseCare, undoTick, type ChecklistRow } from "../../lib/sync/task-checks.ts";
import { notBornYet } from "./birth-day.ts";

// The tables the health of an animal depends on: read them again when one changes.
export const healthTables = ["sheep", "sheep_health_records", "farm_tasks", "farm_task_animals"] as const;

export type HealthKind = "vaccination" | "treatment" | "deworming" | "vet_visit";
export const healthKinds: readonly HealthKind[] = ["vaccination", "treatment", "deworming", "vet_visit"];

// The limits the form holds to. The server has the same rules.
export const longestHealthTitle = 80;
export const longestHealthNotes = 1000;
// A vaccination or a deworming due within this many days is said to be due.
export const dueSoonDays = 7;

// Why the server would not take what this phone said of an event.
export type RefusedHealth = {
  // The server never had this event: giving it up takes it off the phone.
  isNew: boolean;
  // The event is removed on this phone, and the server keeps it.
  removal: boolean;
  // It keeps it because someone else reported or corrected the same care since.
  reported?: true;
  otherDose?: boolean;
  // The farm has the animal born after the day of the event.
  unborn?: true;
};

// One more side of a question: its two dates and, only where they differ
// from what the event says, what was given and the day it was given.
export type CarePlan = { due: string | null; until: string | null; kind?: string; title?: string; day?: string };

// What there is to check about an event, side by side: what was recorded at
// the tick ("was") and what the task said at delivery ("now").
export type PlanReview = {
  wasDue: string | null;
  nowDue: string | null;
  wasUntil: string | null;
  nowUntil: string | null;
  // Two people each confirmed a care: "was" is the answer that came first, "now" the other one.
  choices?: true;
  // Sides someone else recorded or confirmed besides those two.
  more?: CarePlan[];
  // All four, when the care itself differs: another product or another kind.
  // Both of "now" are null for a task that plans no care any more.
  wasKind?: string | null;
  wasTitle?: string | null;
  nowKind?: string | null;
  nowTitle?: string | null;
  // Both, when two people confirmed different days for the event.
  wasDay?: string;
  nowDay?: string;
};

export type HealthRecord = {
  checklistId?: string;
  review?: PlanReview;
  id: string;
  sheepId: string;
  kind: HealthKind;
  title: string;
  // The day it was done, in the server's words ("2026-12-14").
  day: string;
  // The day the next one is due, for a vaccination or a deworming the farm plans again.
  nextDueOn: string | null;
  // Until when the animal must not be sold, after a treatment.
  withdrawalUntil: string | null;
  notes: string | null;
  // The moment it was noted: of one day, the last one counts.
  notedAt?: string;
  // The animal needs help: "open" until someone says that it is over, which stays on
  // the card. Not there for any other event.
  emergency?: "open" | "over";
  // The farm does not know yet that it is one: it still waits on this phone.
  notSent?: true;
  // Set when the server refused what this phone said of this event.
  refused: RefusedHealth | null;
  // What the farm has of an event whose correction or removal was refused:
  // someone else's version, for the person who chooses.
  accepted?: AcceptedCare | "removed";
};

export type AcceptedCare = Pick<HealthRecord, "kind" | "title" | "day" | "nextDueOn" | "withdrawalUntil" | "review" | "emergency"> & {
  // Only where this phone changed them: otherwise both versions have the same.
  notes?: string | null;
};

export type HealthRow = {
  checklist_id?: string | null;
  plan_review: string | null;
  emergency: string | null;
  id: string;
  sheep_id: string;
  kind: string;
  title: string;
  recorded_on: string;
  next_due_on: string | null;
  withdrawal_until: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string | null;
  deleted_at: string | null;
  local_state: string;
  local_changes: string | null;
  other_dose: number;
  reported: number;
  unborn: number;
};

const refusedAs = (name: string, code: string) =>
  `case when json_valid(${name}.local_error) then json_extract(${name}.local_error,'$.code')='${code}' else 0 end`;

// What a reading asks of the events, under the name it gives their table.
export const healthColumnsOf = (name: string) =>
  [
    ...["id", "sheep_id", "kind", "title", "recorded_on", "next_due_on", "withdrawal_until", "plan_review", "emergency", "notes"],
    ...["created_at", "updated_at", "deleted_at", "local_state", "local_changes"],
  ]
    .map((column) => `${name}.${column}`)
    .join(", ") +
  `, ${refusedAs(name, "otherDose")} as other_dose, ${refusedAs(name, "careReported")} as reported,
      coalesce(${name}.local_error like '%${notBornYet}%', 0) as unborn`;
const healthColumns = healthColumnsOf("sheep_health_records");
// The events that say something of an animal: those it has, and those the
// farm keeps although this phone removed them (see standingCare).
export const countingRows = (name: string) => `(${name}.deleted_at is null or (${name}.local_state = 'refused' and ${name}.updated_at is not null))`;

// The question the server asks about an event, with the id it gave it. None
// while this phone's answer waits for the server, or its removal: the person
// has decided.
function questionIn(text: string | null): { id: string | null; review: PlanReview } | null {
  if (!text || answerIn(text) || saysUndone(text)) {
    return null;
  }
  const stored = JSON.parse(text) as Record<string, unknown>;
  const day = (value: unknown) => (typeof value === "string" ? value : null);
  const more = Array.isArray(stored.more)
    ? stored.more.map((side: Record<string, unknown> | null): CarePlan => ({
        due: day(side?.due),
        until: day(side?.until),
        ...(typeof side?.kind === "string" && typeof side.title === "string" ? { kind: side.kind, title: side.title } : {}),
        ...(typeof side?.day === "string" ? { day: side.day } : {}),
      }))
    : [];
  const otherCare = ["wasKind", "wasTitle", "nowKind", "nowTitle"].every((name) => has(stored, name));
  return {
    id: typeof stored.id === "string" ? stored.id : null,
    review: {
      wasDue: day(stored.wasDue),
      nowDue: day(stored.nowDue),
      wasUntil: day(stored.wasUntil),
      nowUntil: day(stored.nowUntil),
      ...(stored.choices === true ? { choices: true } : {}),
      ...(more.length > 0 ? { more } : {}),
      ...(otherCare ? { wasKind: day(stored.wasKind), wasTitle: day(stored.wasTitle), nowKind: day(stored.nowKind), nowTitle: day(stored.nowTitle) } : {}),
      ...(typeof stored.wasDay === "string" && typeof stored.nowDay === "string" ? { wasDay: stored.wasDay, nowDay: stored.nowDay } : {}),
    },
  };
}

// What kind of question an event carries, which decides the words around it.
//   plan     the event says what was reported, and the task plans something
//            else now, or nothing: nobody reported the other side
//   reports  another person reported the same tick differently: another
//            product, another kind or another day than this event says
//   answers  two people confirmed it differently
//   dates    only the two dates differ
export type QuestionKind = "plan" | "reports" | "answers" | "dates";
export function questionKindOf(record: Pick<HealthRecord, "kind" | "title" | "review">): QuestionKind | null {
  const review = record.review;
  if (!review) {
    return null;
  }
  if (review.choices) {
    return "answers";
  }
  if (review.wasKind !== undefined) {
    return review.wasKind === record.kind && review.wasTitle === record.title ? "plan" : "reports";
  }
  return review.wasDay !== undefined ? "reports" : "dates";
}

// Two readings of the same question, whatever the order of their entries.
const sameQuestion = (first: PlanReview, second: PlanReview) => {
  const parts = (review: PlanReview) =>
    JSON.stringify([
      review.wasDue,
      review.nowDue,
      review.wasUntil,
      review.nowUntil,
      review.choices === true,
      (review.more ?? []).map((side) => [side.due, side.until, side.kind ?? null, side.title ?? null, side.day ?? null]),
      [review.wasKind, review.wasTitle, review.nowKind, review.nowTitle].map((value) => (value === undefined ? "" : value)),
      [review.wasDay ?? null, review.nowDay ?? null],
    ]);
  return parts(first) === parts(second);
};

// What an event says of an animal that needs help, or needed it.
const emergencyIn = (said: string | null): Pick<HealthRecord, "emergency"> => (said === "open" || said === "over" ? { emergency: said } : {});

// Whether an emergency that is open here is still to be told to the farm: nobody is alerted before that.
const isUnsent = (row: Pick<HealthRow, "emergency" | "local_state" | "updated_at" | "local_changes">) =>
  row.emergency === "open" &&
  row.local_state === "pending" &&
  (row.updated_at === null || has(readChanges(row.local_changes, syncedTables.sheep_health_records), "emergency"));

// The farm's version of an event, kept beside what this phone said of it.
function acceptedOf(row: HealthRow): AcceptedCare | "removed" | undefined {
  if (row.local_state !== "refused" || row.updated_at === null) {
    return undefined;
  }
  const before = readChanges(row.local_changes, syncedTables.sheep_health_records);
  if (Object.keys(before).length === 0) {
    return undefined;
  }
  const said = <Column extends keyof HealthRow>(column: Column) => (has(before, column) ? before[column] : row[column]) as HealthRow[Column];
  if (said("deleted_at") !== null) {
    return "removed";
  }
  const review = questionIn(said("plan_review"))?.review;
  return {
    kind: said("kind") as HealthKind,
    title: said("title"),
    day: said("recorded_on"),
    nextDueOn: said("next_due_on"),
    withdrawalUntil: said("withdrawal_until"),
    ...emergencyIn(said("emergency")),
    ...(has(before, "notes") ? { notes: said("notes") } : {}),
    ...(review ? { review } : {}),
  };
}

export const recordOf = (row: HealthRow): HealthRecord => {
  const review = questionIn(row.plan_review)?.review;
  const accepted = acceptedOf(row);
  return {
    ...(row.checklist_id ? { checklistId: row.checklist_id } : {}),
    ...(review ? { review } : {}),
    id: row.id,
    sheepId: row.sheep_id,
    kind: row.kind as HealthKind,
    title: row.title,
    day: row.recorded_on,
    nextDueOn: row.next_due_on,
    withdrawalUntil: row.withdrawal_until,
    notes: row.notes,
    notedAt: row.created_at,
    ...emergencyIn(row.emergency),
    ...(isUnsent(row) ? { notSent: true } : {}),
    refused:
      row.local_state === "refused"
        ? {
            isNew: isMadeHere(syncedTables.sheep_health_records, row),
            removal: row.deleted_at !== null,
            ...(row.reported ? { reported: true } : {}),
            ...(row.other_dose ? { otherDose: true } : {}),
            ...(row.unborn ? { unborn: true as const } : {}),
          }
        : null,
    ...(accepted ? { accepted } : {}),
  };
};

// The health events of an animal, the latest first. An event noted on this
// phone is there at once, before the server knows. One that was removed is
// gone, unless the server refused its removal: it is then still the animal's,
// and waits for someone.
export async function readHealth(database: Pick<LocalDatabase, "all">, farmId: string, sheepId: string): Promise<HealthRecord[]> {
  const rows = await database.all<HealthRow>(
    `select ${healthColumns} from sheep_health_records
     where sheep_id = ? and farm_id = ? and (deleted_at is null or local_state = 'refused')
     order by recorded_on desc, ${momentInOrderSql("created_at")} desc, id desc`,
    [sheepId, farmId],
  );
  return rows.map(recordOf);
}

// Only an active checklist can be opened for undo. Use the exact link,
// not the product, date or current task plan.
const activeChecklist = `select a.task_id from farm_task_animals a join farm_tasks t on a.task_id=t.id and a.farm_id=t.farm_id
  where a.farm_id=sheep_health_records.farm_id and a.sheep_id=sheep_health_records.sheep_id
    and a.health_record_id=sheep_health_records.id and a.done_at is not null
    and a.deleted_at is null and t.deleted_at is null limit 1`;

// One event, for the form that corrects it. Null when the farm has no such event.
export async function readHealthEntry(database: LocalDatabase, farmId: string, recordId: string): Promise<HealthRecord | null> {
  const row = await database.first<HealthRow>(
    `select ${healthColumns}, (${activeChecklist}) as checklist_id from sheep_health_records where id = ? and farm_id = ? and deleted_at is null`,
    [recordId, farmId],
  );
  return row ? recordOf(row) : null;
}

// --- What the events say of the animal ---------------------------------------------------------

type StandingCare = HealthRecord & { farmRemoved?: true };

// The events as they count for the animal, whatever waits for a decision.
//
// While this phone's version of an event is refused, the farm's version is
// what the other phones go by: its care and its reminder count here too. The
// animal is held back until the later day of the two, as nobody has decided
// that the earlier one is right. An event the farm removed while this phone
// corrected it still holds the animal back, and settles no reminder.
export function standingCare(records: readonly HealthRecord[]): StandingCare[] {
  const standing: StandingCare[] = [];
  for (const record of records) {
    if (record.refused?.otherDose) {
      continue;
    }
    const { accepted } = record;
    if (accepted === "removed") {
      standing.push({ ...record, farmRemoved: true });
    } else if (accepted) {
      const { review: _own, emergency: _mine, ...rest } = record;
      const own = record.refused?.removal ? null : record.withdrawalUntil;
      const theirs = accepted.withdrawalUntil;
      standing.push({ ...rest, ...accepted, withdrawalUntil: own !== null && (theirs === null || own > theirs) ? own : theirs });
    } else if (!record.refused?.removal) {
      standing.push(record);
    }
  }
  return standing;
}

export type Withdrawal = {
  // Until when the animal must not be sold.
  until: string;
  // The treatment that says so: its day and its title.
  day: string;
  title: string;
};

// The withdrawal period the animal is in on `today`: the one that ends last,
// with the treatment it comes from. Null when it may be sold.
export function withdrawalOf(records: readonly HealthRecord[], today: string): Withdrawal | null {
  let found: Withdrawal | null = null;
  for (const record of standingCare(records)) {
    // Days written this way compare as texts.
    if (record.withdrawalUntil !== null && record.withdrawalUntil >= today && (found === null || record.withdrawalUntil > found.until)) {
      found = { until: record.withdrawalUntil, day: record.day, title: record.title };
    }
  }
  return found;
}

// What the care of an animal says against its sale on one day.
export type SaleHold = {
  recordId: string;
  // The care that says so.
  title: string;
  day: string;
  // The last day on which the animal must not be sold. Null where nobody has settled on one.
  until: string | null;
  // The dates of this care are still to be checked: nobody knows when it ends.
  isUnsure: boolean;
};

// Every care that holds the animal back on `saleDay`: a withdrawal period that has that day in it,
// its last one included, or one whose dates are disputed, whatever they say. What was given after
// that day says nothing of it. The one that ends last comes first.
export function saleHoldsOn(records: readonly HealthRecord[], saleDay: string): SaleHold[] {
  return standingCare(records)
    .flatMap((record): SaleHold[] => {
      const { review } = record;
      // The day of the care can be in question too: the first one counts.
      const days = [record.day, review?.wasDay, review?.nowDay, ...(review?.more ?? []).map((side) => side.day)].filter((day) => day !== undefined);
      const isUnsure = disputedWithdrawal(record);
      const isIn = record.withdrawalUntil !== null && record.withdrawalUntil >= saleDay;
      // Days written this way compare as texts.
      return days.some((day) => day <= saleDay) && (isUnsure || isIn)
        ? [{ recordId: record.id, title: record.title, day: record.day, until: record.withdrawalUntil, isUnsure }]
        : [];
    })
    .sort((one, other) => (other.until ?? "9").localeCompare(one.until ?? "9") || one.recordId.localeCompare(other.recordId));
}

// What a person has looked at of them, as one text: the same again means that nothing has changed since.
export const holdsSeen = (holds: readonly SaleHold[]): string =>
  JSON.stringify(holds.map(({ recordId, day, until, isUnsure }) => [recordId, day, until, isUnsure]));

// Events of the same vaccine or product are one line of care: the latest of
// them says when the next is due. "Sheep pox" and "sheep pox " are the same.
export const careKey = (record: Pick<HealthRecord, "kind" | "title">) =>
  `${record.kind}\n${Array.from(record.title.trim(), (letter) => (letter === "İ" ? "i" : letter.toLowerCase())).join("")}`;

// An event whose care a person still has to check: it was ticked on a task
// that planned something else, or someone reported another product for the
// same tick. Until someone decides, nobody knows that this care was given.
export const careToCheck = (record: Pick<HealthRecord, "review">) => record.review?.wasKind !== undefined;

// Of two events, which one counts: the one of the later day, and within a day the
// one that was noted last. The server has the same order (private.reminder_items).
// The day can be the farm's, not the one this phone shows: the order the events
// were read in says nothing then.
const latestFirst = (first: HealthRecord, second: HealthRecord) => {
  if (first.day !== second.day) {
    return first.day < second.day ? 1 : -1;
  }
  const [one, other] = [first, second].map(({ notedAt, id }) => (notedAt === undefined ? null : `${momentInOrder(notedAt)} ${id}`));
  return one === null || other === null || one === other ? 0 : one < other ? 1 : -1;
};

// The events that still say when a vaccine or a product is due, the latest
// first: the latest of each, and before it whatever an event still to be
// checked has not settled. Such an event ends no reminder: a vaccine that a
// task planned and nobody confirmed is still due. Nor does one that the server
// refused as a new one: the farm does not know of it, and goes on being
// reminded. Only the kinds that come again have a next due day that matters.
export function latestOfEachCare(records: readonly HealthRecord[]): HealthRecord[] {
  const settled = new Set<string>();
  const latest: HealthRecord[] = [];
  const known = standingCare(records).filter((record) => !record.refused?.isNew);
  for (const record of known.sort(latestFirst)) {
    const key = careKey(record);
    if (settled.has(key)) {
      continue;
    }
    latest.push(record);
    if (!careToCheck(record) && !record.farmRemoved) {
      settled.add(key);
    }
  }
  return latest;
}

export type DueStatus = "overdue" | "dueSoon" | "upToDate";

export type Due = {
  record: HealthRecord;
  day: string;
  // Days from today to the due day: under zero when it has passed.
  daysLeft: number;
  status: DueStatus;
};

const dueOf = (record: HealthRecord, today: string): Due | null => {
  if (record.nextDueOn === null) {
    return null;
  }
  // Both are days the server wrote: the count is never null.
  const daysLeft = daysBetween(today, record.nextDueOn) ?? 0;
  return { record, day: record.nextDueOn, daysLeft, status: daysLeft < 0 ? "overdue" : daysLeft <= dueSoonDays ? "dueSoon" : "upToDate" };
};

// What is due for this event's vaccine or product, when this event still
// says so and plans a next one. Null for the others: an older event of a
// vaccine given again since has nothing due any more.
export function dueStatusOf(record: HealthRecord, records: readonly HealthRecord[], today: string): Due | null {
  const latest = latestOfEachCare(records).find((candidate) => candidate.id === record.id);
  return latest ? dueOf(latest, today) : null;
}

// The next thing due for the animal: the soonest next due day among the
// latest events of each vaccine or product, overdue ones first. Null when
// nothing is planned.
export function nextDueOf(records: readonly HealthRecord[], today: string): Due | null {
  let soonest: Due | null = null;
  for (const record of latestOfEachCare(records)) {
    const due = dueOf(record, today);
    if (due && (soonest === null || due.day < soonest.day)) {
      soonest = due;
    }
  }
  return soonest;
}

// What the list of the flock says of an animal's health, when there is
// something to say: a withdrawal period, which comes first, that it needs help
// now, or a vaccination or a deworming due within a week or overdue.
// If the dates disagree, even the later date expiring is not a review.
export const withdrawalDiffers = (review: PlanReview) =>
  [review.nowUntil, ...(review.more ?? []).map((pair) => pair.until)].some((until) => until !== review.wasUntil);
export const disputedWithdrawal = (record: HealthRecord) => !!record.review && withdrawalDiffers(record.review);

// The events that say the animal needs help now, the last one first: as the farm has them,
// where the server refused what this phone said of one. Each is closed by itself.
export const emergenciesOf = (records: readonly HealthRecord[]): HealthRecord[] =>
  standingCare(records).filter((record) => record.emergency === "open" && !record.farmRemoved);
// The last of them. Null when nobody waits for any.
export const emergencyOf = (records: readonly HealthRecord[]): HealthRecord | null => emergenciesOf(records)[0] ?? null;

export type HealthFlag =
  { kind: "review" } | { kind: "withdrawal"; until: string } | { kind: "emergency" } | { kind: "due"; care: HealthKind; day: string; daysLeft: number };

export function healthFlagOf(records: readonly HealthRecord[], today: string): HealthFlag | null {
  const withdrawal = withdrawalOf(records, today);
  if (withdrawal) {
    return { kind: "withdrawal", until: withdrawal.until };
  }
  if (emergencyOf(records)) {
    return { kind: "emergency" };
  }
  if (standingCare(records).some(disputedWithdrawal)) return { kind: "review" };
  const due = nextDueOf(records, today);
  return due && due.status !== "upToDate" ? { kind: "due", care: due.record.kind, day: due.day, daysLeft: due.daysLeft } : null;
}

// The events of every animal of the farm that has some, by the animal's id,
// the latest first, in one reading.
export async function readHealthOfAll(database: Pick<LocalDatabase, "all">, farmId: string): Promise<Map<string, HealthRecord[]>> {
  const rows = await database.all<HealthRow>(
    `select ${healthColumns} from sheep_health_records
     where farm_id = ? and ${countingRows("sheep_health_records")}
     order by sheep_id, recorded_on desc, ${momentInOrderSql("created_at")} desc, id desc`,
    [farmId],
  );
  const bySheep = new Map<string, HealthRecord[]>();
  for (const row of rows) {
    const records = bySheep.get(row.sheep_id) ?? [];
    records.push(recordOf(row));
    bySheep.set(row.sheep_id, records);
  }
  return bySheep;
}

// The flags of every animal of the flock that has one, by the animal's id: the
// list shows them beside the animals. A plain object, not a Map: a reading is
// compared with the one before as JSON (see useLocalQuery).
export async function readHealthFlags(database: LocalDatabase, farmId: string, today: string): Promise<Record<string, HealthFlag>> {
  const flags: Record<string, HealthFlag> = {};
  for (const [sheepId, records] of await readHealthOfAll(database, farmId)) {
    const flag = healthFlagOf(records, today);
    if (flag) {
      flags[sheepId] = flag;
    }
  }
  return flags;
}

// The three parts of the health section: the vaccines, the treatments with
// the dewormings, and the visits of the vet.
export type HealthGroup = "vaccines" | "treatments" | "vetVisits";
export const groupOf = (kind: HealthKind): HealthGroup => (kind === "vaccination" ? "vaccines" : kind === "vet_visit" ? "vetVisits" : "treatments");

export function groupHealth(records: readonly HealthRecord[]): Record<HealthGroup, HealthRecord[]> {
  const groups: Record<HealthGroup, HealthRecord[]> = { vaccines: [], treatments: [], vetVisits: [] };
  for (const record of records) {
    groups[groupOf(record.kind)].push(record);
  }
  return groups;
}

// --- What a person enters ----------------------------------------------------------------------

// dayBeforeBirth  the day of the event is before the birth of the animal
// notHere         the phone's database is no longer this person's, they are no
//                 longer in this farm, or the phone has no such animal or event
// changed         the event is no longer what the form was opened with
export type HealthResult = { ok: true } | { ok: false; error: "dayBeforeBirth" | "notHere" | "checklist" | "review" | "changed" };

export type HealthEntry = {
  confirmReview?: PlanReview;
  // The event as the form showed it when it was opened. The form writes all it
  // holds: a sync that brought another version meanwhile is not written over.
  opened?: HealthRecord;
  kind: HealthKind;
  title: string;
  // In the server's words ("2026-12-14"), see dayFromParts.
  day: string;
  nextDueOn: string | null;
  withdrawalUntil: string | null;
  notes: string | null;
  // Whether the animal needs help now. Left out, what the event says of it stays.
  isEmergency?: boolean;
  // What it cost, from the owner's phone only: left out, the cost is not
  // touched. And the cost as the form showed it, null when it had none.
  cost?: Cost;
  openedCost?: Cost | null;
};

const isDay = (day: string) => dayFromParts(partsOfDay(day)) === day;

// Throws for what the screen checks first.
function checked(entry: HealthEntry) {
  if (!healthKinds.includes(entry.kind)) {
    throw new Error("The kind of a health event is one of the four the app knows.");
  }
  const title = entry.title.trim();
  if (title.length === 0 || title.length > longestHealthTitle) {
    throw new Error(`A health event has a title of 1 to ${longestHealthTitle} characters.`);
  }
  if (!isDay(entry.day)) {
    throw new Error("The day is not a day of the calendar, written as the server writes one.");
  }
  for (const later of [entry.nextDueOn, entry.withdrawalUntil]) {
    // Days written this way compare as texts.
    if (later !== null && (!isDay(later) || later < entry.day)) {
      throw new Error("A next due day or a withdrawal day is a day of the calendar, not before the day of the event.");
    }
  }
  if (entry.notes !== null && entry.notes.length > longestHealthNotes) {
    throw new Error(`Notes have at most ${longestHealthNotes} characters.`);
  }
  checkedCost(entry.cost);
}

const valuesOf = (entry: HealthEntry) => ({
  kind: entry.kind,
  title: entry.title.trim(),
  recorded_on: entry.day,
  next_due_on: entry.nextDueOn,
  withdrawal_until: entry.withdrawalUntil,
  notes: entry.notes === null || entry.notes.trim() === "" ? null : entry.notes.trim(),
});

// An emergency that is over stays one that was: its card says so.
const emergencyTyped = ({ isEmergency }: HealthEntry, before: string | null): Record<string, string | null> =>
  isEmergency === undefined ? {} : { emergency: isEmergency ? "open" : before === null ? null : "over" };

export type NewHealth = HealthEntry & {
  // Made on the phone, see newId.
  id: string;
  farmId: string;
  sheepId: string;
  // Who notes it: nothing is written when the phone is no longer theirs.
  userId: string;
  // The moment by the phone's clock.
  at?: string;
};

// Records a health event for an animal, on the phone: it shows at once, with
// or without a connection, and the sync sends it when it can.
export async function recordHealth(database: LocalDatabase, event: NewHealth): Promise<HealthResult> {
  checked(event);
  const at = event.at ?? new Date().toISOString();

  return database.inOneTransaction(async (transaction): Promise<HealthResult> => {
    const stillTheirs =
      (await belongsTo(transaction, event.userId)) &&
      (await transaction.first("select 1 as member from farm_members where farm_id = ? and user_id = ? and deleted_at is null", [
        event.farmId,
        event.userId,
      ])) !== null;
    if (!stillTheirs) {
      return { ok: false, error: "notHere" };
    }
    const animal = await transaction.first<{ birth_date: string | null }>("select birth_date from sheep where id = ? and farm_id = ? and deleted_at is null", [
      event.sheepId,
      event.farmId,
    ]);
    if (!animal) {
      return { ok: false, error: "notHere" };
    }
    if (animal.birth_date !== null && event.day < animal.birth_date) {
      return { ok: false, error: "dayBeforeBirth" };
    }
    await addRow(transaction, "sheep_health_records", {
      id: event.id,
      farm_id: event.farmId,
      sheep_id: event.sheepId,
      ...valuesOf(event),
      ...emergencyTyped(event, null),
      created_at: at,
      deleted_at: null,
    });
    await writeCost(transaction, { table: "sheep_health_records", id: event.id, farmId: event.farmId }, "care", event.cost, at);
    return { ok: true };
  });
}

// What an event cost, for the form that corrects it. An event that a tick
// writes has no cost before the farm has answered: it can take the place of one
// that is there already, and what would be written of this one would be lost.
export async function readHealthCost(database: LocalDatabase, recordId: string): Promise<{ cost: Cost | null; waits: boolean }> {
  const tick = await database.first("select 1 as found from task_checks where health_id = ?", [recordId]);
  return { cost: await readCost(database, recordId), waits: tick !== null };
}

// What a person has in view of an event when they open it, the farm's version of it included.
const inViewOf = ({ kind, title, day, nextDueOn, withdrawalUntil, notes, accepted, emergency }: HealthRecord) =>
  JSON.stringify([kind, title, day, nextDueOn, withdrawalUntil, notes, accepted ?? null, emergency ?? null]);

// Corrects an event that was recorded. One the server refused gets another
// try with its new values.
export async function correctHealth(
  database: LocalDatabase,
  farmId: string,
  recordId: string,
  entry: HealthEntry,
  // The moment by the phone's clock, for a cost that is noted for the first time.
  at: string = new Date().toISOString(),
): Promise<HealthResult> {
  checked(entry);

  return database.inOneTransaction(async (transaction): Promise<HealthResult> => {
    const found = await transaction.first<HealthRow & { birth_date: string | null }>(
      `select ${healthColumnsOf("h")}, s.birth_date from sheep_health_records h join sheep s on s.id = h.sheep_id
       where h.id = ? and h.farm_id = ? and h.deleted_at is null
         and case when json_valid(h.local_error) then json_extract(h.local_error,'$.code') is not 'otherDose' else 1 end`,
      [recordId, farmId],
    );
    if (!found) {
      return { ok: false, error: "notHere" };
    }
    if (found.birth_date !== null && entry.day < found.birth_date) {
      return { ok: false, error: "dayBeforeBirth" };
    }
    // An ordinary save (including one from a form opened before sync) is
    // not consent to shorten a disputed restriction.
    const question = questionIn(found.plan_review);
    if (question || entry.confirmReview) {
      if (!question?.id || !entry.confirmReview || !sameQuestion(question.review, entry.confirmReview)) return { ok: false, error: "review" };
    }
    const cost = await ownCost(transaction, recordId, entry.cost, entry.openedCost);
    if (cost === null || (entry.opened && inViewOf(entry.opened) !== inViewOf(recordOf(found)))) {
      return { ok: false, error: "changed" };
    }
    // The answer is the question this person saw and the whole care they
    // confirm, as one value: what was given, its day and its two dates. Two
    // answers are never merged part by part, and one sent twice is written
    // once. An answer that still waits on this phone follows a later
    // correction of what it says.
    const values = { ...valuesOf(entry), ...emergencyTyped(entry, found.emergency) };
    const asked = question?.id ?? answerIn(found.plan_review)?.answer;
    const care = { kind: values.kind, title: values.title, day: values.recorded_on, due: values.next_due_on, until: values.withdrawal_until };
    const answered = asked ? { ...values, plan_review: answerText(asked, care) } : values;
    // The event of a tick the server would not take goes by itself from here on.
    await releaseCare(transaction, farmId, { health: recordId });
    if (!(await changeRowIn(transaction, "sheep_health_records", { id: recordId }, answered))) {
      return { ok: false, error: "notHere" };
    }
    // What the server refused gets another try. The care of a tick that cannot
    // go by itself goes with that tick again, never alone.
    await tryAgainIn(transaction, "sheep_health_records", { id: recordId });
    const tick = await transaction.first<{ item_id: string }>("select item_id from task_checks where health_id = ?", [recordId]);
    if (tick) {
      await tryAgainIn(transaction, "farm_task_animals", { id: tick.item_id });
    } else {
      await writeCost(transaction, { table: "sheep_health_records", id: recordId, farmId }, "care", cost, at);
    }
    return { ok: true };
  });
}

// One emergency as the question before it is closed shows it, read again for as long as that
// question is open.
export type Incident = {
  recordId: string;
  animal: { id: string; tag: string; name: string | null };
  // What is wrong, and the day it was reported for.
  title: string;
  day: string;
  // "over": it was closed. "gone": the report was removed, or the animal has left the flock.
  state: "open" | "over" | "gone";
};

export async function readIncident(database: LocalDatabase, farmId: string, recordId: string): Promise<Incident | null> {
  const row = await database.first<{
    title: string;
    recorded_on: string;
    sheep_id: string;
    tag_number: string;
    name: string | null;
    is_open: number;
    is_here: number;
  }>(
    `select h.title, h.recorded_on, h.sheep_id, s.tag_number, s.name, coalesce(h.emergency = 'open', 0) as is_open,
       (h.deleted_at is null and s.deleted_at is null and s.status = 'alive') as is_here
     from sheep_health_records h join sheep s on s.id = h.sheep_id where h.id = ? and h.farm_id = ?`,
    [recordId, farmId],
  );
  return (
    row && {
      recordId,
      animal: { id: row.sheep_id, tag: row.tag_number, name: row.name },
      title: row.title.trim(),
      day: row.recorded_on,
      state: !row.is_here ? "gone" : row.is_open ? "open" : "over",
    }
  );
}

// Closes one emergency: the one that was asked about, and no other of the same animal. Its
// report stays on the health card. Somebody else can have closed it in the meantime, and
// nothing is written then (`already`). What the server refused of it is settled on its card first.
export async function endEmergency(database: LocalDatabase, farmId: string, recordId: string): Promise<HealthResult & { already?: true }> {
  return database.inOneTransaction(async (transaction): Promise<HealthResult & { already?: true }> => {
    const found = await transaction.first<{ emergency: string | null; local_state: string }>(
      "select emergency, local_state from sheep_health_records where id = ? and farm_id = ? and deleted_at is null",
      [recordId, farmId],
    );
    if (!found) {
      return { ok: false, error: "notHere" };
    }
    if (found.local_state === "refused") {
      return { ok: false, error: "review" };
    }
    if (found.emergency !== "open") {
      return { ok: true, already: true };
    }
    await changeRowIn(transaction, "sheep_health_records", { id: recordId }, { emergency: "over" });
    return { ok: true };
  });
}

// Removes an event that was recorded by mistake. It leaves the animal on this
// phone at once, and on the others when the sync has sent it: the server
// keeps the row, marked as deleted.
export async function removeHealth(
  database: LocalDatabase,
  farmId: string,
  recordId: string,
  // The moment by the phone's clock.
  at: string = new Date().toISOString(),
): Promise<HealthResult> {
  return database.inOneTransaction(async (tx): Promise<HealthResult> => {
    const row = await tx.first<Pick<HealthRow, "checklist_id" | "updated_at" | "plan_review" | "local_changes">>(
      `select (${activeChecklist}) as checklist_id, updated_at, plan_review, local_changes from sheep_health_records
       where id=? and farm_id=? and deleted_at is null`,
      [recordId, farmId],
    );
    if (!row) return { ok: false, error: "notHere" };
    if (row.checklist_id) return { ok: false, error: "checklist" };
    // Its checklist is gone, or it never had one. A line that is left still
    // ties the event to the tick that wrote it.
    const line = await tx.first<ChecklistRow & { local_state: string; ticking: number }>(
      `select a.id, a.health_record_id, a.updated_at, a.local_state,
         exists (select 1 from task_checks c where c.item_id = a.id and c.health_id = a.health_record_id) as ticking
       from farm_task_animals a where a.farm_id = ? and a.health_record_id = ? and a.done_at is not null`,
      [farmId, recordId],
    );
    if (line?.ticking && line.local_state !== "refused") {
      // The tick itself still waits for the server: both go back as one decision.
      await undoTick(tx, farmId, line, at);
      return { ok: true };
    }
    if (line?.ticking) {
      // The server refused that tick. An event it never had, or has as removed, leaves the phone here.
      await dropCheckIn(tx, line.id);
      if (!(await tx.first("select 1 from sheep_health_records where id = ? and deleted_at is null", [recordId]))) {
        return { ok: true };
      }
    }
    const removal = line && !line.ticking && row.updated_at !== null ? removalOf(row, line) : {};
    await changeRowIn(tx, "sheep_health_records", { id: recordId }, { ...removal, deleted_at: at });
    return { ok: true };
  });
}

// What goes with the removal of an event that a checklist gave: the version of
// its line that the person had in view (see care-answers.ts). It takes the
// place of an answer that still waits, whose care goes back to the farm's: the
// person has decided on the event as a whole since. When that answer arrived
// without a word, the sync finds it on the farm and removes the event with it.
function removalOf(row: Pick<HealthRow, "plan_review" | "local_changes">, line: ChecklistRow): LocalChanges {
  const before = answerIn(row.plan_review) ? readChanges(row.local_changes, syncedTables.sheep_health_records) : {};
  const care = Object.fromEntries(careColumns.filter((column) => has(before, column)).map((column) => [column, before[column]]));
  return { ...care, plan_review: undoneText(line.updated_at) };
}

// Gives up what the server has not accepted about an event: it is again as
// the server has it, and one the server never had leaves the phone. When it is
// the event of a tick or of an undo that was refused, that goes with it: the
// two are one thing the person did.
export const undoHealthChange = (database: LocalDatabase, recordId: string): Promise<boolean> =>
  database.inOneTransaction(async (tx) => {
    const refused = await tx.first<{ item_id: string }>(
      `select c.item_id from task_checks c join farm_task_animals a on a.id = c.item_id and a.farm_id = c.farm_id
       where (c.health_id = ? or c.removed_id = ?) and a.local_state = 'refused'`,
      [recordId, recordId],
    );
    return refused ? dropCheckIn(tx, refused.item_id) : dropChangesIn(tx, "sheep_health_records", { id: recordId });
  });
