// The packs of a feed, and a quantity as it is typed. Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { daysOrderedFor, heldBy, isKnownPack, knownPacks, packsIn, packsToOrder, packWordOf } from "./feed-packs.ts";
import { quantityAsTyped, quantityFrom } from "./feed-quantities.ts";

const bag = { unit: "bag", size: 50 };

describe("the packs of a feed", () => {
  test("a quantity in packs is given to a tenth", () => {
    assert.equal(packsIn(735, bag), 14.7);
    assert.equal(packsIn(500, bag), 10);
    assert.equal(packsIn(0, bag), 0);
    assert.equal(packsIn(2, bag), 0);
    assert.equal(packsIn(2.5, bag), 0.1);
    assert.equal(packsIn(-20, bag), -0.4);
    assert.equal(packsIn(100, { unit: "bale", size: 12.5 }), 8);
  });

  test("so many packs hold a quantity to a hundredth, or none that a movement can say", () => {
    assert.equal(heldBy(10, 50), 500);
    assert.equal(heldBy(0.5, 50), 25);
    assert.equal(heldBy(3, 40), 120, "a batch of another weight");
    assert.equal(heldBy(3, 33.33), 99.99);
    assert.equal(heldBy(0.33, 12.5), 4.13);
    assert.equal(heldBy(0.01, 0.4), null, "less than a hundredth");
    assert.equal(heldBy(20000, 50), null, "a million kilograms");
  });

  test("the word is kept as one that both languages know, whatever was typed for it", () => {
    for (const [typed, kept] of [
      ["bag", "bag"],
      [" Bags ", "bag"],
      ["Sac", "bag"],
      ["SACS", "bag"],
      ["sack", "sack"],
      ["bottes", "bale"],
      ["Carton", "box"],
      ["bidon", "can"],
      ["  Big Bag ", "Big Bag"],
      ["constructor", "constructor"],
    ]) {
      assert.equal(packWordOf(typed), kept, typed);
    }
    assert.ok(knownPacks.every(isKnownPack));
    assert.equal(isKnownPack("Big Bag"), false);
  });

  test("an order is made of whole packs, for a month or a week more than the warning", () => {
    assert.equal(daysOrderedFor(14), 30);
    assert.equal(daysOrderedFor(23), 30);
    assert.equal(daysOrderedFor(24), 31);
    assert.equal(daysOrderedFor(60), 67);
    const stock = (values) => ({ item: { pack: bag, lowStockDays: 14 }, stock: 150, perDay: 23, state: { status: "low" }, ...values });
    // 23 a day for 30 days is 690: 540 more, in bags of 50.
    assert.deepEqual(packsToOrder(stock({})), { packs: 11, days: 30 });
    assert.deepEqual(packsToOrder(stock({ stock: 190 })), { packs: 10, days: 30 }, "500 is ten bags, and not one more");
    assert.deepEqual(packsToOrder(stock({ stock: 0, state: { status: "empty" } })), { packs: 14, days: 30 });
    assert.deepEqual(
      packsToOrder(stock({ stock: -300, state: { status: "empty" } })),
      { packs: 14, days: 30 },
      "a purchase that was not noted is not bought again",
    );
    assert.deepEqual(packsToOrder(stock({ item: { pack: bag, lowStockDays: 40 }, perDay: 1, stock: 40 })), { packs: 1, days: 47 });
    // 0.1 a day for 30 days is 3, in a computer's numbers a little more.
    assert.deepEqual(packsToOrder(stock({ item: { pack: { unit: "can", size: 1 }, lowStockDays: 14 }, perDay: 0.1, stock: 0.9 })), { packs: 3, days: 30 });
  });

  test("nobody is told to order what is not short, or cannot be counted", () => {
    const stock = (values) => packsToOrder({ item: { pack: bag, lowStockDays: 14 }, stock: 150, perDay: 23, state: { status: "low" }, ...values });
    assert.equal(stock({ state: { status: "ok" } }), null);
    assert.equal(stock({ state: { status: "noUsage" }, perDay: null }), null);
    assert.equal(stock({ stock: 0, state: { status: "empty" }, perDay: null }), null);
    assert.equal(stock({ item: { pack: null, lowStockDays: 14 } }), null);
  });
});

describe("a quantity per head", () => {
  test("can be typed to a gram", () => {
    assert.equal(quantityAsTyped("0,0155", 3), "0,015");
    assert.equal(quantityAsTyped("0,0155"), "0,01");
    assert.equal(quantityFrom("0.015", 3), 0.015);
    assert.equal(quantityFrom("0.015"), null);
    assert.equal(quantityFrom("0.0155", 3), null);
    assert.equal(quantityFrom("2.", 3), 2);
  });
});
