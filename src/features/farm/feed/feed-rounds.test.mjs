// The rounds of a farm: what a person keeps of them, what is given in one, and what two
// phones make of it. On a real SQLite, and in the last part with a real Postgres in memory as
// the server. Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";

import { dayAfter } from "../../../lib/calendar-date.ts";
import { claimFor } from "../../../lib/db/account.ts";
import { idOfBoth } from "../../../lib/db/shared-ids.ts";
import { countWaiting } from "../../../lib/sync/local-changes.ts";
import { syncAccount } from "../../../lib/sync/sync.ts";
import {
  addFeedItem,
  addFeedMovement,
  changesFor,
  createFarm,
  join,
  newServer,
  openPhone,
  pagesFor,
  serverRows,
} from "../../../lib/sync/testing/phone-and-server.mjs";
import { correctMovement, countRefusedFeed, readFeedMovements, readFeedOverview, recordMovement, removeMovement, stopFeedItem } from "./feed-records.ts";
import {
  correctRound,
  createRound,
  givePortions,
  readFedOn,
  readFeedRound,
  readFeedRounds,
  readYesterday,
  removeFeedings,
  removeRound,
  timesGiven,
  undoRoundChange,
} from "./feed-rounds.ts";

const awa = "aaaaaaaa-0000-4000-8000-000000000001";
const moussa = "bbbbbbbb-0000-4000-8000-000000000002";
const baobab = "11111111-0000-4000-8000-00000000000a";
const noon = "2026-12-13T12:00:00.000Z";
const today = "2026-12-15";
const yesterday = "2026-12-14";
const ok = { ok: true };

// Awa's phone, with her farm and three kinds of feed in it.
async function phoneWithFeed() {
  const database = await openPhone();
  await claimFor(database, awa);
  await database.run("insert into farms (id, name, owner_id, created_at, updated_at) values (?, ?, ?, ?, ?)", [baobab, "Baobab Farm", awa, noon, noon]);
  await database.run("insert into farm_members (farm_id, user_id, role, created_at, updated_at) values (?, ?, 'owner', ?, ?)", [baobab, awa, noon, noon]);
  const feeds = {};
  for (const [name, pack] of [
    ["Hay", 20],
    ["Grain", 50],
    ["Bran", null],
  ]) {
    feeds[name] = randomUUID();
    await database.run(
      "insert into feed_items (id, farm_id, name, unit, pack_unit, pack_size, low_stock_days, created_at, updated_at) values (?, ?, ?, 'kg', ?, ?, 14, ?, ?)",
      [feeds[name], baobab, name, pack && "bag", pack, noon, noon],
    );
  }
  return { database, ...feeds };
}
const keeps = async (database, lines, values = {}) => {
  const id = randomUUID();
  const round = { id, farmId: baobab, userId: awa, name: "Morning round", species: "sheep", notes: null, lines, at: noon, ...values };
  assert.deepEqual(await createRound(database, round), ok);
  return id;
};
const linesOf = (round) => round.lines.map((line) => `${line.itemName} ${line.quantity}`);
const gives = (database, portions, values = {}) => givePortions(database, { farmId: baobab, userId: awa, day: today, portions, at: noon, ...values });
const portionsOf = (round) => round.lines.map((line) => ({ base: line.id, itemId: line.itemId, quantity: line.quantity, species: round.species }));

