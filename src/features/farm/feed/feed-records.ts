// The feed of a farm as the screens show it, read from the phone's own
// database, and what a person enters about it there: the kinds of feed the
// farm keeps, what it buys of them and what it gives its animals each day. The
// stock of an item is never stored: it is the purchases minus the usage,
// computed here, on the phone, as the server would. Like every
// "...-records.ts" file, this one is run by the tests in Node on a real SQLite:
// it imports types with "import type", and values from files named by their
// path with the ".ts" at the end.
import type { DatabaseCalls, LocalDatabase } from "@/lib/db/local-database";

import { dayAfter, dayFromParts, daysBetween, partsOfDay } from "../../../lib/calendar-date.ts";
import { accountOn, belongsTo, ownsFarm } from "../../../lib/db/account.ts";
import { countId } from "../../../lib/db/shared-ids.ts";
import { farmsRows } from "../../../lib/sync/farms-rows.ts";
import { addRow, changeRow, changeRowIn, dropChangesIn, ownAnswers, tryAgainIn } from "../../../lib/sync/local-changes.ts";
import { isMadeHere, readChanges } from "../../../lib/sync/rows.ts";
import { syncedTables } from "../../../lib/sync/tables.ts";
import { endIn } from "../../../lib/sync/take-back.ts";
import { packWordOf, type FeedPack } from "./feed-packs.ts";
import { largestQuantity, toHundredths } from "./feed-quantities.ts";

// The tables the feed depends on: read it again when one of them changes. The
// animals are among them: the cost of the feed is also given per sheep.
export const feedTables = ["feed_items", "feed_movements", "feed_purchase_costs", "sheep"] as const;

// Which animals a kind of feed, or a feeding, is for. Null is the whole farm.
export type FeedSpecies = "sheep" | "poultry";

// What a screen shows: everything, or one species. An item for the whole farm
// shows under every choice.
export type FeedFilter = "all" | FeedSpecies;

export const inSpecies = (species: FeedSpecies | null, filter: FeedFilter) => filter === "all" || species === null || species === filter;

export type MovementKind = "purchase" | "usage";

// The limits the forms hold to. The server has the same rules.
export const longestFeedName = 60;
export const longestUnit = 20;
export const longestFeedNotes = 1000;
// The days of stock left under which the app warns, unless the item says otherwise.
export const usualLowStockDays = 14;
export const mostLowStockDays = 365;
// The highest cost of one purchase, a whole number of the farm's money.
export const highestCost = 999_999_999;
// How many days back the daily usage is counted over. Of a feed the last two weeks
// count twice and the last one three times: it follows a flock that grows or is sold.
export const usageWindowDays = 30;
const countedAgain = [14, 7] as const;
const timesToday = 1 + countedAgain.length;

// Why the server would not take what this phone said of a row.
export type RefusedFeed = {
  // The server never had this row: giving it up takes it off the phone.
  isNew: boolean;
  // The row is removed on this phone, and the server keeps it.
  removal: boolean;
};

export type FeedItem = {
  id: string;
  name: string;
  unit: string;
  // What one pack of it holds, when it comes in packs.
  pack: FeedPack | null;
  species: FeedSpecies | null;
  lowStockDays: number;
  notes: string | null;
  // The day the farm stopped using it, in the server's words. Null while it is in use.
  stoppedOn: string | null;
  // Set when the server refused what this phone said of this item.
  refused: RefusedFeed | null;
};

// Where the stock of an item stands:
//   unknown  nobody has counted it, nor bought any: what is left is not known,
//            whatever was given of it
//   empty    nothing is left: a purchase is due
//   low      the days left are within the warning of the item: an order is due
//   ok       enough for longer than that
//   noUsage  something is in stock, and no feeding of the last days says how
//            long it lasts
export type StockStatus = "unknown" | "empty" | "low" | "ok" | "noUsage";

export type StockState = {
  status: StockStatus;
  // Whole days of stock left at the daily usage, and the day it runs out.
  // Nothing when the stock is empty or the usage unknown.
  daysLeft: number | null;
  runsOutOn: string | null;
  // How full the bar is, from 0 to 1: full at four times the warning of the
  // item, so that the warning itself is a quarter. Nothing without a usage.
  fill: number | null;
};

// What was used of a stock, and in how many days.
export type Usage = { used: number; days: number };

// The whole days a stock lasts. They are counted in hundredths, which are whole
// numbers, and in one division: a usage a day that is rounded first takes a day off
// a stock that lasts exactly so long, or gives it one. The server counts the same
// (private.reminder_items).
function daysOfStock(stock: number, { used, days }: Usage): number {
  const left = Math.round(stock * 100) * days;
  const usedInThem = Math.round(used * 100);
  return (left - (left % usedInThem)) / usedInThem;
}

// What is used of a feed a day, as what was used in how many days. `used` is what was
// given in the last days, those that count more counted as often, and `daysKnown` how
// long the feed has been given. A day that is not over lowers the usage until its feed is
// given: there are two ways to count then, with it and without it, and the heavier usage
// stands. So what is left never lasts longer because it is morning. Nothing for a feed
// that was not given in those days.
//
// The server counts the same (private.reminder_items in 0031_feed_distribution.sql).
function usagesOf({ used, today, daysKnown }: { used: number; today: number; daysKnown: number }): Usage[] {
  const days = [usageWindowDays, ...countedAgain].reduce((sum, length) => sum + Math.min(length, daysKnown), 0);
  return [
    { used: toHundredths(used), days },
    { used: toHundredths(used - timesToday * today), days: days - timesToday },
  ].filter((usage) => usage.used > 0 && usage.days > 0);
}

// The state of a stock from its numbers. `usage` is what was used in how many
// days, or a day, and null when no feeding of the last days is known. Of several
// usages the one that leaves the fewest days counts. A stock that nobody knows is no empty one.
export function stockStateOf(stock: number | null, usage: readonly Usage[] | Usage | number | null, lowStockDays: number, today: string): StockState {
  if (stock === null) {
    return { status: "unknown", daysLeft: null, runsOutOn: null, fill: null };
  }
  const usages = (typeof usage === "number" ? [{ used: usage, days: 1 }] : usage === null ? [] : "used" in usage ? [usage] : usage).filter(
    ({ used }) => used > 0,
  );
  if (stock <= 0) {
    return { status: "empty", daysLeft: null, runsOutOn: null, fill: 0 };
  }
  if (usages.length === 0) {
    return { status: "noUsage", daysLeft: null, runsOutOn: null, fill: null };
  }
  const daysLeft = Math.min(...usages.map((each) => daysOfStock(stock, each)));
  return {
    status: daysLeft <= lowStockDays ? "low" : "ok",
    daysLeft,
    runsOutOn: dayAfter(today, daysLeft),
    fill: Math.min(1, daysLeft / (lowStockDays * 4)),
  };
}

