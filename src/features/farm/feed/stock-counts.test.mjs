// Checks where something of a stock belongs in its day, beside what somebody counted of it: what a
// form asks about that, what it takes as said when nobody answers, and the moment that is
// written down for it. What becomes of the stock is in count-stands.test.mjs.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { describe, test } from "node:test";

import { momentIn, orderOf, placeOnDay, stockIn } from "./stock-counts.ts";

const today = "2026-12-15";
const yesterday = "2026-12-14";
const noon = `${today}T12:00:00.000Z`;
const countOn = (day, at) => ({ id: "the count", day, at, onHand: 40 });

describe("what a form asks of the day of something", () => {
  const placed = (count, day, side = "unsaid", now = today) => {
    const { asks, place } = placeOnDay(count, day, { side, today: now });
    return asks ? `asks, ${place}` : place;
  };

  test("nothing as long as nobody has counted, or has chosen a day", () => {
    assert.deepEqual([placed(null, today), placed(null, yesterday), placed(countOn(today, noon), null)], ["after", "after", "after"]);
  });

  test("nothing on any day but that of the count: the day says it", () => {
    for (const side of ["unsaid", "before", "after"]) {
      assert.equal(placed(countOn(yesterday, `${yesterday}T12:00:00.000Z`), today, side), "after");
      assert.equal(placed(countOn(today, noon), yesterday, side), "before");
    }
  });

  test("nothing on the day of a count that is of its end: all of that day was before it", () => {
    for (const side of ["unsaid", "before", "after"]) assert.equal(placed(countOn(yesterday, null), yesterday, side), "before");
  });

  test("before or after on the very day of the count, and today it is after until they say otherwise", () => {
    const count = countOn(today, noon);
    assert.deepEqual([placed(count, today), placed(count, today, "before"), placed(count, today, "after")], ["asks, after", "asks, before", "asks, after"]);
  });

  test("of a day that has passed nobody is taken to have said anything", () => {
    const count = countOn(yesterday, `${yesterday}T12:00:00.000Z`);
    assert.deepEqual(
      [placed(count, yesterday), placed(count, yesterday, "before"), placed(count, yesterday, "after")],
      ["asks, unknown", "asks, before", "asks, after"],
    );
    // So does the form of an entry that nobody could place, which knows of no today.
    assert.equal(placed(countOn(today, noon), today, "unsaid", ""), "asks, unknown");
  });
});

describe("what is written down of that", () => {
  const written = (asks, place, day) => orderOf({ asks, place }, day, today);

  test("what is noted today, and comes after the count, is of this very moment", () => {
    assert.deepEqual([written(true, "after", today), written(false, "after", today), written(false, "before", today)], ["now", "now", "now"]);
  });

  test("what somebody says of the day of the count is kept as they said it", () => {
    assert.deepEqual([written(true, "before", today), written(true, "before", yesterday), written(true, "after", yesterday)], ["before", "before", "after"]);
  });

  test("of a day that has passed only the day is known, where nobody was asked or nobody answered", () => {
    assert.deepEqual(
      [written(false, "after", yesterday), written(false, "before", yesterday), written(true, "unknown", yesterday)],
      ["unknown", "unknown", "unknown"],
    );
  });
});

