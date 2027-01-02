// What somebody counted of a stock, and what is left of it since: the same for the feed and for
// the supplies, whose tables call an entry and a day otherwise.
//
// A count says what was there at one moment. Nothing that is noted afterwards for the time before
// it changes that: use that another phone sends late, or that somebody remembers days after, was
// gone already when they looked. So what is left is the last count, and what came in and was used
// after it, by when that happened and not by when it reached this phone. Without a count it is
// what was bought less what was used, as long as something was bought.
//
// The server works it out the same way (private.stock_left in 0041_counted_stays_counted.sql),
// and the tests compare the two on farms made at random.
import type { DatabaseCalls } from "@/lib/db/local-database";

import { addRow, changeRowIn } from "../../../lib/sync/local-changes.ts";
import { momentInOrderSql, serverTimeInMilliseconds } from "../../../lib/sync/server-time.ts";
import { toHundredths } from "./feed-quantities.ts";

// The two tables of what moves a stock, with their words for its entry and for the day.
const tables = {
  feed_movements: { item: "feed_item_id", day: "recorded_on" },
  upkeep_records: { item: "item_id", day: "done_on" },
} as const;
export type StockTable = keyof typeof tables;

// Where something belongs beside the last count of its stock:
//   before   it was in what was counted already, or gone from it
//   after    it changes what is left
//   unknown  it is of the day of the count, and nobody has said: it changes nothing until then
export type Place = "before" | "after" | "unknown";

// The last count of a stock: its day, and its moment there. Without a moment it is of the end of
// its day: all that was used on it was used before. `onHand` is null in one of an app of before
// from which nobody can tell any more what was seen.
export type LastCount = { id: string; day: string; at: string | null; onHand: number | null };

// The rows that can be counts, by their indexes: a farm has thousands of movements, and few of them are.
const mayBeCounts = (table: StockTable) =>
  `(select id from ${table} where counted_after is not null union select id from ${table} where local_state <> 'synced')`;

// The last count of each stock among these rows, one for an entry: "left join ${lastCounts(...)} c on c.item_id = ...".
// `rows` are the movements as the farm has them (see farmsRows), and `of` narrows them down.
export function lastCounts(table: StockTable, rows: string, of = "1"): string {
  const { item, day } = tables[table];
  return `(select item_id, id, day, happened_at, on_hand from (
      select k.${item} as item_id, k.id, k.${day} as day, k.happened_at, k.on_hand, row_number() over (partition by k.${item}
        order by k.${day} desc, k.happened_at is not null, ${momentInOrderSql("k.happened_at")} desc, ${momentInOrderSql("k.created_at")} desc, k.id desc) as place
      from ${mayBeCounts(table)} some cross join ${rows} k on k.id = some.id where k.counted_after is not null and k.deleted_at is null and ${of}) where place = 1)`;
}

// The place of a movement `m` beside the last count `c` of its stock (see lastCounts).
export const placeSql = (table: StockTable, m = "m", c = "c"): string => {
  const { day } = tables[table];
  return `case when ${c}.id is null or ${m}.${day} > ${c}.day then 'after'
      when ${m}.${day} < ${c}.day or ${c}.happened_at is null then 'before'
      when ${m}.happened_at is not null then case when ${momentInOrderSql(`${m}.happened_at`)} > ${momentInOrderSql(`${c}.happened_at`)} then 'after' else 'before' end
      when ${momentInOrderSql(`${m}.created_at`)} <= ${momentInOrderSql(`${c}.happened_at`)} then 'before'
      else 'unknown' end`;
};

// How much had been used of a stock on the day of a count by then, for the row `m` of that count.
export const usedByThen = (table: StockTable, rows: string, m = "m"): string => {
  const { item, day } = tables[table];
  return `case when ${m}.counted_after is not null then (select coalesce(sum(u.quantity), 0) from ${rows} u
      where u.${item} = ${m}.${item} and u.${day} = ${m}.${day} and u.kind = 'usage' and u.deleted_at is null
        and (${m}.happened_at is null or ${momentInOrderSql("coalesce(u.happened_at, u.created_at)")} <= ${momentInOrderSql(`${m}.happened_at`)})) end`;
};