describe("a round", () => {
  test("is kept with its feeds in their order, and shown by name", async () => {
    const { database, Hay, Grain, Bran } = await phoneWithFeed();
    await keeps(database, [{ itemId: Bran, quantity: 2 }], { name: "evening round", species: null });
    const id = await keeps(
      database,
      [
        { itemId: Hay, quantity: 23.5 },
        { itemId: Grain, quantity: 6 },
      ],
      { name: "  Morning round ", notes: " Water first " },
    );
    const rounds = await readFeedRounds(database, baobab);
    assert.deepEqual(
      rounds.map((round) => [round.name, round.species, round.notes, linesOf(round), round.refused]),
      [
        ["evening round", null, null, ["Bran 2"], null],
        ["Morning round", "sheep", "Water first", ["Hay 23.5", "Grain 6"], null],
      ],
    );
    assert.deepEqual(rounds[1].lines[0], { id: idOfBoth(id, Hay), itemId: Hay, itemName: "Hay", unit: "kg", pack: { unit: "bag", size: 20 }, quantity: 23.5 });
    assert.deepEqual(await readFeedRound(database, baobab, id), rounds[1]);
    assert.equal(await readFeedRound(database, baobab, randomUUID()), null);
    assert.deepEqual(await countWaiting(database, awa), { waiting: 5, refused: 0 });
  });

  test("leaves out a feed that is not in use, which is there again with the feed", async () => {
    const { database, Hay, Grain } = await phoneWithFeed();
    const id = await keeps(database, [
      { itemId: Hay, quantity: 23 },
      { itemId: Grain, quantity: 6 },
    ]);
    await stopFeedItem(database, baobab, Grain, today);
    const opened = await readFeedRound(database, baobab, id);
    assert.deepEqual(linesOf(opened), ["Hay 23"]);
    // Corrected in the meantime: the line that the form does not show is not taken out.
    assert.deepEqual(await correctRound(database, baobab, id, { ...opened, lines: [{ itemId: Hay, quantity: 25 }], opened }), ok);
    await database.run("update feed_items set stopped_on = null");
    assert.deepEqual(linesOf(await readFeedRound(database, baobab, id)), ["Hay 25", "Grain 6"]);
  });

  test("is refused without a name, without a feed, with a feed twice, or with nothing of one", async () => {
    const { database, Hay } = await phoneWithFeed();
    const line = { itemId: Hay, quantity: 1 };
    for (const values of [
      { name: " " },
      { name: "r".repeat(61) },
      { notes: "n".repeat(1001) },
      { lines: [] },
      { lines: [line, line] },
      { lines: [{ ...line, quantity: 0 }] },
      { lines: [{ ...line, quantity: 1.005 }] },
    ]) {
      await assert.rejects(keeps(database, [line], values), Error, JSON.stringify(values).slice(0, 60));
    }
    assert.deepEqual(await readFeedRounds(database, baobab), []);
    const round = { id: randomUUID(), farmId: baobab, name: "Morning", species: null, notes: null, lines: [line] };
    assert.deepEqual(await createRound(database, { ...round, userId: moussa }), { ok: false, error: "notHere" }, "a phone that is somebody else's");
  });

  test("is corrected: a feed out, another in, their order, and the one that was out in again as the same line", async () => {
    const { database, Hay, Grain, Bran } = await phoneWithFeed();
    const id = await keeps(database, [
      { itemId: Hay, quantity: 23 },
      { itemId: Grain, quantity: 6 },
    ]);
    const correct = async (lines, values = {}) => {
      const opened = await readFeedRound(database, baobab, id);
      assert.deepEqual(await correctRound(database, baobab, id, { ...opened, ...values, lines, opened }), ok);
      return readFeedRound(database, baobab, id);
    };
    const without = await correct(
      [
        { itemId: Bran, quantity: 1 },
        { itemId: Hay, quantity: 25 },
      ],
      { name: "Early round", species: null, notes: "Slowly" },
    );
    assert.deepEqual([without.name, without.species, without.notes, linesOf(without)], ["Early round", null, "Slowly", ["Bran 1", "Hay 25"]]);
    const again = await correct([
      { itemId: Grain, quantity: 7 },
      { itemId: Bran, quantity: 1 },
      { itemId: Hay, quantity: 25 },
    ]);
    assert.deepEqual(linesOf(again), ["Grain 7", "Bran 1", "Hay 25"]);
    assert.equal((await database.all("select id from feed_round_items where round_id = ?", [id])).length, 3);
    assert.deepEqual(await removeRound(database, baobab, id), ok);
    assert.equal(await readFeedRound(database, baobab, id), null);
    assert.deepEqual(await removeRound(database, baobab, id), { ok: false, error: "notHere" });
    assert.deepEqual(await correctRound(database, baobab, id, { ...again }), { ok: false, error: "notHere" });
  });

  test("keeps what someone else did to it while its form was open, and asks when both did the same", async () => {
    const { database, Hay, Grain, Bran } = await phoneWithFeed();
    const id = await keeps(database, [
      { itemId: Hay, quantity: 23 },
      { itemId: Grain, quantity: 6 },
    ]);
    const opened = await readFeedRound(database, baobab, id);
    // Someone gives more hay, takes the grain out and puts bran in.
    assert.deepEqual(
      await correctRound(database, baobab, id, {
        ...opened,
        opened,
        lines: [
          { itemId: Hay, quantity: 30 },
          { itemId: Bran, quantity: 2 },
        ],
      }),
      ok,
    );
    const changed = { ok: false, error: "changed" };
    const lines = (hay, grain) => [{ itemId: Hay, quantity: hay }, ...(grain ? [{ itemId: Grain, quantity: grain }] : [])];
    assert.deepEqual(await correctRound(database, baobab, id, { ...opened, opened, lines: lines(25, 6) }), changed, "another quantity for one line");
    assert.deepEqual(await correctRound(database, baobab, id, { ...opened, opened, lines: lines(23, 9) }), changed, "a line that is out by now");
    assert.deepEqual(
      await correctRound(database, baobab, id, { ...opened, opened, lines: [{ itemId: Grain, quantity: 6 }] }),
      changed,
      "a line that has another quantity by now, taken out",
    );
    assert.deepEqual(linesOf(await readFeedRound(database, baobab, id)), ["Hay 30", "Bran 2"], "nothing was written");
    assert.deepEqual(await correctRound(database, baobab, id, { ...opened, opened, lines: lines(23, 6), notes: "Slowly" }), ok);
    const now = await readFeedRound(database, baobab, id);
    assert.deepEqual([now.notes, linesOf(now)], ["Slowly", ["Hay 30", "Bran 2"]]);
    assert.deepEqual(await correctRound(database, baobab, id, { ...opened, opened, lines: lines(30) }), ok, "the same answer twice is no question");
  });
});

