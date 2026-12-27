// Checks what is said of a task beside what it is and when: its hour, a reminder, who does
// it, whether it comes back and whether it matters. Written, corrected, sent, and told to
// the person when two phones do not say the same. On a real SQLite for each phone, and a real
// Postgres in memory with the migrations.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { countWaiting } from "../../lib/sync/local-changes.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import { addTask, changesFor, openPhone, pagesFor, removeMember } from "../../lib/sync/testing/phone-and-server.mjs";
import { createCleaning } from "../farm/upkeep/cleaning-records.ts";
import { notifiedFarm, owner, worker } from "../notifications/testing/notified-farm.mjs";
import { correctTask, createTask, noPlan, readBoard, readTaskEntry, readTasks, samePlan, undoTaskChange } from "./task-records.ts";

const day = "2026-12-15";
const at = `${day}T07:00:00.000Z`;

let made = 0;
const nextId = () => `91a40000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;

async function farmWithPhones() {
  const found = await notifiedFarm();
  const { server, farm } = found;
  const phoneOf = async (person) => {
    const database = await openPhone();
    const calls = { fetchPage: pagesFor(server, person), sendChange: changesFor(server, person) };
    const sync = async () => assert.deepEqual(await syncAccount(database, calls, person), { ok: true });
    await sync();
    return { database, person, sync, waiting: () => countWaiting(database, person), task: (id) => readTaskEntry(database, farm, id) };
  };
  return { ...found, mine: await phoneOf(owner), theirs: await phoneOf(worker) };
}

const typed = { title: "Buy salt", kind: "general", species: null, dueOn: day, health: null, notes: null };
const whole = { dueAt: "17:30", remindBefore: 60, repeatDays: 7, isImportant: true, assignedTo: worker };
const planOf = ({ dueAt, remindBefore, repeatDays, isImportant, assignedTo }) => ({ dueAt, remindBefore, repeatDays, isImportant, assignedTo });

describe("what is said of a task beside its day", () => {
  test("is written whole, is on every phone after the sync, and goes when it is taken off", async () => {
    const { server, farm, mine, theirs, all } = await farmWithPhones();
    const id = nextId();
    assert.deepEqual(await createTask(mine.database, { ...typed, id, farmId: farm, userId: owner, animals: [], plan: whole, at }), { ok: true });
    assert.deepEqual(planOf(await mine.task(id)), whole);
    await mine.sync();
    await theirs.sync();
    assert.deepEqual(planOf(await theirs.task(id)), whole);
    assert.deepEqual(await all("select due_at, remind_before, repeat_days, important, assigned_to, assigned_by from public.farm_tasks"), [
      { due_at: "17:30", remind_before: 60, repeat_days: 7, important: true, assigned_to: worker, assigned_by: owner },
    ]);

    // A form that does not speak of it leaves it.
    await correctTask(theirs.database, farm, id, { ...typed, title: "Buy salt and lime" });
    assert.deepEqual(planOf(await theirs.task(id)), whole);
    assert.ok(samePlan(await theirs.task(id), whole));
    await correctTask(theirs.database, farm, id, { ...typed, title: "Buy salt and lime", plan: noPlan });
    await theirs.sync();
    await mine.sync();
    assert.deepEqual(planOf(await mine.task(id)), noPlan);
    assert.equal(samePlan(await mine.task(id), whole), false);
    await server.close();
  });

  test("is nothing at all for a task that says nothing of it, also one of an app of before", async () => {
    const { server, farm, mine } = await farmWithPhones();
    const id = nextId();
    await createTask(mine.database, { ...typed, id, farmId: farm, userId: owner, animals: [], at });
    const older = await addTask(server, worker, farm, { title: "Milk", kind: "general", due_on: day });
    await mine.sync();
    for (const one of [id, older]) assert.deepEqual(planOf(await mine.task(one)), noPlan);
    await server.close();
  });

  test("is refused by what the form checks first", async () => {
    const { server, farm, mine } = await farmWithPhones();
    const create = (plan) => createTask(mine.database, { ...typed, id: nextId(), farmId: farm, userId: owner, animals: [], plan: { ...noPlan, ...plan }, at });
    for (const dueAt of ["24:00", "7:30", "07:60", "noon"]) await assert.rejects(create({ dueAt }), /hour/, dueAt);
    for (const remindBefore of [-1, 1.5, 10081]) await assert.rejects(create({ remindBefore }), /whole number/, String(remindBefore));
    for (const repeatDays of [0, 2.5, 731]) await assert.rejects(create({ repeatDays }), /whole number/, String(repeatDays));
    assert.deepEqual(await readTasks(mine.database, farm), []);
    // The furthest that both sides take.
    assert.deepEqual(await create({ dueAt: "23:59", remindBefore: 10080, repeatDays: 730 }), { ok: true });
    await mine.sync();
    assert.deepEqual(await mine.waiting(), { waiting: 0, refused: 0 });
    await server.close();
  });

  test("a care that is written on the health cards and a cleaning do not come back this way", async () => {
    const { server, farm, mine } = await farmWithPhones();
    const health = { kind: "deworming", title: "Albendazole", nextDueOn: null, withdrawalUntil: null };
    const values = { ...typed, farmId: farm, userId: owner, animals: [], plan: whole, at };
    const [care, cleaning] = [nextId(), nextId()];
    await createTask(mine.database, { ...values, id: care, kind: "health", health });
    await createTask(mine.database, { ...values, id: cleaning, kind: "cleaning" });
    for (const id of [care, cleaning]) assert.deepEqual(planOf(await mine.task(id)), { ...whole, repeatDays: null });
    // From the page of the cleaning, a place to clean once is a task too, with its hour and who does it.
    const place = { flockGroup: null, name: "Shelter A", species: null, everyDays: null, day, picked: [], notes: null };
    const hand = { farmId: farm, userId: owner, at, today: day, newId: nextId };
    assert.deepEqual(await createCleaning(mine.database, hand, { ...place, plan: { ...whole, repeatDays: null } }), { ok: true });
    const shelter = (await readTasks(mine.database, farm)).find((task) => task.title === "Shelter A");
    assert.deepEqual([shelter.kind, planOf(shelter)], ["cleaning", { ...whole, repeatDays: null }]);
    await server.close();
  });

  test("of one day, what has an hour comes first, in the order of the clock", async () => {
    const { server, farm, mine } = await farmWithPhones();
    for (const [title, due_at] of [
      ["Any time", null],
      ["Evening milking", "18:00"],
      ["Morning milking", "06:15"],
      ["A walk", null],
    ]) {
      await addTask(server, owner, farm, { title, kind: "general", due_on: day, due_at });
    }
    await addTask(server, owner, farm, { title: "Yesterday", kind: "general", due_on: "2026-12-14" });
    await mine.sync();
    const { today, late } = await readBoard(mine.database, farm, day);
    assert.deepEqual(
      [late, today].map((part) => part.map((item) => item.task.title)),
      [["Yesterday"], ["Morning milking", "Evening milking", "A walk", "Any time"]],
    );
    await server.close();
  });
});

describe("who does it", () => {
  test("is nobody any more once they have left the farm, and is asked again by nobody", async () => {
    const { server, farm, mine, all } = await farmWithPhones();
    const id = await addTask(server, owner, farm, { title: "Milk", kind: "general", due_on: day, assigned_to: worker });
    await mine.sync();
    assert.equal((await mine.task(id)).assignedTo, worker);
    const opened = await mine.task(id);
    await removeMember(server, owner, farm, worker);
    await mine.sync();
    assert.equal((await mine.task(id)).assignedTo, null);
    assert.deepEqual(await correctTask(mine.database, farm, id, { ...typed, title: "Milk", plan: planOf(opened), opened }), { ok: false, error: "changed" });
    // The task itself is as it was: they are back on it if they come back.
    assert.deepEqual(await all("select assigned_to from public.farm_tasks where id = $1", [id]), [{ assigned_to: worker }]);
    await server.close();
  });
});

describe("two phones that do not say the same of it", () => {
  for (const ownerFirst of [true, false]) {
    test(`what each of them changed alone stays (${ownerFirst ? "owner" : "worker"} first)`, async () => {
      const { server, farm, mine, theirs } = await farmWithPhones();
      const id = await addTask(server, owner, farm, { title: "Buy salt", kind: "general", due_on: day });
      for (const phone of [mine, theirs]) await phone.sync();
      await correctTask(mine.database, farm, id, { ...typed, plan: { ...noPlan, dueAt: "17:30", remindBefore: 30 } });
      await correctTask(theirs.database, farm, id, { ...typed, notes: "Two bags", plan: { ...noPlan, isImportant: true } });
      for (const phone of ownerFirst ? [mine, theirs, mine] : [theirs, mine, theirs]) await phone.sync();
      for (const phone of [mine, theirs]) {
        const task = await phone.task(id);
        assert.deepEqual([planOf(task), task.notes], [{ ...noPlan, dueAt: "17:30", remindBefore: 30, isImportant: true }, "Two bags"]);
        assert.deepEqual(await phone.waiting(), { waiting: 0, refused: 0 });
      }
      await server.close();
    });
  }

  test("two hours: the second person is told, with both, and the farm goes by the first until it is settled", async () => {
    const { server, farm, mine, theirs } = await farmWithPhones();
    const id = await addTask(server, owner, farm, { title: "Buy salt", kind: "general", due_on: day, assigned_to: worker });
    for (const phone of [mine, theirs]) await phone.sync();
    await correctTask(mine.database, farm, id, { ...typed, plan: { ...noPlan, dueAt: "08:00", assignedTo: worker } });
    await mine.sync();
    await correctTask(theirs.database, farm, id, { ...typed, plan: { ...noPlan, dueAt: "17:30", assignedTo: null } });
    await theirs.sync();
    assert.deepEqual(await theirs.waiting(), { waiting: 0, refused: 1 });
    const [refused] = (await readBoard(theirs.database, farm, day)).refused;
    assert.deepEqual(
      [planOf(refused), planOf(refused.farms)],
      [
        { ...noPlan, dueAt: "17:30" },
        { ...noPlan, dueAt: "08:00", assignedTo: worker },
      ],
    );
    assert.equal(samePlan(refused, refused.farms), false);

    // Their own goes again when they save it once more.
    await correctTask(theirs.database, farm, id, { ...typed, plan: { ...noPlan, dueAt: "17:30" } });
    await theirs.sync();
    await mine.sync();
    assert.equal((await mine.task(id)).dueAt, "17:30");

    // Or they take the farm's.
    await correctTask(mine.database, farm, id, { ...typed, plan: { ...noPlan, dueAt: "09:00" } });
    await mine.sync();
    await correctTask(theirs.database, farm, id, { ...typed, plan: { ...noPlan, dueAt: "10:00" } });
    await theirs.sync();
    assert.deepEqual(await theirs.waiting(), { waiting: 0, refused: 1 });
    await undoTaskChange(theirs.database, id);
    await theirs.sync();
    assert.equal((await theirs.task(id)).dueAt, "09:00");
    assert.deepEqual(await theirs.waiting(), { waiting: 0, refused: 0 });
    await server.close();
  });
});
