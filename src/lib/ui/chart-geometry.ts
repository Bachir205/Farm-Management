// Where a curve over days goes in its drawing: the scale of its values, the
// lines that help to read them, and the path through its points. Arithmetic
// only: LineChart draws what this file says, and the tests run it in Node, so
// it takes values from files named by their path with the ".ts" at the end.
import { daysBetween } from "../calendar-date.ts";

// One value on one day.
export type ChartPoint = {
  // In the server's words ("2026-12-14").
  day: string;
  value: number;
};

// The values a drawing shows, and the ones that get a line to read the others by.
export type ChartScale = {
  // The value at the foot of the drawing: its lowest line.
  foot: number;
  // The value at its top.
  top: number;
  // The values that get a line and their number, from the foot up.
  lines: number[];
};

// A drawing never shows less than a fifth of its highest value: the weight of
// a grown animal moves by a kilogram or two from one weighing to the next, and
// that must not look like a climb.
const leastShare = 0.2;

// The smallest step between two lines: the values of the app have one decimal.
const smallestStep = 0.1;

// How many lines a drawing wishes for: enough to read a value, few enough to stay light.
const wishedLines = 3;

// Rounds away what arithmetic on decimals leaves behind (0.1 + 0.2 is not 0.3).
const tidy = (value: number) => Math.round(value * 1e6) / 1e6;

// The scale for these values. It is drawn around them, not from zero, which
// would flatten the growth of a lamb: its top is the highest value, and its
// foot the round value under the lowest one, or further down when the values
// hardly differ. The lines are a round step apart (1, 2 or 5 times a power of
// ten): the step that gives the number of lines closest to three, and two at
// least.
export function scaleOf(values: readonly number[]): ChartScale {
  const lowest = Math.min(...values);
  const highest = Math.max(...values);
  if (!Number.isFinite(lowest) || !Number.isFinite(highest)) {
    // No value, or what is not a number: there is nothing to read.
    return { foot: 0, top: 1, lines: [0, 1] };
  }

  // What the scale shows at least, down from the highest value: values that
  // hardly differ leave it to the foot to go further down. Never less than
  // four of the smallest steps, for values close to zero.
  const least = Math.max(Math.abs(highest) * leastShare, Math.abs(lowest) * leastShare, smallestStep * 4);
  let low = Math.min(lowest, highest - least);
  if (lowest >= 0 && low < 0) {
    // Values that are never under zero are not drawn on a scale that goes under it.
    low = 0;
  }
  const high = Math.max(highest, low + least);

  let best: { step: number; firstLine: number; count: number } | null = null;
  const largestStep = Math.max(Math.abs(high), Math.abs(low)) * 2;
  for (let power = smallestStep; power <= largestStep; power *= 10) {
    for (const step of [power, power * 2, power * 5]) {
      // The whole steps under each end: a little is added first, for what decimals lose (0.6 / 0.2 is a hair under 3).
      const firstLine = Math.floor(low / step + 1e-9);
      const count = Math.floor(high / step + 1e-9) - firstLine + 1;
      // The finer step wins when two are as close to the wish.
      if (count >= 2 && (best === null || Math.abs(count - wishedLines) < Math.abs(best.count - wishedLines))) {
        best = { step, firstLine, count };
      }
    }
  }
  if (best === null) {
    // The smallest step alone already gives four lines to what is shown.
    throw new Error("No step gives two lines to this scale.");
  }
  const { step, firstLine, count } = best;
  const lines = Array.from({ length: count }, (_, place) => tidy((firstLine + place) * step));
  return { foot: lines[0], top: tidy(high), lines };
}

// The drawing a curve goes in, in the units of the screen.
export type ChartFrame = {
  // Its size. A width of 0 is a drawing whose room is not known yet.
  width: number;
  height: number;
  // The room kept free above the highest point, and beside the first and the
  // last one: the line has a thickness, and the last point a dot.
  top: number;
  side: number;
  // The room under the foot line, for the half of a dot that sits on it.
  bottom: number;
};

export type Chart = {
  // The lines that help to read the values, from the foot up, each with the
  // place of its value from the top of the drawing.
  lines: { value: number; y: number }[];
  // The line through the points, the first day first, and the surface under it
  // down to the foot, as SVG paths. Empty while the width is not known.
  line: string;
  area: string;
  // Where the last point is: it gets a dot.
  last: { x: number; y: number } | null;
};

