// Checks that what somebody counted of a stock stays what they saw, whatever is noted after that
// for the time before it: use that was known, that another phone sends late, or that somebody
// notes days after. What is left is the last count and what came after it, by when it happened
// and not by when the farm heard of it. For the feed and for the supplies, on the phones of an
// owner and a worker, and in what the server tells the farm.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { asUser } from "../../../../supabase/tests/server-database.mjs";
import { countId } from "../../../lib/db/shared-ids.ts";
import { farmWithPhones, fails, nothingWaits, ok } from "../../../lib/sync/testing/farm-with-phones.mjs";
import { done, newServer, serverRows } from "../../../lib/sync/testing/phone-and-server.mjs";
import { reminderItems } from "../../notifications/reminder-items.ts";
import { countToDo, readBoard } from "../../tasks/task-records.ts";
import { kindsOn, toldBy, today } from "./testing/counted-stocks.mjs";

let server;
before(async () => {
  server = await newServer();
});
after(() => server.close());

const at = (hour, day = today) => `${day}T${hour}:00.000Z`;

for (const name of ["feed", "supply"]) {
  describe(`a count of a ${name} stays what somebody saw`, () => {
    const start = async () => {
      const kind = kindsOn(server)[name];
      const farm = await farmWithPhones(server);
      const itemId = await kind.add(farm);
      const [mine, theirs] = [await farm.phone(farm.owner), await farm.phone(farm.worker)];
      const rows = async (where = "deleted_at is null") => serverRows(server, kind.table, `${kind.item} = '${itemId}' and ${where}`);
      // How much was counted, and what is left.
      const seen = async (phone) => [(await kind.counted(phone, farm, itemId))?.onHand, (await kind.stands(phone, farm, itemId))[0]];
      const everywhere = async (expected, note) => {
        for (const phone of [mine, theirs]) assert.deepEqual(await seen(phone), expected, note);
      };
      const told = (day = today) => toldBy(server, farm, day);
      const use = (phone, quantity, day = today, more = {}) => kind.move(phone, farm, itemId, "usage", quantity, day, more);
      const buy = (phone, quantity, day = today, more = {}) => kind.move(phone, farm, itemId, "purchase", quantity, day, more);
      const count = (phone, onHand, day = today, more = {}) => kind.count(phone, farm, itemId, onHand, day, more);
      const quiet = async () => {
        for (const phone of [mine, theirs]) assert.deepEqual(await phone.waiting(), nothingWaits);
      };
      return { ...farm, kind, itemId, mine, theirs, rows, seen, everywhere, told, use, buy, count, quiet };
    };
    const notEmpty = async (found) =>
      assert.deepEqual(
        (await found.told()).filter((line) => line.includes("empty")),
        [],
        "nobody is told that it is out",
      );

    for (const order of ["known before the count", "noted without a connection, and sent after the count", "noted days after, for a day before the count"]) {
      test(`also with use of the day before that was ${order}`, async () => {
        const found = await start();
        const { mine, theirs, inStep, use, count, everywhere } = found;
        const useYesterday = () => ok(use(theirs, 40, "2026-12-14"));
        if (!order.startsWith("noted days")) await useYesterday();
        if (order.startsWith("known")) await inStep(theirs, mine);
        await ok(count(mine, 40));
        if (order.startsWith("noted days")) {
          await inStep(mine, theirs);
          await everywhere([40, 40]);
          await useYesterday();
          assert.deepEqual(await found.seen(theirs), [40, 40], "at once, on the phone that notes it");
        }
        await inStep(mine, theirs);
        await everywhere([40, 40]);
        await notEmpty(found);
        await found.quiet();
        // The use is in the history all the same, and it says how long what is left lasts.
        for (const phone of [mine, theirs]) {
          assert.deepEqual((await found.kind.history(phone, found, found.itemId)).sort(), [
            ["count", 40, today],
            ["usage", 40, "2026-12-14"],
          ]);
          const board = await readBoard(phone.db, found.farm, today);
          assert.deepEqual(
            reminderItems(board).filter((item) => item.state === "empty"),
            [],
          );
        }
        // The rows of one farm say the same whatever the order was.
        assert.deepEqual(
          (await found.told()).filter((line) => line.startsWith("feed")),
          name === "feed" ? ["feed low pressing"] : [],
        );
      });
    }

    for (const first of ["owner", "worker"]) {
      test(`of one day, what was used before it and after it is told apart by when it was used (${first} syncs first)`, async () => {
        const found = await start();
        const { mine, theirs, inStep, use, count, everywhere } = found;
        // The worker has no connection all day.
        await ok(use(theirs, 3, today, { at: at("08:00") }));
        await ok(count(mine, 20.5, today, { at: at("12:00") }));
        await ok(use(theirs, 16, today, { at: at("18:00") }));
        await inStep(...(first === "owner" ? [mine, theirs] : [theirs, mine]));
        await everywhere([20.5, 4.5]);
        await found.quiet();
        assert.deepEqual((await found.kind.counted(mine, found, found.itemId)).countedAfter, 3);
      });
    }

    test("of one day, one after the other on one phone, and on two that know of each other", async () => {
      const found = await start();
      const { mine, theirs, inStep, use, count, everywhere } = found;
      await ok(use(mine, 3));
      await ok(count(mine, 20.5));
      await ok(use(mine, 16));
      assert.deepEqual(await found.seen(mine), [20.5, 4.5]);
      await inStep(mine, theirs);
      await everywhere([20.5, 4.5]);
      await ok(use(theirs, 1.5));
      await inStep(theirs, mine);
      await everywhere([20.5, 3]);
    });

    test("when a clock runs ahead, what is noted by somebody who knows of the count still comes after it", async () => {
      const found = await start();
      const { mine, theirs, inStep, use, count, everywhere } = found;
      await ok(count(mine, 20, today, { at: at("12:30") }));
      await inStep(mine, theirs);
      await ok(use(theirs, 5, today, { at: at("12:05") }));
      await inStep(theirs, mine);
      await everywhere([20, 15]);
    });

    test("when earlier or later use is corrected, or its day", async () => {
      const found = await start();
      const { kind, mine, theirs, inStep, use, count, everywhere, rows } = found;
      await ok(use(theirs, 30, "2026-12-10"));
      await ok(count(mine, 50, "2026-12-12"));
      await ok(use(theirs, 6, "2026-12-14"));
      await inStep(mine, theirs);
      await everywhere([50, 44]);
      const [early, late] = (await rows("kind = 'usage'")).sort((one, other) => Number(other.quantity) - Number(one.quantity)).map((row) => row.id);
      // How much was used before it was counted changes nothing of what was there.
      await ok(kind.change(mine, found, early, { quantity: 45 }));
      await inStep(mine, theirs);
      await everywhere([50, 44]);
      // What was used since does.
      await ok(kind.change(theirs, found, late, { quantity: 10 }));
      await inStep(theirs, mine);
      await everywhere([50, 40]);
      // It was of a day before the count after all, and then of one after it.
      await ok(kind.change(theirs, found, late, { day: "2026-12-11" }));
      await inStep(theirs, mine);
      await everywhere([50, 50]);
      await ok(kind.change(mine, found, early, { day: "2026-12-13" }));
      await inStep(mine, theirs);
      await everywhere([50, 5]);
      await found.quiet();
    });

    test("when use from before it, or since, is taken back", async () => {
      const found = await start();
      const { kind, mine, theirs, inStep, use, count, everywhere, rows } = found;
      await ok(use(theirs, 8, "2026-12-13"));
      await inStep(theirs, mine);
      await ok(count(mine, 20, "2026-12-14"));
      await ok(use(mine, 5));
      await inStep(mine, theirs);
      await everywhere([20, 15]);
      const [early, late] = (await rows("kind = 'usage'")).sort((one, other) => Number(other.quantity) - Number(one.quantity)).map((row) => row.id);
      await ok(kind.remove(theirs, found, early));
      await inStep(theirs, mine);
      await everywhere([20, 15]);
      await ok(kind.remove(mine, found, late));
      await inStep(mine, theirs);
      await everywhere([20, 20]);
      await found.quiet();
    });

    test("when a purchase from before it is noted after it: what was counted had it already", async () => {
      const found = await start();
      const { mine, theirs, inStep, buy, use, count, everywhere } = found;
      await ok(count(mine, 40));
      await ok(buy(theirs, 100, "2026-12-13"));
      await ok(use(theirs, 60, "2026-12-14"));
      await inStep(theirs, mine);
      await everywhere([40, 40]);
      // One since is added, once.
      await ok(buy(theirs, 10));
      await inStep(theirs, mine);
      await everywhere([40, 50]);
      await inStep(mine, theirs);
      await everywhere([40, 50]);
      await notEmpty(found);
    });

    test("and nothing at all stays nothing: it is out, whatever was used before", async () => {
      const found = await start();
      const { kind, itemId, mine, theirs, inStep, use, count, everywhere } = found;
      await ok(count(mine, 0));
      await ok(use(theirs, 40, "2026-12-14"));
      await inStep(mine, theirs);
      await everywhere([0, 0]);
      for (const phone of [mine, theirs]) assert.equal((await kind.stands(phone, found, itemId))[1], "empty");
      assert.deepEqual(await found.told(), [`${name} empty pressing`], "there was some once, and somebody has seen that it is gone");
    });

    test("what is used up after it is told of at once, and what was used before it wakes nobody", async () => {
      const found = await start();
      const { farm, itemId, mine, theirs, inStep, use, count, everywhere } = found;
      const urgent = async () =>
        (await server.query("select urgent from private.farm_changes where farm_id = $1 and subject = $2 order by id", [farm, itemId])).rows.map(
          (row) => row.urgent,
        );
      await ok(count(mine, 12));
      await inStep(mine, theirs);
      await ok(use(theirs, 12, "2026-12-14"));
      await inStep(theirs, mine);
      await everywhere([12, 12]);
      assert.equal((await urgent()).includes(true), false);
      await ok(use(theirs, 12));
      await inStep(theirs, mine);
      await everywhere([12, 0]);
      assert.equal((await urgent()).at(-1), true, "it is the use of today that made it urgent");
      assert.deepEqual(await found.told(), [`${name} empty pressing`]);
    });

    test("the last count is the one that holds, and the one before it when that is taken back", async () => {
      const found = await start();
      const { kind, mine, theirs, inStep, use, buy, count, itemId } = found;
      const left = async (expected, note) => {
        for (const phone of [mine, theirs]) assert.equal((await kind.stands(phone, found, itemId))[0], expected, note);
      };
      await ok(count(mine, 50, "2026-12-08"));
      await ok(use(mine, 5, "2026-12-09"));
      await inStep(mine, theirs);
      await left(45);
      // It is counted once more, on a day of its own. The form of a first count that somebody still has open is another matter.
      await fails(count(theirs, 10), "known");
      const again = "4e3d0000-0000-4000-8000-0000000000aa";
      await ok(count(theirs, 30, "2026-12-12", { id: again }));
      await inStep(theirs, mine);
      await left(30, "what is missing since the books is nobody's use");
      // Between the two counts, noted late: the second one was after it.
      await ok(use(mine, 7, "2026-12-10"));
      await ok(buy(mine, 90, "2026-12-11"));
      await ok(use(mine, 4, "2026-12-13"));
      await inStep(mine, theirs);
      await left(26);
      assert.equal((await kind.counted(mine, found, itemId)).onHand, 50, "the first one still says what was seen then");
      assert.equal((await kind.noted(theirs, found, again)).onHand, 30);
      await ok(kind.remove(mine, found, again));
      await inStep(mine, theirs);
      await left(50 - 5 - 7 + 90 - 4);
      await found.quiet();
    });

    test("sent twice, as its answer was lost, it is one count, with what came in between", async () => {
      const found = await start();
      const { kind, mine, theirs, inStep, use, count, everywhere, rows } = found;
      await ok(use(theirs, 40, "2026-12-14"));
      await theirs.connect();
      await ok(count(mine, 40));
      // The farm has it, and this phone never heard so.
      await mine.db.run("create temp table kept as select * from " + kind.table);
      await mine.connect();
      const [row] = await rows("kind = 'purchase'");
      await mine.db.inOneTransaction(async (transaction) => {
        await transaction.run(`update ${kind.table} set updated_at = null, local_state = 'pending', local_revision = 7 where id = ?`, [row.id]);
      });
      await inStep(mine, theirs);
      await everywhere([40, 40]);
      assert.equal((await rows("kind = 'purchase'")).length, 1);
      await found.quiet();
    });

    for (const first of ["owner", "worker"]) {
      test(`two who saw the same at two moments of a day have counted once, and it holds since the later one (${first} first)`, async () => {
        const found = await start();
        const { mine, theirs, inStep, use, count, everywhere, rows } = found;
        await ok(count(mine, 40, today, { at: at("08:00") }));
        // The worker used some in between, bought or found as much, and saw 40 as well.
        await ok(use(theirs, 5, today, { at: at("11:00") }));
        await ok(count(theirs, 40, today, { at: at("14:00") }));
        await ok(use(theirs, 6, today, { at: at("17:00") }));
        await inStep(...(first === "owner" ? [mine, theirs] : [theirs, mine]));
        await inStep(mine, theirs);
        await everywhere([40, 34]);
        assert.equal((await rows("kind = 'purchase'")).length, 1);
        await found.quiet();
      });
    }

    test("a correction of it is of what was seen, and what was used before comes late all the same", async () => {
      const found = await start();
      const { kind, mine, theirs, inStep, use, count, everywhere, itemId } = found;
      await ok(count(mine, 40));
      await inStep(mine, theirs);
      const opened = await kind.counted(mine, found, itemId);
      await ok(use(theirs, 25, "2026-12-14"));
      await ok(kind.correct(mine, found, { opened, onHand: 45, day: today }));
      await inStep(theirs, mine);
      await everywhere([45, 45]);
      await found.quiet();
      // Nobody asks about it: how much was used before is no word on what was there.
      const board = await readBoard(mine.db, found.farm, today);
      assert.equal(board.today.filter((item) => item.source === "count").length, 0);
      assert.equal(countToDo(board) >= 0, true);
      assert.equal((await kind.counted(theirs, found, itemId)).id, countId(itemId));
    });

    // What a stock says of the entries that somebody has to place.
    const standing = async (found) => {
      const said = [];
      for (const phone of [found.mine, found.theirs]) {
        const one = await found.kind.of(phone, found, found.itemId);
        said.push([one.stock, one.unplaced ?? 0, (await found.kind.stands(phone, found, found.itemId))[1]]);
      }
      assert.deepEqual(said[0], said[1], "both phones say the same");
      return said[0];
    };

    for (const answer of ["before", "after"]) {
      test(`where nobody knows whether use of that day was before it or after it, the count stands until somebody says: ${answer}`, async () => {
        const found = await start();
        const { kind, itemId, mine, theirs, inStep, use, count, everywhere, rows } = found;
        await ok(count(mine, 40));
        // Remembered a day later, on a phone that has not heard of the count.
        await ok(use(theirs, 40, today, { order: "unknown" }));
        await inStep(mine, theirs);
        const stands = name === "feed" ? "low" : "ok";
        assert.deepEqual(await standing(found), [40, 1, stands]);
        await notEmpty(found);
        const [{ id }] = await rows("kind = 'usage'");
        assert.equal((await kind.noted(mine, found, id)).place, "unknown");
        await ok(kind.change(mine, found, id, { order: answer }));
        assert.equal((await kind.noted(mine, found, id)).place, answer, "at once");
        await inStep(mine, theirs);
        await everywhere([40, answer === "before" ? 40 : 0]);
        assert.deepEqual(await standing(found), answer === "before" ? [40, 0, stands] : [0, 0, "empty"]);
        assert.deepEqual(
          (await found.told()).filter((line) => line.includes("empty")),
          answer === "before" ? [] : [`${name} empty pressing`],
        );
        assert.equal((await kind.counted(theirs, found, itemId)).onHand, 40);
        await found.quiet();
      });
    }

    test("nothing was there, and nobody knows whether what was bought that day came before that or after it: it is no alarm", async () => {
      const found = await start();
      const { kind, mine, theirs, inStep, buy, count, rows } = found;
      await ok(count(mine, 0));
      await inStep(mine, theirs);
      assert.deepEqual(await standing(found), [0, 0, "empty"]);
      await ok(buy(theirs, 17.5, today, { order: "unknown" }));
      await inStep(theirs, mine);
      assert.deepEqual(await standing(found), [0, 1, "toPlace"]);
      assert.deepEqual(await found.told(), [], "it may well not be out");
      const board = await readBoard(mine.db, found.farm, today);
      assert.deepEqual([reminderItems(board), board.today.map((item) => item.source)], [[], []]);
      const [{ id }] = await rows("quantity = 17.5");
      await ok(kind.change(theirs, found, id, { order: "after" }));
      await inStep(theirs, mine);
      assert.deepEqual((await standing(found)).slice(0, 2), [17.5, 0]);
      await ok(kind.change(mine, found, id, { order: "before" }));
      await inStep(mine, theirs);
      assert.deepEqual(await standing(found), [0, 0, "empty"]);
      assert.deepEqual(await found.told(), [`${name} empty pressing`], "somebody bought some, and it was gone when it was counted");
    });

    test("what was used before the count, and noted in the evening by somebody who had not heard of it, is put right in its entry", async () => {
      const found = await start();
      const { kind, mine, theirs, inStep, use, count, everywhere, rows } = found;
      await ok(count(mine, 40, today, { at: at("12:00") }));
      await ok(use(theirs, 10, today, { at: at("18:00") }));
      await inStep(mine, theirs);
      await everywhere([40, 30]);
      const [{ id }] = await rows("kind = 'usage'");
      for (const [phone, order, left] of [
        [theirs, "before", 40],
        [mine, "after", 30],
      ]) {
        await ok(kind.change(phone, found, id, { order }));
        assert.equal((await kind.noted(phone, found, id)).place, order);
        await inStep(phone, phone === mine ? theirs : mine);
        await everywhere([40, left]);
      }
      assert.equal((await rows("kind = 'usage'")).length, 1);
      await found.quiet();
    });

    test("a form that was opened before the farm had answered saves what it says, and not over what somebody else has said", async () => {
      const found = await start();
      const { kind, mine, theirs, inStep, use, count, everywhere, rows, itemId } = found;
      await ok(count(mine, 40, today, { at: at("12:00") }));
      await ok(use(mine, 10, today, { at: at("18:00") }));
      const [{ id }] = await mine.db.all(`select id from ${kind.table} where kind = 'usage'`);
      for (const [change, left] of [
        [{ order: "before" }, 40],
        [{ order: "after" }, 30],
        [{ day: "2026-12-14" }, 40],
      ]) {
        const opened = await kind.noted(mine, found, id);
        // The farm writes the moment in its own way, and it is the same one.
        await inStep(mine, theirs);
        await ok(kind.change(mine, found, id, change, opened));
        await inStep(mine, theirs);
        await everywhere([40, left]);
      }
      const counted = await kind.counted(mine, found, itemId);
      await ok(kind.correct(mine, found, { opened: counted, onHand: 42, day: "2026-12-16" }));
      const again = await kind.counted(mine, found, itemId);
      await inStep(mine, theirs);
      await ok(kind.correct(mine, found, { opened: again, onHand: 42, day: today }));
      await inStep(mine, theirs);
      await everywhere([42, 42]);

      // What the other phone has said since is not written over.
      const opened = await kind.noted(mine, found, id);
      await ok(kind.change(theirs, found, id, { day: today, order: "after" }));
      await inStep(theirs, mine);
      await fails(kind.change(mine, found, id, { day: "2026-12-13" }, opened), "changed");
      await everywhere([42, 32]);
      assert.equal((await rows("kind = 'usage'")).length, 1);
      await found.quiet();
    });

    test("two who each say otherwise when it was are asked, and nothing is written over", async () => {
      const found = await start();
      const { kind, mine, theirs, inStep, use, count, rows } = found;
      await ok(count(mine, 40));
      await ok(use(theirs, 10, today, { order: "unknown" }));
      await inStep(mine, theirs);
      const [{ id }] = await rows("kind = 'usage'");
      await ok(kind.change(mine, found, id, { order: "before" }));
      await ok(kind.change(theirs, found, id, { order: "after" }));
      await inStep(mine, theirs);
      assert.deepEqual([await mine.waiting(), await theirs.waiting()], [nothingWaits, { waiting: 0, refused: 1 }]);
      for (const phone of [mine, theirs]) assert.equal((await kind.of(phone, found, found.itemId)).stock, 40, "the farm goes by the one that it has");
      await kind.giveUp(theirs, id);
      await inStep(theirs, mine);
      await found.quiet();
      // The same answer from both is one.
      await ok(kind.change(mine, found, id, { order: "after" }));
      await ok(kind.change(theirs, found, id, { order: "after" }));
      await inStep(mine, theirs);
      await found.quiet();
      assert.deepEqual((await standing(found)).slice(0, 2), [30, 0]);
    });

    test("a count for a day that has passed is of its end, whenever something of that day is noted", async () => {
      const found = await start();
      const { mine, theirs, inStep, use, buy, count, everywhere } = found;
      await ok(use(theirs, 4, "2026-12-14"));
      await inStep(theirs, mine);
      await ok(count(mine, 20, "2026-12-14", { order: "unknown" }));
      await inStep(mine, theirs);
      await everywhere([20, 20]);
      await ok(use(theirs, 3, "2026-12-14"));
      await ok(buy(theirs, 9, "2026-12-14", { order: "unknown" }));
      await ok(use(theirs, 2));
      await inStep(theirs, mine);
      await everywhere([20, 18]);
      assert.equal((await standing(found))[1], 0, "there is nothing to ask");
    });

    // What an app of before this writes: it knows neither what was seen, nor a moment.
    const older = async (found, sql, values) => done(await asUser(server, found.owner, () => server.query(sql, values)));

    test("an app of before corrects the quantity or the day of what it takes for a purchase: so much more was there, and that day", async () => {
      const found = await start();
      const { kind, itemId, mine, theirs, inStep, use, count, rows } = found;
      await ok(use(theirs, 30, "2026-12-13"));
      await inStep(theirs, mine);
      await ok(count(mine, 50, "2026-12-14"));
      await inStep(mine, theirs);
      const [row] = await rows("kind = 'purchase'");
      assert.deepEqual([Number(row.quantity), Number(row.on_hand)], [80, 50], "it adds up to what is left there");
      await older(found, `update public.${kind.table} set quantity = 85 where id = $1`, [row.id]);
      await inStep(mine, theirs);
      for (const phone of [mine, theirs]) assert.equal((await kind.counted(phone, found, itemId)).onHand, 55);
      await older(found, `update public.${kind.table} set ${kind.day} = '2026-12-12' where id = $1`, [row.id]);
      await inStep(mine, theirs);
      for (const phone of [mine, theirs]) {
        const { onHand, day } = await kind.counted(phone, found, itemId);
        assert.deepEqual([onHand, day, (await kind.stands(phone, found, itemId))[0]], [55, "2026-12-12", 25], "the 30 of the day after came off it");
      }
      const [moved] = await rows("kind = 'purchase'");
      assert.deepEqual([Number(moved.quantity), Number(moved.on_hand), moved.happened_at], [55, 55, null]);
    });

    test("an app of before notes use, purchases and what they cost beside it", async () => {
      const found = await start();
      const { kind, farm, owner, itemId, mine, theirs, inStep, use, count, rows } = found;
      await ok(count(mine, 40));
      await inStep(mine, theirs);
      const add = (act, quantity, day) =>
        older(
          found,
          `insert into public.${kind.table} (id, farm_id, ${kind.item}, kind, quantity, ${kind.day}) values (gen_random_uuid(), $1, $2, $3, $4, $5) returning id`,
          [farm, itemId, act, quantity, day],
        );
      // Of the days before it nothing changes, and of those after it all of it does.
      await add("usage", 25, "2026-12-14");
      await add("purchase", 60, "2026-12-13");
      await add("usage", 4, "2026-12-16");
      await add("purchase", 9, "2026-12-16");
      await inStep(mine, theirs);
      assert.deepEqual((await standing(found)).slice(0, 2), [45, 0]);
      // Of the day itself it does not say when, and the farm hears of it long after.
      await add("usage", 5, today);
      await inStep(mine, theirs);
      assert.deepEqual((await standing(found)).slice(0, 2), [45, 1]);
      // With a cost, which it can give to nothing but a purchase, it was bought: for everybody.
      const [row] = await rows("counted_after is not null");
      if (name === "feed")
        await older(found, "insert into public.feed_purchase_costs (movement_id, farm_id, total_cost) values ($1, $2, 9000)", [row.id, farm]);
      else {
        await older(
          found,
          "insert into public.finance_entries (id, farm_id, kind, category, amount, upkeep_record_id) values ($1, $2, 'expense', 'fuel', 9000, $1)",
          [row.id, farm],
        );
      }
      await inStep(mine, theirs);
      assert.equal((await rows("(counted_after is not null or on_hand is not null)")).length, 0);
      for (const phone of [mine, theirs]) {
        assert.deepEqual([(await kind.noted(phone, found, row.id)).isCount, (await kind.of(phone, found, itemId)).unplaced ?? 0], [undefined, 0]);
        assert.equal((await kind.stands(phone, found, itemId))[0], 40 - 25 + 60 - 4 + 9 - 5, "all that was bought, less all that was used");
      }
      assert.equal(owner, found.owner);
      await ok(use(mine, 1));
      await inStep(mine, theirs);
      assert.equal((await kind.stands(theirs, found, itemId))[0], 74);
    });

    test("noted by an app of before that counted, where use of the days before leaves open what was seen, it is counted again", async () => {
      const found = await start();
      const { kind, farm, itemId, mine, theirs, inStep, use, count, rows } = found;
      await ok(use(theirs, 30, "2026-12-10"));
      await theirs.connect();
      await older(
        found,
        `insert into public.${kind.table} (id, farm_id, ${kind.item}, kind, quantity, counted_after, ${kind.day}) values ($1, $2, $3, 'purchase', 40, 0, $4)`,
        [countId(itemId), farm, itemId, "2026-12-14"],
      );
      await inStep(mine, theirs);
      assert.deepEqual((await standing(found)).slice(0, 3), [null, 0, "unknown"], "40 were there, or 10: nobody claims to know");
      const counted = await kind.counted(mine, found, itemId);
      assert.deepEqual([counted.isCount, counted.onHand], [true, null]);
      assert.deepEqual(await found.told(), []);
      const board = await readBoard(mine.db, farm, today);
      assert.deepEqual(
        board.today.map((item) => [item.source, item.items.map((one) => one.id)]),
        [["count", [itemId]]],
      );
      // Somebody who was there says what they saw, or it is counted once more.
      await ok(kind.correct(mine, found, { opened: counted, onHand: 12, day: "2026-12-14" }));
      await inStep(mine, theirs);
      assert.deepEqual((await standing(found)).slice(0, 2), [12, 0]);
      await ok(count(theirs, 11, today, { id: "4e3d0000-0000-4000-8000-0000000000" + (name === "feed" ? "f1" : "f2") }));
      await inStep(theirs, mine);
      assert.deepEqual((await standing(found)).slice(0, 2), [11, 0]);
      assert.equal((await rows("counted_after is not null")).length, 2);
      await found.quiet();
    });
  });
}
