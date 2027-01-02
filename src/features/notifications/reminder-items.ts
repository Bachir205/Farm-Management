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
import { itemsOf, tasksToDo, type Board, type BoardItem, type Task } from "../tasks/task-records.ts";

export const itemKinds = ["emergency", "care", "lambing", "feed", "supply", "cleaning", "washing", "service", "repair", "task"] as const;
export type ItemKind = (typeof itemKinds)[number];

// due     on its day
// low     a feed that runs out within the days of its warning, or a supply that is
//         down to the quantity the farm gave
// empty   nothing is left of it
// broken  a tool, since its day
// open    an animal that needs help, since its day
export type ItemState = "due" | "low" | "empty" | "broken" | "open";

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
  // Of the ewes of a lambing, how many were only mated: nobody has said that they carry.
  unconfirmed?: number;
  // The sheep of a washing.
  group?: string;
  // What is left of a stock: the days of a feed, the quantity of a supply.
  days?: number;
  left?: number;
  unit?: string;
  // The hour of a task.
  at?: string;
  // Of a task that was planned for the day on which its entry comes back by itself: it is that cleaning or that service as
  // well (see planned-work.ts). Which of the two, and the entry.
  also?: "cleaning" | "service";
  entry?: string;
};

export type ReminderItem = {
  kind: ItemKind;
  key: string;
  // Nothing for a stock, which has no day.
  day: string | null;
  state: ItemState;
  // What cannot wait: an emergency, an urgent breakdown, a feed or a supply the farm cannot
  // do without once it was there; and a task that matters.
  pressing: boolean;
  // Whom a task is for. Nobody in particular when it is null.
  person: string | null;
  // The animals that a care and the lambings of a day are for, by their ids and in that order.
  // Null for the others.
  animals: readonly string[] | null;
  details: ItemDetails;
};

// The most days before that something is listed.
export const mostDaysAhead = 14;

// A line is about one animal or about several: the way to it is the page of that one.
const about = (animals: readonly { id: string }[]) => (animals.length === 1 && animals[0] ? { sheep: animals[0].id } : {});
const inOrder = (one: string, other: string) => (one < other ? -1 : one > other ? 1 : 0);

// A cleaning or a service, by the kind of its entry; and the key of its turn.
const dueKinds: Partial<Record<UpkeepKind, "cleaning" | "service">> = { cleaning: "cleaning", equipment: "service" };
const keyOfTurn = (kind: "cleaning" | "service", entry: string, day: string) => `${kind}:${entry}:${day}`;
// The same of the turn that a task stands for: what the farm was reminded of before the two were one.
export function turnKeyOf({ turn, dueOn }: Pick<Task, "turn" | "dueOn">): string | null {
  const kind = turn && dueKinds[turn.kind];
  return kind ? keyOfTurn(kind, turn.itemId, dueOn) : null;
}

type Item = Omit<ReminderItem, "pressing" | "person" | "animals"> & { pressing?: true; animals?: readonly string[] };

function itemOf(item: BoardItem): Item | null {
  if (item.source === "emergency") {
    const { recordId: id, care, title, animal } = item;
    return {
      kind: "emergency",
      key: `emergency:${id}`,
      day: item.since,
      state: "open",
      pressing: true,
      details: { id, care, title, sheep: animal.id, tag: animal.tag },
    };
  }
  if (item.source === "health") {
    const { care, title, day, animals } = item;
    const [one] = animals;
    const product = careKey({ kind: care, title }).slice(care.length + 1);
    return {
      kind: "care",
      key: `care:${care}:${day}:${product}`,
      day,
      state: "due",
      animals: animals.map((animal) => animal.id).sort(inOrder),
      details: { care, title, count: animals.length, ...about(animals), ...(animals.length === 1 && one ? { tag: one.tag } : {}) },
    };
  }
  if (item.source === "feed") {
    const { itemId, name, status, daysOfStock, neverStocked } = item;
    const days = status === "low" && daysOfStock !== null ? { days: daysOfStock } : {};
    return {
      kind: "feed",
      key: `feed:${itemId}`,
      day: null,
      state: status,
      ...(neverStocked ? {} : { pressing: true }),
      details: { id: itemId, name, ...days },
    };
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
    const pressing = item.isPressing ? { pressing: true as const } : {};
    return { kind: "supply", key: `supply:${id}`, day: null, state: quantity <= 0 ? "empty" : "low", ...pressing, details: { id, name, left, unit } };
  }
  if (item.need === "repair") {
    const { problem } = item;
    const pressing = problem?.isUrgent ? { pressing: true as const } : {};
    return problem && { kind: "repair", key: `repair:${problem.recordId}`, day: problem.day, state: "broken", ...pressing, details: { id, name } };
  }
  const kind = dueKinds[item.kind];
  return kind === undefined || item.doneToday ? null : { kind, key: keyOfTurn(kind, id, day), day, state: "due", details: { id, name } };
}

// The lambings of one day are one line, as a care is for all the animals of its day. A ewe
// that was mated twice carries when that was said of one of the two.
function lambingsOf(items: readonly BoardItem[]): Item[] {
  const days = new Map<string, Map<string, { tag: string; isConfirmed: boolean }>>();
  for (const item of items) {
    if (item.source === "lambing") {
      const ewes = days.get(item.day) ?? new Map<string, { tag: string; isConfirmed: boolean }>();
      const isConfirmed = item.carrying === "confirmed" || ewes.get(item.ewe.id)?.isConfirmed === true;
      days.set(item.day, ewes.set(item.ewe.id, { tag: item.ewe.tag, isConfirmed }));
    }
  }
  return [...days].map(([day, found]) => {
    const ewes = [...found.values()];
    const unconfirmed = ewes.filter((ewe) => !ewe.isConfirmed).length;
    const tags = [...new Set(ewes.map((ewe) => ewe.tag))].sort(inOrder).slice(0, 3);
    const which = about([...found.keys()].map((id) => ({ id })));
    return {
      kind: "lambing",
      key: `lambing:${day}`,
      day,
      state: "due",
      animals: [...found.keys()].sort(inOrder),
      details: { count: ewes.length, tags, ...(unconfirmed > 0 ? { unconfirmed } : {}), ...which },
    };
  });
}

export function reminderItems(board: Board): ReminderItem[] {
  const items = itemsOf(board);
  const tasks = tasksToDo(board).map(({ id, title, dueOn, dueAt, isImportant, assignedTo, turn }): ReminderItem => {
    const also = turn && dueKinds[turn.kind];
    return {
      kind: "task",
      key: `task:${id}:${dueOn}`,
      day: dueOn,
      state: "due",
      // A service weighs as much when somebody planned it.
      pressing: isImportant || also === "service",
      person: assignedTo,
      animals: null,
      details: { id, title, ...(dueAt === null ? {} : { at: dueAt }), ...(also ? { also, entry: turn.itemId } : {}) },
    };
  });
  const others = [...items.map(itemOf).filter((item) => item !== null), ...lambingsOf(items)];
  return [...others.map((item) => ({ ...item, pressing: item.pressing ?? false, person: null, animals: item.animals ?? null })), ...tasks];
}
