// What a farm has to see to, as one list: a line for each thing, with a key that
// stays the same for as long as it is the same thing. The notifications are made of
// it. The server has the same list, worked out from its own rows by the same rules
// (private.reminder_items), and the tests compare the two on farms made at random.
//
// It is read from the board of the Tasks tab, so that a notification never speaks of
// something that the app does not show, nor of anything that this phone alone says
// (see farmsRows).
import type { UpkeepKind } from "../farm/upkeep/upkeep-records.ts";
import { careKey } from "../sheep/health-records.ts";
import { tasksToDo, type Board, type BoardItem } from "../tasks/task-records.ts";

export const itemKinds = ["care", "lambing", "feed", "supply", "cleaning", "washing", "service", "repair", "task"] as const;
export type ItemKind = (typeof itemKinds)[number];

// due     on its day
// low     a feed that runs out within the days of its warning, or a supply that is
//         down to the quantity the farm gave
// empty   nothing is left of it
// broken  a tool, since its day
export type ItemState = "due" | "low" | "empty" | "broken";

// What the words of a notification need, and the way to what it is about.
export type ItemDetails = {
  // The entry, the feed or the task, and its name or its title.
  id?: string;
  name?: string;
  title?: string;
  // How many animals it is for. Of one alone, which one, with its tag; of the ewes, the first tags.
  count?: number;
  sheep?: string;
  tag?: string;
  tags?: string[];
  care?: string;
  // The sheep of a washing.
  group?: string;
  // What is left of a stock: the days of a feed, the quantity of a supply.
  days?: number;
  left?: number;
  unit?: string;
};

export type ReminderItem = {
  kind: ItemKind;
  key: string;
  // Nothing for a stock, which has no day.
  day: string | null;
  state: ItemState;
  details: ItemDetails;
};

// The most days before that something is listed.
export const mostDaysAhead = 14;

// A line is about one animal or about several: the way to it is the page of that one.
const about = (animals: readonly { id: string }[]) => (animals.length === 1 && animals[0] ? { sheep: animals[0].id } : {});
const inOrder = (one: string, other: string) => (one < other ? -1 : one > other ? 1 : 0);

// A cleaning or a service, by the kind of its entry.
const dueKinds: Partial<Record<UpkeepKind, "cleaning" | "service">> = { cleaning: "cleaning", equipment: "service" };

function itemOf(item: BoardItem): ReminderItem | null {
  if (item.source === "health") {
    const { care, title, day, animals } = item;
    const [one] = animals;
    const product = careKey({ kind: care, title }).slice(care.length + 1);
    return {
      kind: "care",
      key: `care:${care}:${day}:${product}`,
      day,
      state: "due",
      details: { care, title, count: animals.length, ...about(animals), ...(animals.length === 1 && one ? { tag: one.tag } : {}) },
    };
  }
  if (item.source === "feed") {
    const { itemId, name, status, daysOfStock } = item;
    const days = status === "low" && daysOfStock !== null ? { days: daysOfStock } : {};
    return { kind: "feed", key: `feed:${itemId}`, day: null, state: status, details: { id: itemId, name, ...days } };
  }
  if (item.source === "washing") {
    const left = item.total - item.washed;
    return item.doneToday || left === 0
      ? null
      : {
          kind: "washing",
          key: `washing:${item.itemId}:${item.day}`,
          day: item.day,
          state: "due",
          details: { id: item.itemId, group: item.group, count: left, ...(item.ownName === null ? {} : { name: item.ownName }) },
        };
  }
  if (item.source !== "upkeep") {
    return null;
  }
  const { itemId: id, name, day } = item;
  if (item.need === "buy") {
    const { quantity, unit } = item.left;
    const left = Math.max(quantity, 0);
    return { kind: "supply", key: `supply:${id}`, day: null, state: quantity <= 0 ? "empty" : "low", details: { id, name, left, unit } };
  }
  if (item.need === "repair") {
    return item.problem && { kind: "repair", key: `repair:${item.problem.recordId}`, day: item.problem.day, state: "broken", details: { id, name } };
  }
  const kind = dueKinds[item.kind];
  return kind === undefined || item.doneToday ? null : { kind, key: `${kind}:${id}:${day}`, day, state: "due", details: { id, name } };
}

// The lambings of one day are one line, as a care is for all the animals of its day.
function lambingsOf(items: readonly BoardItem[]): ReminderItem[] {
  const days = new Map<string, Map<string, string>>();
  for (const item of items) {
    if (item.source === "lambing") {
      days.set(item.day, (days.get(item.day) ?? new Map<string, string>()).set(item.ewe.id, item.ewe.tag));
    }
  }
  return [...days].map(([day, ewes]) => ({
    kind: "lambing",
    key: `lambing:${day}`,
    day,
    state: "due",
    details: { count: ewes.size, tags: [...new Set(ewes.values())].sort(inOrder).slice(0, 3), ...about([...ewes.keys()].map((id) => ({ id }))) },
  }));
}

export function reminderItems(board: Board): ReminderItem[] {
  const items = [...board.late, ...board.today, ...board.week, ...board.upcoming];
  const tasks = tasksToDo(board).map(({ id, title, dueOn }): ReminderItem => ({
    kind: "task",
    key: `task:${id}:${dueOn}`,
    day: dueOn,
    state: "due",
    details: { id, title },
  }));
  return [...items.map(itemOf).filter((item) => item !== null), ...lambingsOf(items), ...tasks];
}
