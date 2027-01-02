// The upkeep of a farm as the screens show it, read from the phone's own
// database, and what a person enters about it there: the equipment, with its
// services, what breaks and what is repaired; the cleaning, of a shelter or of
// anything else; and the supplies, such as the fuel and the oil, with what is
// bought and what is used. The washing of the sheep is an entry of the same
// list, entered and corrected here; which of them are washed, and when it is
// due, is in washing-records.ts. When an entry is due, whether a tool is to repair
// and what is left of a supply are never stored: they are worked out here from
// what was noted, as the server does for the morning summary. Like every
// "...-records.ts" file, this one is run by the tests in Node on a real SQLite:
// it imports types with "import type", and values from files named by their
// path with the ".ts" at the end.
import type { DatabaseCalls, LocalDatabase } from "@/lib/db/local-database";

import { dayAfter, dayFromParts, daysBetween, partsOfDay } from "../../../lib/calendar-date.ts";
import { accountOn, belongsTo } from "../../../lib/db/account.ts";
import { countId } from "../../../lib/db/shared-ids.ts";
import { farmsRows } from "../../../lib/sync/farms-rows.ts";
import { addRow, changeRowIn, dropChanges, dropChangesIn, ownAnswers, tryAgainIn } from "../../../lib/sync/local-changes.ts";
import { forgetNotedIn } from "../../../lib/sync/made-regular.ts";
import { madeTwice } from "../../../lib/sync/merge.ts";
import { isMadeHere, readChanges } from "../../../lib/sync/rows.ts";
import { momentInOrderSql } from "../../../lib/sync/server-time.ts";
import { syncedTables } from "../../../lib/sync/tables.ts";
import { takeBackRowIn } from "../../../lib/sync/take-back.ts";
import { largestQuantity, toHundredths } from "../feed/feed-quantities.ts";
import {
  inSpecies,
  isCount,
  isQuantity,
  longestUnit,
  usageWindowDays,
  type CountCorrection,
  type CountResult,
  type FeedFilter,
  type FeedSpecies,
  type StockCount,
} from "../feed/feed-records.ts";
import {
  countColumns,
  isStocked,
  lastCounts,
  momentIn,
  placeSql,
  stockIn,
  stockOfEntry,
  usedByThen,
  writeCount,
  type InItsDay,
  type LastCount,
  type Place,
} from "../feed/stock-counts.ts";
import { checkedCost, ownCost, writeCost, type Cost, type CostCategory } from "../finance/cost-records.ts";
import {
  finishPlanIn,
  isOfTurn,
  isRecordOf,
  notesOfPlans,
  planNotes,
  plansSql,
  reopenPlansIn,
  turnOf,
  type Ended,
  type PlanNotes,
  type Turn,
  type TurnPlan,
} from "./planned-work.ts";

// The tables the upkeep depends on: read it again when one of them changes. What was planned of a cleaning or of a service is a task.
export const upkeepTables = ["upkeep_items", "upkeep_records", "upkeep_item_animals", "farm_tasks"] as const;

export type UpkeepKind = "equipment" | "cleaning" | "supply" | "washing";

// The sheep a washing is for: all of the flock, the grown females, the grown
// males, those born less than a year ago, or the ones that were picked one by one.
export const flockGroups = ["all", "ewes", "rams", "lambs", "picked"] as const;
export type FlockGroup = (typeof flockGroups)[number];

// What a record says of its entry:
//   done      the service of a tool, the cleaning itself, or that a washing is over
//   problem   the tool broke
//   repair    the tool was put right
//   purchase  so much of a supply was bought
//   usage     so much of it was used
export type UpkeepAct = "done" | "problem" | "repair" | "purchase" | "usage";

// What can be noted of each kind of entry.
const actsOf: Record<UpkeepKind, readonly UpkeepAct[]> = {
  equipment: ["done", "problem", "repair"],
  cleaning: ["done"],
  supply: ["purchase", "usage"],
  washing: ["done"],
};

// The limits the forms hold to. The server has the same rules.
export const longestUpkeepName = 60;
export const longestUpkeepNotes = 1000;
export const mostEveryDays = 730;
// The numbers of days most farms go by, offered where one is typed. They are days, and are called
// what they are: 30 of them are not a month, and what is due follows the days.
export const usualDays = {
  service: [30, 90, 180, 365],
  cleaning: [7, 14, 30],
  task: [1, 7, 14, 30],
} as const;
// A service is spoken of from this many days before it is due, as in the morning summary.
export const serviceSoonDays = 3;
// A supply that runs low is to buy within so many days.
export const buyWithinDays = 7;
// How many days back the Tasks tab lists what was done: a farm that cleans
// five things every day would otherwise have hundreds of rows there.
export const doneListDays = 14;

// Why the server would not take what this phone said of a row.
export type RefusedUpkeep = {
  // The server never had this row: giving it up takes it off the phone.
  isNew: boolean;
  // The row is removed on this phone, and the server keeps it.
  removal: boolean;
  // A wash of a sheep that the farm has born after that day.
  unborn?: true;
  // Somebody else made the same task regular, and not in the same way (see makeRegular).
  twice?: true;
};

// What the farm has of an entry, or of a record, whose correction or removal
// was refused: someone else's version as a rule, to compare with this phone's.
// "removed" when it is gone from there.
export type FarmsVersion<Version> = Version | "removed";
export type ItemVersion = Pick<Upkeep, "name" | "everyDays" | "flockGroup" | "unit" | "lowStock" | "isEssential" | "notes">;
export type RecordVersion = Pick<UpkeepRecord, "day" | "quantity" | "onHand" | "notes" | "isUrgent">;

// What is to repair: since when, what is wrong, and whether it cannot wait. `notSent` is for
// one that cannot wait and that the farm does not know of yet: nobody was alerted.
export type Problem = { recordId: string; day: string; notes: string | null; isUrgent?: true; notSent?: true };

// Something the farm looks after again and again, and where it stands.
export type Upkeep = {
  id: string;
  kind: UpkeepKind;
  name: string;
  // Which animals it is for. Null is the whole farm.
  species: FeedSpecies | null;
  // The sheep of a washing. Null for the others.
  flockGroup: FlockGroup | null;
  // The days after which it is due again. Null for a tool without a service of its own, and for a washing to do once.
  everyDays: number | null;
  // The day it is due as long as it was never done.
  firstDueOn: string;
  notes: string | null;
  // The day the farm stopped using it, in the server's words. Null while it is in use.
  stoppedOn: string | null;
  // The last day it was done, and the day it is due next with the whole days
  // until then, less than 0 when it is late. Nothing when it is never due.
  lastDoneOn: string | null;
  dueOn: string | null;
  daysLeft: number | null;
  // The task that somebody planned for that very day, which is the same one thing to do (see planned-work.ts). And
  // those that are done and count as its own, without a record.
  plan?: TurnPlan;
  ended?: Ended[];
  // What broke and was not repaired since.
  problem: Problem | null;
  // Of a supply: how it is counted, what is left of it when it is time to buy
  // (null: once nothing is left), and what is left now, which is what was counted
  // last, and bought and used since (null: nobody has counted it, nor bought any).
  // Nothing for the others.
  unit: string | null;
  lowStock: number | null;
  stock: number | null;
  // Its last count; how many entries of that day somebody has to place before it or after it, and
  // one of them; and whether one of them came in, so that there may be more than what is said here.
  count?: LastCount;
  unplaced?: number;
  toPlace?: string;
  mayHaveMore?: true;
  // Of a supply: the farm cannot do without it; and it was counted, there was none, and
  // none was bought since: it is empty, and has not run out.
  isEssential?: true;
  neverStocked?: true;
  // Set when the server refused what this phone said of this entry.
  refused: RefusedUpkeep | null;
  accepted?: FarmsVersion<ItemVersion>;
  // Then the whole entry as the farm has it. Null when it has none (any more).
  farms?: Upkeep | null;
  // How many of its records the server refused: they wait in its log.
  toReview: number;
  // The entry is deleted, and only here until what was refused of it is settled.
  removed: boolean;
};

type ItemRow = {
  id: string;
  kind: string;
  name: string;
  species: string | null;
  flock_group: string | null;
  every_days: number | null;
  first_due_on: string;
  unit: string | null;
  low_stock: number | null;
  essential: number;
  notes: string | null;
  stopped_on: string | null;
  updated_at: string | null;
  deleted_at: string | null;
  local_state: string;
  local_changes: string | null;
  local_error: string | null;
  refused_picks: number;
  last_done: string | null;
  plans: string | null;
  standing: string | null;
  fault_id: string | null;
  fault_kind: string | null;
  fault_day: string | null;
  fault_notes: string | null;
  fault_urgent: number | null;
  fault_unsent: number | null;
  refused_records: number;
};