// What a question sums up of the stock of its entry `i` for stockIn, as one text: "select ... ${stockOfEntry(...)} as standing from feed_items i".
// The last count comes first, once, and then the movements by their index, as few of them came after it.
// Of what is from before it all that counts is whether there was any.
export const stockOfEntry = (table: StockTable, rows: string): string => {
  const { item, day } = tables[table];
  const place = placeSql(table);
  const isIts = (m: string) => `${m}.${item} = i.id and ${m}.kind in ('purchase', 'usage') and ${m}.deleted_at is null`;
  return `(select json_object('count_id', c.id, 'count_day', c.day, 'count_at', c.happened_at, 'seen', c.on_hand,
      'purchases', sum(m.counted_after is null and m.kind = 'purchase'),
      'moved_since', sum(case when m.counted_after is not null or ${place} <> 'after' then 0 when m.kind = 'purchase' then m.quantity else -m.quantity end),
      'was_there', max(case when m.counted_after is not null then m.on_hand > 0 when m.kind = 'purchase' then 1 else ${place} <> 'after' end)
        or (c.id is not null and exists (select 1 from ${rows} b where ${isIts("b")} and b.${day} < c.day and (b.counted_after is null or b.on_hand > 0))),
      'unplaced', sum(m.counted_after is null and ${place} = 'unknown'),
      'unplaced_id', min(case when m.counted_after is null and ${place} = 'unknown' then m.id end),
      'unplaced_in', max(m.counted_after is null and m.kind = 'purchase' and ${place} = 'unknown'))
    from (select k.* from (select 1 as one) left join ${lastCounts(table, rows, `k.${item} = i.id`)} k) c cross join ${rows} m
    where ${isIts("m")} and (c.id is null or m.${day} >= c.day))`;
};

type StockSums = {
  count_id: string | null;
  count_day: string | null;
  count_at: string | null;
  seen: number | null;
  purchases: number | null;
  moved_since: number | null;
  was_there: number | null;
  unplaced: number | null;
  unplaced_id: string | null;
  unplaced_in: number | null;
};

// What is left of a stock.
export type Stock = {
  // Null as long as nobody has counted it, nor bought any.
  left: number | null;
  // There was some of it once: what is out now has run out.
  wasThere: boolean;
  count: LastCount | null;
  // How many entries of the day of the last count somebody has to place before it or after it, with
  // the id of one, and whether one of them came in: then it may well not be out.
  unplaced: number;
  toPlace: string | null;
  mayHaveMore: boolean;
};

export function stockIn(standing: string): Stock {
  const sums = JSON.parse(standing) as StockSums;
  const count = sums.count_id === null || sums.count_day === null ? null : { id: sums.count_id, day: sums.count_day, at: sums.count_at, onHand: sums.seen };
  const since = sums.moved_since ?? 0;
  const left = count === null ? (sums.purchases ? since : null) : count.onHand === null ? null : count.onHand + since;
  return {
    left: left === null ? null : toHundredths(left),
    wasThere: sums.was_there === 1,
    count,
    unplaced: sums.unplaced ?? 0,
    toPlace: sums.unplaced_id,
    mayHaveMore: sums.unplaced_in === 1,
  };
}

// What a person says in a form of something of the day of the last count: that it was before it or
// after it, or nothing yet.
export type Side = "before" | "after" | "unsaid";

