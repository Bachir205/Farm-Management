// Ids that two phones work out alike, without a connection. What two people can each write
// down of one and the same thing is then one row, not two: a feed that both put in a round,
// and what a round gave on a day. An id that is drawn (new-id.ts) would make two of it, and
// the hay of one morning would be given twice.
//
// The digit that says how an id was made is 8 for these, where it is 4 for those that are
// drawn. The task that comes after another one has such an id too (see following.ts).
const madeBy = 14;

export const isWorkedOut = (id: string): boolean => id.charAt(madeBy) === "8";

// An id out of words: the same words give the same one on every phone and in every version of
// the app, and others another one, however alike they are. Each quarter of it goes through
// all of the words by itself, from a start of its own.
const starts = [0x811c9dc5, 0x2f0b4c47, 0x9e3779b9, 0x6c62272e] as const;

function idFrom(words: string): string {
  const digits = starts
    .map((start) => {
      let mixed: number = start;
      for (let place = 0; place < words.length; place += 1) {
        mixed = Math.imul(mixed ^ words.charCodeAt(place), 0x5bd1e995);
        mixed ^= mixed >>> 15;
      }
      mixed = Math.imul(mixed ^ (mixed >>> 16), 0x85ebca6b);
      mixed = Math.imul(mixed ^ (mixed >>> 13), 0xc2b2ae35);
      return ((mixed ^ (mixed >>> 16)) >>> 0).toString(16).padStart(8, "0");
    })
    .join("");
  // As the ids of the server have it, the first digit of the fourth part is 8, 9, a or b.
  const fourth = ((parseInt(digits.charAt(16), 16) & 3) | 8).toString(16);
  return `${digits.slice(0, 8)}-${digits.slice(8, 12)}-8${digits.slice(13, 16)}-${fourth}${digits.slice(17, 20)}-${digits.slice(20)}`;
}

// One id for two things together, whichever comes first.
export const idOfBoth = (one: string, other: string): string => idFrom([one, other].sort().join(" "));

// The id of what is done with a thing on a day ("2026-12-29"): the first time there, the
// second, and so on up to 9999. Its last digits say which time.
export const idOnDay = (id: string, day: string, time: number): string => `${idFrom(`${id} ${day}`).slice(0, -4)}${String(time).padStart(4, "0")}`;

// Which time of that day an id stands for, when it follows from `base`. Null for any other id.
export function timeOnDay(id: string, base: string, day: string): number | null {
  const time = Number(id.slice(-4));
  return time > 0 && idOnDay(base, day, time) === id ? time : null;
}
