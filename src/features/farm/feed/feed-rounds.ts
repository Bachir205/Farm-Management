// The rounds of a farm: what is given together, day after day ("Morning sheep round"), read
// from the phone's own database, and what a person does with them there. A round is a list to
// start from. What was given is a feeding for each of its lines, as if each had been typed.
//
// Two people who note the same round of a day, each without a connection, have given it once:
// the feedings of a round have an id that follows from its line and from the day (see
// shared-ids.ts), so both phones write the same rows. The same for what yesterday had, when
// it is given again. Someone who gives it a second time that day says so, and gets rows of
// their own.
import type { DatabaseCalls, LocalDatabase } from "@/lib/db/local-database";

import { dayAfter } from "../../../lib/calendar-date.ts";
import { idOfBoth, idOnDay, timeOnDay } from "../../../lib/db/shared-ids.ts";
import { farmsRows } from "../../../lib/sync/farms-rows.ts";
import { addRow, changeRowIn, dropChangesIn, ownAnswers, tryAgainIn } from "../../../lib/sync/local-changes.ts";
import { isMadeHere } from "../../../lib/sync/rows.ts";
import { syncedTables } from "../../../lib/sync/tables.ts";
import type { FeedPack } from "./feed-packs.ts";
import {
  addMovementIn,
  compareNames,
  isQuantity,
  longestFeedNotes,
  packOf,
  speciesOf,
  stillTheirs,
  type FeedResult,
  type FeedSpecies,
  type RefusedFeed,
} from "./feed-records.ts";

export const roundTables = ["feed_rounds", "feed_round_items", "feed_items", "feed_movements"] as const;

export const longestRoundName = 60;

export type RoundLine = {
  id: string;
  itemId: string;
  itemName: string;
  unit: string;
  pack: FeedPack | null;
  // In the unit of the feed.
  quantity: number;
};

export type FeedRound = {
  id: string;
  name: string;
  // Which animals it is for. Null is the whole farm.
  species: FeedSpecies | null;
  notes: string | null;
  // In their order. A feed that the farm no longer uses is left out: it is there again with the feed.
  lines: RoundLine[];
  // Set when the server refused what this phone said of the round, or of one of its lines.
  refused: RefusedFeed | null;
};

type RoundRow = {
  id: string;
  name: string;
  species: string | null;
  notes: string | null;
  updated_at: string | null;
  deleted_at: string | null;
  local_state: string;
};
type LineRow = {
  id: string;
  round_id: string;
  feed_item_id: string;
  name: string;
  unit: string;
  pack_unit: string | null;
  pack_size: number | null;
  quantity: number;
  place: number;
  deleted_at: string | null;
  in_use: number;
  local_state: string;
};

const lineSelect = `select l.id, l.round_id, l.feed_item_id, i.name, i.unit, i.pack_unit, i.pack_size, l.quantity, l.place, l.deleted_at, l.local_state,
    i.deleted_at is null and i.stopped_on is null as in_use
  from feed_round_items l join feed_items i on i.id = l.feed_item_id`;

function roundOf(row: RoundRow, lines: LineRow[]): FeedRound {
  const own = row.local_state === "refused";
  return {
    id: row.id,
    name: row.name,
    species: speciesOf(row.species),
    notes: row.notes,
    lines: lines
      .filter((line) => line.in_use && line.deleted_at === null)
      .map((line) => ({ id: line.id, itemId: line.feed_item_id, itemName: line.name, unit: line.unit, pack: packOf(line), quantity: line.quantity })),
    refused:
      own || lines.some((line) => line.local_state === "refused")
        ? { isNew: own && isMadeHere(syncedTables.feed_rounds, row), removal: own && row.deleted_at !== null }
        : null,
  };
}

