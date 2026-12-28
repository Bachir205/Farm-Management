// Checks the tasks that come back: the next one is there as soon as one is done, with or
// without a connection, once, for whoever finishes it and from whichever phone. On a real
// SQLite for each phone, and a real Postgres in memory with the migrations.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";

import { followingDay, followingId } from "../../lib/sync/following.ts";
import { countWaiting } from "../../lib/sync/local-changes.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import { addSheep, addTask, addTaskAnimal, changesFor, done, openPhone, pagesFor } from "../../lib/sync/testing/phone-and-server.mjs";
import { notifiedFarm, owner, worker } from "../notifications/testing/notified-farm.mjs";
import {
  completeTask,
  correctTask,
  noPlan,
  readBoard,
  readTaskEntry,
  readTasks,
  readTasksToRemindOf,
  removeTask,
  tickAnimals,
  undoTaskChange,
  untickAnimal,
} from "./task-records.ts";

const day = "2026-12-15";
const noon = (on) => new Date(`${on}T12:00:00Z`).toISOString();

async function farmWithPhones(people = [owner, worker]) {
  const found = await notifiedFarm();
  const { server, farm } = found;
  const phones = await Promise.all(
    people.map(async (person) => {
      const database = await openPhone();
      const send = changesFor(server, person);
      const phone = { database, person, loses: null, isOffline: false };
      const calls = {
        fetchPage: pagesFor(server, person),
        // The server takes what is sent, and its answer never arrives.
        sendChange: async (request) => {
          const answer = await send(request);
          return phone.loses?.(request) ? { ok: false, error: "offline" } : answer;
        },
      };
      phone.sync = async () => (phone.isOffline ? { ok: false, error: "offline" } : syncAccount(database, calls, person));
      phone.settle = async () => {
        for (let run = 0; run < 3; run += 1) assert.deepEqual(await phone.sync(), { ok: true });
        assert.deepEqual(await countWaiting(database, person), { waiting: 0, refused: 0 });
      };
      phone.complete = (id, isDone = true, at = noon(day)) => completeTask(database, farm, id, isDone, at);
      phone.tasks = async () => (await readTasks(database, farm)).map((task) => `${task.title} ${task.dueOn}${task.completedAt ? " done" : ""}`);
      return phone;
    }),
  );
  const add = (values) => addTask(server, owner, farm, { title: "Milk", kind: "general", due_on: day, repeat_days: 1, ...values });
  const onTheServer = async () =>
    (
      await server.query(
        "select title, due_on::text as day, completed_at from public.farm_tasks where farm_id = $1 and deleted_at is null order by due_on, title, id",
        [farm],
      )
    ).rows.map((row) => `${row.title} ${row.day}${row.completed_at ? " done" : ""}`);
  return { ...found, phones, add, onTheServer };
}