// The words of the index on the rows that wait come first: SQLite then does not read the whole table.
const refusedRecord = "r.local_state <> 'synced' and r.local_state = 'refused'";
const refusedPick = "p.local_state <> 'synced' and p.local_state = 'refused'";

// What was noted of the entries, as the farm has it: where an entry stands is
// worked out from that. What the server refused is in its log, to be settled there.
export const notedRecords = farmsRows("upkeep_records", { table: "upkeep_items", by: "item_id" });

// The last of the problems and the repairs of an entry says whether it is to
// repair. Of one day, the one that was noted last. A problem that cannot wait
// goes before what was noted after it, until the tool is repaired: someone else
// who notes the same breakdown can leave that out.
const lastFault = `select id from (
    select r.id, r.urgent, row_number() over later as place, sum(r.kind = 'repair') over later as repairs
    from ${notedRecords} r where r.item_id = i.id and r.deleted_at is null and r.kind in ('problem', 'repair')
    window later as (order by r.done_on desc, ${momentInOrderSql("r.created_at")} desc, r.id desc))
  order by (repairs = 0 and urgent) desc, place limit 1`;

const lastDone = `(select max(r.done_on) from ${notedRecords} r where r.item_id = i.id and r.deleted_at is null and r.kind = 'done')`;

const itemSelect = `select i.id, i.kind, i.name, i.species, i.flock_group, i.every_days, i.first_due_on, i.unit, i.low_stock, i.essential, i.notes, i.stopped_on,
    i.updated_at, i.deleted_at, i.local_state, i.local_changes, i.local_error,
    (select count(*) from upkeep_item_animals p where p.item_id = i.id and ${refusedPick}) as refused_picks,
    ${lastDone} as last_done, case when i.kind in ('equipment', 'cleaning') then ${plansSql(notedRecords, lastDone)} end as plans,
    case when i.kind = 'supply' then ${stockOfEntry("upkeep_records", notedRecords)} end as standing,
    f.id as fault_id, f.kind as fault_kind, f.done_on as fault_day, f.notes as fault_notes, f.urgent as fault_urgent,
    (f.local_state = 'pending' and (f.updated_at is null or coalesce(json_type(f.local_changes, '$.urgent') is not null, 0))) as fault_unsent,
    (select count(*) from upkeep_records r where r.item_id = i.id and ${refusedRecord}) as refused_records
  from upkeep_items i left join ${notedRecords} f on f.id = (${lastFault})`;

// What a screen can show: an entry that is not deleted, or that still has
// something the server refused, of itself or of its records.
const isShown = `(i.deleted_at is null or i.local_state = 'refused' or exists (select 1 from upkeep_records r where r.item_id = i.id and ${refusedRecord}))`;

const speciesOf = (species: string | null): FeedSpecies | null => (species === "sheep" || species === "poultry" ? species : null);
const kindOf = (kind: string): UpkeepKind => (kind === "equipment" || kind === "supply" || kind === "washing" ? kind : "cleaning");
// Of a washing whose sheep this phone does not know (yet), every sheep is meant.
const groupOf = (kind: UpkeepKind, group: string | null): FlockGroup | null =>
  kind === "washing" ? (flockGroups.find((known) => known === group) ?? "all") : null;
const actOf = (kind: string): UpkeepAct => (kind === "problem" || kind === "repair" || kind === "purchase" || kind === "usage" ? kind : "done");

// The row as the farm has it, when what this phone says of it was refused:
// what the phone changed is kept beside what the farm has there. Null when the
// farm has nothing else to say.
function farmsRow<Row extends { local_state: string; local_changes: string | null }>(tableName: "upkeep_items" | "upkeep_records", row: Row): Row | null {
  const theirs = readChanges(row.local_changes, syncedTables[tableName]);
  return row.local_state === "refused" && Object.keys(theirs).length > 0 ? { ...row, ...theirs } : null;
}

// The entry as the farm goes by it, where something of it was refused: its own
// words, or a sheep that was picked for it, which are read apart (see plansOf).
function farmsItem(row: ItemRow, today: string): Upkeep | null {
  const farms = farmsRow("upkeep_items", row) ?? row;
  const isNew = isMadeHere(syncedTables.upkeep_items, row);
  return isNew || farms.deleted_at !== null ? null : upkeepOf({ ...farms, local_state: "synced", local_changes: null, refused_picks: 0 }, today);
}

// Whether the server refused it as somebody else had made the same task regular.
const isTwice = (error: string | null) => error?.includes(`"code":"${madeTwice.code}"`) ?? false;

function upkeepOf(row: ItemRow, today: string): Upkeep {
  const farms = farmsRow("upkeep_items", row);
  const kind = kindOf(row.kind);
  const { lastDoneOn, dueOn, plan, ended } = turnOf({ lastDone: row.last_done, everyDays: row.every_days, firstDueOn: row.first_due_on }, row.plans);
  const isBroken = kind === "equipment" && row.fault_kind === "problem";
  const isRefused = row.local_state === "refused";
  const supply = kind === "supply" && row.standing !== null ? stockIn(row.standing) : null;
  return {
    id: row.id,
    kind,
    name: row.name,
    species: speciesOf(row.species),
    flockGroup: groupOf(kind, row.flock_group),
    everyDays: row.every_days,
    firstDueOn: row.first_due_on,
    notes: row.notes,
    stoppedOn: row.stopped_on,
    lastDoneOn,
    dueOn,
    daysLeft: dueOn === null ? null : daysBetween(today, dueOn),
    ...(plan ? { plan } : {}),
    ...(ended ? { ended } : {}),
    problem:
      isBroken && row.fault_id !== null && row.fault_day !== null
        ? {
            ...{ recordId: row.fault_id, day: row.fault_day, notes: row.fault_notes },
            ...(row.fault_urgent ? { isUrgent: true as const, ...(row.fault_unsent ? { notSent: true as const } : {}) } : {}),
          }
        : null,
    unit: row.unit,
    lowStock: row.low_stock,
    stock: supply?.left ?? null,
    ...(supply?.count ? { count: supply.count } : {}),
    ...(supply && supply.toPlace !== null ? { unplaced: supply.unplaced, toPlace: supply.toPlace } : {}),
    ...(supply?.mayHaveMore ? { mayHaveMore: true } : {}),
    ...(kind === "supply" && row.essential ? { isEssential: true } : {}),
    ...(supply && supply.left !== null && !supply.wasThere ? { neverStocked: true } : {}),
    // The sheep picked for a washing are part of it: one that is refused is settled with the washing.
    refused:
      isRefused || row.refused_picks > 0
        ? {
            ...{ isNew: isRefused && isMadeHere(syncedTables.upkeep_items, row), removal: isRefused && row.deleted_at !== null },
            ...(isRefused && isTwice(row.local_error) ? { twice: true as const } : {}),
          }
        : null,
    ...(farms && {
      accepted:
        farms.deleted_at !== null
          ? "removed"
          : {
              name: farms.name,
              everyDays: farms.every_days,
              flockGroup: groupOf(kind, farms.flock_group),
              unit: farms.unit,
              lowStock: farms.low_stock,
              ...(kind === "supply" && farms.essential ? { isEssential: true } : {}),
              notes: farms.notes,
            },
    }),
    ...(isRefused || row.refused_picks > 0 ? { farms: farmsItem(row, today) } : {}),
    toReview: row.refused_records,
    removed: row.deleted_at !== null,
  };
}

// Names compare as a person reads them, whatever the capitals. Two entries of
// the same name, as two washings of all the sheep, stand in one order on every phone.
const inOrder = (one: string, other: string) => (one < other ? -1 : one > other ? 1 : 0);
const byName = (one: Upkeep, other: Upkeep) =>
  one.name.localeCompare(other.name, undefined, { sensitivity: "base" }) || inOrder(one.name, other.name) || inOrder(one.id, other.id);

// Where a supply stands: nobody has counted it, nothing is left of it, it is time to buy, or
// there is enough. Or somebody has to say first when some of it came in: before it was counted, or
// after that ("toPlace"). Null for a tool or a cleaning.
export type SupplyState = "unknown" | "toPlace" | "empty" | "low" | "ok";

export function supplyStateOf({ kind, stock, lowStock, mayHaveMore }: Pick<Upkeep, "kind" | "stock" | "lowStock" | "mayHaveMore">): SupplyState | null {
  if (kind !== "supply") {
    return null;
  }
  if (stock === null) {
    return "unknown";
  }
  const state = stock <= 0 ? "empty" : lowStock !== null && stock <= lowStock ? "low" : "ok";
  return mayHaveMore && state !== "ok" ? "toPlace" : state;
}

