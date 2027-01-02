// Checks a task that two people finish, each without knowing of the other: an Undo takes back
// the word of whoever pressed it and nothing else, whenever it is pressed, and the task that
// comes after one that is done stays with it. Each phone is a real SQLite, and the server a
// real Postgres in memory with the migrations. Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { countWaiting } from "../../lib/sync/local-changes.ts";
import { followingId } from "../../lib/sync/following.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import {
  addSheep,
  addTask,
  addTaskAnimal,
  changesFor,
  createFarm,
  join,
  newServer,
  openPhone,
  pagesFor,
  serverRows,
} from "../../lib/sync/testing/phone-and-server.mjs";
import { completeTask, correctTask, readTaskEntry, readTasks, reopenTask, tickAnimals } from "./task-records.ts";

const day = "2026-12-15";
const nextWeek = "2026-12-22";
const ok = { ok: true };
const stays = { ok: true, stays: true };
const clear = { waiting: 0, refused: 0 };
const noLine = { ok: false, error: "offline" };

let server;
before(async () => {
  server = await newServer();
});
after(() => server.close());

// A task that comes back every week, its owner on as many phones as needed, and a worker.
async function aFarm({ repeats = 7 } = {}) {
  const [owner, worker] = [randomUUID(), randomUUID()];
  await server.query("insert into auth.users (id) values ($1), ($2)", [owner, worker]);
  const farm = await createFarm(server, owner, "Baobab");
  await join(server, owner, farm, worker, "Moussa");
  const task = await addTask(server, owner, farm, { title: "Check the fence", kind: "general", due_on: day, repeat_days: repeats });
  const phone = async (user) => {
    const db = await openPhone();
    const send = changesFor(server, user);
    const sync = (sendChange = send) => syncAccount(db, { sendChange, fetchPage: pagesFor(server, user) }, user);
    const connect = async () => assert.deepEqual(await sync(), ok);
    await connect();
    return {
      ...{ user, db, send, sync, connect },
      // Marks it done by one press, and gives the way to take that press back.
      finishes: async (at, id = task) => {
        const note = randomUUID();
        assert.deepEqual(await completeTask(db, farm, id, true, `${day}T${at}:00.000Z`, note), ok);
        return () => completeTask(db, farm, id, false, `${day}T23:00:00.000Z`, note);
      },
      // The same, with the press itself, or whichever stands for it, and the way to take back one press, or all that this person said.
      presses: async (at) => {
        const note = randomUUID();
        const result = await completeTask(db, farm, task, true, `${day}T${at}:00.000Z`, note);
        assert.equal(result.ok, true);
        return result.note ?? note;
      },
      takesBack: (note) => completeTask(db, farm, task, false, `${day}T23:00:00.000Z`, note),
      reopens: (id = task) => reopenTask(db, farm, id),
      tasks: async () => (await readTasks(db, farm)).map(({ id, dueOn, completedAt, people }) => ({ id, dueOn, isDone: completedAt !== null, people })),
      waiting: () => countWaiting(db, user),
    };
  };
  const rows = () => serverRows(server, "farm_tasks", `farm_id = '${farm}' and deleted_at is null`);
  return { owner, worker, farm, task, phone, rows };
}
async function inStep(...phones) {
  for (const phone of [...phones, ...phones]) await phone.connect();
}
// The task is done by that person and the next one waits, or it is to do and there is no other: on every phone and on the server.
async function agree({ rows, task }, phones, by) {
  const next = followingId(task);
  const expected = by
    ? [
        { id: task, dueOn: day, isDone: true, people: [by] },
        { id: next, dueOn: nextWeek, isDone: false, people: [] },
      ]
    : [{ id: task, dueOn: day, isDone: false, people: [] }];
  const said = (await rows())
    .map((row) => ({ id: row.id, dueOn: row.due_on, isDone: row.completed_at !== null, people: row.completed_by ? [row.completed_by] : [] }))
    .sort((one, other) => (one.dueOn < other.dueOn ? -1 : 1));
  assert.deepEqual(said, expected);
  for (const phone of phones) {
    assert.deepEqual(await phone.tasks(), expected);
    assert.deepEqual(await phone.waiting(), clear);
  }
}
async function losesTheReply(phone, at = 1) {
  let seen = 0;
  const outcome = await phone.sync(async (request) => {
    if (request.table === "farm_tasks" && request.action !== "read") seen += 1;
    if (seen > at) return noLine;
    const answer = await phone.send(request);
    return seen === at ? noLine : answer;
  });
  assert.deepEqual(outcome, noLine);
}
const orders = [
  ["the owner", (owner, worker) => [owner, worker]],
  ["the worker", (owner, worker) => [worker, owner]],
];

