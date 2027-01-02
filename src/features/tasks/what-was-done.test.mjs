// Checks the days that the lists of what is to do speak of, one rule for all of them, and the
// three things that can be done about work that is over: a task is opened again, work that comes
// back is planned for another day and what was noted stays, or entries that were chosen are taken
// back, and no other. On two phones, without a connection and after it, with a real Postgres.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { followingId } from "../../lib/sync/following.ts";
import { farmWithPhones, fails, nothingWaits, ok } from "../../lib/sync/testing/farm-with-phones.mjs";
import { addTask, addUpkeep, newServer, serverRows } from "../../lib/sync/testing/phone-and-server.mjs";
import { readUpkeepDone, recordUpkeep, undoUpkeepEntries } from "../farm/upkeep/upkeep-records.ts";
import { attendBuckets, bucketOf, completeTask, countToDo, createTask, doneOf, lastDayOfWeek, readBoard, reopenTask, toAttend } from "./task-records.ts";

const today = "2026-12-15";
let server;
before(async () => {
  server = await newServer();
});
after(() => server.close());

const titles = (items) => items.map((item) => (item.source === "task" ? item.task.title : `${item.source} ${item.name}`));
const lists = (board) => Object.fromEntries([...attendBuckets, "upcoming"].map((bucket) => [bucket, titles(board[bucket])]));

describe("today, the next seven days, and later", () => {
  test("are one rule: today alone is today, tomorrow to the seventh day come next, the eighth is later, over a year and a leap day", () => {
    for (const [from, tomorrow, seventh, eighth] of [
      [today, "2026-12-16", "2026-12-22", "2026-12-23"],
      ["2026-12-28", "2026-12-29", "2027-01-04", "2027-01-05"],
      ["2028-02-25", "2028-02-26", "2028-03-03", "2028-03-04"],
    ]) {
      assert.deepEqual(
        [from, tomorrow, seventh, eighth].map((day) => bucketOf(day, from)),
        ["today", "week", "week", "upcoming"],
        from,
      );
      assert.equal(lastDayOfWeek(from), seventh);
    }
    assert.equal(bucketOf("2026-12-14", today), "late");
  });

  test("a task for tomorrow alone leaves today empty, and each other one is where its day puts it, counted once", async () => {
    const { owner, farm, phone } = await farmWithPhones(server);
    const task = (title, due_on, values) => addTask(server, owner, farm, { title, kind: "general", due_on, ...values });
    await task("Check the fence", "2026-12-16");
    const mine = await phone(owner);
    let board = await readBoard(mine.db, farm, today);
    assert.deepEqual(lists(board), { urgent: [], late: [], today: [], week: ["Check the fence"], upcoming: [] });
    assert.deepEqual([countToDo(board), toAttend(board).length], [0, 1]);

    await task("Seven", "2026-12-22");
    await task("Eight", "2026-12-23");
    await task("Late", "2026-12-14", { important: true });
    await task("Over", "2026-12-15", { completed_at: "2026-12-15T08:00:00Z" });
    const pump = await addUpkeep(server, owner, farm, { kind: "equipment", name: "Pump", every_days: null });
    await mine.connect();
    const broken = { id: randomUUID(), farmId: farm, itemId: pump, userId: owner, act: "problem", day: "2026-12-13", notes: null, isUrgent: true };
    await ok(recordUpkeep(mine.db, broken));
    await mine.connect();
    board = await readBoard(mine.db, farm, today);
    assert.deepEqual(lists(board), { urgent: ["upkeep Pump"], late: ["Late"], today: [], week: ["Check the fence", "Seven"], upcoming: ["Eight"] });
    assert.deepEqual([countToDo(board), toAttend(board).length, doneOf(board).length], [2, 4, 1]);
    // After midnight each has moved on by itself.
    board = await readBoard(mine.db, farm, "2026-12-16");
    assert.deepEqual(lists(board), { urgent: ["upkeep Pump"], late: ["Late"], today: ["Check the fence"], week: ["Seven", "Eight"], upcoming: [] });
  });
});