// Whether using so much more leaves nothing of a supply that the farm cannot do without: the
// farm is alerted with that record. What was out already, or was never counted, says nothing new.
export const emptiesEssential = ({ stock, isEssential }: Pick<Upkeep, "stock" | "isEssential">, used: number | null): boolean =>
  isEssential === true && stock !== null && stock > 0 && used !== null && toHundredths(stock - used) <= 0;

// What asks for someone first: what the server refused, then what is to repair
// or used up, then what is due soonest or runs low. What asks for nothing comes last.
export function rankOf(upkeep: Upkeep): number {
  const state = supplyStateOf(upkeep);
  if (upkeep.refused !== null) return 0;
  if (upkeep.toReview > 0) return 1;
  if (upkeep.problem !== null || state === "empty") return 2;
  return upkeep.dueOn !== null || state === "low" || upkeep.toPlace !== undefined ? 3 : 4;
}
export const byUrgency = (one: Upkeep, other: Upkeep) =>
  rankOf(one) - rankOf(other) || (rankOf(one) === 3 ? (one.dueOn ?? "").localeCompare(other.dueOn ?? "") : 0) || byName(one, other);

export type UpkeepOverview = {
  // What the farm uses, cleans or keeps in stock, the most urgent first.
  inUse: Upkeep[];
  // What it no longer uses or cleans, by name. Nobody is reminded of it, and its log stays.
  stopped: Upkeep[];
};

// The entries of one kind, or all of them but the washings, which are due by
// what was washed (see readWashings in washing-records.ts).
export async function readItems(calls: DatabaseCalls, farmId: string, today: string, kind?: UpkeepKind): Promise<Upkeep[]> {
  const rows = await calls.all<ItemRow>(
    `${itemSelect} where i.farm_id = ? and ${kind ? "i.kind = ?" : "i.kind <> 'washing'"} and ${isShown}`,
    kind ? [farmId, kind] : [farmId],
  );
  return rows.map((row) => upkeepOf(row, today)).sort(byUrgency);
}

// The equipment of the farm, its cleaning or its supplies, as the screen shows
// them on `today` (in the server's words, see dayOf). An entry with something
// the server refused is in the first list whatever it says, to be put right.
export async function readUpkeepOverview(database: LocalDatabase, farmId: string, kind: UpkeepKind, today: string): Promise<UpkeepOverview> {
  const items = await readItems(database, farmId, today, kind);
  const isStopped = (upkeep: Upkeep) => upkeep.stoppedOn !== null && upkeep.refused === null && upkeep.toReview === 0;
  return { inUse: items.filter((upkeep) => !isStopped(upkeep)), stopped: items.filter(isStopped).sort(byName) };
}

// The entries a screen shows under one choice of species.
export const upkeepFor = (list: readonly Upkeep[], filter: FeedFilter) => list.filter((upkeep) => inSpecies(upkeep.species, filter));

// The entries as the farm goes by them, the most urgent first: each as the farm
// has it, also where this phone said something else that was refused.
export const asTheFarmHas = (items: readonly Upkeep[]) =>
  items
    .flatMap((upkeep) => (upkeep.refused === null ? [upkeep] : (upkeep.farms ?? [])))
    .filter((upkeep) => !upkeep.removed)
    .sort(byUrgency);

const isUsed = (upkeep: Upkeep) => upkeep.stoppedOn === null;

// Those that count: what the farm uses.
export const countedUpkeep = (overview: UpkeepOverview) => asTheFarmHas([...overview.inUse, ...overview.stopped]).filter(isUsed);

// How many entries and records of the farm the server refused and that still
// wait for someone, on the screen where they are.
export async function countRefusedUpkeep(database: LocalDatabase, farmId: string): Promise<Record<UpkeepKind, number>> {
  const rows = await database.all<{ kind: string; refused: number }>(
    `select i.kind, count(*) as refused from upkeep_items i where i.local_state <> 'synced' and i.local_state = 'refused' and i.farm_id = ? group by i.kind
     union all
     select i.kind, count(*) as refused from upkeep_records r join upkeep_items i on i.id = r.item_id where ${refusedRecord} and r.farm_id = ? group by i.kind
     union all
     select i.kind, count(*) as refused from upkeep_item_animals p join upkeep_items i on i.id = p.item_id where ${refusedPick} and p.farm_id = ? group by i.kind`,
    [farmId, farmId, farmId],
  );
  const counts: Record<UpkeepKind, number> = { equipment: 0, cleaning: 0, supply: 0, washing: 0 };
  for (const { kind, refused } of rows) {
    counts[kindOf(kind)] += refused;
  }
  return counts;
}

// --- The log of an entry ------------------------------------------------------------------

export type UpkeepRecord = {
  id: string;
  act: UpkeepAct;
  // The day, in the server's words.
  day: string;
  // How much of a supply was bought or used, in its unit. Null for the others.
  quantity: number | null;
  // It was counted, and not bought. How much there was then, and how much had been used on that
  // very day before (see FeedMovement).
  isCount?: true;
  isFirst?: true;
  onHand?: number | null;
  countedAfter?: number;
  // Of a supply: its moment in that day where it is known, and where it belongs beside the last count.
  at?: string | null;
  place?: Place;
  notes: string | null;
  // Of a problem: it cannot wait.
  isUrgent?: true;
  // The account of whoever noted it. Null when nobody knows.
  by: string | null;
  // The task that somebody had planned of it, and that was done with it. Or the one that is all there is of it: then this is no
  // record, and is corrected where the task is.
  plan?: PlanNotes & { taskId: string };
  isTask?: true;
  refused: RefusedUpkeep | null;
  accepted?: FarmsVersion<RecordVersion>;
};

type RecordRow = {
  id: string;
  item_id: string;
  kind: string;
  done_on: string;
  quantity: number | null;
  counted_after: number | null;
  on_hand: number | null;
  happened_at: string | null;
  place: Place | null;
  notes: string | null;
  urgent: number;
  done_by: string | null;
  updated_at: string | null;
  deleted_at: string | null;
  local_state: string;
  local_changes: string | null;
  // Of a count, what had been used that day by then.
  used_by_then: number | null;
};

// The records `r`, each beside the last count `c` of its supply. `of` narrows the counts down, and its values come first.
const recordColumns = `r.id, r.item_id, r.kind, r.done_on, r.quantity, r.notes, r.urgent, r.done_by, r.updated_at, r.deleted_at, r.local_state, r.local_changes,
  r.counted_after, r.on_hand, r.happened_at, ${usedByThen("upkeep_records", notedRecords, "r")} as used_by_then,
  case when r.kind in ('purchase', 'usage') and r.counted_after is null then ${placeSql("upkeep_records", "r")} end as place`;
const recordsBesideCounts = (of: string) => `upkeep_records r left join ${lastCounts("upkeep_records", notedRecords, of)} c on c.item_id = r.item_id`;

function recordOf(row: RecordRow): UpkeepRecord {
  const farms = farmsRow("upkeep_records", row);
  // The quantity of a count is what somebody saw.
  const quantityOf = ({ counted_after: after, on_hand: onHand, quantity }: RecordRow): Pick<UpkeepRecord, "quantity" | "onHand"> =>
    after === null ? { quantity } : { quantity: onHand ?? quantity, onHand };
  const urgencyOf = ({ kind, urgent }: RecordRow): Pick<UpkeepRecord, "isUrgent"> => (kind === "problem" && urgent ? { isUrgent: true } : {});
  return {
    id: row.id,
    act: actOf(row.kind),
    day: row.done_on,
    ...quantityOf(row),
    ...(row.counted_after === null
      ? {}
      : {
          ...{ isCount: true as const, countedAfter: toHundredths(row.used_by_then ?? 0) },
          ...(row.id === countId(row.item_id) ? { isFirst: true as const } : {}),
        }),
    ...(row.quantity === null ? {} : { at: row.happened_at }),
    ...(row.place === null ? {} : { place: row.place }),
    notes: row.notes,
    ...urgencyOf(row),
    by: row.done_by,
    refused: row.local_state === "refused" ? { isNew: isMadeHere(syncedTables.upkeep_records, row), removal: row.deleted_at !== null } : null,
    ...(farms && {
      accepted: farms.deleted_at !== null ? "removed" : { day: farms.done_on, ...quantityOf(farms), notes: farms.notes, ...urgencyOf(farms) },
    }),
  };
}

// One entry with all that was noted of it, the latest day first, and within a
// day what was noted last. A record that was taken back is gone, unless the
// server refused that. With what was done of it as a task alone, where its days go
// by that. Null when the farm has no such entry (any more).
export type UpkeepEntry = Upkeep & { records: UpkeepRecord[] };