async function readRounds(calls: DatabaseCalls, farmId: string, roundId: string | null): Promise<FeedRound[]> {
  const only = roundId === null ? "" : "and r.id = ?";
  const values = roundId === null ? [farmId] : [farmId, roundId];
  const rounds = await calls.all<RoundRow>(
    `select r.id, r.name, r.species, r.notes, r.updated_at, r.deleted_at, r.local_state from feed_rounds r
     where r.farm_id = ? ${only} and (r.deleted_at is null or r.local_state = 'refused')`,
    values,
  );
  const lines = await calls.all<LineRow>(
    `${lineSelect} join feed_rounds r on r.id = l.round_id where r.farm_id = ? ${only} and (l.deleted_at is null or l.local_state = 'refused')
     order by l.place, i.name collate nocase, l.id`,
    values,
  );
  return rounds
    .map((round) =>
      roundOf(
        round,
        lines.filter((line) => line.round_id === round.id),
      ),
    )
    .sort((one, other) => Number(other.refused !== null) - Number(one.refused !== null) || compareNames(one.name, other.name));
}

// The rounds of the farm by name, those with something the server refused first.
export const readFeedRounds = (database: LocalDatabase, farmId: string): Promise<FeedRound[]> => readRounds(database, farmId, null);

// One round, to correct it or to give it. Null when the farm has no such round (any more).
export const readFeedRound = async (database: LocalDatabase, farmId: string, roundId: string): Promise<FeedRound | null> =>
  (await readRounds(database, farmId, roundId))[0] ?? null;

// --- What was given on a day ------------------------------------------------------------------

export type Fed = {
  id: string;
  itemId: string;
  itemName: string;
  unit: string;
  quantity: number;
  species: FeedSpecies | null;
  // Whoever gave it, by their account. Null for what was noted before the app knew.
  doneBy: string | null;
};

// The feedings of a day, the one noted last first, each with whoever gave it, so that nobody
// feeds the same animals twice. They are those that the farm has: where the server refused
// what this phone said of one, the farm's version stands until the person has settled it.
export async function readFedOn(database: LocalDatabase, farmId: string, day: string): Promise<Fed[]> {
  const rows = await database.all<{
    id: string;
    feed_item_id: string;
    name: string;
    unit: string;
    quantity: number;
    species: string | null;
    done_by: string | null;
  }>(
    `select m.id, m.feed_item_id, i.name, i.unit, m.quantity, m.species, m.done_by
     from ${farmsRows("feed_movements")} m join feed_items i on i.id = m.feed_item_id
     where m.farm_id = ? and m.recorded_on = ? and m.kind = 'usage' and m.deleted_at is null and i.deleted_at is null
     order by m.created_at desc, m.id desc`,
    [farmId, day],
  );
  return rows.map((row) => ({
    id: row.id,
    itemId: row.feed_item_id,
    itemName: row.name,
    unit: row.unit,
    quantity: row.quantity,
    species: speciesOf(row.species),
    doneBy: row.done_by,
  }));
}

// What a page to give feed from is filled in with: the lines of a round, or what yesterday had.
// `base` is the id that those of the feedings follow from.
export type Portion = { base: string; itemId: string; quantity: number; species: FeedSpecies | null };

// What was given yesterday of the feeds the farm still uses, to be given again. What a round
// gave is that round again: whoever gives the round itself today has given it too.
export async function readYesterday(
  database: LocalDatabase,
  farmId: string,
  today: string,
): Promise<(Portion & Pick<RoundLine, "itemName" | "unit" | "pack">)[]> {
  const inUse = new Map(
    (
      await database.all<{ id: string; name: string; unit: string; pack_unit: string | null; pack_size: number | null }>(
        "select id, name, unit, pack_unit, pack_size from feed_items where farm_id = ? and deleted_at is null and stopped_on is null and local_state <> 'refused'",
        [farmId],
      )
    ).map((item) => [item.id, item]),
  );
  const yesterday = dayAfter(today, -1) ?? today;
  const lines = await database.all<{ id: string }>("select id from feed_round_items where farm_id = ?", [farmId]);
  const lineOf = new Map(lines.map(({ id }) => [idOnDay(id, yesterday, 1), id]));
  return (await readFedOn(database, farmId, yesterday)).toReversed().flatMap((movement) => {
    const item = inUse.get(movement.itemId);
    return item
      ? [
          {
            base: lineOf.get(movement.id) ?? movement.id,
            itemId: item.id,
            itemName: item.name,
            unit: item.unit,
            pack: packOf(item),
            quantity: movement.quantity,
            species: movement.species,
          },
        ]
      : [];
  });
}

