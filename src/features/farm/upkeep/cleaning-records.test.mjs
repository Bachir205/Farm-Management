// Checks the cleaning of a farm in one place, on a real SQLite (Node's own):
// what was entered on its page and among the tasks shows in both, what is to do
// once and what comes again, and a task that is made regular. The last part has
// a real Postgres in memory as the server, with an owner's phone and a worker's.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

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
import { completeTask, correctTask, readBoard, readTaskEntry, readTasks, tickAnimals, undoTaskChange, untickAnimal } from "../../tasks/task-records.ts";
import { cleaningFor, cleaningTables, createCleaning, firstToClean, isWashing, makeRegular, readCleaning } from "./cleaning-records.ts";
import { correctUpkeepItem, markUpkeepDone, stopUpkeepItem } from "./upkeep-records.ts";
import { finishWashing, readWashing, washAllOn } from "./washing-records.ts";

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
    test(`what one enters shows for the other, and a task made regular on both phones is there twice, for people to see (${ownerFirst ? "owner" : "worker"} first)`, async () => {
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
      await syncAll();
      const { regular } = await readCleaning(owner.database, farmId, today);
      assert.deepEqual(
        regular
          .filter((entry) => !isWashing(entry))
          .map((entry) => entry.everyDays)
          .sort(),
        [14, 7],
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