export async function readUpkeepEntry(database: LocalDatabase, farmId: string, itemId: string, today: string): Promise<UpkeepEntry | null> {
  const row = await database.first<ItemRow>(`${itemSelect} where i.id = ? and i.farm_id = ? and ${isShown}`, [itemId, farmId]);
  if (!row) {
    return null;
  }
  const records = await database.all<RecordRow>(
    `select ${recordColumns} from ${recordsBesideCounts("k.item_id = ?")}
     where r.item_id = ? and (r.deleted_at is null or r.local_state = 'refused')
     order by r.done_on desc, r.created_at desc, r.id desc`,
    [itemId, itemId],
  );
  const entry = upkeepOf(row, today);
  // Where several are of one record, the one that was planned first is first, on every phone.
  const tasks = await database.all<{ id: string; notes: string | null; notes_by: string | null; by: string | null; records: string | null }>(
    `select t.id, t.notes, t.notes_by, case when t.updated_at is null or json_type(t.local_changes, '$.completed_at') is not null
         then (select value from local_meta where key = 'account') else t.completed_by end as by,
       (select group_concat(r.id, ' ') from ${notedRecords} r where ${isRecordOf("r", "t")}) as records
     from ${farmsRows("farm_tasks")} t where t.planned_item_id = ? and t.planned_act = 'done' and t.completed_at is not null and t.deleted_at is null
     order by ${momentInOrderSql("t.created_at")}, t.id`,
    [itemId],
  );
  const noted = records.map(recordOf).map((record) => {
    const ofIt = tasks.filter((task) => task.records?.split(" ").includes(record.id));
    return ofIt.length > 0 ? { ...record, plan: { taskId: ofIt[0].id, ...notesOfPlans(ofIt) } } : record;
  });
  const ended = (entry.ended ?? []).flatMap(({ taskId, day }): UpkeepRecord[] => {
    const task = tasks.find(({ id }) => id === taskId);
    const plan = task && { taskId, ...planNotes(task.notes, task.notes_by) };
    return task ? [{ id: taskId, act: "done", day, quantity: null, notes: null, by: task.by, plan, isTask: true, refused: null }] : [];
  });
  return { ...entry, records: [...ended, ...noted].sort((one, other) => other.day.localeCompare(one.day)) };
}

// Where a cleaning or a service stands, as the farm goes by it: when it was done last, and the day on which it
// comes back by itself. Null for an entry that the farm has no more or no longer uses.
export type EntryTurn = Turn & Pick<Upkeep, "id" | "kind" | "name" | "everyDays">;
export async function readTurn(calls: Pick<DatabaseCalls, "first">, farmId: string, itemId: string): Promise<EntryTurn | null> {
  const row = await calls.first<ItemRow>(`${itemSelect} where i.id = ? and i.farm_id = ? and ${isShown}`, [itemId, farmId]);
  // Of how many days there are until then nobody asks here.
  const [upkeep] = row ? asTheFarmHas([upkeepOf(row, row.first_due_on)]).filter(isUsed) : [];
  return upkeep ?? null;
}

// A record as the farm has it, where something of it was refused. Null when it has none.
function farmsRecord(record: UpkeepRecord): UpkeepRecord | null {
  const { isUrgent: _mine, ...rest } = record;
  return record.refused?.isNew || record.accepted === "removed" ? null : { ...(record.accepted ? rest : record), ...record.accepted };
}

// What was used of a supply in the last days (usageWindowDays), `today` included,
// by the same records as what is left of it (see notedRecords). Of an entry that
// the farm has not taken itself, that is all that was entered.
export function usedLately(records: readonly UpkeepRecord[], today: string, ofNewEntry = false): number {
  const first = dayAfter(today, -(usageWindowDays - 1)) ?? today;
  const counted = records.map((record) => (ofNewEntry ? record : farmsRecord(record))).filter((record) => record?.act === "usage" && record.day >= first);
  return toHundredths(counted.reduce((sum, record) => sum + (record?.quantity ?? 0), 0));
}

// One record, for the form that corrects it, with what it is of. Null when
// the farm has no such record (any more), or its entry is gone.
export type UpkeepRecordEntry = UpkeepRecord & { item: { id: string; kind: UpkeepKind; name: string; unit: string | null } };

export async function readUpkeepRecord(database: LocalDatabase, farmId: string, recordId: string): Promise<UpkeepRecordEntry | null> {
  const row = await database.first<RecordRow & { item_kind: string; item_name: string; item_unit: string | null }>(
    `select ${recordColumns}, i.kind as item_kind, i.name as item_name, i.unit as item_unit
     from ${recordsBesideCounts("k.farm_id = ?")} join upkeep_items i on i.id = r.item_id
     where r.id = ? and r.farm_id = ? and ((r.deleted_at is null and i.deleted_at is null) or r.local_state = 'refused')`,
    [farmId, recordId, farmId],
  );
  return row ? { ...recordOf(row), item: { id: row.item_id, kind: kindOf(row.item_kind), name: row.item_name, unit: row.item_unit } } : null;
}

// --- What the Tasks tab takes from here ------------------------------------------------------

// Something to do for the upkeep: the cleaning or the service of an entry, on
// the day it is due; the repair of a tool, which is for today until it is done;
// or a supply to buy, today when nothing is left, within the week when it runs
// low, with what is left of it; or to count, as long as nobody knows.
// `isPressing` is for what the farm cannot do without, once it was there, and `plan` for a cleaning
// or a service that somebody planned for its very day: the task is what there is to do then.
export type UpkeepDue =
  | (DueEntry & { need: "done" | "repair"; plan?: TurnPlan })
  | (DueEntry & { need: "buy"; left: { quantity: number; unit: string }; isPressing?: true })
  | (DueEntry & { need: "count" });

type DueEntry = {
  itemId: string;
  kind: UpkeepKind;
  name: string;
  species: FeedSpecies | null;
  everyDays: number | null;
  // It was done today: what is due is the next time.
  doneToday: boolean;
  // What is to repair, and since when.
  problem: Problem | null;
  day: string;
};

export async function readUpkeepDue(database: LocalDatabase, farmId: string, today: string): Promise<UpkeepDue[]> {
  return asTheFarmHas(await readItems(database, farmId, today))
    .filter(isUsed)
    .flatMap((upkeep) => {
      const { id, kind, name, species, everyDays, lastDoneOn, problem, dueOn, plan } = upkeep;
      const entry = { itemId: id, kind, name, species, everyDays, doneToday: lastDoneOn === today };
      const due: UpkeepDue[] = [];
      const state = supplyStateOf(upkeep);
      if (state === "empty" || state === "low") {
        const left = { quantity: upkeep.stock ?? 0, unit: upkeep.unit ?? "" };
        const day = state === "empty" ? today : (dayAfter(today, buyWithinDays) ?? today);
        const isPressing = upkeep.isEssential && !upkeep.neverStocked;
        due.push({ ...entry, need: "buy", problem: null, left, day, ...(isPressing ? { isPressing } : {}) });
      }
      if (state === "unknown") {
        due.push({ ...entry, need: "count", problem: null, day: today });
      }
      if (problem) {
        due.push({ ...entry, need: "repair", problem, day: today });
      }
      if (dueOn !== null) {
        due.push({ ...entry, need: "done", problem: null, day: dueOn, ...(plan ? { plan } : {}) });
      }
      return due;
    });
}

// What was done of the upkeep on a day: once, also when two people noted it.
// The washings are not among them (see readWashingDone in washing-records.ts).
export type UpkeepDone = {
  itemId: string;
  kind: UpkeepKind;
  act: "done" | "repair";
  name: string;
  species: FeedSpecies | null;
  day: string;
  // The moment it was noted.
  at: string;
  // The accounts of those who did it, whoever noted it last first. None when nobody knows.
  people: string[];
  // Each thing that was noted of it, the last one first: several people can have noted the same work.
  entries: DoneEntry[];
  // It is what the entry stands on: without it, the entry is to do again.
  last: boolean;
};

// One of the records of that day, as whoever takes it back is shown it.
export type DoneEntry = { id: string; by: string | null; at: string; notes: string | null };