// To a tenth of a unit of the screen: finer than a phone shows, and short to write.
const rounded = (place: number) => Math.round(place * 10) / 10;

// A point with its place in the drawing.
export type ChartPlace = ChartPoint & { x: number; y: number };

// The points that make a curve, the first day first, with the scale of their values and the days
// from the first to the last. Null when they make none: it takes two days.
function curveOf(points: readonly ChartPoint[], frame: ChartFrame) {
  const inOrder = points
    .filter((point) => Number.isFinite(point.value) && daysBetween(point.day, point.day) !== null)
    // Days written as the server writes them compare as texts. Two points of one day keep their order.
    .sort((one, other) => (one.day < other.day ? -1 : one.day > other.day ? 1 : 0));
  if (inOrder.length < 2) {
    return null;
  }
  const firstDay = inOrder[0].day;
  const days = daysBetween(firstDay, inOrder[inOrder.length - 1].day) ?? 0;
  if (days === 0) {
    return null;
  }

  const scale = scaleOf(inOrder.map((point) => point.value));
  const footY = frame.height - frame.bottom;
  const yOf = (value: number) => rounded(frame.top + ((scale.top - value) / (scale.top - scale.foot)) * (footY - frame.top));
  const room = frame.width - 2 * frame.side;
  const places: ChartPlace[] =
    room > 0
      ? inOrder.map(({ day, value }) => ({
          day,
          value,
          x: rounded(frame.side + ((daysBetween(firstDay, day) ?? 0) / days) * room),
          y: yOf(value),
        }))
      : [];
  return { scale, footY, yOf, places };
}

// Where everything of a curve goes in its drawing. The days are on a real
// axis of time: two points three months apart are three months apart on it.
// The points are put in the order of their days, whatever order they come in.
// Null when they make no curve.
export function chartOf(points: readonly ChartPoint[], frame: ChartFrame): Chart | null {
  const curve = curveOf(points, frame);
  if (!curve) {
    return null;
  }
  const { scale, footY, yOf, places } = curve;
  const lines = scale.lines.map((value) => ({ value, y: yOf(value) }));
  if (places.length === 0) {
    return { lines, line: "", area: "", last: null };
  }
  const line = places.map((place, index) => `${index === 0 ? "M" : "L"}${place.x} ${place.y}`).join("");
  const { x, y } = places[places.length - 1];
  return { lines, line, area: `${line}L${x} ${footY}L${places[0].x} ${footY}Z`, last: { x, y } };
}

// The points of the curve with their places, in the order of their days. None while it is not drawn.
export const placesOf = (points: readonly ChartPoint[], frame: ChartFrame): ChartPlace[] => curveOf(points, frame)?.places ?? [];

// Which of them a finger is on, `x` along the drawing: the nearest one, and of two as near the
// later one. A finger beside the curve is on its first or its last point. Null when there is none.
export function nearestPlace(places: readonly ChartPlace[], x: number | undefined): number | null {
  if (x === undefined || !Number.isFinite(x)) {
    return null;
  }
  let nearest: number | null = null;
  for (const [index, place] of places.entries()) {
    if (nearest === null || Math.abs(place.x - x) <= Math.abs(places[nearest].x - x)) {
      nearest = index;
    }
  }
  return nearest;
}

// Where the words of a marked point go: along the top of the drawing, where the finger does not
// hide them, in the middle of the point and between the two ends. A point that is up there itself
// has them beside it, and at the foot of the drawing when they fit on neither side. `around` is
// what is kept free around the point, for the ring that marks it.
export function wordsPlace(
  place: { x: number; y: number },
  words: { width: number; height: number },
  frame: ChartFrame,
  around: number,
): { left: number; top: number } {
  const furthest = Math.max(0, frame.width - words.width);
  const inTheMiddle = Math.min(Math.max(0, place.x - words.width / 2), furthest);
  if (place.y - around >= words.height) {
    return { left: inTheMiddle, top: 0 };
  }
  const before = place.x - around - words.width;
  if (before >= 0) {
    return { left: before, top: 0 };
  }
  const after = place.x + around;
  if (after <= furthest) {
    return { left: after, top: 0 };
  }
  return { left: inTheMiddle, top: frame.height - frame.bottom - words.height };
}
