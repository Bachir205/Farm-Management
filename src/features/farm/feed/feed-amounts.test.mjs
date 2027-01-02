// A quantity as it is typed on the forms of the feed, and the animals it is for.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";

import { claimFor } from "../../../lib/db/account.ts";
import { openPhone } from "../../../lib/sync/testing/phone-and-server.mjs";
import { amountAsTyped, amountIn, amountOf, emptyAmount, headsAsTyped, headsFrom, measuredOf } from "./feed-amounts.ts";
import { eachOf, forAll, nobody, readGroupCounts } from "./feed-rations.ts";
import { createFeedItem, readFeedMovements, readFeedOverview, recordMovement } from "./feed-records.ts";

const unit = { measure: "unit", packSize: null, animals: 0 };
const pack = (packSize) => ({ measure: "pack", packSize, animals: 0 });
const head = (animals) => ({ measure: "head", packSize: null, animals });

describe("a quantity that is typed", () => {
  test("is that quantity, so many packs, or so much for each animal", () => {
    for (const [typed, how, quantity] of [
      ["120", unit, 120],
      ["23,5", unit, 23.5],
      ["10", pack(50), 500],
      ["0,5", pack(50), 25],
      ["3", pack(40), 120],
      ["0.4", head(8), 3.2],
      ["0,015", head(24), 0.36],
    ]) {
      assert.deepEqual(amountOf(typed, how), { quantity }, `${typed} ${how.measure}`);
    }
  });

  test("or says what is wrong with it", () => {
    for (const [typed, how, problem] of [
      ["", unit, "quantityRequired"],
      ["  ", pack(50), "quantityRequired"],
      ["0", unit, "quantityInvalid"],
      ["1.234", unit, "quantityInvalid"],
      ["2", pack(null), "packRequired"],
      ["0.4", head(0), "nobodyToFeed"],
      ["0.001", head(3), "quantityInvalid"],
      ["999999", pack(50), "quantityTooLarge"],
      ["999999", head(24), "quantityTooLarge"],
    ]) {
      assert.deepEqual(amountOf(typed, how), { problem }, `${typed} ${how.measure}`);
    }
  });

  test("for each animal on a day that has passed is for as many as somebody says ate that day, never for the flock of today", () => {
    const counts = { ...nobody, all: 2, ewes: 1, lambs: 1 };
    const typed = { ...emptyAmount, measure: "head", amount: "1" };
    assert.deepEqual(amountOf("1", measuredOf(typed, null, counts)), { quantity: 2 }, "today it is the flock");
    assert.deepEqual(amountOf("1", measuredOf(typed, null, counts, true)), { problem: "headsRequired" }, "nobody has said how many ate");
    for (const [heads, answer] of [
      ["1", { quantity: 1 }],
      ["12", { quantity: 12 }],
      ["0", { problem: "headsRequired" }],
      [" ", { problem: "headsRequired" }],
    ]) {
      assert.deepEqual(amountOf("1", measuredOf({ ...typed, heads }, null, counts, true)), answer, heads);
    }
    // Of a feeding that is typed whole, nobody is asked anything.
    assert.deepEqual(amountOf("10", measuredOf({ ...typed, measure: "unit" }, null, counts, true)), { quantity: 10 });
    assert.deepEqual([headsAsTyped("1 2,5a"), headsAsTyped("1234567"), headsFrom("12"), headsFrom("1.5"), headsFrom("")], ["125", "12345", 12, null, null]);
  });

  test("takes the decimals of its way", () => {
    assert.equal(amountAsTyped("0,0155", "head"), "0,015");
    assert.equal(amountAsTyped("0,0155", "unit"), "0,01");
  });

  test("stays the same quantity when it is said another way, or is typed again", () => {
    for (const [typed, before, after, wanted] of [
      ["2", pack(50), unit, "100"],
      ["100", unit, pack(50), "2"],
      ["25", unit, pack(50), "0,5"],
      ["23", unit, pack(50), "0,46"],
      ["10", unit, pack(30), ""],
      ["10", unit, pack(null), ""],
      ["0,4", head(8), unit, "3,2"],
      ["3,2", unit, head(8), "0,4"],
      ["10", unit, head(3), "3,333"],
      ["10", unit, head(0), ""],
      ["", unit, pack(50), ""],
      ["abc", pack(50), unit, ""],
      ["0,4", head(8), head(20), "0,16"],
    ]) {
      assert.equal(amountIn(typed, before, after, ","), wanted, `${typed} ${before.measure} to ${after.measure}`);
    }
    assert.equal(amountIn("25", unit, pack(50), "."), "0.5");
  });
});

