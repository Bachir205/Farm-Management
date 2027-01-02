// Checks what the Tasks tab reads and writes in the phone's database, on a
// real SQLite (Node's own): the tasks by their day, the reminders read from
// the health, the matings, the feed and the upkeep, a task entered, corrected, done and
// removed, the animals of a task ticked with their health events, and the
// same sent to a real Postgres in memory.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { userA, userB } from "../../../supabase/tests/server-database.mjs";
import { claimFor } from "../../lib/db/account.ts";
import { countWaiting } from "../../lib/sync/local-changes.ts";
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
import { correctHealth, holdsSeen, readHealth, readHealthEntry, recordHealth, saleHoldsOn } from "../sheep/health-records.ts";
import { recordLeaving } from "../sheep/sheep-records.ts";
import {
  boardFor,
  bucketOf,
  completeTask,
  correctTask,
  countToDo,
  createTask,
  doneOf,
  otherWithdrawalOf,
  readBoard,
  readTaskEntry,
  readTasks,
  removeTask,
  standsOn,
  taskTables,
  tickAnimals,
  undoTaskChange,
  untickAnimal,
} from "./task-records.ts";

const awa = "aaaaaaaa-0000-4000-8000-000000000001";
const moussa = "bbbbbbbb-0000-4000-8000-000000000002";
const baobab = "11111111-0000-4000-8000-00000000000a";
const niayes = "22222222-0000-4000-8000-00000000000b";
const noon = "2026-12-13T12:00:00.000Z";
const today = "2026-12-09";