// What was done in the last weeks (doneListDays), the latest first.
export async function readUpkeepDone(database: LocalDatabase, farmId: string, today: string): Promise<UpkeepDone[]> {
  const rows = await database.all<{
    id: string;
    item_id: string;
    item_kind: string;
    name: string;
    species: string | null;
    kind: string;
    done_on: string;
    created_at: string;
    done_by: string | null;
    notes: string | null;
    is_last: number;
  }>(
    `select r.id, r.item_id, i.kind as item_kind, i.name, i.species, r.kind, r.done_on, r.created_at, r.done_by, r.notes,
        i.stopped_on is null and case r.kind
          when 'repair' then f.kind = 'repair' and f.done_on = r.done_on
          else not exists (select 1 from ${notedRecords} n where n.item_id = r.item_id and n.deleted_at is null and n.kind = 'done' and n.done_on > r.done_on)
        end as is_last
     from ${notedRecords} r join upkeep_items i on i.id = r.item_id left join ${notedRecords} f on f.id = (${lastFault})
     where r.farm_id = ? and r.deleted_at is null and r.kind in ('done', 'repair') and r.done_on >= ? and i.deleted_at is null and i.kind <> 'washing'
     order by r.done_on desc, r.created_at desc, r.id desc`,
    [farmId, dayAfter(today, -doneListDays) ?? today],
  );
  const done = new Map<string, UpkeepDone>();
  for (const row of rows) {
    const key = `${row.item_id} ${row.kind} ${row.done_on}`;
    const one = done.get(key) ?? {
      itemId: row.item_id,
      kind: kindOf(row.item_kind),
      act: row.kind === "repair" ? "repair" : "done",
      name: row.name,
      species: speciesOf(row.species),
      day: row.done_on,
      at: row.created_at,
      people: [],
      entries: [],
      last: row.is_last === 1,
    };
    one.entries.push({ id: row.id, by: row.done_by, at: row.created_at, notes: row.notes });
    if (row.done_by !== null && !one.people.includes(row.done_by)) {
      one.people.push(row.done_by);
    }
    done.set(key, one);
  }
  return [...done.values()];
}

// --- Writing ------------------------------------------------------------------------

// notHere        the phone's database is no longer this person's, they are no
//                longer in this farm, or the phone has no such entry or record
// changed        the entry is no longer what the form was opened with
// beforeProblem  the repair would be from before what it puts right
export type UpkeepResult = { ok: true } | { ok: false; error: "notHere" | "changed" | "beforeProblem" };

export type UpkeepValues = {
  // A washing can do without a name of its own: it is then called by its sheep (see washingNameOf).
  name: string;
  species: FeedSpecies | null;
  everyDays: number | null;
  // In the server's words ("2026-12-15"), see dayFromParts.
  firstDueOn: string;
  // For a washing alone, which always says which sheep.
  flockGroup?: FlockGroup | null;
  // For a supply alone, which always has its unit.
  unit?: string | null;
  lowStock?: number | null;
  // Whether the farm cannot do without it. Left out, that is not touched.
  isEssential?: boolean;
  notes: string | null;
};

const isDay = (day: string) => dayFromParts(partsOfDay(day)) === day;

export function checkedDay(day: string): string {
  if (!isDay(day)) {
    throw new Error("The day is not a day of the calendar, written as the server writes one.");
  }
  return day;
}

export function checkedNotes(typed: string | null): string | null {
  const notes = typed?.trim() || null;
  if (notes !== null && [...notes].length > longestUpkeepNotes) {
    throw new Error(`The notes have at most ${longestUpkeepNotes} characters.`);
  }
  return notes;
}

function checkedQuantity(quantity: number, counted = false): number {
  if (!(counted ? isCount(quantity) : isQuantity(quantity))) {
    throw new Error(`A quantity is more than 0 and at most ${largestQuantity}, to a hundredth. Only what is counted can be 0.`);
  }
  return quantity;
}

// The name of a washing that was given one. The others have the word of their
// group in its place, which every language says in its own way.
export const washingNameOf = (name: string): string | null => ((flockGroups as readonly string[]).includes(name) ? null : name);

// What the forms check first, in the columns of the table; the server has the same rules.
function columnsOf(kind: UpkeepKind, values: UpkeepValues) {
  const group = values.flockGroup ?? null;
  if ((kind === "washing") !== (group !== null) || (kind === "washing" && values.species !== "sheep")) {
    throw new Error("A washing says which sheep it is for, and nothing else does.");
  }
  const name = values.name.trim() || (group ?? "");
  if ([...name].length === 0 || [...name].length > longestUpkeepName) {
    throw new Error(`The name has 1 to ${longestUpkeepName} characters.`);
  }
  const { everyDays } = values;
  const isSupply = kind === "supply";
  if (everyDays === null ? kind === "cleaning" : isSupply || !Number.isInteger(everyDays) || everyDays < 1 || everyDays > mostEveryDays) {
    throw new Error(`A cleaning is due again after 1 to ${mostEveryDays} days, a tool can do without, and a supply is never due.`);
  }
  const unit = values.unit?.trim() || null;
  const lowStock = values.lowStock ?? null;
  if (isSupply ? unit === null || [...unit].length > longestUnit : unit !== null || lowStock !== null) {
    throw new Error(`A supply has a unit of 1 to ${longestUnit} characters, and nothing else has one.`);
  }
  return {
    // A name that is the word of a group follows the group.
    name: group !== null && washingNameOf(name) === null ? group : name,
    species: values.species,
    flock_group: group,
    every_days: everyDays,
    first_due_on: checkedDay(values.firstDueOn),
    unit,
    low_stock: lowStock === null ? null : checkedQuantity(lowStock),
    ...(values.isEssential === undefined ? {} : { essential: Number(isSupply && values.isEssential) }),
    notes: checkedNotes(values.notes),
  };
}

// Whether this phone is still this person's, and they still in the farm.
export const stillTheirs = async (calls: DatabaseCalls, farmId: string, userId: string) =>
  (await belongsTo(calls, userId)) &&
  (await calls.first("select 1 as member from farm_members where farm_id = ? and user_id = ? and deleted_at is null", [farmId, userId])) !== null;

export type NewUpkeep = UpkeepValues & {
  // Made on the phone, see newId.
  id: string;
  farmId: string;
  kind: UpkeepKind;
  // Who enters it: nothing is written when the phone is no longer theirs.
  userId: string;
  // What there is of a supply as it is entered, on that day. With what it cost, on the owner's
  // phone, it is a purchase, under an id of the phone's making. Without, it was counted there:
  // that is not money that was spent, and it can be nothing.
  openingStock?: { recordId: string; quantity: number; day: string; cost?: Cost };
  // What a tool cost and the day it was bought, on the owner's phone.
  price?: Cost;
  // The sheep that were picked for a washing, each row under an id made on the phone.
  picks?: readonly { id: string; sheepId: string }[];
  // The list of sheep to wash once that a washing takes the place of (see makeRegular).
  fromTaskId?: string;
  // The moment by the phone's clock.
  at?: string;
};

// Enters a tool, something to clean, a supply or a washing, on the phone: it
// shows at once, with or without a connection, and the sync sends it when it
// can. An opening stock, or the sheep that were picked, are written with it:
// all of it, or nothing.
//
// It throws for what the screen checks first (see columnsOf).
export const createUpkeepItem = (database: LocalDatabase, item: NewUpkeep): Promise<UpkeepResult> =>
  database.inOneTransaction((transaction) => createUpkeepItemIn(transaction, item));

// The same, with the calls of a transaction the caller has open.
export async function createUpkeepItemIn(transaction: DatabaseCalls, item: NewUpkeep): Promise<UpkeepResult> {
  const columns = columnsOf(item.kind, item);
  const { openingStock: opening, picks = [] } = item;
  if (opening && item.kind !== "supply") {
    throw new Error("Only a supply has a stock.");
  }
  if ((columns.flock_group === "picked") !== picks.length > 0) {
    throw new Error("The sheep are picked for a washing of picked sheep, and for that alone.");
  }
  if (item.price && item.kind !== "equipment") {
    throw new Error("Only a tool has a price of its own.");
  }
  checkedCost(item.price, true);
  checkedCost(opening?.cost);
  const isBought = opening?.cost?.amount != null;
  const inStock = opening && {
    id: isBought ? opening.recordId : countId(item.id),
    act: "purchase" as const,
    isCount: !isBought,
    ...checkedRecord("purchase", { ...opening, notes: null }, !isBought),
  };
  if (!(await stillTheirs(transaction, item.farmId, item.userId))) {
    return { ok: false, error: "notHere" };
  }
  const at = item.at ?? new Date().toISOString();
  await addRow(transaction, "upkeep_items", {
    id: item.id,
    farm_id: item.farmId,
    kind: item.kind,
    ...columns,
    stopped_on: null,
    from_task_id: item.fromTaskId ?? null,
    created_at: at,
    deleted_at: null,
  });
  await pickSheep(transaction, item.farmId, item.id, picks, at);
  await writeCost(transaction, { table: "upkeep_items", id: item.id, farmId: item.farmId }, "equipment", item.price, at);
  if (inStock) {
    await writeRecord(transaction, { ...inStock, farmId: item.farmId, itemId: item.id, userId: item.userId, at: item.at }, null);
    await writeCost(transaction, { table: "upkeep_records", id: inStock.id, farmId: item.farmId }, "fuel", opening?.cost, at);
  }
  return { ok: true };
}

// The moment of something noted of a supply, in its day (see momentIn).
const momentOf = (
  calls: DatabaseCalls,
  { order = "now", ...of }: { itemId: string; day: string; order?: InItsDay; now: string; but?: string },
): Promise<string | null> => momentIn(calls, "upkeep_records", { ...of, order, rows: notedRecords });

