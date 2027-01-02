// How values are written in the language of the app.

// A phone takes a hundred times longer to make one of its writers than to use
// it, and a list or a report writes many lines: each writer is made once, and kept.
function keptOf<Writer>(make: (language: string, options: Intl.DateTimeFormatOptions & Intl.NumberFormatOptions) => Writer) {
  const kept = new Map<string, Writer>();
  return (language: string, options: Intl.DateTimeFormatOptions & Intl.NumberFormatOptions) => {
    const key = `${language} ${JSON.stringify(options)}`;
    const writer = kept.get(key) ?? make(language, options);
    kept.set(key, writer);
    return writer;
  };
}
const numberWriter = keptOf((language, options) => new Intl.NumberFormat(language, options));
// For days of the calendar alone, which are written in no time zone. A writer
// that follows the phone's own clock is made each time: a phone can change its zone.
const calendarWriter = keptOf((language, options) => new Intl.DateTimeFormat(language, { ...options, timeZone: "UTC" }));

// French counts the first day of a month as such, and the others by their number: "1er déc.", "2 déc.".
const withItsFirst = (written: string, language: string) => (language === "fr" ? written.replace(/^1(?=\s)/, "1er") : written);

// A day as people write it: "19 December", "19 décembre".
export function formatDay(isoDate: string, language: string) {
  try {
    return withItsFirst(new Intl.DateTimeFormat(language, { day: "numeric", month: "long" }).format(new Date(isoDate)), language);
  } catch {
    // A phone that cannot write dates in words still shows the day.
    return isoDate.slice(0, 10);
  }
}

// A time of day as the language writes it, on the phone's own clock: "2:32 PM", "14:32".
export function formatTime(isoMoment: string, language: string) {
  const moment = new Date(isoMoment);
  try {
    return new Intl.DateTimeFormat(language, { hour: "numeric", minute: "2-digit" }).format(moment);
  } catch {
    // A phone that cannot write a time in the language still shows the hour and the minutes.
    return `${String(moment.getHours()).padStart(2, "0")}:${String(moment.getMinutes()).padStart(2, "0")}`;
  }
}

// An hour of the day that is nobody's clock in particular ("15:00", as the hour of a
// task is kept): "3:00 PM", "15:00".
export function formatClock(hour: string, language: string) {
  const parts = /^(\d{2}):(\d{2})$/.exec(hour);
  if (!parts) {
    return hour;
  }
  try {
    return calendarWriter(language, { hour: "numeric", minute: "2-digit" }).format(new Date(Date.UTC(2026, 0, 1, Number(parts[1]), Number(parts[2]))));
  } catch {
    return hour;
  }
}

// One of the 24 hours of the day by itself, to choose from: "7 AM", "7 h".
export function formatHour(hour: number, language: string) {
  return language === "en" ? `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}` : `${hour} h`;
}

// A day of the calendar with its year, as the server writes it ("2024-09-12"):
// "Sep 12, 2024", "12 sept. 2024". Such a day has no hour and no time zone: it
// is written as it is, wherever the phone is.
export function formatCalendarDay(day: string, language: string) {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!parts) {
    return day;
  }
  const [year, month, dayOfMonth] = parts.slice(1).map(Number);
  try {
    const written = calendarWriter(language, { day: "numeric", month: "short", year: "numeric" }).format(new Date(Date.UTC(year, month - 1, dayOfMonth)));
    return withItsFirst(written, language);
  } catch {
    // A phone that cannot write dates in words still shows the day, as it is typed in the app.
    return `${parts[3]}/${parts[2]}/${parts[1]}`;
  }
}

// The same day, without its year when it is of the year of `today`: "Nov 9",
// "9 nov.". For a day that is said beside others of the last months, such as
// the weighing before this one.
export function formatNearDay(day: string, language: string, today: string) {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!parts || parts[1] !== today.slice(0, 4)) {
    return formatCalendarDay(day, language);
  }
  const [year, month, dayOfMonth] = parts.slice(1).map(Number);
  try {
    return withItsFirst(calendarWriter(language, { day: "numeric", month: "short" }).format(new Date(Date.UTC(year, month - 1, dayOfMonth))), language);
  } catch {
    return `${parts[3]}/${parts[2]}`;
  }
}

