// What became of something that a person was told of, once the notification has nothing more to
// say. That it is over does not say that it was done: they may have turned the subject off, the
// task may be somebody else's by now, or be for another day. Only what the records of the farm
// show is said to be done, and where they show nothing, nothing is said.
//
// And they have to show it of the very thing that was asked for: of each animal that it was for,
// and of that turn. That something alike was done, to another animal or at another time, is no
// answer to it. What asked is kept with the notification: the entry of each animal that named that
// day. Another entry that names the same day, an old one that somebody adds years later, did not
// ask for anything.
//
// Like the "...-records.ts" files, this one is run by the tests in Node on a real SQLite.
import type { LocalDatabase } from "@/lib/db/local-database";

import { dayAfter, dayOf, daysBetween } from "../../lib/calendar-date.ts";
import { farmsRows } from "../../lib/sync/farms-rows.ts";
import { momentInOrder, momentInOrderSql } from "../../lib/sync/server-time.ts";
import { readSales, saleKey } from "../farm/finance/finance-records.ts";
import { careKey } from "../sheep/health-records.ts";
import type { Notice, Standing } from "./notification-records.ts";

// done      the task was marked done, the place cleaned, the tool repaired, the animals treated
// settled   the stock was bought, the buyer has paid, the birth is recorded, the emergency closed
// open      it is still to see to
// replaced  a later notification on the same thing has taken its place
// unknown   the records do not say, or it is no longer in the farm
export type Outcome = "done" | "settled" | "open" | "replaced" | "unknown";

const ofTask = ["task", "reminder", "assigned"];

// Whether it is still to see to, by what this phone knows of the farm. A care or a lambing of the
// same day is, where it is one of its own animals that still waits for it.
function isStillOpen({ kind, key, details, animals }: Notice, standing: Standing): boolean {
  if (ofTask.includes(kind)) {
    return details.id !== undefined && standing.tasks.has(details.id);
  }
  const waiting = standing.animals?.get(key);
  if (waiting !== undefined) {
    return (animals ?? [details.sheep]).some((animal) => animal !== undefined && waiting.includes(animal));
  }
  return standing.items.has(key) || standing.owed?.has(key.toLocaleLowerCase()) === true;
}

// Whether the later one speaks of the same thing, and has taken the place of the other: of a care
// and of a lambing, where some of the animals are the same. Of one that does not know its animals
// the key says it.
const isSameThing = (one: Notice, later: Notice) =>
  one.key === later.key && (one.animals === null || later.animals === null || one.animals.some((animal) => later.animals?.includes(animal)));

type Rows = Pick<LocalDatabase, "all">;

const isIn = "in (select value from json_each(?))";
const listed = (values: Iterable<string | undefined>) => JSON.stringify([...new Set(values)].filter((value) => value !== undefined));

// Whether each of the animals of a notification has what its entries asked for, by `has`. It was for all
// of them, also those that left it since: where nobody can tell for whom it was, or what asked, it is not.
const forEach = ({ animals, askedBy }: Notice, has: (animal: string, entries: readonly string[]) => boolean): boolean =>
  animals !== null && animals.length > 0 && askedBy !== null && animals.every((animal) => has(animal, askedBy[animal] ?? []));

type Care = { id: string; sheep_id: string; kind: string; title: string; day: string; next_due_on: string | null; to_check: number };

// Whether what was given on `day` is for the turn that an event of `before` named for `dueOn`: where it is
// nearer to that one than to the turn before it, which is that event, and than to the one after it. Weeks
// early or late it still is, as with a wash (see washing-records.ts). Once it is nearer to another turn nobody can tell.
function isOfTurn(day: string, before: string, dueOn: string): boolean {
  const turn = daysBetween(before, dueOn) ?? 0;
  const beside = daysBetween(dueOn, day) ?? Infinity;
  return Math.abs(beside) * 2 <= turn;
}

// Of the vaccinations and dewormings: of each animal that it was for, the event that asked still does, for
// this very product and this very day, and the animal got it after that, in that turn. Two people can have
// noted one care: what is of the same day as the one that asked is that one. What was moved, taken back or is
// another product by now asks for nothing there any more, and an event that somebody has to check says nothing yet.
async function cared(database: Rows, farmId: string, notices: readonly Notice[]): Promise<Notice[]> {
  if (notices.length === 0) {
    return [];
  }
  const rows = await database.all<Care>(
    `select h.id, h.sheep_id, h.kind, h.title, h.recorded_on as day, h.next_due_on, coalesce(json_type(h.plan_review, '$.wasKind') is not null, 0) as to_check
     from ${farmsRows("sheep_health_records")} h join ${farmsRows("sheep")} s on s.id = h.sheep_id
     where h.farm_id = ? and s.farm_id = h.farm_id and s.deleted_at is null and h.deleted_at is null and h.kind in ('vaccination', 'deworming') and h.sheep_id ${isIn}
     order by h.recorded_on, ${momentInOrderSql("h.created_at")}, h.id`,
    [farmId, listed(notices.flatMap((notice) => notice.animals ?? []))],
  );
  const productOf = (kind: string | undefined, title: string | undefined) =>
    careKey({ kind: kind === "deworming" ? "deworming" : "vaccination", title: title ?? "" });
  const given = new Map<string, Care[]>();
  for (const row of rows) {
    const key = `${row.sheep_id} ${productOf(row.kind, row.title)}`;
    given.set(key, [...(given.get(key) ?? []), row]);
  }
  return notices.filter((notice) =>
    forEach(notice, (animal, [entry]) => {
      const events = (given.get(`${animal} ${productOf(notice.details.care, notice.details.title)}`) ?? []).filter((event) => !event.to_check);
      const asked = events.find((event) => event.id === entry);
      const { day } = notice;
      return (
        asked !== undefined && day !== null && asked.next_due_on === day && events.some((event) => event.day > asked.day && isOfTurn(event.day, asked.day, day))
      );
    }),
  );
}