export type FeedStock = {
  item: FeedItem;
  // What is left: what was counted and bought, minus the usage, in the unit of the item. Null
  // as long as nobody has counted it nor bought any.
  stock: number | null;
  // What is used a day, to a hundredth (see usagesOf). Null when nothing was
  // given in the last days (usageWindowDays).
  perDay: number | null;
  state: StockState;
  // It was counted, there was none, and none was bought since: it is empty, and has not run out.
  neverStocked?: true;
  // The same stock as the farm has it, when what this phone said of the item was
  // refused. Null when the farm has no such item (any more).
  farms?: Omit<FeedStock, "farms"> | null;
  // What was given of it today.
  fedToday: number;
  // What its purchases of this month cost, on the owner's phone: a worker's
  // phone holds no cost and sums zero.
  costThisMonth: number;
};

export type FeedOverview = {
  // The items the farm uses by name, those the server refused first.
  stocks: FeedStock[];
  // Those it no longer uses, by name. They are not in stock and nobody is
  // warned of them, but what was bought and given of them still counts.
  stopped: FeedStock[];
  // The animals of the flock, which the cost of the feed is also given per head of.
  livingSheep: number;
};

type ItemRow = {
  id: string;
  name: string;
  unit: string;
  pack_unit: string | null;
  pack_size: number | null;
  species: string | null;
  low_stock_days: number;
  notes: string | null;
  stopped_on: string | null;
  updated_at: string | null;
  deleted_at: string | null;
  local_state: string;
  local_changes: string | null;
};

const itemColumns = "id, name, unit, pack_unit, pack_size, species, low_stock_days, notes, stopped_on, updated_at, deleted_at, local_state, local_changes";

// A pack is a word with what one holds: one without the other says nothing.
export const packOf = (row: { pack_unit: string | null; pack_size: number | null }): FeedPack | null =>
  row.pack_unit !== null && row.pack_size !== null ? { unit: row.pack_unit, size: row.pack_size } : null;

export const speciesOf = (species: string | null): FeedSpecies | null => (species === "sheep" || species === "poultry" ? species : null);

const feedItemOf = (row: ItemRow): FeedItem => ({
  id: row.id,
  name: row.name,
  unit: row.unit,
  pack: packOf(row),
  species: speciesOf(row.species),
  lowStockDays: row.low_stock_days,
  notes: row.notes,
  stoppedOn: row.stopped_on,
  refused: row.local_state === "refused" ? { isNew: isMadeHere(syncedTables.feed_items, row), removal: row.deleted_at !== null } : null,
});

// The item as the farm has it, where what this phone says of it was refused.
function farmsItem(row: ItemRow): FeedItem | null {
  const farms: ItemRow = { ...row, ...readChanges(row.local_changes, syncedTables.feed_items), local_state: "synced" };
  return row.updated_at === null || farms.deleted_at !== null ? null : feedItemOf(farms);
}

// Names compare as a person reads them, whatever the capitals.
export const compareNames = (one: string, other: string) =>
  one.localeCompare(other, undefined, { sensitivity: "base" }) || (one < other ? -1 : one > other ? 1 : 0);

// The first day of the month of `day`, and the first day of the month after.
function monthAround(day: string): { first: string; next: string } {
  const [year, month] = day.split("-").map(Number);
  const twoDigits = (value: number) => String(value).padStart(2, "0");
  const nextMonth = month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
  return { first: `${year}-${twoDigits(month)}-01`, next: `${nextMonth.year}-${twoDigits(nextMonth.month)}-01` };
}

// The feed of the farm as the Feed screen shows it, on `today` (in the
// server's words, see dayOf): every item that is not deleted, with its stock,
// its daily usage and where that leaves it, what was given of it today, and
// what its purchases of this month cost. An item the farm no longer uses is
// apart from the others. One the server refused is among them whatever it
// says, first, to be put right or given up. What it refused of the movements
// changes nothing of what is left (see farmsRows).
export async function readFeedOverview(database: LocalDatabase, farmId: string, today: string): Promise<FeedOverview> {
  const [windowStart, ...countedAgainFrom] = [usageWindowDays, ...countedAgain].map((days) => dayAfter(today, -(days - 1)) ?? today);
  const month = monthAround(today);
  // Every movement is read once, whatever is asked of it: a farm has thousands of them.
  const rows = await database.all<
    ItemRow & { stock: number; came_in: number | null; first_usage_day: string | null; used: number; fed_today: number; cost_this_month: number }
  >(
    `select ${itemColumns
      .split(", ")
      .map((column) => `i.${column}`)
      .join(", ")},
            coalesce(moved.stock, 0) as stock, moved.came_in, moved.first_usage_day, coalesce(moved.used, 0) as used, coalesce(moved.fed_today, 0) as fed_today,
            (select coalesce(sum(c.total_cost), 0) from ${farmsRows("feed_purchase_costs")} c join ${farmsRows("feed_movements")} m on m.id = c.movement_id
             where m.feed_item_id = i.id and m.deleted_at is null and c.deleted_at is null
               and m.kind = 'purchase' and m.recorded_on >= ? and m.recorded_on < ?) as cost_this_month
     from feed_items i left join (
       select m.feed_item_id,
              sum(case when m.kind = 'purchase' then m.quantity else -m.quantity end) as stock,
              sum(case when m.kind = 'purchase' then m.quantity end) as came_in,
              min(case when m.kind = 'usage' and m.recorded_on <= ? then m.recorded_on end) as first_usage_day,
              sum(case when m.kind = 'usage' and m.recorded_on >= ? and m.recorded_on <= ?
                then m.quantity * (1 + (m.recorded_on >= ?) + (m.recorded_on >= ?)) else 0 end) as used,
              sum(case when m.kind = 'usage' and m.recorded_on = ? then m.quantity else 0 end) as fed_today
       from ${farmsRows("feed_movements", { table: "feed_items", by: "feed_item_id" })} m
       where m.feed_item_id in (select id from feed_items where farm_id = ?) and m.deleted_at is null
       group by m.feed_item_id
     ) moved on moved.feed_item_id = i.id
     where i.farm_id = ? and (i.deleted_at is null or i.local_state = 'refused')`,
    [month.first, month.next, today, windowStart, today, ...countedAgainFrom, today, farmId, farmId],
  );
  const items = rows
    .map((row): FeedStock => {
      const stock = row.came_in === null ? null : toHundredths(row.stock);
      const usages =
        row.first_usage_day === null
          ? []
          : usagesOf({ used: row.used, today: toHundredths(row.fed_today), daysKnown: (daysBetween(row.first_usage_day, today) ?? 0) + 1 });
      const perDay = Math.max(0, ...usages.map(({ used, days }) => toHundredths(used / days)));
      const stockOf = (item: FeedItem) => ({
        item,
        stock,
        // Less than a hundredth a day is nothing that a screen can show.
        perDay: perDay || null,
        state: stockStateOf(stock, usages, item.lowStockDays, today),
        ...(row.came_in === 0 ? { neverStocked: true as const } : {}),
        fedToday: toHundredths(row.fed_today),
        costThisMonth: toHundredths(row.cost_this_month),
      });
      const farms = row.local_state === "refused" ? farmsItem(row) : undefined;
      return { ...stockOf(feedItemOf(row)), ...(farms === undefined ? {} : { farms: farms && stockOf(farms) }) };
    })
    .sort((one, other) => Number(other.item.refused !== null) - Number(one.item.refused !== null) || compareNames(one.item.name, other.item.name));
  const flock = await database.first<{ living: number }>("select count(*) as living from sheep where farm_id = ? and deleted_at is null and status = 'alive'", [
    farmId,
  ]);
  const isStopped = (stock: FeedStock) => stock.item.stoppedOn !== null && stock.item.refused === null;
  return { stocks: items.filter((stock) => !isStopped(stock)), stopped: items.filter(isStopped), livingSheep: flock?.living ?? 0 };
}

