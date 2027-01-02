// The two kinds of stock of a farm, the feed and the supplies, each with the functions of the app
// that count it and use it: for the tests of what is left of a stock, which are the same for both.
import { randomUUID } from "node:crypto";

import { countId } from "../../../../lib/db/shared-ids.ts";
import { addFeedItem, addUpkeep } from "../../../../lib/sync/testing/phone-and-server.mjs";
import {
  correctSupplyCount,
  correctUpkeepRecord,
  countSupply,
  readUpkeepEntry,
  readUpkeepOverview,
  readUpkeepRecord,
  recordUpkeep,
  removeUpkeepRecord,
  supplyStateOf,
  undoUpkeepRecordChange,
} from "../../upkeep/upkeep-records.ts";
import {
  correctCount,
  correctMovement,
  countFeed,
  readFeedMovement,
  readFeedMovements,
  readFeedOverview,
  recordMovement,
  removeMovement,
  undoMovementChange,
} from "../feed-records.ts";

export const today = "2026-12-15";

export const kindsOn = (server) => ({
  feed: {
    add: (farm) => addFeedItem(server, farm.owner, farm.farm, { name: "Hay", low_stock_days: 7 }),
    count: (phone, farm, itemId, onHand, day = today, more = {}) =>
      countFeed(phone.db, { farmId: farm.farm, itemId, userId: phone.user, onHand, day, ...more }),
    move: (phone, farm, itemId, kind, quantity, day = today, more = {}) =>
      recordMovement(phone.db, {
        ...{ id: randomUUID(), farmId: farm.farm, itemId, userId: phone.user, kind, quantity, day, species: null, notes: null },
        ...more,
      }),
    // What was noted of it, as the form that corrects it is opened with it.
    noted: (phone, farm, id) => readFeedMovement(phone.db, farm.farm, id),
    // `was` is the entry as a form that is still open was opened with it.
    change: async (phone, farm, id, change, was = null) => {
      const opened = was ?? (await readFeedMovement(phone.db, farm.farm, id));
      return correctMovement(phone.db, farm.farm, id, { quantity: opened.quantity, day: opened.day, species: null, notes: opened.notes, ...change, opened });
    },
    remove: (phone, farm, id) => removeMovement(phone.db, farm.farm, id),
    counted: (phone, farm, itemId) => readFeedMovement(phone.db, farm.farm, countId(itemId)),
    correct: (phone, farm, values) => correctCount(phone.db, farm.farm, values),
    farmHas: ({ farmHas }) => farmHas,
    giveUp: (phone, id) => undoMovementChange(phone.db, id),
    history: async (phone, farm) =>
      (await readFeedMovements(phone.db, farm.farm)).map(({ kind, isCount, quantity, onHand, day }) => [isCount ? "count" : kind, onHand ?? quantity, day]),
    of: async ({ db }, farm, itemId, day = today) => (await readFeedOverview(db, farm.farm, day)).stocks.find((one) => one.item.id === itemId),
    stands: async ({ db }, farm, itemId) => {
      const { stock, state } = (await readFeedOverview(db, farm.farm, today)).stocks.find((one) => one.item.id === itemId);
      return [stock, state.status];
    },
    table: "feed_movements",
    item: "feed_item_id",
    day: "recorded_on",
    reminder: "feed",
  },
  supply: {
    add: (farm) => addUpkeep(server, farm.owner, farm.farm, { kind: "supply", name: "Diesel", every_days: null, unit: "L", low_stock: 5, essential: true }),
    count: (phone, farm, itemId, onHand, day = today, more = {}) =>
      countSupply(phone.db, { farmId: farm.farm, itemId, userId: phone.user, onHand, day, ...more }),
    move: (phone, farm, itemId, act, quantity, day = today, more = {}) =>
      recordUpkeep(phone.db, { id: randomUUID(), farmId: farm.farm, itemId, userId: phone.user, act, quantity, day, notes: null, ...more }),
    noted: (phone, farm, id) => readUpkeepRecord(phone.db, farm.farm, id),
    change: async (phone, farm, id, change, was = null) => {
      const opened = was ?? (await readUpkeepRecord(phone.db, farm.farm, id));
      return correctUpkeepRecord(phone.db, farm.farm, id, { quantity: opened.quantity, day: opened.day, notes: opened.notes, ...change, opened });
    },
    remove: (phone, farm, id) => removeUpkeepRecord(phone.db, farm.farm, id),
    counted: (phone, farm, itemId) => readUpkeepRecord(phone.db, farm.farm, countId(itemId)),
    correct: (phone, farm, values) => correctSupplyCount(phone.db, farm.farm, values),
    farmHas: ({ accepted }) => accepted?.onHand,
    giveUp: (phone, id) => undoUpkeepRecordChange(phone.db, id),
    history: async (phone, farm, itemId) =>
      (await readUpkeepEntry(phone.db, farm.farm, itemId, today)).records.map(({ act, isCount, quantity, onHand, day }) => [
        isCount ? "count" : act,
        onHand ?? quantity,
        day,
      ]),
    of: async ({ db }, farm, itemId, day = today) => (await readUpkeepOverview(db, farm.farm, "supply", day)).inUse.find((one) => one.id === itemId),
    stands: async ({ db }, farm, itemId) => {
      const supply = (await readUpkeepOverview(db, farm.farm, "supply", today)).inUse.find((one) => one.id === itemId);
      return [supply.stock, supplyStateOf(supply)];
    },
    table: "upkeep_records",
    item: "item_id",
    day: "done_on",
    reminder: "supply",
  },
});

// What the farm is told of its stocks on that day, by the server.
export const toldBy = async (server, { farm }, day = today) =>
  (await server.query("select kind, state, pressing from private.reminder_items($1, $2::date) where kind in ('feed', 'supply')", [farm, day])).rows.map(
    (row) => `${row.kind} ${row.state}${row.pressing ? " pressing" : ""}`,
  );
