// What a person was told, as the list behind the bell shows it, read from the phone's
// own database: with or without a connection. The server writes these rows (see
// 0028_notifications.sql) and the sync brings them. The person says that they have read
// one, or puts it away, and that goes back to the server and to their other phones.
//
// Like every "...-records.ts" file, this one is run by the tests in Node on a real
// SQLite: it imports types with "import type", and values from files named by their
// path with the ".ts" at the end.
import type { LocalDatabase } from "@/lib/db/local-database";

import { dayAfter, dayOf } from "../../lib/calendar-date.ts";
import { belongsTo } from "../../lib/db/account.ts";
import { changeRowIn } from "../../lib/sync/local-changes.ts";
import { balanceOf, debtsOf, readSales, type Sale } from "../farm/finance/finance-records.ts";
import { tasksToDo, type Board } from "../tasks/task-records.ts";
import { tagOf } from "./notification-names.ts";
import { itemKinds, reminderItems, turnKeyOf, type ItemDetails } from "./reminder-items.ts";

// The table the list depends on: read it again when it changes. Whether something is
// settled is in the tables of the board (see taskTables).
export const noticeTables = ["notifications"] as const;

export const priorities = ["critical", "high", "normal"] as const;
export type Priority = (typeof priorities)[number];

// What it is about, as the person chooses it in the settings.
export const categories = ["health", "breeding", "stocks", "cleaning", "equipment", "tasks", "money"] as const;
export type Category = (typeof categories)[number];

// What the words are made of: those of the thing it is about, and a few more.
export type NoticeDetails = ItemDetails & {
  // The hour of a task ("15:00") and who gave it.
  at?: string;
  by?: string;
  buyer?: string;
  month?: string;
  // What a payment comes to, by its days. The server writes no amount down: in the list they are of this phone.
  amounts?: OwedAmounts;
};

// What a buyer owes as a notification says it: what was to be paid before today, the first of its
// days and how many they are, what is due today, what comes next and when, what nobody agreed on
// a day for, and all of it. What is nothing is left out. The server hands the same to the sender
// (private.money_owed).
export type OwedAmounts = {
  late?: number;
  since?: string;
  lateDays?: number;
  today?: number;
  next?: number;
  nextDay?: string;
  undated?: number;
  total: number;
};

export type Notice = {
  id: string;
  kind: string;
  category: Category;
  priority: Priority;
  stage: string;
  key: string;
  day: string | null;
  details: NoticeDetails;
  // The animals it was for, by their ids: all of them, also those that were seen to since. Null
  // where it is of none, and where nobody can tell: the server did not always keep them.
  animals: readonly string[] | null;
  // The entry of each of them that asked for it, by the id of the animal: the event with that next
  // day, or the matings that a lambing was expected of. Null where nobody can tell.
  askedBy: Readonly<Record<string, readonly string[]>> | null;
  // When the person was told, and when it was over for the server.
  at: string;
  overAt: string | null;
  isRead: boolean;
  // It is settled, or a later word on the same thing has taken its place.
  isOver: boolean;
};

type NoticeRow = {
  id: string;
  kind: string;
  category: string;
  priority: string;
  item_key: string;
  stage: string;
  day: string | null;
  details: string;
  animals: string | null;
  asked_by: string | null;
  read_at: string | null;
  opened_at: string | null;
  resolved_at: string | null;
  created_at: string;
};

function detailsIn(text: string): NoticeDetails {
  try {
    const said: unknown = JSON.parse(text);
    return typeof said === "object" && said !== null ? (said as NoticeDetails) : {};
  } catch {
    // Of a server that is ahead of this app: the line shows without its details.
    return {};
  }
}

// "animal/entry animal/entry", as the server writes it (private.with_entries).
function entriesIn(text: string): Record<string, string[]> {
  const entries: Record<string, string[]> = {};
  for (const one of text.split(" ")) {
    const [animal = "", entry = ""] = one.split("/");
    entries[animal] = [...(entries[animal] ?? []), entry];
  }
  return entries;
}