// How far back the last feeding of a feed is looked for, to give the same again: what was given before that says nothing of today.
const lastGivenDays = 90;

// How much of each feed was given the last time, by the id of the feed.
export async function readLastGiven(database: LocalDatabase, farmId: string, today: string): Promise<Record<string, number>> {
  const rows = await database.all<{ feed_item_id: string; quantity: number }>(
    `select feed_item_id, quantity from (
       select m.feed_item_id, m.quantity, row_number() over (partition by m.feed_item_id order by m.recorded_on desc, m.created_at desc, m.id desc) as place
       from ${farmsRows("feed_movements", { table: "feed_items", by: "feed_item_id" })} m
       where m.farm_id = ? and m.kind = 'usage' and m.deleted_at is null and m.recorded_on >= ?)
     where place = 1`,
    [farmId, dayAfter(today, -lastGivenDays) ?? today],
  );
  return Object.fromEntries(rows.map((row) => [row.feed_item_id, row.quantity]));
}

// What one unit of each feed cost the last time it was bought, by the id of the feed: for the
// owner's phone, as a worker's holds no cost. A gift says nothing of a price.
export async function readLastPrices(database: LocalDatabase, farmId: string): Promise<Record<string, number>> {
  const rows = await database.all<{ feed_item_id: string; quantity: number; total_cost: number }>(
    `select feed_item_id, quantity, total_cost from (
       select m.feed_item_id, m.quantity, c.total_cost,
         row_number() over (partition by m.feed_item_id order by m.recorded_on desc, m.created_at desc, m.id desc) as place
       from ${farmsRows("feed_purchase_costs")} c join ${farmsRows("feed_movements")} m on m.id = c.movement_id
       where c.farm_id = ? and c.deleted_at is null and c.total_cost > 0 and m.kind = 'purchase' and m.deleted_at is null)
     where place = 1`,
    [farmId],
  );
  return Object.fromEntries(rows.map((row) => [row.feed_item_id, row.total_cost / row.quantity]));
}

// The stocks a screen shows under one choice of species, and the items no longer in use.
export const stocksFor = (overview: FeedOverview, filter: FeedFilter) => overview.stocks.filter((stock) => inSpecies(stock.item.species, filter));
export const stoppedFor = (overview: FeedOverview, filter: FeedFilter) => overview.stopped.filter((stock) => inSpecies(stock.item.species, filter));

// All that was bought and given under one choice of species, also of an item that is no longer in use.
const everyStockFor = (overview: FeedOverview, filter: FeedFilter) => [...stocksFor(overview, filter), ...stoppedFor(overview, filter)];

// What the feed of this month cost under one choice of species, and per head
// of the flock when the choice includes the sheep and there are some. For the
// owner's phone: a worker's holds no cost.
export function monthlyCostOf(overview: FeedOverview, filter: FeedFilter): { total: number; perSheep: number | null } {
  const total = toHundredths(everyStockFor(overview, filter).reduce((sum, stock) => sum + stock.costThisMonth, 0));
  const perSheep = filter !== "poultry" && overview.livingSheep > 0 ? Math.round(total / overview.livingSheep) : null;
  return { total, perSheep };
}

// The stocks the farm goes by, and is warned of, by name: those it uses, each as
// the farm has it, also where this phone said something else that was refused.
export const countedStocks = (overview: FeedOverview): FeedStock[] =>
  [...overview.stocks, ...overview.stopped]
    .flatMap((stock) => (stock.item.refused === null ? [stock] : (stock.farms ?? [])))
    .filter((stock) => stock.item.stoppedOn === null)
    .sort((one, other) => compareNames(one.item.name, other.item.name));

// Those that run out within the days of their warning, or are out.
export const stocksToWarnOf = (overview: FeedOverview) =>
  countedStocks(overview).filter((stock) => stock.state.status === "empty" || stock.state.status === "low");

// Those of which nobody knows what is left. That is no alarm: someone can count them.
export const stocksToCount = (overview: FeedOverview) => countedStocks(overview).filter((stock) => stock.state.status === "unknown");

// The stock the Farm tab speaks of: the one that runs out first, else nothing.
export const soonestOut = (overview: FeedOverview): FeedStock | null =>
  stocksToWarnOf(overview).sort((one, other) => (one.state.daysLeft ?? -1) - (other.state.daysLeft ?? -1))[0] ?? null;

// True once the farm has a kind of feed, whatever happened to its stock since, also when it is no longer in use.
export async function hasFeedItems(database: LocalDatabase, farmId: string): Promise<boolean> {
  return (await database.first("select 1 as found from feed_items where farm_id = ? and deleted_at is null limit 1", [farmId])) !== null;
}

// The items a new movement can be of: those the farm uses and that the server
// did not refuse, by name.
export async function readFeedItems(database: LocalDatabase, farmId: string): Promise<FeedItem[]> {
  const rows = await database.all<ItemRow>(
    `select ${itemColumns} from feed_items where farm_id = ? and deleted_at is null and stopped_on is null and local_state <> 'refused'`,
    [farmId],
  );
  return rows.map(feedItemOf).sort((one, other) => compareNames(one.name, other.name));
}

// What the server refused of the feed of the farm and that still waits for someone: the
// items, the movements, and the rounds, each of them once with its lines.
export async function countRefusedFeed(database: LocalDatabase, farmId: string): Promise<number> {
  // "<> 'synced'" are the words of the index on the rows that wait.
  const items = await database.first<{ refused: number }>(
    "select count(*) as refused from feed_items where local_state <> 'synced' and local_state = 'refused' and farm_id = ?",
    [farmId],
  );
  const movements = await database.first<{ refused: number }>(
    "select count(*) as refused from feed_movements where local_state <> 'synced' and local_state = 'refused' and farm_id = ?",
    [farmId],
  );
  const rounds = await database.first<{ refused: number }>(
    `select count(*) as refused from (
       select id from feed_rounds where local_state <> 'synced' and local_state = 'refused' and farm_id = ?
       union select round_id from feed_round_items where local_state <> 'synced' and local_state = 'refused' and farm_id = ?)`,
    [farmId, farmId],
  );
  return (items?.refused ?? 0) + (movements?.refused ?? 0) + (rounds?.refused ?? 0);
}