// Notes how much of a supply there was on a day, as countFeed does for a feed: no purchase, and
// it costs nothing.
export async function countSupply(database: LocalDatabase, count: StockCount): Promise<CountResult> {
  const day = checkedDay(count.day);
  const onHand = checkedQuantity(count.onHand, true);
  const at = count.at ?? new Date().toISOString();

  return database.inOneTransaction(async (transaction): Promise<CountResult> => {
    if ((await kindHere(transaction, count)) !== "supply") {
      return { ok: false, error: "notHere" };
    }
    if (count.id === undefined && (await isStocked(transaction, "upkeep_records", notedRecords, count.itemId))) {
      return { ok: false, error: "known" };
    }
    await writeCount(transaction, "upkeep_records", {
      id: count.id ?? countId(count.itemId),
      farm_id: count.farmId,
      item_id: count.itemId,
      kind: "purchase",
      done_on: day,
      ...countColumns(onHand),
      happened_at: await momentOf(transaction, { itemId: count.itemId, day, order: count.order, now: at }),
      notes: null,
      done_by: count.userId,
      created_at: at,
      deleted_at: null,
    });
    return { ok: true };
  });
}

// The sheep that are picked for a washing, by their ids. Two phones can have
// picked the same one: it is there once.
export async function pickedSheep(calls: DatabaseCalls, itemId: string, from = "upkeep_item_animals"): Promise<string[]> {
  const rows = await calls.all<{ sheep_id: string }>(`select distinct sheep_id from ${from} where item_id = ? and deleted_at is null`, [itemId]);
  return rows.map((row) => row.sheep_id);
}

async function pickSheep(transaction: DatabaseCalls, farmId: string, itemId: string, picks: readonly { id: string; sheepId: string }[], at: string) {
  const already = new Set(await pickedSheep(transaction, itemId));
  for (const { id, sheepId } of picks) {
    if (!already.has(sheepId)) {
      already.add(sheepId);
      await addRow(transaction, "upkeep_item_animals", { id, farm_id: farmId, item_id: itemId, sheep_id: sheepId, created_at: at, deleted_at: null });
    }
  }
}

// What the form of a washing says of its picked sheep: those that were added,
// each row under an id made on the phone, and those that were taken off. What
// someone else picked in the meantime stays.
export type PickChanges = { added: readonly { id: string; sheepId: string }[]; removed: readonly string[]; at?: string };

// Corrects what is said of an entry. One the server refused gets another try,
// and so does what was refused with it because the server did not have the
// entry (23503). With `opened`, the entry as the form showed it, what the
// person left as it was is not written (see ownAnswers).
export async function correctUpkeepItem(
  database: LocalDatabase,
  farmId: string,
  itemId: string,
  {
    opened,
    picks,
    price: typedPrice,
    openedPrice,
    ...typed
  }: UpkeepValues & {
    opened?: UpkeepValues;
    picks?: PickChanges;
    // What a tool cost, from the owner's phone only: left out, it is not touched. And as the form showed it, null for none.
    price?: Cost;
    openedPrice?: Cost | null;
  },
  // The moment by the phone's clock, for a price that is noted for the first time.
  at: string = new Date().toISOString(),
): Promise<UpkeepResult> {
  checkedCost(typedPrice, true);
  return database.inOneTransaction(async (transaction): Promise<UpkeepResult> => {
    const found = await transaction.first<Record<string, unknown> & { kind: string }>(
      "select kind, name, species, flock_group, every_days, first_due_on, unit, low_stock, essential, notes from upkeep_items where id = ? and farm_id = ? and deleted_at is null",
      [itemId, farmId],
    );
    if (!found) {
      return { ok: false, error: "notHere" };
    }
    const kind = kindOf(found.kind);
    const mine = ownAnswers(found, opened && columnsOf(kind, opened), columnsOf(kind, typed));
    const price = kind === "equipment" ? await ownCost(transaction, itemId, typedPrice, openedPrice) : "same";
    if (mine === null || price === null) {
      return { ok: false, error: "changed" };
    }
    await changeRowIn(transaction, "upkeep_items", { id: itemId }, mine);
    await tryAgainIn(transaction, "upkeep_items", { id: itemId });
    await writeCost(transaction, { table: "upkeep_items", id: itemId, farmId }, "equipment", price, at);
    if (picks) {
      const pickedAt = picks.at ?? at;
      for (const sheepId of picks.removed) {
        const rows = await transaction.all<{ id: string }>("select id from upkeep_item_animals where item_id = ? and sheep_id = ? and deleted_at is null", [
          itemId,
          sheepId,
        ]);
        for (const { id } of rows) {
          await changeRowIn(transaction, "upkeep_item_animals", { id }, { deleted_at: pickedAt });
        }
      }
      await pickSheep(transaction, farmId, itemId, picks.added, pickedAt);
    }
    for (const table of rowsOfAnEntry) {
      const withoutEntry = await transaction.all<{ id: string }>(
        `select id from ${table} where item_id = ? and local_state <> 'synced' and local_state = 'refused'
         and json_valid(local_error) and json_extract(local_error, '$.code') = '23503'`,
        [itemId],
      );
      for (const { id } of withoutEntry) {
        await tryAgainIn(transaction, table, { id });
      }
    }
    return { ok: true };
  });
}

// The tables whose rows name an entry: the server takes none of them for one it does not have.
const rowsOfAnEntry = ["upkeep_item_animals", "sheep_washes", "upkeep_records"] as const;

// Notes that the farm no longer uses a tool, or no longer cleans a place, from
// that day on. Nobody is reminded of it any more, its log stays, and it is
// there to be used again. One that is stopped already keeps its first day.
export async function stopUpkeepItem(database: LocalDatabase, farmId: string, itemId: string, day: string): Promise<UpkeepResult> {
  return setStopped(database, farmId, itemId, checkedDay(day));
}

// Takes it back, as it was.
export const resumeUpkeepItem = (database: LocalDatabase, farmId: string, itemId: string): Promise<UpkeepResult> => setStopped(database, farmId, itemId, null);

function setStopped(database: LocalDatabase, farmId: string, itemId: string, stoppedOn: string | null): Promise<UpkeepResult> {
  return database.inOneTransaction(async (transaction): Promise<UpkeepResult> => {
    const item = await transaction.first<{ stopped_on: string | null }>(
      "select stopped_on from upkeep_items where id = ? and farm_id = ? and deleted_at is null",
      [itemId, farmId],
    );
    if (!item) {
      return { ok: false, error: "notHere" };
    }
    if ((item.stopped_on === null) !== (stoppedOn === null)) {
      await changeRowIn(transaction, "upkeep_items", { id: itemId }, { stopped_on: stoppedOn });
    }
    return { ok: true };
  });
}

// Removes an entry that was made by mistake (one the farm no longer uses is
// stopped, see stopUpkeepItem). It leaves the phone's screens at once, and the
// others' when the sync has sent it: the server keeps the row, marked as
// deleted, and its log goes with it. What the server had refused of that log
// is no question any more. The sheep that were washed for it were washed all
// the same: that stays on their pages.
export async function removeUpkeepItem(database: LocalDatabase, farmId: string, itemId: string, at: string = new Date().toISOString()): Promise<UpkeepResult> {
  return database.inOneTransaction(async (transaction): Promise<UpkeepResult> => {
    if ((await transaction.first("select 1 as found from upkeep_items where id = ? and farm_id = ? and deleted_at is null", [itemId, farmId])) === null) {
      return { ok: false, error: "notHere" };
    }
    for (const table of ["upkeep_records", "upkeep_item_animals"] as const) {
      const refused = await transaction.all<{ id: string }>(
        `select id from ${table} where item_id = ? and local_state <> 'synced' and local_state = 'refused'`,
        [itemId],
      );
      for (const { id } of refused) {
        await dropChangesIn(transaction, table, { id });
      }
    }
    await changeRowIn(transaction, "upkeep_items", { id: itemId }, { deleted_at: at });
    return { ok: true };
  });
}

// --- What was done, what broke, what was repaired, bought or used -------------------------------

type Fault = { act: UpkeepAct; day: string; at: string };

// The last problem or repair of an entry, `except` one record.
async function lastFaultOf(calls: DatabaseCalls, itemId: string, except: string | null): Promise<Fault | null> {
  const row = await calls.first<{ kind: string; done_on: string; created_at: string }>(
    `select kind, done_on, created_at from ${notedRecords}
     where item_id = ? and id is not ? and deleted_at is null and kind in ('problem', 'repair')
     order by done_on desc, ${momentInOrderSql("created_at")} desc, id desc limit 1`,
    [itemId, except],
  );
  return row && { act: actOf(row.kind), day: row.done_on, at: row.created_at };
}