describe("the next one", () => {
  test("has the id and the day that the server gives it", async () => {
    const { server } = await notifiedFarm();
    const ids = [...Array.from({ length: 200 }, () => randomUUID()), "00000000-0000-4000-8000-ffffffffffff", "00000000-0000-4000-8000-000000000000"];
    const chain = [ids[0]];
    for (let step = 0; step < 40; step += 1) chain.push(followingId(chain.at(-1)));
    assert.equal(new Set(chain).size, chain.length, "each has its own");
    const all = [...ids, ...chain];
    const { rows } = await server.query("select private.following_id(id) as next from unnest($1::uuid[]) with ordinality u(id, place) order by place", [all]);
    assert.deepEqual(
      rows.map((row) => row.next),
      all.map(followingId),
    );

    const cases = [];
    for (const every of [1, 2, 7, 14, 30, 365]) {
      for (const doneOn of ["2026-11-01", "2026-12-14", day, "2026-12-16", "2026-12-21", "2026-12-22", "2026-12-23", "2027-03-01"])
        cases.push([day, every, doneOn]);
    }
    for (const [due, every, doneOn] of cases) {
      const [{ next }] = (await server.query("select private.following_day($1, $2, $3)::text as next", [due, every, doneOn])).rows;
      assert.equal(followingDay(due, every, doneOn), next, `${due} every ${every} done ${doneOn}`);
      assert.ok(next > doneOn && next > due);
    }
    assert.equal(followingDay(day, 7, day), "2026-12-22");
    assert.equal(followingDay(day, 7, "2026-12-13"), "2026-12-22", "done early, it keeps its day of the week");
    assert.equal(followingDay(day, 7, "2026-12-24"), "2026-12-29", "done late too");
    await server.close();
  });

  test("shows at once without a connection, then as the server made it, on every phone", async () => {
    const { server, phones, add, onTheServer } = await farmWithPhones();
    const [mine, theirs] = phones;
    const id = await add({ repeat_days: 7, due_at: "09:00", remind_before: 30, important: true, notes: "Both sheds", assigned_to: worker });
    await mine.sync();
    await mine.complete(id);
    assert.deepEqual(await mine.tasks(), ["Milk 2026-12-15 done", "Milk 2026-12-22"]);
    assert.deepEqual(await countWaiting(mine.database, owner), { waiting: 1, refused: 0 }, "only that it is done waits to be sent");
    const board = await readBoard(mine.database, (await server.query("select farm_id from public.farm_tasks")).rows[0].farm_id, day);
    assert.deepEqual([board.today.length, board.week.length], [0, 1]);

    await mine.settle();
    await theirs.settle();
    for (const phone of phones) assert.deepEqual(await phone.tasks(), ["Milk 2026-12-15 done", "Milk 2026-12-22"]);
    assert.deepEqual(await onTheServer(), ["Milk 2026-12-15 done", "Milk 2026-12-22"]);
    const [next] = (await server.query("select * from public.farm_tasks where id = $1", [followingId(id)])).rows;
    assert.deepEqual(
      [next.due_at, next.remind_before, next.repeat_days, next.important, next.notes, next.assigned_to, next.assigned_by],
      ["09:00", 30, 7, true, "Both sheds", worker, owner],
    );
    await server.close();
  });

  for (const first of ["owner", "worker"]) {
    test(`is one, when two people finish the same task on two phones without a connection (${first} first)`, async () => {
      const { server, phones, add, onTheServer } = await farmWithPhones();
      const id = await add({});
      for (const phone of phones) await phone.sync();
      await phones[0].complete(id, true, noon(day));
      // The other one two days later, for whom the next time is another day.
      await phones[1].complete(id, true, noon("2026-12-17"));
      assert.deepEqual(await phones[1].tasks(), ["Milk 2026-12-15 done", "Milk 2026-12-18"]);
      const [before, after] = first === "owner" ? phones : [...phones].reverse();
      await before.settle();
      await after.settle();
      await before.settle();
      const expected = ["Milk 2026-12-15 done", first === "owner" ? "Milk 2026-12-16" : "Milk 2026-12-18"];
      assert.deepEqual(await onTheServer(), expected);
      for (const phone of phones) assert.deepEqual(await phone.tasks(), expected);
      await server.close();
    });
  }

  test("is there day after day for someone who is away from the network, and all of it arrives", async () => {
    const { server, phones, add, onTheServer } = await farmWithPhones();
    const [mine, theirs] = phones;
    let id = await add({});
    await theirs.sync();
    for (const on of [day, "2026-12-16", "2026-12-17"]) {
      assert.deepEqual(await theirs.complete(id, true, noon(on)), { ok: true });
      id = followingId(id);
    }
    // They write something on the one that is still to come, which nobody else has seen.
    const last = await readTaskEntry(theirs.database, (await server.query("select farm_id from public.farm_tasks")).rows[0].farm_id, id);
    const { title, kind, species, dueOn, health } = last;
    const corrected = await correctTask(theirs.database, last.farmId ?? (await server.query("select farm_id from public.farm_tasks")).rows[0].farm_id, id, {
      title,
      kind,
      species,
      dueOn,
      health,
      notes: "The brown one kicks",
      plan: { ...noPlan, repeatDays: 1 },
      opened: last,
    });
    assert.deepEqual(corrected, { ok: true });
    assert.deepEqual(await countWaiting(theirs.database, worker), { waiting: 4, refused: 0 });

    await theirs.settle();
    await mine.settle();
    const expected = ["Milk 2026-12-15 done", "Milk 2026-12-16 done", "Milk 2026-12-17 done", "Milk 2026-12-18"];
    assert.deepEqual(await onTheServer(), expected);
    assert.deepEqual(await mine.tasks(), expected);
    const people = (await server.query("select distinct completed_by from public.farm_tasks where completed_at is not null")).rows;
    assert.deepEqual(people, [{ completed_by: worker }]);
    assert.equal((await server.query("select notes from public.farm_tasks where id = $1", [id])).rows[0].notes, "The brown one kicks");
    await server.close();
  });

  test("survives answers that are lost on the way, wherever that happens", async () => {
    for (const lost of ["first", "second", "each once"]) {
      const { server, phones, add, onTheServer } = await farmWithPhones([worker]);
      const [theirs] = phones;
      const id = await add({});
      const next = followingId(id);
      await theirs.sync();
      await theirs.complete(id);
      await theirs.complete(next, true, noon("2026-12-16"));
      const seen = new Set();
      theirs.loses = ({ key, action }) => {
        if (action === "read" || (lost === "first" && key.id !== id) || (lost === "second" && key.id !== next) || seen.has(key.id)) return false;
        seen.add(key.id);
        return true;
      };
      for (let run = 0; run < 4; run += 1) await theirs.sync();
      theirs.loses = null;
      await theirs.settle();
      assert.ok(seen.size > 0);
      assert.deepEqual(await onTheServer(), ["Milk 2026-12-15 done", "Milk 2026-12-16 done", "Milk 2026-12-17"], lost);
      assert.deepEqual(await theirs.tasks(), await onTheServer());
      await server.close();
    }
  });

  test("comes also from an app of before, which knows nothing of it", async () => {
    const { server, as, phones, add, onTheServer } = await farmWithPhones([owner]);
    const id = await add({ repeat_days: 2 });
    await done(await as(worker, "update public.farm_tasks set completed_at = $1 where id = $2", [noon(day), id]));
    assert.deepEqual(await onTheServer(), ["Milk 2026-12-15 done", "Milk 2026-12-17"]);
    await phones[0].settle();
    assert.deepEqual(await phones[0].tasks(), ["Milk 2026-12-15 done", "Milk 2026-12-17"]);
    await server.close();
  });
});

