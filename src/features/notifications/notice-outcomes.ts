// What became of something that a person was told of, once the notification has nothing more to
// say. That it is over does not say that it was done: they may have turned the subject off, the
// task may be somebody else's by now, or be for another day. Only what the records of the farm
// show is said to be done, and where they show nothing, nothing is said.
//
// Like the "...-records.ts" files, this one is run by the tests in Node on a real SQLite.
import type { LocalDatabase } from "@/lib/db/local-database";

import { dayOf } from "../../lib/calendar-date.ts";
import { farmsRows } from "../../lib/sync/farms-rows.ts";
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

// Whether it is still to see to, by what this phone knows of the farm.
function isStillOpen({ kind, key, details }: Notice, standing: Standing): boolean {
  if (ofTask.includes(kind)) {
    return details.id !== undefined && standing.tasks.has(details.id);
  }
  return standing.items.has(key) || standing.owed?.has(key.toLocaleLowerCase()) === true;
}

type Rows = Pick<LocalDatabase, "all">;

// What the records say of each kind: whether it was done, or settled, since the person was told.
// An act counts from the day it was due or told on, whichever is first: a cleaning of today can
// have been noted before the word of the morning reached the phone.
async function readFacts(database: Rows, farmId: string, notices: readonly Notice[]): Promise<{ found: ReadonlySet<string>; owed: ReadonlySet<string> }> {
  const found = new Set<string>();
  // Of payments that nobody is told of any more, those that are still owed: the day was moved, or the sale has none now.
  const owed = new Set<string>();
  const since = ({ day, at }: Notice) => {
    const told = dayOf(new Date(at));
    return day !== null && day < told ? day : told;
  };
  const about = (...kinds: string[]) => notices.filter((notice) => kinds.includes(notice.kind) && notice.details.id !== undefined);
  const ids = (some: readonly Notice[]) => JSON.stringify([...new Set(some.map((notice) => notice.details.id))]);
  // For each of these notices, whether its thing has an act on its day or after.
  const acted = async (some: readonly Notice[], sql: string) => {
    if (some.length === 0) return;
    const rows = await database.all<{ id: string; day: string }>(sql, [farmId, ids(some)]);
    const last = new Map<string, string>();
    for (const { id, day } of rows) {
      if (day > (last.get(id) ?? "")) last.set(id, day);
    }
    for (const notice of some) {
      const day = last.get(notice.details.id ?? "");
      if (day !== undefined && day >= since(notice)) found.add(notice.id);
    }
  };
  const isIn = "in (select value from json_each(?))";

  const tasks = about(...ofTask);
  if (tasks.length > 0) {
    const done = await database.all<{ id: string }>(
      `select id from ${farmsRows("farm_tasks")} where farm_id = ? and id ${isIn} and completed_at is not null and deleted_at is null`,
      [farmId, ids(tasks)],
    );
    const over = new Set(done.map((row) => row.id));
    for (const notice of tasks) if (over.has(notice.details.id ?? "")) found.add(notice.id);
  }
  const emergencies = about("emergency");
  if (emergencies.length > 0) {
    const closed = await database.all<{ id: string }>(
      `select id from ${farmsRows("sheep_health_records")} where farm_id = ? and id ${isIn} and emergency = 'over' and deleted_at is null`,
      [farmId, ids(emergencies)],
    );
    const over = new Set(closed.map((row) => row.id));
    for (const notice of emergencies) if (over.has(notice.details.id ?? "")) found.add(notice.id);
  }
  const acts = (kind: string) =>
    `select r.item_id as id, max(r.done_on) as day from ${farmsRows("upkeep_records")} r join ${farmsRows("upkeep_items")} i on i.id = r.item_id
     where r.farm_id = ? and r.item_id ${isIn} and r.kind = '${kind}' and r.deleted_at is null and i.deleted_at is null group by r.item_id`;
  await acted(about("cleaning", "service", "washing"), acts("done"));
  await acted(about("repair"), acts("repair"));
  await acted(about("supply"), acts("purchase"));
  await acted(
    about("feed"),
    `select m.feed_item_id as id, max(m.recorded_on) as day from ${farmsRows("feed_movements")} m join ${farmsRows("feed_items")} i on i.id = m.feed_item_id
     where m.farm_id = ? and m.feed_item_id ${isIn} and m.kind = 'purchase' and m.deleted_at is null and i.deleted_at is null group by m.feed_item_id`,
  );

  // The care of several animals has no id: it is known by its kind and its product.
  const cares = notices.filter((notice) => notice.kind === "care");
  if (cares.length > 0) {
    const given = await database.all<{ kind: string; title: string; day: string }>(
      `select kind, title, max(recorded_on) as day from ${farmsRows("sheep_health_records")} where farm_id = ? and deleted_at is null and kind in ('vaccination', 'deworming') group by kind, title`,
      [farmId],
    );
    for (const notice of cares) {
      const of = `${careKey({ kind: notice.details.care === "deworming" ? "deworming" : "vaccination", title: notice.details.title ?? "" })}`;
      if (given.some(({ kind, title, day }) => careKey({ kind: kind === "deworming" ? "deworming" : "vaccination", title }) === of && day >= since(notice))) {
        found.add(notice.id);
      }
    }
  }
  // Nor have the lambings of a day: they are over once each of its ewes has lambed.
  const lambings = notices.filter((notice) => notice.kind === "lambing" && notice.day !== null);
  if (lambings.length > 0) {
    const days = await database.all<{ day: string; lambed: number; waiting: number }>(
      `select expected_lambing_on as day, sum(status = 'lambed') as lambed, sum(status in ('mated', 'pregnant')) as waiting
       from ${farmsRows("sheep_matings")} where farm_id = ? and deleted_at is null group by expected_lambing_on`,
      [farmId],
    );
    for (const notice of lambings) {
      const ewes = days.find((one) => one.day === notice.day);
      if (ewes && ewes.lambed > 0 && ewes.waiting === 0) found.add(notice.id);
    }
  }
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
  const current = new Set(notices.filter((notice) => !notice.isOver).map((notice) => notice.key));
  const open = new Set(over.filter((notice) => isStillOpen(notice, standing)).map((notice) => notice.id));
  const facts = await readFacts(
    database,
    farmId,
    over.filter((notice) => !open.has(notice.id) && !current.has(notice.key)),
  );
  const acts = ["cleaning", "washing", "service", "repair", "care", ...ofTask];
  const outcomeOf = (notice: Notice): Outcome => {
    if (current.has(notice.key)) {
      return "replaced";
    }
    if (open.has(notice.id) || facts.owed.has(notice.id)) {
      return "open";
    }
    return !facts.found.has(notice.id) ? "unknown" : acts.includes(notice.kind) ? "done" : "settled";
  };
  return Object.fromEntries(over.map((notice) => [notice.id, outcomeOf(notice)]));
}