describe("the animals of a feeding", () => {
  test("get so much each, and so much for each comes to a whole", () => {
    assert.equal(eachOf(12, 24), 0.5);
    assert.equal(eachOf(23.5, 24), 0.979);
    assert.equal(eachOf(10, 0), null);
    assert.equal(forAll(0.4, 8), 3.2);
    assert.equal(forAll(0.333, 3), 1);
  });

  test("are counted group by group, as in the list of the animals", async () => {
    const database = await openPhone();
    const [user, farm] = [randomUUID(), randomUUID()];
    const at = "2026-12-13T12:00:00.000Z";
    await claimFor(database, user);
    const write = (table, values) =>
      database.run(
        `insert into ${table} (${Object.keys(values).join(", ")}) values (${Object.keys(values)
          .map(() => "?")
          .join(", ")})`,
        Object.values(values),
      );
    const animal = async (values) => {
      const id = randomUUID();
      await write("sheep", { id, farm_id: farm, tag_number: id.slice(0, 8), sex: "female", status: "alive", created_at: at, updated_at: at, ...values });
      return id;
    };
    const ewe = await animal({ birth_date: "2024-01-01" });
    await animal({});
    await animal({ sex: "male" });
    await animal({ birth_date: "2026-06-01" });
    await animal({ sex: "male", birth_date: "2026-06-01" });
    await animal({ status: "sold" });
    await animal({ deleted_at: at });
    await animal({ farm_id: randomUUID() });
    await animal({ updated_at: null, local_state: "refused", local_revision: 1 });
    for (const status of ["pregnant", "mated"]) {
      await write("sheep_matings", {
        ...{ id: randomUUID(), farm_id: farm, ewe_id: ewe, mated_on: "2026-10-01", expected_lambing_on: "2027-02-28", status },
        ...{ stillborn_count: 0, created_at: at, updated_at: at },
      });
    }
    const carrying = { confirmed: 1, unconfirmed: 0 };
    assert.deepEqual(await readGroupCounts(database, farm, "2026-12-15"), { all: 5, ewes: 2, matedOrPregnant: 1, lambs: 2, rams: 1, carrying });
    // In June the lambs of this year are grown.
    assert.deepEqual(await readGroupCounts(database, farm, "2027-06-02"), { all: 5, ewes: 3, matedOrPregnant: 1, lambs: 0, rams: 2, carrying });
  });
});

describe("a ration of yesterday, noted after a birth and a sale", () => {
  test("takes off the stock what those got who were there, once, and stays so whatever becomes of the flock", async () => {
    const database = await openPhone();
    const [user, farm, hay] = [randomUUID(), randomUUID(), randomUUID()];
    const [yesterday, today] = ["2026-12-14", "2026-12-15"];
    await claimFor(database, user);
    await database.run("insert into farms (id, name, owner_id, created_at) values (?, 'Baobab', ?, '2026-12-01T00:00:00.000Z')", [farm, user]);
    await database.run("insert into farm_members (farm_id, user_id, role, created_at) values (?, ?, 'owner', '2026-12-01T00:00:00.000Z')", [farm, user]);
    const animal = (id, values) =>
      database.run("insert into sheep (id, farm_id, tag_number, sex, status, birth_date, created_at, updated_at) values (?, ?, ?, 'female', ?, ?, ?, ?)", [
        ...[id, farm, id.slice(0, 8), values.status, values.born, "2026-12-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z"],
      ]);
    // Yesterday there was the ewe alone. A lamb was born today, and another ewe came back from a sale that was taken back.
    await animal(randomUUID(), { status: "alive", born: "2024-01-01" });
    await animal(randomUUID(), { status: "alive", born: today });
    const feed = { id: hay, farmId: farm, userId: user, name: "Hay", unit: "kg", species: null, lowStockDays: 7, notes: null };
    assert.deepEqual(await createFeedItem(database, { ...feed, openingStock: { movementId: randomUUID(), quantity: 20, day: "2026-12-01" } }), { ok: true });

    const counts = await readGroupCounts(database, farm, today);
    assert.equal(counts.all, 2, "the flock of today");
    const typed = { ...emptyAmount, measure: "head", amount: "1", heads: "1" };
    const amount = amountOf(typed.amount, measuredOf(typed, null, counts, true));
    assert.deepEqual(amount, { quantity: 1 });
    const id = randomUUID();
    const said = { quantity: amount.quantity, day: yesterday, species: "sheep", notes: null };
    assert.deepEqual(await recordMovement(database, { ...said, id, farmId: farm, itemId: hay, userId: user, kind: "usage" }), { ok: true });
    const stands = async () => [
      (await readFeedOverview(database, farm, today)).stocks[0].stock,
      (await readFeedMovements(database, farm)).filter((one) => one.kind === "usage").map((one) => [one.day, one.quantity]),
    ];
    assert.deepEqual(await stands(), [19, [[yesterday, 1]]]);
    await animal(randomUUID(), { status: "alive", born: "2023-01-01" });
    await database.run("update sheep set status = 'sold', sale_date = ? where birth_date = '2024-01-01'", [today]);
    assert.deepEqual(await stands(), [19, [[yesterday, 1]]], "what was noted is not worked out anew");
  });
});
