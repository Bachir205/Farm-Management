// What the app can say about the sync, from the last answer and what the
// phone still holds. Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { lastSyncAge, retryDelay, syncStatus } from "./sync-status.ts";

const empty = { waiting: 0, refused: 0 };
const queued = { waiting: 2, refused: 0 };
const ok = { ok: true };
const offline = { ok: false, error: "offline" };
const error = { ok: false, error: "unknown" };

describe("the sync status on screen", () => {
  test("only a completed check and a known empty queue mean up to date", () => {
    assert.equal(syncStatus(undefined, false, ok), null, "still counting the changes of this account");
    assert.equal(syncStatus(empty, false, null), null, "the server has not answered yet");
    assert.equal(syncStatus(empty, true, null), null, "the first pull sends nothing");
    assert.equal(syncStatus(empty, true, ok), null, "checking for updates is not sending either");
    assert.equal(syncStatus(empty, false, ok), "upToDate");
  });

  test("counts changes as sending only while a run is under way, including the next try", () => {
    assert.equal(syncStatus(queued, false, null), "waiting");
    for (const previous of [null, ok, offline, error]) {
      assert.equal(syncStatus(queued, true, previous), "sending");
    }
    assert.equal(syncStatus(queued, false, ok), "waiting", "a good run can leave work for the next one");
  });

  test("a failed reading matters even when nothing waits, and a server error is not a lost connection", () => {
    for (const counts of [empty, queued]) {
      assert.equal(syncStatus(counts, false, offline), "offline");
      assert.equal(syncStatus(counts, false, error), "error");
    }
  });

  test("a refusal rules out up to date without hiding what is happening to other changes", () => {
    assert.equal(syncStatus({ waiting: 0, refused: 1 }, false, ok), null);
    assert.equal(syncStatus({ waiting: 1, refused: 1 }, true, ok), "sending");
    assert.equal(syncStatus({ waiting: 1, refused: 1 }, false, offline), "offline");
  });

  test("tries again less often, at most a minute apart, until no work is left to send", () => {
    assert.deepEqual([1, 2, 3, 4, 5, 100, 0].map(retryDelay), [10000, 20000, 40000, 60000, 60000, 60000, null]);
  });
});

describe("when the phone last synced, in words", () => {
  // Moments are made from the clock of this computer, wherever it is: the days are the calendar's.
  const clock = (year, month, day, hour, minute, second = 0) => new Date(year, month - 1, day, hour, minute, second);
  const now = clock(2026, 12, 13, 14, 32, 30);
  const second = 1000;
  const minute = 60 * second;
  const before = (duration) => new Date(now.getTime() - duration).toISOString();
  const ageAt = (moment) => lastSyncAge(moment.toISOString(), now);

  test("nothing to say without a moment, or with a text that is not one", () => {
    assert.equal(lastSyncAge(null, now), null);
    assert.equal(lastSyncAge("", now), null);
    assert.equal(lastSyncAge("yesterday", now), null);
  });

  test("the last minute is just now, also when the clock is a few seconds behind the moment", () => {
    for (const duration of [0, 20 * second, 59 * second, -5 * second, -59 * second]) {
      assert.deepEqual(lastSyncAge(before(duration), now), { said: "justNow" }, `${duration / second} s ago`);
    }
  });

  test("the last hour is counted in whole minutes", () => {
    const minutesAgo = (duration) => lastSyncAge(before(duration), now);
    assert.deepEqual(minutesAgo(minute), { said: "minutesAgo", minutes: 1 });
    assert.deepEqual(minutesAgo(2 * minute - second), { said: "minutesAgo", minutes: 1 });
    assert.deepEqual(minutesAgo(2 * minute), { said: "minutesAgo", minutes: 2 });
    assert.deepEqual(minutesAgo(60 * minute - second), { said: "minutesAgo", minutes: 59 });
    // Half past midnight, twenty minutes after a sync of the evening before.
    assert.deepEqual(lastSyncAge(clock(2026, 12, 12, 23, 55).toISOString(), clock(2026, 12, 13, 0, 15)), { said: "minutesAgo", minutes: 20 });
  });

  test("before that it is the day: today, yesterday, then the date", () => {
    assert.deepEqual(lastSyncAge(before(60 * minute), now), { said: "today" });
    assert.deepEqual(ageAt(clock(2026, 12, 13, 0, 0)), { said: "today" });
    assert.deepEqual(ageAt(clock(2026, 12, 12, 23, 59, 59)), { said: "yesterday" });
    assert.deepEqual(ageAt(clock(2026, 12, 12, 0, 0)), { said: "yesterday" });
    assert.deepEqual(ageAt(clock(2026, 12, 11, 23, 59, 59)), { said: "onDay" });
    assert.deepEqual(ageAt(clock(2025, 12, 13, 14, 32)), { said: "onDay" }, "the same day a year before");
    // The day before the first of the year is yesterday too.
    assert.deepEqual(lastSyncAge(clock(2026, 12, 31, 18, 0).toISOString(), clock(2027, 1, 1, 9, 0)), { said: "yesterday" });
  });

  test("a moment ahead of a clock that was set back is said by its day, never as minutes ago", () => {
    assert.deepEqual(lastSyncAge(before(-90 * minute), now), { said: "today" });
    assert.deepEqual(ageAt(clock(2026, 12, 14, 9, 0)), { said: "onDay" });
  });
});

test("17 opening a screen shares an in-flight run, but a saved edit still queues a follow-up", async () => {
  const { requestRun } = await import("./sync-status.ts");
  let starts = 0;
  const start = () => {
    starts++;
    return Promise.resolve(ok);
  };
  const active = Promise.resolve(offline);
  assert.equal(requestRun(active, false, start), active);
  assert.equal(starts, 0);
  assert.deepEqual(await requestRun(active, true, start), ok);
  assert.deepEqual(await requestRun(null, false, start), ok);
  assert.equal(starts, 2);
});