describe("done, and pressed once more before the list shows it", () => {
  test("on the same phone, it is done once and the next one is still to do", async () => {
    const found = await aFarm();
    const phone = await found.phone(found.worker);
    await phone.finishes("08:00");
    const undo = await phone.finishes("08:01");
    const shown = [
      { id: found.task, dueOn: day, isDone: true, people: [phone.user] },
      { id: followingId(found.task), dueOn: nextWeek, isDone: false, people: [] },
    ];
    assert.deepEqual(await phone.tasks(), shown);
    await inStep(phone);
    await agree(found, [phone], phone.user);
    assert.deepEqual(await undo(), ok);
    await inStep(phone);
    await agree(found, [phone], null);
  });

  test("on the owner's second phone, after somebody else and their own first phone: nobody's word is lost", async () => {
    const found = await aFarm();
    const [worker, first, second] = [await found.phone(found.worker), await found.phone(found.owner), await found.phone(found.owner)];
    await worker.finishes("08:00");
    await worker.connect();
    await first.finishes("08:01");
    await inStep(first, second);
    const undo = await second.finishes("08:02");
    assert.deepEqual(
      (await second.tasks()).map(({ isDone, people }) => [isDone, people]),
      [
        [true, [worker.user]],
        [false, []],
      ],
    );
    await inStep(second, first, worker);
    await agree(found, [worker, first, second], worker.user);
    const row = (await found.rows()).find((one) => one.id === found.task);
    assert.equal(row.also_noted.split(" ").length, 2, "both presses of the owner are remembered beside the worker's");
    assert.deepEqual(await undo(), stays);
    await inStep(second, first, worker);
    await agree(found, [worker, first, second], worker.user);
  });
});

