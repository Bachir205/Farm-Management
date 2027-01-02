// Checks how values are written in the language of the app.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";

import {
  formatCalendarDay,
  formatClock,
  formatDay,
  formatHour,
  formatMoney,
  formatMonthTitle,
  formatNearDay,
  formatNumber,
  formatPrice,
  formatSigned,
  formatSignedMoney,
  formatStretch,
  formatTime,
} from "./format.ts";

const zoneOfThisComputer = process.env.TZ;
afterEach(() => {
  if (zoneOfThisComputer === undefined) {
    delete process.env.TZ;
  } else {
    process.env.TZ = zoneOfThisComputer;
  }
});

describe("a day of the calendar", () => {
  test("is written with its year, in the words of the language", () => {
    assert.equal(formatCalendarDay("2024-09-12", "en"), "Sep 12, 2024");
    assert.equal(formatCalendarDay("2024-09-12", "fr"), "12 sept. 2024");
    assert.equal(formatCalendarDay("2026-12-01", "en"), "Dec 1, 2026");
    assert.equal(formatCalendarDay("2024-02-29", "en"), "Feb 29, 2024");
  });

  test("is the first of its month in French, and a number like the others in English", () => {
    assert.equal(formatCalendarDay("2026-12-01", "fr"), "1er déc. 2026");
    assert.equal(formatNearDay("2026-12-01", "fr", "2026-12-15"), "1er déc.");
    assert.equal(formatNearDay("2027-01-01", "fr", "2026-12-15"), "1er janv. 2027");
    assert.equal(formatDay("2026-08-01T12:00:00.000Z", "fr"), "1er août");
    assert.deepEqual(
      ["2026-12-10", "2026-12-11", "2026-12-21", "2026-12-31"].map((day) => formatNearDay(day, "fr", "2026-12-15")),
      ["10 déc.", "11 déc.", "21 déc.", "31 déc."],
    );
    assert.equal(formatNearDay("2026-12-01", "en", "2026-12-15"), "Dec 1");
  });

  test("is the same day on a phone far to the west and far to the east", async () => {
    for (const zone of ["Pacific/Honolulu", "America/Los_Angeles", "Africa/Dakar", "Asia/Tokyo", "Pacific/Kiritimati"]) {
      process.env.TZ = zone;
      assert.equal(new Intl.DateTimeFormat().resolvedOptions().timeZone, zone, "this computer follows the zone it is given");
      // Another phone, which has written nothing yet: what it writes with is made in its own zone.
      const phone = await import(`./format.ts?${zone}`);
      assert.equal(phone.formatCalendarDay("2024-09-12", "en"), "Sep 12, 2024", zone);
      assert.equal(phone.formatCalendarDay("2024-01-01", "fr"), "1er janv. 2024", zone);
      assert.equal(phone.formatCalendarDay("2024-12-31", "en"), "Dec 31, 2024", zone);
      assert.equal(phone.formatMonthTitle("2024-01", "en", true), "January 2024", zone);
    }
  });

  test("what is not a day written by the server is shown as it is", () => {
    assert.equal(formatCalendarDay("nonsense", "en"), "nonsense");
    assert.equal(formatCalendarDay("2024-9-12", "en"), "2024-9-12");
    assert.equal(formatCalendarDay("", "fr"), "");
  });

  test("a language the phone cannot write dates in still shows the day, as it is typed in the app", () => {
    assert.equal(formatCalendarDay("2024-09-12", "not a language"), "12/09/2024");
  });
});

describe("a moment", () => {
  test("is said on the phone's own clock, also after the phone has moved to another zone", () => {
    process.env.TZ = "Africa/Dakar";
    assert.equal(formatTime("2026-12-14T21:32:00.000Z", "fr"), "21:32");
    assert.equal(formatDay("2026-12-14T21:32:00.000Z", "fr"), "14 décembre");
    process.env.TZ = "Asia/Tokyo";
    assert.equal(formatTime("2026-12-14T21:32:00.000Z", "fr"), "6:32");
    assert.equal(formatDay("2026-12-14T21:32:00.000Z", "fr"), "15 décembre");
  });
});