// How many times these portions were given on a day, as far as this phone knows, and who gave
// them last. A round counts as given when one of its lines was.
export function timesGiven(bases: readonly string[], fed: readonly Pick<Fed, "id" | "doneBy">[], day: string): { times: number; by: string | null } {
  const given = new Map<number, string | null>();
  for (const { id, doneBy } of fed) {
    const time = bases.map((base) => timeOnDay(id, base, day)).find((found) => found !== null);
    if (time != null) given.set(time, doneBy);
  }
  return { times: given.size, by: given.get(Math.max(...given.keys())) ?? null };
}

export type NewPortions = {
  farmId: string;
  // Who gives it: nothing is written when the phone is no longer theirs.
  userId: string;
  day: string;
  portions: readonly Portion[];
  // The moment by the phone's clock.
  at?: string;
};

// Notes all that was given in a round, or again as yesterday, on the phone: every feeding, or
// none. The ids are given back, to take it back at once.
//
// It throws for what the screen checks first: a day that is not one, a quantity out of bounds,
// a round of nothing.
export async function givePortions(database: LocalDatabase, given: NewPortions): Promise<{ ok: true; ids: string[] } | { ok: false; error: "notHere" }> {
  if (given.portions.length === 0) {
    throw new Error("Something is given in a round.");
  }
  const at = given.at ?? new Date().toISOString();
  return database.inOneTransaction(async (transaction) => {
    if (!(await stillTheirs(transaction, given.farmId, given.userId))) {
      return { ok: false, error: "notHere" };
    }
    const items = await transaction.all<{ id: string }>("select id from feed_items where farm_id = ? and deleted_at is null", [given.farmId]);
    if (given.portions.some((portion) => !items.some((item) => item.id === portion.itemId))) {
      return { ok: false, error: "notHere" };
    }
    // The first time of the day that this phone knows nothing of, for all the lines alike.
    // A feeding that was removed keeps its id: it is not given again under it.
    let time = 1;
    const isTaken = async (id: string) => (await transaction.first("select 1 as found from feed_movements where id = ?", [id])) !== null;
    const anyTaken = async () => {
      for (const portion of given.portions) {
        if (await isTaken(idOnDay(portion.base, given.day, time))) return true;
      }
      return false;
    };
    while (await anyTaken()) time += 1;
    const ids: string[] = [];
    for (const { base, itemId, quantity, species } of given.portions) {
      const id = idOnDay(base, given.day, time);
      await addMovementIn(transaction, {
        ...{ id, farmId: given.farmId, userId: given.userId, itemId, kind: "usage", quantity, day: given.day, species, notes: null },
        at,
      });
      ids.push(id);
    }
    return { ok: true, ids };
  });
}

// Takes back several feedings that were just noted: all of them, or none.
export async function removeFeedings(
  database: LocalDatabase,
  farmId: string,
  ids: readonly string[],
  at: string = new Date().toISOString(),
): Promise<FeedResult> {
  return database.inOneTransaction(async (transaction): Promise<FeedResult> => {
    for (const id of ids) {
      const there = await transaction.first("select 1 as found from feed_movements where id = ? and farm_id = ? and deleted_at is null", [id, farmId]);
      if (there) {
        await changeRowIn(transaction, "feed_movements", { id }, { deleted_at: at });
      }
    }
    return { ok: true };
  });
}

