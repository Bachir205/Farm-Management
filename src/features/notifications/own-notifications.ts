// What this phone tells its person by itself, with or without a connection: the reminders
// of their tasks, each at its moment; and, for as long as the server cannot reach this
// phone, the summaries of the days to come. All of it is worked out from the phone's own
// database by the rules of the server, and under the same keys (0028_notifications.sql):
// what is said by both shows once (see tagOf). The tests hold the two against each other.
//
// What the server refused of this phone reminds of nothing: the farm does not have it.
import type { LocalDatabase } from "@/lib/db/local-database";

import { dayAfter, dayOf } from "../../lib/calendar-date.ts";
import { readBoard, readTasksToRemindOf, type Task } from "../tasks/task-records.ts";
import { tagOf } from "./notification-names.ts";
import type { NoticeWords } from "./notification-words.ts";
import { readPreferences, type Preferences } from "./preference-records.ts";
import { reminderItems, type ReminderItem } from "./reminder-items.ts";
import { thingsToTell } from "./things-to-tell.ts";

export type OwnKind = "reminder" | "summary";

// One that the phone is to show, and what is needed once it is pressed (see tappedIn).
export type Planned = {
  kind: OwnKind;
  tag: string;
  farm: string;
  key: string;
  // Its moment, by the clock of the world.
  at: number;
  title: string;
  body: string;
  // When it may still be shown by a phone that was off at its moment, and what it says by then.
  late: readonly Late[];
  data: Record<string, unknown>;
};
export type Late = { from: number; to: number; body: string };

export type ForWhom = {
  person: string;
  // The farms they are in.
  farms: readonly { id: string; name: string }[];
  now: Date;
  words: NoticeWords;
};

// An iPhone holds 64 of them for an app and forgets the others: the nearest are given to
// it, and the rest the next time that the app is open.
export const mostOwn: Record<OwnKind, number> = { reminder: 48, summary: 14 };
// How many days are planned while nobody opens the app and the server cannot reach the phone.
export const daysPlanned = 7;

const minute = 60 * 1000;
// A phone that was off at the moment of one shows it once it is on again (Android alone lets
// an app do that, see plugins/missed-reminders): for half a day, then it is old news.
export const longestLate = 12 * 60 * minute;

// An hour of a day on the clock of this phone. One that a change of the clock skips is an hour later.
function momentHere(day: string, hour: string): number {
  const [year, month, date] = day.split("-").map(Number);
  const [hours, minutes] = hour.split(":").map(Number);
  return new Date(year, month - 1, date, hours, minutes).getTime();
}
// The morning of someone who has never chosen an hour is at 07:00 by the universal clock.
const morningOf = (day: string, morningAt: string | null) => (morningAt === null ? Date.parse(`${day}T07:00:00Z`) : momentHere(day, morningAt));