// The month of a day, in short ("Jun", "juin"), with its year when asked ("Jun 2025").
function formatMonth(day: string, language: string, withYear: boolean) {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!parts) {
    return day;
  }
  const [year, month] = parts.slice(1).map(Number);
  try {
    return calendarWriter(language, { month: "short", year: withYear ? "numeric" : undefined }).format(new Date(Date.UTC(year, month - 1, 1)));
  } catch {
    return withYear ? `${parts[2]}/${parts[1]}` : parts[2];
  }
}

// The two ends of a stretch of days, as short as they stay clear, for the two
// ends of a curve: their months ("Jun" and "Dec"), with the years unless both
// are of the year of `today` ("Jun 2025" and "Dec 2026"). Two days of the same
// month are written as days ("Dec 1" and "Dec 14").
export function formatStretch(first: string, last: string, language: string, today: string): { start: string; end: string } {
  if (first.slice(0, 7) === last.slice(0, 7)) {
    return { start: formatNearDay(first, language, today), end: formatNearDay(last, language, today) };
  }
  const thisYear = today.slice(0, 4);
  const withYear = first.slice(0, 4) !== thisYear || last.slice(0, 4) !== thisYear;
  return { start: formatMonth(first, language, withYear), end: formatMonth(last, language, withYear) };
}

// A number as the language writes it: "54.5" in English, "54,5" in French. It
// keeps at most `decimals` digits after the point, and none that are zeros.
export function formatNumber(value: number, language: string, decimals = 1) {
  try {
    return numberWriter(language, { maximumFractionDigits: decimals }).format(value);
  } catch {
    // A phone that cannot write a number in the language still shows it.
    return String(Math.round(value * 10 ** decimals) / 10 ** decimals);
  }
}

// The sign a person of this language types before the decimals of a number.
export const decimalSignOf = (language: string) => (formatNumber(1.5, language).includes(",") ? "," : ".");

// A change, with its sign before it: "+2.1", "−0.4" (the minus sign, which a
// screen reader says as one), and "0" for no change.
export function formatSigned(value: number, language: string, decimals = 1) {
  const written = formatNumber(Math.abs(value), language, decimals);
  return value > 0 ? `+${written}` : value < 0 ? `\u2212${written}` : written;
}

// An amount of the farm's money, a whole number of CFA francs: "85,000 FCFA",
// "85 000 FCFA". The sign of the currency is the same in both languages, and
// it stays on the line of its number: the space between them is one that never breaks.
export function formatMoney(amount: number, language: string) {
  return `${formatNumber(amount, language, 0)}\u00a0FCFA`;
}

// What one unit of something costs: a small price keeps its decimals, as it would be nothing without them.
export const formatPrice = (price: number, language: string) => `${formatNumber(price, language, price < 10 ? 2 : 0)}\u00a0FCFA`;

// The same with its sign before it, for what is left once everything is
// counted, or for an amount that came in or went out: "+235,000 FCFA", "−12,500 FCFA".
export function formatSignedMoney(amount: number, language: string) {
  return `${formatSigned(amount, language, 0)}\u00a0FCFA`;
}

// A month as it is written over what it holds ("2026-12"): "December 2026",
// "Décembre 2026", and without its year where that is said already.
export function formatMonthTitle(month: string, language: string, withYear: boolean) {
  const parts = /^(\d{4})-(\d{2})$/.exec(month);
  if (!parts) {
    return month;
  }
  try {
    const written = calendarWriter(language, { month: "long", year: withYear ? "numeric" : undefined }).format(
      new Date(Date.UTC(Number(parts[1]), Number(parts[2]) - 1, 1)),
    );
    // French writes its months without a capital, but this one begins a line.
    return `${written.charAt(0).toUpperCase()}${written.slice(1)}`;
  } catch {
    // A phone that cannot write dates in words still shows the month.
    return withYear ? `${parts[2]}/${parts[1]}` : parts[2];
  }
}