// Whether what a notification speaks of is still to see to, by what this phone knows of
// the farm. Someone who has just cleaned a shelter is not asked to read that it is due,
// although the server says so only with the next sync. Null as long as the board has
// not been read, or for something that is not on it.
export function isSettledHere({ kind, item_key, details }: Pick<NoticeRow, "kind" | "item_key" | "details">, standing: Standing): boolean {
  if (kind === "reminder" || kind === "assigned") {
    const { id } = detailsIn(details);
    return id !== undefined && !standing.tasks.has(id);
  }
  return (itemKinds as readonly string[]).includes(kind) && !standing.items.has(item_key);
}

// What is to see to in the farm: the things by their keys, and the tasks by their ids. Of a care
// and of the lambings of a day also for which animals it still is, by the same keys. And what
// buyers owe, on a phone that was told of it. A cleaning that is a task by now, as somebody had
// planned it for that day, is still to see to under its own key too: that is what was told before.
export type Standing = { items: ReadonlySet<string>; animals?: ReadonlyMap<string, readonly string[]>; tasks: ReadonlySet<string>; owed?: Owed };
export const standingOf = (board: Board, owed: Owed | null = null): Standing => {
  const items = reminderItems(board);
  const tasks = tasksToDo(board);
  return {
    items: new Set([...items.map((item) => item.key), ...tasks.map(turnKeyOf).filter((key) => key !== null)]),
    animals: new Map(items.flatMap((item) => (item.animals === null ? [] : [[item.key, item.animals] as const]))),
    tasks: new Set(tasks.map((task) => task.id)),
    ...(owed === null ? {} : { owed }),
  };
};

// By what a payment is told again: the first day that was agreed on for something of it, how far
// that day has come, and the amounts. What nobody agreed on a day for is only a suggestion to
// ask ('follow'), with a line of its own beside the days of the same buyer. Each under the key
// that the server gives it (private.money_owed).
export type Owed = ReadonlyMap<string, Pick<Notice, "day" | "stage" | "priority"> & { amounts: OwedAmounts }>;
// The tables that what is owed depends on.
export const owedTables = ["sheep", "sheep_prices", "finance_entries"] as const;

// What the money of the farm says of the payments that this person was told of. The owner
// corrects a day, or notes what was paid, and the bell goes by that at once, like their
// money, although the server says so only with the next sync. Null when there is none.
export async function readOwed(database: Pick<LocalDatabase, "all" | "first">, farmId: string, userId: string, today: string): Promise<Owed | null> {
  const isTold = await database.first(
    "select 1 as found from notifications where farm_id = ? and user_id = ? and kind = 'payment' and resolved_at is null limit 1",
    [farmId, userId],
  );
  if (!isTold) {
    return null;
  }
  const { sales } = await readSales(database, farmId);
  return owedOf(sales, today);
}

export function owedOf(sales: readonly Sale[], today: string): Owed {
  return new Map(
    debtsOf(sales).flatMap((debt) => {
      const { late, since, lateDays, today: dueToday, coming, undated, followUp, total } = balanceOf(debt.sales, today);
      const [next] = coming;
      const day = since ?? (dueToday > 0 ? today : next?.day);
      const stage = since !== null ? "late" : dueToday > 0 ? "today" : "soon";
      const amounts = {
        ...(since === null ? {} : { late, since, lateDays }),
        ...(dueToday > 0 ? { today: dueToday } : {}),
        ...(next ? { next: next.amount, nextDay: next.day } : {}),
        total,
      };
      const lines: [string, { day: string; stage: string; priority: Priority; amounts: OwedAmounts }][] = [];
      if (day !== undefined) {
        lines.push([`payment:${debt.key}`, { day, stage, priority: stage === "late" ? "high" : "normal", amounts }]);
      }
      // Nobody is asked before the month is over.
      if (followUp !== null && followUp <= today) {
        const key = `${day === undefined ? "payment" : "follow"}:${debt.key}`;
        lines.push([key, { day: followUp, stage: "follow", priority: "normal", amounts: { undated, total } }]);
      }
      return lines;
    }),
  );
}