// What the form that corrects an item shows of it, with how many movements it
// has, which go with it when it is deleted. Null when the farm has no such item.
export type FeedItemEntry = FeedItem & { movements: number };

export async function readFeedItem(database: LocalDatabase, farmId: string, itemId: string): Promise<FeedItemEntry | null> {
  const row = await database.first<ItemRow & { movements: number }>(
    `select ${itemColumns}, (select count(*) from feed_movements m where m.feed_item_id = feed_items.id and m.deleted_at is null) as movements
     from feed_items where id = ? and farm_id = ? and (deleted_at is null or local_state = 'refused')`,
    [itemId, farmId],
  );
  return row ? { ...feedItemOf(row), movements: row.movements } : null;
}

// --- Writing ------------------------------------------------------------------------

// notHere  the phone's database is no longer this person's, they are no longer
//          in this farm, or the phone has no such item or movement
export type FeedResult = { ok: true } | { ok: false; error: "changed" | "notHere" };

export type FeedItemValues = {
  name: string;
  unit: string;
  // Left out, or null: it does not come in packs.
  pack?: FeedPack | null;
  species: FeedSpecies | null;
  lowStockDays: number;
  notes: string | null;
};

// What the forms check first; the server has the same rules.
function checkedItem(values: FeedItemValues): Required<FeedItemValues> {
  const name = values.name.trim();
  const unit = values.unit.trim();
  const notes = values.notes?.trim() || null;
  if ([...name].length === 0 || [...name].length > longestFeedName) {
    throw new Error(`The name of a kind of feed has 1 to ${longestFeedName} characters.`);
  }
  if ([...unit].length === 0 || [...unit].length > longestUnit) {
    throw new Error(`The unit of a kind of feed has 1 to ${longestUnit} characters.`);
  }
  if (notes !== null && [...notes].length > longestFeedNotes) {
    throw new Error(`The notes have at most ${longestFeedNotes} characters.`);
  }
  if (!Number.isInteger(values.lowStockDays) || values.lowStockDays < 1 || values.lowStockDays > mostLowStockDays) {
    throw new Error(`The warning is between 1 and ${mostLowStockDays} days.`);
  }
  return { name, unit, pack: checkedPack(values.pack ?? null), species: values.species, lowStockDays: values.lowStockDays, notes };
}

function checkedPack(pack: FeedPack | null): FeedPack | null {
  if (pack === null) {
    return null;
  }
  const unit = packWordOf(pack.unit);
  if ([...unit].length === 0 || [...unit].length > longestUnit) {
    throw new Error(`The name of a pack has 1 to ${longestUnit} characters.`);
  }
  if (!isQuantity(pack.size)) {
    throw new Error(`A pack holds more than 0 and at most ${largestQuantity}, to a hundredth.`);
  }
  return { unit, size: pack.size };
}

export const isQuantity = (quantity: number) => quantity > 0 && quantity <= largestQuantity && toHundredths(quantity) === quantity;
// What somebody counts can be nothing as well.
export const isCount = (quantity: number) => quantity === 0 || isQuantity(quantity);

function checkedQuantity(quantity: number, day: string, counted = false) {
  if (dayFromParts(partsOfDay(day)) !== day) {
    throw new Error("The day is not a day of the calendar, written as the server writes one.");
  }
  if (!(counted ? isCount(quantity) : isQuantity(quantity))) {
    throw new Error(`A quantity is more than 0 and at most ${largestQuantity}, to a hundredth. Only what is counted can be 0.`);
  }
}

function checkedCost(cost: number | null | undefined) {
  if (cost != null && (!Number.isInteger(cost) || cost < 0 || cost > highestCost)) {
    throw new Error(`A cost is a whole number of the farm's money, up to ${highestCost}.`);
  }
}

// Whether this phone is still this person's, and they still in the farm.
export async function stillTheirs(transaction: DatabaseCalls, farmId: string, userId: string): Promise<boolean> {
  return (
    (await belongsTo(transaction, userId)) &&
    (await transaction.first("select 1 as member from farm_members where farm_id = ? and user_id = ? and deleted_at is null", [farmId, userId])) !== null
  );
}

// Writes what a purchase cost, on the owner's phone: in its row of the costs
// when it has one, in a new row otherwise. No cost takes the row away, marked
// as deleted, and nothing is made to hold none.
async function writeCost(transaction: DatabaseCalls, farmId: string, movementId: string, cost: number | null, at: string): Promise<void> {
  if (!(await ownsFarm(transaction, farmId))) return;
  if ((await transaction.first("select 1 as found from feed_purchase_costs where movement_id = ?", [movementId])) !== null) {
    await changeRowIn(
      transaction,
      "feed_purchase_costs",
      { movement_id: movementId },
      cost === null ? { deleted_at: at } : { total_cost: cost, deleted_at: null },
    );
  } else if (cost !== null) {
    await addRow(transaction, "feed_purchase_costs", { movement_id: movementId, farm_id: farmId, total_cost: cost, created_at: at, deleted_at: null });
  }
}

export type NewFeedItem = FeedItemValues & {
  // Made on the phone, see newId.
  id: string;
  farmId: string;
  // Who enters it: nothing is written when the phone is no longer theirs.
  userId: string;
  // What is in stock as the item is entered, on that day. With what it cost, on the owner's
  // phone, it is a purchase, under an id of the phone's making. Without, it was counted there:
  // that is not money that was spent, and it can be nothing.
  openingStock?: { movementId: string; quantity: number; day: string; cost?: number | null };
  // The moment by the phone's clock.
  at?: string;
};

// Enters a kind of feed, on the phone: it shows at once, with or without a
// connection, and the sync sends it when it can. With an opening stock the
// purchase and its cost are written with it: all of it, or none.
//
// It throws for what the screen checks first (see checkedItem).
export async function createFeedItem(database: LocalDatabase, item: NewFeedItem): Promise<FeedResult> {
  const values = checkedItem(item);
  const { openingStock: opening } = item;
  const isBought = opening?.cost != null;
  if (opening) {
    checkedQuantity(opening.quantity, opening.day, !isBought);
    checkedCost(opening.cost);
  }
  const at = item.at ?? new Date().toISOString();

  return database.inOneTransaction(async (transaction): Promise<FeedResult> => {
    if (!(await stillTheirs(transaction, item.farmId, item.userId))) {
      return { ok: false, error: "notHere" };
    }
    await addRow(transaction, "feed_items", {
      id: item.id,
      farm_id: item.farmId,
      ...columnsOfItem(values),
      stopped_on: null,
      created_at: at,
      deleted_at: null,
    });
    if (opening) {
      const id = isBought ? opening.movementId : countId(item.id);
      await addRow(transaction, "feed_movements", {
        id,
        farm_id: item.farmId,
        feed_item_id: item.id,
        kind: "purchase",
        quantity: opening.quantity,
        counted_after: isBought ? null : 0,
        recorded_on: opening.day,
        species: null,
        notes: null,
        done_by: item.userId,
        created_at: at,
        deleted_at: null,
      });
      if (opening.cost != null) {
        await writeCost(transaction, item.farmId, id, opening.cost, at);
      }
    }
    return { ok: true };
  });
}

