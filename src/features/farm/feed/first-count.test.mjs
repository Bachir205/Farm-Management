// Checks the first count of a stock, of a feed and of a supply: a stock that nobody has counted
// nor bought is not known, which is no empty one; what is counted is no purchase and costs
// nothing; nothing at all can be counted too; and what was there once and runs out is told of at
// once. On the phones of an owner and a worker, without a connection and after it, and in what
// the server tells the farm.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { asUser } from "../../../../supabase/tests/server-database.mjs";
import { countId } from "../../../lib/db/shared-ids.ts";
import { farmWithPhones, fails, nothingWaits, ok } from "../../../lib/sync/testing/farm-with-phones.mjs";
import { addFeedItem, addUpkeep, done, newServer, serverRows } from "../../../lib/sync/testing/phone-and-server.mjs";
import { reminderItems } from "../../notifications/reminder-items.ts";
import { boardFor, countToDo, readBoard } from "../../tasks/task-records.ts";
import { allDays, readMissing, readMoney } from "../finance/finance-records.ts";
import {
  correctSupplyCount,
  countSupply,
  createUpkeepItem,
  readUpkeepEntry,
  readUpkeepOverview,
  readUpkeepRecord,
  recordUpkeep,
  removeUpkeepRecord,
  supplyStateOf,
  undoUpkeepRecordChange,
} from "../upkeep/upkeep-records.ts";
import {
  correctCount,
  correctMovement,
  countFeed,
  createFeedItem,
  readFeedMovement,
  readFeedMovements,
  readFeedOverview,
  recordMovement,
  removeMovement,
  soonestOut,
  stocksToCount,
  stocksToWarnOf,
  undoMovementChange,
} from "./feed-records.ts";

const today = "2026-12-15";
let server;
before(async () => {
  server = await newServer();
});
after(() => server.close());

// The two kinds of stock, each with the functions of the app that count it and use it.
const kinds = {
  feed: {
    add: (farm) => addFeedItem(server, farm.owner, farm.farm, { name: "Hay", low_stock_days: 7 }),
    count: (phone, farm, itemId, onHand, day = today) => countFeed(phone.db, { farmId: farm.farm, itemId, userId: phone.user, onHand, day }),
    move: (phone, farm, itemId, kind, quantity, day = today) =>
      recordMovement(phone.db, { id: randomUUID(), farmId: farm.farm, itemId, userId: phone.user, kind, quantity, day, species: null, notes: null }),
    remove: (phone, farm, id) => removeMovement(phone.db, farm.farm, id),
    counted: (phone, farm, itemId) => readFeedMovement(phone.db, farm.farm, countId(itemId)),
    correct: (phone, farm, values) => correctCount(phone.db, farm.farm, values),
    farmHas: ({ farmHas }) => farmHas,
    giveUp: (phone, id) => undoMovementChange(phone.db, id),
    stands: async ({ db }, farm, itemId) => {
      const { stock, state } = (await readFeedOverview(db, farm.farm, today)).stocks.find((one) => one.item.id === itemId);
      return [stock, state.status];
    },
    table: "feed_movements",
    item: "feed_item_id",
    reminder: "feed",
  },
  supply: {
    add: (farm) => addUpkeep(server, farm.owner, farm.farm, { kind: "supply", name: "Diesel", every_days: null, unit: "L", low_stock: 5, essential: true }),
    count: (phone, farm, itemId, onHand, day = today) => countSupply(phone.db, { farmId: farm.farm, itemId, userId: phone.user, onHand, day }),
    move: (phone, farm, itemId, act, quantity, day = today) =>
      recordUpkeep(phone.db, { id: randomUUID(), farmId: farm.farm, itemId, userId: phone.user, act, quantity, day, notes: null }),
    remove: (phone, farm, id) => removeUpkeepRecord(phone.db, farm.farm, id),
    counted: (phone, farm, itemId) => readUpkeepRecord(phone.db, farm.farm, countId(itemId)),
    correct: (phone, farm, values) => correctSupplyCount(phone.db, farm.farm, values),
    farmHas: ({ accepted }) => accepted?.onHand,
    giveUp: (phone, id) => undoUpkeepRecordChange(phone.db, id),
    stands: async ({ db }, farm, itemId) => {
      const supply = (await readUpkeepOverview(db, farm.farm, "supply", today)).inUse.find((one) => one.id === itemId);
      return [supply.stock, supplyStateOf(supply)];
    },
    table: "upkeep_records",
    item: "item_id",
    reminder: "supply",
  },
};

