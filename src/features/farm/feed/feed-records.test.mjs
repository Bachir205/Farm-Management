// Checks what the screens read and write about the feed of a farm, on a real
// SQLite (Node's own): the stock of each kind of feed from its purchases and
// its feedings, the daily usage and the days left, what the feed cost this
// month, and the forms. The last part has a real Postgres in memory as the
// server, with an owner's phone and a worker's.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { userA, userB } from "../../../../supabase/tests/server-database.mjs";
import { dayAfter } from "../../../lib/calendar-date.ts";
import { claimFor } from "../../../lib/db/account.ts";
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
  setFeedCost,
} from "../../../lib/sync/testing/phone-and-server.mjs";
import { largestQuantity, quantityAsTyped, quantityFrom, quantityToType, toHundredths } from "./feed-quantities.ts";
import {
  correctFeedItem,
  correctMovement,
  countedStocks,
  countRefusedFeed,
  createFeedItem,
  hasFeedItems,
  inSpecies,
  monthlyCostOf,
  movementsFor,
  readFeedItem,
  readFeedItems,
  readFeedMovement,
  readFeedMovements,
  readFeedOverview,
  readLastGiven,
  readLastPrices,
  recordMovement,
  removeFeedItem,
  removeMovement,
  resumeFeedItem,
  soonestOut,
  stockStateOf,
  stopFeedItem,
  stocksFor,
  stoppedFor,
  undoFeedItemChange,
  undoMovementChange,
} from "./feed-records.ts";

const awa = "aaaaaaaa-0000-4000-8000-000000000001";
const baobab = "11111111-0000-4000-8000-00000000000a";
const niayes = "22222222-0000-4000-8000-00000000000b";
const noon = "2026-12-13T12:00:00.000Z";
const today = "2026-12-15";