export type StockCount = {
  farmId: string;
  itemId: string;
  userId: string;
  // What is there, in the unit of the item. Nothing too, when somebody has looked.
  onHand: number;
  // The day it was counted, in the server's words.
  day: string;
  at?: string;
};

// What was used of a stock that nobody had counted, before a day and on it: the count of that
// day finds what is left of it, and it was there before. The day is asked for twice.
export type UsedUntil = { before: number; that_day: number; brought: number };
export const usedUntil = (rows: string, item: string, day: string) =>
  `select coalesce(sum(case when m.kind = 'usage' and m.${day} < ? then m.quantity end), 0) as before,
     coalesce(sum(case when m.kind = 'usage' and m.${day} = ? then m.quantity end), 0) as that_day,
     coalesce(sum(m.kind = 'purchase'), 0) as brought
   from ${rows} m where m.${item} = ? and m.deleted_at is null`;

// What was used before the day of a count, for its row, `of` a table that has it, or before the
// day `on`. With what had been used on the day itself by then (counted_after) that is all that
// the stock it started with has beside what somebody saw (see onHandOf).
export const usedBefore = (rows: string, { item, day, of }: { item: string; day: string; of: string }, on = `${of}.${day}`) =>
  `case when ${of}.kind = 'purchase' then (select coalesce(sum(u.quantity), 0) from ${rows} u
     where u.${item} = ${of}.${item} and u.kind = 'usage' and u.deleted_at is null and u.${day} < ${on}) end`;

// A day of a row as the farm has it, where what this phone says of it was refused.
export const farmsDayOf = (row: string, day: string) =>
  `case when ${row}.local_state = 'refused' then coalesce(json_extract(${row}.local_changes, '$.${day}'), ${row}.${day}) else ${row}.${day} end`;

// How much there was when it was counted. Never less than nothing, whatever was noted for the days before since.
export const onHandOf = (quantity: number, usedBefore: number, countedAfter: number) => Math.max(toHundredths(quantity - usedBefore - countedAfter), 0);
// And the other way round: what the stock started with, for so much that was there.
export const startedWith = (onHand: number, usedBefore: number, thatDay: number) => ({
  quantity: toHundredths(onHand + usedBefore + thatDay),
  counted_after: toHundredths(thatDay),
});

// known  somebody has counted it, or bought some, since the form was opened
export type CountResult = { ok: true } | { ok: false; error: "notHere" | "known" };

// Notes the first count of a feed: how much of it there was on a day, which is no purchase and
// costs nothing. What was given before it is not taken off what was counted: the stock it
// started with is the two together, so that what is left is what the person has seen.
export async function countFeed(database: LocalDatabase, count: StockCount): Promise<CountResult> {
  checkedQuantity(count.onHand, count.day, true);
  const at = count.at ?? new Date().toISOString();

  return database.inOneTransaction(async (transaction): Promise<CountResult> => {
    const isHere =
      (await stillTheirs(transaction, count.farmId, count.userId)) &&
      (await transaction.first("select 1 as found from feed_items where id = ? and farm_id = ? and deleted_at is null", [count.itemId, count.farmId])) !== null;
    if (!isHere) {
      return { ok: false, error: "notHere" };
    }
    const used = await transaction.first<UsedUntil>(usedUntil(givenRows, "feed_item_id", "recorded_on"), [count.day, count.day, count.itemId]);
    if (used === null || used.brought > 0) {
      return { ok: false, error: "known" };
    }
    await writeCount(transaction, "feed_movements", {
      id: countId(count.itemId),
      farm_id: count.farmId,
      feed_item_id: count.itemId,
      kind: "purchase",
      ...startedWith(count.onHand, used.before, used.that_day),
      recorded_on: count.day,
      species: null,
      notes: null,
      done_by: count.userId,
      created_at: at,
      deleted_at: null,
    });
    return { ok: true };
  });
}

// A count that was taken back is noted anew under the same id: it is one count of one stock. It
// is of whoever counted last. The farm signs it so, and the phone shows it from now on.
export async function writeCount(
  transaction: DatabaseCalls,
  tableName: "feed_movements" | "upkeep_records",
  row: Record<string, string | number | null> & { id: string; quantity: number; counted_after: number; done_by: string },
): Promise<void> {
  if ((await transaction.first(`select 1 as found from ${tableName} where id = ?`, [row.id])) === null) {
    await addRow(transaction, tableName, row);
    return;
  }
  const day = tableName === "feed_movements" ? "recorded_on" : "done_on";
  const { quantity, counted_after } = row;
  await changeRowIn(transaction, tableName, { id: row.id }, { quantity, counted_after, [day]: row[day] ?? null, notes: null, deleted_at: null });
  await transaction.run(`update ${tableName} set done_by = ? where id = ?`, [row.done_by, row.id]);
}

// What is said of a kind of feed, in the columns of its table.
const columnsOfItem = (item: FeedItemValues) => ({
  name: item.name,
  unit: item.unit,
  pack_unit: item.pack?.unit ?? null,
  pack_size: item.pack?.size ?? null,
  species: item.species,
  low_stock_days: item.lowStockDays,
  notes: item.notes,
});

// Corrects what is said of a kind of feed. An item the server refused gets
// another try with its new values. With `opened`, the item as the form showed
// it, what the person left as it was is not written (see ownAnswers).
export async function correctFeedItem(
  database: LocalDatabase,
  farmId: string,
  itemId: string,
  { opened, ...item }: FeedItemValues & { opened?: FeedItemValues },
): Promise<FeedResult> {
  const values = columnsOfItem(checkedItem(item));
  return database.inOneTransaction(async (transaction): Promise<FeedResult> => {
    const found = await transaction.first<Record<string, unknown>>(
      "select name, unit, pack_unit, pack_size, species, low_stock_days, notes from feed_items where id = ? and farm_id = ? and deleted_at is null",
      [itemId, farmId],
    );
    if (!found) {
      return { ok: false, error: "notHere" };
    }
    const mine = ownAnswers(found, opened && columnsOfItem(opened), values, [["pack_unit", "pack_size"]]);
    if (mine === null) {
      return { ok: false, error: "changed" };
    }
    await changeRowIn(transaction, "feed_items", { id: itemId }, mine);
    await tryAgainIn(transaction, "feed_items", { id: itemId });
    return { ok: true };
  });
}