describe("a task that two people have done", () => {
  for (const [who, inOrder] of orders) {
    test(`${who} first: the Undo of the other one leaves it done, and the next one there`, async () => {
      for (const when of ["before it is sent", "while it is sent", "after both have heard"]) {
        const found = await aFarm();
        const [first, second] = inOrder(await found.phone(found.owner), await found.phone(found.worker));
        await first.finishes("08:00");
        await first.connect();
        const undo = await second.finishes("08:01");
        let result = null;
        if (when === "before it is sent") {
          result = await undo();
        } else if (when === "while it is sent") {
          const outcome = await second.sync(async (request) => {
            const answer = await second.send(request);
            if (result === null && request.table === "farm_tasks" && request.action === "change") result = await undo();
            return answer;
          });
          assert.deepEqual(outcome, ok);
        } else {
          await inStep(second, first);
          await agree(found, [first, second], first.user);
          assert.match((await found.rows()).find((row) => row.id === found.task).also_noted, new RegExp(`^${second.user}/`), "the farm knows who else did it");
          result = await undo();
          assert.deepEqual(result, stays, "the screen says why it is still done");
          assert.equal((await second.tasks()).length, 2, "at once, before it is sent");
        }
        assert.equal(result.ok, true);
        await inStep(second, first);
        await agree(found, [first, second], first.user);
        assert.equal((await found.rows()).find((row) => row.id === found.task).also_noted, null, when);
      }
    });

    test(`${who} first, and takes it back: it is the other one's, with its next one, and to do again after theirs`, async () => {
      const found = await aFarm();
      const [first, second] = inOrder(await found.phone(found.owner), await found.phone(found.worker));
      const undoFirst = await first.finishes("08:00");
      const undoSecond = await second.finishes("08:01");
      await inStep(first, second);
      await agree(found, [first, second], first.user);
      assert.deepEqual(await undoFirst(), stays);
      await inStep(first, second);
      await agree(found, [first, second], second.user);
      assert.deepEqual(await undoSecond(), ok);
      assert.deepEqual(
        (await second.tasks()).filter(({ isDone }) => isDone),
        [],
        "at once",
      );
      await inStep(second, first);
      await agree(found, [first, second], null);
    });

    test(`${who} first: an Undo whose way there or back is lost counts once`, async () => {
      for (const lost of ["that it is done", "the undo", "both"]) {
        const found = await aFarm();
        const [first, second] = inOrder(await found.phone(found.owner), await found.phone(found.worker));
        await first.finishes("08:00");
        await first.connect();
        const undo = await second.finishes("08:01");
        if (lost === "the undo") await second.connect();
        else await losesTheReply(second);
        assert.equal((await undo()).ok, true);
        if (lost !== "that it is done") await second.sync(async () => noLine);
        await inStep(second, first);
        await agree(found, [first, second], first.user);
      }
    });
  }

  test("an Undo by the one who did it alone: to do again, without its next one, whatever was lost on the way", async () => {
    for (const lost of [null, "that it is done", "the undo"]) {
      const found = await aFarm();
      const [worker, owner] = [await found.phone(found.worker), await found.phone(found.owner)];
      const undo = await worker.finishes("08:00");
      if (lost === "that it is done") await losesTheReply(worker);
      else await inStep(worker, owner);
      assert.deepEqual(await undo(), ok);
      if (lost === "the undo") await losesTheReply(worker);
      await inStep(worker, owner);
      await agree(found, [worker, owner], null);
    }
  });

  test("an Undo that the farm is too busy to take: it is done once more as soon as the phone reads that somebody else did it too", async () => {
    const found = await aFarm();
    const [worker, owner] = [await found.phone(found.worker), await found.phone(found.owner)];
    const undo = await worker.finishes("08:00");
    await worker.connect();
    await owner.finishes("08:01");
    await owner.connect();
    assert.deepEqual(await undo(), ok);
    const isDone = async () => (await worker.tasks()).find(({ id }) => id === found.task).isDone;
    assert.equal(await isDone(), false, "nobody else has done it, as far as this phone knows");
    const unknown = { ok: false, error: "unknown" };
    assert.deepEqual(await worker.sync(async (request) => (request.action === "change" ? unknown : worker.send(request))), unknown);
    assert.equal(await isDone(), true);
    await inStep(worker, owner);
    await agree(found, [worker, owner], owner.user);
  });

  test("the owner on two phones: an Undo on one of them leaves what they said on the other", async () => {
    const found = await aFarm();
    const [a, b] = [await found.phone(found.owner), await found.phone(found.owner)];
    await a.finishes("08:00");
    const undo = await b.finishes("08:01");
    await inStep(a, b);
    assert.deepEqual(await undo(), stays);
    await inStep(b, a);
    await agree(found, [a, b], found.owner);
  });

  test("done again since on the same phone: the Undo of the first press takes nothing of the second away", async () => {
    const found = await aFarm();
    const worker = await found.phone(found.worker);
    const first = await worker.finishes("08:00");
    await worker.connect();
    assert.deepEqual(await worker.reopens(), ok);
    await worker.finishes("09:00");
    assert.deepEqual(await first(), stays);
    await worker.connect();
    await agree(found, [worker], found.worker);
  });

  test("somebody who looks at it puts it among those to do again, whoever did it", async () => {
    for (const both of [true, false]) {
      const found = await aFarm();
      const [owner, worker] = [await found.phone(found.owner), await found.phone(found.worker)];
      await worker.finishes("08:00");
      if (both) await owner.finishes("08:01");
      await inStep(worker, owner);
      await agree(found, [owner, worker], found.worker);
      assert.deepEqual(await owner.reopens(), ok);
      assert.equal((await owner.tasks()).filter(({ isDone }) => isDone).length, 0, "at once");
      await inStep(owner, worker);
      await agree(found, [owner, worker], null);
      // And it can be done anew.
      await owner.finishes("10:00");
      await inStep(owner, worker);
      await agree(found, [owner, worker], found.owner);
    }
  });

  test("a next one that somebody has already done is not taken away by an Undo", async () => {
    const found = await aFarm();
    const [owner, worker] = [await found.phone(found.owner), await found.phone(found.worker)];
    await owner.finishes("08:00");
    const undo = await worker.finishes("08:01");
    await inStep(owner, worker);
    const next = followingId(found.task);
    await owner.finishes("09:00", next);
    await owner.connect();
    assert.deepEqual(await undo(), stays);
    await inStep(worker, owner);
    const rows = await found.rows();
    assert.deepEqual(
      rows
        .filter((row) => row.completed_at !== null)
        .map((row) => row.id)
        .sort(),
      [found.task, next].sort(),
    );
    assert.equal(rows.length, 3, "the one after the next is there as well");
  });

  test("what somebody else corrects of the task meanwhile stays, and so does the word of the other", async () => {
    const found = await aFarm();
    const [owner, worker] = [await found.phone(found.owner), await found.phone(found.worker)];
    await owner.finishes("08:00");
    const undo = await worker.finishes("08:01");
    await inStep(owner, worker);
    const opened = await readTaskEntry(owner.db, found.farm, found.task);
    assert.deepEqual(await correctTask(owner.db, found.farm, found.task, { ...opened, title: "Check the north fence", opened }), ok);
    await owner.connect();
    assert.deepEqual(await undo(), stays);
    await inStep(worker, owner);
    await agree(found, [owner, worker], found.owner);
    assert.equal((await found.rows()).find((row) => row.id === found.task).title, "Check the north fence");
  });

  test("a task that does not come back, and one for several animals", async () => {
    const found = await aFarm({ repeats: null });
    const { farm, task, owner: boss } = found;
    const [owner, worker] = [await found.phone(found.owner), await found.phone(found.worker)];
    await owner.finishes("08:00");
    const undo = await worker.finishes("08:01");
    await inStep(owner, worker);
    assert.deepEqual(await undo(), stays);
    await inStep(worker, owner);
    assert.deepEqual(
      (await found.rows()).map((row) => [row.id, row.completed_by]),
      [[task, boss]],
    );

    // A checklist is done with the last of its animals, and only then: nobody's word makes or ends that.
    const list = await addTask(server, boss, farm, { title: "Trim the hooves", kind: "general", due_on: day });
    const items = [];
    for (const tag of ["1", "2"]) items.push(await addTaskAnimal(server, boss, farm, list, await addSheep(server, boss, farm, { tag_number: tag })));
    await inStep(owner, worker);
    const ticks = (phone, item) =>
      tickAnimals(phone.db, { farmId: farm, taskId: list, rowIds: [item], userId: phone.user, today: day, newId: randomUUID, at: `${day}T09:00:00.000Z` });
    assert.ok((await ticks(owner, items[0])).ok);
    assert.ok((await ticks(worker, items[1])).ok);
    await inStep(owner, worker);
    for (const phone of [owner, worker]) {
      const entry = await readTaskEntry(phone.db, farm, list);
      assert.deepEqual([entry.animals, entry.completedAt !== null], [{ total: 2, done: 2 }, true]);
      assert.deepEqual(await phone.waiting(), clear);
    }
  });
});

