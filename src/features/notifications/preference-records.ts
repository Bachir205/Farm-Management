// What a person wants to be told of in a farm, on all their phones: a row of theirs that
// the sync carries both ways. An empty column is one they never chose, and is the usual:
// somebody without a row gets what everybody got before there was a choice. The server
// keeps to it (private.people_to_tell in 0028_notifications.sql), and so do the reminders
// that this phone gives by itself: the tests hold the two against each other.
//
// Like every "...-records.ts" file, this one is run by the tests in Node on a real
// SQLite: it imports types with "import type", and values from files named by their
// path with the ".ts" at the end.
import type { DatabaseCalls, LocalDatabase, SqlValue } from "@/lib/db/local-database";

import { belongsTo } from "../../lib/db/account.ts";
import { addRow, changeRowIn } from "../../lib/sync/local-changes.ts";
import type { Category } from "./notification-records.ts";

export const preferenceTables = ["notification_preferences"] as const;

export type Preferences = {
  // Anything at all from this farm.
  enabled: boolean;
  // What is urgent, at once. Without it what is urgent waits for the summary, with the rest.
  urgent: boolean;
  // What it is about. Money is for the owner of the farm alone.
  about: Record<Category, boolean>;
  // How many days before. A stock has none: it is low, or it is not.
  days: Record<DatedCategory, number>;
  morning: boolean;
  // An hour on the clock of the person ("07:30"). Without one the summary of the morning
  // comes when it always did, at 07:00 by the universal clock, and there is none in the evening.
  morningAt: string | null;
  eveningAt: string | null;
  // The hours when nothing comes. They can go over midnight.
  quiet: { from: string; until: string } | null;
  // What is urgent comes in those hours all the same.
  urgentAnytime: boolean;
  // Names and amounts of money on a phone that anybody can look at, and a word on each month.
  moneyDetails: boolean;
  moneyMonthly: boolean;
  // How many days what they were told is kept.
  keepDays: number;
};

export const datedCategories = ["health", "breeding", "cleaning", "equipment", "tasks", "money"] as const;
export type DatedCategory = (typeof datedCategories)[number];
export const mostDaysBefore = 14;

export const usual: Preferences = {
  enabled: true,
  urgent: true,
  about: { health: true, breeding: true, stocks: true, cleaning: true, equipment: true, tasks: true, money: false },
  days: { health: 3, breeding: 7, cleaning: 0, equipment: 3, tasks: 0, money: 3 },
  morning: true,
  morningAt: null,
  eveningAt: null,
  quiet: null,
  urgentAnytime: true,
  moneyDetails: false,
  moneyMonthly: false,
  keepDays: 90,
};

// The subjects that have something urgent in them: an animal in danger, a lambing that is late,
// no feed left, a breakdown that cannot wait. As long as urgent alerts are on, that is told at
// once whatever the subject is set to (private.things_to_tell). In the others nothing is urgent.
const urgentSubjects: readonly Category[] = ["health", "breeding", "stocks", "equipment"];

// What a subject comes to, by all that was chosen:
//   all         its reminders, and at once what is urgent
//   reminders   its reminders alone, what is urgent among them: nothing of it comes at once
//   urgentOnly  what is urgent, and no reminder
//   nothing     neither
export type Effect = "all" | "reminders" | "urgentOnly" | "nothing";
export function effectOf({ enabled, urgent, about }: Pick<Preferences, "enabled" | "urgent" | "about">, subject: Category): Effect {
  const isUrgentTold = enabled && urgent && urgentSubjects.includes(subject);
  if (enabled && about[subject]) {
    return isUrgentTold ? "all" : "reminders";
  }
  return isUrgentTold ? "urgentOnly" : "nothing";
}

// What the quiet hours hold back: nothing as there are none, all but what is urgent, that too,
// or all there is, where nothing comes as urgent.
export type QuietRule = "off" | "exceptUrgent" | "withUrgent" | "noUrgent";
export const quietRuleOf = ({ quiet, urgent, urgentAnytime }: Pick<Preferences, "quiet" | "urgent" | "urgentAnytime">): QuietRule =>
  quiet === null ? "off" : !urgent ? "noUrgent" : urgentAnytime ? "exceptUrgent" : "withUrgent";

// What is still sent to the phone of somebody who wants no summary, neither in the morning nor in
// the evening: what is urgent, and the tasks, which are told one by one. Null with a summary.
export type WithoutSummary = "urgentAndTasks" | "urgent" | "tasks" | "nothing";
export function withoutSummaryOf({
  morning,
  eveningAt,
  urgent,
  about,
}: Pick<Preferences, "morning" | "eveningAt" | "urgent" | "about">): WithoutSummary | null {
  if (morning || eveningAt !== null) {
    return null;
  }
  return urgent ? (about.tasks ? "urgentAndTasks" : "urgent") : about.tasks ? "tasks" : "nothing";
}

// The hour of the summary for whoever has not chosen one is 07:00 by the universal clock:
// what a clock shows here at that moment, on that day.
export function usualMorningHere(now: Date): string {
  const moment = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 7));
  return [moment.getHours(), moment.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");
}