// Notes that the farm no longer uses a kind of feed, from that day on. It
// leaves the stock, the warnings and the choice of a new entry; what was bought
// and given of it stays in the history, and in what the feed cost. It is there
// to be used again. One that is stopped already keeps its first day.
export async function stopFeedItem(database: LocalDatabase, farmId: string, itemId: string, day: string): Promise<FeedResult> {
  if (dayFromParts(partsOfDay(day)) !== day) {
    throw new Error("The day is not a day of the calendar, written as the server writes one.");
  }
  return setStopped(database, farmId, itemId, day);
}

// Takes a kind of feed back into use, as it was.
export const resumeFeedItem = (database: LocalDatabase, farmId: string, itemId: string): Promise<FeedResult> => setStopped(database, farmId, itemId, null);

function setStopped(database: LocalDatabase, farmId: string, itemId: string, stoppedOn: string | null): Promise<FeedResult> {
  return database.inOneTransaction(async (transaction): Promise<FeedResult> => {
    const item = await transaction.first<{ stopped_on: string | null }>(
      "select stopped_on from feed_items where id = ? and farm_id = ? and deleted_at is null",
      [itemId, farmId],
    );
    if (!item) {
      return { ok: false, error: "notHere" };
    }
    if ((item.stopped_on === null) !== (stoppedOn === null)) {
      await changeRowIn(transaction, "feed_items", { id: itemId }, { stopped_on: stoppedOn });
    }
    return { ok: true };
  });
}

// Removes a kind of feed that was entered by mistake (one the farm no longer
// uses is stopped, see stopFeedItem). It leaves the Feed screen of this phone at once, and of the others
// when the sync has sent it: the server keeps the row, marked as deleted, and
// its purchases and feedings with it, which no longer count anywhere. One this
// phone made and has not sent yet goes the same way: its sending may be on its way.
export async function removeFeedItem(database: LocalDatabase, farmId: string, itemId: string, at: string = new Date().toISOString()): Promise<FeedResult> {
  if ((await database.first("select 1 as found from feed_items where id = ? and farm_id = ? and deleted_at is null", [itemId, farmId])) === null) {
    return { ok: false, error: "notHere" };
  }
  return (await changeRow(database, "feed_items", { id: itemId }, { deleted_at: at })) ? { ok: true } : { ok: false, error: "notHere" };
}

// --- The movements ------------------------------------------------------------------------

export type FeedMovement = {
  id: string;
  itemId: string;
  itemName: string;
  unit: string;
  kind: MovementKind;
  quantity: number;
  // It was counted, and not bought: what the stock started with. How much there was then, and
  // how much of it had been given on that very day before.
  isCount?: true;
  onHand?: number;
  countedAfter?: number;
  // The day, in the server's words.
  day: string;
  // Which animals a feeding was for; null for the farm.
  species: FeedSpecies | null;
  notes: string | null;
  // What a purchase cost, on the owner's phone. Null for a feeding, for a
  // purchase without a cost, and on a worker's phone.
  cost: number | null;
  // Whoever noted it, by their account. Null for what was noted before the app knew.
  doneBy: string | null;
  refused: RefusedFeed | null;
  // How much the farm has of it, where what this phone said was refused. Null when the farm has no such movement.
  farmHas?: number | null;
};

type MovementRow = {
  id: string;
  feed_item_id: string;
  item_name: string;
  unit: string;
  kind: string;
  quantity: number;
  counted_after: number | null;
  recorded_on: string;
  species: string | null;
  notes: string | null;
  done_by: string | null;
  updated_at: string | null;
  deleted_at: string | null;
  local_state: string;
  local_changes: string | null;
  total_cost: number | null;
  same_quantity: number | null;
  same_by: string | null;
  // What was used before its day, and before the day that the farm has of it.
  used_before: number | null;
  farms_used_before: number | null;
};

// The same feeding as the farm has it, where it was refused as a new one: somebody noted it with
// another quantity under an id of theirs, as one of the two had taken theirs back before (see idOnDay).
const sameFeeding = (column: string) => `case when m.local_state = 'refused' and substr(m.id, 15, 1) = '8'
      and (m.updated_at is null or json_type(m.local_changes, '$.deleted_at') = 'text') then (
    select x.${column} from feed_movements x where substr(x.id, 1, 32) = substr(m.id, 1, 32) and substr(x.id, 35) = substr(m.id, 35)
      and x.id <> m.id and x.updated_at is not null and x.deleted_at is null limit 1) end`;

// Whoever noted a feeding. One that is noted anew on this phone, after somebody else took
// theirs back, is this person's, also before the farm says so.
export const notedBy = (row: string) =>
  `case when json_type(${row}.local_changes, '$.note_id') is not null then (select value from local_meta where key = 'account') else ${row}.done_by end`;

const givenRows = farmsRows("feed_movements", { table: "feed_items", by: "feed_item_id" });
const countOf = { item: "feed_item_id", day: "recorded_on", of: "m" };

const movementSelect = `select m.id, m.feed_item_id, i.name as item_name, i.unit, m.kind, m.quantity, m.counted_after, m.recorded_on, m.species, m.notes,
         ${notedBy("m")} as done_by, ${usedBefore(givenRows, countOf)} as used_before,
         ${usedBefore(givenRows, countOf, farmsDayOf("m", "recorded_on"))} as farms_used_before,
         m.updated_at, m.deleted_at, m.local_state, m.local_changes, ${sameFeeding("quantity")} as same_quantity, ${sameFeeding("done_by")} as same_by,
         (select c.total_cost from feed_purchase_costs c where c.movement_id = m.id and c.deleted_at is null) as total_cost
  from feed_movements m join feed_items i on i.id = m.feed_item_id`;

function farmHas(row: MovementRow): number | null {
  if (row.same_quantity !== null) {
    return row.same_quantity;
  }
  const farms = { ...row, ...readChanges(row.local_changes, syncedTables.feed_movements) };
  if (row.updated_at === null || farms.deleted_at !== null) {
    return null;
  }
  return farms.counted_after === null ? farms.quantity : onHandOf(farms.quantity, row.farms_used_before ?? 0, farms.counted_after);
}

const movementOf = (row: MovementRow): FeedMovement => ({
  id: row.id,
  itemId: row.feed_item_id,
  itemName: row.item_name,
  unit: row.unit,
  kind: row.kind === "purchase" ? "purchase" : "usage",
  quantity: row.quantity,
  // One that was given a cost since, also by an app of before, was bought.
  ...(row.counted_after !== null && row.total_cost === null
    ? { isCount: true as const, onHand: onHandOf(row.quantity, row.used_before ?? 0, row.counted_after), countedAfter: row.counted_after }
    : {}),
  day: row.recorded_on,
  species: speciesOf(row.species),
  notes: row.notes,
  cost: row.kind === "purchase" ? row.total_cost : null,
  doneBy: row.same_quantity === null ? row.done_by : row.same_by,
  refused: row.local_state === "refused" ? { isNew: isMadeHere(syncedTables.feed_movements, row), removal: row.deleted_at !== null } : null,
  ...(row.local_state === "refused" ? { farmHas: farmHas(row) } : {}),
});