// --- What a person enters ------------------------------------------------------------------------

export type RoundValues = {
  name: string;
  species: FeedSpecies | null;
  notes: string | null;
  // In their order, each feed once.
  lines: readonly { itemId: string; quantity: number }[];
};

function checkedRound(values: RoundValues): RoundValues {
  const name = values.name.trim();
  const notes = values.notes?.trim() || null;
  if ([...name].length === 0 || [...name].length > longestRoundName) {
    throw new Error(`The name of a round has 1 to ${longestRoundName} characters.`);
  }
  if (notes !== null && [...notes].length > longestFeedNotes) {
    throw new Error(`The notes have at most ${longestFeedNotes} characters.`);
  }
  if (values.lines.length === 0 || new Set(values.lines.map((line) => line.itemId)).size !== values.lines.length) {
    throw new Error("A round gives something, and has each feed once.");
  }
  if (!values.lines.every((line) => isQuantity(line.quantity))) {
    throw new Error("Each line of a round has a quantity.");
  }
  return { name, species: values.species, notes, lines: values.lines };
}

// Writes the line of a feed in a round. Its id follows from the two: a line that was taken out
// is the same one when its feed is put in again.
async function writeLine(
  transaction: DatabaseCalls,
  round: { id: string; farmId: string },
  line: { itemId: string; quantity: number; place: number },
  at: string,
): Promise<void> {
  const id = idOfBoth(round.id, line.itemId);
  const there = await transaction.first("select 1 as found from feed_round_items where id = ?", [id]);
  const said = { quantity: line.quantity, place: line.place, deleted_at: null };
  if (there) {
    await changeRowIn(transaction, "feed_round_items", { id }, said);
    await tryAgainIn(transaction, "feed_round_items", { id });
  } else {
    await addRow(transaction, "feed_round_items", { id, farm_id: round.farmId, round_id: round.id, feed_item_id: line.itemId, created_at: at, ...said });
  }
}

export type NewRound = RoundValues & {
  // Made on the phone, see newId.
  id: string;
  farmId: string;
  userId: string;
  at?: string;
};

// Keeps a round, with all its lines or not at all.
export async function createRound(database: LocalDatabase, round: NewRound): Promise<FeedResult> {
  const values = checkedRound(round);
  const at = round.at ?? new Date().toISOString();
  return database.inOneTransaction(async (transaction): Promise<FeedResult> => {
    if (!(await stillTheirs(transaction, round.farmId, round.userId))) {
      return { ok: false, error: "notHere" };
    }
    const { name, species, notes } = values;
    await addRow(transaction, "feed_rounds", { id: round.id, farm_id: round.farmId, name, species, notes, created_at: at, deleted_at: null });
    for (const [place, line] of values.lines.entries()) {
      await writeLine(transaction, round, { ...line, place }, at);
    }
    return { ok: true };
  });
}