// The first payment that a person is told of comes by itself, with nothing else of the farm changed:
// what is owed is read then too, so that its line has the amounts from the start.
export async function withOwed(
  database: Pick<LocalDatabase, "all" | "first">,
  standing: Standing,
  farmId: string,
  userId: string,
  today: string,
): Promise<Standing> {
  const owed = standing.owed ? null : await readOwed(database, farmId, userId, today);
  return owed === null ? standing : { ...standing, owed };
}

const isPriority = (text: string): text is Priority => (priorities as readonly string[]).includes(text);
const isCategory = (text: string): text is Category => (categories as readonly string[]).includes(text);

// More than anybody goes through, and little enough to be read again after each change.
const mostListed = 1000;

// What this person was told in this farm, the last first, but for what they put away. A
// summary is not a line of its own: what it spoke of is there line by line.
export async function readNotices(database: Pick<LocalDatabase, "all">, farmId: string, userId: string, standing: Standing | null): Promise<Notice[]> {
  const rows = await database.all<NoticeRow>(
    `select id, kind, category, priority, item_key, stage, day, details, animals, asked_by, read_at, opened_at, resolved_at, created_at from notifications
     where farm_id = ? and user_id = ? and dismissed_at is null and kind <> 'summary'
     order by created_at desc, case priority when 'critical' then 0 when 'high' then 1 else 2 end, day, item_key, id limit ${mostListed}`,
    [farmId, userId],
  );
  return rows.map((row) => {
    const owed = row.kind === "payment" && row.resolved_at === null ? standing?.owed : undefined;
    const { amounts, ...now } = owed?.get(row.item_key.toLocaleLowerCase()) ?? {};
    const isGone = owed !== undefined && amounts === undefined;
    return {
      id: row.id,
      kind: row.kind,
      category: isCategory(row.category) ? row.category : "tasks",
      priority: isPriority(row.priority) ? row.priority : "normal",
      stage: row.stage,
      key: row.item_key,
      day: row.day,
      ...now,
      details: { ...detailsIn(row.details), ...(amounts && { amounts }) },
      animals: row.animals?.split(" ") ?? null,
      askedBy: row.asked_by === null ? null : entriesIn(row.asked_by),
      at: row.created_at,
      overAt: row.resolved_at,
      isRead: row.read_at !== null || row.opened_at !== null,
      isOver: row.resolved_at !== null || isGone || (standing !== null && isSettledHere(row, standing)),
    };
  });
}

// One that the phone still shows in its own list, by its name there (see tagOf).
export type Shown = { tag: string; data: Record<string, unknown> | undefined };

// Which of them have nothing more to say: they were read, here or on another phone, or what
// they speak of is settled. One that this phone knows nothing of has just come, and stays.
export function settledAmong(shown: readonly Shown[], farm: string, notices: readonly Notice[], standing: Standing): string[] {
  const waiting = new Set(notices.filter(isUnread).map(({ key }) => tagOf(farm, key)));
  const over = new Set(notices.map(({ key }) => tagOf(farm, key)).filter((tag) => !waiting.has(tag)));
  return shown
    .filter(({ tag, data }) => {
      if (data?.farm !== farm) {
        return false;
      }
      // The phone gave it by itself: the task is one of its own.
      const { id } = detailsIn(JSON.stringify(data.details ?? {}));
      return over.has(tag) || (data.kind === "reminder" && typeof data.mark === "string" && id !== undefined && !standing.tasks.has(id));
    })
    .map(({ tag }) => tag);
}

// What the bell counts: what nobody has read and is still to see to.
export const isUnread = (notice: Notice) => !notice.isRead && !notice.isOver;
export const unreadIn = (notices: readonly Notice[]) => notices.filter(isUnread).length;

// What the list shows.
export type NoticeFilter = { about: Category | "all"; only: "unread" | "urgent" | "all" };
export const noticesFor = (notices: readonly Notice[], { about, only }: NoticeFilter) =>
  notices.filter(
    (notice) => (about === "all" || notice.category === about) && (only === "all" || (only === "unread" ? isUnread(notice) : notice.priority !== "normal")),
  );