describe("an hour of the day", () => {
  // Some writers put a narrow space before AM and PM.
  const plainSpaces = (text) => text.replace(/[\u00a0\u202f]/g, " ");

  test("is written as the language does, and is the same hour wherever the phone is", async () => {
    for (const zone of ["America/Los_Angeles", "Africa/Dakar", "Asia/Tokyo"]) {
      process.env.TZ = zone;
      const phone = await import(`./format.ts?hour=${zone}`);
      assert.equal(plainSpaces(phone.formatClock("15:00", "en")), "3:00 PM", zone);
      assert.equal(plainSpaces(phone.formatClock("00:05", "en")), "12:05 AM", zone);
      assert.equal(phone.formatClock("15:00", "fr"), "15:00", zone);
      assert.equal(phone.formatClock("07:30", "fr"), "7:30", zone);
    }
  });

  test("by itself, to choose from, is as short as it can be", () => {
    assert.deepEqual(
      [0, 1, 11, 12, 13, 23].map((hour) => formatHour(hour, "en")),
      ["12 AM", "1 AM", "11 AM", "12 PM", "1 PM", "11 PM"],
    );
    assert.deepEqual(
      [0, 7, 12, 23].map((hour) => formatHour(hour, "fr")),
      ["0 h", "7 h", "12 h", "23 h"],
    );
  });

  test("what is not an hour is shown as it is, and a language without words for hours still shows it", () => {
    assert.equal(formatClock("soon", "en"), "soon");
    assert.equal(formatClock("", "fr"), "");
    assert.equal(formatClock("15:00", "not a language"), "15:00");
  });
});

describe("a long list", () => {
  // Makes `work` do its writing with writers that are counted.
  const writersMadeBy = (work) => {
    const { DateTimeFormat, NumberFormat } = Intl;
    let made = 0;
    const counted = (Writer) =>
      class extends Writer {
        constructor(...options) {
          super(...options);
          made += 1;
        }
      };
    Intl.DateTimeFormat = counted(DateTimeFormat);
    Intl.NumberFormat = counted(NumberFormat);
    try {
      work();
    } finally {
      Object.assign(Intl, { DateTimeFormat, NumberFormat });
    }
    return made;
  };

  test("is written with the same writers from its first line to its last: a phone takes a hundred times longer to make one than to use it", () => {
    const line = (place) => {
      const day = `2026-${String(1 + (place % 12)).padStart(2, "0")}-${String(1 + (place % 28)).padStart(2, "0")}`;
      return [
        formatCalendarDay(day, "en"),
        formatNearDay(day, "en", "2026-12-14"),
        formatMonthTitle(day.slice(0, 7), "en", true),
        formatMonthTitle(day.slice(0, 7), "en", false),
        formatNumber(place / 7, "en"),
        formatMoney(place * 1250, "en"),
      ];
    };
    const writers = writersMadeBy(() => {
      for (let place = 0; place < 100; place += 1) {
        line(place);
      }
    });
    assert.ok(writers <= line(0).length, `${writers} writers for 100 lines`);
  });
});

describe("a day of these last months", () => {
  test("is written without its year when it is of this year, and with it otherwise", () => {
    assert.equal(formatNearDay("2026-11-09", "en", "2026-12-14"), "Nov 9");
    assert.equal(formatNearDay("2026-11-09", "fr", "2026-12-14"), "9 nov.");
    assert.equal(formatNearDay("2026-01-01", "en", "2026-12-31"), "Jan 1");
    assert.equal(formatNearDay("2025-12-20", "en", "2026-01-05"), "Dec 20, 2025", "last month, but of another year");
    assert.equal(formatNearDay("2025-12-20", "fr", "2026-01-05"), "20 déc. 2025");
  });

  test("what is not a day is shown as it is, and a language without words for dates still shows the day", () => {
    assert.equal(formatNearDay("nonsense", "en", "2026-12-14"), "nonsense");
    assert.equal(formatNearDay("2026-11-09", "not a language", "2026-12-14"), "09/11");
    assert.equal(formatNearDay("2025-11-09", "not a language", "2026-12-14"), "09/11/2025");
  });
});

describe("the two ends of a stretch of days", () => {
  const today = "2026-12-14";

  test("are their months when both are of this year", () => {
    assert.deepEqual(formatStretch("2026-06-09", "2026-12-09", "en", today), { start: "Jun", end: "Dec" });
    assert.deepEqual(formatStretch("2026-06-09", "2026-12-09", "fr", today), { start: "juin", end: "déc." });
    assert.deepEqual(formatStretch("2026-11-30", "2026-12-01", "en", today), { start: "Nov", end: "Dec" }, "two days that follow each other, of two months");
  });

  test("have their years as soon as one of them is of another year", () => {
    assert.deepEqual(formatStretch("2025-06-09", "2026-12-09", "en", today), { start: "Jun 2025", end: "Dec 2026" });
    assert.deepEqual(formatStretch("2025-06-09", "2026-12-09", "fr", today), { start: "juin 2025", end: "déc. 2026" });
    assert.deepEqual(formatStretch("2024-03-02", "2024-11-20", "en", today), { start: "Mar 2024", end: "Nov 2024" }, "both of a year that is over");
    assert.deepEqual(formatStretch("2025-12-20", "2026-01-05", "en", "2026-01-06"), { start: "Dec 2025", end: "Jan 2026" });
  });

  test("are days when both are of the same month", () => {
    assert.deepEqual(formatStretch("2026-12-01", "2026-12-14", "en", today), { start: "Dec 1", end: "Dec 14" });
    assert.deepEqual(formatStretch("2026-12-01", "2026-12-14", "fr", today), { start: "1er déc.", end: "14 déc." });
    assert.deepEqual(formatStretch("2024-12-01", "2024-12-14", "en", today), { start: "Dec 1, 2024", end: "Dec 14, 2024" });
    assert.deepEqual(
      formatStretch("2025-12-01", "2026-12-14", "en", today),
      { start: "Dec 2025", end: "Dec 2026" },
      "the same month of two years is two months",
    );
  });

  test("what is not a day is shown as it is, and a language without words for dates still shows the months", () => {
    assert.deepEqual(formatStretch("nonsense", "2026-12-09", "en", today), { start: "nonsense", end: "Dec 2026" });
    assert.deepEqual(formatStretch("2026-06-09", "2026-12-09", "not a language", today), { start: "06", end: "12" });
    assert.deepEqual(formatStretch("2025-06-09", "2026-12-09", "not a language", today), { start: "06/2025", end: "12/2026" });
  });
});

