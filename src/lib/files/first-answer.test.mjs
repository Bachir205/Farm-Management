// Checks that something that now and then gets no answer is asked again, and
// that the first answer counts. Run with: npm run test:local
import assert from "node:assert/strict";
import { beforeEach, describe, mock, test } from "node:test";

import { firstAnswer } from "./first-answer.ts";

// Askings that are answered by hand, one after the other.
function askings() {
  const all = [];
  const ask = () => new Promise((answer, fail) => all.push({ answer, fail }));
  return { all, ask };
}
// What became of it so far: "waiting", or its answer, or its failure.
function followed(promise) {
  const seen = { now: "waiting" };
  promise.then(
    (answer) => (seen.now = answer),
    (problem) => (seen.now = `failed: ${problem.message}`),
  );
  return seen;
}
const settle = async () => {
  for (let turn = 0; turn < 5; turn += 1) {
    await Promise.resolve();
  }
};
const after = async (milliseconds) => {
  mock.timers.tick(milliseconds);
  await settle();
};

describe("something that may get no answer", () => {
  beforeEach((context) => {
    mock.timers.enable({ apis: ["setTimeout"] });
    context.after(() => mock.timers.reset());
  });

  test("is asked once when the answer comes", async () => {
    const { all, ask } = askings();
    const seen = followed(firstAnswer(ask, [100, 100]));
    await after(99);
    all[0].answer("page");
    await settle();
    assert.equal(seen.now, "page");
    await after(1000);
    assert.equal(all.length, 1);
  });

  test("is asked again when none comes, and that answer counts", async () => {
    const { all, ask } = askings();
    const seen = followed(firstAnswer(ask, [100, 100]));
    await after(100);
    assert.equal(all.length, 2);
    all[1].answer("second");
    await settle();
    assert.equal(seen.now, "second");
  });

  test("a slow answer to the first asking still counts, and what comes later changes nothing", async () => {
    const { all, ask } = askings();
    const seen = followed(firstAnswer(ask, [100, 100, 100]));
    await after(100);
    all[0].answer("slow");
    await settle();
    assert.equal(seen.now, "slow");
    all[1].fail(new Error("late"));
    await after(1000);
    assert.equal(seen.now, "slow");
    assert.equal(all.length, 2);
  });

  test("is asked again at once when it fails", async () => {
    const { all, ask } = askings();
    const seen = followed(firstAnswer(ask, [100, 100]));
    all[0].fail(new Error("lost"));
    await settle();
    assert.equal(all.length, 2);
    // The second one has all of its own time.
    await after(99);
    assert.equal(seen.now, "waiting");
    all[1].answer("page");
    await settle();
    assert.equal(seen.now, "page");
  });

  test("an asking that fails after it was given up brings no other one before its time", async () => {
    const { all, ask } = askings();
    followed(firstAnswer(ask, [100, 100, 100]));
    await after(100);
    all[0].fail(new Error("late"));
    await settle();
    assert.equal(all.length, 2);
    await after(100);
    assert.equal(all.length, 3);
  });

  test("fails with the last reason once every asking has failed", async () => {
    const { all, ask } = askings();
    const seen = followed(firstAnswer(ask, [100, 100, 100]));
    for (const reason of ["first", "second", "third"]) {
      assert.equal(seen.now, "waiting");
      all.at(-1).fail(new Error(reason));
      await settle();
    }
    assert.equal(seen.now, "failed: third");
    assert.equal(all.length, 3);
  });

  test("waits for one that is still out when the last one fails", async () => {
    const { all, ask } = askings();
    const seen = followed(firstAnswer(ask, [100, 100]));
    await after(100);
    all[1].fail(new Error("lost"));
    await settle();
    assert.equal(seen.now, "waiting");
    all[0].answer("slow");
    await settle();
    assert.equal(seen.now, "slow");
  });

  test("fails after the last wait when no answer ever comes", async () => {
    const { all, ask } = askings();
    const seen = followed(firstAnswer(ask, [100, 100, 200]));
    await after(100);
    await after(100);
    await after(199);
    assert.deepEqual([seen.now, all.length], ["waiting", 3]);
    await after(1);
    assert.equal(seen.now, "failed: No answer came.");
  });
});