// Every purchase and feeding of the farm, the latest day first, and within a
// day the one entered last first: the history. A movement entered on this
// phone is there at once. One that was removed is gone, unless the server
// refused its removal: it then waits for someone. The movements of a deleted
// item went with it.
export async function readFeedMovements(database: LocalDatabase, farmId: string): Promise<FeedMovement[]> {
  const rows = await database.all<MovementRow>(
    `${movementSelect}
     where m.farm_id = ? and i.deleted_at is null and (m.deleted_at is null or m.local_state = 'refused')
     order by m.recorded_on desc, m.created_at desc, m.id desc`,
    [farmId],
  );
  return rows.map(movementOf);
}

// The movements a screen shows under one choice of kind and of species. What was counted is
// none of the purchases.
export const movementsFor = (movements: readonly FeedMovement[], kind: MovementKind | "all", filter: FeedFilter) =>
  movements.filter((movement) => (kind === "all" || (movement.kind === kind && !movement.isCount)) && inSpecies(movement.species, filter));

// One movement, for the form that corrects it. Null when the farm has no such
// movement (any more), or its item is gone.
export async function readFeedMovement(database: LocalDatabase, farmId: string, movementId: string): Promise<FeedMovement | null> {
  const row = await database.first<MovementRow>(
    `${movementSelect} where m.id = ? and m.farm_id = ? and i.deleted_at is null and (m.deleted_at is null or m.local_state = 'refused')`,
    [movementId, farmId],
  );
  return row ? movementOf(row) : null;
}

export type MovementValues = {
  quantity: number;
  // In the server's words ("2026-12-15"), see dayFromParts.
  day: string;
  species: FeedSpecies | null;
  notes: string | null;
  // What a purchase cost, from the owner's phone only: left out, the cost is
  // not touched; null takes it away. A worker's screen never gives one.
  cost?: number | null;
};

export type NewMovement = MovementValues & {
  // Made on the phone, see newId.
  id: string;
  farmId: string;
  itemId: string;
  kind: MovementKind;
  // Who notes it: nothing is written when the phone is no longer theirs.
  userId: string;
  // The id of the press that notes it, by which it can be taken back (see shared-work.ts), and
  // the ids of all that it notes when there are several.
  noteId?: string;
  notedWith?: string | null;
  // The moment by the phone's clock.
  at?: string;
};

// Writes a movement of an item of the farm, by someone who is in it (see stillTheirs).
export async function addMovementIn(transaction: DatabaseCalls, movement: NewMovement & { at: string }): Promise<void> {
  checkedQuantity(movement.quantity, movement.day);
  await addRow(transaction, "feed_movements", {
    id: movement.id,
    farm_id: movement.farmId,
    feed_item_id: movement.itemId,
    kind: movement.kind,
    quantity: movement.quantity,
    recorded_on: movement.day,
    // Only a feeding is for some animals: a purchase is the farm's.
    species: movement.kind === "usage" ? movement.species : null,
    notes: movement.notes,
    // Until it is sent: the server writes who it was, from the account.
    done_by: movement.userId,
    note_id: movement.noteId ?? null,
    noted_with: movement.notedWith ?? null,
    created_at: movement.at,
    deleted_at: null,
  });
}

// Records a purchase, or what was given to the animals on a day, on the phone:
// it shows at once, with or without a connection, and the sync sends it when
// it can. What a purchase cost goes with it on the owner's phone, in the same
// transaction: both, or neither.
//
// It throws for what the screen checks first: a day that is not one, a
// quantity or a cost out of bounds.
export async function recordMovement(database: LocalDatabase, movement: NewMovement): Promise<FeedResult> {
  checkedQuantity(movement.quantity, movement.day);
  checkedCost(movement.cost);
  const notes = movement.notes?.trim() || null;
  if (notes !== null && [...notes].length > longestFeedNotes) {
    throw new Error(`The notes have at most ${longestFeedNotes} characters.`);
  }
  const at = movement.at ?? new Date().toISOString();

  return database.inOneTransaction(async (transaction): Promise<FeedResult> => {
    if (!(await stillTheirs(transaction, movement.farmId, movement.userId))) {
      return { ok: false, error: "notHere" };
    }
    const item = await transaction.first("select 1 as found from feed_items where id = ? and farm_id = ? and deleted_at is null", [
      movement.itemId,
      movement.farmId,
    ]);
    if (!item) {
      return { ok: false, error: "notHere" };
    }
    await addMovementIn(transaction, { ...movement, notes, at });
    if (movement.kind === "purchase" && movement.cost != null) {
      await writeCost(transaction, movement.farmId, movement.id, movement.cost, at);
    }
    return { ok: true };
  });
}

// Corrects a movement that was recorded: its quantity, its day, its animals,
// its notes, and on the owner's phone what a purchase cost. A movement the
// server refused gets another try with its new values. With `opened`, the
// movement as the form showed it, what the person left as it was is not
// written (see ownAnswers).
export async function correctMovement(
  database: LocalDatabase,
  farmId: string,
  movementId: string,
  values: MovementValues & { opened?: MovementValues },
  at: string = new Date().toISOString(),
): Promise<FeedResult> {
  return database.inOneTransaction((transaction) => correctMovementIn(transaction, farmId, movementId, values, at));
}

// Of a count, with what had been given on its day by then (see countFeed).
type CountedValues = MovementValues & { countedAfter?: number };