describe("taken back", () => {
  test("the next one goes: at once when it was only expected, and with the server's word otherwise", async () => {
    const { server, phones, add, onTheServer } = await farmWithPhones();
    const [mine, theirs] = phones;
    const id = await add({});
    await mine.sync();
    await mine.complete(id);
    await mine.complete(id, false);
    assert.deepEqual(await mine.tasks(), ["Milk 2026-12-15"]);
    assert.deepEqual(await countWaiting(mine.database, owner), { waiting: 0, refused: 0 });

    await mine.complete(id);
    await mine.settle();
    await theirs.settle();
    await theirs.complete(id, false);
    await theirs.settle();
    await mine.settle();
    assert.deepEqual(await onTheServer(), ["Milk 2026-12-15"]);
    for (const phone of phones) assert.deepEqual(await phone.tasks(), ["Milk 2026-12-15"]);
    // Done again, two days later: it is there again, for the day after.
    await theirs.complete(id, true, noon("2026-12-17"));
    await theirs.settle();
    await mine.settle();
    for (const phone of phones) assert.deepEqual(await phone.tasks(), ["Milk 2026-12-15 done", "Milk 2026-12-18"]);
    await mine.complete(id, false);
    await mine.settle();
    assert.deepEqual(await onTheServer(), ["Milk 2026-12-15"], "a second time as well");
    await server.close();
  });

  test("one that somebody has written on or done stays", async () => {
    const { server, phones, add, onTheServer } = await farmWithPhones();
    const [mine, theirs] = phones;
    const id = await add({});
    await mine.sync();
    await mine.complete(id);
    await mine.settle();
    await theirs.sync();
    await theirs.complete(followingId(id), true, noon("2026-12-16"));
    await theirs.settle();
    await mine.complete(id, false);
    await mine.settle();
    await theirs.settle();
    const expected = ["Milk 2026-12-15", "Milk 2026-12-16 done", "Milk 2026-12-17"];
    assert.deepEqual(await onTheServer(), expected);
    for (const phone of phones) assert.deepEqual(await phone.tasks(), expected);
    await server.close();
  });
});