// What the farm is told of its stocks on that day, by the server.
const told = async ({ farm }) =>
  (await server.query("select kind, state, pressing from private.reminder_items($1, $2::date) where kind in ('feed', 'supply')", [farm, today])).rows.map(
    (row) => `${row.kind} ${row.state}${row.pressing ? " pressing" : ""}`,
  );

for (const [name, kind] of Object.entries(kinds)) {
  describe(`the first count of a ${name}`, () => {
    const start = async () => {
      const farm = await farmWithPhones(server);
      const itemId = await kind.add(farm);
      const [mine, theirs] = [await farm.phone(farm.owner), await farm.phone(farm.worker)];
      const rows = async () => serverRows(server, kind.table, `${kind.item} = '${itemId}' and deleted_at is null`);
      const both = async (expected) => {
        for (const phone of [mine, theirs]) assert.deepEqual(await kind.stands(phone, farm, itemId), expected);
      };
      return { ...farm, itemId, mine, theirs, rows, both };
    };

    test("until there is one nobody knows what is left, also when some was used: that is no alarm anywhere", async () => {
      const found = await start();
      const { farm, itemId, mine, theirs, both } = found;
      await both([null, "unknown"]);
      assert.equal((await kind.move(theirs, found, itemId, "usage", 5)).ok, true);
      await found.inStep(theirs, mine);
      await both([null, "unknown"]);
      assert.deepEqual(await told(found), [], "the farm is told nothing");
      for (const phone of [mine, theirs]) {
        const board = await readBoard(phone.db, farm, today);
        assert.deepEqual(
          board.today.map((item) => [item.source, item.stock, item.items]),
          [["count", kind.reminder, [{ id: itemId, name: name === "feed" ? "Hay" : "Diesel" }]]],
          "one quiet line asks for a count",
        );
        assert.deepEqual([board.urgent, board.late], [[], []]);
        assert.deepEqual(reminderItems(board), [], "and no notification is made of it");
      }
    });

    test("is no purchase: it costs nothing, and nothing is missing of it", async () => {
      const found = await start();
      const { farm, itemId, mine, theirs, rows, both } = found;
      await ok(kind.count(mine, found, itemId, 40));
      assert.deepEqual(await kind.stands(mine, found, itemId), [40, name === "feed" ? "noUsage" : "ok"], "at once, without a connection");
      await found.inStep(mine, theirs);
      await both([40, name === "feed" ? "noUsage" : "ok"]);
      const [row] = await rows();
      assert.deepEqual([row.id, row.kind, Number(row.quantity), Number(row.counted_after)], [countId(itemId), "purchase", 40, 0]);
      assert.deepEqual([await readMoney(mine.db, farm, allDays), await readMissing(mine.db, farm, allDays)], [[], []]);
      // A purchase without its cost is missing one, as before.
      assert.equal((await kind.move(theirs, found, itemId, "purchase", 10)).ok, true);
      await found.inStep(theirs, mine);
      await both([50, name === "feed" ? "noUsage" : "ok"]);
      assert.deepEqual(
        (await readMissing(mine.db, farm, allDays)).map((one) => one.type),
        [name === "feed" ? "feed" : "supply"],
      );
      assert.deepEqual(await told(found), []);
    });

    test("can be nothing: the stock is empty then, and has not run out", async () => {
      const found = await start();
      const { itemId, mine, theirs, rows, both } = found;
      await ok(kind.count(theirs, found, itemId, 0));
      await found.inStep(theirs, mine);
      await both([0, "empty"]);
      assert.deepEqual([(await rows()).map((row) => Number(row.quantity)), await told(found)], [[0], [`${name} empty`]], "listed, and nobody is woken for it");
    });

    test("what was there and is used up is told of at once", async () => {
      const found = await start();
      const { itemId, mine, theirs, both } = found;
      await ok(kind.count(mine, found, itemId, 12));
      await found.inStep(mine, theirs);
      assert.equal((await kind.move(theirs, found, itemId, "usage", 12)).ok, true);
      await found.inStep(theirs, mine);
      await both([0, "empty"]);
      assert.deepEqual(await told(found), [`${name} empty pressing`]);
      const { rows: changes } = await server.query("select urgent from private.farm_changes where farm_id = $1 and subject = $2 order by id", [
        found.farm,
        itemId,
      ]);
      assert.deepEqual(changes.at(-1), { urgent: true }, "it is the usage that made it urgent");
    });

    test("finds what is left after what was used before it, and what was used since comes off", async () => {
      const found = await start();
      const { itemId, mine, theirs, both } = found;
      assert.equal((await kind.move(theirs, found, itemId, "usage", 5, "2026-12-10")).ok, true);
      assert.equal((await kind.move(theirs, found, itemId, "usage", 3, "2026-12-14")).ok, true);
      await found.inStep(theirs, mine);
      // Counted on the 12th: the 5 of the 10th were gone already, the 3 of the 14th were not.
      await ok(kind.count(mine, found, itemId, 40, "2026-12-12"));
      await found.inStep(mine, theirs);
      for (const phone of [mine, theirs]) assert.equal((await kind.stands(phone, found, itemId))[0], 37);
      await fails(kind.count(theirs, found, itemId, 10), "known");
      await both(await kind.stands(mine, found, itemId));
    });

    test("is shown and corrected as what was there on that day, whatever was used before it", async () => {
      const found = await start();
      const { itemId, mine, theirs, rows } = found;
      assert.equal((await kind.move(theirs, found, itemId, "usage", 30, "2026-12-10")).ok, true);
      assert.equal((await kind.move(theirs, found, itemId, "usage", 6, "2026-12-14")).ok, true);
      await found.inStep(theirs, mine);
      await ok(kind.count(mine, found, itemId, 50, "2026-12-12"));
      await found.inStep(mine, theirs);
      const seen = async (phone) => {
        const { onHand, day, isCount } = await kind.counted(phone, found, itemId);
        return [onHand, day, isCount, (await kind.stands(phone, found, itemId))[0]];
      };
      for (const phone of [mine, theirs]) assert.deepEqual(await seen(phone), [50, "2026-12-12", true, 44]);

      // Left as it is, nothing is written.
      const opened = await kind.counted(mine, found, itemId);
      await ok(kind.correct(mine, found, { opened, onHand: 50, day: "2026-12-12" }));
      assert.deepEqual(await mine.waiting(), nothingWaits);
      // Another quantity, then another day: what was used until then is added as it was at first.
      await ok(kind.correct(mine, found, { opened, onHand: 45, day: "2026-12-12" }));
      await found.inStep(mine, theirs);
      for (const phone of [mine, theirs]) assert.deepEqual(await seen(phone), [45, "2026-12-12", true, 39]);
      await ok(kind.correct(theirs, found, { opened: await kind.counted(theirs, found, itemId), onHand: 45, day: "2026-12-09" }));
      await found.inStep(theirs, mine);
      for (const phone of [mine, theirs]) assert.deepEqual(await seen(phone), [45, "2026-12-09", true, 9]);
      // A form that was opened before that is told, and nothing of it is written.
      await fails(kind.correct(mine, found, { opened, onHand: 60, day: "2026-12-12" }), "changed");
      assert.deepEqual(await seen(mine), [45, "2026-12-09", true, 9]);
      // Nothing at all can be what was there.
      await ok(kind.correct(mine, found, { opened: await kind.counted(mine, found, itemId), onHand: 0, day: "2026-12-15" }));
      await found.inStep(mine, theirs);
      for (const phone of [mine, theirs]) assert.deepEqual(await seen(phone), [0, "2026-12-15", true, 0]);
      assert.deepEqual(
        (await rows()).filter((row) => row.kind === "purchase").map((row) => [Number(row.quantity), Number(row.counted_after)]),
        [[36, 0]],
      );
      await assert.rejects(kind.correct(mine, found, { opened, onHand: -1, day: "2026-12-12" }), /quantity/);
    });

    test("is what somebody saw, also when some of it is used on the same day, before it and after it", async () => {
      const found = await start();
      const { itemId, mine, theirs, rows } = found;
      const seen = async (phone) => {
        const { onHand, countedAfter, day } = await kind.counted(phone, found, itemId);
        return [onHand, countedAfter, day, (await kind.stands(phone, found, itemId))[0]];
      };
      const everywhere = async (expected) => {
        await found.inStep(mine, theirs);
        for (const phone of [mine, theirs]) assert.deepEqual(await seen(phone), expected);
      };
      // 3 were used in the morning, 20.5 were counted, and 16 were used after that.
      assert.equal((await kind.move(mine, found, itemId, "usage", 3)).ok, true);
      await ok(kind.count(mine, found, itemId, 20.5));
      await everywhere([20.5, 3, today, 20.5]);
      assert.equal((await kind.move(theirs, found, itemId, "usage", 16)).ok, true);
      await found.inStep(theirs);
      await everywhere([20.5, 3, today, 4.5]);
      assert.deepEqual(
        (await rows()).filter((row) => row.kind === "purchase").map((row) => [row.quantity, row.counted_after].map(Number)),
        [[23.5, 3]],
      );
      // Corrected, what was used since still comes off. Left as it is, nothing is written.
      const opened = await kind.counted(mine, found, itemId);
      await ok(kind.correct(mine, found, { opened, onHand: 20.5, day: today }));
      assert.deepEqual(await mine.waiting(), nothingWaits);
      await ok(kind.correct(mine, found, { opened, onHand: 22, day: today }));
      await everywhere([22, 3, today, 6]);
      // Of the day before, all of it was used since; put back to today, all of it was used before.
      await ok(kind.correct(mine, found, { opened: await kind.counted(mine, found, itemId), onHand: 22, day: "2026-12-14" }));
      await everywhere([22, 0, "2026-12-14", 3]);
      await ok(kind.correct(mine, found, { opened: await kind.counted(mine, found, itemId), onHand: 22, day: today }));
      await everywhere([22, 19, today, 22]);
    });

    test("two people who saw the same have counted it once, whatever each knew of what was used that day", async () => {
      for (const ownerFirst of [true, false]) {
        const found = await start();
        const { itemId, mine, theirs, rows } = found;
        // Only the worker's phone has what was used that morning.
        assert.equal((await kind.move(theirs, found, itemId, "usage", 5)).ok, true);
        await ok(kind.count(theirs, found, itemId, 40));
        await ok(kind.count(mine, found, itemId, 40));
        await found.inStep(...(ownerFirst ? [mine, theirs] : [theirs, mine]));
        for (const phone of [mine, theirs]) {
          assert.deepEqual(await phone.waiting(), nothingWaits, `nobody is asked (${ownerFirst ? "owner" : "worker"} first)`);
          assert.equal((await kind.counted(phone, found, itemId)).onHand, 40);
        }
        assert.equal((await rows()).filter((row) => row.kind === "purchase").length, 1);
      }
    });

    test("two counts that differ stand beside each other as what each person has seen", async () => {
      const found = await start();
      const { itemId, mine, theirs } = found;
      assert.equal((await kind.move(theirs, found, itemId, "usage", 30, "2026-12-10")).ok, true);
      await found.inStep(theirs, mine);
      // The owner counted before the 30 were gone, the worker after.
      await ok(kind.count(mine, found, itemId, 80, "2026-12-09"));
      await ok(kind.count(theirs, found, itemId, 45, "2026-12-12"));
      await found.inStep(mine, theirs);
      const count = await kind.counted(theirs, found, itemId);
      assert.deepEqual([count.onHand, kind.farmHas(count), count.refused !== null], [45, 80, true]);
      // Theirs stands after all: it is tried again, and is what both have.
      await ok(kind.correct(theirs, found, { opened: count, onHand: 45, day: "2026-12-12" }));
      await found.inStep(theirs, mine);
      for (const phone of [mine, theirs]) {
        assert.deepEqual([(await kind.counted(phone, found, itemId)).onHand, (await kind.stands(phone, found, itemId))[0]], [45, 45]);
        assert.deepEqual(await phone.waiting(), nothingWaits);
      }
    });

    for (const first of ["owner", "worker"]) {
      test(`two people who count the same, each without the other, have counted it once (${first} first)`, async () => {
        const found = await start();
        const { itemId, mine, theirs, rows, both } = found;
        await ok(kind.count(mine, found, itemId, 40));
        await ok(kind.count(theirs, found, itemId, 40));
        await found.inStep(...(first === "owner" ? [mine, theirs] : [theirs, mine]));
        await both([40, name === "feed" ? "noUsage" : "ok"]);
        assert.equal((await rows()).length, 1);
        for (const phone of [mine, theirs]) assert.deepEqual(await phone.waiting(), nothingWaits);
      });

      test(`two who count something else are never added up: the second one is asked (${first} first)`, async () => {
        const found = await start();
        const { itemId, mine, theirs, rows, both } = found;
        await ok(kind.count(mine, found, itemId, 40));
        await ok(kind.count(theirs, found, itemId, 30));
        const [early, late, stands] = first === "owner" ? [mine, theirs, 40] : [theirs, mine, 30];
        await found.inStep(early, late);
        assert.deepEqual(
          (await rows()).map((row) => Number(row.quantity)),
          [stands],
        );
        await both([stands, name === "feed" ? "noUsage" : "ok"]);
        assert.deepEqual([await early.waiting(), await late.waiting()], [nothingWaits, { waiting: 0, refused: 1 }], "nothing is lost without a word");
        await kind.giveUp(late, countId(itemId));
        await found.inStep(late, early);
        await both([stands, name === "feed" ? "noUsage" : "ok"]);
        assert.deepEqual(await late.waiting(), nothingWaits);
      });
    }

    test("taken back, the stock is not known any more, and it can be counted anew", async () => {
      const found = await start();
      const { itemId, mine, theirs, rows, both } = found;
      await ok(kind.count(mine, found, itemId, 4));
      await found.inStep(mine, theirs);
      await ok(kind.remove(mine, found, countId(itemId)));
      await found.inStep(mine, theirs);
      await both([null, "unknown"]);
      const signed = async ({ db }) => (await db.first(`select done_by from ${kind.table} where id = ?`, [countId(itemId)])).done_by;
      assert.deepEqual([await signed(mine), await signed(theirs)], [found.owner, found.owner]);
      await ok(kind.count(theirs, found, itemId, 40));
      assert.equal(await signed(theirs), found.worker, "it is of whoever counted it, at once");
      await found.inStep(theirs, mine);
      await both([40, name === "feed" ? "noUsage" : "ok"]);
      assert.deepEqual(
        (await rows()).map((row) => [row.id, Number(row.quantity), row.done_by]),
        [[countId(itemId), 40, found.worker]],
      );
      assert.deepEqual([await signed(mine), await signed(theirs)], [found.worker, found.worker]);
      // A correction of it by somebody else changes nothing of that.
      const opened = await kind.counted(mine, found, itemId);
      await ok(kind.correct(mine, found, { opened, onHand: 38, day: today }));
      await found.inStep(mine, theirs);
      assert.deepEqual(
        (await rows()).map((row) => [Number(row.quantity), row.done_by]),
        [[38, found.worker]],
      );
    });

    test("an app of before reads it as what came in, and what it writes is a purchase", async () => {
      const found = await start();
      const { owner, itemId, mine, rows } = found;
      await ok(kind.count(mine, found, itemId, 40));
      await mine.connect();
      // The columns that version 0.7.0 asks for, and how it adds them up.
      const { rows: before } = await server.query(
        `select sum(case when kind = 'purchase' then quantity else -quantity end)::float8 as stock from public.${kind.table} where ${kind.item} = $1 and deleted_at is null`,
        [itemId],
      );
      assert.equal(before[0].stock, 40);
      const day = kind.table === "feed_movements" ? "recorded_on" : "done_on";
      await done(
        await asUser(server, owner, () =>
          server.query(`insert into public.${kind.table} (id, farm_id, ${kind.item}, kind, quantity, ${day}) values ($1, $2, $3, 'purchase', 5, $4)`, [
            randomUUID(),
            found.farm,
            itemId,
            today,
          ]),
        ),
      );
      assert.deepEqual((await rows()).map((row) => row.counted_after).sort(), [0, null]);
      // Nothing can only be counted: a purchase or a usage of 0 is refused as it was.
      for (const act of ["purchase", "usage"]) {
        await assert.rejects(
          server.query(`insert into public.${kind.table} (id, farm_id, ${kind.item}, kind, quantity, ${day}) values ($1, $2, $3, $4, 0, $5)`, [
            randomUUID(),
            found.farm,
            itemId,
            act,
            today,
          ]),
          /quantity_check/,
        );
      }
    });
  });
}

