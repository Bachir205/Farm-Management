// A day of the calendar, as a person types it (three numbers) and as the
// server writes it ("2026-06-14"). No hour and no time zone: a birth date is
// the same day wherever the phone is. The tests run this file in Node.

// What the three parts of a date field hold while someone types.
export type DateParts = { day: string; month: string; year: string };

export const emptyDate: DateParts = { day: "", month: "", year: "" };

export const isEmptyDate = (parts: DateParts) => parts.day === "" && parts.month === "" && parts.year === "";

const twoDigits = (value: number) => String(value).padStart(2, "0");

// The day in the server's words, or null when the three parts are not a day
// of the calendar: a part missing, a 31st of June, a year of two digits.
export function dayFromParts(parts: DateParts): string | null {
  if (!/^\d{1,2}$/.test(parts.day) || !/^\d{1,2}$/.test(parts.month) || !/^\d{4}$/.test(parts.year)) {
    return null;
  }
  const day = Number(parts.day);
  const month = Number(parts.month);
  const year = Number(parts.year);
  if (year < 1900) {
    return null;
  }
  // The calendar itself says whether the day exists: a date that does not is moved to the next month.
  const onTheCalendar = new Date(Date.UTC(year, month - 1, day));
  if (onTheCalendar.getUTCFullYear() !== year || onTheCalendar.getUTCMonth() !== month - 1 || onTheCalendar.getUTCDate() !== day) {
    return null;
  }
  return `${year}-${twoDigits(month)}-${twoDigits(day)}`;
}

// The three parts of a day written by the server, to show it in a field again.
export function partsOfDay(day: string | null): DateParts {
  const parts = day ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(day) : null;
  return parts ? { day: String(Number(parts[3])), month: String(Number(parts[2])), year: parts[1] } : emptyDate;
}

// Today on the phone's own calendar, in the server's words. Days written this
// way compare as texts: a later day is a greater text.
export function dayOf(now: Date): string {
  return `${now.getFullYear()}-${twoDigits(now.getMonth() + 1)}-${twoDigits(now.getDate())}`;
}

// How many days after `from` the day `to` is: 0 for the same day, less than 0
// when it is before. Null when one of the two is not a day written as the
// server writes one.
export function daysBetween(from: string, to: string): number | null {
  const first = /^(\d{4})-(\d{2})-(\d{2})$/.exec(from);
  const second = /^(\d{4})-(\d{2})-(\d{2})$/.exec(to);
  if (!first || !second) {
    return null;
  }
  const [firstYear, firstMonth, firstDay] = first.slice(1).map(Number);
  const [secondYear, secondMonth, secondDay] = second.slice(1).map(Number);
  // Counted on a calendar without summer time: every day there has 24 hours.
  return Math.round((Date.UTC(secondYear, secondMonth - 1, secondDay) - Date.UTC(firstYear, firstMonth - 1, firstDay)) / 86400000);
}

// The day that is `days` after `day` (before it for a negative number), in
// the server's words. Null when `day` is not a day written as the server
// writes one.
export function dayAfter(day: string, days: number): string | null {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!parts) {
    return null;
  }
  const [year, month, dayOfMonth] = parts.slice(1).map(Number);
  const moved = new Date(Date.UTC(year, month - 1, dayOfMonth + days));
  return `${moved.getUTCFullYear()}-${twoDigits(moved.getUTCMonth() + 1)}-${twoDigits(moved.getUTCDate())}`;
}

export type Age = {
  // Whole years, and the whole months after them.
  years: number;
  months: number;
  // Days since the birth, for an animal that is not a month old yet.
  days: number;
};

// How old something born on that day is today. Null when the day is not known,
// or not a day. A birth that the phone's clock puts in the future is today's.
export function ageOn(birthDay: string | null, today: string): Age | null {
  const born = birthDay ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDay) : null;
  const now = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today);
  if (!born || !now) {
    return null;
  }
  const [bornYear, bornMonth, bornDay] = born.slice(1).map(Number);
  const [year, month, day] = now.slice(1).map(Number);
  // A month is whole once its day of the month is reached.
  const wholeMonths = Math.max((year - bornYear) * 12 + (month - bornMonth) - (day < bornDay ? 1 : 0), 0);
  const days = Math.max(Math.round((Date.UTC(year, month - 1, day) - Date.UTC(bornYear, bornMonth - 1, bornDay)) / 86400000), 0);
  return { years: Math.floor(wholeMonths / 12), months: wholeMonths % 12, days };
}

// Moves a 1-based calendar month (1..12) forward or back by `delta` months.
export function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const shifted = new Date(Date.UTC(year, month - 1 + delta, 1));
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1 };
}

// The days of one month arranged in Monday-first weeks, padded with null before
// the first day and after the last day so every row has 7 cells.
export function monthGrid(year: number, month: number): (string | null)[] {
  const firstDay = new Date(Date.UTC(year, month - 1, 1));
  // JS getUTCDay() is 0 for Sunday..6 for Saturday; convert to 0 for Monday..6 for Sunday.
  const leading = (firstDay.getUTCDay() + 6) % 7;
  const totalDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: (string | null)[] = Array.from({ length: leading }, () => null);
  const prefix = `${year}-${twoDigits(month)}-`;
  for (let day = 1; day <= totalDays; day += 1) {
    cells.push(`${prefix}${twoDigits(day)}`);
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }
  return cells;
}

// The next change of local calendar day. A daylight-saving transition can
// make the interval shorter or longer than a fixed number of hours.
export const untilMidnight = (now: Date) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime();