describe("what is given in a round", () => {
  test("is a feeding for each line, all of them or none, by whoever gives it", async () => {
    const { database, Hay, Grain } = await phoneWithFeed();
    const id = await keeps(database, [
      { itemId: Hay, quantity: 23.5 },
      { itemId: Grain, quantity: 6 },
    ]);
    const round = await readFeedRound(database, baobab, id);
    const given = await gives(database, portionsOf(round));
    assert.equal(given.ok, true);
    assert.equal(given.ids.length, 2);
    const fed = await readFedOn(database, baobab, today);
    assert.deepEqual(fed.map((one) => [one.itemName, one.quantity, one.unit, one.species, one.doneBy]).sort(), [
      ["Grain", 6, "kg", "sheep", awa],
      ["Hay", 23.5, "kg", "sheep", awa],
    ]);
    assert.deepEqual(
      (await readFeedOverview(database, baobab, today)).stocks.map((stock) => stock.fedToday),
      [0, 6, 23.5],
    );
    assert.deepEqual(
      timesGiven(
        round.lines.map((line) => line.id),
        fed,
        today,
      ),
      { times: 1, by: awa },
    );
    assert.deepEqual(
      timesGiven(
        round.lines.map((line) => line.id),
        fed,
        yesterday,
      ),
      { times: 0, by: null },
    );

    // Something in it cannot be: nothing of it is written.
    const before = (await readFeedMovements(database, baobab)).length;
    await assert.rejects(gives(database, [...portionsOf(round), { base: randomUUID(), itemId: Hay, quantity: 0, species: null }]));
    assert.deepEqual(await gives(database, [...portionsOf(round), { base: randomUUID(), itemId: randomUUID(), quantity: 1, species: null }]), {
      ok: false,
      error: "notHere",
    });
    assert.deepEqual(await gives(database, portionsOf(round), { userId: moussa }), { ok: false, error: "notHere" });
    await assert.rejects(gives(database, []));
    await assert.rejects(gives(database, portionsOf(round), { day: "2026-02-30" }));
    assert.equal((await readFeedMovements(database, baobab)).length, before);
  });

  test("can be given a second time that day, on another day, and again after it was taken back", async () => {
    const { database, Hay, Grain } = await phoneWithFeed();
    const id = await keeps(database, [
      { itemId: Hay, quantity: 20 },
      { itemId: Grain, quantity: 5 },
    ]);
    const portions = portionsOf(await readFeedRound(database, baobab, id));
    const bases = portions.map((portion) => portion.base);
    const first = await gives(database, portions);
    const second = await gives(database, [portions[0]]);
    await gives(database, portions, { day: yesterday });
    const fed = async () => readFedOn(database, baobab, today);
    assert.deepEqual([(await fed()).length, timesGiven(bases, await fed(), today).times], [3, 2]);
    assert.deepEqual(timesGiven(bases, await fed(), today).short, { complete: 1, given: 2, of: 2 }, "the second time had the hay alone");
    assert.equal((await readFedOn(database, baobab, yesterday)).length, 2);
    assert.deepEqual(await removeFeedings(database, baobab, first.ids), ok);
    assert.deepEqual([(await fed()).length, timesGiven(bases, await fed(), today).times], [1, 1]);
    const third = await gives(database, portions);
    assert.equal(new Set([...first.ids, ...second.ids, ...third.ids]).size, 5, "a feeding that was taken back is not brought back");
    assert.equal(timesGiven(bases, await fed(), today).times, 2);
    assert.deepEqual(await removeFeedings(database, baobab, first.ids), ok, "taken back already");
  });

  test("is over once all of it was given, together or one after the other, and never by one feed alone", async () => {
    const { database, Hay, Grain, Bran } = await phoneWithFeed();
    const id = await keeps(database, [
      { itemId: Hay, quantity: 10 },
      { itemId: Grain, quantity: 5 },
    ]);
    const [hay, grain] = portionsOf(await readFeedRound(database, baobab, id));
    const bases = async () => portionsOf(await readFeedRound(database, baobab, id)).map((portion) => portion.base);
    const given = async (day = today) => timesGiven(await bases(), await readFedOn(database, baobab, day), day);
    assert.deepEqual(await given(), { times: 0, by: null });
    // A feeding of the same feed that is of no round says nothing of it.
    await recordMovement(database, {
      ...{ id: randomUUID(), farmId: baobab, userId: awa, itemId: Hay, kind: "usage", quantity: 10, day: today, species: null, notes: null },
      at: "2026-12-15T06:00:00.000Z",
    });
    assert.deepEqual(await given(), { times: 0, by: null });
    const first = await gives(database, [hay]);
    assert.deepEqual(await given(), { times: 1, by: awa, short: { complete: 0, given: 1, of: 2 } });
    const second = await gives(database, [grain]);
    assert.deepEqual(await given(), { times: 1, by: awa }, "the rest came later: now it was all given");
    // A feed that the round has only since then was not given.
    const opened = await readFeedRound(database, baobab, id);
    const lines = [...opened.lines.map((line) => ({ id: line.id, itemId: line.itemId, quantity: line.quantity })), { id: null, itemId: Bran, quantity: 1 }];
    assert.deepEqual(await correctRound(database, baobab, id, { ...opened, opened, lines }), ok);
    assert.deepEqual((await given()).short, { complete: 0, given: 2, of: 3 });
    // Taken back, it is as before; and yesterday knows nothing of today.
    assert.deepEqual(await removeFeedings(database, baobab, second.ids), ok);
    assert.deepEqual((await given()).short, { complete: 0, given: 1, of: 3 });
    assert.deepEqual(await removeFeedings(database, baobab, first.ids), ok);
    assert.deepEqual(
      [await given(), await given(yesterday)],
      [
        { times: 0, by: null },
        { times: 0, by: null },
      ],
    );
  });

  test("is asked about on the day that was chosen: 10 kg yesterday are not 10 kg today", async () => {
    const { database, Hay } = await phoneWithFeed();
    const id = await keeps(database, [{ itemId: Hay, quantity: 10 }]);
    const portions = portionsOf(await readFeedRound(database, baobab, id));
    const says = async (day) => {
      const fed = await readFedOn(database, baobab, day);
      return [
        timesGiven(
          portions.map((portion) => portion.base),
          fed,
          day,
        ).times,
        fed.reduce((sum, one) => sum + one.quantity, 0),
      ];
    };
    const late = await gives(database, portions, { day: yesterday });
    assert.deepEqual(
      [await says(yesterday), await says(today)],
      [
        [1, 10],
        [0, 0],
      ],
    );
    // On purpose once more, for the same day, and that one taken back.
    const again = await gives(database, portions, { day: yesterday });
    assert.notDeepEqual(again.ids, late.ids);
    assert.deepEqual(
      [await says(yesterday), await says(today)],
      [
        [2, 20],
        [0, 0],
      ],
    );
    assert.deepEqual(await removeFeedings(database, baobab, again.ids), ok);
    assert.deepEqual(await says(yesterday), [1, 10]);
  });

  test("yesterday is given again as it was, but for a feed that is not in use", async () => {
    const { database, Hay, Grain, Bran } = await phoneWithFeed();
    const feeds = [];
    for (const [itemId, quantity, species, day, kind] of [
      [Hay, 23, "sheep", yesterday, "usage"],
      [Hay, 20, null, yesterday, "usage"],
      [Bran, 2, null, yesterday, "usage"],
      [Grain, 4, "sheep", dayAfter(today, -2), "usage"],
      [Grain, 500, null, yesterday, "purchase"],
      [Hay, 1, null, today, "usage"],
    ]) {
      const id = randomUUID();
      feeds.push(id);
      const at = `2026-12-15T08:00:0${feeds.length}.000Z`;
      assert.deepEqual(await recordMovement(database, { id, farmId: baobab, userId: awa, itemId, kind, quantity, day, species, notes: "Wet", at }), ok);
    }
    await stopFeedItem(database, baobab, Bran, today);
    const portions = await readYesterday(database, baobab, today);
    assert.deepEqual(portions, [
      { base: feeds[0], itemId: Hay, itemName: "Hay", unit: "kg", pack: { unit: "bag", size: 20 }, quantity: 23, species: "sheep" },
      { base: feeds[1], itemId: Hay, itemName: "Hay", unit: "kg", pack: { unit: "bag", size: 20 }, quantity: 20, species: null },
    ]);
    assert.equal((await gives(database, portions)).ok, true);
    const fed = await readFedOn(database, baobab, today);
    assert.deepEqual(fed.map((one) => [one.itemName, one.quantity, one.species]).sort(), [
      ["Hay", 1, null],
      ["Hay", 20, null],
      ["Hay", 23, "sheep"],
    ]);
    assert.deepEqual(
      timesGiven(
        portions.map((portion) => portion.base),
        fed,
        today,
      ),
      { times: 1, by: awa },
    );
    assert.equal(
      (await readFeedMovements(database, baobab)).filter((movement) => movement.day === today && movement.notes).length,
      1,
      "what was noted beside it was about yesterday",
    );
  });

  test("yesterday that had a round is that round again, and each of its times by itself", async () => {
    const { database, Hay, Grain } = await phoneWithFeed();
    const id = await keeps(database, [
      { itemId: Hay, quantity: 20 },
      { itemId: Grain, quantity: 5 },
    ]);
    const round = portionsOf(await readFeedRound(database, baobab, id));
    await gives(database, round, { day: yesterday, at: "2026-12-14T07:00:00.000Z" });
    const evening = await gives(database, [round[0]], { day: yesterday, at: "2026-12-14T18:00:00.000Z" });
    const portions = await readYesterday(database, baobab, today);
    assert.deepEqual(
      portions.map((portion) => [portion.itemName, portion.base]).sort(),
      [
        ["Hay", round[0].base],
        ["Grain", round[1].base],
        ["Hay", evening.ids[0]],
      ].sort(),
    );
    const bases = portions.map((portion) => portion.base);
    assert.equal(timesGiven(bases, await readFedOn(database, baobab, today), today).times, 0);
    await gives(database, round);
    assert.equal(timesGiven(bases, await readFedOn(database, baobab, today), today).times, 1, "the round of this morning is what yesterday had");
  });

  test("is shown as the farm has it, where a correction of this phone was refused", async () => {
    const { database, Hay } = await phoneWithFeed();
    const id = randomUUID();
    const write = (values) =>
      database.run(
        `insert into feed_movements (${Object.keys(values).join(", ")}) values (${Object.keys(values)
          .map(() => "?")
          .join(", ")})`,
        Object.values(values),
      );
    const row = {
      farm_id: baobab,
      feed_item_id: Hay,
      kind: "usage",
      recorded_on: today,
      created_at: noon,
      local_state: "refused",
      local_error: '{"code":"conflict"}',
      local_revision: 1,
    };
    await write({ ...row, id, quantity: 60, updated_at: noon, done_by: moussa, local_changes: '{"quantity":23}' });
    await write({ ...row, id: randomUUID(), quantity: 9, updated_at: null, done_by: awa });
    assert.deepEqual(
      (await readFedOn(database, baobab, today)).map((one) => [one.id, one.quantity, one.doneBy]),
      [[id, 23, moussa]],
    );
    assert.equal(await countRefusedFeed(database, baobab), 2);
  });
});