// The moment itself, or the end of the quiet hours it falls in. They can go over midnight.
export function afterQuiet(moment: number, quiet: Preferences["quiet"]): number {
  if (!quiet) {
    return moment;
  }
  const here = new Date(moment);
  const hour = [here.getHours(), here.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");
  const day = dayOf(here);
  const { from, until } = quiet;
  const isEvening = from > until && hour >= from;
  const isQuiet = from < until ? hour >= from && hour < until : isEvening || hour < until;
  return isQuiet ? momentHere(isEvening ? (dayAfter(day, 1) ?? day) : day, until) : moment;
}

// The stretches of time from the moment of one until then in which it may be shown: without
// the quiet hours, and each in the words of its day, as what is for today was for yesterday
// once it is past midnight.
function lateFrom(at: number, until: number, quiet: Preferences["quiet"], bodyOn: (day: string) => string): Late[] {
  const stretches: Late[] = [];
  let from = at;
  while (from < until) {
    const day = dayOf(new Date(from));
    const next = dayAfter(day, 1) ?? day;
    const ends = [until, momentHere(next, "00:00"), ...(quiet ? [momentHere(day, quiet.from), momentHere(next, quiet.from)] : [])];
    const start = from;
    const to = Math.min(...ends.filter((end) => end > start));
    stretches.push({ from, to, body: bodyOn(day) });
    from = afterQuiet(to, quiet);
  }
  return stretches;
}

// The one reminder that a task as it stands has. Put on another day or hour it has another
// one. The server makes the same key (private.reminder_key).
export function reminderOf({ id, dueOn, dueAt, remindBefore }: Task, morningAt: string | null): { key: string; at: number } | null {
  if (remindBefore === null) {
    return null;
  }
  const from = dueAt === null ? morningOf(dueOn, morningAt) : momentHere(dueOn, dueAt);
  return { key: `reminder:${id}:${dueOn}:${dueAt ?? "day"}:${remindBefore}`, at: from - remindBefore * minute };
}

const soonest = (planned: Planned[], kind: OwnKind) =>
  planned.sort((one, other) => one.at - other.at || (one.tag < other.tag ? -1 : 1)).slice(0, mostOwn[kind]);

// The reminders of the tasks of this person that are still to come, in all their farms.
export async function plannedReminders(database: LocalDatabase, { person, farms, now, words }: ForWhom): Promise<Planned[]> {
  const today = dayOf(now);
  const planned: Planned[] = [];
  for (const farm of farms) {
    const { enabled, about, morningAt, quiet } = await readPreferences(database, farm.id, person);
    if (!enabled || !about.tasks) {
      continue;
    }
    // One of yesterday can still wait for the end of the night.
    for (const { task, enteredAt } of await readTasksToRemindOf(database, farm.id, dayAfter(today, -1) ?? today)) {
      const reminder = reminderOf(task, morningAt);
      const isTheirs = task.assignedTo === null || task.assignedTo === person;
      // A task that was entered after its moment had passed: whoever entered it knows.
      if (!reminder || !isTheirs || reminder.at < Date.parse(enteredAt) - 5 * minute) {
        continue;
      }
      const at = afterQuiet(reminder.at, quiet);
      if (at <= now.getTime()) {
        continue;
      }
      const { id, title, dueOn, dueAt } = task;
      const details = { id, title, ...(dueAt === null ? {} : { at: dueAt }) };
      const saidOn = (day: string) => words.sayOf(farm.name, { kind: "reminder", stage: "sent", day: dueOn, details }, day);
      const said = saidOn(dayOf(new Date(at)));
      planned.push({
        kind: "reminder",
        tag: tagOf(farm.id, reminder.key),
        farm: farm.id,
        key: reminder.key,
        at,
        title: said.title,
        body: said.text,
        late: lateFrom(at, at + longestLate, quiet, (day) => saidOn(day).text),
        data: { farm: farm.id, person, key: reminder.key, kind: "reminder", stage: "sent", day: dueOn, details: { id, title } },
      });
    }
  }
  return soonest(planned, "reminder");
}

// The summaries of the next mornings and evenings, as the server would send them, from what
// this phone knows today: what was done elsewhere in the meantime is not known here. The
// whole farm is read once for each day: `goOn` is asked before each reading, so that the
// phone has a rest between two of them. Null when it says no.
export async function plannedSummaries(
  database: LocalDatabase,
  { person, farms, now, words }: ForWhom,
  goOn: () => Promise<boolean> = async () => true,
): Promise<Planned[] | null> {
  const today = dayOf(now);
  const planned: Planned[] = [];
  for (const farm of farms) {
    const preferences = await readPreferences(database, farm.id, person);
    const { enabled, morning, morningAt, eveningAt, quiet } = preferences;
    if (!enabled) {
      continue;
    }
    const ofFarm: Planned[] = [];
    // The evening of a day speaks of the morning after it: each day is read once.
    const read = new Map<string, ReminderItem[]>();
    const itemsOn = async (day: string) => {
      const items = read.get(day) ?? reminderItems(await readBoard(database, farm.id, day));
      read.set(day, items);
      return items;
    };
    for (let days = 0; days < daysPlanned; days += 1) {
      const date = dayAfter(today, days) ?? today;
      const summaries = [
        ...(morning ? [{ slot: "morning" as const, hour: morningAt, moment: morningOf(date, morningAt) }] : []),
        ...(eveningAt === null ? [] : [{ slot: "evening" as const, hour: eveningAt, moment: momentHere(date, eveningAt) }]),
      ];
      for (const { slot, hour, moment } of summaries) {
        const at = afterQuiet(moment, quiet);
        if (at <= now.getTime()) {
          continue;
        }
        const day = dayOf(new Date(moment));
        // One that waits for the end of the night is of the day that has come by then: that of an
        // evening says what its morning does, and goes only where no other one does. The server
        // looks at it in the same way before it goes (private.check_again).
        const shownOn = dayOf(new Date(at));
        const wanted = slot === "evening" ? (dayAfter(day, 1) ?? day) : day;
        const about = wanted > shownOn ? wanted : shownOn;
        const isAhead = slot === "evening" && about > shownOn;
        if (slot === "evening" && !isAhead && morning) {
          continue;
        }
        if (!read.has(about) && !(await goOn())) {
          return null;
        }
        const things = thingsToTell(await itemsOn(about), preferences, person, about, slot === "morning");
        if (things.length === 0) {
          continue;
        }
        const key = `summary:${slot}:${day}:${hour ?? "usual"}`;
        const said = words.sum(farm.name, { slot: isAhead ? "evening" : "morning", count: things.length, lines: things }, shownOn);
        ofFarm.push({
          kind: "summary",
          tag: tagOf(farm.id, key),
          farm: farm.id,
          key,
          at,
          title: said.title,
          body: said.text,
          late: [],
          data: { farm: farm.id, person, key, kind: "summary", stage: "sent", day },
        });
      }
    }
    // One that was missed is worth something on its day, and until the next one is there.
    ofFarm.sort((one, other) => one.at - other.at);
    for (const [index, summary] of ofFarm.entries()) {
      const { at, body } = summary;
      const day = dayOf(new Date(at));
      const until = Math.min(at + longestLate, momentHere(dayAfter(day, 1) ?? day, "00:00"), ofFarm[index + 1]?.at ?? Infinity);
      planned.push({ ...summary, late: lateFrom(at, until, quiet, () => body) });
    }
  }
  return soonest(planned, "summary");
}

// What the phone holds of one kind, by the mark that was put on it: everything that it shows
// and how. What has not changed is left alone, unless the phone may have forgotten it.
export type Held = { tag: string; mark: string | null };
export const markOf = ({ at, title, body, late }: Planned, how: string) => JSON.stringify([at, title, body, how, late.map(({ from, to }) => [from, to])]);

export function differences(
  held: readonly Held[],
  wanted: readonly Planned[],
  how: string,
  { afresh = false }: { afresh?: boolean } = {},
): { away: string[]; anew: Planned[] } {
  const marks = new Map(held.map(({ tag, mark }) => [tag, mark]));
  const tags = new Set(wanted.map(({ tag }) => tag));
  return {
    away: held.map(({ tag }) => tag).filter((tag) => !tags.has(tag)),
    anew: wanted.filter((one) => afresh || marks.get(one.tag) !== markOf(one, how)),
  };
}
