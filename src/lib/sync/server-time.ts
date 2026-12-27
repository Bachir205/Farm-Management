// The server writes a moment as "2026-12-13T02:44:32.824123+00:00", to the
// millionth of a second. The phone keeps that text as it is and hands it back
// as it is: JavaScript only counts thousandths, and a moment that went through
// it would no longer be the server's.
//
// The phone works out a moment "a little before" another one, where a few
// thousandths do not matter, and which of two came last, where they do.

const serverTime = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}(?::?\d{2})?)?$/;

// The moment in milliseconds since 1970, without what comes after the
// thousandths. null for a text that is not a moment as the server writes them.
export function serverTimeInMilliseconds(text: string): number | null {
  const parts = serverTime.exec(text.trim());
  if (!parts) {
    return null;
  }
  const [, year, month, day, hours, minutes, seconds, fraction = "", zone = "Z"] = parts;
  const milliseconds = Number(fraction.padEnd(3, "0").slice(0, 3));
  const utc = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hours), Number(minutes), Number(seconds), milliseconds);

  let offsetInMinutes = 0;
  if (zone !== "Z") {
    const digits = zone.slice(1).replace(":", "");
    offsetInMinutes = Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4) || "0");
    if (zone.startsWith("-")) {
      offsetInMinutes = -offsetInMinutes;
    }
  }
  const moment = utc - offsetInMinutes * 60000;
  return Number.isFinite(moment) ? moment : null;
}

// Moments written so that their texts are in the order of the moments, whoever
// wrote them. As they are they are not: the phone writes "….120Z" for what the
// server gives back as "….12+00:00", and "….123Z" would come after "….123456+00:00".
// Both write them in universal time. A text that is no moment keeps a place of its own.
export function momentInOrder(text: string): string {
  const fraction = /^\.(\d+)/.exec(text.slice(19))?.[1] ?? "";
  return `${text.slice(0, 19)}.${fraction.padEnd(6, "0").slice(0, 6)}`;
}

// The same in SQL, for the order of the rows of a question.
export const momentInOrderSql = (column: string) =>
  `(substr(${column}, 1, 19) || substr(case substr(${column}, 20, 1) when '.' then replace(replace(substr(${column}, 20), 'Z', ''), '+00:00', '') else '.' end || '000000', 1, 7))`;

// The moment this many seconds before a moment of the server, written so that
// the server reads it back. null when the text is not a moment.
export function momentBefore(text: string, seconds: number): string | null {
  const moment = serverTimeInMilliseconds(text);
  return moment === null ? null : new Date(moment - seconds * 1000).toISOString();
}
