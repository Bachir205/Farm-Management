// The ids that two phones work out alike. Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";

import { followingId } from "../sync/following.ts";
import { idOfBoth, idOnDay, isWorkedOut, timeOnDay } from "./shared-ids.ts";

const anId = /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("an id that is worked out", () => {
  test("is the same on every phone, whichever of the two comes first", () => {
    const [round, hay] = [randomUUID(), randomUUID()];
    assert.equal(idOfBoth(round, hay), idOfBoth(round, hay));
    assert.equal(idOfBoth(round, hay), idOfBoth(hay, round));
    assert.equal(idOnDay(hay, "2026-12-29", 1), idOnDay(hay, "2026-12-29", 1));
    // Written down, so that a later version of the app goes on making the same ones.
    const known = ["c0ffee00-1111-4222-9333-444455556666", "0badcafe-aaaa-4bbb-8ccc-ddddeeeeffff"];
    assert.equal(idOfBoth(...known), "cb5224fe-bbbb-8999-9fff-9999bbbb9999");
    assert.equal(idOnDay(known[0], "2026-12-29", 1), "c0ffee00-1111-8222-9333-6462477c6667");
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