// Of the lambings expected on a day: each ewe that it was about has lambed, from one of the matings that
// it was said of, and that day is still the one of that mating. That others did says nothing of her, nor
// does an old mating that somebody enters since.
async function lambed(database: Rows, farmId: string, notices: readonly Notice[]): Promise<Notice[]> {
  if (notices.length === 0) {
    return [];
  }
  const rows = await database.all<{ id: string; ewe_id: string; day: string; status: string }>(
    `select id, ewe_id, expected_lambing_on as day, status from ${farmsRows("sheep_matings")}
     where farm_id = ? and deleted_at is null and id ${isIn}`,
    [farmId, listed(notices.flatMap((notice) => Object.values(notice.askedBy ?? {}).flat()))],
  );
  return notices.filter((notice) =>
    forEach(notice, (ewe, entries) => {
      const asked = rows.filter((row) => row.ewe_id === ewe && row.day === notice.day && entries.includes(row.id));
      return asked.some((row) => row.status === "lambed") && !asked.some((row) => row.status === "mated" || row.status === "pregnant");
    }),
  );
}

type Act = { id: string; day: string; at: string };
type Plan = { id: string; every_days: number | null; first_due_on: string };

// Of the cleanings, the services and the washings: the first act after which the day of the
// notification was over. That day was either the one after the act before, or the first of all, by
// the days the entry has now. They can have been changed since: then the act was noted before the
// notification was over. One that was put off, or that nobody wants any more, is not done on its
// old day by what is done later. Or the task that somebody had planned of it for that very day is done.
async function finished(database: Rows, farmId: string, notices: readonly Notice[]): Promise<Notice[]> {
  if (notices.length === 0) {
    return [];
  }
  const ids = listed(notices.map((notice) => notice.details.id));
  const plans = await database.all<Plan>(
    `select id, every_days, first_due_on from ${farmsRows("upkeep_items")} where farm_id = ? and id ${isIn} and deleted_at is null`,
    [farmId, ids],
  );
  const acts = await database.all<Act>(
    `select item_id as id, done_on as day, min(${momentInOrderSql("created_at")}) as at from ${farmsRows("upkeep_records")}
     where farm_id = ? and item_id ${isIn} and kind = 'done' and deleted_at is null group by item_id, done_on order by done_on`,
    [farmId, ids],
  );
  const tasks = await database.all<Pick<Act, "id" | "day">>(
    `select planned_item_id as id, due_on as day from ${farmsRows("farm_tasks")}
     where farm_id = ? and planned_item_id ${isIn} and planned_act = 'done' and completed_at is not null and deleted_at is null`,
    [farmId, ids],
  );
  return notices.filter((notice) => {
    const plan = plans.find((one) => one.id === notice.details.id);
    const days = acts.filter((act) => act.id === notice.details.id);
    const next = days.findIndex((act) => act.day >= since(notice));
    if (plan && tasks.some((task) => task.id === plan.id && task.day === notice.day)) {
      return true;
    }
    if (!plan || next < 0) {
      return false;
    }
    const before = days.at(next - 1);
    const dueOn = next === 0 || !before ? plan.first_due_on : plan.every_days === null ? null : dayAfter(before.day, plan.every_days);
    return dueOn === notice.day || (notice.overAt !== null && days[next].at <= momentInOrder(notice.overAt));
  });
}

// An act counts from the day it was due or told on, whichever is first: a cleaning of today can
// have been noted before the word of the morning reached the phone.
function since({ day, at }: Notice): string {
  const told = dayOf(new Date(at));
  return day !== null && day < told ? day : told;
}

