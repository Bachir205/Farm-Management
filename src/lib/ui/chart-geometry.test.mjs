// Checks where a curve over days goes in its drawing: the scale of its
// values, the lines that help to read them, and its points on an axis of time.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { chartOf, scaleOf } from "./chart-geometry.ts";

describe("the scale of a curve", () => {
  test("is drawn around the values, not from zero, with a line at each round step", () => {
    assert.deepEqual(scaleOf([20, 27, 33.5, 40, 46, 51.9, 54]), { foot: 20, top: 54, lines: [20, 30, 40, 50] });
    assert.deepEqual(scaleOf([21, 54]), { foot: 20, top: 54, lines: [20, 30, 40, 50] }, "its foot is the round value under the lowest one");
    assert.deepEqual(scaleOf([60, 75]), { foot: 60, top: 75, lines: [60, 65, 70, 75] }, "a line may be at the very top");
    assert.deepEqual(scaleOf([45, 61]), { foot: 40, top: 61, lines: [40, 50, 60] });
  });

  test("starts at zero when the values are near it", () => {
    assert.deepEqual(scaleOf([3.2, 9.4, 18.5]), { foot: 0, top: 18.5, lines: [0, 5, 10, 15] });
    assert.deepEqual(scaleOf([19, 54]), { foot: 0, top: 54, lines: [0, 20, 40] });
  });

  test("has the step that gives the number of lines closest to three, and the finer one when two are as close", () => {
    // Every 10: four lines. Every 20: two lines.
    assert.deepEqual(scaleOf([20, 54]).lines, [20, 30, 40, 50]);
    // Every 2: five lines. Every 5: two lines.
    assert.deepEqual(scaleOf([1, 9]).lines, [0, 5]);
    // Every 20: six lines. Every 50: three lines.
    assert.deepEqual(scaleOf([70, 160]).lines, [50, 100, 150]);
  });

  test("never shows less than a fifth of the highest value: its foot goes further down when the values hardly differ", () => {
    // A fifth of 55 is 11: the scale goes down to 44 at least, and 40 is the round value under it.
    assert.deepEqual(scaleOf([53, 55]), { foot: 40, top: 55, lines: [40, 45, 50, 55] });
    assert.deepEqual(scaleOf([54, 54]), { foot: 40, top: 54, lines: [40, 45, 50] }, "a weight that did not change is a flat line, not a fault");
    assert.deepEqual(scaleOf([96.5, 95]), { foot: 70, top: 96.5, lines: [70, 80, 90] });
    // Values that differ by a fifth or more are shown from the lowest one.
    assert.deepEqual(scaleOf([44, 55]), { foot: 40, top: 55, lines: [40, 45, 50, 55] });
    assert.deepEqual(scaleOf([41, 55]), { foot: 40, top: 55, lines: [40, 45, 50, 55] });
    assert.deepEqual(scaleOf([39, 55]), { foot: 30, top: 55, lines: [30, 40, 50] });
  });

  test("has steps with a decimal for a small animal, written without what arithmetic leaves behind", () => {
    assert.deepEqual(scaleOf([3.2, 3.4]), { foot: 2.5, top: 3.4, lines: [2.5, 3] });
    assert.deepEqual(scaleOf([0.6, 0.8]), { foot: 0.4, top: 0.8, lines: [0.4, 0.6, 0.8] });
    assert.deepEqual(scaleOf([2.4, 4.9]), { foot: 2, top: 4.9, lines: [2, 3, 4] });
    // For a computer 1.4 / 0.2 is a hair under 7: the line of the top is there all the same.
    assert.deepEqual(scaleOf([1, 1.4]), { foot: 1, top: 1.4, lines: [1, 1.2, 1.4] });
    assert.deepEqual(scaleOf([2, 2.4]), { foot: 1.8, top: 2.4, lines: [1.8, 2, 2.2, 2.4] });
  });

  test("does not go under zero for values that never do", () => {
    assert.deepEqual(scaleOf([0.1, 0.1]), { foot: 0, top: 0.4, lines: [0, 0.2, 0.4] });
    assert.deepEqual(scaleOf([0, 0]), { foot: 0, top: 0.4, lines: [0, 0.2, 0.4] });
  });

  test("holds every value, with two to four lines a round step apart, for any two weights", () => {
    const seen = new Set();
    for (let low = 1; low <= 2500; low += 7) {
      for (let high = low; high <= 2500; high += 13) {
        const values = [low / 10, high / 10];
        const scale = scaleOf(values);
        const said = JSON.stringify([values, scale]);

        seen.add(scale.lines.length);
        assert.ok(scale.lines.length >= 2 && scale.lines.length <= 4, said);
        assert.equal(scale.lines[0], scale.foot, said);
        assert.ok(scale.foot >= 0 && scale.foot <= values[0], said);
        // The heaviest weight is at the top, but for an animal lighter than the smallest scale.
        assert.equal(scale.top, Math.max(values[1], 0.4), said);
        assert.ok(scale.top - scale.foot >= values[1] * 0.2 - 1e-9, said);
        assert.ok(scale.lines.at(-1) <= scale.top, said);
        const steps = scale.lines.slice(1).map((line, place) => Math.round((line - scale.lines[place]) * 1e6) / 1e6);
        assert.ok(
          steps.every((step) => step === steps[0]),
          said,
        );
        // 1, 2 or 5 times a power of ten.
        assert.match(steps[0].toExponential(), /^[125]e/, said);
        // Weights that differ by a fifth or more fill half of the height at least.
        if (values[1] - values[0] >= values[1] * 0.2) {
          assert.ok((values[1] - values[0]) / (scale.top - scale.foot) >= 0.5, said);
        }
      }
    }
    assert.deepEqual([...seen].sort(), [2, 3, 4]);
  });

  test("of no value, or of what is not a number, is a scale all the same", () => {
    assert.deepEqual(scaleOf([]), { foot: 0, top: 1, lines: [0, 1] });
    assert.deepEqual(scaleOf([Number.NaN]), { foot: 0, top: 1, lines: [0, 1] });
    assert.deepEqual(scaleOf([54, Number.POSITIVE_INFINITY]), { foot: 0, top: 1, lines: [0, 1] });
  });
});

