// How values are written in the language of the app.

// A day as people write it: "19 December", "19 décembre".
export function formatDay(isoDate: string, language: string) {
  try {
    return new Intl.DateTimeFormat(language, { day: "numeric", month: "long" }).format(new Date(isoDate));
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
    return new Intl.DateTimeFormat(language, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(
      new Date(Date.UTC(year, month - 1, dayOfMonth)),
    );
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
    return new Intl.DateTimeFormat(language, { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, dayOfMonth)));
  } catch {
    return `${parts[3]}/${parts[2]}`;
  }
}

// A number as the language writes it: "54.5" in English, "54,5" in French. It
// keeps at most `decimals` digits after the point, and none that are zeros.
export function formatNumber(value: number, language: string, decimals = 1) {
  try {
    return new Intl.NumberFormat(language, { maximumFractionDigits: decimals }).format(value);
  } catch {
    // A phone that cannot write a number in the language still shows it.
    return String(Math.round(value * 10 ** decimals) / 10 ** decimals);
  }
}

// A change, with its sign before it: "+2.1", "−0.4" (the minus sign, which a
// screen reader says as one), and "0" for no change.
export function formatSigned(value: number, language: string, decimals = 1) {
  const written = formatNumber(Math.abs(value), language, decimals);
  return value > 0 ? `+${written}` : value < 0 ? `\u2212${written}` : written;
}

// An amount of the farm's money, a whole number of CFA francs: "85,000 FCFA",
// "85 000 FCFA". The sign of the currency is the same in both languages.
export function formatMoney(amount: number, language: string) {
  return `${formatNumber(amount, language, 0)} FCFA`;
}
