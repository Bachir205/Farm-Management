// The ids that two phones work out alike. Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";

import { followingId } from "../sync/following.ts";
import { idOfBoth, idOnDay, isWorkedOut, regularId, timeOnDay } from "./shared-ids.ts";

const anId = /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("an id that is worked out", () => {
  test("is the same on every phone, whichever of the two comes first", () => {
    const [round, hay] = [randomUUID(), randomUUID()];
    assert.equal(idOfBoth(round, hay), idOfBoth(round, hay));
    assert.equal(idOfBoth(round, hay), idOfBoth(hay, round));
    assert.equal(idOnDay(hay, "2026-12-29", 1), idOnDay(hay, "2026-12-29", 1));
    // Written down, so that a later version of the app goes on making the same ones.
    const known = ["c0ffee00-1111-4222-9333-444455556666", "0badcafe-aaaa-4bbb-8ccc-ddddeeeeffff"];
    assert.equal(idOfBoth(...known), "ab129680-cbbc-875e-8cd7-61f45ddb0a1d");
    assert.equal(idOnDay(known[0], "2026-12-29", 1), "bae5c344-087b-8b9b-bb8a-4f26a12f0001");
  });

  test("of what a task becomes is one for the task: another for a second one, for a place, and for other sheep", () => {
    const task = "aaaaaaaa-0000-4000-8000-000000000001";
    const sheep = ["bbbbbbbb-0000-4000-8000-000000000002", "bbbbbbbb-0000-4000-8000-000000000001"];
    // Written down as well: two phones with two versions of the app make one thing of one task.
    assert.equal(regularId(task, "washing", 1), "eeea0eaf-655d-8432-9822-d8de71bc4600");
    assert.equal(regularId(task, "washing", 1, sheep), regularId(task, "washing", 1, [...sheep].reverse()));
    const made = new Set();
    for (const one of [task, ...Array.from({ length: 50 }, () => randomUUID())]) {
      for (const kind of ["washing", "cleaning"]) {
        for (const time of [1, 2, 3, 11]) for (const picked of [[], sheep, sheep.slice(1)]) made.add(regularId(one, kind, time, picked));
      }
    }
    assert.equal(made.size, 51 * 2 * 4 * 3);
    for (const id of made) assert.ok(anId.test(id) && isWorkedOut(id), id);
  });

  test("says that it was not drawn, and looks like any other to the server", () => {
    for (let time = 1; time <= 200; time += 1) {
      const drawn = randomUUID();
      const worked = [idOfBoth(drawn, randomUUID()), idOnDay(drawn, "2026-12-29", time), idOnDay(idOfBoth(drawn, randomUUID()), "2027-01-01", time)];
      for (const id of worked) {
        assert.match(id, anId);
        assert.equal(isWorkedOut(id), true);
      }
      assert.equal(isWorkedOut(drawn), false);
    }
    assert.equal(isWorkedOut(followingId(randomUUID())), true);
  });

  test("is another one for another pair, another day and another time of that day", () => {
    const feeds = Array.from({ length: 12 }, () => randomUUID());
    const rounds = Array.from({ length: 12 }, () => randomUUID());
    const made = new Set();
    for (const round of rounds) {
      for (const feed of feeds) {
        const line = idOfBoth(round, feed);
        made.add(line);
        for (const day of ["2026-12-28", "2026-12-29", "2027-12-29"]) {
          for (const time of [1, 2, 10, 9999]) made.add(idOnDay(line, day, time));
        }
      }
    }
    assert.equal(made.size, 12 * 12 * (1 + 3 * 4));
  });

  test("is never one of the same thing on a later day, however often what the day before had is given again", () => {
    const line = randomUUID();
    const given = [idOnDay(line, "2026-12-28", 1)];
    for (const day of ["2026-12-29", "2026-12-30"]) given.push(idOnDay(given.at(-1), day, 1));
    assert.notEqual(given.at(-1), idOnDay(line, "2026-12-31", 1), "the 28th, the 29th and the 30th do not add up to the 31st");

    // Six weeks, in which the same is given in a round, and again as the day before had it, up to three times a day.
    const days = Array.from({ length: 42 }, (_, place) => new Date(Date.UTC(2026, 11, 1 + place)).toISOString().slice(0, 10));
    const made = new Set();
    let asked = 0;
    let before = [line];
    for (const day of days) {
      const today = [line, ...before].flatMap((base) => [1, 2, 3].map((time) => idOnDay(base, day, time)));
      asked += new Set([line, ...before]).size * 3;
      for (const id of today) made.add(id);
      before = today.slice(0, 40);
    }
    assert.equal(made.size, asked);
  });

  test("is another one for things whose own ids are alike", () => {
    const made = new Set();
    for (let number = 1; number <= 400; number += 1) {
      const base = `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
      for (const day of ["2026-12-28", "2026-12-29"]) {
        for (const time of [1, 2, 3]) made.add(idOnDay(base, day, time));
      }
    }
    assert.equal(made.size, 400 * 2 * 3);
  });

  test("gives back which time of the day it was, and nothing for an id of something else", () => {
    for (const base of [randomUUID(), idOfBoth(randomUUID(), randomUUID())]) {
      for (const time of [1, 2, 10, 137, 9999]) {
        const id = idOnDay(base, "2026-12-29", time);
        assert.equal(timeOnDay(id, base, "2026-12-29"), time);
        assert.equal(timeOnDay(id, base, "2026-12-28"), null, "another day");
        assert.equal(timeOnDay(id, randomUUID(), "2026-12-29"), null, "another thing");
      }
      assert.equal(timeOnDay(base, base, "2026-12-29"), null);
    }
  });
});