export type UpkeepRecordValues = {
  // In the server's words, see dayFromParts.
  day: string;
  // How much of a supply was bought or used, in its unit: always for those two, never for the others.
  quantity?: number | null;
  // Of a supply, where in that day (see MovementValues in feed-records.ts).
  order?: InItsDay;
  notes: string | null;
  // Whether a problem cannot wait. Left out, that is not touched.
  isUrgent?: boolean;
};

// What can cost something: a service, a repair and a purchase. From the owner's
// phone only: left out, the cost is not touched.
type WithCost = { cost?: Cost };
const canCost: readonly UpkeepAct[] = ["done", "repair", "purchase"];
const costCategory = (act: UpkeepAct): CostCategory => (act === "purchase" ? "fuel" : "equipment");

function checkedActCost(act: UpkeepAct, cost: Cost | undefined): void {
  if (cost && cost.amount !== null && !canCost.includes(act)) {
    throw new Error("A problem and a usage have no cost.");
  }
  checkedCost(cost);
}

// What was typed for a record; the server has the same rules.
function checkedRecord(act: UpkeepAct, { day, quantity = null, notes }: UpkeepRecordValues, counted = false) {
  if (actsOf.supply.includes(act) !== (quantity !== null)) {
    throw new Error("What is bought or used of a supply has a quantity, and nothing else has one.");
  }
  return { day: checkedDay(day), quantity: quantity === null ? null : checkedQuantity(quantity, counted), notes: checkedNotes(notes) };
}

export type NewUpkeepRecord = UpkeepRecordValues &
  WithCost & {
    // Made on the phone, see newId.
    id: string;
    farmId: string;
    itemId: string;
    act: UpkeepAct;
    // Who notes it: nothing is written when the phone is no longer theirs.
    userId: string;
    // The moment by the phone's clock.
    at?: string;
  };

async function writeRecord(transaction: DatabaseCalls, record: NewUpkeepRecord & { isCount?: boolean }, last: Fault | null): Promise<void> {
  const now = record.at ?? new Date().toISOString();
  // Of one day, the problem or the repair that was noted last counts. The
  // other one can be from a phone whose clock is ahead of this one's.
  const isAfter = record.act === "done" || last === null || last.day !== record.day || Date.parse(last.at) < Date.parse(now);
  await addRow(transaction, "upkeep_records", {
    id: record.id,
    farm_id: record.farmId,
    item_id: record.itemId,
    kind: record.act,
    done_on: record.day,
    quantity: record.quantity ?? null,
    ...(record.isCount ? countColumns(record.quantity ?? 0) : {}),
    ...(actsOf.supply.includes(record.act)
      ? { happened_at: await momentOf(transaction, { itemId: record.itemId, day: record.day, order: record.order, now }) }
      : {}),
    ...(record.act === "problem" && record.isUrgent ? { urgent: 1 } : {}),
    notes: record.notes,
    // The server writes the same: the phone sends nobody's name.
    done_by: record.userId,
    created_at: isAfter ? now : new Date(Date.parse(last.at) + 1).toISOString(),
    deleted_at: null,
  });
}

// The kind of an entry someone may note something of. Null when there is none here for them.
async function kindHere(
  transaction: DatabaseCalls,
  { farmId, itemId, userId }: { farmId: string; itemId: string; userId: string },
): Promise<UpkeepKind | null> {
  if (!(await stillTheirs(transaction, farmId, userId))) {
    return null;
  }
  const item = await transaction.first<{ kind: string }>("select kind from upkeep_items where id = ? and farm_id = ? and deleted_at is null", [itemId, farmId]);
  return item && kindOf(item.kind);
}

// Notes a service, a cleaning, a problem, a repair, or what was bought or used
// of a supply, on the phone: it shows at once, with or without a connection,
// and the sync sends it when it can. A repair from before the problem that
// stands would change nothing: the person is asked for another day.
//
// It throws for what the screen checks first: a day that is not one, notes
// that are too long, a quantity out of bounds, a cleaning that breaks.
export async function recordUpkeep(database: LocalDatabase, typed: NewUpkeepRecord): Promise<UpkeepResult> {
  const record = { ...typed, ...checkedRecord(typed.act, typed) };
  checkedActCost(typed.act, typed.cost);
  return database.inOneTransaction(async (transaction): Promise<UpkeepResult> => {
    const kind = await kindHere(transaction, record);
    if (kind === null) {
      return { ok: false, error: "notHere" };
    }
    if (!actsOf[kind].includes(record.act)) {
      throw new Error(`"${record.act}" is not something to note of the kind "${kind}".`);
    }
    const last = await lastFaultOf(transaction, record.itemId, null);
    if (record.act === "repair" && last?.act === "problem" && last.day > record.day) {
      return { ok: false, error: "beforeProblem" };
    }
    const at = record.at ?? new Date().toISOString();
    const turn = record.act === "done" ? await readTurn(transaction, record.farmId, record.itemId) : null;
    await writeRecord(transaction, record, last);
    if (turn?.plan && turn.everyDays !== null && isOfTurn(record.day, turn, turn.everyDays)) {
      await finishPlanIn(transaction, turn.plan, { me: record.userId, note: record.id, at });
    }
    const paidFor = { table: "upkeep_records", id: record.id, farmId: record.farmId } as const;
    await writeCost(transaction, paidFor, costCategory(record.act), record.cost, at);
    return { ok: true };
  });
}

// Says in one press that a cleaning or a service was done, or a tool
// repaired, on `day`. What is already said is not said again: a second press,
// or the press of someone else that the sync brought in the meantime, adds
// nothing. A repair is of the problem that stands: another phone, by its own
// clock, can have dated it a day later than this one. What somebody planned for the
// day on which the entry comes back is that very line, and is done with it.
export async function markUpkeepDone(
  database: LocalDatabase,
  { need, ...one }: Omit<NewUpkeepRecord, "act" | "quantity" | "notes"> & { need: "done" | "repair" },
): Promise<UpkeepResult> {
  const day = checkedDay(one.day);
  return database.inOneTransaction(async (transaction): Promise<UpkeepResult> => {
    const kind = await kindHere(transaction, one);
    if (kind === null) {
      return { ok: false, error: "notHere" };
    }
    if (kind === "supply" || kind === "washing") {
      throw new Error("A supply is bought or used with its quantity, and the sheep are washed one by one: not in one press.");
    }
    const last = await lastFaultOf(transaction, one.itemId, null);
    if (need === "repair") {
      if (last?.act === "problem") {
        await writeRecord(transaction, { ...one, act: "repair", day: last.day > day ? last.day : day, notes: null }, last);
      }
      return { ok: true };
    }
    const already = await transaction.first(
      `select 1 as found from ${notedRecords} where item_id = ? and kind = 'done' and done_on = ? and deleted_at is null`,
      [one.itemId, day],
    );
    if (!already) {
      const at = one.at ?? new Date().toISOString();
      const turn = await readTurn(transaction, one.farmId, one.itemId);
      await writeRecord(transaction, { ...one, act: "done", day, notes: null }, last);
      if (turn?.plan) await finishPlanIn(transaction, turn.plan, { me: one.userId, note: one.id, at });
    }
    return { ok: true };
  });
}

// What was done with a record that is taken back: the task that somebody had planned of it is to do again.
async function reopenWithIn(transaction: DatabaseCalls, itemId: string, records: readonly string[], at: string): Promise<void> {
  const me = await accountOn(transaction);
  if (me !== null) await reopenPlansIn(transaction, itemId, records, { me, at });
}

// Takes back records of what was done on a day, from the list of what was done: those that the
// person was shown and chose, by their ids, and no other. What somebody else noted in the
// meantime stays. Nothing goes when one of them is not what they were shown any more.
export async function undoUpkeepEntries(
  database: LocalDatabase,
  farmId: string,
  { itemId, act, day, entries }: Pick<UpkeepDone, "itemId" | "act" | "day" | "entries">,
  at: string = new Date().toISOString(),
): Promise<UpkeepResult> {
  return database.inOneTransaction(async (transaction): Promise<UpkeepResult> => {
    for (const { id, notes } of entries) {
      const same = await transaction.first(
        `select 1 as found from ${notedRecords} where id = ? and item_id = ? and farm_id = ? and kind = ? and done_on = ? and notes is ? and deleted_at is null`,
        [id, itemId, farmId, act, day, notes],
      );
      if (!same) {
        return { ok: false, error: "changed" };
      }
    }
    for (const { id } of entries) {
      await changeRowIn(transaction, "upkeep_records", { id }, { deleted_at: at });
    }
    const taken = entries.map(({ id }) => id);
    await reopenWithIn(transaction, itemId, taken, at);
    return entries.length > 0 ? { ok: true } : { ok: false, error: "notHere" };
  });
}