let made = 0;
const nextId = () => `feed0000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;

// The feeds that were given today, under one choice of species.
const fedTodayOf = (overview, filter) => [...stocksFor(overview, filter), ...stoppedFor(overview, filter)].filter((stock) => stock.fedToday > 0);

// A phone that is Awa's, with her two farms.
async function phoneWithFarm() {
  const database = await openPhone();
  await claimFor(database, awa);
  for (const [id, name] of [
    [baobab, "Baobab Farm"],
    [niayes, "Ferme des Niayes"],
  ]) {
    await database.run("insert into farms (id, name, owner_id, created_at, updated_at) values (?, ?, ?, ?, ?)", [id, name, awa, noon, noon]);
    await database.run("insert into farm_members (farm_id, user_id, role, created_at, updated_at) values (?, ?, 'owner', ?, ?)", [id, awa, noon, noon]);
  }
  return database;
}

// Rows as the server gave them, written straight into the phone's tables.
const insert = (database, table, row) => {
  const columns = Object.keys(row);
  return database
    .run(`insert into ${table} (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`, Object.values(row))
    .then(() => row.id ?? row.movement_id);
};
const itemFromServer = (database, values) =>
  insert(database, "feed_items", {
    id: nextId(),
    farm_id: baobab,
    name: `Feed ${made}`,
    unit: "kg",
    species: null,
    low_stock_days: 14,
    created_at: noon,
    updated_at: noon,
    ...values,
  });
const movementFromServer = (database, itemId, values) =>
  insert(database, "feed_movements", {
    id: nextId(),
    farm_id: baobab,
    feed_item_id: itemId,
    kind: "usage",
    quantity: 1,
    recorded_on: today,
    created_at: noon,
    updated_at: noon,
    ...values,
  });
const costFromServer = (database, movementId, totalCost, values = {}) =>
  insert(database, "feed_purchase_costs", { movement_id: movementId, farm_id: baobab, total_cost: totalCost, created_at: noon, updated_at: noon, ...values });
const sheepFromServer = (database, values) =>
  insert(database, "sheep", {
    id: nextId(),
    farm_id: baobab,
    tag_number: `T${made}`,
    sex: "female",
    status: "alive",
    created_at: noon,
    updated_at: noon,
    ...values,
  });

// A stock in a few words: "Hay 420 kg, 46 per day, low, 9 days left, out on 2026-12-24".
const inWords = (stock) =>
  [
    `${stock.item.name} ${stock.stock ?? "?"} ${stock.item.unit}`,
    stock.perDay === null ? "no usage" : `${stock.perDay} per day`,
    stock.state.status,
    stock.state.daysLeft === null ? "" : `${stock.state.daysLeft} days left`,
    stock.state.runsOutOn === null ? "" : `out on ${stock.state.runsOutOn}`,
  ]
    .filter(Boolean)
    .join(", ");

describe("a quantity as it is typed", () => {
  test("keeps digits and one decimal sign, six digits and two decimals at most", () => {
    assert.equal(quantityAsTyped("23"), "23");
    assert.equal(quantityAsTyped("23,5"), "23,5");
    assert.equal(quantityAsTyped("23.50"), "23.50");
    assert.equal(quantityAsTyped("23.5.7"), "23.57");
    assert.equal(quantityAsTyped("1234567"), "123456");
    assert.equal(quantityAsTyped("12.345"), "12.34");
    assert.equal(quantityAsTyped(",5"), "0,5");
    assert.equal(quantityAsTyped("2a3 kg"), "23");
  });

  test("is read whatever the decimal sign, and refused when it is not one", () => {
    assert.equal(quantityFrom("23"), 23);
    assert.equal(quantityFrom("23,5"), 23.5);
    assert.equal(quantityFrom("23.25"), 23.25);
    assert.equal(quantityFrom("0.5"), 0.5);
    assert.equal(quantityFrom(" 7 "), 7);
    assert.equal(quantityFrom(""), null);
    assert.equal(quantityFrom("0"), null);
    assert.equal(quantityFrom("0.00"), null);
    assert.equal(quantityFrom("12.345"), null);
    assert.equal(quantityFrom("1234567"), null);
    assert.equal(quantityFrom("abc"), null);
  });

  test("goes back into the field with the sign of the language, and sums stay at hundredths", () => {
    assert.equal(quantityToType(23.5, ","), "23,5");
    assert.equal(quantityToType(300, "."), "300");
    assert.equal(toHundredths(0.1 + 0.2), 0.3);
    assert.equal(toHundredths(1 / 3), 0.33);
  });
});

describe("where a stock stands", () => {
  test("is empty with nothing left, whatever the usage", () => {
    assert.deepEqual(stockStateOf(0, 5, 14, today), { status: "empty", daysLeft: null, runsOutOn: null, fill: 0 });
    assert.deepEqual(stockStateOf(-3, null, 14, today), { status: "empty", daysLeft: null, runsOutOn: null, fill: 0 });
  });

  test("says nothing of the days left without a usage", () => {
    assert.deepEqual(stockStateOf(420, null, 14, today), { status: "noUsage", daysLeft: null, runsOutOn: null, fill: null });
    assert.deepEqual(stockStateOf(420, 0, 14, today), { status: "noUsage", daysLeft: null, runsOutOn: null, fill: null });
  });

  test("counts whole days, and warns from the item's own number of days down", () => {
    assert.deepEqual(stockStateOf(420, 46, 14, today), { status: "low", daysLeft: 9, runsOutOn: "2026-12-24", fill: 9 / 56 });
    assert.deepEqual(stockStateOf(300, 12.5, 14, today), { status: "ok", daysLeft: 24, runsOutOn: "2027-01-08", fill: 24 / 56 });
    assert.equal(stockStateOf(14, 1, 14, today).status, "low", "the warning itself");
    assert.equal(stockStateOf(15, 1, 14, today).status, "ok", "one day more");
    assert.equal(stockStateOf(5, 10, 14, today).daysLeft, 0, "less than a day's usage");
    assert.equal(stockStateOf(12, 0.2, 14, today).daysLeft, 60);
  });

  test("counts the days from what was used and in how many days, never from a usage a day that was rounded", () => {
    // 30.2 in 30 days is 1.00666... a day: rounded to 1.01 it would make 14 days of these 15.
    assert.equal(stockStateOf(15.1, { used: 30.2, days: 30 }, 14, today).daysLeft, 15);
    assert.equal(stockStateOf(15.1, { used: 30.2, days: 30 }, 14, today).status, "ok");
    assert.equal(stockStateOf(15.09, { used: 30.2, days: 30 }, 14, today).status, "low", "a hundredth less is a day less");
    // The other way: 0.1 in 30 days, rounded to nothing, was a feed that nobody uses.
    assert.equal(stockStateOf(0.04, { used: 0.1, days: 30 }, 14, today).daysLeft, 12);
    assert.equal(stockStateOf(0.04, { used: 0.1, days: 30 }, 14, today).status, "low");
    // Numbers a computer cannot write exactly.
    for (const [used, days, wanted] of [
      [0.3, 3, 7],
      [1.1, 11, 14],
      [2.3, 23, 90],
      [4.35, 29, 14],
    ]) {
      const stock = Math.round(((used * 100) / days) * wanted) / 100;
      assert.equal(stockStateOf(stock, { used, days }, 14, today).daysLeft, wanted, `${stock} at ${used} in ${days} days`);
    }
  });

  test("lasts as long as the heavier of two usages says", () => {
    const usages = [
      { used: 48, days: 51 },
      { used: 48, days: 48 },
    ];
    assert.equal(stockStateOf(20, usages, 14, today).daysLeft, 20);
    assert.equal(stockStateOf(20, usages.toReversed(), 14, today).daysLeft, 20);
    assert.equal(stockStateOf(20, [], 14, today).status, "noUsage");
  });

  test("fills the bar up to four times the warning", () => {
    assert.equal(stockStateOf(56, 1, 14, today).fill, 1);
    assert.equal(stockStateOf(200, 1, 14, today).fill, 1);
    assert.equal(stockStateOf(28, 1, 14, today).fill, 0.5);
    assert.equal(stockStateOf(7, 1, 7, today).fill, 0.25);
  });
});

describe("the feed as the Feed screen shows it", () => {
  test("has each item by name with what is left: the purchases minus the feedings, to a hundredth", async () => {
    const database = await phoneWithFarm();
    const hay = await itemFromServer(database, { name: "Hay" });
    const blocks = await itemFromServer(database, { name: "mineral blocks", unit: "blocks" });
    const concentrate = await itemFromServer(database, { name: "Concentrate", species: "sheep" });
    await movementFromServer(database, hay, { kind: "purchase", quantity: 500, recorded_on: "2026-11-20" });
    await movementFromServer(database, hay, { kind: "purchase", quantity: 0.1, recorded_on: "2026-12-01" });
    await movementFromServer(database, hay, { quantity: 46.05, recorded_on: "2026-12-14" });
    await movementFromServer(database, hay, { quantity: 46.05, recorded_on: "2026-12-15" });
    await movementFromServer(database, blocks, { kind: "purchase", quantity: 12, recorded_on: "2026-12-10" });
    // A movement of another farm's item, and one that was removed, count for nothing.
    await movementFromServer(database, concentrate, { kind: "purchase", quantity: 300, recorded_on: "2026-12-02", deleted_at: noon });
    const theirs = await insert(database, "feed_items", {
      id: nextId(),
      farm_id: niayes,
      name: "Hay",
      unit: "kg",
      low_stock_days: 14,
      created_at: noon,
      updated_at: noon,
    });
    await movementFromServer(database, theirs, { kind: "purchase", quantity: 1000, farm_id: niayes });

    const overview = await readFeedOverview(database, baobab, today);

    assert.deepEqual(overview.stocks.map(inWords), [
      // Its one purchase was removed: nobody knows of any.
      "Concentrate ? kg, no usage, unknown",
      "Hay 408 kg, 46.05 per day, low, 8 days left, out on 2026-12-23",
      "mineral blocks 12 blocks, no usage, noUsage",
    ]);
    assert.deepEqual(overview.stocks[1].item, {
      id: hay,
      name: "Hay",
      unit: "kg",
      species: null,
      pack: null,
      lowStockDays: 14,
      notes: null,
      stoppedOn: null,
      refused: null,
    });
    assert.deepEqual(
      overview.stocks.map((stock) => stock.fedToday),
      [0, 46.05, 0],
    );
    assert.equal(overview.livingSheep, 0);
  });

  test("counts the daily usage over the last thirty days, the last ones more than the others, or since the first feeding", async () => {
    const database = await phoneWithFarm();
    const hay = await itemFromServer(database, { name: "Hay" });
    await movementFromServer(database, hay, { kind: "purchase", quantity: 1000, recorded_on: "2026-01-01" });
    // Three days of feeding, the first of them the day before yesterday: 60 over 3 days.
    await movementFromServer(database, hay, { quantity: 10, recorded_on: "2026-12-13" });
    await movementFromServer(database, hay, { quantity: 20, recorded_on: "2026-12-14" });
    await movementFromServer(database, hay, { quantity: 30, recorded_on: "2026-12-15" });
    assert.equal((await readFeedOverview(database, baobab, today)).stocks[0].perDay, 20);

    // A feeding from before the window: the usage is then counted over the whole window. Each day of
    // the last seven counts three times: 180 in 30 + 14 + 7 days.
    await movementFromServer(database, hay, { quantity: 300, recorded_on: "2026-10-01" });
    assert.equal((await readFeedOverview(database, baobab, today)).stocks[0].perDay, 3.53);

    // The first day of the window counts, the day before it does not.
    await movementFromServer(database, hay, { quantity: 30, recorded_on: "2026-11-16" });
    assert.equal((await readFeedOverview(database, baobab, today)).stocks[0].perDay, 4.12, "210 in 51 days");
    await movementFromServer(database, hay, { quantity: 300, recorded_on: "2026-11-15" });
    assert.equal((await readFeedOverview(database, baobab, today)).stocks[0].perDay, 4.12);

    // A feeding noted for after today (a phone whose clock is ahead) is not counted yet.
    await movementFromServer(database, hay, { quantity: 300, recorded_on: "2026-12-16" });
    assert.equal((await readFeedOverview(database, baobab, today)).stocks[0].perDay, 4.12);
  });

  // By the feedings: [from how many days ago, to how many, how much a day]. The server has the same (migrations.test.mjs).
  for (const [what, stock, feedings, perDay, daysLeft] of [
    ["the same every day, once today's is given", 200, [[40, 0, 10]], 10, 20],
    ["and before it is given: the day is not over", 200, [[40, 1, 10]], 10, 20],
    [
      "a part of today's feed changes nothing yet",
      200,
      [
        [40, 1, 10],
        [0, 0, 5],
      ],
      10,
      20,
    ],
    [
      "twice as much for a week counts three times",
      240,
      [
        [40, 7, 10],
        [6, 0, 20],
      ],
      14.12,
      17,
    ],
    [
      "half as much for a week, after some sheep were sold",
      240,
      [
        [40, 7, 20],
        [6, 0, 10],
      ],
      16.25,
      14,
    ],
    ["on the first day, what was given on it", 100, [[0, 0, 10]], 10, 10],
    ["on the second morning, what was given on the first", 90, [[1, 1, 10]], 10, 9],
    [
      "a block now and then",
      5,
      [
        [20, 20, 1],
        [0, 0, 1],
      ],
      0.1,
      52,
    ],
    ["nothing for a month says nothing", 5, [[31, 31, 1]], null, null],
  ]) {
    test(`a stock lasts by what is given: ${what}`, async () => {
      const database = await phoneWithFarm();
      const hay = await itemFromServer(database, { name: "Hay" });
      let given = 0;
      for (const [from, to, quantity] of feedings) {
        for (let ago = from; ago >= to; ago -= 1) {
          await movementFromServer(database, hay, { quantity, recorded_on: dayAfter(today, -ago) });
          given += quantity;
        }
      }
      await movementFromServer(database, hay, { kind: "purchase", quantity: stock + given, recorded_on: "2026-10-01" });
      const [found] = (await readFeedOverview(database, baobab, today)).stocks;
      assert.deepEqual([found.stock, found.perDay, found.state.daysLeft], [stock, perDay, daysLeft]);
    });
  }

  test("what is left never lasts longer in the course of a day", async () => {
    const database = await phoneWithFarm();
    const hay = await itemFromServer(database, { name: "Hay" });
    await movementFromServer(database, hay, { kind: "purchase", quantity: 700, recorded_on: "2026-11-01" });
    for (let ago = 35; ago >= 1; ago -= 1) await movementFromServer(database, hay, { quantity: 10, recorded_on: dayAfter(today, -ago) });
    const left = async () => (await readFeedOverview(database, baobab, today)).stocks[0].state.daysLeft;
    const seen = [await left()];
    for (const quantity of [2, 3, 5, 4]) {
      await movementFromServer(database, hay, { quantity, recorded_on: today });
      seen.push(await left());
    }
    assert.deepEqual(seen, [35, 34, 34, 34, 32], "ten are given, then four more than usual");
  });

  test("a stock that lasts exactly one day more than its warning is not said to be low", async () => {
    const database = await phoneWithFarm();
    const hay = await itemFromServer(database, { name: "Hay" });
    // Of the last thirty days 60.4 count for 51: 1.184... a day, which rounded to 1.18 or to 1.19 would give another day.
    await movementFromServer(database, hay, { kind: "purchase", quantity: 47.97, recorded_on: "2026-11-01" });
    await movementFromServer(database, hay, { quantity: 15.1, recorded_on: "2026-11-16" });
    await movementFromServer(database, hay, { quantity: 15.1, recorded_on: today });
    const stockNow = async () => inWords((await readFeedOverview(database, baobab, today)).stocks[0]);
    assert.equal(await stockNow(), "Hay 17.77 kg, 1.18 per day, ok, 15 days left, out on 2026-12-30");
    await movementFromServer(database, hay, { quantity: 0.01, recorded_on: "2026-10-01" });
    assert.equal(await stockNow(), "Hay 17.76 kg, 1.18 per day, low, 14 days left, out on 2026-12-29", "a hundredth less is a day less");
  });

  test("what the server refused of a purchase or a feeding changes nothing of what is left: the farm's version counts", async () => {
    const database = await phoneWithFarm();
    const hay = await itemFromServer(database, { name: "Hay" });
    const refused = { local_state: "refused", local_error: '{"code":"conflict"}', local_revision: 1 };
    await movementFromServer(database, hay, { kind: "purchase", quantity: 100, recorded_on: "2026-12-01" });
    const stocks = async () => (await readFeedOverview(database, baobab, today)).stocks.map(inWords);
    // Never taken by the farm.
    await movementFromServer(database, hay, { quantity: 90, recorded_on: today, updated_at: null, ...refused });
    assert.deepEqual(await stocks(), ["Hay 100 kg, no usage, noUsage"]);
    // Corrected here to another quantity and another day.
    await movementFromServer(database, hay, {
      quantity: 60,
      recorded_on: today,
      ...refused,
      local_changes: '{"quantity":4,"recorded_on":"2026-12-14"}',
    });
    assert.deepEqual(await stocks(), ["Hay 96 kg, 4 per day, ok, 24 days left, out on 2027-01-08"]);
    // Removed here: the farm keeps it.
    await movementFromServer(database, hay, { quantity: 6, recorded_on: today, deleted_at: noon, ...refused, local_changes: '{"deleted_at":null}' });
    assert.deepEqual(await stocks(), ["Hay 90 kg, 5 per day, ok, 18 days left, out on 2027-01-02"]);
    assert.equal((await readFeedOverview(database, baobab, today)).stocks[0].fedToday, 6);
    // What only waits to be sent counts at once.
    await movementFromServer(database, hay, { quantity: 30, recorded_on: today, updated_at: null, local_state: "pending", local_revision: 1 });
    assert.deepEqual(await stocks(), ["Hay 60 kg, 20 per day, low, 3 days left, out on 2026-12-18"]);
  });

  test("a feed whose correction was refused is warned of as the farm has it", async () => {
    const database = await phoneWithFarm();
    const refused = { local_state: "refused", local_error: '{"code":"conflict"}', local_revision: 1 };
    // Seven days of hay are left: the farm warns from 14 days down, this phone says 3.
    const hay = await itemFromServer(database, { name: "Straw", low_stock_days: 3, ...refused, local_changes: '{"name":"Hay","low_stock_days":14}' });
    await movementFromServer(database, hay, { kind: "purchase", quantity: 80, recorded_on: "2026-12-01" });
    await movementFromServer(database, hay, { quantity: 10, recorded_on: today });
    // One that this phone alone put away, and one that the farm deleted.
    const bran = await itemFromServer(database, { name: "Bran", stopped_on: today, ...refused, local_changes: '{"stopped_on":null}' });
    await movementFromServer(database, bran, { kind: "purchase", quantity: 0, counted_after: 0, on_hand: 0, recorded_on: "2026-12-01" });
    await itemFromServer(database, { name: "Grain", notes: "By hand", ...refused, local_changes: `{"notes":null,"deleted_at":"${noon}"}` });
    const overview = await readFeedOverview(database, baobab, today);
    assert.deepEqual(countedStocks(overview).map(inWords), ["Bran 0 kg, no usage, empty", "Hay 70 kg, 10 per day, low, 7 days left, out on 2026-12-22"]);
    assert.equal(overview.stocks.find((stock) => stock.item.id === hay).state.status, "ok", "the screen shows it as this phone has it, to be settled");
    assert.equal(soonestOut(overview)?.item.name, "Bran");
  });

  test("a feeding on the first day it is counted from stands for one day", async () => {
    const database = await phoneWithFarm();
    const hay = await itemFromServer(database, { name: "Hay" });
    await movementFromServer(database, hay, { kind: "purchase", quantity: 100, recorded_on: today });
    await movementFromServer(database, hay, { quantity: 8, recorded_on: today });

    const [stock] = (await readFeedOverview(database, baobab, today)).stocks;
    assert.equal(stock.perDay, 8);
    assert.equal(inWords(stock), "Hay 92 kg, 8 per day, low, 11 days left, out on 2026-12-26");
  });

  test("says what the purchases of this month cost, from the costs the phone holds", async () => {
    const database = await phoneWithFarm();
    const hay = await itemFromServer(database, { name: "Hay" });
    const concentrate = await itemFromServer(database, { name: "Concentrate", species: "sheep" });
    const thisMonth = await movementFromServer(database, hay, { kind: "purchase", quantity: 500, recorded_on: "2026-12-01" });
    const lastMonth = await movementFromServer(database, hay, { kind: "purchase", quantity: 500, recorded_on: "2026-11-30" });
    const sheepFeed = await movementFromServer(database, concentrate, { kind: "purchase", quantity: 300, recorded_on: "2026-12-14" });
    const removed = await movementFromServer(database, concentrate, { kind: "purchase", quantity: 300, recorded_on: "2026-12-14", deleted_at: noon });
    const fed = await movementFromServer(database, hay, { quantity: 20, recorded_on: "2026-12-14" });
    await costFromServer(database, thisMonth, 96000);
    await costFromServer(database, lastMonth, 90000);
    await costFromServer(database, sheepFeed, 45000.5);
    await costFromServer(database, removed, 1000);
    // A cost that was taken away, and one noted on a feeding by mistake, count for nothing.
    const costless = await movementFromServer(database, hay, { kind: "purchase", quantity: 1, recorded_on: "2026-12-02" });
    await costFromServer(database, costless, 5000, { deleted_at: noon });
    await costFromServer(database, fed, 7000);
    await sheepFromServer(database, {});
    await sheepFromServer(database, { status: "sold" });
    await sheepFromServer(database, { deleted_at: noon });
    await sheepFromServer(database, { sex: "male" });

    const overview = await readFeedOverview(database, baobab, today);

    assert.deepEqual(
      overview.stocks.map((stock) => [stock.item.name, stock.costThisMonth]),
      [
        ["Concentrate", 45000.5],
        ["Hay", 96000],
      ],
    );
    assert.equal(overview.livingSheep, 2);
    assert.deepEqual(monthlyCostOf(overview, "all"), { total: 141000.5, perSheep: 70500 });
    assert.deepEqual(monthlyCostOf(overview, "sheep"), { total: 141000.5, perSheep: 70500 });
    assert.deepEqual(monthlyCostOf(overview, "poultry"), { total: 96000, perSheep: null }, "the feed of the whole farm counts, and nobody is a sheep");
  });

  test("knows how much of each feed was given the last time, and what it cost the last time it was bought", async () => {
    const database = await phoneWithFarm();
    const hay = await itemFromServer(database, { name: "Hay" });
    const grain = await itemFromServer(database, { name: "Grain" });
    const straw = await itemFromServer(database, { name: "Straw" });
    await movementFromServer(database, hay, { quantity: 20, recorded_on: "2026-12-14", created_at: "2026-12-14T18:00:00.000Z" });
    await movementFromServer(database, hay, { quantity: 23, recorded_on: "2026-12-14", created_at: "2026-12-14T19:00:00.000Z" });
    await movementFromServer(database, hay, { quantity: 99, recorded_on: today, deleted_at: noon });
    await movementFromServer(database, hay, { quantity: 21, recorded_on: "2026-12-10", created_at: "2026-12-15T08:00:00.000Z" });
    await movementFromServer(database, straw, { quantity: 5, recorded_on: "2026-08-01" });
    assert.deepEqual(await readLastGiven(database, baobab, today), { [hay]: 23 }, "a feeding of last summer is no usage of today");
    // As the farm has it, where a correction of this phone was refused.
    const asked = { local_state: "refused", local_error: "{}", local_revision: 1 };
    await movementFromServer(database, grain, { quantity: 60, recorded_on: today, ...asked, local_changes: '{"quantity":6}' });
    assert.deepEqual(await readLastGiven(database, baobab, today), { [hay]: 23, [grain]: 6 });

    const bought = async (itemId, quantity, day, cost, values = {}) =>
      costFromServer(database, await movementFromServer(database, itemId, { kind: "purchase", quantity, recorded_on: day }), cost, values);
    await bought(hay, 500, "2026-12-01", 150000);
    await bought(hay, 400, "2026-11-01", 100000);
    await bought(hay, 100, "2026-12-02", 0);
    await bought(hay, 100, "2026-12-03", 50000, { deleted_at: noon });
    await bought(grain, 3, "2026-12-03", 1000);
    const prices = await readLastPrices(database, baobab);
    assert.deepEqual(Object.keys(prices).sort(), [hay, grain].sort());
    assert.equal(prices[hay], 300, "neither a gift nor a cost that was taken away");
    assert.equal(Math.round(prices[grain]), 333);
  });

  test("what a feed cost is what the farm has: a refused cost, a refused correction and a refused purchase change none of it", async () => {
    const database = await phoneWithFarm();
    const refused = { local_state: "refused", local_error: JSON.stringify({ code: "conflict" }) };
    const hay = await itemFromServer(database, { name: "Hay" });
    const corrected = await movementFromServer(database, hay, { kind: "purchase", quantity: 100, recorded_on: "2026-12-03" });
    await costFromServer(database, corrected, 90000, { ...refused, local_changes: JSON.stringify({ total_cost: 20000 }) });
    const costed = await movementFromServer(database, hay, { kind: "purchase", quantity: 10, recorded_on: "2026-12-05" });
    await costFromServer(database, costed, 70000, { ...refused, updated_at: null });
    const unknown = await movementFromServer(database, hay, { kind: "purchase", quantity: 10, recorded_on: "2026-12-06", ...refused, updated_at: null });
    await costFromServer(database, unknown, 60000, { local_state: "pending", updated_at: null });
    const [stock] = (await readFeedOverview(database, baobab, today)).stocks;
    assert.equal(stock.costThisMonth, 20000);
    assert.deepEqual(await readLastPrices(database, baobab), { [hay]: 200 });
  });

  test("gives no cost per sheep without a flock, and none at all on a phone without costs", async () => {
    const database = await phoneWithFarm();
    const hay = await itemFromServer(database, { name: "Hay" });
    const bought = await movementFromServer(database, hay, { kind: "purchase", quantity: 500, recorded_on: today });
    assert.deepEqual(monthlyCostOf(await readFeedOverview(database, baobab, today), "all"), { total: 0, perSheep: null });

    await costFromServer(database, bought, 96000);
    assert.deepEqual(monthlyCostOf(await readFeedOverview(database, baobab, today), "all"), { total: 96000, perSheep: null });
  });

  test("shows under one species the items of that species and those of the whole farm", async () => {
    const database = await phoneWithFarm();
    await itemFromServer(database, { name: "Hay" });
    await itemFromServer(database, { name: "Concentrate", species: "sheep" });
    await itemFromServer(database, { name: "Grain", species: "poultry" });
    const overview = await readFeedOverview(database, baobab, today);
    const names = (filter) => stocksFor(overview, filter).map((stock) => stock.item.name);

    assert.deepEqual(names("all"), ["Concentrate", "Grain", "Hay"]);
    assert.deepEqual(names("sheep"), ["Concentrate", "Hay"]);
    assert.deepEqual(names("poultry"), ["Grain", "Hay"]);
    assert.equal(inSpecies(null, "sheep"), true);
    assert.equal(inSpecies("poultry", "sheep"), false);
  });

  test("says what was given today, under one species, and which stock runs out first", async () => {
    const database = await phoneWithFarm();
    const hay = await itemFromServer(database, { name: "Hay" });
    const concentrate = await itemFromServer(database, { name: "Concentrate", species: "sheep" });
    const grain = await itemFromServer(database, { name: "Grain", species: "poultry", low_stock_days: 30 });
    await movementFromServer(database, hay, { kind: "purchase", quantity: 100, recorded_on: "2026-12-01" });
    await movementFromServer(database, hay, { quantity: 20, recorded_on: "2026-12-14" });
    await movementFromServer(database, hay, { quantity: 23, recorded_on: today });
    await movementFromServer(database, hay, { quantity: 2, recorded_on: today, species: "sheep" });
    await movementFromServer(database, concentrate, { kind: "purchase", quantity: 300, recorded_on: "2026-12-01" });
    await movementFromServer(database, concentrate, { quantity: 6, recorded_on: today });
    await movementFromServer(database, grain, { kind: "purchase", quantity: 60, recorded_on: "2026-12-01" });
    await movementFromServer(database, grain, { quantity: 2, recorded_on: "2026-12-14" });
    const overview = await readFeedOverview(database, baobab, today);

    assert.deepEqual(
      fedTodayOf(overview, "all").map((stock) => `${stock.item.name} ${stock.fedToday} ${stock.item.unit}`),
      ["Concentrate 6 kg", "Hay 25 kg"],
    );
    assert.deepEqual(
      fedTodayOf(overview, "poultry").map((stock) => stock.item.name),
      ["Hay"],
    );
    // Hay: 55 left at 22.5 a day, 2 days. Grain: 58 left at 1 a day, 58 days, past its warning of 30. Concentrate: 294 at 6, 49 days.
    assert.deepEqual(overview.stocks.map(inWords), [
      "Concentrate 294 kg, 6 per day, ok, 49 days left, out on 2027-02-02",
      "Grain 58 kg, 2 per day, low, 29 days left, out on 2027-01-13",
      "Hay 55 kg, 22.5 per day, low, 2 days left, out on 2026-12-17",
    ]);
    assert.equal(soonestOut(overview)?.item.name, "Hay");
    await movementFromServer(database, concentrate, { quantity: 294, recorded_on: today });
    assert.equal(soonestOut(await readFeedOverview(database, baobab, today))?.item.name, "Concentrate", "nothing left comes before a few days left");
  });

  test("leaves out an item that was deleted, with its movements, and puts one the server refused first", async () => {
    const database = await phoneWithFarm();
    const gone = await itemFromServer(database, { name: "Bran", deleted_at: noon });
    await movementFromServer(database, gone, { kind: "purchase", quantity: 100, recorded_on: today });
    const hay = await itemFromServer(database, { name: "Hay" });
    await movementFromServer(database, hay, { kind: "purchase", quantity: 0, counted_after: 0, on_hand: 0, recorded_on: today });
    const refused = await itemFromServer(database, {
      name: "Zinc blocks",
      local_state: "refused",
      local_error: '{"code":"23514"}',
      updated_at: null,
      local_revision: 1,
    });

    const overview = await readFeedOverview(database, baobab, today);
    assert.deepEqual(
      overview.stocks.map((stock) => [stock.item.name, stock.item.refused]),
      [
        ["Zinc blocks", { isNew: true, removal: false }],
        ["Hay", null],
      ],
    );
    assert.equal(await countRefusedFeed(database, baobab), 1);
    assert.deepEqual(
      (await readFeedItems(database, baobab)).map((item) => item.name),
      ["Hay"],
      "a refused item is not offered for a movement",
    );
    assert.equal(await hasFeedItems(database, baobab), true);
    assert.equal(await hasFeedItems(database, niayes), false);
    assert.equal((await readFeedItem(database, baobab, refused))?.name, "Zinc blocks");
    assert.equal(await readFeedItem(database, baobab, gone), null);
    assert.equal(soonestOut(overview)?.item.name, "Hay", "a refused item does not warn, an empty one does");
  });
});

describe("the movements of the feed", () => {
  test("are the history, the latest day first, each with its item, its cost on the owner's phone, and filtered by kind and species", async () => {
    const database = await phoneWithFarm();
    const hay = await itemFromServer(database, { name: "Hay" });
    const concentrate = await itemFromServer(database, { name: "Concentrate", species: "sheep", unit: "bags" });
    const bought = await movementFromServer(database, hay, { kind: "purchase", quantity: 500, recorded_on: "2026-12-01", notes: "Market of Thiès" });
    await costFromServer(database, bought, 96000);
    await movementFromServer(database, hay, { quantity: 20, recorded_on: "2026-12-14", species: "sheep", created_at: "2026-12-14T07:00:00.000Z" });
    await movementFromServer(database, hay, { quantity: 3, recorded_on: "2026-12-14", created_at: "2026-12-14T18:00:00.000Z" });
    const bags = await movementFromServer(database, concentrate, { kind: "purchase", quantity: 6, recorded_on: today });
    await movementFromServer(database, concentrate, { quantity: 1, recorded_on: today, deleted_at: noon });
    const refused = await movementFromServer(database, hay, {
      quantity: 2,
      recorded_on: "2026-12-13",
      deleted_at: noon,
      local_state: "refused",
      local_error: '{"code":"42501"}',
    });
    const gone = await itemFromServer(database, { name: "Bran", deleted_at: noon });
    await movementFromServer(database, gone, { kind: "purchase", quantity: 100, recorded_on: today });

    const history = await readFeedMovements(database, baobab);
    const line = (movement) =>
      `${movement.day} ${movement.kind} ${movement.itemName} ${movement.quantity} ${movement.unit}${movement.species ? ` for ${movement.species}` : ""}${movement.cost === null ? "" : ` ${movement.cost} FCFA`}`;
    assert.deepEqual(history.map(line), [
      "2026-12-15 purchase Concentrate 6 bags",
      "2026-12-14 usage Hay 3 kg",
      "2026-12-14 usage Hay 20 kg for sheep",
      "2026-12-13 usage Hay 2 kg",
      "2026-12-01 purchase Hay 500 kg 96000 FCFA",
    ]);
    assert.deepEqual(history[3].refused, { isNew: false, removal: true });
    assert.equal(history[4].notes, "Market of Thiès");
    assert.deepEqual(movementsFor(history, "purchase", "all").map(line), [
      "2026-12-15 purchase Concentrate 6 bags",
      "2026-12-01 purchase Hay 500 kg 96000 FCFA",
    ]);
    assert.deepEqual(movementsFor(history, "usage", "poultry").map(line), ["2026-12-14 usage Hay 3 kg", "2026-12-13 usage Hay 2 kg"]);
    assert.equal(await countRefusedFeed(database, baobab), 1);
    assert.equal((await readFeedMovement(database, baobab, bags))?.itemName, "Concentrate");
    assert.equal((await readFeedMovement(database, baobab, refused))?.refused?.removal, true);
    assert.equal(await readFeedMovement(database, niayes, bags), null);
  });
});

describe("what the forms write", () => {
  const newItem = (values) => ({
    id: nextId(),
    farmId: baobab,
    userId: awa,
    name: "Hay",
    unit: "kg",
    species: null,
    lowStockDays: 14,
    notes: null,
    at: noon,
    ...values,
  });
  const rowsOf = (database, table) => database.all(`select * from ${table}`);

  test("a kind of feed, with its opening stock and what it cost, as a whole", async () => {
    const database = await phoneWithFarm();
    const id = nextId();
    const movementId = nextId();

    assert.deepEqual(
      await createFeedItem(
        database,
        newItem({ id, name: "  Hay ", unit: " kg", notes: "  ", openingStock: { movementId, quantity: 420.5, day: "2026-12-10", cost: 96000 } }),
      ),
      { ok: true },
    );

    const [item] = await rowsOf(database, "feed_items");
    assert.deepEqual(
      [item.id, item.name, item.unit, item.species, item.low_stock_days, item.notes, item.created_at, item.updated_at, item.local_state, item.local_revision],
      [id, "Hay", "kg", null, 14, null, noon, null, "pending", 1],
    );
    const [movement] = await rowsOf(database, "feed_movements");
    assert.deepEqual(
      [movement.id, movement.feed_item_id, movement.kind, movement.quantity, movement.recorded_on, movement.species, movement.local_state],
      [movementId, id, "purchase", 420.5, "2026-12-10", null, "pending"],
    );
    const [cost] = await rowsOf(database, "feed_purchase_costs");
    assert.deepEqual([cost.movement_id, cost.farm_id, cost.total_cost, cost.local_state], [movementId, baobab, 96000, "pending"]);
    assert.deepEqual(await countWaiting(database, awa), { waiting: 3, refused: 0 });
    assert.equal(inWords((await readFeedOverview(database, baobab, today)).stocks[0]), "Hay 420.5 kg, no usage, noUsage");
    assert.deepEqual((await readFeedItem(database, baobab, id))?.movements, 1);
  });

  test("without an opening stock, or without a cost, only what was given is written", async () => {
    const database = await phoneWithFarm();
    await createFeedItem(database, newItem({ name: "Hay" }));
    await createFeedItem(
      database,
      newItem({
        name: "Concentrate",
        species: "sheep",
        lowStockDays: 7,
        notes: "Bags of 50 kg",
        openingStock: { movementId: nextId(), quantity: 6, day: today },
      }),
    );

    assert.equal((await rowsOf(database, "feed_items")).length, 2);
    assert.equal((await rowsOf(database, "feed_movements")).length, 1);
    assert.equal((await rowsOf(database, "feed_purchase_costs")).length, 0);
    const concentrate = (await readFeedItems(database, baobab)).find((item) => item.name === "Concentrate");
    assert.deepEqual([concentrate.species, concentrate.lowStockDays, concentrate.notes], ["sheep", 7, "Bags of 50 kg"]);
  });

  test("refuses what the screen checks first", async () => {
    const database = await phoneWithFarm();
    await assert.rejects(createFeedItem(database, newItem({ name: " " })), /name/);
    await assert.rejects(createFeedItem(database, newItem({ name: "x".repeat(61) })), /name/);
    await assert.rejects(createFeedItem(database, newItem({ unit: "" })), /unit/);
    await assert.rejects(createFeedItem(database, newItem({ lowStockDays: 0 })), /warning/);
    await assert.rejects(createFeedItem(database, newItem({ lowStockDays: 366 })), /warning/);
    await assert.rejects(createFeedItem(database, newItem({ lowStockDays: 1.5 })), /warning/);
    await assert.rejects(createFeedItem(database, newItem({ notes: "x".repeat(1001) })), /notes/);
    await assert.rejects(createFeedItem(database, newItem({ openingStock: { movementId: nextId(), quantity: 0, day: today, cost: 5000 } })), /quantity/);
    await assert.rejects(createFeedItem(database, newItem({ openingStock: { movementId: nextId(), quantity: largestQuantity + 1, day: today } })), /quantity/);
    await assert.rejects(createFeedItem(database, newItem({ openingStock: { movementId: nextId(), quantity: 1.005, day: today } })), /quantity/);
    await assert.rejects(createFeedItem(database, newItem({ openingStock: { movementId: nextId(), quantity: 1, day: "2026-02-30" } })), /day/);
    await assert.rejects(createFeedItem(database, newItem({ openingStock: { movementId: nextId(), quantity: 1, day: today, cost: -1 } })), /cost/);
    await assert.rejects(createFeedItem(database, newItem({ openingStock: { movementId: nextId(), quantity: 1, day: today, cost: 10.5 } })), /cost/);
    assert.equal((await rowsOf(database, "feed_items")).length, 0, "nothing was written on the way");
  });

  test("nothing is written for someone who is no longer in the farm, or on a phone that is not theirs", async () => {
    const database = await phoneWithFarm();
    await database.run("update farm_members set deleted_at = ? where farm_id = ?", [noon, niayes]);
    assert.deepEqual(await createFeedItem(database, newItem({ farmId: niayes })), { ok: false, error: "notHere" });
    assert.deepEqual(await createFeedItem(database, newItem({ userId: "bbbbbbbb-0000-4000-8000-000000000002" })), { ok: false, error: "notHere" });
    assert.equal((await rowsOf(database, "feed_items")).length, 0);
  });

  test("corrects a kind of feed, and removes one the farm no longer keeps, with its movements", async () => {
    const database = await phoneWithFarm();
    const hay = await itemFromServer(database, { name: "Hay" });
    await movementFromServer(database, hay, { kind: "purchase", quantity: 100, recorded_on: today });

    assert.deepEqual(
      await correctFeedItem(database, baobab, hay, { name: " Hay bales ", unit: "bales", species: "sheep", lowStockDays: 21, notes: " Round ones " }),
      { ok: true },
    );
    const corrected = await readFeedItem(database, baobab, hay);
    assert.deepEqual(
      [corrected.name, corrected.unit, corrected.species, corrected.lowStockDays, corrected.notes, corrected.movements],
      ["Hay bales", "bales", "sheep", 21, "Round ones", 1],
    );
    const [row] = await rowsOf(database, "feed_items");
    assert.equal(row.local_state, "pending");
    assert.deepEqual(JSON.parse(row.local_changes), { name: "Hay", unit: "kg", species: null, low_stock_days: 14, notes: null });
    assert.deepEqual(await correctFeedItem(database, baobab, nextId(), { name: "x", unit: "kg", species: null, lowStockDays: 14, notes: null }), {
      ok: false,
      error: "notHere",
    });

    assert.deepEqual(await removeFeedItem(database, baobab, hay, "2026-12-15T10:00:00.000Z"), { ok: true });
    assert.deepEqual((await readFeedOverview(database, baobab, today)).stocks, []);
    assert.deepEqual(await readFeedMovements(database, baobab), [], "its movements went with it");
    assert.equal(await hasFeedItems(database, baobab), false);
    assert.deepEqual(await removeFeedItem(database, baobab, hay), { ok: false, error: "notHere" }, "and it cannot be removed twice");
    assert.equal((await rowsOf(database, "feed_items"))[0].deleted_at, "2026-12-15T10:00:00.000Z");
  });

  test("a kind of feed the farm stops using leaves the stock and the warnings, and keeps its history and what it cost", async () => {
    const database = await phoneWithFarm();
    const hay = await itemFromServer(database, { name: "Hay" });
    const bran = await itemFromServer(database, { name: "Bran" });
    const bought = await movementFromServer(database, bran, { kind: "purchase", quantity: 20, recorded_on: "2026-12-02" });
    await costFromServer(database, bought, 15000);
    await movementFromServer(database, bran, { quantity: 20, recorded_on: today });
    await movementFromServer(database, hay, { kind: "purchase", quantity: 100, recorded_on: "2026-12-02" });
    assert.equal(soonestOut(await readFeedOverview(database, baobab, today))?.item.name, "Bran");

    assert.deepEqual(await stopFeedItem(database, baobab, bran, today), { ok: true });

    const overview = await readFeedOverview(database, baobab, today);
    const names = (stocks) => stocks.map((stock) => stock.item.name);
    assert.deepEqual(names(overview.stocks), ["Hay"]);
    assert.deepEqual(names(overview.stopped), ["Bran"]);
    assert.equal(overview.stopped[0].item.stoppedOn, today);
    assert.deepEqual(names(stocksFor(overview, "all")), ["Hay"]);
    assert.equal(soonestOut(overview), null, "it no longer warns");
    assert.deepEqual(monthlyCostOf(overview, "all"), { total: 15000, perSheep: null }, "it was paid for this month all the same");
    assert.deepEqual(names(fedTodayOf(overview, "all")), ["Bran"], "and the animals did eat it today");
    assert.deepEqual(
      (await readFeedItems(database, baobab)).map((item) => item.name),
      ["Hay"],
      "it is not offered for a new entry",
    );
    assert.deepEqual(
      (await readFeedMovements(database, baobab)).filter((movement) => movement.itemId === bran).map((movement) => [movement.kind, movement.cost]),
      [
        ["usage", null],
        ["purchase", 15000],
      ],
    );
    assert.equal((await readFeedMovement(database, baobab, bought))?.itemName, "Bran", "an entry of it can still be corrected");
    assert.equal((await readFeedItem(database, baobab, bran))?.stoppedOn, today);
    assert.equal(await hasFeedItems(database, baobab), true);

    // What was sent is that day and nothing else of the feed.
    const row = (await rowsOf(database, "feed_items")).find((item) => item.id === bran);
    assert.deepEqual([row.stopped_on, row.deleted_at, JSON.parse(row.local_changes)], [today, null, { stopped_on: null }]);

    // Pressed twice, or from a form left open: the first day stands.
    assert.deepEqual(await stopFeedItem(database, baobab, bran, "2026-12-16"), { ok: true });
    assert.equal((await readFeedItem(database, baobab, bran))?.stoppedOn, today);

    assert.deepEqual(await resumeFeedItem(database, baobab, bran), { ok: true });
    const again = await readFeedOverview(database, baobab, today);
    assert.deepEqual([names(again.stocks), names(again.stopped)], [["Bran", "Hay"], []]);
    assert.equal(soonestOut(again)?.item.name, "Bran", "its warning is back with it");
    assert.deepEqual(await countWaiting(database, awa), { waiting: 0, refused: 0 }, "nothing is left to send");
  });

  test("a feed that is not in use can still be deleted, and one that is gone can neither be stopped nor used again", async () => {
    const database = await phoneWithFarm();
    const bran = await itemFromServer(database, { name: "Bran" });
    await movementFromServer(database, bran, { kind: "purchase", quantity: 20, recorded_on: today });
    await stopFeedItem(database, baobab, bran, today);

    assert.deepEqual(await removeFeedItem(database, baobab, bran), { ok: true });

    const overview = await readFeedOverview(database, baobab, today);
    assert.deepEqual([overview.stocks, overview.stopped, await readFeedMovements(database, baobab)], [[], [], []]);
    assert.deepEqual(await stopFeedItem(database, baobab, bran, today), { ok: false, error: "notHere" });
    assert.deepEqual(await resumeFeedItem(database, baobab, bran), { ok: false, error: "notHere" });
    await assert.rejects(stopFeedItem(database, baobab, bran, "2026-02-30"), /day/);
  });

  test("one the server refused is among the stocks, to be dealt with, whether it is in use or not", async () => {
    const database = await phoneWithFarm();
    await itemFromServer(database, {
      name: "Bran",
      stopped_on: today,
      local_state: "refused",
      local_error: '{"code":"conflict"}',
      local_changes: '{"stopped_on":null}',
      local_revision: 1,
    });
    const overview = await readFeedOverview(database, baobab, today);
    assert.deepEqual([overview.stocks.length, overview.stopped.length], [1, 0]);
  });

  const newMovement = (itemId, values) => ({
    id: nextId(),
    farmId: baobab,
    itemId,
    kind: "usage",
    userId: awa,
    quantity: 23,
    day: today,
    species: null,
    notes: null,
    at: noon,
    ...values,
  });

  test("a feeding, for some animals or for the farm, and a purchase with what it cost", async () => {
    const database = await phoneWithFarm();
    const hay = await itemFromServer(database, { name: "Hay" });

    assert.deepEqual(
      await recordMovement(database, newMovement(hay, { quantity: 23.5, species: "sheep", notes: " Morning ", at: "2026-12-15T06:00:00.000Z" })),
      { ok: true },
    );
    assert.deepEqual(await recordMovement(database, newMovement(hay, { kind: "purchase", quantity: 500, day: "2026-12-01", species: "sheep", cost: 96000 })), {
      ok: true,
    });
    assert.deepEqual(await recordMovement(database, newMovement(hay, { kind: "purchase", quantity: 10, day: "2026-12-02" })), { ok: true });
    // A cost on a feeding is nobody's: it is not written.
    assert.deepEqual(await recordMovement(database, newMovement(hay, { quantity: 1, cost: 500 })), { ok: true });

    const history = await readFeedMovements(database, baobab);
    assert.deepEqual(
      history.map((movement) => [movement.kind, movement.quantity, movement.species, movement.notes, movement.cost]),
      [
        ["usage", 23.5, "sheep", "Morning", null],
        ["usage", 1, null, null, null],
        ["purchase", 10, null, null, null],
        ["purchase", 500, null, null, 96000],
      ],
      "a purchase is the farm's, whatever species was given; of one day the one entered last comes first",
    );
    assert.equal((await rowsOf(database, "feed_purchase_costs")).length, 1);
    assert.equal(inWords((await readFeedOverview(database, baobab, today)).stocks[0]), "Hay 485.5 kg, 24.5 per day, ok, 19 days left, out on 2027-01-03");
    assert.deepEqual(await countWaiting(database, awa), { waiting: 5, refused: 0 });
    assert.deepEqual(await recordMovement(database, newMovement(nextId(), {})), { ok: false, error: "notHere" }, "no such item");
    await assert.rejects(recordMovement(database, newMovement(hay, { quantity: 0 })), /quantity/);
    await assert.rejects(recordMovement(database, newMovement(hay, { day: "2026-13-01" })), /day/);
    await assert.rejects(recordMovement(database, newMovement(hay, { kind: "purchase", cost: 1.5 })), /cost/);
  });

  test("corrects a movement, with the cost of a purchase taken away or given, and removes one", async () => {
    const database = await phoneWithFarm();
    const hay = await itemFromServer(database, { name: "Hay" });
    const bought = await movementFromServer(database, hay, { kind: "purchase", quantity: 500, recorded_on: "2026-12-01" });
    await costFromServer(database, bought, 96000);
    const fed = await movementFromServer(database, hay, { quantity: 20, recorded_on: "2026-12-14" });

    // The cost left out is not touched.
    assert.deepEqual(await correctMovement(database, baobab, bought, { quantity: 450, day: "2026-12-02", species: "sheep", notes: "Less than ordered" }), {
      ok: true,
    });
    let purchase = await readFeedMovement(database, baobab, bought);
    assert.deepEqual([purchase.quantity, purchase.day, purchase.species, purchase.notes, purchase.cost], [450, "2026-12-02", null, "Less than ordered", 96000]);
    // The cost corrected, then taken away: its row stays, marked as deleted, then comes back.
    assert.deepEqual(await correctMovement(database, baobab, bought, { quantity: 450, day: "2026-12-02", species: null, notes: null, cost: 90000 }), {
      ok: true,
    });
    assert.equal((await readFeedMovement(database, baobab, bought)).cost, 90000);
    assert.deepEqual(
      await correctMovement(database, baobab, bought, { quantity: 450, day: "2026-12-02", species: null, notes: null, cost: null }, "2026-12-15T10:00:00.000Z"),
      { ok: true },
    );
    assert.equal((await readFeedMovement(database, baobab, bought)).cost, null);
    assert.deepEqual(
      (await rowsOf(database, "feed_purchase_costs")).map((row) => [row.total_cost, row.deleted_at, row.local_state]),
      [[90000, "2026-12-15T10:00:00.000Z", "pending"]],
    );
    assert.deepEqual(await correctMovement(database, baobab, bought, { quantity: 450, day: "2026-12-02", species: null, notes: null, cost: 91000 }), {
      ok: true,
    });
    assert.deepEqual(
      (await rowsOf(database, "feed_purchase_costs")).map((row) => [row.total_cost, row.deleted_at]),
      [[91000, null]],
    );
    // A feeding keeps its animals and never has a cost.
    assert.deepEqual(await correctMovement(database, baobab, fed, { quantity: 21, day: "2026-12-14", species: "sheep", notes: null, cost: 100 }), { ok: true });
    const feeding = await readFeedMovement(database, baobab, fed);
    assert.deepEqual([feeding.quantity, feeding.species, feeding.cost], [21, "sheep", null]);
    assert.equal((await rowsOf(database, "feed_purchase_costs")).length, 1);
    assert.deepEqual(await correctMovement(database, baobab, nextId(), { quantity: 1, day: today, species: null, notes: null }), {
      ok: false,
      error: "notHere",
    });

    assert.deepEqual(await removeMovement(database, baobab, fed), { ok: true });
    assert.deepEqual(
      (await readFeedMovements(database, baobab)).map((movement) => movement.id),
      [bought],
    );
    assert.deepEqual(await removeMovement(database, baobab, fed), { ok: false, error: "notHere" });
    assert.equal((await readFeedOverview(database, baobab, today)).stocks[0].stock, 450);
  });

  test("giving up an item the server never had takes its new movements and costs with it; a sent one is put back as the server has it", async () => {
    const database = await phoneWithFarm();
    const id = nextId();
    const movementId = nextId();
    await createFeedItem(database, newItem({ id, openingStock: { movementId, quantity: 100, day: today, cost: 20000 } }));
    await recordMovement(database, newMovement(id, { quantity: 5 }));
    await database.run("update feed_items set local_state = 'refused', local_error = '{\"code\":\"23514\"}' where id = ?", [id]);
    assert.equal(await countRefusedFeed(database, baobab), 1);

    assert.equal(await undoFeedItemChange(database, id), true);

    assert.deepEqual(await rowsOf(database, "feed_items"), []);
    assert.deepEqual(await rowsOf(database, "feed_movements"), []);
    assert.deepEqual(await rowsOf(database, "feed_purchase_costs"), []);
    assert.equal(await countRefusedFeed(database, baobab), 0);

    // An item the server has: its change is taken back, its movements stay.
    const hay = await itemFromServer(database, { name: "Hay" });
    await movementFromServer(database, hay, { kind: "purchase", quantity: 100, recorded_on: today });
    await correctFeedItem(database, baobab, hay, { name: "Straw", unit: "kg", species: null, lowStockDays: 14, notes: null });
    assert.equal(await undoFeedItemChange(database, hay), true);
    assert.deepEqual([(await readFeedItem(database, baobab, hay)).name, (await rowsOf(database, "feed_items"))[0].local_state], ["Hay", "synced"]);
    assert.equal((await rowsOf(database, "feed_movements")).length, 1);
    assert.equal(await undoFeedItemChange(database, nextId()), false);
  });

  test("giving up an item that cannot be finished gives up nothing: its movements and its costs are still there", async () => {
    const database = await phoneWithFarm();
    const id = nextId();
    await createFeedItem(database, newItem({ id, openingStock: { movementId: nextId(), quantity: 100, day: today, cost: 20000 } }));
    await database.run("update feed_items set local_state = 'refused', local_error = '{\"code\":\"23514\"}' where id = ?", [id]);
    await database.run("create trigger full before delete on feed_items begin select raise(abort, 'the phone is full'); end");

    await assert.rejects(undoFeedItemChange(database, id), /the phone is full/);

    assert.equal((await rowsOf(database, "feed_items")).length, 1);
    assert.equal((await rowsOf(database, "feed_movements")).length, 1);
    assert.equal((await rowsOf(database, "feed_purchase_costs")).length, 1);
  });

  test("giving up a purchase that cannot be finished keeps its cost", async () => {
    const database = await phoneWithFarm();
    const hay = await itemFromServer(database, { name: "Hay" });
    const bought = nextId();
    await recordMovement(database, newMovement(hay, { id: bought, kind: "purchase", quantity: 100, cost: 20000 }));
    await database.run("update feed_movements set local_state = 'refused', local_error = '{\"code\":\"23514\"}' where id = ?", [bought]);
    await database.run("create trigger full before delete on feed_movements begin select raise(abort, 'the phone is full'); end");

    await assert.rejects(undoMovementChange(database, bought), /the phone is full/);

    assert.equal((await rowsOf(database, "feed_purchase_costs")).length, 1);
  });

  test("giving up a purchase the server never had takes its cost with it", async () => {
    const database = await phoneWithFarm();
    const hay = await itemFromServer(database, { name: "Hay" });
    const bought = nextId();
    await recordMovement(database, newMovement(hay, { id: bought, kind: "purchase", quantity: 100, cost: 20000 }));
    await database.run("update feed_movements set local_state = 'refused', local_error = '{\"code\":\"23514\"}' where id = ?", [bought]);

    assert.equal(await undoMovementChange(database, bought), true);

    assert.deepEqual(await rowsOf(database, "feed_movements"), []);
    assert.deepEqual(await rowsOf(database, "feed_purchase_costs"), []);
    assert.equal(await undoMovementChange(database, bought), false);
  });
});

describe("with the server", () => {
  // The farm of userA with a worker (userB) on a real server, and each one's phone with everything read.
  async function twoPhones() {
    const server = await newServer();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    const owner = { database: await openPhone(), calls: { fetchPage: pagesFor(server, userA), sendChange: changesFor(server, userA) } };
    const worker = { database: await openPhone(), calls: { fetchPage: pagesFor(server, userB), sendChange: changesFor(server, userB) } };
    assert.deepEqual(await syncAccount(owner.database, owner.calls, userA), { ok: true });
    assert.deepEqual(await syncAccount(worker.database, worker.calls, userB), { ok: true });
    return { server, farmId, owner, worker };
  }

  test("an item with its stock and its cost entered without a connection reaches the server whole, and a worker's phone gets it without the cost", async () => {
    const { server, farmId, owner, worker } = await twoPhones();
    const hay = nextId();
    const bought = nextId();
    assert.deepEqual(
      await createFeedItem(owner.database, {
        id: hay,
        farmId,
        userId: userA,
        name: "Hay",
        unit: "kg",
        species: null,
        lowStockDays: 10,
        notes: null,
        openingStock: { movementId: bought, quantity: 500, day: "2026-12-01", cost: 96000 },
      }),
      { ok: true },
    );
    assert.deepEqual(await syncAccount(owner.database, owner.calls, userA), { ok: true });

    assert.deepEqual(
      (await serverRows(server, "feed_items")).map((row) => [row.id, row.name, row.low_stock_days]),
      [[hay, "Hay", 10]],
    );
    assert.deepEqual(
      (await serverRows(server, "feed_movements")).map((row) => [row.id, row.kind, row.quantity]),
      [[bought, "purchase", 500]],
    );
    assert.deepEqual(
      (await serverRows(server, "feed_purchase_costs")).map((row) => [row.movement_id, row.total_cost]),
      [[bought, 96000]],
    );
    assert.deepEqual(await countWaiting(owner.database, userA), { waiting: 0, refused: 0 });

    assert.deepEqual(await syncAccount(worker.database, worker.calls, userB), { ok: true });
    const seen = await readFeedOverview(worker.database, farmId, today);
    assert.equal(inWords(seen.stocks[0]), "Hay 500 kg, no usage, noUsage");
    assert.deepEqual(monthlyCostOf(seen, "all"), { total: 0, perSheep: null }, "a worker's phone holds no cost");
    assert.equal((await readFeedMovements(worker.database, farmId))[0].cost, null);
    assert.equal((await worker.database.first("select count(*) as rows from feed_purchase_costs")).rows, 0);
    await server.close();
  });

  test("a feeding noted on a worker's phone lowers the stock on the owner's, whose cost per sheep stays theirs", async () => {
    const { server, farmId, owner, worker } = await twoPhones();
    const hay = await addFeedItem(server, userA, farmId, { name: "Hay" });
    const bought = await addFeedMovement(server, userA, farmId, hay, { kind: "purchase", quantity: 100, recorded_on: "2026-12-01" });
    await setFeedCost(server, userA, farmId, bought, 30000);
    await syncAccount(owner.database, owner.calls, userA);
    await syncAccount(worker.database, worker.calls, userB);

    assert.deepEqual(
      await recordMovement(worker.database, {
        id: nextId(),
        farmId,
        itemId: hay,
        kind: "usage",
        userId: userB,
        quantity: 10,
        day: today,
        species: "sheep",
        notes: null,
      }),
      { ok: true },
    );
    assert.equal(inWords((await readFeedOverview(worker.database, farmId, today)).stocks[0]), "Hay 90 kg, 10 per day, low, 9 days left, out on 2026-12-24");
    assert.deepEqual(await syncAccount(worker.database, worker.calls, userB), { ok: true });
    assert.deepEqual(await syncAccount(owner.database, owner.calls, userA), { ok: true });

    const onOwnersPhone = await readFeedOverview(owner.database, farmId, today);
    assert.equal(inWords(onOwnersPhone.stocks[0]), "Hay 90 kg, 10 per day, low, 9 days left, out on 2026-12-24");
    assert.deepEqual(monthlyCostOf(onOwnersPhone, "sheep"), { total: 30000, perSheep: null });
    assert.deepEqual(await countWaiting(worker.database, userB), { waiting: 0, refused: 0 });
    await server.close();
  });

  // A feed both phones have, bought this month, and the two of them without a connection.
  async function withBran() {
    const phones = await twoPhones();
    const { server, farmId, owner, worker } = phones;
    const bran = await addFeedItem(server, userA, farmId, { name: "Bran" });
    const bought = await addFeedMovement(server, userA, farmId, bran, { kind: "purchase", quantity: 20, recorded_on: "2026-12-02" });
    await setFeedCost(server, userA, farmId, bought, 15000);
    await syncAccount(owner.database, owner.calls, userA);
    await syncAccount(worker.database, worker.calls, userB);
    return { ...phones, bran };
  }
  const itemOf = async (phone, farmId, itemId) => {
    const item = await readFeedItem(phone.database, farmId, itemId);
    return item && [item.name, item.stoppedOn, item.refused];
  };

  test("a feed the worker stops leaves the owner's stock too, and what it cost stays the owner's to see", async () => {
    const { server, farmId, owner, worker, bran } = await withBran();
    assert.deepEqual(await stopFeedItem(worker.database, farmId, bran, today), { ok: true });
    assert.deepEqual(await syncAccount(worker.database, worker.calls, userB), { ok: true });
    assert.deepEqual(await syncAccount(owner.database, owner.calls, userA), { ok: true });

    const [row] = await serverRows(server, "feed_items");
    assert.deepEqual([row.stopped_on, row.deleted_at], [today, null]);
    const onOwnersPhone = await readFeedOverview(owner.database, farmId, today);
    assert.deepEqual([onOwnersPhone.stocks.length, onOwnersPhone.stopped.map((stock) => stock.item.name)], [0, ["Bran"]]);
    assert.equal(monthlyCostOf(onOwnersPhone, "all").total, 15000);
    assert.equal(monthlyCostOf(await readFeedOverview(worker.database, farmId, today), "all").total, 0);
    assert.equal((await readFeedMovements(owner.database, farmId))[0].cost, 15000);

    // Used again on the owner's phone: it is back on both.
    assert.deepEqual(await resumeFeedItem(owner.database, farmId, bran), { ok: true });
    await syncAccount(owner.database, owner.calls, userA);
    await syncAccount(worker.database, worker.calls, userB);
    assert.deepEqual(await itemOf(worker, farmId, bran), ["Bran", null, null]);
    assert.equal((await serverRows(server, "feed_items"))[0].stopped_on, null);
    await server.close();
  });

  for (const ownerFirst of [true, false]) {
    test(`both people stop the same feed without a connection, each on a day of their own (${ownerFirst ? "owner" : "worker"} first): one decision, nothing to settle`, async () => {
      const { server, farmId, owner, worker, bran } = await withBran();
      await stopFeedItem(owner.database, farmId, bran, "2026-12-14");
      await stopFeedItem(worker.database, farmId, bran, "2026-12-15");
      // The one who sends last also corrected the name.
      const [first, last] = ownerFirst
        ? [
            { ...owner, id: userA },
            { ...worker, id: userB },
          ]
        : [
            { ...worker, id: userB },
            { ...owner, id: userA },
          ];
      await correctFeedItem(last.database, farmId, bran, { name: "Wheat bran", unit: "kg", species: null, lowStockDays: 14, notes: null });

      for (const phone of [first, last, first, last]) {
        assert.deepEqual(await syncAccount(phone.database, phone.calls, phone.id), { ok: true });
      }

      const day = ownerFirst ? "2026-12-14" : "2026-12-15";
      const [row] = await serverRows(server, "feed_items");
      assert.deepEqual([row.name, row.stopped_on], ["Wheat bran", day], "the day that came first stands, and the name is kept");
      for (const phone of [first, last]) {
        assert.deepEqual(await itemOf(phone, farmId, bran), ["Wheat bran", day, null]);
        assert.deepEqual(await countWaiting(phone.database, phone.id), { waiting: 0, refused: 0 });
      }
      await server.close();
    });
  }

  test("the other phone's day read before this one was sent settles it too", async () => {
    const { server, farmId, owner, worker, bran } = await withBran();
    await stopFeedItem(owner.database, farmId, bran, "2026-12-14");
    await syncAccount(owner.database, owner.calls, userA);
    // The worker stops it between the sending and the reading of one sync: the reading brings the owner's day first.
    let stopped = false;
    const calls = {
      ...worker.calls,
      fetchPage: async (request) => {
        if (!stopped) {
          stopped = true;
          await stopFeedItem(worker.database, farmId, bran, "2026-12-15");
        }
        return worker.calls.fetchPage(request);
      },
    };
    await syncAccount(worker.database, calls, userB);
    await syncAccount(worker.database, worker.calls, userB);

    assert.deepEqual(await itemOf(worker, farmId, bran), ["Bran", "2026-12-14", null]);
    assert.deepEqual(await countWaiting(worker.database, userB), { waiting: 0, refused: 0 });
    await server.close();
  });

  test("a purchase noted on one phone while the other stops the feed is kept, with its cost", async () => {
    const { server, farmId, owner, worker, bran } = await withBran();
    await stopFeedItem(worker.database, farmId, bran, today);
    await recordMovement(owner.database, {
      id: nextId(),
      farmId,
      itemId: bran,
      kind: "purchase",
      userId: userA,
      quantity: 5,
      day: "2026-12-14",
      species: null,
      notes: null,
      cost: 4000,
    });
    await syncAccount(worker.database, worker.calls, userB);
    await syncAccount(owner.database, owner.calls, userA);
    await syncAccount(worker.database, worker.calls, userB);

    const overview = await readFeedOverview(owner.database, farmId, today);
    assert.deepEqual([overview.stocks.length, overview.stopped[0].stock, monthlyCostOf(overview, "all").total], [0, 25, 19000]);
    assert.equal((await readFeedMovements(worker.database, farmId)).length, 2);
    assert.deepEqual(await countWaiting(owner.database, userA), { waiting: 0, refused: 0 });
    await server.close();
  });

  test("a feed deleted on one phone and stopped on the other is deleted, whichever is sent first", async () => {
    for (const deletedFirst of [true, false]) {
      const { server, farmId, owner, worker, bran } = await withBran();
      await removeFeedItem(owner.database, farmId, bran);
      await stopFeedItem(worker.database, farmId, bran, today);
      const order = deletedFirst ? ["owner", "worker", "owner", "worker"] : ["worker", "owner", "worker", "owner"];
      for (const who of order) {
        const [phone, id] = who === "owner" ? [owner, userA] : [worker, userB];
        await syncAccount(phone.database, phone.calls, id);
      }
      for (const [phone, id] of [
        [owner, userA],
        [worker, userB],
      ]) {
        const overview = await readFeedOverview(phone.database, farmId, today);
        assert.deepEqual([overview.stocks, overview.stopped], [[], []]);
        assert.deepEqual(await countWaiting(phone.database, id), { waiting: 0, refused: 0 });
      }
      await server.close();
    }
  });

  test("a stop whose answer was lost does not stop again a feed the other person has taken back into use", async () => {
    const { server, farmId, owner, worker, bran } = await withBran();
    await stopFeedItem(worker.database, farmId, bran, today);
    let lost = false;
    const losing = {
      ...worker.calls,
      sendChange: async (request) => {
        const answer = await worker.calls.sendChange(request);
        if (request.table === "feed_items" && !lost) {
          lost = true;
          return { ok: false, error: "offline" };
        }
        return answer;
      },
    };
    assert.equal((await syncAccount(worker.database, losing, userB)).ok, false);
    assert.equal((await serverRows(server, "feed_items"))[0].stopped_on, today, "it had arrived");

    await syncAccount(owner.database, owner.calls, userA);
    await resumeFeedItem(owner.database, farmId, bran);
    await syncAccount(owner.database, owner.calls, userA);
    await syncAccount(worker.database, worker.calls, userB);

    assert.equal((await serverRows(server, "feed_items"))[0].stopped_on, null, "the later decision stands");
    // The worker is told, and can take the farm's answer.
    await undoFeedItemChange(worker.database, bran);
    assert.deepEqual(await itemOf(worker, farmId, bran), ["Bran", null, null]);
    assert.deepEqual(await countWaiting(worker.database, userB), { waiting: 0, refused: 0 });
    await server.close();
  });
});