let made = 0;
const nextId = () => `7a5c0000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;

async function phoneWithFarm() {
  const database = await openPhone();
  await claimFor(database, awa);
  for (const [id, name] of [
    [baobab, "Baobab Farm"],
    [niayes, "Ferme des Niayes"],
  ]) {
    await database.run("insert into farms (id, name, owner_id, created_at, updated_at) values (?, ?, ?, ?, ?)", [id, name, awa, noon, noon]);
    await database.run("insert into farm_members (farm_id, user_id, role, created_at, updated_at) values (?, ?, 'owner', ?, ?)", [id, awa, noon, noon]);
  }
  await database.run("insert into farm_members (farm_id, user_id, role, name, created_at, updated_at) values (?, ?, 'worker', 'Moussa', ?, ?)", [
    baobab,
    moussa,
    noon,
    noon,
  ]);
  return database;
}

// Rows as the server gave them, written straight into the phone's tables.
const written = (database, table, row) => {
  const columns = Object.keys(row);
  return database.run(`insert into ${table} (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`, Object.values(row)).then(() => row.id);
};
const fromServer = (database, values) =>
  written(database, "sheep", {
    id: nextId(),
    farm_id: baobab,
    tag_number: "0231",
    sex: "female",
    status: "alive",
    created_at: noon,
    updated_at: noon,
    ...values,
  });
const cared = (database, sheepId, values) =>
  written(database, "sheep_health_records", {
    id: nextId(),
    farm_id: baobab,
    sheep_id: sheepId,
    kind: "vaccination",
    title: "Sheep pox",
    recorded_on: "2026-06-14",
    next_due_on: null,
    withdrawal_until: null,
    notes: null,
    created_at: noon,
    updated_at: noon,
    ...values,
  });
const mated = (database, eweId, values) =>
  written(database, "sheep_matings", {
    id: nextId(),
    farm_id: baobab,
    ewe_id: eweId,
    ram_id: null,
    mated_on: "2026-07-15",
    expected_lambing_on: "2026-12-12",
    status: "mated",
    lambed_on: null,
    stillborn_count: 0,
    notes: null,
    created_at: noon,
    updated_at: noon,
    ...values,
  });
const feedItem = (database, values) =>
  written(database, "feed_items", {
    id: nextId(),
    farm_id: baobab,
    name: "Hay",
    unit: "kg",
    species: null,
    low_stock_days: 14,
    notes: null,
    created_at: noon,
    updated_at: noon,
    ...values,
  });
const feedMovement = (database, itemId, values) =>
  written(database, "feed_movements", {
    id: nextId(),
    farm_id: baobab,
    feed_item_id: itemId,
    kind: "usage",
    quantity: 10,
    recorded_on: today,
    species: null,
    notes: null,
    created_at: noon,
    updated_at: noon,
    ...values,
  });
const upkeepItem = (database, values) =>
  written(database, "upkeep_items", {
    id: nextId(),
    farm_id: baobab,
    kind: "cleaning",
    name: "Shelter A",
    species: null,
    every_days: 14,
    first_due_on: today,
    created_at: noon,
    updated_at: noon,
    ...values,
  });
const upkeepRecord = (database, itemId, values) =>
  written(database, "upkeep_records", {
    id: nextId(),
    farm_id: baobab,
    item_id: itemId,
    kind: "done",
    done_on: today,
    created_at: noon,
    updated_at: noon,
    ...values,
  });
const taskFromServer = (database, values) =>
  written(database, "farm_tasks", {
    id: nextId(),
    farm_id: baobab,
    title: "Clean the barn",
    kind: "cleaning",
    species: null,
    due_on: today,
    completed_at: null,
    health_kind: null,
    health_title: null,
    health_next_due_on: null,
    health_withdrawal_until: null,
    notes: null,
    created_at: noon,
    updated_at: noon,
    ...values,
  });
const newTask = (values) => ({
  id: nextId(),
  farmId: baobab,
  userId: awa,
  title: "Deworm the ewes",
  kind: "health",
  species: "sheep",
  dueOn: today,
  health: null,
  notes: null,
  animals: [],
  at: noon,
  ...values,
});

const said = (items) =>
  items.map((item) =>
    item.source === "task"
      ? `task ${item.task.title}`
      : item.source === "health"
        ? `${item.source} ${item.title} x${item.animals.length}`
        : item.source === "lambing"
          ? `lambing ${item.ewe.tag}`
          : item.source === "upkeep"
            ? `upkeep ${item.need} ${item.name}`
            : item.source === "washing"
              ? `washing ${item.ownName ?? item.group} ${item.washed}/${item.total}`
              : `feed ${item.name}`,
  );

describe("the board of the farm", () => {
  test("puts the tasks by their day in four parts, and the done ones apart, the latest first", async () => {
    const database = await phoneWithFarm();
    await taskFromServer(database, { title: "Buy hay", kind: "feed", due_on: "2026-12-07" });
    await taskFromServer(database, { title: "Clean the barn", due_on: today });
    await taskFromServer(database, { title: "Fix the gate", kind: "maintenance", due_on: "2026-12-16" });
    await taskFromServer(database, { title: "Shear", kind: "general", due_on: "2026-12-17" });
    await taskFromServer(database, { title: "Count the flock", kind: "general", due_on: "2026-11-30", completed_at: "2026-11-30T10:00:00.000Z" });
    await taskFromServer(database, { title: "Pay the vet", kind: "general", due_on: "2026-12-01", completed_at: "2026-12-02T10:00:00.000Z" });
    await taskFromServer(database, { title: "Removed", kind: "general", due_on: today, deleted_at: noon });
    await taskFromServer(database, { id: nextId(), farm_id: niayes, title: "Elsewhere", kind: "general", due_on: today });

    const board = await readBoard(database, baobab, today);

    assert.deepEqual(said(board.late), ["task Buy hay"]);
    assert.deepEqual(said(board.today), ["task Clean the barn"]);
    assert.deepEqual(said(board.week), ["task Fix the gate"]);
    assert.deepEqual(said(board.upcoming), ["task Shear"]);
    assert.deepEqual(
      board.done.map((task) => task.title),
      ["Pay the vet", "Count the flock"],
    );
    assert.deepEqual(board.refused, []);
    assert.equal(countToDo(board), 2);
    assert.deepEqual(
      board.late.map((item) => [item.day, item.daysLeft, item.bucket]),
      [["2026-12-07", -2, "late"]],
    );
    assert.deepEqual([bucketOf("2026-12-16", today), bucketOf("2026-12-17", today), bucketOf("2026-12-08", today)], ["week", "upcoming", "late"]);
    assert.deepEqual(standsOn("2026-12-08", today), { day: "2026-12-08", daysLeft: -1, bucket: "late" });
    assert.deepEqual(standsOn("2026-12-19", today), { day: "2026-12-19", daysLeft: 10, bucket: "upcoming" });
  });

  test("reminds of the vaccines and dewormings due, grouped by product and day, for the living animals", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, {});
    const fatou = await fromServer(database, { tag_number: "0187", name: "Fatou" });
    const lamb = await fromServer(database, { tag_number: "0302" });
    const gone = await fromServer(database, { tag_number: "0100", status: "sold" });
    const deleted = await fromServer(database, { tag_number: "0101", deleted_at: noon });
    // The same vaccine due the same day for two animals: one reminder.
    await cared(database, ewe, { next_due_on: "2026-12-14" });
    await cared(database, fatou, { next_due_on: "2026-12-14" });
    // The latest sheep pox of the lamb says nothing: an older one planned a next.
    await cared(database, lamb, { recorded_on: "2026-01-01", next_due_on: "2026-06-01" });
    await cared(database, lamb, { recorded_on: "2026-07-01", next_due_on: null });
    // A deworming overdue, a treatment with a next day (not reminded of), an animal gone, one deleted.
    await cared(database, fatou, { kind: "deworming", title: "Albendazole", next_due_on: "2026-12-01" });
    await cared(database, ewe, { kind: "treatment", title: "Oxytetracycline", next_due_on: "2026-12-10" });
    await cared(database, gone, { next_due_on: today });
    await cared(database, deleted, { next_due_on: today });
    await cared(database, ewe, { title: "PPR", next_due_on: "2027-03-01" });

    const board = await readBoard(database, baobab, today);

    assert.deepEqual(said(board.late), ["health Albendazole x1"]);
    assert.deepEqual(said(board.today), []);
    assert.deepEqual(said(board.week), ["health Sheep pox x2"]);
    assert.deepEqual(said(board.upcoming), ["health PPR x1"]);
    const pox = board.week[0];
    assert.deepEqual([pox.care, pox.day, pox.animals.map((animal) => animal.tag)], ["vaccination", "2026-12-14", ["0187", "0231"]]);
    assert.equal(board.late[0].care, "deworming");
  });

  test("reminds of the lambings within two weeks and those overdue, and of the feed that runs low or out", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, {});
    const fatou = await fromServer(database, { tag_number: "0187", name: "Fatou" });
    const mariam = await fromServer(database, { tag_number: "0154" });
    const sold = await fromServer(database, { tag_number: "0100", status: "sold" });
    await mated(database, ewe, { expected_lambing_on: "2026-12-12" });
    await mated(database, fatou, { expected_lambing_on: "2026-12-07", status: "pregnant" });
    await mated(database, mariam, { expected_lambing_on: "2026-12-24" });
    await mated(database, sold, { expected_lambing_on: today });
    await mated(database, ewe, { mated_on: "2026-01-01", expected_lambing_on: "2026-05-31", status: "lambed", lambed_on: "2026-05-30" });
    const hay = await feedItem(database, { name: "Hay" });
    await feedMovement(database, hay, { kind: "purchase", quantity: 100, recorded_on: "2026-12-01" });
    await feedMovement(database, hay, { quantity: 10, recorded_on: "2026-12-08" });
    await feedMovement(database, hay, { quantity: 10, recorded_on: today });
    const grain = await feedItem(database, { name: "Grain", species: "poultry" });
    await feedMovement(database, grain, { kind: "purchase", quantity: 5, recorded_on: "2026-12-01" });
    await feedMovement(database, grain, { quantity: 5, recorded_on: today });
    const salt = await feedItem(database, { name: "Salt" });
    await feedMovement(database, salt, { kind: "purchase", quantity: 1000, recorded_on: "2026-12-01" });
    await feedMovement(database, salt, { quantity: 1, recorded_on: today });
    // A feed the farm no longer uses: it is out, and nobody has to buy it.
    const bran = await feedItem(database, { name: "Bran", stopped_on: "2026-12-05" });
    await feedMovement(database, bran, { quantity: 1, recorded_on: "2026-12-04" });

    const board = await readBoard(database, baobab, today);

    assert.deepEqual(said(board.late), ["lambing 0187"]);
    assert.deepEqual(said(board.today), ["feed Grain"]);
    assert.deepEqual(said(board.week), ["lambing 0231"]);
    assert.deepEqual(said(board.upcoming), ["feed Hay"], "a lambing in two weeks and a feed that lasts are not reminded of");
    const hayReminder = board.upcoming[0];
    assert.deepEqual([hayReminder.status, hayReminder.daysOfStock, hayReminder.day, hayReminder.daysLeft], ["low", 8, "2026-12-17", 8]);
    assert.deepEqual([board.today[0].status, board.today[0].daysOfStock, board.today[0].daysLeft], ["empty", null, 0]);
    assert.equal(countToDo(board), 2);

    // The animals looked at: the feed of the poultry is not among the sheep's, the feed of the farm is under every choice.
    assert.deepEqual(said(boardFor(board, "sheep").today), []);
    assert.deepEqual(said(boardFor(board, "sheep").week), ["lambing 0231"]);
    assert.deepEqual(said(boardFor(board, "sheep").upcoming), ["feed Hay"]);
    assert.deepEqual(said(boardFor(board, "poultry").week), []);
    assert.deepEqual(said(boardFor(board, "poultry").upcoming), ["feed Hay"]);
  });

  test("reminds of the cleaning and the services on their day, of a tool to repair today, and lists what was done of them", async () => {
    const database = await phoneWithFarm();
    const shelter = await upkeepItem(database, { name: "Shelter A", species: "sheep", first_due_on: "2026-12-07" });
    const coop = await upkeepItem(database, { name: "Coop", species: "poultry", first_due_on: today });
    const pump = await upkeepItem(database, { kind: "equipment", name: "Water pump", every_days: 90, first_due_on: "2026-12-16" });
    await upkeepItem(database, { kind: "equipment", name: "Generator", every_days: 90, first_due_on: "2027-02-01" });
    await upkeepRecord(database, pump, { kind: "problem", done_on: "2026-12-05", notes: "No water comes up" });
    await upkeepItem(database, { name: "Old shelter", first_due_on: "2026-12-01", stopped_on: "2026-12-02" });
    await taskFromServer(database, { title: "Pay the vet", kind: "general", due_on: today });

    const board = await readBoard(database, baobab, today);

    assert.deepEqual(said(board.late), ["upkeep done Shelter A"]);
    assert.deepEqual(said(board.today), ["upkeep done Coop", "task Pay the vet", "upkeep repair Water pump"]);
    assert.deepEqual(said(board.week), ["upkeep done Water pump"]);
    assert.deepEqual(said(board.upcoming), ["upkeep done Generator"]);
    assert.deepEqual([board.late[0].itemId, board.late[0].kind, board.late[0].everyDays, board.late[0].daysLeft], [shelter, "cleaning", 14, -2]);
    assert.equal(countToDo(board), 4);
    assert.deepEqual(said(boardFor(board, "sheep").late), ["upkeep done Shelter A"]);
    assert.deepEqual(said(boardFor(board, "sheep").today), ["task Pay the vet", "upkeep repair Water pump"]);
    assert.deepEqual(said(boardFor(board, "poultry").late), []);

    // Cleaned: it leaves what is to do, and is among what was done, with the tasks, the latest first.
    await upkeepRecord(database, shelter, { done_on: today, created_at: "2026-12-09T09:00:00.000Z" });
    await upkeepRecord(database, coop, { done_on: "2026-12-08", created_at: "2026-12-09T11:00:00.000Z" });
    await taskFromServer(database, { title: "Buy hay", kind: "feed", due_on: today, completed_at: "2026-12-09T10:00:00.000Z" });
    await taskFromServer(database, { title: "Count the flock", kind: "general", due_on: today, completed_at: "2026-12-07T10:00:00.000Z" });
    const after = await readBoard(database, baobab, today);
    const done = (list) => doneOf(list).map((item) => (item.source === "task" ? `task ${item.task.title}` : `upkeep ${item.act} ${item.name} ${item.day}`));
    assert.deepEqual([said(after.late), after.done.length, after.upkeepDone.length], [[], 2, 2]);
    assert.deepEqual(done(after), ["task Buy hay", `upkeep done Shelter A ${today}`, "upkeep done Coop 2026-12-08", "task Count the flock"]);
    assert.deepEqual(done(boardFor(after, "sheep")), ["task Buy hay", `upkeep done Shelter A ${today}`, "task Count the flock"]);
  });

  test("does not ask again today for what was done today: the next time is among the days to come, by its own day", async () => {
    const database = await phoneWithFarm();
    const troughs = await upkeepItem(database, { name: "Troughs", every_days: 7, first_due_on: "2026-12-07" });
    const coop = await upkeepItem(database, { name: "Coop", every_days: 1, first_due_on: today });
    await upkeepRecord(database, troughs, {});
    await upkeepRecord(database, coop, {});
    const board = await readBoard(database, baobab, today);
    assert.deepEqual([said(board.late), said(board.today), said(board.upcoming)], [[], [], []]);
    assert.deepEqual(
      board.week.map((item) => [item.name, item.day, item.daysLeft, item.doneToday]),
      [
        ["Coop", "2026-12-10", 1, true],
        ["Troughs", "2026-12-16", 7, true],
      ],
      "from tomorrow to the seventh day",
    );
    assert.equal(countToDo(board), 0);
    // The next day each is where its day puts it.
    const tomorrow = await readBoard(database, baobab, "2026-12-10");
    assert.deepEqual([said(tomorrow.today), said(tomorrow.week)], [["upkeep done Coop"], ["upkeep done Troughs"]]);
  });

  test("asks today for a supply that is used up, and in the week for one that runs low", async () => {
    const database = await phoneWithFarm();
    const supply = async (name, values, ...quantities) => {
      const id = await upkeepItem(database, { kind: "supply", name, every_days: null, unit: "L", ...values });
      for (const quantity of quantities) {
        await upkeepRecord(database, id, { kind: quantity > 0 ? "purchase" : "usage", quantity: Math.abs(quantity) });
      }
    };
    await supply("Diesel", { low_stock: 5 }, 20, -16);
    await supply("Engine oil", {}, 1, -1);
    await supply("Petrol", { low_stock: 5 }, 20);
    await taskFromServer(database, { title: "Pay the vet", kind: "general", due_on: "2026-12-12" });

    const board = await readBoard(database, baobab, today);
    assert.deepEqual([said(board.late), said(board.today), said(board.upcoming)], [[], ["upkeep buy Engine oil"], []]);
    assert.deepEqual(said(board.week), ["task Pay the vet", "upkeep buy Diesel"], "after what has a day of its own");
    assert.deepEqual(
      [board.today[0].left, board.week[1].left],
      [
        { quantity: 0, unit: "L" },
        { quantity: 4, unit: "L" },
      ],
    );
    assert.equal(countToDo(board), 1, "the badge counts the one that is used up");
    assert.deepEqual(said(boardFor(board, "poultry").today), ["upkeep buy Engine oil"], "for the whole farm");
  });

  test("reminds of the washings on their day, with how far they are, and lists those that were over", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, { tag_number: "0101" });
    const ram = await fromServer(database, { tag_number: "0201", sex: "male" });
    const washing = (values) => upkeepItem(database, { kind: "washing", name: "all", species: "sheep", flock_group: "all", ...values });
    const everyone = await washing({ first_due_on: "2026-12-08" });
    await washing({ name: "ewes", flock_group: "ewes", first_due_on: "2026-12-14" });
    await washing({ name: "Before the feast", every_days: null, first_due_on: "2026-12-24" });
    await washing({ first_due_on: "2026-12-01", stopped_on: "2026-12-02" });
    await washing({ name: "lambs", flock_group: "lambs", first_due_on: "2026-12-01" });
    const wash = (sheepId, values) =>
      written(database, "sheep_washes", {
        id: nextId(),
        farm_id: baobab,
        sheep_id: sheepId,
        item_id: everyone,
        washed_on: today,
        created_at: noon,
        updated_at: noon,
        ...values,
      });
    await wash(ewe, { done_by: moussa });

    const board = await readBoard(database, baobab, today);
    assert.deepEqual(said(board.late), ["washing all 1/2"]);
    assert.deepEqual(said(board.week), ["washing ewes 0/1"]);
    assert.deepEqual(said(board.upcoming), ["washing Before the feast 0/2"]);
    assert.equal(countToDo(board), 1);
    // A washing is for the sheep, whatever else the farm has.
    assert.equal(boardFor(board, "sheep").late.length, 1);
    assert.equal(boardFor(board, "poultry").late.length, 0);

    // With the last one it is done, and today it is not asked for again, however near the next time is.
    await wash(ram, { done_by: awa });
    await upkeepRecord(database, everyone, { done_by: awa });
    await database.run("update upkeep_items set every_days = 3 where id = ?", [everyone]);
    const later = await readBoard(database, baobab, today);
    assert.deepEqual([said(later.late), said(later.today)], [[], []]);
    assert.deepEqual(said(later.week), ["washing all 0/2", "washing ewes 0/1"], "in three days, and in five");
    assert.deepEqual(said(later.upcoming), ["washing Before the feast 0/2"]);
    assert.deepEqual(
      doneOf(later).map((item) => [item.source, item.day, item.washed, item.people]),
      [["washing", today, 2, [moussa, awa]]],
    );
    assert.deepEqual(boardFor(later, "poultry").washingDone, []);
    assert.deepEqual(said((await readBoard(database, baobab, "2026-12-10")).week), ["washing all 0/2", "washing ewes 0/1"]);
  });

  test("what the server refused changes no reminder: the farm goes by what it has", async () => {
    const database = await phoneWithFarm();
    const refused = { local_state: "refused", local_error: '{"code":"conflict"}', local_revision: 1 };
    const ewe = await fromServer(database, { tag_number: "0101" });
    const other = await fromServer(database, { tag_number: "0102" });
    // Put off, removed, and marked as lambed on this phone alone.
    await mated(database, ewe, { expected_lambing_on: "2027-03-01", ...refused, local_changes: '{"expected_lambing_on":"2026-12-12"}' });
    await mated(database, other, { expected_lambing_on: "2026-12-08", status: "lambed", ...refused, local_changes: '{"status":"mated","lambed_on":null}' });
    // Never taken by the farm.
    await mated(database, other, { expected_lambing_on: "2026-12-10", updated_at: null, ...refused });
    // An animal that this phone alone says is sold still has its care to come, and one the farm never took has none.
    const sold = await fromServer(database, {
      tag_number: "0103",
      status: "sold",
      sale_date: today,
      ...refused,
      local_changes: '{"status":"alive","sale_date":null}',
    });
    await cared(database, sold, { next_due_on: today });
    const newcomer = await fromServer(database, { tag_number: "0101", updated_at: null, ...refused });
    await cared(database, newcomer, { next_due_on: today, updated_at: null, ...refused, local_error: '{"code":"23503"}' });
    // A vaccination that the farm never took does not settle the one that is due.
    await cared(database, ewe, { title: "PPR", next_due_on: "2026-12-07" });
    await cared(database, ewe, { title: "PPR", recorded_on: today, next_due_on: "2027-06-01", updated_at: null, ...refused });
    const hay = await feedItem(database, { name: "Straw", low_stock_days: 1, ...refused, local_changes: '{"name":"Hay","low_stock_days":14}' });
    await feedMovement(database, hay, { kind: "purchase", quantity: 100, recorded_on: "2026-12-01" });
    await feedMovement(database, hay, { quantity: 10 });

    const board = await readBoard(database, baobab, today);
    assert.deepEqual(said(board.late), ["health PPR x1", "lambing 0102"]);
    assert.deepEqual(said(board.today), ["health Sheep pox x1"]);
    assert.deepEqual(said(board.week), ["lambing 0101"]);
    assert.deepEqual(said(board.upcoming), ["feed Hay"]);
  });

  test("a checklist whose last tick was refused is still to do", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, { tag_number: "0101" });
    const ram = await fromServer(database, { tag_number: "0201", sex: "male" });
    const task = await taskFromServer(database, { title: "Trim the hooves", kind: "general" });
    const line = (sheepId, values) =>
      written(database, "farm_task_animals", {
        id: nextId(),
        farm_id: baobab,
        task_id: task,
        sheep_id: sheepId,
        done_at: null,
        health_record_id: null,
        created_at: noon,
        updated_at: noon,
        ...values,
      });
    await line(ewe, { done_at: noon });
    const last = await line(ram, {
      done_at: noon,
      local_state: "refused",
      local_error: '{"code":"conflict"}',
      local_revision: 1,
      local_changes: '{"done_at":null}',
    });
    const board = await readBoard(database, baobab, today);
    assert.deepEqual([said(board.today), board.done.length], [["task Trim the hooves"], 0]);
    assert.deepEqual(board.today[0].task.animals, { total: 2, done: 1 });
    // While it only waits to be sent, it counts at once.
    await database.run("update farm_task_animals set local_state = 'pending', local_error = null where id = ?", [last]);
    const later = await readBoard(database, baobab, today);
    assert.deepEqual([said(later.today), later.done.map((one) => one.title)], [[], ["Trim the hooves"]]);
  });

  test("says what the board depends on", () => {
    assert.ok(taskTables.includes("farm_tasks") && taskTables.includes("sheep_health_records") && taskTables.includes("feed_movements"));
    assert.ok(taskTables.includes("upkeep_items") && taskTables.includes("upkeep_records"));
  });
});

describe("a task entered on this phone", () => {
  test("is written with its animals, each once, those of the flock alone, and read back with them", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, {});
    const fatou = await fromServer(database, { tag_number: "0187", name: "Fatou" });
    const sold = await fromServer(database, { tag_number: "0100", status: "sold" });
    const elsewhere = await fromServer(database, { id: nextId(), farm_id: niayes, tag_number: "0999" });
    const task = newTask({
      title: "  Deworm the ewes ",
      health: { kind: "deworming", title: " Albendazole ", nextDueOn: "2027-03-09", withdrawalUntil: null },
      notes: "  ",
      animals: [
        { id: nextId(), sheepId: fatou },
        { id: nextId(), sheepId: ewe },
        { id: nextId(), sheepId: ewe },
        { id: nextId(), sheepId: sold },
        { id: nextId(), sheepId: elsewhere },
      ],
    });

    assert.deepEqual(await createTask(database, task), { ok: true });

    const entry = await readTaskEntry(database, baobab, task.id);
    assert.deepEqual(
      [entry.title, entry.kind, entry.species, entry.dueOn, entry.completedAt, entry.health, entry.notes, entry.animals, entry.refused],
      [
        "Deworm the ewes",
        "health",
        "sheep",
        today,
        null,
        { kind: "deworming", title: "Albendazole", nextDueOn: "2027-03-09", withdrawalUntil: null },
        null,
        { total: 2, done: 0 },
        null,
      ],
    );
    assert.deepEqual(
      entry.list.map((animal) => [animal.tag, animal.name, animal.doneAt, animal.healthRecordId]),
      [
        ["0187", "Fatou", null, null],
        ["0231", null, null, null],
      ],
    );
    assert.deepEqual(
      (await readTasks(database, baobab)).map((found) => found.title),
      ["Deworm the ewes"],
    );
    assert.deepEqual(await countWaiting(database, awa), { waiting: 3, refused: 0 }, "the task and two rows");
    assert.equal(await readTaskEntry(database, niayes, task.id), null, "the other farm has no such task");
  });

  test("is ticked animal by animal, each tick writing the health event the task says, and is done with the last one", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, {});
    const fatou = await fromServer(database, { tag_number: "0187" });
    const rows = [
      { id: nextId(), sheepId: ewe },
      { id: nextId(), sheepId: fatou },
    ];
    const task = newTask({ health: { kind: "deworming", title: "Albendazole", nextDueOn: "2027-03-09", withdrawalUntil: "2026-12-01" }, animals: rows });
    await createTask(database, task);
    const ids = [nextId(), nextId(), nextId()];
    let given = 0;
    const tick = (rowIds, at) => tickAnimals(database, { farmId: baobab, taskId: task.id, rowIds, userId: awa, today, newId: () => ids[given++], at });

    assert.deepEqual(await tick([rows[0].id], "2026-12-09T08:10:00.000Z"), { ok: true });

    let entry = await readTaskEntry(database, baobab, task.id);
    assert.deepEqual(entry.animals, { total: 2, done: 1 });
    assert.equal(entry.completedAt, null);
    assert.deepEqual(
      entry.list.map((animal) => [animal.tag, animal.doneAt, animal.healthRecordId]),
      [
        ["0187", null, null],
        ["0231", "2026-12-09T08:10:00.000Z", ids[0]],
      ],
    );
    const events = await readHealth(database, baobab, ewe);
    assert.deepEqual(
      events.map((event) => [event.id, event.kind, event.title, event.day, event.nextDueOn, event.withdrawalUntil]),
      [[ids[0], "deworming", "Albendazole", today, "2027-03-09", null]],
      "the withdrawal day the task planned has passed: it is left out",
    );

    // Ticked again: nothing more is written.
    assert.deepEqual(await tick([rows[0].id], "2026-12-09T08:11:00.000Z"), { ok: true });
    assert.equal((await readHealth(database, baobab, ewe)).length, 1);
    assert.equal(given, 1);

    // The last animal: the task is done.
    assert.deepEqual(await tick([rows[1].id], "2026-12-09T08:12:00.000Z"), { ok: true });
    entry = await readTaskEntry(database, baobab, task.id);
    assert.deepEqual([entry.animals, entry.completedAt], [{ total: 2, done: 2 }, "2026-12-09T08:12:00.000Z"]);
    assert.equal((await readHealth(database, baobab, fatou))[0]?.id, ids[1]);
    const board = await readBoard(database, baobab, today);
    assert.deepEqual([said(board.today), board.done.map((done) => done.title)], [[], ["Deworm the ewes"]]);

    // Unticked: the event leaves the animal, and the task is to do again.
    assert.deepEqual(await untickAnimal(database, baobab, rows[0].id, "2026-12-09T08:13:00.000Z"), { ok: true });
    entry = await readTaskEntry(database, baobab, task.id);
    assert.deepEqual([entry.animals, entry.completedAt], [{ total: 2, done: 1 }, null]);
    assert.deepEqual(entry.list.find((animal) => animal.tag === "0231").healthRecordId, null);
    assert.deepEqual(await readHealth(database, baobab, ewe), [], "the event is gone from the animal");
    assert.deepEqual(await untickAnimal(database, baobab, rows[0].id), { ok: true }, "unticking what is not ticked changes nothing");
    assert.deepEqual(await untickAnimal(database, baobab, "no-such-row"), { ok: false, error: "notHere" });
    assert.deepEqual(await tick(["no-such-row"]), { ok: false, error: "notHere" });
    assert.deepEqual(await tickAnimals(database, { farmId: baobab, taskId: task.id, rowIds: [rows[0].id], userId: "someone-else", today, newId: nextId }), {
      ok: false,
      error: "notHere",
    });
  });

  test("without a health card to write, a tick is the moment alone, and the others are marked done at once", async () => {
    const database = await phoneWithFarm();
    const animals = [await fromServer(database, {}), await fromServer(database, { tag_number: "0187" }), await fromServer(database, { tag_number: "0302" })];
    const rows = animals.map((sheepId) => ({ id: nextId(), sheepId }));
    const task = newTask({ title: "Weigh the lambs", kind: "general", animals: rows });
    await createTask(database, task);

    assert.deepEqual(await tickAnimals(database, { farmId: baobab, taskId: task.id, rowIds: [rows[0].id], userId: awa, today, newId: nextId, at: noon }), {
      ok: true,
    });
    assert.deepEqual(
      await tickAnimals(database, { farmId: baobab, taskId: task.id, rowIds: [rows[1].id, rows[2].id], userId: awa, today, newId: nextId, at: noon }),
      { ok: true },
    );

    const entry = await readTaskEntry(database, baobab, task.id);
    assert.deepEqual([entry.animals, entry.completedAt], [{ total: 3, done: 3 }, noon]);
    for (const sheepId of animals) {
      assert.deepEqual(await readHealth(database, baobab, sheepId), []);
    }
  });

  test("is done in one press when it is one thing to do, corrected, and removed; what the form checks first is refused", async () => {
    const database = await phoneWithFarm();
    const task = newTask({ title: "Clean the barn", kind: "cleaning", species: null });
    await createTask(database, task);

    assert.deepEqual(await completeTask(database, baobab, task.id, true, noon), { ok: true });
    assert.equal((await readTaskEntry(database, baobab, task.id)).completedAt, noon);
    assert.deepEqual(await completeTask(database, baobab, task.id, false), { ok: true });
    assert.equal((await readTaskEntry(database, baobab, task.id)).completedAt, null);

    assert.deepEqual(
      await correctTask(database, baobab, task.id, {
        title: "Clean the barn B",
        kind: "cleaning",
        species: "sheep",
        dueOn: "2026-12-10",
        health: null,
        notes: "with lime",
      }),
      { ok: true },
    );
    const corrected = await readTaskEntry(database, baobab, task.id);
    assert.deepEqual([corrected.title, corrected.species, corrected.dueOn, corrected.notes], ["Clean the barn B", "sheep", "2026-12-10", "with lime"]);

    assert.deepEqual(await removeTask(database, baobab, task.id, noon), { ok: true });
    assert.equal(await readTaskEntry(database, baobab, task.id), null);
    assert.deepEqual(await readTasks(database, baobab), []);
    assert.deepEqual(await removeTask(database, baobab, task.id), { ok: false, error: "notHere" });
    assert.deepEqual(await completeTask(database, niayes, task.id, true), { ok: false, error: "notHere" });
    assert.deepEqual(await correctTask(database, niayes, task.id, { title: "x", kind: "general", species: null, dueOn: today, health: null, notes: null }), {
      ok: false,
      error: "notHere",
    });
    assert.deepEqual(await createTask(database, newTask({ userId: "someone-else" })), { ok: false, error: "notHere" });

    await assert.rejects(createTask(database, newTask({ title: "  " })), /title/);
    await assert.rejects(createTask(database, newTask({ title: "x".repeat(101) })), /title/);
    await assert.rejects(createTask(database, newTask({ kind: "shearing" })), /kind/);
    await assert.rejects(createTask(database, newTask({ dueOn: "2026-02-30" })), /day/);
    await assert.rejects(createTask(database, newTask({ health: { kind: "vaccination", title: "", nextDueOn: null, withdrawalUntil: null } })), /health cards/);
    await assert.rejects(
      createTask(database, newTask({ health: { kind: "vaccination", title: "PPR", nextDueOn: "2027-02-30", withdrawalUntil: null } })),
      /next due/,
    );
    await assert.rejects(createTask(database, newTask({ notes: "x".repeat(1001) })), /Notes/);
    await assert.rejects(tickAnimals(database, { farmId: baobab, taskId: task.id, rowIds: [], userId: awa, today: "2026-13-01", newId: nextId }), /day/);
    assert.equal(typeof undoTaskChange, "function");
  });

  test("reaches the server whole, in the order it wants, and comes back to every phone of the farm", async () => {
    const server = await newServer();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    const ewe = await addSheep(server, userA, farmId, { tag_number: "0231", name: "Awa" });
    const fatou = await addSheep(server, userA, farmId, { tag_number: "0187", name: "Fatou" });
    const hay = await addTask(server, userA, farmId, { title: "Buy hay", kind: "feed", due_on: "2026-12-07" });

    const database = await openPhone();
    await claimFor(database, userB);
    const calls = { fetchPage: pagesFor(server, userB), sendChange: changesFor(server, userB) };
    assert.deepEqual(await syncAccount(database, calls, userB), { ok: true });
    assert.deepEqual(said((await readBoard(database, farmId, today)).late), ["task Buy hay"]);

    const rows = [
      { id: nextId(), sheepId: ewe },
      { id: nextId(), sheepId: fatou },
    ];
    const task = newTask({
      farmId,
      userId: userB,
      health: { kind: "vaccination", title: "PPR", nextDueOn: "2027-12-09", withdrawalUntil: null },
      animals: rows,
    });
    assert.deepEqual(await createTask(database, task), { ok: true });
    const eventId = nextId();
    assert.deepEqual(await tickAnimals(database, { farmId, taskId: task.id, rowIds: [rows[0].id], userId: userB, today, newId: () => eventId }), { ok: true });
    assert.deepEqual(await completeTask(database, farmId, hay, true), { ok: true });
    assert.deepEqual(await syncAccount(database, calls, userB), { ok: true });

    const onServer = await serverRows(server, "farm_tasks", `id = '${task.id}'`);
    assert.deepEqual(
      [onServer[0].title, onServer[0].health_kind, onServer[0].health_title, onServer[0].completed_at],
      ["Deworm the ewes", "vaccination", "PPR", null],
    );
    const rowsOnServer = await serverRows(server, "farm_task_animals");
    assert.deepEqual(
      rowsOnServer.map((row) => [row.sheep_id, row.done_at !== null, row.health_record_id]).sort(),
      [
        [ewe, true, eventId],
        [fatou, false, null],
      ].sort(),
    );
    const [eventOnServer] = await serverRows(server, "sheep_health_records");
    assert.deepEqual(
      [eventOnServer.id, eventOnServer.sheep_id, eventOnServer.kind, eventOnServer.title, eventOnServer.recorded_on],
      [eventId, ewe, "vaccination", "PPR", today],
    );
    assert.notEqual((await serverRows(server, "farm_tasks", `id = '${hay}'`))[0].completed_at, null);
    assert.deepEqual(await countWaiting(database, userB), { waiting: 0, refused: 0 });

    const ownerPhone = await openPhone();
    await claimFor(ownerPhone, userA);
    assert.deepEqual(await syncAccount(ownerPhone, { fetchPage: pagesFor(server, userA), sendChange: changesFor(server, userA) }, userA), { ok: true });
    const entry = await readTaskEntry(ownerPhone, farmId, task.id);
    assert.deepEqual(
      [entry.animals, entry.list.map((animal) => [animal.tag, animal.healthRecordId])],
      [
        { total: 2, done: 1 },
        [
          ["0187", null],
          ["0231", eventId],
        ],
      ],
    );
    assert.deepEqual(said((await readBoard(ownerPhone, farmId, today)).today), ["task Deworm the ewes"]);
    // A row of a task entered elsewhere, for this phone's animal.
    await addTaskAnimal(server, userA, farmId, hay, ewe);
    assert.deepEqual(await syncAccount(database, calls, userB), { ok: true });
    assert.equal((await readTaskEntry(database, farmId, hay)).animals.total, 1);
    await server.close();
  });
});

// An animal that is ticked keeps what its card got then. A task changed after
// that speaks for the animals still to do, and the checklist says where the
// two "Do not sell until" days are not the same.
describe("who did it", () => {
  test("a task done on this phone has the name of its person at once, one done elsewhere that of the other, and an old one nobody's", async () => {
    const database = await phoneWithFarm();
    const at = "2026-12-09T09:00:00.000Z";
    const [mine, theirs, old, both] = await Promise.all(
      [{}, { completed_at: at, completed_by: moussa }, { completed_at: at }, { completed_at: at, completed_by: moussa }].map((values, index) =>
        taskFromServer(database, { title: `Task ${index}`, ...values }),
      ),
    );
    const fresh = newTask({ kind: "general", title: "Entered and done here" });
    await createTask(database, fresh);
    for (const id of [mine, fresh.id]) assert.deepEqual(await completeTask(database, baobab, id, true, at), { ok: true });
    // Taken back and done again here: it is this person's by now.
    await completeTask(database, baobab, both, false);
    assert.deepEqual((await readTasks(database, baobab)).find((task) => task.id === both).people, []);
    await completeTask(database, baobab, both, true, "2026-12-09T10:00:00.000Z");

    const people = Object.fromEntries((await readTasks(database, baobab)).map((task) => [task.id, task.people]));
    assert.deepEqual(people, { [mine]: [awa], [theirs]: [moussa], [old]: [], [both]: [awa], [fresh.id]: [awa] });
    // Taken back for good, it is again what the server has.
    assert.ok(await undoTaskChange(database, both));
    assert.deepEqual((await readTasks(database, baobab)).find((task) => task.id === both).people, [moussa]);
  });

  for (const ownerFirst of [true, false]) {
    test(`the animals of a task, ticked by two people without a connection (${ownerFirst ? "owner" : "worker"} first), each have their own`, async () => {
      const server = await newServer();
      const farmId = await createFarm(server, userA, "Baobab Farm");
      await join(server, userA, farmId, userB, "Moussa");
      const rows = [];
      const task = await addTask(server, userA, farmId, { title: "Trim the hooves", kind: "general", due_on: today });
      const fence = await addTask(server, userA, farmId, { title: "Mend the fence", kind: "maintenance", due_on: today });
      for (const tag of ["0101", "0102", "0103"])
        rows.push(await addTaskAnimal(server, userA, farmId, task, await addSheep(server, userA, farmId, { tag_number: tag })));
      const phone = async (userId) => {
        const database = await openPhone();
        const sync = async () =>
          assert.deepEqual(await syncAccount(database, { fetchPage: pagesFor(server, userId), sendChange: changesFor(server, userId) }, userId), { ok: true });
        await sync();
        return { database, userId, sync };
      };
      const owner = await phone(userA);
      const worker = await phone(userB);
      const tick = (one, rowIds, at) => tickAnimals(one.database, { farmId, taskId: task, rowIds, userId: one.userId, today, newId: nextId, at });
      const byTag = async (one) => (await readTaskEntry(one.database, farmId, task)).list.map((animal) => animal.by);

      assert.ok((await tick(owner, [rows[0]], `${today}T08:00:00.000Z`)).ok);
      assert.ok((await tick(worker, [rows[1], rows[2]], `${today}T09:00:00.000Z`)).ok);
      assert.deepEqual(await byTag(owner), [userA, null, null], "at once, before anything is sent");
      assert.deepEqual(await byTag(worker), [null, userB, userB]);
      // Both mend the fence as well: the one that reaches the server first did it, and the other hears of it.
      for (const one of [owner, worker]) assert.ok((await completeTask(one.database, farmId, fence, true, `${today}T10:00:00.000Z`)).ok);

      const [first, last] = ownerFirst ? [owner, worker] : [worker, owner];
      for (const one of [first, last, first, last]) await one.sync();
      for (const one of [owner, worker]) {
        assert.deepEqual(await byTag(one), [userA, userB, userB]);
        const tasks = await readTasks(one.database, farmId);
        assert.deepEqual(tasks.find((other) => other.id === task).people, [userA, userB]);
        assert.deepEqual(tasks.find((other) => other.id === fence).people, [first.userId]);
        assert.deepEqual(await countWaiting(one.database, one.userId), { waiting: 0, refused: 0 });
      }

      // Taken back by one and ticked by the other, the animal has the name of the last.
      assert.deepEqual(await untickAnimal(worker.database, farmId, rows[1]), { ok: true });
      assert.deepEqual(await byTag(worker), [userA, null, userB]);
      for (const one of [worker, owner]) await one.sync();
      assert.ok((await tick(owner, [rows[1]], `${today}T11:00:00.000Z`)).ok);
      for (const one of [owner, worker]) {
        await one.sync();
        assert.deepEqual(await byTag(one), [userA, userA, userB]);
      }
      await server.close();
    });
  }
});

describe("a task whose withdrawal day is changed after an animal was ticked", () => {
  const short = "2026-12-22";
  const long = "2027-01-05";
  const treatment = (withdrawalUntil, title = "Oxytetracycline") => ({ kind: "treatment", title, nextDueOn: null, withdrawalUntil });

  // A checklist for two ewes, #0231 ticked on `day` and #0187 still to do.
  async function halfDone(health, { day = today } = {}) {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, {});
    const fatou = await fromServer(database, { tag_number: "0187", name: "Fatou" });
    const rows = [
      { id: nextId(), sheepId: ewe },
      { id: nextId(), sheepId: fatou },
    ];
    const task = newTask({ title: "Treat the ewes", health, animals: rows });
    await createTask(database, task);
    const tick = async (row, on = day) =>
      assert.deepEqual(await tickAnimals(database, { farmId: baobab, taskId: task.id, rowIds: [row.id], userId: awa, today: on, newId: nextId }), { ok: true });
    await tick(rows[0]);
    const entry = () => readTaskEntry(database, baobab, task.id);
    const plan = async (planned) => {
      const { title, kind, species, dueOn, notes } = await entry();
      assert.deepEqual(await correctTask(database, baobab, task.id, { title, kind, species, dueOn, notes, health: planned }), { ok: true });
    };
    // What the checklist says on a day: under #0231, then under #0187.
    const said = async (on = today) => {
      const read = await entry();
      return ["0231", "0187"].map((tag) =>
        otherWithdrawalOf(
          read,
          read.list.find((animal) => animal.tag === tag),
          on,
        ),
      );
    };
    const onCard = async () => readHealthEntry(database, baobab, (await entry()).list.find((animal) => animal.tag === "0231").healthRecordId);
    const correct = async (values) => {
      const { id, kind, title, day: given, nextDueOn, withdrawalUntil, notes } = await onCard();
      const care = { kind, title, day: given, nextDueOn, withdrawalUntil, notes, ...values };
      assert.deepEqual(await correctHealth(database, baobab, id, care), { ok: true });
    };
    return { database, ewe, fatou, rows, task, tick, entry, plan, said, onCard, correct };
  }

  test("has both days under that animal alone, until its card follows", async () => {
    const { rows, tick, plan, said, onCard, correct } = await halfDone(treatment(short));
    assert.deepEqual(await said(), [null, null], "the card has what the task says");

    await plan(treatment(long));

    assert.deepEqual(await said(), [{ card: { until: short }, task: { until: long }, early: true }, null]);
    assert.equal((await onCard()).withdrawalUntil, short, "nothing is changed on the card by itself");
    await tick(rows[1]);
    assert.deepEqual((await said())[1], null, "an animal ticked from here on gets the day of the task");

    await correct({ withdrawalUntil: long });
    assert.deepEqual(await said(), [null, null]);
  });

  for (const [label, given, now, expected] of [
    ["a shorter day", long, short, { card: { until: long }, task: { until: short }, early: false }],
    ["no day any more", long, null, { card: { until: long }, task: { until: null }, early: false }],
    ["a day where it had none", null, long, { card: { until: null }, task: { until: long }, early: true }],
    ["the same day", long, long, null],
    ["no day, as before", null, null, null],
  ]) {
    test(`is compared with the card when it gets ${label}`, async () => {
      const { plan, said } = await halfDone(treatment(given));
      await plan(treatment(now));
      assert.deepEqual(await said(), [expected, null]);
    });
  }

  test("is compared as well when it is the card that was changed", async () => {
    const { said, correct } = await halfDone(treatment(short));
    await correct({ withdrawalUntil: "2026-12-15" });
    assert.deepEqual((await said())[0], { card: { until: "2026-12-15" }, task: { until: short }, early: true });
    await correct({ withdrawalUntil: long });
    assert.deepEqual((await said())[0], { card: { until: long }, task: { until: short }, early: false });
  });

  for (const [given, now] of [
    [short, long],
    [long, short],
    [null, long],
    [long, null],
  ]) {
    test(`is compared as long as one of the two days holds the animal: ${given} on the card, ${now} on the task`, async () => {
      const { plan, said } = await halfDone(treatment(given));
      await plan(treatment(now));
      assert.notEqual((await said(long))[0], null, "the last day");
      assert.equal((await said("2027-01-06"))[0], null, "both have passed");
    });
  }

  test("counts as having none when its day is before the day of the care, as at the tick", async () => {
    const { plan, said, onCard } = await halfDone(treatment(short), { day: "2026-12-23" });
    assert.equal((await onCard()).withdrawalUntil, null);
    assert.deepEqual((await said())[0], null);
    await plan(treatment("2026-12-20"));
    assert.deepEqual((await said())[0], null);
    await plan(treatment("2026-12-23"));
    assert.deepEqual((await said("2026-12-23"))[0], { card: { until: null }, task: { until: "2026-12-23" }, early: true });
  });

  test("names both products when it plans another one that holds longer, and says nothing of one that does not", async () => {
    const { plan, said } = await halfDone(treatment(short));
    await plan(treatment(long, "Ivermectin"));
    assert.deepEqual((await said())[0], {
      card: { until: short, kind: "treatment", title: "Oxytetracycline" },
      task: { until: long, kind: "treatment", title: "Ivermectin" },
      early: true,
    });
    await plan(treatment("2026-12-15", "Ivermectin"));
    assert.equal((await said())[0], null, "the day of the card is that of what the animal was given");
    await plan(treatment(long, " oxytetracycline "));
    assert.deepEqual((await said())[0], { card: { until: short }, task: { until: long }, early: true }, "the same product, written another way");
    await plan(null);
    assert.equal((await said())[0], null, "a task that writes nothing on the cards");
  });

  test("leaves an event that waits for a check to the notice it has", async () => {
    const { database, entry, plan, said, onCard } = await halfDone(treatment(short));
    const { id } = await onCard();
    const question = { id: nextId(), wasDue: null, nowDue: null, wasUntil: short, nowUntil: "2026-12-28" };
    await database.run("update sheep_health_records set plan_review = ? where id = ?", [JSON.stringify(question), id]);
    await plan(treatment(long));
    assert.equal((await entry()).list.find((animal) => animal.tag === "0231").reviewDates, true);
    assert.equal((await said())[0], null);
  });

  test("says nothing of an animal that has left the flock", async () => {
    const { database, ewe, plan, said } = await halfDone(treatment(short));
    await plan(treatment(long));
    assert.notEqual((await said())[0], null);
    // Sold while the treatment still held it back, which is written once the person has looked at that.
    const sale = { kind: "sold", day: today };
    assert.deepEqual(await recordLeaving(database, baobab, ewe, sale), { ok: false, error: "hold" });
    const holds = saleHoldsOn(await readHealth(database, baobab, ewe), today);
    assert.ok((await recordLeaving(database, baobab, ewe, { ...sale, holdsSeen: holdsSeen(holds) })).ok);
    assert.equal((await said())[0], null);
  });

  test("wrote nothing on the card of an animal that was ticked before it wrote on the cards", async () => {
    const { database, ewe, plan, said } = await halfDone(null);
    assert.deepEqual(await said(), [null, null]);
    await plan(treatment(null));
    assert.deepEqual(await said(), [null, null], "no day to hold the animal");
    await plan(treatment(long));
    const unwritten = { card: null, task: { until: long }, early: true };
    assert.deepEqual(await said(), [unwritten, null]);
    assert.equal((await said("2027-01-06"))[0], null);

    const byHand = (withdrawalUntil) => ({ ...treatment(withdrawalUntil), id: nextId(), farmId: baobab, sheepId: ewe, userId: awa, day: today, notes: null });
    assert.deepEqual(await recordHealth(database, byHand(short)), { ok: true });
    assert.deepEqual((await said())[0], unwritten, "the card still lets the animal go before the task does");
    assert.deepEqual(await recordHealth(database, byHand(long)), { ok: true });
    assert.equal((await said())[0], null, "noted by hand, the animal is held as long as the task says");
  });

  test("does not take an event that has not reached this phone yet for one that is missing", async () => {
    const { database, rows, plan, said } = await halfDone(treatment(short));
    await plan(treatment(long));
    await database.run("update farm_task_animals set health_record_id = ? where id = ?", [nextId(), rows[0].id]);
    assert.equal((await said())[0], null);
  });
});