async function correctMovementIn(
  transaction: DatabaseCalls,
  farmId: string,
  movementId: string,
  { opened, ...values }: CountedValues & { opened?: CountedValues },
  at: string,
): Promise<FeedResult> {
  checkedQuantity(values.quantity, values.day, true);
  checkedCost(values.cost);
  const notes = values.notes?.trim() || null;
  if (notes !== null && [...notes].length > longestFeedNotes) {
    throw new Error(`The notes have at most ${longestFeedNotes} characters.`);
  }

  const found = await transaction.first<{ kind: string; counted_after: number | null; total_cost: number | null }>(
    `select m.kind, m.quantity, m.counted_after, m.recorded_on, m.species, m.notes, c.total_cost
     from feed_movements m left join feed_purchase_costs c on c.movement_id = m.id and c.deleted_at is null
     where m.id = ? and m.farm_id = ? and m.deleted_at is null`,
    [movementId, farmId],
  );
  if (!found) {
    return { ok: false, error: "notHere" };
  }
  // Only what was counted can be nothing. What was paid for was bought.
  const isCounted = found.counted_after !== null && values.cost == null;
  checkedQuantity(values.quantity, values.day, isCounted);
  const seen = opened && {
    quantity: opened.quantity,
    counted_after: opened.countedAfter ?? found.counted_after,
    recorded_on: opened.day,
    species: opened.species,
    notes: opened.notes,
  };
  const mine = ownAnswers(found, seen, {
    quantity: values.quantity,
    counted_after: isCounted ? (values.countedAfter ?? found.counted_after) : null,
    recorded_on: values.day,
    species: found.kind === "usage" ? values.species : null,
    notes,
  });
  // The cost is a row of its own, and only the owner says it.
  const cost =
    found.kind === "purchase" && values.cost !== undefined
      ? ownAnswers({ total_cost: found.total_cost }, opened?.cost === undefined ? undefined : { total_cost: opened.cost }, { total_cost: values.cost })
      : {};
  if (mine === null || cost === null) {
    return { ok: false, error: "changed" };
  }
  await changeRowIn(transaction, "feed_movements", { id: movementId }, mine);
  // One the server refused is tried again, also as it is: the person has just said that it stands.
  await tryAgainIn(transaction, "feed_movements", { id: movementId });
  if (cost.total_cost !== undefined) {
    await writeCost(transaction, farmId, movementId, cost.total_cost, at);
  }
  return { ok: true };
}

// A count as the form that corrects it was opened with it, and what it says now.
export type CountCorrection<Opened> = { opened: Opened; onHand: number; day: string };

// Corrects the first count of a feed: how much there was, or the day. What was used before it is
// added to it as it was at first (see countFeed), by what is noted now. What was given on the day
// itself since it was counted still comes after it, unless it is for another day by now.
export async function correctCount(
  database: LocalDatabase,
  farmId: string,
  { opened, onHand, day }: CountCorrection<Pick<FeedMovement, "id" | "itemId" | "quantity" | "onHand" | "countedAfter" | "day" | "notes">>,
): Promise<FeedResult> {
  checkedQuantity(onHand, day, true);
  return database.inOneTransaction(async (transaction): Promise<FeedResult> => {
    const used = await transaction.first<UsedUntil>(usedUntil(givenRows, "feed_item_id", "recorded_on"), [day, day, opened.itemId]);
    const { countedAfter = 0 } = opened;
    const seen = { quantity: opened.quantity, countedAfter, day: opened.day, species: null, notes: opened.notes };
    return correctMovementIn(
      transaction,
      farmId,
      opened.id,
      { ...seen, ...countAgain(opened, { onHand, day }, used), day, opened: seen },
      new Date().toISOString(),
    );
  });
}

// What a count that is corrected starts the stock with. Left as it was, it is what it was.
export function countAgain(
  opened: { quantity: number | null; onHand?: number; countedAfter?: number; day: string },
  { onHand, day }: { onHand: number; day: string },
  used: UsedUntil | null,
): { quantity: number; countedAfter: number } {
  const isSameDay = day === opened.day;
  const thatDay = isSameDay ? (opened.countedAfter ?? 0) : (used?.that_day ?? 0);
  if (isSameDay && onHand === opened.onHand && opened.quantity !== null) {
    return { quantity: opened.quantity, countedAfter: thatDay };
  }
  const { quantity, counted_after: countedAfter } = startedWith(onHand, used?.before ?? 0, thatDay);
  return { quantity, countedAfter };
}

// Removes a movement that was recorded by mistake. It leaves the phone's
// screens at once, and the others' when the sync has sent it: the server keeps
// the row, marked as deleted, and the cost of a purchase no longer counts with
// it. One this phone made and has not sent yet goes the same way: its sending
// may be on its way.
export async function removeMovement(database: LocalDatabase, farmId: string, movementId: string, at: string = new Date().toISOString()): Promise<FeedResult> {
  return database.inOneTransaction(async (transaction): Promise<FeedResult> => {
    const me = await accountOn(transaction);
    const found = await transaction.first("select 1 as found from feed_movements where id = ? and farm_id = ? and deleted_at is null", [movementId, farmId]);
    return found && me !== null && (await endIn(transaction, "feed_movements", movementId, { me, at })) ? { ok: true } : { ok: false, error: "notHere" };
  });
}

// Gives up what the server has not accepted about an item: it is again as
// the server has it. One that was entered on this phone and never taken by
// the server leaves the phone: it was nowhere else, and neither were the
// movements and the costs noted for it, which go with it. False when the
// phone has no such item.
export async function undoFeedItemChange(database: LocalDatabase, itemId: string): Promise<boolean> {
  return database.inOneTransaction(async (transaction) => {
    const item = await transaction.first<{ updated_at: string | null; local_state: string }>("select updated_at, local_state from feed_items where id = ?", [
      itemId,
    ]);
    if (item && isMadeHere(syncedTables.feed_items, item)) {
      const costs = await transaction.run(
        "delete from feed_purchase_costs where updated_at is null and movement_id in (select id from feed_movements where feed_item_id = ? and updated_at is null)",
        [itemId],
      );
      const movements = await transaction.run("delete from feed_movements where feed_item_id = ? and updated_at is null", [itemId]);
      if (costs > 0 || movements > 0) {
        transaction.changed(["feed_movements", "feed_purchase_costs"]);
      }
    }
    return dropChangesIn(transaction, "feed_items", { id: itemId });
  });
}

// The same for a movement. A purchase the server never had takes its cost
// with it. What was noted with it in one press no longer waits for it.
export async function undoMovementChange(database: LocalDatabase, movementId: string): Promise<boolean> {
  return database.inOneTransaction(async (transaction) => {
    const movement = await transaction.first<{ updated_at: string | null; local_state: string; noted_with: string | null }>(
      "select updated_at, local_state, noted_with from feed_movements where id = ?",
      [movementId],
    );
    if (movement && isMadeHere(syncedTables.feed_movements, movement)) {
      if ((await transaction.run("delete from feed_purchase_costs where movement_id = ? and updated_at is null", [movementId])) > 0) {
        transaction.changed(["feed_purchase_costs"]);
      }
      // It is not to be waited for: the feedings that were noted with it no longer name it.
      const without = (ids: string | null | undefined) => (ids ?? "").split(" ").filter((id) => id !== "" && id !== movementId);
      for (const id of without(movement.noted_with)) {
        const other = await transaction.first<{ noted_with: string | null; local_state: string; local_error: string | null }>(
          "select noted_with, local_state, local_error from feed_movements where id = ?",
          [id],
        );
        await changeRowIn(transaction, "feed_movements", { id }, { noted_with: without(other?.noted_with).join(" ") || null });
        // One that was refused as well still waits for the person: it does not go on its way again by itself.
        if (other?.local_state === "refused") {
          await transaction.run("update feed_movements set local_state = 'refused', local_error = ? where id = ?", [other.local_error, id]);
        }
      }
    }
    return dropChangesIn(transaction, "feed_movements", { id: movementId });
  });
}