// The worker did it first. The owner said the same on each of their two phones, and the second one knows all of it.
async function pressedOnBothPhones() {
  const found = await aFarm();
  const [worker, a, b] = [await found.phone(found.worker), await found.phone(found.owner), await found.phone(found.owner)];
  const undoTheWorkers = await worker.finishes("08:00");
  await worker.connect();
  const first = await a.presses("08:01");
  await inStep(a, b);
  const second = await b.presses("08:02");
  await inStep(b, a, worker);
  const notes = async () => (await found.rows()).find((row) => row.id === found.task).also_noted;
  assert.equal(await notes(), `${found.owner}/${first} ${found.owner}/${second}`);
  return { ...found, worker, a, b, first, second, undoTheWorkers, notes };
}

// A row says one thing at a time to the farm. What a person takes back before the farm has heard of the last one is not lost.
describe("one person who said it on two phones, and takes it back on one of them", () => {
  const ways = {
    "one press, then all that they said": ({ b, second }) => [() => b.takesBack(second), () => b.takesBack()],
    "all that they said": ({ b }) => [() => b.takesBack()],
    "one press, then the other": ({ b, first, second }) => [() => b.takesBack(second), () => b.takesBack(first)],
  };
  for (const [way, stepsOf] of Object.entries(ways)) {
    for (const lost of [false, true]) {
      test(`${way}, the first answer is lost: ${lost}: nothing of it is left, and what the worker said stands`, async () => {
        const found = await pressedOnBothPhones();
        const { worker, a, b, notes } = found;
        for (const step of stepsOf(found)) assert.deepEqual(await step(), stays);
        assert.equal((await b.tasks()).length, 2, "done, with its next one, all the time");
        if (lost) await losesTheReply(b);
        await inStep(b, a, worker);
        assert.equal(await notes(), null);
        await agree(found, [worker, a, b], worker.user);
      });
    }

    test(`${way}, while the worker takes theirs back: it is to do again, without its next one`, async () => {
      const found = await pressedOnBothPhones();
      const { worker, a, b, undoTheWorkers } = found;
      for (const step of stepsOf(found)) await step();
      assert.deepEqual(await undoTheWorkers(), stays);
      await worker.connect();
      await inStep(b, a, worker);
      await agree(found, [worker, a, b], null);
    });
  }

  test("what they said on the first phone alone stays, when only the press of the second one is taken back", async () => {
    const found = await pressedOnBothPhones();
    const { worker, a, b, first, second, notes } = found;
    assert.deepEqual(await b.takesBack(second), stays);
    await inStep(b, a, worker);
    assert.equal(await notes(), `${found.owner}/${first}`);
    await agree(found, [worker, a, b], worker.user);
  });

  test("done again after both were taken back, and before the farm has heard of it: one of the two stands for it", async () => {
    const found = await pressedOnBothPhones();
    const { worker, a, b, first, second, notes } = found;
    for (const press of [second, first]) assert.deepEqual(await b.takesBack(press), stays);
    assert.equal(await b.presses("08:05"), first);
    await inStep(b, a, worker);
    assert.equal(await notes(), `${found.owner}/${first}`);
    await agree(found, [worker, a, b], worker.user);
  });

  test("done again before the farm has heard of the Undo: they stand for it until they take that back as well", async () => {
    for (const heard of ["nothing", "that it is done again", "the first Undo, and the answer is lost"]) {
      const found = await aFarm();
      const [worker, owner] = [await found.phone(found.worker), await found.phone(found.owner)];
      await worker.finishes("08:00");
      await worker.connect();
      const press = await owner.presses("08:01");
      await inStep(owner);
      const notes = async () => (await found.rows()).find((row) => row.id === found.task).also_noted;
      assert.equal(await notes(), `${owner.user}/${press}`);
      assert.deepEqual(await owner.takesBack(press), stays);
      if (heard === "the first Undo, and the answer is lost") await losesTheReply(owner);
      const again = await owner.presses("08:03");
      if (heard === "that it is done again") {
        await inStep(owner);
        assert.equal(await notes(), `${owner.user}/${again}`, "once");
      }
      assert.deepEqual(await owner.takesBack(again), stays);
      await inStep(owner, worker);
      assert.equal(await notes(), null, heard);
      await agree(found, [owner, worker], worker.user);
    }
  });
});
