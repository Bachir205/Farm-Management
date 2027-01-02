// What a person is to be told of on a day, as they have chosen: the list of what the farm
// has to see to (reminder-items.ts), with how far each thing has come and what it weighs,
// for whoever it is for. The server has the same (private.things_to_tell in
// 0028_notifications.sql), and the tests hold the two against each other. What buyers owe
// is not among it: only the server speaks of money.
import type { Category, Priority } from "./notification-records.ts";
import type { DatedCategory, Preferences } from "./preference-records.ts";
import type { ItemDetails, ItemKind, ReminderItem } from "./reminder-items.ts";

import { dayAfter, daysBetween } from "../../lib/calendar-date.ts";

export type Thing = {
  kind: ItemKind;
  category: Category;
  key: string;
  // How far it has come: "soon", "today", "late", "overdue", "low", "empty", "broken", "urgent" or "open".
  stage: string;
  priority: Priority;
  day: string | null;
  details: ItemDetails;
};

const categoryOf: Record<ItemKind, Category> = {
  emergency: "health",
  care: "health",
  lambing: "breeding",
  feed: "stocks",
  supply: "stocks",
  cleaning: "cleaning",
  washing: "cleaning",
  service: "equipment",
  repair: "equipment",
  task: "tasks",
};

function stageOf({ kind, state, day, pressing }: ReminderItem, onDay: string): string {
  if (state === "broken" && pressing) {
    return "urgent";
  }
  if (state !== "due" || day === null) {
    return state;
  }
  if (day >= onDay) {
    return day === onDay ? "today" : "soon";
  }
  // A lambing that is more than three days late: someone has to look at the ewe.
  return kind === "lambing" && (daysBetween(day, onDay) ?? 0) > 3 ? "overdue" : "late";
}

function priorityOf({ kind, day, pressing }: ReminderItem, stage: string, onDay: string): Priority {
  const isOverdue = stage === "overdue" && day !== null && (daysBetween(day, onDay) ?? 0) <= 14;
  if (kind === "emergency" || stage === "urgent" || (stage === "empty" && pressing) || isOverdue) {
    return "critical";
  }
  const isDue = stage === "today" || stage === "late";
  if (kind === "care" || kind === "task") {
    return isDue && (kind === "care" || pressing) ? "high" : "normal";
  }
  return kind === "cleaning" || kind === "washing" ? "normal" : "high";
}

const priorities: readonly Priority[] = ["critical", "high", "normal"];
const stages = ["open", "urgent", "empty", "overdue", "late", "today", "broken", "low", "soon"];
const inOrder = (one: string, other: string) => (one < other ? -1 : one > other ? 1 : 0);
// What has no day comes after what has one.
const noDay = "~";

// What is urgent, whatever it is about, and the rest by what it is about and how many days
// before. To someone who wants nothing at once, what is urgent is one of the others.
// Without `ahead` only what is for that day or before it. The most pressing first.
export function thingsToTell(items: readonly ReminderItem[], preferences: Preferences, person: string, onDay: string, ahead = true): Thing[] {
  const things: Thing[] = [];
  for (const item of items) {
    const { kind, key, day, details } = item;
    const category = categoryOf[kind];
    const stage = stageOf(item, onDay);
    const weight = priorityOf(item, stage, onDay);
    const priority = weight === "critical" && !preferences.urgent ? "high" : weight;
    const isDated = kind !== "emergency" && kind !== "repair" && day !== null;
    const isWanted = (about: Category) => {
      const last = isDated ? dayAfter(onDay, ahead ? preferences.days[about as DatedCategory] : 0) : null;
      return preferences.about[about] && (last === null || (day ?? "") <= last);
    };
    const isTheirs = item.person === null || item.person === person;
    // A task that is a cleaning or a service as well: whoever wants to hear of either is told, and as many days before.
    if (isTheirs && (priority === "critical" || isWanted(category) || (details.also !== undefined && isWanted(categoryOf[details.also])))) {
      things.push({ kind, category, key, stage, priority, day, details });
    }
  }
  return things.sort(
    (one, other) =>
      priorities.indexOf(one.priority) - priorities.indexOf(other.priority) ||
      stages.indexOf(one.stage) - stages.indexOf(other.stage) ||
      inOrder(one.day ?? noDay, other.day ?? noDay) ||
      inOrder(one.key, other.key),
  );
}