// What the records say of each kind: whether it was done, or settled, since the person was told.
async function readFacts(database: Rows, farmId: string, notices: readonly Notice[]): Promise<{ found: ReadonlySet<string>; owed: ReadonlySet<string> }> {
  // Of payments that nobody is told of any more, those that are still owed: the day was moved, or the sale has none now.
  const owed = new Set<string>();
  const about = (...kinds: string[]) => notices.filter((notice) => kinds.includes(notice.kind) && notice.details.id !== undefined);
  const ofDays = (kind: string) => notices.filter((notice) => notice.kind === kind && notice.day !== null);
  const found = new Set(
    [
      ...(await finished(database, farmId, about("cleaning", "service", "washing"))),
      ...(await cared(database, farmId, ofDays("care"))),
      ...(await lambed(database, farmId, ofDays("lambing"))),
    ].map((notice) => notice.id),
  );
  // For each of these notices, whether its thing is among what this finds, by the id that `of` gives.
  const isThere = async (some: readonly Notice[], of: (notice: Notice) => string | undefined, sql: string) => {
    if (some.length === 0) return;
    const rows = await database.all<{ id: string; day?: string }>(sql, [farmId, listed(some.map(of))]);
    const last = new Map(rows.map((row) => [row.id, row.day]));
    for (const notice of some) {
      const id = of(notice) ?? "";
      const day = last.get(id);
      if (last.has(id) && (day === undefined || day >= since(notice))) found.add(notice.id);
    }
  };
  const itsId = (notice: Notice) => notice.details.id;

  await isThere(
    about(...ofTask),
    itsId,
    `select id from ${farmsRows("farm_tasks")} where farm_id = ? and id ${isIn} and completed_at is not null and deleted_at is null`,
  );
  await isThere(
    about("emergency"),
    itsId,
    `select id from ${farmsRows("sheep_health_records")} where farm_id = ? and id ${isIn} and emergency = 'over' and deleted_at is null`,
  );
  // The breakdown itself, which its key names: a repair came after it.
  await isThere(
    about("repair"),
    (notice) => notice.key.replace(/^repair:/, ""),
    `select p.id from ${farmsRows("upkeep_records")} p where p.farm_id = ? and p.id ${isIn} and p.kind = 'problem' and p.deleted_at is null and exists (
       select 1 from ${farmsRows("upkeep_records")} r join ${farmsRows("upkeep_items")} i on i.id = r.item_id
       where r.item_id = p.item_id and r.kind = 'repair' and r.deleted_at is null and i.deleted_at is null and (r.done_on > p.done_on
         or (r.done_on = p.done_on and ${momentInOrderSql("r.created_at")} >= ${momentInOrderSql("p.created_at")})))`,
  );
  // What was counted was not bought.
  await isThere(
    about("supply"),
    itsId,
    `select r.item_id as id, max(r.done_on) as day from ${farmsRows("upkeep_records")} r join ${farmsRows("upkeep_items")} i on i.id = r.item_id
     where r.farm_id = ? and r.item_id ${isIn} and r.kind = 'purchase' and r.counted_after is null and r.deleted_at is null and i.deleted_at is null group by r.item_id`,
  );
  await isThere(
    about("feed"),
    itsId,
    `select m.feed_item_id as id, max(m.recorded_on) as day from ${farmsRows("feed_movements")} m join ${farmsRows("feed_items")} i on i.id = m.feed_item_id
     where m.farm_id = ? and m.feed_item_id ${isIn} and m.kind = 'purchase' and m.counted_after is null and m.deleted_at is null and i.deleted_at is null group by m.feed_item_id`,
  );

  const payments = notices.filter((notice) => notice.kind === "payment");
  if (payments.length > 0) {
    const { sales } = await readSales(database, farmId);
    for (const notice of payments) {
      const who = notice.key.toLocaleLowerCase().replace(/^(payment|follow):/, "");
      const theirs = sales.filter((sale) => sale.price !== null && saleKey(sale) === who);
      if (theirs.some((sale) => sale.owed > 0)) owed.add(notice.id);
      else if (theirs.length > 0) found.add(notice.id);
    }
  }
  return { found, owed };
}

// What became of each that is over, by its id. Of one whose board was not read yet nothing is known.
export async function readOutcomes(database: Rows, farmId: string, notices: readonly Notice[], standing: Standing | null): Promise<Record<string, Outcome>> {
  const over = notices.filter((notice) => notice.isOver);
  if (over.length === 0 || standing === null) {
    return {};
  }
  const current = notices.filter((notice) => !notice.isOver);
  const replaced = new Set(over.filter((notice) => current.some((later) => isSameThing(notice, later))).map((notice) => notice.id));
  const open = new Set(over.filter((notice) => isStillOpen(notice, standing)).map((notice) => notice.id));
  const facts = await readFacts(
    database,
    farmId,
    over.filter((notice) => !open.has(notice.id) && !replaced.has(notice.id)),
  );
  const acts = ["cleaning", "washing", "service", "repair", "care", ...ofTask];
  const outcomeOf = (notice: Notice): Outcome => {
    if (replaced.has(notice.id)) {
      return "replaced";
    }
    if (open.has(notice.id) || facts.owed.has(notice.id)) {
      return "open";
    }
    return !facts.found.has(notice.id) ? "unknown" : acts.includes(notice.kind) ? "done" : "settled";
  };
  return Object.fromEntries(over.map((notice) => [notice.id, outcomeOf(notice)]));
}