describe("what ends it", () => {
  test("a task that someone else removed in the meantime has no next one, and what was done of it is not lost", async () => {
    const { server, farm, phones, add, onTheServer } = await farmWithPhones();
    const [mine, theirs] = phones;
    const id = await add({});
    for (const phone of phones) await phone.sync();
    await removeTask(mine.database, farm, id, noon(day));
    await mine.settle();
    await theirs.complete(id);
    await theirs.complete(followingId(id), true, noon("2026-12-16"));
    await theirs.settle();
    await mine.settle();
    assert.deepEqual(await onTheServer(), ["Milk 2026-12-16 done", "Milk 2026-12-17"], "the second day was worked, and is there");
    for (const phone of phones) assert.deepEqual(await phone.tasks(), await onTheServer());
    await server.close();
  });

  test("one that is only expected goes with the word that it was done, when the farm does not have that", async () => {
    const { server, farm, phones, add } = await farmWithPhones();
    const [mine, theirs] = phones;
    const id = await add({});
    for (const phone of phones) await phone.sync();
    await removeTask(mine.database, farm, id, noon(day));
    await mine.settle();
    await theirs.complete(id);
    assert.equal((await theirs.tasks()).length, 2);
    await theirs.settle();
    assert.deepEqual(await theirs.tasks(), []);
    await server.close();
  });

  test("nothing of one that was only expected is left on the phone, once the farm has said that there is none", async () => {
    const { server, farm, phones, add, onTheServer } = await farmWithPhones();
    const [mine, theirs] = phones;
    const expectedOn = async ({ database }) =>
      (await database.all("select title, due_on from farm_tasks where updated_at is null order by title")).map((task) => `${task.title} ${task.due_on}`);
    const removed = await add({ title: "Removed" });
    const takenBack = await add({ title: "Taken back" });
    for (const phone of phones) await phone.sync();
    await mine.complete(takenBack);
    for (const phone of phones) await phone.settle();
    await removeTask(mine.database, farm, removed, noon(day));
    await mine.complete(takenBack, false);
    await mine.settle();
    await theirs.complete(removed);
    await theirs.complete(followingId(takenBack), true, noon("2026-12-16"));
    assert.deepEqual(await expectedOn(theirs), ["Removed 2026-12-16", "Taken back 2026-12-17"]);
    for (const phone of [theirs, mine]) await phone.settle();
    assert.deepEqual(await onTheServer(), ["Taken back 2026-12-15"]);
    for (const phone of phones) assert.deepEqual([await phone.tasks(), await expectedOn(phone)], [["Taken back 2026-12-15"], []]);
    await server.close();
  });

  test("a word that the server refuses brings no next one, on the lists or in the reminders", async () => {
    const { server, farm, phones, add } = await farmWithPhones([owner]);
    const [mine] = phones;
    const id = await add({ due_at: "09:00", remind_before: 30 });
    await mine.sync();
    await mine.complete(id);
    const isNext = ({ id: other }) => other === followingId(id);
    const seen = async () => [
      (await readTasks(mine.database, farm)).some(isNext),
      (await readTasksToRemindOf(mine.database, farm, day)).some(({ task }) => isNext(task)),
    ];
    assert.deepEqual(await seen(), [true, true], "it waits to be sent: it counts here");
    await server.query("alter table public.farm_tasks add constraint nothing_is_done check (completed_at is null)");
    await mine.sync();
    assert.deepEqual(await countWaiting(mine.database, owner), { waiting: 0, refused: 1 });
    assert.deepEqual(await seen(), [false, false]);
    const rows = async () => (await mine.database.all("select 1 from farm_tasks")).length;
    assert.equal(await rows(), 1, "nothing is left of the other one");
    assert.ok(await undoTaskChange(mine.database, id));
    assert.deepEqual(await mine.tasks(), ["Milk 2026-12-15"]);
    // Given up before it was ever sent.
    await mine.complete(id);
    assert.equal(await rows(), 2);
    assert.ok(await undoTaskChange(mine.database, id));
    assert.deepEqual([await mine.tasks(), await rows()], [["Milk 2026-12-15"], 1]);
    await server.close();
  });

  test("said to come back no more, or made a care or a cleaning, it does not", async () => {
    const { server, farm, phones, add, onTheServer } = await farmWithPhones([owner]);
    const [mine] = phones;
    const id = await add({ title: "A" });
    const care = await add({ title: "B" });
    const cleaning = await add({ title: "C" });
    await mine.sync();
    const correct = async (taskId, values) => {
      const opened = await readTaskEntry(mine.database, farm, taskId);
      const { title, kind, species, dueOn, notes, health } = opened;
      const plan = { ...noPlan, repeatDays: opened.repeatDays };
      assert.deepEqual(await correctTask(mine.database, farm, taskId, { title, kind, species, dueOn, notes, health, plan, opened, ...values }), { ok: true });
    };
    await correct(id, { plan: noPlan });
    await correct(care, { kind: "health", health: { kind: "vaccination", title: "PPR", nextDueOn: null, withdrawalUntil: null } });
    await correct(cleaning, { kind: "cleaning" });
    for (const taskId of [id, care, cleaning]) await mine.complete(taskId);
    const expected = ["A 2026-12-15 done", "B 2026-12-15 done", "C 2026-12-15 done"];
    assert.deepEqual(await mine.tasks(), expected);
    await mine.settle();
    assert.deepEqual(await onTheServer(), expected);
    // Of one that is done already, from now on.
    await correct(id, { plan: { ...noPlan, repeatDays: 7 } });
    await mine.settle();
    assert.deepEqual(await onTheServer(), [...expected, "A 2026-12-22"]);
    await server.close();
  });

  test("a next one that somebody removed is not made again", async () => {
    const { server, farm, phones, add, onTheServer } = await farmWithPhones();
    const [mine, theirs] = phones;
    const id = await add({});
    await mine.sync();
    await mine.complete(id);
    await mine.settle();
    await removeTask(mine.database, farm, followingId(id), noon(day));
    await mine.settle();
    await theirs.settle();
    assert.deepEqual(await onTheServer(), ["Milk 2026-12-15 done"]);
    for (const phone of phones) assert.deepEqual(await phone.tasks(), ["Milk 2026-12-15 done"]);
    await server.close();
  });
});