const dayColumns: Record<DatedCategory, string> = {
  health: "health_days",
  breeding: "breeding_days",
  cleaning: "cleaning_days",
  equipment: "equipment_days",
  tasks: "task_days",
  money: "money_days",
};

type PreferenceRow = Record<string, number | string | null>;

const yes = (value: number | string | null | undefined, otherwise: boolean) => (value == null ? otherwise : value !== 0);
const number = (value: number | string | null | undefined, otherwise: number) => (typeof value === "number" ? value : otherwise);
const hour = (value: number | string | null | undefined) => (typeof value === "string" ? value : null);

export function toPreferences(row: PreferenceRow | null): Preferences {
  if (!row) {
    return usual;
  }
  const from = hour(row.quiet_from);
  const until = hour(row.quiet_until);
  const about = Object.fromEntries(Object.entries(usual.about).map(([category, otherwise]) => [category, yes(row[category], otherwise)]));
  const days = datedCategories.map((category) => [category, number(row[dayColumns[category]], usual.days[category])]);
  return {
    enabled: yes(row.enabled, usual.enabled),
    urgent: yes(row.urgent, usual.urgent),
    about: about as Preferences["about"],
    days: Object.fromEntries(days) as Preferences["days"],
    morning: yes(row.morning, usual.morning),
    morningAt: hour(row.morning_at),
    eveningAt: hour(row.evening_at),
    // One hour without the other, or the same twice, is no stretch of time.
    quiet: from && until && from !== until ? { from, until } : null,
    urgentAnytime: yes(row.urgent_anytime, usual.urgentAnytime),
    moneyDetails: yes(row.money_details, usual.moneyDetails),
    moneyMonthly: yes(row.money_monthly, usual.moneyMonthly),
    keepDays: number(row.keep_days, usual.keepDays),
  };
}

export async function readPreferences(database: Pick<LocalDatabase, "first">, farmId: string, userId: string): Promise<Preferences> {
  return toPreferences(await database.first<PreferenceRow>("select * from notification_preferences where farm_id = ? and user_id = ?", [farmId, userId]));
}

export type PreferenceChange = Partial<Omit<Preferences, "about" | "days">> & {
  about?: Partial<Preferences["about"]>;
  days?: Partial<Preferences["days"]>;
};

const bit = (value: boolean | undefined) => (value === undefined ? undefined : Number(value));

function columnsOf(change: PreferenceChange, zone: string | null): Record<string, SqlValue> {
  const columns: Record<string, SqlValue | undefined> = {
    enabled: bit(change.enabled),
    urgent: bit(change.urgent),
    ...Object.fromEntries(Object.entries(change.about ?? {}).map(([category, value]) => [category, bit(value)])),
    ...Object.fromEntries(Object.entries(change.days ?? {}).map(([category, days]) => [dayColumns[category as DatedCategory], days])),
    morning: bit(change.morning),
    morning_at: change.morningAt,
    evening_at: change.eveningAt,
    quiet_from: change.quiet === undefined ? undefined : (change.quiet?.from ?? null),
    quiet_until: change.quiet === undefined ? undefined : (change.quiet?.until ?? null),
    urgent_anytime: bit(change.urgentAnytime),
    money_details: bit(change.moneyDetails),
    money_monthly: bit(change.moneyMonthly),
    keep_days: change.keepDays,
    // An hour is one of the clock the person looks at: they chose it with that one in view.
    time_zone: change.morningAt || change.eveningAt || change.quiet ? (zone ?? undefined) : undefined,
  };
  return Object.fromEntries(Object.entries(columns).filter((entry): entry is [string, SqlValue] => entry[1] !== undefined));
}

export type Chooser = { farmId: string; userId: string; zone: string | null; at?: string };

// Writes what the person has just chosen, and nothing of what they left as it was. It
// counts at once on this phone, and the sync takes it to the server and to their others.
export async function choose(
  database: LocalDatabase,
  { farmId, userId, zone, at = new Date().toISOString() }: Chooser,
  change: PreferenceChange,
): Promise<boolean> {
  const columns = columnsOf(change, zone);
  return database.inOneTransaction(async (transaction) => {
    if (!(await belongsTo(transaction, userId))) {
      return false;
    }
    const key = { farm_id: farmId, user_id: userId };
    if (!(await changeRowIn(transaction, "notification_preferences", key, columns))) {
      await addRow(transaction, "notification_preferences", { ...key, ...columns, created_at: at });
    }
    return true;
  });
}

// Someone who travels keeps their hours, on the clock of where they are: the phone they
// have in hand says which one that is. Only for whoever has chosen an hour.
export async function followZone(database: LocalDatabase, userId: string, zone: string): Promise<number> {
  return database.inOneTransaction(async (transaction: DatabaseCalls) => {
    if (!(await belongsTo(transaction, userId))) {
      return 0;
    }
    const elsewhere = await transaction.all<{ farm_id: string }>(
      "select farm_id from notification_preferences where user_id = ? and time_zone is not null and time_zone <> ?",
      [userId, zone],
    );
    for (const { farm_id } of elsewhere) {
      await changeRowIn(transaction, "notification_preferences", { farm_id, user_id: userId }, { time_zone: zone });
    }
    return elsewhere.length;
  });
}
