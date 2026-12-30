// Checks the cleaning of a farm in one place, on a real SQLite (Node's own):
// what was entered on its page and among the tasks shows in both, what is to do
// once and what comes again, and a task that is made regular. The last part has
// a real Postgres in memory as the server, with an owner's phone and a worker's.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { userA, userB } from "../../../../supabase/tests/server-database.mjs";
import { claimFor } from "../../../lib/db/account.ts";
import { countWaiting } from "../../../lib/sync/local-changes.ts";
import { syncAccount } from "../../../lib/sync/sync.ts";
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
  phoneRows,
  serverRows,
} from "../../../lib/sync/testing/phone-and-server.mjs";
import { reminderItems } from "../../notifications/reminder-items.ts";
import { recordLeaving } from "../../sheep/sheep-records.ts";
import {
  completeTask,
  correctTask,
  createTask,
  readBoard,
  readTaskEntry,
  readTasks,
  removeTask,
  tickAnimals,
  undoTaskChange,
  untickAnimal,
} from "../../tasks/task-records.ts";
import { cleaningFor, cleaningTables, createCleaning, firstToClean, isWashing, makeRegular, readCleaning } from "./cleaning-records.ts";
import { correctUpkeepItem, markUpkeepDone, recordUpkeep, removeUpkeepItem, stopUpkeepItem, undoUpkeepItemChange } from "./upkeep-records.ts";
import { finishWashing, readWashing, washAllOn, washSheep } from "./washing-records.ts";

const awa = "aaaaaaaa-0000-4000-8000-000000000001";
const baobab = "11111111-0000-4000-8000-00000000000a";
const noon = "2026-12-13T12:00:00.000Z";
const today = "2026-12-15";

