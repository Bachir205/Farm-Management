// What the app can say about the sync, from the last answer and what the
// phone still holds. Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { retryDelay, syncStatus } from "./sync-status.ts";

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
