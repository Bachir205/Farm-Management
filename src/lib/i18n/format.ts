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