// As the form had it: with its moment in that day, and what was seen of a count, when it knows them.
type OpenedRecord = UpkeepRecordValues & { at?: string | null; onHand?: number | null };
// With the cost as the form showed it, null when it had none.
type CorrectedRecord = UpkeepRecordValues & WithCost & { opened?: OpenedRecord; openedCost?: Cost | null };

// Corrects the day, the quantity or the notes of a record. One the server
// refused gets another try, also as it is. With `opened`, the record as the
// form showed it, what the person left as it was is not written (see ownAnswers).
export async function correctUpkeepRecord(
  database: LocalDatabase,
  farmId: string,
  recordId: string,
  typed: CorrectedRecord,
  // The moment by the phone's clock, for a cost that is noted for the first time.
  at: string = new Date().toISOString(),
): Promise<UpkeepResult> {
  return database.inOneTransaction((transaction) => correctRecordIn(transaction, farmId, recordId, typed, at));
}

async function correctRecordIn(
  transaction: DatabaseCalls,
  farmId: string,
  recordId: string,
  { opened, openedCost, ...typed }: CorrectedRecord,
  at: string,
): Promise<UpkeepResult> {
  const columns = ({ day, quantity = null, notes, isUrgent }: UpkeepRecordValues) => ({
    done_on: day,
    quantity,
    notes,
    ...(isUrgent === undefined ? {} : { urgent: Number(isUrgent) }),
  });
  const found = await transaction.first<{
    item_id: string;
    kind: string;
    done_on: string;
    quantity: number | null;
    counted_after: number | null;
    on_hand: number | null;
    happened_at: string | null;
    notes: string | null;
    urgent: number;
  }>(
    `select item_id, kind, done_on, quantity, counted_after, on_hand, happened_at, notes, urgent
     from upkeep_records where id = ? and farm_id = ? and deleted_at is null`,
    [recordId, farmId],
  );
  if (!found) {
    return { ok: false, error: "notHere" };
  }
  const act = actOf(found.kind);
  checkedActCost(act, typed.cost);
  const urgency = act === "problem" && typed.isUrgent !== undefined ? { isUrgent: typed.isUrgent } : {};
  // Only what was counted can be nothing. What was paid for was bought.
  const wasCount = found.counted_after !== null;
  const isCount = wasCount && typed.cost?.amount == null;
  const isMoved = typed.order !== undefined || typed.day !== (opened?.day ?? found.done_on);
  const openedAt = opened?.at === undefined ? found.happened_at : opened.at;
  const moment =
    isMoved && actsOf.supply.includes(act)
      ? await momentOf(transaction, { itemId: found.item_id, day: checkedDay(typed.day), order: typed.order, now: at, but: recordId })
      : openedAt;
  const said = columns({ ...checkedRecord(act, typed, isCount), ...urgency });
  const seen = opened && {
    ...columns(opened),
    happened_at: openedAt,
    ...(wasCount
      ? { on_hand: opened.onHand === undefined ? (opened.quantity ?? null) : opened.onHand, quantity: found.quantity, counted_after: found.counted_after }
      : {}),
  };
  const mine = ownAnswers(
    found,
    seen,
    {
      ...said,
      happened_at: moment,
      ...(wasCount ? (isCount ? { on_hand: said.quantity, quantity: found.quantity } : { on_hand: null, counted_after: null }) : {}),
    },
    [["done_on", "happened_at"]],
  );
  const cost = canCost.includes(act) ? await ownCost(transaction, recordId, typed.cost, openedCost) : "same";
  if (mine === null || cost === null) {
    return { ok: false, error: "changed" };
  }
  if (found.kind === "repair" && mine.done_on !== undefined && mine.done_on < found.done_on) {
    const last = await lastFaultOf(transaction, found.item_id, recordId);
    if (last?.act === "problem" && last.day > mine.done_on) {
      return { ok: false, error: "beforeProblem" };
    }
  }
  await changeRowIn(transaction, "upkeep_records", { id: recordId }, mine);
  await tryAgainIn(transaction, "upkeep_records", { id: recordId });
  await writeCost(transaction, { table: "upkeep_records", id: recordId, farmId }, costCategory(act), cost, at);
  return { ok: true };
}

// Corrects a count of a supply, as correctCount does for a feed.
export async function correctSupplyCount(
  database: LocalDatabase,
  farmId: string,
  { opened, onHand, day, order }: CountCorrection<Pick<UpkeepRecordEntry, "id" | "quantity" | "onHand" | "day" | "at" | "notes">>,
): Promise<UpkeepResult> {
  checkedDay(day);
  checkedQuantity(onHand, true);
  const seen = { quantity: opened.quantity, onHand: opened.onHand, day: opened.day, at: opened.at, notes: opened.notes };
  return database.inOneTransaction((transaction) =>
    correctRecordIn(
      transaction,
      farmId,
      opened.id,
      { quantity: onHand, day, ...(order === undefined ? {} : { order }), notes: opened.notes, opened: seen },
      new Date().toISOString(),
    ),
  );
}

// Removes a record that was made by mistake: the entry then stands on the
// others. It leaves the phone's screens at once, and the others' when the sync
// has sent it: the server keeps the row, marked as deleted.
export async function removeUpkeepRecord(
  database: LocalDatabase,
  farmId: string,
  recordId: string,
  at: string = new Date().toISOString(),
): Promise<UpkeepResult> {
  return database.inOneTransaction(async (transaction): Promise<UpkeepResult> => {
    const record = await transaction.first<{ item_id: string }>("select item_id from upkeep_records where id = ? and farm_id = ? and deleted_at is null", [
      recordId,
      farmId,
    ]);
    if (record === null) {
      return { ok: false, error: "notHere" };
    }
    await changeRowIn(transaction, "upkeep_records", { id: recordId }, { deleted_at: at });
    await reopenWithIn(transaction, record.item_id, [recordId], at);
    return { ok: true };
  });
}

// Takes back what one press noted (see markUpkeepDone), and nothing that anybody else did:
// when somebody had noted the same that day, the press wrote nothing, and theirs stays. A
// record that was corrected since, or that has its cost by now, is not taken away with that.
export async function takeBackUpkeep(
  database: LocalDatabase,
  farmId: string,
  { id, day }: { id: string; day: string },
  at: string = new Date().toISOString(),
): Promise<UpkeepResult & { stays?: true }> {
  return database.inOneTransaction(async (transaction): Promise<UpkeepResult & { stays?: true }> => {
    const record = await transaction.first<
      Record<"item_id" | "done_on", string> & { quantity: number | null; notes: string | null; deleted_at: string | null; costs: number }
    >(
      `select r.item_id, r.done_on, r.quantity, r.notes, r.deleted_at,
         exists (select 1 from finance_entries f where f.upkeep_record_id = r.id and f.deleted_at is null) as costs
       from upkeep_records r where r.id = ? and r.farm_id = ?`,
      [id, farmId],
    );
    if (!record) {
      return { ok: true, stays: true };
    }
    // Days written this way compare as texts: a repair can be on the later day of its problem.
    if (record.deleted_at === null && (record.done_on < day || record.quantity !== null || record.notes !== null || record.costs)) {
      return { ok: false, error: "changed" };
    }
    if (record.deleted_at === null) {
      await takeBackRowIn(transaction, "upkeep_records", id, { said: ["kind", "done_on", "quantity", "urgent", "notes"], at });
      await reopenWithIn(transaction, record.item_id, [id], at);
    }
    return { ok: true };
  });
}

// Gives up what the server has not accepted about an entry: it is again as
// the server has it, with the sheep that are picked there. One that was entered
// on this phone and never taken by the server leaves the phone: it was nowhere
// else, and neither was what was noted of it, which goes with it. But the sheep
// that were washed for it were washed: each of them by itself, from then on.
// False when the phone has no such entry.
export async function undoUpkeepItemChange(database: LocalDatabase, itemId: string): Promise<boolean> {
  return database.inOneTransaction(async (transaction) => {
    const item = await transaction.first<{ updated_at: string | null; local_state: string }>("select updated_at, local_state from upkeep_items where id = ?", [
      itemId,
    ]);
    if (item && isMadeHere(syncedTables.upkeep_items, item)) {
      await forgetNotedIn(transaction, itemId);
    }
    const refusedPicks = await transaction.all<{ id: string }>(
      "select id from upkeep_item_animals where item_id = ? and local_state <> 'synced' and local_state = 'refused'",
      [itemId],
    );
    for (const { id } of refusedPicks) {
      await dropChangesIn(transaction, "upkeep_item_animals", { id });
    }
    return dropChangesIn(transaction, "upkeep_items", { id: itemId });
  });
}

// The same for a record.
export const undoUpkeepRecordChange = (database: LocalDatabase, recordId: string): Promise<boolean> =>
  dropChanges(database, "upkeep_records", { id: recordId });