// The parts of the list, by the day the person was told, where they are: today,
// yesterday and before that. A part without a line is not there.
export type NoticeGroup = { when: "today" | "yesterday" | "earlier"; notices: Notice[] };
export function groupNotices(notices: readonly Notice[], today: string): NoticeGroup[] {
  const yesterday = dayAfter(today, -1);
  const whenOf = ({ at }: Notice): NoticeGroup["when"] => {
    const day = dayOf(new Date(at));
    // A phone whose clock is behind: what came a moment ago is for today.
    return day >= today ? "today" : day === yesterday ? "yesterday" : "earlier";
  };
  return (["today", "yesterday", "earlier"] as const)
    .map((when) => ({ when, notices: notices.filter((notice) => whenOf(notice) === when) }))
    .filter((group) => group.notices.length > 0);
}

// --- What the person says of them ---------------------------------------------------------------

type Mark = "read_at" | "opened_at" | "dismissed_at";

// Writes one of the three moments on some of the rows. Nothing is written for someone
// who has signed out, nor over a moment that is there. How many were changed.
async function mark(database: LocalDatabase, userId: string, column: Mark, where: string, values: string[], at: string): Promise<number> {
  return database.inOneTransaction(async (transaction) => {
    if (!(await belongsTo(transaction, userId))) {
      return 0;
    }
    const rows = await transaction.all<{ id: string }>(`select id from notifications where user_id = ? and ${column} is null and ${where}`, [
      userId,
      ...values,
    ]);
    for (const { id } of rows) {
      await changeRowIn(transaction, "notifications", { id }, { [column]: at });
    }
    return rows.length;
  });
}

const now = () => new Date().toISOString();

export const markRead = (database: LocalDatabase, userId: string, noticeId: string, at = now()) => mark(database, userId, "read_at", "id = ?", [noticeId], at);

// Those of these that still wait to be read. What was settled in the meantime waits for
// nobody: each mark is a change to send, and a long list has many of them.
export const markAllRead = (database: LocalDatabase, userId: string, notices: readonly Notice[], at = now()) =>
  mark(database, userId, "read_at", "id in (select value from json_each(?))", [JSON.stringify(notices.filter(isUnread).map(({ id }) => id))], at);

// Opened by a press on the phone, which is having read it. A reminder that the phone gave by
// itself is known by its key alone. False when the row has not reached this phone yet.
export type Opened = { notification: string | null; farm: string; key: string | null };
export async function markOpened(database: LocalDatabase, userId: string, { notification, farm, key }: Opened, at = now()): Promise<boolean> {
  const where = notification === null ? "farm_id = ? and item_key = ?" : "id = ?";
  const values = notification === null ? [farm, key ?? ""] : [notification];
  await mark(database, userId, "opened_at", where, values, at);
  await mark(database, userId, "read_at", where, values, at);
  return (await database.first(`select 1 as found from notifications where user_id = ? and ${where}`, [userId, ...values])) !== null;
}

export const dismiss = (database: LocalDatabase, userId: string, noticeId: string, at = now()) =>
  mark(database, userId, "dismissed_at", "id = ?", [noticeId], at);

// What the person was told longer ago than they keep it leaves the phone, by the same
// rule as on the server (private.notifications_clean), which says nothing of it to the
// phones. The usual is 90 days.
export const usualKeepDays = 90;
export async function forgetOldNotices(database: LocalDatabase, userId: string, today: string): Promise<number> {
  return database.inOneTransaction(async (transaction) => {
    if (!(await belongsTo(transaction, userId))) {
      return 0;
    }
    const farms = await transaction.all<{ farm_id: string; keep_days: number | null }>(
      `select distinct n.farm_id, p.keep_days from notifications n
       left join notification_preferences p on p.farm_id = n.farm_id and p.user_id = n.user_id where n.user_id = ?`,
      [userId],
    );
    let forgotten = 0;
    for (const { farm_id: farmId, keep_days: days } of farms) {
      forgotten += await transaction.run(
        `delete from notifications where user_id = ? and farm_id = ? and local_state = 'synced' and created_at < ?
           and (resolved_at is not null or kind in ('summary', 'reminder', 'month'))`,
        [userId, farmId, dayAfter(today, -(days ?? usualKeepDays)) ?? today],
      );
    }
    if (forgotten > 0) {
      transaction.changed(["notifications"]);
    }
    return forgotten;
  });
}