describe("a cleaning that two people noted on one day", () => {
  async function bothNoted() {
    const found = await farmWithPhones(server);
    const { owner, worker, farm, phone, inStep } = found;
    const shelter = await addUpkeep(server, owner, farm, { kind: "cleaning", name: "Shelter A", every_days: 7, first_due_on: today });
    const [mine, theirs] = [await phone(owner), await phone(worker)];
    const note = (one, notes) => recordUpkeep(one.db, { id: randomUUID(), farmId: farm, itemId: shelter, userId: one.user, act: "done", day: today, notes });
    await ok(note(mine, "With lime"));
    await ok(note(theirs, "In the evening"));
    await inStep(mine, theirs);
    const entries = async ({ db }) => (await readUpkeepDone(db, farm, today)).flatMap((one) => one.entries.map(({ by, notes }) => [by, notes])).sort();
    const all = [
      [owner, "With lime"],
      [worker, "In the evening"],
    ].sort();
    return { ...found, shelter, mine, theirs, note, entries, all };
  }

  test("is one line with both entries, and planned again it keeps them on both phones", async () => {
    const { owner, farm, mine, theirs, inStep, entries, all } = await bothNoted();
    for (const one of [mine, theirs]) assert.deepEqual(await entries(one), all);
    const plan = { title: "Clean: Shelter A", kind: "cleaning", species: null, dueOn: "2026-12-17", health: null, notes: null };
    await ok(createTask(mine.db, { ...plan, id: randomUUID(), farmId: farm, userId: owner, animals: [] }));
    await inStep(mine, theirs);
    for (const one of [mine, theirs]) {
      assert.deepEqual(await entries(one), all, "what was done stays");
      const board = await readBoard(one.db, farm, today);
      assert.deepEqual(lists(board).week, ["Clean: Shelter A", "upkeep Shelter A"], "the new reminder, and the one that comes by itself, once");
    }
  });

  test("taken back entry by entry, only those that were chosen go, on both phones", async () => {
    const { owner, worker, farm, mine, theirs, inStep, entries, all } = await bothNoted();
    const [done] = await readUpkeepDone(mine.db, farm, today);
    await fails(undoUpkeepEntries(mine.db, farm, { ...done, entries: [] }), "notHere");
    assert.deepEqual(await entries(mine), all, "nothing chosen, nothing taken back");
    const own = done.entries.filter((entry) => entry.by === owner);
    await ok(undoUpkeepEntries(mine.db, farm, { ...done, entries: own }));
    await inStep(mine, theirs);
    for (const one of [mine, theirs]) {
      assert.deepEqual(await entries(one), [[worker, "In the evening"]]);
      const board = await readBoard(one.db, farm, today);
      assert.deepEqual([board.today, board.week.map((item) => item.day)], [[], ["2026-12-22"]], "it was cleaned all the same");
      assert.deepEqual(await one.waiting(), nothingWaits);
    }
  });

  test("what somebody notes while the question is open is never swept away with it", async () => {
    const { worker, farm, mine, theirs, inStep, entries, note } = await bothNoted();
    // The two that were there are in view when a third one comes.
    const [shown] = await readUpkeepDone(mine.db, farm, today);
    await ok(note(theirs, "Once more"));
    await inStep(theirs, mine);
    await ok(undoUpkeepEntries(mine.db, farm, shown));
    await inStep(mine, theirs);
    for (const one of [mine, theirs]) assert.deepEqual(await entries(one), [[worker, "Once more"]]);
    // And one that was corrected meanwhile is not the one that was shown: nothing goes.
    const [left] = await readUpkeepDone(mine.db, farm, today);
    await mine.db.run("update upkeep_records set notes = 'With water' where id = ?", [left.entries[0].id]);
    await fails(undoUpkeepEntries(mine.db, farm, left), "changed");
    assert.equal((await readUpkeepDone(mine.db, farm, today))[0].entries.length, 1);
    assert.equal((await serverRows(server, "upkeep_records", `farm_id = '${farm}' and deleted_at is null`)).length, 1);
  });
});

describe("a task that is opened again", () => {
  test("is to do once more on both phones, and one that comes back loses only the next one that nobody has begun", async () => {
    const found = await farmWithPhones(server);
    const { owner, worker, farm, phone, inStep } = found;
    const once = await addTask(server, owner, farm, { title: "Check the fence", kind: "general", due_on: today });
    const weekly = await addTask(server, owner, farm, { title: "Count the sheep", kind: "general", due_on: today, repeat_days: 7 });
    const [mine, theirs] = [await phone(owner), await phone(worker)];
    for (const id of [once, weekly]) await ok(completeTask(theirs.db, farm, id, true, `${today}T09:00:00.000Z`, randomUUID()));
    await inStep(theirs, mine);
    const seen = async ({ db }) => {
      const board = await readBoard(db, farm, today);
      return {
        toDo: board.today.map((item) => item.task.id).sort(),
        week: board.week.map((item) => item.task.id),
        done: board.done.map((task) => task.id).sort(),
      };
    };
    for (const one of [mine, theirs]) assert.deepEqual(await seen(one), { toDo: [], week: [followingId(weekly)], done: [once, weekly].sort() });
    // The owner opens both again: they were the worker's word, which the screen says first.
    for (const id of [once, weekly]) await ok(reopenTask(mine.db, farm, id));
    await inStep(mine, theirs);
    for (const one of [mine, theirs]) {
      assert.deepEqual(await seen(one), { toDo: [once, weekly].sort(), week: [], done: [] });
      assert.deepEqual(await one.waiting(), nothingWaits);
    }
  });
});