let made = 0;
const nextId = () => `c1ea0000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;
const insert = (database, table, row) => {
  const columns = Object.keys(row);
  return database.run(`insert into ${table} (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`, Object.values(row)).then(() => row.id);
};
const ok = async (writing) => assert.deepEqual(await writing, { ok: true });

async function phoneWithFlock() {
  const database = await openPhone();
  await claimFor(database, awa);
  await insert(database, "farms", { id: baobab, name: "Baobab Farm", owner_id: awa, created_at: noon, updated_at: noon });
  await insert(database, "farm_members", { farm_id: baobab, user_id: awa, role: "owner", created_at: noon, updated_at: noon });
  const animal = (tag, sex) =>
    insert(database, "sheep", { id: nextId(), farm_id: baobab, tag_number: tag, sex, status: "alive", created_at: noon, updated_at: noon });
  return { database, ewe: await animal("0101", "female"), ram: await animal("0201", "male") };
}
const taskFromServer = (database, values) =>
  insert(database, "farm_tasks", {
    id: nextId(),
    farm_id: baobab,
    title: "Clean the barn",
    kind: "cleaning",
    due_on: today,
    created_at: noon,
    updated_at: noon,
    ...values,
  });

const hand = (values = {}) => ({ farmId: baobab, userId: awa, today, newId: nextId, at: noon, ...values });
const place = (values) => ({ flockGroup: null, name: "Shelter A", species: null, everyDays: null, day: today, picked: [], notes: null, ...values });
const sheep = (values) => place({ flockGroup: "all", name: "", ...values });

const nameOf = (entry) => (isWashing(entry) ? `wash ${entry.ownName ?? entry.flockGroup}` : entry.name);
const saidOnce = (one) => `${one.source === "task" ? one.task.title : nameOf(one.washing)} ${one.day}`;
const saidRegular = (entry) => `${nameOf(entry)} ${entry.dueOn}`;
const listed = async (database, farmId = baobab, day = today) => {
  const { once, regular, stopped, done } = await readCleaning(database, farmId, day);
  return { once: once.map(saidOnce), regular: regular.map(saidRegular), stopped: stopped.map(nameOf), done: done.map(saidOnce) };
};
const nothing = { once: [], regular: [], stopped: [], done: [] };
const onTheBoard = async (database, farmId = baobab, day = today) => {
  const board = await readBoard(database, farmId, day);
  return [...board.late, ...board.today, ...board.week, ...board.upcoming].map((item) =>
    item.source === "task" ? item.task.title : item.source === "washing" ? `wash ${item.ownName ?? item.group}` : item.name,
  );
};

describe("the cleaning in one place", () => {
  test("has what is to do once, what comes again, what is stopped and what was done, wherever it was entered", async () => {
    const { database, ewe } = await phoneWithFlock();
    // Tasks from before this: one to do, one for some animals, one done, and one of another kind.
    await taskFromServer(database, { title: "Empty the tank", due_on: "2026-12-20" });
    const forSome = await taskFromServer(database, { title: "Wash the sick ones", due_on: "2026-12-10" });
    await insert(database, "farm_task_animals", { id: nextId(), farm_id: baobab, task_id: forSome, sheep_id: ewe, created_at: noon, updated_at: noon });
    await taskFromServer(database, { title: "Clean the well", completed_at: "2026-12-02T10:00:00.000Z" });
    await taskFromServer(database, { title: "Mend the fence", kind: "maintenance" });
    await taskFromServer(database, { title: "Refused", local_state: "refused" });

    await ok(createCleaning(database, hand(), place({ name: "Shelter A", everyDays: 14, day: "2026-12-16" })));
    await ok(createCleaning(database, hand(), place({ name: "Store", day: "2026-12-14" })));
    await ok(createCleaning(database, hand(), sheep({ everyDays: 14 })));
    await ok(createCleaning(database, hand(), sheep({ flockGroup: "ewes", name: "Before the feast", day: "2026-12-12" })));
    await ok(createCleaning(database, hand(), sheep({ flockGroup: "rams", day: "2026-12-11" })));
    const rams = (await readCleaning(database, baobab, today)).once.find((one) => one.source === "washing" && one.washing.flockGroup === "rams").washing;
    await ok(washAllOn(database, hand(), rams.id, { day: "2026-12-13", notes: null }));
    await ok(createCleaning(database, hand(), place({ name: "Old shelter", everyDays: 7 })));
    const old = (await readCleaning(database, baobab, today)).regular.find((entry) => entry.name === "Old shelter");
    await ok(stopUpkeepItem(database, baobab, old.id, today));

    assert.deepEqual(await listed(database), {
      once: ["Wash the sick ones 2026-12-10", "wash Before the feast 2026-12-12", "Store 2026-12-14", "Empty the tank 2026-12-20"],
      regular: ["wash all 2026-12-15", "Shelter A 2026-12-16"],
      stopped: ["Old shelter"],
      done: ["wash rams 2026-12-13", "Clean the well 2026-12-02"],
    });
    // The Tasks tab has the same things to do, with the rest of its own.
    assert.deepEqual((await onTheBoard(database)).sort(), [
      "Empty the tank",
      "Mend the fence",
      "Shelter A",
      "Store",
      "Wash the sick ones",
      "wash Before the feast",
      "wash all",
    ]);
    assert.ok(cleaningTables.includes("sheep_washes") && cleaningTables.includes("farm_tasks"));
  });

  test("a place to clean once is a task: done from either side, it is done in both, and it never comes back", async () => {
    const { database } = await phoneWithFlock();
    await ok(createCleaning(database, hand(), place({ name: "Store", notes: "With lime", species: "sheep" })));
    const [task] = await readTasks(database, baobab);
    assert.deepEqual([task.title, task.kind, task.species, task.dueOn, task.notes], ["Store", "cleaning", "sheep", today, "With lime"]);
    await ok(completeTask(database, baobab, task.id, true, `${today}T10:00:00.000Z`));
    assert.deepEqual(await listed(database), { ...nothing, done: [`Store ${today}`] });
    assert.deepEqual(await listed(database, baobab, "2027-06-01"), { ...nothing, done: [`Store ${today}`] });
    assert.deepEqual(await onTheBoard(database, baobab, "2027-06-01"), []);
  });

  test("under one species it has what is for it and for the whole farm", async () => {
    const { database } = await phoneWithFlock();
    await ok(createCleaning(database, hand(), place({ name: "Store" })));
    await ok(createCleaning(database, hand(), place({ name: "Coop", species: "poultry" })));
    await ok(createCleaning(database, hand(), place({ name: "Coop floor", species: "poultry", everyDays: 7 })));
    await ok(createCleaning(database, hand(), sheep({ everyDays: 14 })));
    await ok(createCleaning(database, hand(), sheep({ flockGroup: "ewes" })));
    const overview = await readCleaning(database, baobab, today);
    const sheepOnly = cleaningFor(overview, "sheep");
    assert.deepEqual([sheepOnly.once.map(saidOnce), sheepOnly.regular.map(nameOf)], [[`Store ${today}`, `wash ewes ${today}`], ["wash all"]]);
    const poultry = cleaningFor(overview, "poultry");
    assert.deepEqual([poultry.once.map(saidOnce), poultry.regular.map(nameOf)], [[`Store ${today}`, `Coop ${today}`], ["Coop floor"]]);
    assert.deepEqual(cleaningFor(overview, "all"), overview);
  });

  test("what is due first is for the tile of the farm, whatever it is", async () => {
    const { database } = await phoneWithFlock();
    const first = async (day = today) => {
      const found = firstToClean(await readCleaning(database, baobab, day), day);
      return found && [found.day, found.daysLeft, "source" in found.entry ? saidOnce(found.entry) : nameOf(found.entry)];
    };
    assert.equal(await first(), null);
    await ok(createCleaning(database, hand(), place({ name: "Shelter A", everyDays: 14, day: "2026-12-20" })));
    assert.deepEqual(await first(), ["2026-12-20", 5, "Shelter A"]);
    await ok(createCleaning(database, hand(), sheep({ everyDays: 14, day: "2026-12-18" })));
    assert.deepEqual(await first(), ["2026-12-18", 3, "wash all"]);
    await ok(createCleaning(database, hand(), place({ name: "Store", day: "2026-12-14" })));
    assert.deepEqual(await first(), ["2026-12-14", -1, "Store 2026-12-14"]);
    // A washing without a sheep is not due, and says nothing here.
    await ok(createCleaning(database, hand(), sheep({ flockGroup: "lambs", everyDays: 14, day: "2026-11-01" })));
    assert.deepEqual(await first(), ["2026-12-14", -1, "Store 2026-12-14"]);
  });
});

describe("a cleaning that was to do once, done regularly from now on", () => {
  const taskNow = async (database, id) => (await readTasks(database, baobab)).find((task) => task.id === id);

  test("takes the place of the task, on its day, in one piece of work", async () => {
    const { database } = await phoneWithFlock();
    const id = await taskFromServer(database, { title: "Clean the barn", due_on: "2026-12-18", species: "sheep", notes: "With lime" });
    const opened = await taskNow(database, id);
    const values = place({ name: opened.title, species: opened.species, everyDays: 14, day: opened.dueOn, notes: opened.notes });
    await ok(makeRegular(database, hand(), opened, values));
    assert.deepEqual(await listed(database), { ...nothing, regular: ["Clean the barn 2026-12-18"] });
    assert.deepEqual(await onTheBoard(database), ["Clean the barn"]);
    const [entry] = (await readCleaning(database, baobab, today)).regular;
    assert.deepEqual([entry.everyDays, entry.species, entry.notes], [14, "sheep", "With lime"]);
    await ok(markUpkeepDone(database, { id: nextId(), farmId: baobab, itemId: entry.id, userId: awa, need: "done", day: "2026-12-18" }));
    assert.deepEqual((await listed(database, baobab, "2026-12-19")).regular, ["Clean the barn 2027-01-01"]);
    assert.deepEqual(await makeRegular(database, hand(), opened, values), { ok: false, error: "notHere" }, "a second press makes no second one");
  });

  test("of a task for some animals, a washing of those", async () => {
    const { database, ewe, ram } = await phoneWithFlock();
    const id = await taskFromServer(database, { title: "Wash the show sheep", due_on: today });
    for (const sheepId of [ewe, ram]) {
      await insert(database, "farm_task_animals", { id: nextId(), farm_id: baobab, task_id: id, sheep_id: sheepId, created_at: noon, updated_at: noon });
    }
    const entry = await readTaskEntry(database, baobab, id);
    const picked = entry.list.map((animal) => animal.sheepId);
    await ok(makeRegular(database, hand(), entry, sheep({ flockGroup: "picked", name: entry.title, everyDays: 30, picked })));
    const [washing] = (await readCleaning(database, baobab, today)).regular;
    assert.deepEqual([washing.ownName, washing.washed, washing.total, washing.dueOn], ["Wash the show sheep", 0, 2, today]);
    assert.deepEqual((await readWashing(database, baobab, washing.id, today)).picked.sort(), [ewe, ram].sort());
    assert.deepEqual((await listed(database)).once, []);
  });

  test("a task that is done stays among what was done", async () => {
    const { database } = await phoneWithFlock();
    const id = await taskFromServer(database, { title: "Clean the well", completed_at: "2026-12-14T10:00:00.000Z" });
    await ok(makeRegular(database, hand(), await taskNow(database, id), place({ name: "Clean the well", everyDays: 30, day: "2027-01-13" })));
    assert.deepEqual(await listed(database), { ...nothing, regular: ["Clean the well 2027-01-13"], done: ["Clean the well 2026-12-14"] });
  });

  test("one that someone changed, did or removed meanwhile is looked at again, and nothing is written", async () => {
    const { database } = await phoneWithFlock();
    const id = await taskFromServer(database, {});
    const opened = await taskNow(database, id);
    const values = place({ name: "Clean the barn", everyDays: 7 });
    const changed = { ok: false, error: "changed" };
    await ok(completeTask(database, baobab, id, true, noon));
    assert.deepEqual(await makeRegular(database, hand(), opened, values), changed);
    await ok(completeTask(database, baobab, id, false));
    await ok(correctTask(database, baobab, id, { ...opened, title: "Clean the big barn" }));
    assert.deepEqual(await makeRegular(database, hand(), opened, values), changed);
    await assert.rejects(makeRegular(database, hand(), opened, place({})), /regularly/);
    // Nobody of the farm holds the phone any more.
    const now = await taskNow(database, id);
    assert.deepEqual(await makeRegular(database, hand({ userId: userB }), now, values), { ok: false, error: "notHere" });
    await assert.rejects(makeRegular(database, hand(), now, { ...values, name: "x".repeat(61) }), /name/);
    assert.deepEqual((await listed(database)).regular, []);
    assert.equal((await taskNow(database, id)).title, "Clean the big barn", "the task is still there");
  });

  // A list of the ewe and the ram, as its form shows it. The way to make it regular from there,
  // and the rows of its animals.
  async function aList() {
    const { database, ewe, ram } = await phoneWithFlock();
    const id = await taskFromServer(database, { title: "Wash the show sheep" });
    const rowOf = (sheepId, values = {}) =>
      insert(database, "farm_task_animals", { id: nextId(), farm_id: baobab, task_id: id, sheep_id: sheepId, created_at: noon, updated_at: noon, ...values });
    const rows = [await rowOf(ewe), await rowOf(ram)];
    const opened = await readTaskEntry(database, baobab, id);
    const values = sheep({ flockGroup: "picked", name: opened.title, everyDays: 30, picked: opened.list.map((animal) => animal.sheepId) });
    const tick = (...rowIds) => ok(tickAnimals(database, { farmId: baobab, taskId: id, rowIds, userId: awa, today, newId: nextId, at: noon }));
    const entry = () => readTaskEntry(database, baobab, id);
    return { database, id, ewe, ram, rows, rowOf, opened, tick, entry, convert: (form = opened) => makeRegular(database, hand(), form, values) };
  }

  test("a list with an animal ticked stays a list, also when that came while the form was open", async () => {
    const { database, rows, tick, entry, convert } = await aList();
    await tick(rows[0]);
    assert.deepEqual(await convert(), { ok: false, error: "begun" });
    assert.deepEqual(await convert(await entry()), { ok: false, error: "begun" }, "nor from a form that shows it");
    assert.deepEqual(await listed(database), { ...nothing, once: [`Wash the show sheep ${today}`] });
    assert.deepEqual((await entry()).animals, { total: 2, done: 1 });
    // Unticked, nothing of it is lost any more.
    await ok(untickAnimal(database, baobab, rows[0]));
    await ok(convert());
    assert.deepEqual((await listed(database)).regular, [`wash Wash the show sheep ${today}`]);
  });

  test("a tick that the server refused counts as well: somebody has washed that sheep", async () => {
    const { database, rows, entry, convert } = await aList();
    const refused = { done_at: null, health_record_id: null };
    await database.run(
      "update farm_task_animals set done_at = ?, local_state = 'refused', local_changes = ?, local_error = '23514: the animal has left the flock' where id = ?",
      [noon, JSON.stringify(refused), rows[0]],
    );
    assert.deepEqual((await entry()).animals, { total: 2, done: 0 }, "the farm has it to do");
    assert.deepEqual(await convert(), { ok: false, error: "begun" });
    assert.deepEqual((await listed(database)).regular, []);
  });

  test("a list whose animals are no longer those of the form is looked at again", async () => {
    for (const change of ["one more", "one less", "another one"]) {
      const { database, rows, rowOf, convert, entry } = await aList();
      if (change !== "one less") {
        const lamb = await insert(database, "sheep", {
          ...{ id: nextId(), farm_id: baobab, tag_number: "0301", sex: "female", status: "alive", created_at: noon, updated_at: noon },
        });
        await rowOf(lamb);
      }
      if (change !== "one more") await database.run("update farm_task_animals set deleted_at = ? where id = ?", [noon, rows[1]]);
      assert.deepEqual(await convert(), { ok: false, error: "changed" }, change);
      assert.deepEqual(await listed(database), { ...nothing, once: [`Wash the show sheep ${today}`] }, change);
      assert.equal((await entry()).animals.total, change === "one more" ? 3 : change === "one less" ? 1 : 2);
    }
  });

  test("a list that is done stays among what was done, with who washed, beside the washing", async () => {
    const { database, rows, tick, entry, convert } = await aList();
    await tick(...rows);
    await ok(convert(await entry()));
    const now = await listed(database);
    assert.deepEqual([now.once, now.regular, now.done], [[], [`wash Wash the show sheep ${today}`], ["Wash the show sheep 2026-12-13"]]);
    assert.deepEqual([(await entry()).animals, (await entry()).people], [{ total: 2, done: 2 }, [awa]]);
    assert.equal((await database.first("select from_task_id from upkeep_items")).from_task_id, null, "it takes nothing over from it");
  });
});

describe("the cleaning on two phones", () => {
  for (const ownerFirst of [true, false]) {
    test(`what one enters shows for the other, and a task made regular on both phones is there once, as one of them said (${ownerFirst ? "owner" : "worker"} first)`, async () => {
      const server = await newServer();
      const farmId = await createFarm(server, userA, "Baobab Farm");
      await join(server, userA, farmId, userB, "Moussa");
      const animals = [];
      for (const tag of ["0101", "0102"]) animals.push(await addSheep(server, userA, farmId, { tag_number: tag }));
      const old = await addTask(server, userA, farmId, { title: "Clean the barn", due_on: today });
      const some = await addTask(server, userA, farmId, { title: "Wash two", due_on: today });
      for (const sheepId of animals) await addTaskAnimal(server, userA, farmId, some, sheepId);
      const phone = async (userId) => {
        const database = await openPhone();
        const sync = async () =>
          assert.deepEqual(await syncAccount(database, { fetchPage: pagesFor(server, userId), sendChange: changesFor(server, userId) }, userId), { ok: true });
        await sync();
        return { database, userId, sync, hand: () => hand({ farmId, userId }) };
      };
      const owner = await phone(userA);
      const worker = await phone(userB);
      const [first, last] = ownerFirst ? [owner, worker] : [worker, owner];
      const syncAll = async () => {
        for (const one of [first, last, first, last]) await one.sync();
        for (const one of [owner, worker]) {
          for (const table of ["farm_tasks", "farm_task_animals", "upkeep_items", "upkeep_item_animals", "sheep_washes", "upkeep_records"]) {
            assert.deepEqual(await phoneRows(one.database, table), await serverRows(server, table), table);
          }
          assert.deepEqual(await countWaiting(one.database, one.userId), { waiting: 0, refused: 0 });
        }
        assert.deepEqual(await listed(owner.database, farmId), await listed(worker.database, farmId));
      };

      await ok(createCleaning(worker.database, worker.hand(), sheep({ flockGroup: "picked", everyDays: 14, picked: animals })));
      await ok(createCleaning(owner.database, owner.hand(), place({ name: "Store" })));
      await syncAll();
      assert.deepEqual(await listed(owner.database, farmId), {
        ...nothing,
        once: [`Clean the barn ${today}`, `Wash two ${today}`, `Store ${today}`],
        regular: [`wash picked ${today}`],
      });

      for (const one of [owner, worker]) {
        const opened = (await readTasks(one.database, farmId)).find((task) => task.id === old);
        await ok(makeRegular(one.database, one.hand(), opened, place({ name: opened.title, everyDays: one === owner ? 7 : 14 })));
      }
      for (const one of [first, last, first]) await one.sync();
      // The second one is asked, and leaves it as the farm has it.
      assert.deepEqual(
        [await countWaiting(first.database, first.userId), await countWaiting(last.database, last.userId)],
        [
          { waiting: 0, refused: 0 },
          { waiting: 0, refused: 1 },
        ],
      );
      const [asked] = (await readCleaning(last.database, farmId, today)).regular.filter((entry) => entry.refused !== null);
      assert.deepEqual([asked.everyDays, asked.accepted.everyDays], ownerFirst ? [14, 7] : [7, 14]);
      assert.equal(await undoUpkeepItemChange(last.database, asked.id), true);
      await syncAll();
      const { regular } = await readCleaning(owner.database, farmId, today);
      assert.deepEqual(
        regular.filter((entry) => !isWashing(entry)).map((entry) => entry.everyDays),
        [ownerFirst ? 7 : 14],
      );

      // The owner corrects the washing while the worker washes.
      const washing = regular.find(isWashing);
      const values = { name: "", species: "sheep", flockGroup: "picked", everyDays: 14, firstDueOn: today, notes: null };
      await ok(correctUpkeepItem(owner.database, farmId, washing.id, { ...values, everyDays: 21, opened: values }));
      await ok(washAllOn(worker.database, worker.hand(), washing.id, { day: today, notes: null }));
      await syncAll();
      assert.equal((await readWashing(worker.database, farmId, washing.id, today)).dueOn, "2027-01-05");
      assert.deepEqual(await finishWashing(owner.database, owner.hand(), washing.id), { ok: false, error: "nobody" }, "it is over");
      await server.close();
    });
  }
});

describe("a list made regular on one phone while somebody ticks an animal of it on another", () => {
  // The owner's phone and the worker's, without a connection until they sync, with a list of two sheep on both.
  async function twoPhones() {
    const server = await newServer();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    const animals = [];
    for (const tag of ["0101", "0102"]) animals.push(await addSheep(server, userA, farmId, { tag_number: tag }));
    const list = await addTask(server, userA, farmId, { title: "Wash two", due_on: today });
    const rows = [];
    for (const sheepId of animals) rows.push(await addTaskAnimal(server, userA, farmId, list, sheepId));
    const phone = async (userId) => {
      const database = await openPhone();
      const send = changesFor(server, userId);
      const sync = (sendChange = send) => syncAccount(database, { fetchPage: pagesFor(server, userId), sendChange }, userId);
      const connect = async () => assert.deepEqual(await sync(), { ok: true });
      await connect();
      return { database, userId, send, sync, connect, hand: () => hand({ farmId, userId }), now: () => listed(database, farmId) };
    };
    const [owner, worker] = [await phone(userA), await phone(userB)];
    const convert = async () => {
      const opened = await readTaskEntry(owner.database, farmId, list);
      const values = sheep({ flockGroup: "picked", name: opened.title, everyDays: 14, picked: animals });
      await ok(makeRegular(owner.database, owner.hand(), opened, values));
    };
    const tick = (...rowIds) =>
      ok(tickAnimals(worker.database, { farmId, taskId: list, rowIds, userId: userB, today, newId: nextId, at: `${today}T10:00:00.000Z` }));
    // The one washing there is on that phone, with the sheep that are washed and by whom.
    const washing = async (one) => {
      const { regular } = await readCleaning(one.database, farmId, today);
      assert.equal(regular.length, 1);
      const { list: sheepOf, washed, total, dueOn } = await readWashing(one.database, farmId, regular[0].id, today);
      return { washed, total, dueOn, by: sheepOf.map(({ sheepId, wash }) => [animals.indexOf(sheepId), wash && [wash.day, wash.by]]) };
    };
    const inStep = async () => {
      for (const one of [owner, worker, owner, worker]) await one.connect();
      for (const one of [owner, worker]) {
        for (const table of ["farm_tasks", "farm_task_animals", "upkeep_items", "upkeep_item_animals", "sheep_washes"]) {
          assert.deepEqual(await phoneRows(one.database, table), await serverRows(server, table), table);
        }
        assert.deepEqual(await countWaiting(one.database, one.userId), { waiting: 0, refused: 0 });
      }
      assert.deepEqual(await owner.now(), await worker.now());
    };
    return { server, farmId, animals, list, rows, owner, worker, convert, tick, washing, inStep };
  }
  // Sends what waits, and loses the answer to the last change of that table.
  const losesTheReply = async (one, table) => {
    let isLost = false;
    const outcome = await one.sync(async (request) => {
      if (isLost) return { ok: false, error: "offline" };
      const answer = await one.send(request);
      isLost = request.table === table && request.action !== "read";
      return isLost ? { ok: false, error: "offline" } : answer;
    });
    assert.deepEqual(outcome, { ok: false, error: "offline" });
  };

  test("ticked first: the farm keeps the list with its tick, and says why on the phone that made it regular", async () => {
    for (const lost of [null, "upkeep_items", "farm_tasks"]) {
      const found = await twoPhones();
      const { owner, worker, farmId, list, rows, convert, tick } = found;
      await convert();
      await tick(rows[0]);
      await worker.connect();
      if (lost) await losesTheReply(owner, lost);
      await owner.connect();
      await worker.connect();
      // Nothing of what the worker did is gone, for either of them.
      assert.deepEqual((await worker.now()).once, [`Wash two ${today}`]);
      assert.deepEqual((await readTaskEntry(worker.database, farmId, list)).animals, { total: 2, done: 1 });
      const [stored] = await serverRows(found.server, "farm_tasks");
      assert.deepEqual([stored.deleted_at, stored.my_word ?? null], [null, null]);
      assert.deepEqual(await serverRows(found.server, "sheep_washes"), []);
      // The owner reads that it stayed, and settles it.
      const refused = (await readTasks(owner.database, farmId)).find((task) => task.id === list);
      assert.deepEqual(refused.refused, { isNew: false, removal: true, begun: true }, `lost: ${lost}`);
      assert.deepEqual([refused.farms.id, refused.farms.animals], [list, { total: 2, done: 1 }]);
      assert.deepEqual(await countWaiting(owner.database, owner.userId), { waiting: 0, refused: 1 });
      assert.equal(await undoTaskChange(owner.database, list), true);
      await found.inStep();
      assert.deepEqual((await owner.now()).once, [`Wash two ${today}`]);
      assert.deepEqual((await readTaskEntry(owner.database, farmId, list)).animals, { total: 2, done: 1 });
      await found.server.close();
    }
  });

  test("made regular first: a tick that comes after it is a wash of the new washing, by whoever ticked", async () => {
    for (const lost of [null, "farm_task_animals"]) {
      const found = await twoPhones();
      const { owner, worker, rows, convert, tick } = found;
      await tick(rows[0]);
      await convert();
      await owner.connect();
      if (lost) await losesTheReply(worker, lost);
      await found.inStep();
      for (const one of [owner, worker]) {
        assert.deepEqual((await one.now()).once, []);
        assert.deepEqual(await found.washing(one), {
          washed: 1,
          total: 2,
          dueOn: today,
          by: [
            [0, [today, userB]],
            [1, null],
          ],
        });
      }
      assert.equal((await serverRows(found.server, "sheep_washes")).length, 1);
      await found.server.close();
    }
  });

  test("a tick between the two halves of it counts, whichever half is there", async () => {
    // The washing is there and the list still is: the list stays.
    const half = await twoPhones();
    await half.convert();
    let sent = false;
    await half.owner.sync(async (request) => {
      if (request.table === "farm_tasks" && !sent) {
        sent = true;
        await half.tick(half.rows[1]);
        await half.worker.connect();
      }
      return half.owner.send(request);
    });
    assert.ok(sent);
    assert.deepEqual((await half.worker.now()).once, [`Wash two ${today}`]);
    assert.deepEqual(await serverRows(half.server, "sheep_washes"), []);
    await half.server.close();

    // The list is gone and the washing is not there yet: the wash comes with it.
    const other = await twoPhones();
    const { server, farmId, list, rows, animals } = other;
    await other.convert();
    await server.query("update farm_tasks set deleted_at = now(), my_word = 'unbegun' where id = $1", [list]);
    await other.tick(rows[0], rows[1]);
    await other.worker.connect();
    assert.deepEqual(await serverRows(server, "sheep_washes"), []);
    await other.inStep();
    const washes = await serverRows(server, "sheep_washes");
    assert.deepEqual(
      washes.map((wash) => [wash.sheep_id, wash.washed_on, wash.done_by, wash.farm_id]).sort(),
      animals.map((id) => [id, today, userB, farmId]).sort(),
    );
    // Both were washed: it is over for this time, and due again after its days.
    assert.equal((await other.washing(other.owner)).washed, 2);
    await server.close();
  });

  test("made regular by a phone that has seen a tick go: nothing stands in the way, and nobody counts as washed", async () => {
    const found = await twoPhones();
    const { owner, worker, rows, convert, tick, farmId } = found;
    await tick(rows[0]);
    await found.inStep();
    await ok(untickAnimal(worker.database, farmId, rows[0]));
    await found.inStep();
    await convert();
    await found.inStep();
    assert.deepEqual(await found.washing(owner), {
      washed: 0,
      total: 2,
      dueOn: today,
      by: [
        [0, null],
        [1, null],
      ],
    });
    await found.server.close();
  });
});

describe("one task made regular on several phones, none of them knowing of the others", () => {
  let server;
  before(async () => {
    server = await newServer();
  });
  after(() => server.close());

  // The owner's phone and the worker's, and a second one of the owner's, without a connection until they sync. Each has a
  // list of two sheep to wash once and a place to clean once.
  async function phonesOf(count = 2) {
    await server.query("delete from public.farms");
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    const animals = [];
    for (const tag of ["0101", "0102"]) animals.push(await addSheep(server, userA, farmId, { tag_number: tag }));
    const list = await addTask(server, userA, farmId, { title: "Wash two", kind: "cleaning", due_on: today });
    const rows = [];
    for (const sheepId of animals) rows.push(await addTaskAnimal(server, userA, farmId, list, sheepId));
    const barn = await addTask(server, userA, farmId, { title: "Clean the barn", kind: "cleaning", due_on: today });
    const newPhone = async (userId) => {
      const database = await openPhone();
      const send = changesFor(server, userId);
      const sync = (sendChange = send) => syncAccount(database, { fetchPage: pagesFor(server, userId), sendChange }, userId);
      const connect = async () => assert.deepEqual(await sync(), { ok: true });
      await connect();
      const makes = async (task, change = {}) => {
        const opened = await readTaskEntry(database, farmId, task);
        const picked = opened.list.map((animal) => animal.sheepId);
        const values = { name: opened.title, species: opened.species, everyDays: 30, day: opened.dueOn, notes: opened.notes, picked };
        return makeRegular(database, hand({ farmId, userId, at: undefined }), opened, {
          flockGroup: picked.length > 0 ? "picked" : null,
          ...values,
          ...change,
        });
      };
      const entries = async () => {
        const { regular, stopped } = await readCleaning(database, farmId, today);
        return [...regular, ...stopped];
      };
      // What its page of the cleaning says, and what it reminds of.
      const says = async () =>
        (await entries()).map((entry) => [entry.name, entry.everyDays, ...(isWashing(entry) ? [`${entry.washed} of ${entry.total}`] : [])]);
      const reminds = async () => reminderItems(await readBoard(database, farmId, today)).map((item) => item.details.name ?? item.details.title);
      const waits = () => countWaiting(database, userId);
      return { database, userId, send, sync, connect, makes, entries, says, reminds, waits, hand: () => hand({ farmId, userId, at: undefined }) };
    };
    const phones = [];
    for (const userId of [userA, userB, userA].slice(0, count)) phones.push(await newPhone(userId));
    // What the farm has that comes again, with its sheep, and what it reminds everybody of.
    const farms = async () => {
      const { rows: all } = await server.query(
        `select i.id, i.kind, i.name, i.every_days, i.stopped_on, (select count(*)::int from upkeep_item_animals a where a.item_id = i.id and a.deleted_at is null) as sheep
         from upkeep_items i where i.farm_id = $1 and i.deleted_at is null order by i.created_at, i.id`,
        [farmId],
      );
      return all;
    };
    const farmReminds = async () =>
      (
        await server.query("select coalesce(details ->> 'name', details ->> 'title') as name from private.reminder_items($1, $2, 14) order by 1", [
          farmId,
          today,
        ])
      ).rows.map(({ name }) => name);
    const tables = ["farm_tasks", "farm_task_animals", "upkeep_items", "upkeep_item_animals", "sheep_washes", "upkeep_records"];
    // Everybody in turn, until nothing is left to say; every phone then has what the farm has.
    const inStep = async (order = phones) => {
      for (let round = 0; round < 3; round += 1) for (const one of order) await one.connect();
      const there = await Promise.all(tables.map((table) => serverRows(server, table)));
      for (const one of order) {
        assert.deepEqual(await one.waits(), { waiting: 0, refused: 0 });
        for (const [index, table] of tables.entries()) assert.deepEqual(await phoneRows(one.database, table), there[index], table);
      }
      // Once more: nothing is written again.
      for (const one of order) await one.connect();
      assert.deepEqual(await Promise.all(tables.map((table) => serverRows(server, table))), there);
    };
    return { server, farmId, animals, list, rows, barn, phones, newPhone, farms, farmReminds, inStep };
  }

  // The answer to the first change of that table is lost, and the connection with it.
  const losesTheReply = async (one, table) => {
    let isLost = false;
    const outcome = await one.sync(async (request) => {
      if (isLost) return { ok: false, error: "offline" };
      const answer = await one.send(request);
      isLost = request.table === table && request.action !== "read";
      return isLost ? { ok: false, error: "offline" } : answer;
    });
    assert.deepEqual([outcome, isLost], [{ ok: false, error: "offline" }, true], table);
  };
  // The other one syncs in the moment before a request about that table leaves.
  const meets = async (one, other, table) => {
    let met = false;
    const outcome = await one.sync(async (request) => {
      if (request.table === table && !met) {
        met = true;
        await other.connect();
      }
      return one.send(request);
    });
    assert.deepEqual([outcome, met], [{ ok: true }, true], table);
  };
  const orders = [
    ["the owner", (phones) => phones],
    ["the worker", (phones) => [...phones].reverse()],
  ];
  // One washing of both sheep, or one cleaning of the place, wherever somebody looks.
  async function isOnce(found, task, { every = 30, washed = 0 } = {}) {
    const isList = task === found.list;
    const name = isList ? "Wash two" : "Clean the barn";
    const [one, ...others] = (await found.farms()).filter((entry) => entry.name === name);
    assert.deepEqual([others, one.every_days, one.sheep], [[], every, isList ? 2 : 0]);
    assert.equal((await found.farmReminds()).filter((said) => said === name).length, washed === 2 ? 0 : 1, "one line in what is sent");
    for (const phone of found.phones) {
      const said = (await phone.says()).filter(([own]) => own === name);
      assert.deepEqual(said, [[name, every, ...(isList ? [`${washed} of 2`] : [])]]);
      assert.equal((await phone.reminds()).filter((own) => own === name).length, washed === 2 ? 0 : 1);
      assert.deepEqual(
        (await listed(phone.database, found.farmId)).once.filter((own) => own.startsWith(name)),
        [],
      );
    }
    return one;
  }

  for (const [who, order] of orders) {
    for (const what of ["list", "barn"]) {
      test(`the same ${what === "list" ? "washing" : "cleaning"} on both: there is one, ${who} first`, async () => {
        const found = await phonesOf();
        const [first, second] = order(found.phones);
        for (const one of found.phones) await ok(one.makes(found[what]));
        await first.connect();
        await second.connect();
        await isOnce({ ...found, phones: [second] }, found[what]);
        await found.inStep([first, second]);
        const { id } = await isOnce(found, found[what]);
        // Whoever opens the farm later has it once as well.
        const late = await found.newPhone(userA);
        await isOnce({ ...found, phones: [...found.phones, late] }, found[what]);
        // It is one thing from then on: a correction of one of them is there for the other.
        await ok(correctUpkeepItem(second.database, found.farmId, id, { ...(await valuesOf(second, id)), everyDays: 45 }));
        await found.inStep([second, first]);
        await isOnce(found, found[what], { every: 45 });
      });
    }
  }
  const valuesOf = async (one, id) => {
    const { name, species, flockGroup, firstDueOn, notes } = (await one.entries()).find((entry) => entry.id === id);
    return { name, species, flockGroup, firstDueOn, notes };
  };

  test("both in the same moment, and with an answer that is lost on either phone", async () => {
    const steps = ["farm_tasks", "upkeep_items", "upkeep_item_animals"];
    for (const table of steps) {
      for (const [, order] of orders) {
        const found = await phonesOf();
        const [one, other] = order(found.phones);
        for (const phone of found.phones) await ok(phone.makes(found.list));
        await meets(one, other, table);
        await found.inStep();
        await isOnce(found, found.list);

        for (const [losesFirst, change] of [
          [true, {}],
          [false, {}],
        ]) {
          const lost = await phonesOf();
          const [first, second] = order(lost.phones);
          for (const phone of lost.phones) await ok(phone.makes(lost.list, change));
          if (losesFirst) await losesTheReply(first, table);
          else await first.connect();
          await second.connect();
          if (!losesFirst) {
            // Its own requests find the farm as the first one left it.
            const third = await lost.newPhone(second.userId);
            assert.equal((await third.entries()).length, 1);
          }
          await lost.inStep([first, second]);
          await isOnce(lost, lost.list);
        }
      }
    }
  });

  test("made regular in the middle of a sync, once the tasks have gone: it waits for the next one, and is not lost", async () => {
    const found = await phonesOf();
    const [owner, worker] = found.phones;
    await ok(createCleaning(owner.database, owner.hand(), place({ everyDays: 7 })));
    let pressed = null;
    const outcome = await owner.sync(async (request) => {
      if (request.table === "upkeep_items" && pressed === null) pressed = await owner.makes(found.list);
      return owner.send(request);
    });
    assert.deepEqual([outcome, pressed], [{ ok: true }, { ok: true }]);
    await found.inStep([owner, worker]);
    await isOnce(found, found.list);
  });

  test("corrected before an answer that was lost is heard: it is the same person's word, and nobody is asked", async () => {
    for (const change of [{ name: "Wash the ewes" }, { everyDays: 60 }]) {
      const found = await phonesOf();
      const [owner, worker] = found.phones;
      await ok(owner.makes(found.list));
      await losesTheReply(owner, "upkeep_items");
      const { id } = (await owner.entries())[0];
      await ok(correctUpkeepItem(owner.database, found.farmId, id, { ...(await valuesOf(owner, id)), everyDays: 30, ...change }));
      await found.inStep([owner, worker]);
      const wanted = { name: "Wash two", everyDays: 30, ...change };
      assert.deepEqual(
        (await found.farms()).map((entry) => [entry.name, entry.every_days, entry.sheep]),
        [[wanted.name, wanted.everyDays, 2]],
      );
    }
  });

  test("on three phones, of which the last one comes much later", async () => {
    const found = await phonesOf(3);
    const [owner, worker, late] = found.phones;
    for (const one of found.phones) await ok(one.makes(found.list));
    await found.inStep([owner, worker]);
    await ok(washAllOn(worker.database, worker.hand(), (await worker.entries())[0].id, { day: today, notes: null }));
    await found.inStep([worker, owner]);
    await late.connect();
    await found.inStep();
    await isOnce(found, found.list, { washed: 2 });
  });

  test("what each of them washed before they met counts for the one washing, by whoever washed", async () => {
    const found = await phonesOf();
    const [owner, worker] = found.phones;
    for (const [one, sheepId] of [
      [owner, found.animals[0]],
      [worker, found.animals[1]],
    ]) {
      await ok(one.makes(found.list));
      await ok(washSheep(one.database, one.hand(), (await one.entries())[0].id, [sheepId], today));
    }
    await found.inStep();
    const { id } = await isOnce(found, found.list, { washed: 2 });
    for (const one of found.phones) {
      const washing = await readWashing(one.database, found.farmId, id, today);
      assert.deepEqual(
        washing.list.map(({ sheepId, wash }) => [found.animals.indexOf(sheepId), wash.by]),
        [
          [0, userA],
          [1, userB],
        ],
      );
    }
  });

  describe("not in the same way", () => {
    // What the second one says otherwise, and how both show on its card.
    const otherwise = {
      "other days": [{ everyDays: 60 }, "every_days", 30, 60],
      "another name": [{ name: "Wash the two" }, "name", "Wash two", "Wash the two"],
      "another first day": [{ day: "2026-12-20" }, "first_due_on", today, "2026-12-20"],
      "a note": [{ notes: "With soap" }, "notes", null, "With soap"],
      "all the sheep": [{ flockGroup: "all", picked: [], species: "sheep" }, "flock_group", "picked", "all"],
    };
    for (const [name, [change, column, theirs, mine]] of Object.entries(otherwise)) {
      test(`${name}: the second one is asked, and the farm has one of the two`, async () => {
        for (const [, order] of orders) {
          for (const answer of ["the farm's", "this phone's"]) {
            const found = await phonesOf();
            const [first, second] = order(found.phones);
            await ok(first.makes(found.list));
            await ok(second.makes(found.list, change));
            await first.connect();
            await second.connect();
            const stored = async () =>
              (await found.server.query(`select to_jsonb(i) -> '${column}' as value from upkeep_items i where i.deleted_at is null`)).rows;
            assert.deepEqual(await stored(), [{ value: theirs }], "nothing is put in the place of the other by itself");
            assert.deepEqual(await second.waits(), { waiting: 0, refused: 1 });
            assert.deepEqual(await first.waits(), { waiting: 0, refused: 0 });
            // Until it is settled everybody goes by what the farm has: one washing, one line.
            assert.equal((await found.farmReminds()).length, 2, "it and the barn");
            const [entry, ...others] = await second.entries();
            assert.deepEqual(others, []);
            assert.deepEqual([entry.refused, entry.accepted !== "removed"], [{ isNew: false, removal: false, twice: true }, true]);
            // Another run asks nothing anew, and settles nothing by itself.
            await second.connect();
            assert.deepEqual([await second.waits(), await stored()], [{ waiting: 0, refused: 1 }, [{ value: theirs }]]);

            if (answer === "the farm's") {
              assert.equal(await undoUpkeepItemChange(second.database, entry.id), true);
            } else {
              const { name: called, species, flockGroup, everyDays, firstDueOn, notes } = entry;
              await ok(correctUpkeepItem(second.database, found.farmId, entry.id, { name: called, species, flockGroup, everyDays, firstDueOn, notes }));
            }
            await found.inStep([second, first]);
            assert.deepEqual(await stored(), [{ value: answer === "the farm's" ? theirs : mine }]);
            assert.equal((await found.farms()).length, 1);
          }
        }
      });
    }

    test("also when an answer was lost on the way, on either phone", async () => {
      for (const table of ["farm_tasks", "upkeep_items"]) {
        for (const isFirst of [true, false]) {
          const found = await phonesOf();
          const [first, second] = found.phones;
          await ok(first.makes(found.list));
          await ok(second.makes(found.list, { everyDays: 60 }));
          if (isFirst) await losesTheReply(first, table);
          else await first.connect();
          if (isFirst) await second.connect();
          else await losesTheReply(second, table);
          for (const one of [first, second, first, second]) await one.connect();
          // Whose came first is the farm's. The other one is asked, once.
          const [{ every_days: every }] = await found.farms();
          const asked = every === 30 ? second : first;
          const other = asked === first ? second : first;
          assert.deepEqual(
            [await asked.waits(), await other.waits()],
            [
              { waiting: 0, refused: 1 },
              { waiting: 0, refused: 0 },
            ],
            `${table} ${isFirst}`,
          );
          assert.equal((await found.farms()).length, 1);
          await undoUpkeepItemChange(asked.database, (await asked.entries())[0].id);
          await found.inStep();
          await isOnce(found, found.list, { every });
        }
      }
    });

    test("with other sheep, fewer or more: the farm keeps one, and what the second one washed is not lost", async () => {
      for (const isMore of [false, true]) {
        const found = await phonesOf();
        const lamb = await addSheep(server, userA, found.farmId, { tag_number: "0301" });
        for (const one of found.phones) await one.connect();
        const [first, second] = found.phones;
        await ok(first.makes(found.list));
        await ok(second.makes(found.list, { picked: isMore ? [...found.animals, lamb] : [found.animals[1]] }));
        await ok(washSheep(second.database, second.hand(), (await second.entries())[0].id, [found.animals[1]], today));
        await first.connect();
        await second.connect();
        assert.equal((await found.farms()).length, 1);
        const refused = (await second.entries()).find((entry) => entry.refused !== null);
        assert.deepEqual(refused.refused, { isNew: true, removal: false, twice: true });
        assert.equal(await undoUpkeepItemChange(second.database, refused.id), true);
        await found.inStep([second, first]);
        await isOnce(found, found.list);
        const washes = await serverRows(found.server, "sheep_washes");
        assert.deepEqual(
          washes.map((wash) => [wash.sheep_id, wash.done_by, wash.item_id]),
          [[found.animals[1], userB, null]],
          "she was washed, by herself",
        );
      }
    });

    test("a place for one, and sheep for the other: they are two things, and the second one is asked", async () => {
      const found = await phonesOf();
      const [first, second] = found.phones;
      await ok(first.makes(found.barn));
      await ok(second.makes(found.barn, { flockGroup: "all", species: "sheep" }));
      await first.connect();
      await second.connect();
      assert.deepEqual(
        (await found.farms()).map((entry) => entry.kind),
        ["cleaning"],
      );
      const refused = (await second.entries()).find((entry) => entry.refused !== null);
      assert.deepEqual([refused.kind, refused.refused], ["washing", { isNew: true, removal: false, twice: true }]);
      assert.equal(await undoUpkeepItemChange(second.database, refused.id), true);
      await found.inStep([second, first]);
      await isOnce(found, found.barn);
    });
  });

  test("what became of it before the second one came: a correction and a removal are asked, the rest stands", async () => {
    const after = async (happens) => {
      const found = await phonesOf();
      const [first, second] = found.phones;
      for (const one of found.phones) await ok(one.makes(found.list));
      await first.connect();
      const { id } = (await first.entries())[0];
      await happens(first, id, found);
      await first.connect();
      await second.connect();
      return { ...found, first, second, id };
    };
    // A sheep that was taken off stays off: she is a row of her own.
    const less = await after(async (first, id, { farmId, animals }) => {
      const values = await valuesOf(first, id);
      await ok(correctUpkeepItem(first.database, farmId, id, { ...values, everyDays: 30, picks: { added: [], removed: [animals[1]] } }));
    });
    await less.inStep();
    assert.deepEqual(await less.second.says(), [["Wash two", 30, "0 of 1"]]);
    // One that is stopped is among those that are no longer washed.
    const stopped = await after(async (first, id, { farmId }) => ok(stopUpkeepItem(first.database, farmId, id, today)));
    await stopped.inStep();
    assert.deepEqual((await listed(stopped.second.database, stopped.farmId)).stopped, ["wash Wash two"]);

    const answers = async ({ second, farmId, id }, isTheFarms) => {
      assert.deepEqual(await second.waits(), { waiting: 0, refused: 1 });
      if (isTheFarms) assert.equal(await undoUpkeepItemChange(second.database, id), true);
      else await ok(correctUpkeepItem(second.database, farmId, id, { ...(await valuesOf(second, id)), everyDays: 30 }));
    };
    for (const isTheFarms of [true, false]) {
      const corrected = await after(async (first, id, { farmId }) => {
        await ok(correctUpkeepItem(first.database, farmId, id, { ...(await valuesOf(first, id)), everyDays: 45 }));
      });
      await answers(corrected, isTheFarms);
      await corrected.inStep();
      await isOnce(corrected, corrected.list, { every: isTheFarms ? 45 : 30 });

      const removed = await after((first, id, { farmId }) => ok(removeUpkeepItem(first.database, farmId, id)));
      assert.equal((await removed.second.entries())[0].accepted, "removed");
      await answers(removed, isTheFarms);
      await removed.inStep();
      if (isTheFarms) assert.deepEqual(await removed.farms(), []);
      else await isOnce(removed, removed.list);
    }
  });

  test("its sheep and its days, changed by the second one before they met, are changes of the one that is there", async () => {
    const found = await phonesOf();
    const [owner, worker] = found.phones;
    const lamb = await addSheep(server, userA, found.farmId, { tag_number: "0301" });
    await found.inStep();
    for (const one of found.phones) await ok(one.makes(found.list));
    const { id } = (await worker.entries())[0];
    const picks = { added: [{ id: nextId(), sheepId: lamb }], removed: [found.animals[0]] };
    await ok(correctUpkeepItem(worker.database, found.farmId, id, { ...(await valuesOf(worker, id)), everyDays: 30, picks }));
    await found.inStep([owner, worker]);
    for (const one of found.phones) {
      const { picked } = await readWashing(one.database, found.farmId, id, today);
      assert.deepEqual(picked.sort(), [found.animals[1], lamb].sort());
    }
  });

  test("stopped by one of them before they met, it is stopped for both, whoever comes first", async () => {
    for (const [, order] of orders) {
      const found = await phonesOf();
      const [owner, worker] = found.phones;
      for (const one of found.phones) await ok(one.makes(found.list));
      await ok(stopUpkeepItem(worker.database, found.farmId, (await worker.entries())[0].id, today));
      await found.inStep(order(found.phones));
      assert.equal((await found.farms()).length, 1);
      for (const one of [owner, worker]) assert.deepEqual((await listed(one.database, found.farmId)).stopped, ["wash Wash two"]);
    }
  });

  test("once everybody has the one, two corrections of it are asked like those of any other", async () => {
    const found = await phonesOf();
    const [owner, worker] = found.phones;
    for (const one of found.phones) await ok(one.makes(found.list));
    await found.inStep();
    const { id } = (await owner.entries())[0];
    for (const [one, name] of [
      [owner, "Wash the ewes"],
      [worker, "Wash the rams"],
    ]) {
      await ok(correctUpkeepItem(one.database, found.farmId, id, { ...(await valuesOf(one, id)), everyDays: 30, name }));
    }
    await owner.connect();
    await worker.connect();
    const [entry] = await worker.entries();
    assert.deepEqual([entry.name, entry.farms.name, entry.refused], ["Wash the rams", "Wash the ewes", { isNew: false, removal: false }]);
  });

  test("taken back before it was ever sent, it leaves the other one's alone", async () => {
    const found = await phonesOf();
    const [owner, worker] = found.phones;
    for (const one of found.phones) await ok(one.makes(found.list));
    await ok(removeUpkeepItem(worker.database, found.farmId, (await worker.entries())[0].id));
    await found.inStep([owner, worker]);
    await isOnce(found, found.list);
  });

  describe("while a third one ticks an animal of the list", () => {
    const ticks = async (one, found, row) =>
      ok(
        tickAnimals(one.database, {
          farmId: found.farmId,
          taskId: found.list,
          rowIds: [row],
          userId: one.userId,
          today,
          newId: nextId,
          at: `${today}T10:00:00.000Z`,
        }),
      );

    test("ticked first: the list stays as it is, nobody washes it a second time, and what they washed is kept", async () => {
      for (const lost of [null, "farm_tasks", "upkeep_items"]) {
        const found = await phonesOf(3);
        const [owner, worker, third] = found.phones;
        for (const one of [owner, worker]) await ok(one.makes(found.list));
        await ok(washSheep(owner.database, owner.hand(), (await owner.entries())[0].id, [found.animals[1]], today));
        await ticks(third, found, found.rows[0]);
        await third.connect();
        if (lost) await losesTheReply(owner, lost);
        for (const one of [owner, worker, third]) await one.connect();
        // One thing to do and one line about it: the list, with its tick.
        assert.deepEqual(await found.farms(), [], `lost: ${lost}`);
        assert.equal((await found.farmReminds()).filter((name) => name === "Wash two").length, 1);
        for (const one of [owner, worker]) {
          assert.deepEqual([await one.waits(), await one.entries()], [{ waiting: 0, refused: 1 }, []]);
          const refused = (await readTasks(one.database, found.farmId)).find((task) => task.id === found.list);
          assert.deepEqual(refused.refused, { isNew: false, removal: true, begun: true });
          assert.equal(await undoTaskChange(one.database, found.list), true);
        }
        await found.inStep();
        for (const one of found.phones) {
          assert.deepEqual((await readTaskEntry(one.database, found.farmId, found.list)).animals, { total: 2, done: 1 });
          assert.equal((await one.reminds()).filter((name) => name === "Wash two").length, 1);
        }
        assert.deepEqual(
          (await serverRows(found.server, "sheep_washes")).map((wash) => [wash.sheep_id, wash.item_id, wash.done_by]),
          [[found.animals[1], null, userA]],
          "the sheep that was washed was washed",
        );
        // Finished, it is made regular like any other: once.
        await ticks(third, found, found.rows[1]);
        await found.inStep([third, owner, worker]);
        for (const one of [owner, worker]) await ok(one.makes(found.list, { day: "2027-01-14" }));
        await found.inStep();
        assert.equal((await found.farms()).length, 1);
      }
    });

    test("where what it cost was noted already, that waits for its person, and is not taken off by itself", async () => {
      const found = await phonesOf();
      const [owner, worker] = found.phones;
      await ok(owner.makes(found.barn));
      const [entry] = await owner.entries();
      const note = { id: nextId(), farmId: found.farmId, itemId: entry.id, userId: userA, act: "done", day: today, notes: null };
      await ok(recordUpkeep(owner.database, { ...note, cost: { amount: 5000 } }));
      await ok(completeTask(worker.database, found.farmId, found.barn, true, `${today}T08:00:00.000Z`));
      await worker.connect();
      await owner.connect();
      assert.deepEqual(await found.farms(), []);
      const [stays] = await owner.entries();
      assert.deepEqual([stays.id, stays.refused], [entry.id, { isNew: true, removal: false }]);
      assert.equal((await owner.database.all("select amount from finance_entries")).length, 1);
      assert.equal(await undoUpkeepItemChange(owner.database, entry.id), true);
      assert.equal(await undoTaskChange(owner.database, found.barn), true);
      await found.inStep();
    });

    test("done in the meantime: it stays among what was done, and is made regular from there", async () => {
      for (const what of ["list", "barn"]) {
        const found = await phonesOf();
        const [owner, worker] = found.phones;
        await ok(owner.makes(found[what]));
        if (what === "list") for (const row of found.rows) await ticks(worker, found, row);
        else await ok(completeTask(worker.database, found.farmId, found.barn, true, `${today}T08:00:00.000Z`));
        await worker.connect();
        await owner.connect();
        assert.deepEqual([await owner.waits(), await found.farms()], [{ waiting: 0, refused: 1 }, []]);
        const refused = (await readTasks(owner.database, found.farmId)).find((task) => task.id === found[what]);
        assert.deepEqual([refused.refused.begun, refused.farms.completedAt !== null], [true, true]);
        assert.equal(await undoTaskChange(owner.database, found[what]), true);
        await found.inStep();
        for (const one of found.phones) await ok(one.makes(found[what], { day: "2027-01-14" }));
        await found.inStep();
        assert.equal((await found.farms()).length, 1);
        assert.equal((await listed(worker.database, found.farmId)).done.length, 1);
      }
    });

    test("ticked last: she counts as washed in the one washing, once", async () => {
      const found = await phonesOf(3);
      const [owner, worker, third] = found.phones;
      for (const one of [owner, worker]) await ok(one.makes(found.list));
      await ticks(third, found, found.rows[0]);
      await found.inStep([owner, worker, third]);
      const { id } = await isOnce(found, found.list, { washed: 1 });
      const washes = await serverRows(found.server, "sheep_washes");
      assert.deepEqual(
        washes.map((wash) => [wash.sheep_id, wash.item_id, wash.done_by]),
        [[found.animals[0], id, userA]],
      );
    });
  });

  test("a task that is done is made regular once as well, and stays among what was done", async () => {
    const found = await phonesOf();
    const [owner, worker] = found.phones;
    await ok(completeTask(owner.database, found.farmId, found.barn, true, `${today}T08:00:00.000Z`));
    await found.inStep();
    for (const one of found.phones) await ok(one.makes(found.barn, { day: "2027-01-14" }));
    await found.inStep([worker, owner]);
    assert.deepEqual(
      (await found.farms()).map((entry) => [entry.name, entry.every_days]),
      [["Clean the barn", 30]],
    );
    assert.deepEqual((await listed(owner.database, found.farmId)).done, [`Clean the barn ${today}`]);
    // Somebody who makes it regular once more, with the first one in view, wants a second one.
    await ok(owner.makes(found.barn, { name: "Clean the barn well", everyDays: 90, day: "2027-01-14" }));
    await found.inStep();
    assert.deepEqual((await found.farms()).map((entry) => entry.name).sort(), ["Clean the barn", "Clean the barn well"]);
  });

  test("the sheep are those of the list, also where one phone knows more of them", async () => {
    // A third sheep was put on the list, and only the worker's phone has heard of it.
    const grown = await phonesOf();
    const lamb = await addSheep(server, userA, grown.farmId, { tag_number: "0301" });
    await addTaskAnimal(server, userA, grown.farmId, grown.list, lamb);
    await grown.phones[1].connect();
    // One of them was sold, and only the owner's phone knows.
    const [owner] = grown.phones;
    const terms = { kind: "sold", day: today, expectedSaleId: null };
    await ok(recordLeaving(owner.database, grown.farmId, grown.animals[0], terms));
    const { list } = await readTaskEntry(owner.database, grown.farmId, grown.list);
    const living = list.map((animal) => animal.sheepId).filter((id) => id !== grown.animals[0]);
    await ok(owner.makes(grown.list, { picked: living }));
    await ok(grown.phones[1].makes(grown.list));
    for (const one of [...grown.phones, ...grown.phones]) await one.connect();
    assert.deepEqual([(await grown.farms()).length, await grown.phones[1].waits()], [1, { waiting: 0, refused: 0 }]);
    for (const one of grown.phones) assert.deepEqual(await one.says(), [["Wash two", 30, "0 of 2"]], "the one that is left of both, and the third");
  });

  test("of a list that is done, a sheep that has left since makes no other washing of it", async () => {
    const found = await phonesOf();
    const [owner, worker] = found.phones;
    const rowIds = found.rows;
    const tick = { farmId: found.farmId, taskId: found.list, userId: userB, today, newId: nextId, at: `${today}T10:00:00.000Z` };
    await ok(tickAnimals(worker.database, { ...tick, rowIds }));
    await found.inStep([worker, owner]);
    // Only the owner's phone knows that one of the two was sold.
    await ok(recordLeaving(owner.database, found.farmId, found.animals[0], { kind: "sold", day: today, expectedSaleId: null }));
    const next = { day: "2027-01-14" };
    await ok(owner.makes(found.list, { ...next, picked: [found.animals[1]] }));
    await ok(worker.makes(found.list, next));
    await found.inStep([owner, worker]);
    assert.deepEqual(
      (await found.farms()).map((entry) => entry.name),
      ["Wash two"],
    );
    for (const one of found.phones) assert.deepEqual(await one.says(), [["Wash two", 30, "0 of 1"]]);
  });

  test("entered and made regular without a connection, it is there once with the first sync", async () => {
    const found = await phonesOf();
    const [owner, worker] = found.phones;
    const id = nextId();
    const plan = {
      title: "Wash the ram",
      kind: "cleaning",
      species: "sheep",
      dueOn: today,
      health: null,
      notes: null,
      animals: [{ id: nextId(), sheepId: found.animals[0] }],
    };
    await ok(createTask(owner.database, { id, farmId: found.farmId, userId: userA, ...plan }));
    await ok(owner.makes(id));
    await found.inStep([owner, worker]);
    assert.deepEqual(await worker.says(), [["Wash the ram", 30, "0 of 1"]]);
  });

  test("two lists that say the same are two washings: a name makes nothing the same", async () => {
    const found = await phonesOf();
    const [owner, worker] = found.phones;
    const twin = await addTask(found.server, userA, found.farmId, { title: "Wash two", kind: "cleaning", due_on: today });
    for (const sheepId of found.animals) await addTaskAnimal(found.server, userA, found.farmId, twin, sheepId);
    await found.inStep();
    await ok(owner.makes(found.list));
    await ok(worker.makes(twin));
    // And one that was entered by itself, with the same name and the same sheep.
    const values = { name: "Wash two", everyDays: 30, picked: found.animals };
    await ok(createCleaning(worker.database, worker.hand(), sheep({ flockGroup: "picked", ...values })));
    await found.inStep();
    assert.equal((await found.farms()).length, 3);
  });

  test("beside an app of before, which does not say of what it made it, both stay", async () => {
    const found = await phonesOf();
    const [owner, before] = found.phones;
    await ok(owner.makes(found.list));
    // As version 0.7.0 writes it: an id that it drew, and the list removed like any other task.
    const values = { name: "Wash two", everyDays: 30, picked: found.animals };
    await ok(createCleaning(before.database, before.hand(), sheep({ flockGroup: "picked", ...values })));
    await ok(removeTask(before.database, found.farmId, found.list));
    await found.inStep([before, owner]);
    assert.equal((await found.farms()).length, 2, "nobody can tell that they are one");
  });
});