describe("a curve in its drawing", () => {
  // Room for the points: 300 wide (from 10 to 310) and 100 high (from 10 down to 110).
  const frame = { width: 320, height: 120, top: 10, side: 10, bottom: 10 };
  // Four weighings: 30 days, then 30 more, then 60 more.
  const growth = [
    { day: "2026-01-01", value: 20 },
    { day: "2026-01-31", value: 30 },
    { day: "2026-03-02", value: 40 },
    { day: "2026-05-01", value: 60 },
  ];

  test("has its days on a real axis of time, its values on the scale, and its lines from the foot up", () => {
    assert.deepEqual(chartOf(growth, frame), {
      lines: [
        { value: 20, y: 110 },
        { value: 40, y: 60 },
        { value: 60, y: 10 },
      ],
      // The last weighing is twice as far from the third as the third is from the second.
      line: "M10 110L85 85L160 60L310 10",
      area: "M10 110L85 85L160 60L310 10L310 110L10 110Z",
      last: { x: 310, y: 10 },
    });
  });

  test("puts the points in the order of their days, and leaves what it was given as it was", () => {
    const mixed = [growth[2], growth[0], growth[3], growth[1]];
    const given = JSON.stringify(mixed);

    assert.deepEqual(chartOf(mixed, frame), chartOf(growth, frame));
    assert.equal(JSON.stringify(mixed), given);
  });

  test("goes down for an animal that loses weight, the dot on its last weight", () => {
    const loss = chartOf(
      [
        { day: "2026-09-01", value: 60 },
        { day: "2026-10-01", value: 50 },
        { day: "2026-10-31", value: 40 },
      ],
      frame,
    );
    assert.equal(loss.line, "M10 10L160 60L310 110");
    assert.deepEqual(loss.last, { x: 310, y: 110 }, "on the foot line: the drawing keeps room under it");
  });

  test("shows two weights of one day as a step", () => {
    const twice = chartOf([growth[0], { day: "2026-03-02", value: 30 }, growth[2], growth[3]], frame);
    assert.equal(twice.line, "M10 110L160 85L160 60L310 10");
  });

  test("is to a tenth of a unit of the screen", () => {
    const chart = chartOf(
      [
        { day: "2026-06-09", value: 20 },
        { day: "2026-07-09", value: 27 },
        { day: "2026-12-09", value: 54 },
      ],
      { width: 300, height: 128, top: 10, side: 8, bottom: 8 },
    );
    // 30 days of 183 across 284 units, and 7 kg of 34 up 110 units.
    assert.equal(chart.line, "M8 120L54.6 97.4L292 10");
    assert.deepEqual(chart.lines, [
      { value: 20, y: 120 },
      { value: 30, y: 87.6 },
      { value: 40, y: 55.3 },
      { value: 50, y: 22.9 },
    ]);
  });

  test("takes two days: there is no curve of one weight, nor of two weights of the same day", () => {
    assert.equal(chartOf([], frame), null);
    assert.equal(chartOf([growth[0]], frame), null);
    assert.equal(chartOf([growth[0], { day: "2026-01-01", value: 21 }], frame), null);
    assert.notEqual(chartOf([growth[0], { day: "2026-01-02", value: 21 }], frame), null);
  });

  test("leaves out what is not a day or not a number", () => {
    const withFaults = [...growth, { day: "last spring", value: 250 }, { day: "2026-13-45x", value: 1 }, { day: "2026-02-10", value: Number.NaN }];
    assert.deepEqual(chartOf(withFaults, frame), chartOf(growth, frame));
    assert.equal(chartOf([growth[0], { day: "", value: 30 }], frame), null);
  });

  test("has its lines before its width is known, and its curve once it is", () => {
    const waiting = chartOf(growth, { ...frame, width: 0 });
    assert.deepEqual(waiting, { lines: chartOf(growth, frame).lines, line: "", area: "", last: null });
    assert.deepEqual(chartOf(growth, { ...frame, width: 20 }), waiting, "a drawing with no room between its sides");
    assert.equal(chartOf(growth, { ...frame, width: 21 }).line, "M10 110L10.3 85L10.5 60L11 10");
  });

  test("draws a weight that did not change as a flat line along the top, over a scale that goes well under it", () => {
    const flat = chartOf(
      [
        { day: "2026-11-01", value: 54 },
        { day: "2026-12-01", value: 54 },
      ],
      frame,
    );
    // From 40 at the foot to 54 at the top.
    assert.equal(flat.line, "M10 10L310 10");
    assert.deepEqual(flat.lines, [
      { value: 40, y: 110 },
      { value: 45, y: 74.3 },
      { value: 50, y: 38.6 },
    ]);
  });

  test("shows a kilogram more or less as what it is: a small step, not a climb", () => {
    const steady = chartOf(
      [
        { day: "2026-11-01", value: 54 },
        { day: "2026-12-01", value: 55 },
      ],
      frame,
    );
    // From 40 to 55: one kilogram is a fifteenth of the height.
    assert.equal(steady.line, "M10 16.7L310 10");
  });
});
