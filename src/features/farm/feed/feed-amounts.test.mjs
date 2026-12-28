// A quantity as it is typed on the forms of the feed, and the animals it is for.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";

import { claimFor } from "../../../lib/db/account.ts";
import { openPhone } from "../../../lib/sync/testing/phone-and-server.mjs";
import { amountAsTyped, amountIn, amountOf } from "./feed-amounts.ts";
import { eachOf, forAll, readGroupCounts } from "./feed-rations.ts";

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
    assert.deepEqual(await readGroupCounts(database, farm, "2026-12-15"), { all: 5, ewes: 2, pregnant: 1, lambs: 2, rams: 1 });
    // In June the lambs of this year are grown.
    assert.deepEqual(await readGroupCounts(database, farm, "2027-06-02"), { all: 5, ewes: 3, pregnant: 1, lambs: 0, rams: 2 });
  });
});