describe("a number", () => {
  test("a change has its sign before it, and none when nothing changed", () => {
    assert.equal(formatSigned(2.1, "en"), "+2.1");
    assert.equal(formatSigned(2.1, "fr"), "+2,1");
    assert.equal(formatSigned(-0.4, "en"), "\u22120.4", "with the minus sign, not a hyphen");
    assert.equal(formatSigned(-12, "fr"), "\u221212");
    assert.equal(formatSigned(0, "en"), "0");
  });

  test("has the decimal sign of the language, and no zeros after it", () => {
    assert.equal(formatNumber(54.5, "en"), "54.5");
    assert.equal(formatNumber(54.5, "fr"), "54,5");
    assert.equal(formatNumber(54, "fr"), "54");
    assert.equal(formatNumber(54.04, "en"), "54");
    assert.equal(formatNumber(54.25, "en", 2), "54.25");
  });

  test("a language the phone cannot write numbers in still shows it", () => {
    assert.equal(formatNumber(54.5, "not a language"), "54.5");
    assert.equal(formatNumber(54.26, "not a language"), "54.3");
  });
});

describe("an amount of money", () => {
  // French groups the thousands with a narrow space that is never broken, English with a comma.
  const plainSpaces = (text) => text.replace(/[\u00a0\u202f]/g, " ");

  test("is a whole number of CFA francs, its thousands grouped as the language does", () => {
    assert.equal(plainSpaces(formatMoney(85000, "en")), "85,000 FCFA");
    assert.equal(plainSpaces(formatMoney(85000, "fr")), "85 000 FCFA");
    assert.equal(plainSpaces(formatMoney(0, "en")), "0 FCFA");
    assert.equal(plainSpaces(formatMoney(1450000, "fr")), "1 450 000 FCFA");
    assert.equal(plainSpaces(formatMoney(999, "fr")), "999 FCFA");
  });

  test("an amount with cents is written without them", () => {
    assert.equal(plainSpaces(formatMoney(85000.4, "en")), "85,000 FCFA");
  });

  test("of one unit keeps its decimals when it is small", () => {
    assert.equal(formatPrice(300, "en"), "300\u00a0FCFA");
    assert.equal(formatPrice(333.33, "fr"), "333\u00a0FCFA");
    assert.equal(formatPrice(0.55, "fr"), "0,55\u00a0FCFA");
    assert.equal(formatPrice(15000, "en"), "15,000\u00a0FCFA");
  });

  test("what is left of it has its sign", () => {
    assert.equal(plainSpaces(formatSignedMoney(235000, "en")), "+235,000 FCFA");
    assert.equal(plainSpaces(formatSignedMoney(-120000, "fr")), "\u2212120 000 FCFA");
    assert.equal(plainSpaces(formatSignedMoney(0, "en")), "0 FCFA");
  });

  test("is never cut in two at the end of a line: its currency stays with its number", () => {
    for (const language of ["en", "fr"]) {
      assert.ok(!formatMoney(1450000, language).includes(" "), language);
      assert.ok(!formatSignedMoney(-1450000, language).includes(" "), language);
    }
  });
});

describe("a month over what it holds", () => {
  test("begins with a capital, with its year when it is asked", () => {
    assert.equal(formatMonthTitle("2026-12", "en", true), "December 2026");
    assert.equal(formatMonthTitle("2026-12", "fr", true), "D\u00e9cembre 2026");
    assert.equal(formatMonthTitle("2026-08", "fr", false), "Ao\u00fbt");
    assert.equal(formatMonthTitle("2026-01", "en", false), "January");
  });

  test("what is not a month is shown as it is, and a language without words for dates still shows the month", () => {
    assert.equal(formatMonthTitle("nonsense", "en", true), "nonsense");
    assert.equal(formatMonthTitle("2026-03", "not a language", true), "03/2026");
    assert.equal(formatMonthTitle("2026-03", "not a language", false), "03");
  });
});