describe("the moment of something in its day", () => {
  // The hay of the farm: each row with its moment, whether it is a count, and whether it was removed.
  const noted = (...rows) => {
    const phone = new DatabaseSync(":memory:");
    phone.exec("create table noted (id text, feed_item_id text, recorded_on text, happened_at text, counted_after real, deleted_at text)");
    const add = phone.prepare("insert into noted values (?, ?, ?, ?, ?, ?)");
    for (const { id = "a row", item = "hay", day = today, at = null, isCount = false, isGone = false } of rows) {
      add.run(id, item, day, at, isCount ? 0 : null, isGone ? noon : null);
    }
    return { first: async (sql, values) => phone.prepare(sql).get(...values) ?? null };
  };
  const moment = (calls, order, more = {}) => momentIn(calls, "feed_movements", { rows: "noted", itemId: "hay", day: today, order, now: noon, ...more });
  const at = (time) => `${today}T${time}Z`;

  test("is that of the press, for what is noted as it happens", async () => {
    assert.equal(await moment(noted(), "now"), noon);
    assert.equal(await moment(noted({ at: at("08:00:00.000") }), "now"), noon);
  });

  test("is after all that this phone knows of that day, also when another clock runs ahead", async () => {
    assert.equal(await moment(noted({ at: at("12:30:00.000") }), "now"), at("12:30:00.001"));
    assert.equal(await moment(noted({ at: noon }), "now"), at("12:00:00.001"), "and of the same moment");
    assert.equal(await moment(noted({ at: `${today}T12:30:00.123456+00:00`, isCount: true }), "now"), at("12:30:00.124"), "as the farm writes one");
  });

  test("is right before the count or right after it, where somebody says so", async () => {
    const day = noted({ at: at("09:00:00.000"), isCount: true }, { at: at("10:00:00.000"), isCount: true }, { at: at("11:00:00.000") });
    assert.equal(await moment(day, "before"), at("09:59:59.999"), "of the last count, whatever else is of that day");
    assert.equal(await moment(day, "after"), at("10:00:00.001"));
  });

  test("is not known where nobody has said it, or where nothing is left to be before or after", async () => {
    assert.equal(await moment(noted({ at: at("09:00:00.000"), isCount: true }), "unknown"), null);
    for (const order of ["before", "after"]) {
      assert.equal(await moment(noted(), order), null);
      assert.equal(await moment(noted({ isCount: true }), order), null, "the count is of the end of its day");
      assert.equal(await moment(noted({ at: at("09:00:00.000"), isCount: true, isGone: true }), order), null, "the count was taken back");
    }
  });

  test("looks at that day of that stock alone, and never at the row that is corrected", async () => {
    const late = { at: at("18:00:00.000"), isCount: true };
    assert.equal(await moment(noted({ ...late, item: "bran" }, { ...late, day: yesterday }, { ...late, isGone: true }), "now"), noon);
    assert.equal(await moment(noted({ ...late, id: "itself" }), "now", { but: "itself" }), noon);
    assert.equal(await moment(noted({ ...late, id: "itself" }), "after", { but: "itself" }), null);
  });
});

describe("what is left, by what was summed up of a stock", () => {
  const sums = {
    ...{ count_id: null, count_day: null, count_at: null, seen: null },
    ...{ purchases: null, moved_since: null, was_there: null, unplaced: null, unplaced_id: null, unplaced_in: null },
  };
  const left = (change) => stockIn(JSON.stringify({ ...sums, ...change })).left;

  test("is not known until somebody has counted it or bought some, however much was used", () => {
    assert.deepEqual(stockIn(JSON.stringify(sums)), { left: null, wasThere: false, count: null, unplaced: 0, toPlace: null, mayHaveMore: false });
    assert.equal(left({ purchases: 0, moved_since: -12 }), null);
    assert.equal(left({ purchases: 1, moved_since: 38 }), 38);
  });

  test("is what was seen, and what came in and was used since, to the hundredth", () => {
    const count = { count_id: "the count", count_day: today, count_at: noon };
    assert.equal(left({ ...count, seen: 40 }), 40);
    assert.equal(left({ ...count, seen: 0.3, moved_since: -0.1 }), 0.2);
    assert.equal(left({ ...count, seen: 0 }), 0, "nothing at all is something that is known");
  });

  test("is not known where nobody can tell any more what a count of before saw", () => {
    const known = stockIn(JSON.stringify({ ...sums, count_id: "the count", count_day: today, purchases: 2, moved_since: 100, was_there: 1 }));
    assert.deepEqual([known.left, known.wasThere, known.count], [null, true, { id: "the count", day: today, at: null, onHand: null }]);
  });
});
