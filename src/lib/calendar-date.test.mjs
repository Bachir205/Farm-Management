// A day typed as three numbers, the same day in the server's words, and how
// old an animal born that day is. Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { ageOn, dayAfter, dayFromParts, dayOf, daysBetween, emptyDate, isEmptyDate, monthGrid, partsOfDay, shiftMonth } from "./calendar-date.ts";

const typed = (day, month, year) => ({ day, month, year });

describe("a day typed as three numbers", () => {
  test("is written as the server writes it", () => {
    assert.equal(dayFromParts(typed("14", "6", "2026")), "2026-06-14");
    assert.equal(dayFromParts(typed("01", "01", "2000")), "2000-01-01");
    assert.equal(dayFromParts(typed("31", "12", "2026")), "2026-12-31");
    assert.equal(dayFromParts(typed("29", "2", "2024")), "2024-02-29", "a leap year has its 29th of February");
  });

  test("is refused when the calendar has no such day, or a part is missing", () => {
    for (const parts of [
      typed("31", "6", "2026"),
      typed("29", "2", "2025"),
      typed("0", "6", "2026"),
      typed("32", "1", "2026"),
      typed("14", "13", "2026"),
      typed("14", "0", "2026"),
      typed("14", "6", "26"),
      typed("14", "6", "20260"),
      typed("14", "6", "1899"),
      typed("", "6", "2026"),
      typed("14", "", "2026"),
      typed("14", "6", ""),
      typed("1a", "6", "2026"),
      typed(" 4", "6", "2026"),
      typed("-1", "6", "2026"),
      emptyDate,
    ]) {
      assert.equal(dayFromParts(parts), null, JSON.stringify(parts));
    }
  });

  test("an empty field is told from one that is half filled", () => {
    assert.equal(isEmptyDate(emptyDate), true);
    assert.equal(isEmptyDate(typed("", "", "2026")), false);
    assert.equal(isEmptyDate(typed("1", "", "")), false);
  });

  test("a day of the server goes back into the three parts", () => {
    assert.deepEqual(partsOfDay("2026-06-04"), typed("4", "6", "2026"));
    assert.equal(dayFromParts(partsOfDay("2026-06-04")), "2026-06-04");
    assert.deepEqual(partsOfDay(null), emptyDate);
    assert.deepEqual(partsOfDay("June 4"), emptyDate);
  });

  test("today is the day on the phone's own calendar", () => {
    assert.equal(dayOf(new Date(2026, 5, 4, 0, 0, 1)), "2026-06-04");
    assert.equal(dayOf(new Date(2026, 11, 31, 23, 59, 59)), "2026-12-31");
    assert.ok(dayOf(new Date(2026, 11, 31)) > dayOf(new Date(2026, 5, 4)), "a later day is a greater text");
  });
});

describe("the days between two days", () => {
  test("are counted on the calendar, across the months and the years", () => {
    assert.equal(daysBetween("2026-12-01", "2026-12-14"), 13);
    assert.equal(daysBetween("2026-06-09", "2026-12-09"), 183);
    assert.equal(daysBetween("2025-12-31", "2026-01-01"), 1);
    assert.equal(daysBetween("2024-02-28", "2024-03-01"), 2, "a leap year has its 29th of February");
    assert.equal(daysBetween("2025-02-28", "2025-03-01"), 1);
    assert.equal(daysBetween("2024-01-01", "2026-01-01"), 731);
  });

  test("are 0 for the same day, and less than 0 for a day that is before", () => {
    assert.equal(daysBetween("2026-12-14", "2026-12-14"), 0);
    assert.equal(daysBetween("2026-12-14", "2026-12-01"), -13);
  });

  test("are the same on a phone whose clock changes in summer", () => {
    const zoneOfThisComputer = process.env.TZ;
    try {
      // The night of March 29, 2026 has 23 hours in Paris.
      process.env.TZ = "Europe/Paris";
      assert.equal(daysBetween("2026-03-28", "2026-03-30"), 2);
      assert.equal(daysBetween("2026-10-24", "2026-10-26"), 2);
    } finally {
      if (zoneOfThisComputer === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = zoneOfThisComputer;
      }
    }
  });

  test("are not counted from what is not a day", () => {
    assert.equal(daysBetween("yesterday", "2026-12-14"), null);
    assert.equal(daysBetween("2026-12-14", ""), null);
    assert.equal(daysBetween("2026-12-1", "2026-12-14"), null);
  });
});