// What an entry of a day is beside the last count, for the form that notes it. Only the person can
// say it of the very day of that count ("asks"). What is noted today comes after a count that is
// there already, unless they say otherwise; of an entry that nobody could place they have to say.
export function placeOnDay(count: LastCount | null, day: string | null, { side, today }: { side: Side; today: string }): { asks: boolean; place: Place } {
  if (count === null || day === null || day > count.day) {
    return { asks: false, place: "after" };
  }
  if (day < count.day || count.at === null) {
    return { asks: false, place: "before" };
  }
  return { asks: true, place: side !== "unsaid" ? side : day === today ? "after" : "unknown" };
}

// The same as it is written down (see InItsDay). Of a day that has passed, and that nobody counted
// on as far as this phone knows, only the day is known.
export const orderOf = ({ asks, place }: { asks: boolean; place: Place }, day: string, today: string): InItsDay =>
  asks && !(place === "after" && day === today) ? place : day === today ? "now" : "unknown";

// --- Writing ------------------------------------------------------------------------------------

// Where in its day something belongs, as whoever notes it knows it:
//   now      it is noted as it happens: after all that this phone knows of that day
//   before   it was there, or gone, before the last count of that day
//   after    it came after that count
//   unknown  it is noted later on, and nobody has said. Of a count: it is of the end of its day.
export type InItsDay = "now" | Place;

// The moment that says so, by which two entries of one day are told apart on every phone. The
// clocks of two phones differ: what is noted by somebody who has the other entry in view comes
// after it all the same.
export async function momentIn(
  calls: Pick<DatabaseCalls, "first">,
  table: StockTable,
  { rows, itemId, day, order, now, but }: { rows: string; itemId: string; day: string; order: InItsDay; now: string; but?: string },
): Promise<string | null> {
  if (order === "unknown") {
    return null;
  }
  const { item, day: itsDay } = tables[table];
  const known = await calls.first<{ at: string }>(
    `select m.happened_at as at from ${rows} m
     where m.${item} = ? and m.${itsDay} = ? and m.id is not ? and m.deleted_at is null and m.happened_at is not null ${order === "now" ? "" : "and m.counted_after is not null"}
     order by ${momentInOrderSql("m.happened_at")} desc limit 1`,
    [itemId, day, but ?? null],
  );
  const last = known && serverTimeInMilliseconds(known.at);
  if (order === "now") {
    return last !== null && last >= Date.parse(now) ? new Date(last + 1).toISOString() : now;
  }
  // The count is gone by now, or has no moment: there is nothing left to be before or after.
  return last === null ? null : new Date(last + (order === "after" ? 1 : -1)).toISOString();
}

// Whether anything came in that this phone knows of, or somebody has counted what there is.
export const isStocked = async (calls: Pick<DatabaseCalls, "first">, table: StockTable, rows: string, itemId: string): Promise<boolean> =>
  (await calls.first(`select 1 as found from ${rows} m where m.${tables[table].item} = ? and m.kind = 'purchase' and m.deleted_at is null limit 1`, [
    itemId,
  ])) !== null;

// Somebody counted a stock: what they saw. The two last ones are for the apps of before, and the
// farm works them out from what it has (see 0041_counted_stays_counted.sql).
export const countColumns = (onHand: number) => ({ on_hand: onHand, quantity: onHand, counted_after: 0 });

// Writes the first count of a stock. One that was taken back is noted anew under the same id: it
// is one count of one stock. It is of whoever counted last. The farm signs it so, and the phone
// shows it from now on.
export async function writeCount(
  transaction: DatabaseCalls,
  table: StockTable,
  row: Record<string, string | number | null> & { id: string; on_hand: number; done_by: string },
): Promise<void> {
  if ((await transaction.first(`select 1 as found from ${table} where id = ?`, [row.id])) === null) {
    await addRow(transaction, table, row);
    return;
  }
  const { day } = tables[table];
  const { on_hand, happened_at } = row;
  await changeRowIn(transaction, table, { id: row.id }, { ...countColumns(on_hand), happened_at, [day]: row[day] ?? null, notes: null, deleted_at: null });
  await transaction.run(`update ${table} set done_by = ? where id = ?`, [row.done_by, row.id]);
}