// Corrects a round. With `opened`, the round as the form showed it, what the person left as it
// was is not written: a line that someone else added in the meantime stays, after the others.
// Nothing is written when someone else changed what this person changed too.
export async function correctRound(
  database: LocalDatabase,
  farmId: string,
  roundId: string,
  { opened, ...round }: RoundValues & { opened?: RoundValues },
  at: string = new Date().toISOString(),
): Promise<FeedResult> {
  const values = checkedRound(round);
  return database.inOneTransaction(async (transaction): Promise<FeedResult> => {
    const found = await transaction.first<Record<string, unknown>>(
      "select name, species, notes from feed_rounds where id = ? and farm_id = ? and deleted_at is null",
      [roundId, farmId],
    );
    if (!found) {
      return { ok: false, error: "notHere" };
    }
    const columnsOf = ({ name, species, notes }: RoundValues) => ({ name, species, notes });
    const mine = ownAnswers(found, opened && columnsOf(opened), columnsOf(values));
    if (mine === null) {
      return { ok: false, error: "changed" };
    }
    const rows = await transaction.all<LineRow>(`${lineSelect} where l.round_id = ? and l.deleted_at is null order by l.place, l.id`, [roundId]);
    const standing = new Map(rows.map((row) => [row.feed_item_id, row]));
    // The lines as the form showed them, which leaves out those of a feed that is not in use.
    const shown = opened?.lines ?? rows.filter((row) => row.in_use).map((row) => ({ itemId: row.feed_item_id, quantity: row.quantity }));
    const before = new Map(shown.map((line) => [line.itemId, line.quantity]));
    const wanted = new Map(values.lines.map((line) => [line.itemId, line.quantity]));
    // What this person did to a line that someone else changed, or took out, since the form was opened.
    const crossed = [...new Set([...before.keys(), ...wanted.keys()])].some((itemId) => {
      const now = standing.get(itemId)?.quantity;
      return wanted.get(itemId) !== before.get(itemId) && now !== before.get(itemId) && now !== wanted.get(itemId);
    });
    if (crossed) {
      return { ok: false, error: "changed" };
    }

    await changeRowIn(transaction, "feed_rounds", { id: roundId }, mine);
    await tryAgainIn(transaction, "feed_rounds", { id: roundId });
    // The lines in the order of the form, with what this person typed in them. One that they left as it was
    // is as it now stands: with the quantity that someone else gave it, or out when someone else took it out.
    const lines = values.lines.flatMap(({ itemId, quantity }) => {
      const own = quantity !== before.get(itemId);
      const now = standing.get(itemId);
      return own || now ? [{ itemId, quantity: own || !now ? quantity : now.quantity }] : [];
    });
    for (const row of rows) {
      if (wanted.has(row.feed_item_id)) continue;
      if (before.has(row.feed_item_id)) {
        await changeRowIn(transaction, "feed_round_items", { id: row.id }, { deleted_at: at });
      } else {
        // Put in by someone else in the meantime, or of a feed that is not in use: after the others.
        lines.push({ itemId: row.feed_item_id, quantity: row.quantity });
      }
    }
    for (const [place, line] of lines.entries()) {
      await writeLine(transaction, { id: roundId, farmId }, { ...line, place }, at);
    }
    return { ok: true };
  });
}

// Removes a round: what was given in it stays in the history.
export async function removeRound(database: LocalDatabase, farmId: string, roundId: string, at: string = new Date().toISOString()): Promise<FeedResult> {
  return database.inOneTransaction(async (transaction): Promise<FeedResult> => {
    if ((await transaction.first("select 1 as found from feed_rounds where id = ? and farm_id = ? and deleted_at is null", [roundId, farmId])) === null) {
      return { ok: false, error: "notHere" };
    }
    await changeRowIn(transaction, "feed_rounds", { id: roundId }, { deleted_at: at });
    return { ok: true };
  });
}

// Gives up what the server refused of a round and of its lines: each is again as the farm has
// it. A round the farm never had leaves the phone with all of them.
export async function undoRoundChange(database: LocalDatabase, roundId: string): Promise<boolean> {
  return database.inOneTransaction(async (transaction) => {
    const round = await transaction.first<{ updated_at: string | null; local_state: string }>("select updated_at, local_state from feed_rounds where id = ?", [
      roundId,
    ]);
    if (!round) {
      return false;
    }
    const isNew = isMadeHere(syncedTables.feed_rounds, round);
    const lines = await transaction.all<{ id: string }>(`select id from feed_round_items where round_id = ? ${isNew ? "" : "and local_state = 'refused'"}`, [
      roundId,
    ]);
    for (const { id } of lines) {
      await dropChangesIn(transaction, "feed_round_items", { id });
    }
    if (round.local_state === "refused") {
      await dropChangesIn(transaction, "feed_rounds", { id: roundId });
    }
    return true;
  });
}
