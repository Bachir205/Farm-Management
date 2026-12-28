// Ids that two phones work out alike, without a connection. What two people can each write
// down of one and the same thing is then one row, not two: a feed that both put in a round,
// and what a round gave on a day. An id that is drawn (new-id.ts) would make two of it, and
// the hay of one morning would be given twice.
//
// The digit that says how an id was made is 8 for these, where it is 4 for those that are
// drawn. The task that comes after another one has such an id too (see following.ts).
const madeBy = 14;
const variant = 19;

export const isWorkedOut = (id: string): boolean => id.charAt(madeBy) === "8";

// One id out of two, digit by digit: another pair gives another one, as both were drawn.
export function idOfBoth(one: string, other: string): string {
  const mixed = Array.from(one, (digit, place) => (digit === "-" ? digit : (parseInt(digit, 16) ^ parseInt(other.charAt(place), 16)).toString(16)));
  mixed[madeBy] = "8";
  // As the ids of the server have it: 8, 9, a or b.
  mixed[variant] = ((parseInt(mixed[variant], 16) & 3) | 8).toString(16);
  return mixed.join("");
}

// The id of what is done with a thing on a day ("2026-12-29"): the first time there, the
// second, and so on up to 9999.
export const idOnDay = (id: string, day: string, time: number): string =>
  idOfBoth(id, `00000000-0000-0000-0000-${day.replaceAll("-", "")}${String(time).padStart(4, "0")}`);

// Which time of that day an id stands for, when it follows from `base`. Null for any other id.
export function timeOnDay(id: string, base: string, day: string): number | null {
  const time = Number(idOfBoth(id, base).slice(-4));
  return time > 0 && idOnDay(base, day, time) === id ? time : null;
}
