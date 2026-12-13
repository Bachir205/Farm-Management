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