describe("a task for several animals that comes back", () => {
  test("is for the same ones, but for those that have left, and its ticks are its own", async () => {
    const { server, farm, as, phones, add } = await farmWithPhones();
    const [mine, theirs] = phones;
    const ewes = [];
    for (const tag of ["SN-1", "SN-2", "SN-3"]) ewes.push(await addSheep(server, owner, farm, { tag_number: tag }));
    const id = await add({ title: "Look at the feet", repeat_days: 7 });
    for (const ewe of ewes) await addTaskAnimal(server, owner, farm, id, ewe);
    await mine.sync();
    const tickAll = async (phone, taskId, on) => {
      const { list } = await readTaskEntry(phone.database, farm, taskId);
      const rowIds = list.filter((animal) => !animal.doneAt).map((animal) => animal.id);
      const tick = { farmId: farm, taskId, rowIds, userId: phone.person, today: on, newId: randomUUID, at: noon(on) };
      assert.deepEqual(await tickAnimals(phone.database, tick), { ok: true });
    };
    await tickAll(mine, id, day);
    assert.deepEqual(await mine.tasks(), ["Look at the feet 2026-12-15 done"], "the next list comes with the connection");
    await mine.settle();
    assert.deepEqual(await mine.tasks(), ["Look at the feet 2026-12-15 done", "Look at the feet 2026-12-22"]);
    await theirs.settle();
    const next = await readTaskEntry(theirs.database, farm, followingId(id));
    assert.deepEqual([next.animals, next.list.map((animal) => animal.tag)], [{ total: 3, done: 0 }, ["SN-1", "SN-2", "SN-3"]]);

    // One is unticked: that was not over, and the next list goes.
    const [first] = (await readTaskEntry(theirs.database, farm, id)).list;
    await untickAnimal(theirs.database, farm, first.id, noon(day));
    await theirs.settle();
    await mine.settle();
    for (const phone of phones) assert.deepEqual(await phone.tasks(), ["Look at the feet 2026-12-15"]);
    await tickAll(theirs, id, day);
    await theirs.settle();

    await done(await as(owner, "update public.sheep set status = 'dead', death_date = '2026-12-18' where id = $1", [ewes[0]]));
    await mine.settle();
    await tickAll(mine, followingId(id), "2026-12-22");
    await mine.settle();
    const third = await readTaskEntry(mine.database, farm, followingId(followingId(id)));
    assert.deepEqual([third.dueOn, third.list.map((animal) => animal.tag)], ["2026-12-29", ["SN-2", "SN-3"]]);

    // The last ones leave: it is over, and there is nobody left to look at.
    await done(await as(owner, "update public.sheep set status = 'dead', death_date = '2026-12-23' where id = any($1)", [ewes]));
    await mine.settle();
    assert.equal((await mine.tasks()).filter((task) => !task.endsWith("done")).length, 0, JSON.stringify(await mine.tasks()));
    await server.close();
  });

  test("of five hundred animals is made in a moment", async () => {
    const { server, farm, add } = await farmWithPhones([owner]);
    await server.query("insert into public.sheep (farm_id, tag_number, sex) select $1, 'N-' || n, 'female' from generate_series(1, 500) n", [farm]);
    const id = await add({ repeat_days: 7 });
    await server.query(
      "insert into public.farm_task_animals (task_id, sheep_id, farm_id) select $1, s.id, s.farm_id from public.sheep s where s.farm_id = $2",
      [id, farm],
    );
    const start = performance.now();
    await server.query("update public.farm_task_animals set done_at = now() where task_id = $1", [id]);
    const took = performance.now() - start;
    const [{ animals }] = (await server.query("select count(*)::int as animals from public.farm_task_animals where task_id = $1", [followingId(id)])).rows;
    assert.equal(animals, 500);
    assert.ok(took < 8000, `${Math.round(took)} ms`);
    await server.close();
  });
});