describe("the day some days after a day", () => {
  test("is counted on the calendar, across the months and the years, forward and back", () => {
    assert.equal(dayAfter("2026-12-15", 0), "2026-12-15");
    assert.equal(dayAfter("2026-12-15", 9), "2026-12-24");
    assert.equal(dayAfter("2026-12-15", 17), "2027-01-01");
    assert.equal(dayAfter("2026-12-15", 60), "2027-02-13");
    assert.equal(dayAfter("2026-03-01", -1), "2026-02-28");
    assert.equal(dayAfter("2024-03-01", -1), "2024-02-29");
    assert.equal(dayAfter("2026-12-15", -29), "2026-11-16");
  });

  test("agrees with the days between two days", () => {
    for (const days of [-400, -31, -1, 0, 1, 28, 365, 1000]) {
      assert.equal(daysBetween("2026-12-15", dayAfter("2026-12-15", days)), days);
    }
  });

  test("is not counted from what is not a day", () => {
    assert.equal(dayAfter("yesterday", 1), null);
    assert.equal(dayAfter("", 1), null);
  });
});

describe("how old an animal is", () => {
  const today = "2026-12-13";

  test("in whole years and whole months", () => {
    assert.deepEqual(ageOn("2024-09-13", today), { years: 2, months: 3, days: 821 });
    assert.deepEqual(ageOn("2024-09-14", today), { years: 2, months: 2, days: 820 }, "the month is whole once its day is reached");
    assert.deepEqual(ageOn("2022-12-13", today), { years: 4, months: 0, days: 1461 });
    assert.deepEqual(ageOn("2025-12-14", today), { years: 0, months: 11, days: 364 }, "a year old tomorrow");
    assert.deepEqual(ageOn("2026-06-14", today), { years: 0, months: 5, days: 182 });
  });

  test("in days before the first month", () => {
    assert.deepEqual(ageOn("2026-12-01", today), { years: 0, months: 0, days: 12 });
    assert.deepEqual(ageOn("2026-11-14", today), { years: 0, months: 0, days: 29 });
    assert.deepEqual(ageOn("2026-11-13", today), { years: 0, months: 1, days: 30 });
    assert.deepEqual(ageOn(today, today), { years: 0, months: 0, days: 0 });
  });

  test("with the 29th of February and the ends of the months", () => {
    assert.deepEqual(ageOn("2024-02-29", "2025-02-28"), { years: 0, months: 11, days: 365 });
    assert.deepEqual(ageOn("2024-02-29", "2025-03-01"), { years: 1, months: 0, days: 366 });
    assert.deepEqual(ageOn("2026-01-31", "2026-02-28"), { years: 0, months: 0, days: 28 });
    assert.deepEqual(ageOn("2026-01-31", "2026-03-01"), { years: 0, months: 1, days: 29 });
  });

  test("a birth the clock puts in the future is today's, and no day gives no age", () => {
    assert.deepEqual(ageOn("2027-01-01", today), { years: 0, months: 0, days: 0 });
    assert.equal(ageOn(null, today), null);
    assert.equal(ageOn("", today), null);
    assert.equal(ageOn("last spring", today), null);
    assert.equal(ageOn("2024-09-14", "today"), null);
  });
});

describe("calendar month grid", () => {
  test("shifts months cleanly across years", () => {
    assert.deepEqual(shiftMonth(2026, 12, 1), { year: 2027, month: 1 });
    assert.deepEqual(shiftMonth(2026, 1, -1), { year: 2025, month: 12 });
    assert.deepEqual(shiftMonth(2026, 6, 12), { year: 2027, month: 6 });
  });

  test("builds Monday-first weeks with leap years handled", () => {
    // Feb 2024 starts on Thursday (3 leading blanks) and has 29 days -> 35 cells.
    const feb2024 = monthGrid(2024, 2);
    assert.equal(feb2024.length, 35);
    assert.deepEqual(feb2024.slice(0, 4), [null, null, null, "2024-02-01"]);
    assert.equal(feb2024[3 + 28], "2024-02-29");
    assert.deepEqual(feb2024.slice(32), [null, null, null]);

    // Dec 2026 starts on Tuesday (1 leading blank) and has 31 days -> 35 cells.
    const dec2026 = monthGrid(2026, 12);
    assert.equal(dec2026.length, 35);
    assert.equal(dec2026[0], null);
    assert.equal(dec2026[1], "2026-12-01");
    assert.equal(dec2026[31], "2026-12-31");
  });
});

test("17 the badge refresh delay reaches the next local day, including year end and clock changes", async () => {
  const { untilMidnight } = await import("./calendar-date.ts");
  assert.equal(untilMidnight(new Date(2026, 11, 31, 23, 59, 59, 950)), 50);
  for (const now of [new Date(2026, 2, 8), new Date(2026, 10, 1), new Date(2028, 1, 29, 9)]) {
    const next = new Date(now.getTime() + untilMidnight(now));
    assert.equal(dayOf(next), dayAfter(dayOf(now), 1));
    assert.equal(next.getHours(), 0);
    assert.equal(next.getMinutes(), 0);
  }
});
