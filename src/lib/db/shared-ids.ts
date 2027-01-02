// Ids that two phones work out alike, without a connection. What two people can each write
// down of one and the same thing is then one row, not two: a feed that both put in a round,
// what a round gave on a day, what the owner says of a payment, the washing that a list of
// sheep becomes, the first count of a stock, and a cleaning that is planned for one more day. An
// id that is drawn (new-id.ts) would make two of it, and the hay of one morning would be given twice.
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

// The id of the answer to what a payment is whose sale was taken back (see settlePayment):
// one for each payment, whoever gives it.
export const answerId = (paymentId: string): string => idFrom(`${paymentId} settled`);

// The id of what a task to do once becomes when somebody makes it regular (see makeRegular):
// the washing of the sheep of its list, or the cleaning of its place. Two people who both do
// that, neither knowing of the other, enter one thing. `time` counts those that were made of
// one task on purpose, one after the other. `sheep` are given only where somebody picked others
// than those of the list: that is another washing.
export const regularId = (taskId: string, kind: "cleaning" | "washing", time: number, sheep: readonly string[] = []): string =>
  idFrom([taskId, "regular", kind, time, ...[...sheep].sort()].join(" "));

// The id of what was there of a stock when it was counted first (see countFeed): one for each
// feed and each supply, whoever counts. Two people who both do have counted it once.
export const countId = (itemId: string): string => idFrom(`${itemId} counted`);

// The id of a cleaning, a service or a repair that somebody plans for a day (see planned.ts): one for
// the entry, its work and that day, whoever plans it and in whatever language. `time` counts those
// that were planned for that day one after the other, once the one before was done or removed.
export const plannedId = (itemId: string, act: string, day: string, time: number): string => idFrom([itemId, "planned", act, day, time].join(" "));

// A mark of what was said, which does not say it: the same words have the same one.
export const markOf = (words: string): string => idFrom(words);

// One id for two things together, whichever comes first.
export const idOfBoth = (one: string, other: string): string => idFrom([one, other].sort().join(" "));

// The id of what is done with a thing on a day ("2026-12-29"): the first time there, the
// second, and so on. Its last four digits say which time. The last two of them are the turn:
// the first feeding of a line that day, the second. The two before say how often that turn was
// taken back and noted anew, as an id that was taken back is not used again: 1 and 101 are
// both the first turn, and one feeding when two people noted them (0033_work_noted_twice.sql).
const turnsInADay = 100;
export const timeOf = (turn: number, again: number): number => again * turnsInADay + turn;
export const turnOf = (time: number): number => time % turnsInADay;
export const isTurn = (turn: number): boolean => turn > 0 && turn < turnsInADay;

export const idOnDay = (id: string, day: string, time: number): string => `${idFrom(`${id} ${day}`).slice(0, -4)}${String(time).padStart(4, "0")}`;

// Which time of that day an id stands for, when it follows from `base`. Null for any other id.
export function timeOnDay(id: string, base: string, day: string): number | null {
  const time = Number(id.slice(-4));
  return time > 0 && idOnDay(base, day, time) === id ? time : null;
}

// The same turn as it was noted first, whatever became of it since. The id itself for any other id.
export const firstOfTurn = (id: string): string => {
  const time = Number(id.slice(-4));
  return isWorkedOut(id) && isTurn(turnOf(time)) ? `${id.slice(0, -4)}${String(turnOf(time)).padStart(4, "0")}` : id;
};