describe("who is told of it", () => {
  test("whoever it was given to is told once, and hears of the next ones on their day", async () => {
    const { server, farm, as, startAt, tick, toldWords, add } = await farmWithPhones([owner]);
    await startAt();
    const id = await add({ assigned_to: worker, due_on: "2026-12-14" });
    await tick("2026-12-14T09:00:00Z");
    assert.deepEqual(await toldWords(worker, "kind = 'assigned'"), ["normal assigned given"]);
    // The owner does it in their place.
    await done(await as(owner, "update public.farm_tasks set completed_at = '2026-12-14T10:00:00Z' where id = $1", [id]));
    await tick("2026-12-14T10:01:00Z");
    assert.deepEqual(await toldWords(worker, "kind = 'assigned'"), ["normal assigned given, over"]);
    await tick("2026-12-15T07:00:00Z");
    assert.deepEqual(await toldWords(worker, "kind = 'task'"), ["normal task today"]);
    // Given to someone else, that is news.
    await done(await as(worker, "update public.farm_tasks set assigned_to = $1 where id = $2", [owner, followingId(id)]));
    await tick("2026-12-15T08:00:00Z");
    assert.deepEqual(await toldWords(owner, "kind = 'assigned'"), ["normal assigned given"]);
    assert.equal((await server.query("select assigned_by from public.farm_tasks where id = $1", [followingId(id)])).rows[0].assigned_by, worker);
    assert.ok(farm);
    await server.close();
  });
});