describe("a stock that is entered with its feed or its supply", () => {
  const values = { unit: "kg", species: null, lowStockDays: 7, notes: null };

  test("with a cost it is one purchase and one cost, without one it is counted, and a cost alone is refused whole", async () => {
    const found = await farmWithPhones(server);
    const { farm, owner } = found;
    const mine = await found.phone(owner);
    const enter = (name, openingStock) =>
      createFeedItem(mine.db, {
        ...values,
        name,
        id: randomUUID(),
        farmId: farm,
        userId: owner,
        openingStock: openingStock && { movementId: randomUUID(), day: today, ...openingStock },
      });
    await assert.rejects(enter("Hay", { quantity: 0, cost: 12000 }), /quantity/);
    await assert.rejects(enter("Hay", { quantity: Number.NaN, cost: 12000 }), /quantity/);
    assert.deepEqual((await readFeedOverview(mine.db, farm, today)).stocks, [], "neither the feed, nor a purchase, nor a cost");
    await ok(enter("Hay", { quantity: 40, cost: 12000 }));
    await ok(enter("Bran", { quantity: 20 }));
    await ok(enter("Salt", { quantity: 0 }));
    await ok(enter("Grain"));
    for (let time = 0; time < 2; time += 1) await mine.connect();
    const other = await found.phone(owner);
    for (const phone of [mine, other]) {
      const overview = await readFeedOverview(phone.db, farm, today);
      assert.deepEqual(
        overview.stocks.map(({ item, stock, state }) => [item.name, stock, state.status]),
        [
          ["Bran", 20, "noUsage"],
          ["Grain", null, "unknown"],
          ["Hay", 40, "noUsage"],
          ["Salt", 0, "empty"],
        ],
      );
      assert.deepEqual([stocksToWarnOf(overview).map((one) => one.item.name), stocksToCount(overview).map((one) => one.item.name)], [["Salt"], ["Grain"]]);
      assert.equal(soonestOut(overview).item.name, "Salt");
      const money = await readMoney(phone.db, farm, allDays);
      assert.deepEqual(
        money.map((line) => [line.kind, line.amount, line.day]),
        [["expense", 12000, today]],
      );
      assert.deepEqual(await readMissing(phone.db, farm, allDays), []);
      assert.deepEqual((await readFeedMovements(phone.db, farm)).map((movement) => [movement.itemName, movement.isCount === true, movement.cost]).sort(), [
        ["Bran", true, null],
        ["Hay", false, 12000],
        ["Salt", true, null],
      ]);
    }
    assert.equal((await serverRows(server, "feed_purchase_costs", `farm_id = '${farm}'`)).length, 1);
  });

  test("a count that is corrected stays one, down to nothing, and becomes a purchase with a cost", async () => {
    const found = await farmWithPhones(server);
    const { farm, owner } = found;
    const mine = await found.phone(owner);
    const itemId = randomUUID();
    await ok(
      createFeedItem(mine.db, {
        ...values,
        name: "Hay",
        id: itemId,
        farmId: farm,
        userId: owner,
        openingStock: { movementId: randomUUID(), quantity: 40, day: today },
      }),
    );
    const id = countId(itemId);
    const correct = async (change) => {
      const { quantity, day, species, notes, cost } = await readFeedMovement(mine.db, farm, id);
      const opened = { quantity, day, species, notes, cost };
      return correctMovement(mine.db, farm, id, { ...opened, ...change, opened });
    };
    await ok(correct({ quantity: 0 }));
    let read = await readFeedMovement(mine.db, farm, id);
    assert.deepEqual([read.quantity, read.isCount], [0, true]);
    await assert.rejects(correct({ quantity: 0, cost: 9000 }), /quantity/);
    await ok(correct({ quantity: 30, cost: 9000 }));
    read = await readFeedMovement(mine.db, farm, id);
    assert.deepEqual([read.quantity, read.isCount, read.cost], [30, undefined, 9000]);
    await mine.connect();
    const [row] = await serverRows(server, "feed_movements", `farm_id = '${farm}'`);
    assert.deepEqual([Number(row.quantity), row.counted_after], [30, null]);
  });

  test("a worker who enters a supply counts it, and one line asks for all that nobody has counted", async () => {
    const found = await farmWithPhones(server);
    const { farm, owner, worker } = found;
    const [theirs, mine] = [await found.phone(worker), await found.phone(owner)];
    const supply = (name, openingStock) => ({
      ...{ id: randomUUID(), farmId: farm, userId: worker, kind: "supply", name, species: null, everyDays: null, firstDueOn: today },
      ...{ unit: "L", lowStock: null, notes: null, openingStock },
    });
    const diesel = supply("Diesel", { recordId: randomUUID(), quantity: 20, day: today });
    for (const one of [diesel, supply("Oil"), supply("Grease")]) await ok(createUpkeepItem(theirs.db, one));
    await found.inStep(theirs, mine);
    for (const phone of [mine, theirs]) {
      const { records, stock } = await readUpkeepEntry(phone.db, farm, diesel.id, today);
      assert.deepEqual([stock, records.map((record) => [record.act, record.quantity, record.isCount])], [20, [["purchase", 20, true]]]);
      const board = await readBoard(phone.db, farm, today);
      assert.deepEqual(
        board.today.map((item) => [item.source, item.items.map(({ name }) => name)]),
        [["count", ["Grease", "Oil"]]],
      );
      assert.equal(countToDo(boardFor(board, "sheep")), 1, "for the whole farm, under every choice of animals");
    }
    assert.deepEqual(await readMissing(mine.db, farm, allDays), []);
  });
});