describe("a round on two phones", () => {
  let server;
  let [owner, worker, farm, hay, grain] = [];
  before(async () => {
    server = await newServer();
  });
  after(async () => {
    await server.close();
  });
  beforeEach(async () => {
    [owner, worker] = [randomUUID(), randomUUID()];
    await server.query("insert into auth.users (id) values ($1), ($2)", [owner, worker]);
    farm = await createFarm(server, owner, "Baobab");
    await join(server, owner, farm, worker, "Moussa");
    hay = await addFeedItem(server, owner, farm, { name: "Hay" });
    grain = await addFeedItem(server, owner, farm, { name: "Grain" });
    await addFeedMovement(server, owner, farm, hay, { kind: "purchase", quantity: 1000, recorded_on: "2026-12-01" });
  });
  const phoneOf = async (user) => {
    const db = await openPhone();
    const send = changesFor(server, user);
    const sync = (sendChange = send) => syncAccount(db, { sendChange, fetchPage: pagesFor(server, user) }, user);
    const connect = async () => assert.deepEqual(await sync(), ok);
    await connect();
    return {
      user,
      db,
      send,
      sync,
      connect,
      waiting: () => countWaiting(db, user),
      fed: () => readFedOn(db, farm, today),
      round: (id) => readFeedRound(db, farm, id),
    };
  };
  const clear = { waiting: 0, refused: 0 };
  const rows = (table) => serverRows(server, table, `farm_id = '${farm}' and deleted_at is null`);
  const newRound = async (
    phone,
    lines = [
      { itemId: hay, quantity: 23 },
      { itemId: grain, quantity: 6 },
    ],
  ) => {
    const id = randomUUID();
    assert.deepEqual(await createRound(phone.db, { id, farmId: farm, userId: phone.user, name: "Morning", species: "sheep", notes: null, lines }), ok);
    return id;
  };
  const giveRound = async (phone, id, change = {}) => {
    const portions = portionsOf(await phone.round(id)).map((portion) => ({ ...portion, quantity: change[portion.itemId] ?? portion.quantity }));
    const given = await givePortions(phone.db, { farmId: farm, userId: phone.user, day: today, portions });
    assert.equal(given.ok, true);
    return given.ids;
  };
  // Both phones have all of it, and each the same as the server.
  const converge = async (...phones) => {
    for (const phone of [...phones, ...phones]) await phone.connect();
    const said = (await rows("feed_movements"))
      .filter((row) => row.kind === "usage")
      .map((row) => [row.id, row.quantity, row.done_by])
      .sort();
    for (const phone of phones) {
      assert.deepEqual(await phone.waiting(), clear);
      assert.deepEqual((await phone.fed()).map((one) => [one.id, one.quantity, one.doneBy]).sort(), said);
    }
    return said;
  };
  // The server takes what is sent, and its answer never arrives.
  const loseReply = async (phone, table) => {
    let lost = 0;
    const result = await phone.sync(async (request) => {
      const answer = await phone.send(request);
      if (request.table !== table || request.action === "read") return answer;
      lost += 1;
      return { ok: false, error: "offline" };
    });
    assert.deepEqual([lost, result], [1, { ok: false, error: "offline" }]);
  };

  test("a worker keeps one without a connection, and the owner has it with its lines", async () => {
    const [a, b] = [await phoneOf(owner), await phoneOf(worker)];
    const id = await newRound(b);
    await b.connect();
    await a.connect();
    assert.deepEqual(await a.round(id), await b.round(id));
    assert.deepEqual(linesOf(await a.round(id)), ["Hay 23", "Grain 6"]);
    assert.deepEqual(await b.waiting(), clear);
    assert.equal((await rows("feed_purchase_costs")).length, 0);
  });

  for (const ownerFirst of [true, false]) {
    test(`given by both without a connection it was given once (${ownerFirst ? "owner" : "worker"} first)`, async () => {
      const [a, b] = [await phoneOf(owner), await phoneOf(worker)];
      const id = await newRound(a);
      await a.connect();
      await b.connect();
      await giveRound(a, id);
      await giveRound(b, id);
      const [first, last] = ownerFirst ? [a, b] : [b, a];
      await first.connect();
      await last.connect();
      const said = await converge(a, b);
      assert.deepEqual(
        said.map(([, quantity, by]) => [quantity, by]).sort(),
        [
          [23, first.user],
          [6, first.user],
        ].sort(),
      );
      assert.equal((await readFeedOverview(b.db, farm, today)).stocks.find((stock) => stock.item.id === hay).stock, 977);
      // A second time that day, said by one of them, is a second time.
      await giveRound(b, id);
      assert.equal((await converge(a, b)).length, 4);
    });

    test(`one gives the round and the other the same as yesterday: it was given once (${ownerFirst ? "owner" : "worker"} first)`, async () => {
      const [a, b] = [await phoneOf(owner), await phoneOf(worker)];
      const id = await newRound(a);
      const portions = portionsOf(await a.round(id));
      assert.equal((await givePortions(a.db, { farmId: farm, userId: owner, day: yesterday, portions })).ok, true);
      await a.connect();
      await b.connect();
      await giveRound(a, id);
      assert.equal((await givePortions(b.db, { farmId: farm, userId: worker, day: today, portions: await readYesterday(b.db, farm, today) })).ok, true);
      const [first, last] = ownerFirst ? [a, b] : [b, a];
      await first.connect();
      await last.connect();
      for (const phone of [a, b]) await phone.connect();
      for (const phone of [a, b]) {
        assert.deepEqual(await phone.waiting(), clear);
        assert.deepEqual((await phone.fed()).map((one) => [one.itemName, one.quantity, one.doneBy]).sort(), [
          ["Grain", 6, first.user],
          ["Hay", 23, first.user],
        ]);
      }
    });

    test(`another quantity for the same round is for a person to settle (${ownerFirst ? "owner" : "worker"} first)`, async () => {
      const [a, b] = [await phoneOf(owner), await phoneOf(worker)];
      const id = await newRound(a);
      await a.connect();
      await b.connect();
      await giveRound(a, id, { [hay]: 25 });
      await giveRound(b, id, { [hay]: 30 });
      const [first, last] = ownerFirst ? [a, b] : [b, a];
      await first.connect();
      await last.connect();
      await last.connect();
      const farms = (await rows("feed_movements")).find((row) => row.kind === "usage" && row.feed_item_id === hay);
      assert.deepEqual([farms.quantity, farms.done_by], [ownerFirst ? 25 : 30, first.user], "nobody's word is written over by who comes last");
      assert.deepEqual(await last.waiting(), { waiting: 0, refused: 1 });
      const asked = (await readFeedMovements(last.db, farm)).find((movement) => movement.refused);
      assert.deepEqual([asked.id, asked.quantity, asked.refused.isNew], [farms.id, ownerFirst ? 30 : 25, false]);
      assert.equal((await last.fed()).find((one) => one.itemId === hay).quantity, farms.quantity, "the day shows what the farm has");
      // They decide on theirs.
      assert.deepEqual(await correctMovement(last.db, farm, asked.id, { ...asked, quantity: 28 }), ok);
      const said = await converge(a, b);
      assert.deepEqual(said.map(([, quantity]) => quantity).sort(), [28, 6]);
    });

    test(`the same feed put in a round by both is one line (${ownerFirst ? "owner" : "worker"} first)`, async () => {
      const [a, b] = [await phoneOf(owner), await phoneOf(worker)];
      const id = await newRound(a, [{ itemId: hay, quantity: 23 }]);
      await a.connect();
      await b.connect();
      for (const [phone, place] of [
        [a, 1],
        [b, 0],
      ]) {
        const opened = await phone.round(id);
        const lines = [{ itemId: hay, quantity: 23 }].toSpliced(place, 0, { itemId: grain, quantity: 6 });
        assert.deepEqual(await correctRound(phone.db, farm, id, { ...opened, opened, lines }), ok);
      }
      const [first, last] = ownerFirst ? [a, b] : [b, a];
      for (const phone of [first, last, first, last]) await phone.connect();
      assert.equal((await rows("feed_round_items")).length, 2);
      for (const phone of [a, b]) {
        assert.deepEqual(await phone.waiting(), clear, "the order of a list is no question");
        assert.deepEqual(linesOf(await phone.round(id)).sort(), ["Grain 6", "Hay 23"]);
      }
      assert.deepEqual(linesOf(await a.round(id)), linesOf(await b.round(id)));
    });
  }

  test("two quantities for one new line are for a person to settle", async () => {
    const [a, b] = [await phoneOf(owner), await phoneOf(worker)];
    const id = await newRound(a, [{ itemId: hay, quantity: 23 }]);
    await a.connect();
    await b.connect();
    for (const [phone, quantity] of [
      [a, 6],
      [b, 8],
    ]) {
      const opened = await phone.round(id);
      assert.deepEqual(await correctRound(phone.db, farm, id, { ...opened, opened, lines: [...opened.lines, { itemId: grain, quantity }] }), ok);
      await phone.connect();
    }
    assert.equal((await rows("feed_round_items")).find((row) => row.feed_item_id === grain).quantity, 6);
    assert.deepEqual(await b.waiting(), { waiting: 0, refused: 1 });
    const asked = await b.round(id);
    assert.deepEqual(asked.refused, { isNew: false, removal: false });
    assert.equal(await countRefusedFeed(b.db, farm), 1);
    assert.equal(await undoRoundChange(b.db, id), true);
    assert.deepEqual(linesOf(await b.round(id)), ["Hay 23", "Grain 6"]);
    await b.connect();
    assert.deepEqual(await b.waiting(), clear);
  });

  test("a round whose answer was lost was given once, also when the other phone gave it too", async () => {
    const [a, b] = [await phoneOf(owner), await phoneOf(worker)];
    const id = await newRound(a);
    await a.connect();
    await b.connect();
    await giveRound(b, id);
    await loseReply(b, "feed_movements");
    await giveRound(a, id);
    await a.connect();
    assert.equal((await converge(b, a)).length, 2);
    // The one whose answer was lost, corrected before the next try: that word goes on.
    const [{ id: mine }] = await b.fed();
    const typed = (await readFeedMovements(b.db, farm)).find((movement) => movement.id === mine);
    assert.deepEqual(await correctMovement(b.db, farm, mine, { ...typed, quantity: 9 }), ok);
    assert.ok((await converge(b, a)).some(([, quantity]) => quantity === 9));
  });

  test("one that both gave is still there when one of them takes theirs back before it was sent", async () => {
    for (const undoFirst of [true, false]) {
      const [a, b] = [await phoneOf(owner), await phoneOf(worker)];
      const id = await newRound(a, [{ itemId: hay, quantity: 23 }]);
      await a.connect();
      await b.connect();
      await giveRound(a, id);
      assert.deepEqual(await removeFeedings(b.db, farm, await giveRound(b, id)), ok);
      for (const phone of undoFirst ? [b, a] : [a, b]) await phone.connect();
      const said = await converge(a, b);
      assert.deepEqual(
        said.map(([, quantity, by]) => [quantity, by]),
        [[23, owner]],
        `taken back ${undoFirst ? "first" : "last"}`,
      );
      await removeMovement(a.db, farm, said[0][0]);
      assert.deepEqual(await converge(a, b), []);
    }
  });

  test("yesterday given again by both is given once", async () => {
    await addFeedMovement(server, owner, farm, hay, { quantity: 21, recorded_on: yesterday });
    const [a, b] = [await phoneOf(owner), await phoneOf(worker)];
    for (const phone of [a, b]) {
      const portions = await readYesterday(phone.db, farm, today);
      assert.equal((await givePortions(phone.db, { farmId: farm, userId: phone.user, day: today, portions })).ok, true);
    }
    for (const phone of [b, a, b]) await phone.connect();
    assert.deepEqual(
      (await readFedOn(a.db, farm, today)).map((one) => [one.quantity, one.doneBy]),
      [[21, worker]],
    );
    assert.deepEqual(await readFedOn(b.db, farm, today), await readFedOn(a.db, farm, today));
  });

  test("a round removed by one while the other corrects it is gone, and nothing is asked", async () => {
    const [a, b] = [await phoneOf(owner), await phoneOf(worker)];
    const id = await newRound(a);
    await a.connect();
    await b.connect();
    assert.deepEqual(await removeRound(a.db, farm, id), ok);
    const opened = await b.round(id);
    assert.deepEqual(await correctRound(b.db, farm, id, { ...opened, opened, notes: "Slowly", lines: opened.lines.slice(0, 1) }), ok);
    for (const phone of [a, b, a, b]) await phone.connect();
    for (const phone of [a, b]) {
      assert.deepEqual(await phone.waiting(), clear);
      assert.deepEqual(await readFeedRounds(phone.db, farm), []);
    }
  });

  test("both remove it, and it is one decision", async () => {
    const [a, b] = [await phoneOf(owner), await phoneOf(worker)];
    const id = await newRound(a);
    await a.connect();
    await b.connect();
    for (const phone of [a, b]) assert.deepEqual(await removeRound(phone.db, farm, id), ok);
    for (const phone of [a, b, a]) await phone.connect();
    for (const phone of [a, b]) assert.deepEqual(await phone.waiting(), clear);
  });

  test("the pack of a feed is one decision: two people who change it are asked", async () => {
    const { correctFeedItem, readFeedItem } = await import("./feed-records.ts");
    const [a, b] = [await phoneOf(owner), await phoneOf(worker)];
    const pack = async (phone, wanted) => {
      const opened = await readFeedItem(phone.db, farm, hay);
      assert.deepEqual(await correctFeedItem(phone.db, farm, hay, { ...opened, pack: wanted, opened }), ok);
    };
    await pack(a, { unit: "bag", size: 50 });
    for (const phone of [a, b]) await phone.connect();
    // One bag holds 40 now, says one. The other: it does not come in bags any more.
    await pack(a, { unit: "bag", size: 40 });
    await pack(b, null);
    for (const phone of [a, b]) await phone.connect();
    const [row] = (await rows("feed_items")).filter((item) => item.id === hay);
    assert.deepEqual([row.pack_unit, row.pack_size], ["bag", 40]);
    assert.deepEqual(await b.waiting(), { waiting: 0, refused: 1 });
    // The other way round the server is never sent a size without a word.
    await pack(b, { unit: "bale", size: 12 });
    for (const phone of [b, a, b]) await phone.connect();
    assert.deepEqual(await a.waiting(), clear);
    assert.deepEqual((await readFeedItem(a.db, farm, hay)).pack, { unit: "bale", size: 12 });
    // Another word on one phone and another size on the other never make a pack that nobody meant.
    await pack(a, { unit: "bag", size: 12 });
    await pack(b, { unit: "bale", size: 15 });
    for (const phone of [a, b, a]) await phone.connect();
    assert.deepEqual((await readFeedItem(a.db, farm, hay)).pack, { unit: "bag", size: 12 });
    assert.deepEqual(await b.waiting(), { waiting: 0, refused: 1 });
  });
});
