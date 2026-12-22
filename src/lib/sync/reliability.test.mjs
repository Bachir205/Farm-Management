// Two independent phones. The only network here is a transaction running
// under the account's actual Postgres role in the server fixture.
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { before, beforeEach, after, test } from "node:test";

import {
  createSheep,
  correctSheep,
  readFlock,
  readSheepEntry,
  readSheepProfile,
  recordLeaving,
  putBackInFlock,
  removeSheep,
  undoSheepChange,
} from "../../features/sheep/sheep-records.ts";
import {
  readHealthFlags,
  readHealth,
  recordHealth,
  nextDueOf,
  removeHealth,
  readHealthEntry,
  withdrawalOf,
  correctHealth,
  undoHealthChange,
} from "../../features/sheep/health-records.ts";
import { noteWeight, readWeighing, readWeight, readWeights, undoWeightChange, correctWeight, removeWeight } from "../../features/sheep/weight-records.ts";
import { tickAnimals, untickAnimal, readTaskEntry, readBoard, countToDo, correctTask, removeTask } from "../../features/tasks/task-records.ts";
import { saveSheepPhotoLocally, uploadWaitingPhotos } from "../../features/sheep/sheep-photos.ts";
import { correctMating, readMatingEntry, recordBirth } from "../../features/sheep/breeding-records.ts";
import { correctFeedItem, correctMovement, readFeedItem, readFeedMovement } from "../../features/farm/feed/feed-records.ts";
import { asRole } from "../../../supabase/tests/server-database.mjs";
import { dayAfter, dayOf } from "../calendar-date.ts";
import { createLocalDatabase } from "../db/local-database.ts";
import { migrate } from "../db/migrate.ts";
import { localSchema } from "../db/schema.ts";
import { openNodeDatabase } from "../db/testing/node-sqlite.mjs";
import * as conflicts from "./conflicts.ts";
import { changeRow, checkBeforeSignOut, countWaiting } from "./local-changes.ts";
import { syncAccount } from "./sync.ts";
import {
  addFeedItem,
  addFeedMovement,
  addMating,
  addSheep,
  addWeight,
  addHealthRecord,
  addTask,
  addTaskAnimal,
  changesFor,
  createFarm,
  join,
  newServer,
  openPhone,
  pagesFor,
  phoneRows,
  removeMember,
  serverRows,
  setFeedCost,
  setPrices,
} from "./testing/phone-and-server.mjs";

const { reviewConflict, restoreConflict, keepReportedCare } = conflicts;
const day = "2026-12-15";
const clear = { waiting: 0, refused: 0 };
let server;
let userA;
let userB;
before(async () => {
  server = await newServer();
});
// Do not make later phones download every earlier test's farms. Accounts
// are independent across cases, not across the two devices in a case.
beforeEach(async () => {
  userA = uuid();
  userB = uuid();
  await server.query("insert into auth.users(id) values ($1), ($2)", [userA, userB]);
});
after(async () => {
  await server.close();
});

// A phone whose database is a file can be closed with work waiting on it and
// opened again, as when the app is stopped. The folder goes with the tests.
let files;
const connections = [];
after(() => {
  for (const connection of connections) {
    if (connection.isOpen) connection.close();
  }
  if (files) rmSync(files, { recursive: true, force: true });
});
async function openFile(file) {
  const { driver, connection } = openNodeDatabase(file);
  connections.push(connection);
  const database = createLocalDatabase(driver);
  await migrate(database, localSchema);
  return { database, connection };
}

// A farm per test, with separate phones and cursors. Only the PGlite
// process is shared, so the full suite also runs on modest machines.
async function fixture({ bothOwners = false, checklist = false, onDisk = false } = {}) {
  const farm = await createFarm(server, userA, "Baobab");
  await join(server, userA, farm, userB, "Awa");
  const ewe = await addSheep(server, userA, farm, { tag_number: "01" });
  const lamb = await addSheep(server, userA, farm, { tag_number: "02" });
  const ram = await addSheep(server, userA, farm, { tag_number: "03", sex: "male" });
  const task = checklist ? await addTask(server, userA, farm, { kind: "health", health_kind: "vaccination", health_title: "PPR", due_on: day }) : null;
  const items = [];
  if (task) {
    for (const id of [ewe, lamb]) items.push(await addTaskAnimal(server, userA, farm, task, id));
  }
  const rows = (table) => serverRows(server, table, `farm_id = '${farm}'`);
  async function phone(user, file = onDisk ? path.join((files ??= mkdtempSync(path.resolve(".scratch-reliability-"))), `${uuid()}.db`) : null, opened = false) {
    const store = file ? await openFile(file) : { database: await openPhone() };
    const db = store.database;
    const send = changesFor(server, user);
    const sync = async (sendChange = send) => syncAccount(db, { sendChange, fetchPage: pagesFor(server, user) }, user);
    const connect = async () => assert.deepEqual(await sync(), { ok: true });
    if (!opened) await connect();
    return {
      user,
      db,
      // The same file after the app was stopped: nothing is sent on the way.
      restart: async () => {
        store.connection.close();
        return phone(user, file, true);
      },
      sync,
      send,
      connect,
      waiting: () => countWaiting(db, user),
      local: async (table) => (await phoneRows(db, table)).filter((r) => r.farm_id === farm),
      add: (id, tag, values = {}) => createSheep(db, { farmId: farm, userId: user, id, tag, sex: "female", ...values }),
      weigh: (kilograms, sheepId = ewe) => noteWeight(db, { farmId: farm, sheepId, userId: user, day, kilograms, id: uuid() }),
      tick: (rowIds) => tickAnimals(db, { farmId: farm, userId: user, taskId: task, rowIds, today: day, newId: uuid }),
      entry: () => readTaskEntry(db, farm, task),
      board: () => readBoard(db, farm, day),
    };
  }
  const a = await phone(userA);
  const b = await phone(bothOwners ? userA : userB);
  const converge = async (...tables) => {
    for (const phone of [a, b, a, b]) await phone.connect();
    for (const phone of [a, b]) {
      assert.deepEqual(await phone.waiting(), clear);
      for (const table of tables) {
        const expected = table === "sheep_prices" && phone.user === userB ? [] : await rows(table);
        assert.deepEqual(await phone.local(table), expected, table);
      }
    }
    assert.equal(countToDo(await a.board()), countToDo(await b.board()));
  };
  return { a, b, farm, ewe, lamb, ram, task, items, rows, converge };
}

async function loseReply(phone, table, during) {
  let accepted = false;
  const result = await phone.sync(async (request) => {
    const answer = await phone.send(request);
    if (request.table !== table || request.action === "read") return answer;
    assert.ok(answer.ok && answer.rows.length === 1, JSON.stringify(answer));
    accepted = true;
    await during?.();
    return { ok: false, error: "offline" };
  });
  assert.equal(accepted, true);
  assert.deepEqual(result, { ok: false, error: "offline" });
  assert.ok((await phone.waiting()).waiting > 0);
}

for (const reverse of [false, true]) {
  test(`02 independent first prices merge, sale first: ${reverse}`, async () => {
    const { a, b, farm, ewe, rows, converge } = await fixture({ bothOwners: true });
    const purchase = (purchasePrice) => correctSheep(a.db, farm, ewe, { tag: "01", sex: "female", purchasePrice });
    assert.ok((await purchase(35000)).ok);
    assert.ok((await recordLeaving(b.db, farm, ewe, { kind: "sold", day, salePrice: 60000 })).ok);
    await (reverse ? b : a).connect();
    await (reverse ? a : b).connect();
    await converge("sheep", "sheep_prices");
    const amounts = async () => (await rows("sheep_prices")).map((p) => [p.purchase_price, p.sale_price]);
    assert.deepEqual(await amounts(), [[35000, 60000]]);
    assert.ok((await purchase(null)).ok);
    await converge("sheep_prices");
    assert.deepEqual(await amounts(), [[null, 60000]]);
  });

  test(`01 duplicate tick, undo and redo keep independent care, worker first: ${reverse}`, async () => {
    const { a, b, farm, ewe, items, rows, converge } = await fixture({ checklist: true });
    const manual = await addHealthRecord(server, userA, farm, ewe, { title: "PPR", recorded_on: day });
    for (const phone of [a, b]) assert.ok((await phone.tick([items[0]])).ok);
    await (reverse ? b : a).connect();
    await (reverse ? a : b).connect();
    const active = async () => (await rows("sheep_health_records")).filter((r) => !r.deleted_at).map((r) => r.id);
    const together = () => converge("farm_task_animals", "farm_tasks", "sheep_health_records");
    await together();
    assert.deepEqual((await active()).sort(), [manual, (await a.entry()).list[0].healthRecordId].sort());
    await untickAnimal(b.db, farm, items[0]);
    await together();
    assert.deepEqual(await active(), [manual]);
    await a.tick([items[0], items[0]]);
    await together();
    assert.equal((await active()).length, 2);
  });

  test(`06 incompatible exits preserve a reviewable conflict, death first: ${reverse}`, async () => {
    const { a, b, farm, ewe, rows } = await fixture();
    await recordLeaving(a.db, farm, ewe, { kind: "sold", day, salePrice: 60000 });
    await recordLeaving(b.db, farm, ewe, { kind: "dead", day });
    const winner = reverse ? b : a;
    const later = reverse ? a : b;
    await winner.connect();
    await later.connect();
    await winner.connect();
    const outcome = (row) => [row.status, row.sale_date, row.death_date];
    const sold = ["sold", day, null];
    const dead = ["dead", null, day];
    const animal = async () => (await rows("sheep")).find((row) => row.id === ewe);
    assert.deepEqual(outcome(await animal()), reverse ? dead : sold);
    assert.deepEqual(outcome((await later.local("sheep")).find((row) => row.id === ewe)), reverse ? sold : dead);
    assert.ok((await later.waiting()).refused > 0);
    assert.deepEqual(await b.local("sheep_prices"), []);
    if (reverse) assert.equal((await rows("sheep_prices")).filter((p) => !p.deleted_at && p.sale_price !== null).length, 0);
    await undoSheepChange(later.db, ewe);
    await later.connect();
    assert.deepEqual(await later.waiting(), clear);
    await putBackInFlock(winner.db, farm, ewe, { clearSalePrice: winner.user === userA });
    await winner.connect();
    assert.deepEqual(outcome(await animal()), ["alive", null, null]);
    assert.equal((await rows("sheep_prices")).filter((p) => !p.deleted_at && p.sale_price !== null).length, 0);
  });
}

test("03 active tags share a trimmed case-insensitive farm identity", async () => {
  const { a, b, rows, farm, converge } = await fixture();
  const id = uuid();
  await a.add(uuid(), " SN-55 ");
  await b.add(id, "sn-55");
  await a.connect();
  await b.connect();
  assert.equal((await rows("sheep")).filter((r) => r.tag_number.toLowerCase() === "sn-55").length, 1);
  assert.equal((await readFlock(b.db, farm)).find((r) => r.id === id).refused?.reason, "tagTaken");
  assert.ok((await correctSheep(b.db, farm, id, { tag: "SN-56", sex: "female" })).ok);
  await converge("sheep");
});

test("04 first accepted weight wins, competing value stays reviewable but not on the curve", async () => {
  const { a, b, ewe, farm, rows, converge } = await fixture();
  await a.weigh(42);
  await b.weigh(43);
  await a.connect();
  await b.connect();
  await b.connect();
  const active = async () => (await rows("sheep_weight_records")).filter((r) => !r.deleted_at);
  assert.deepEqual(
    (await active()).map((w) => w.weight_kg),
    [42],
  );
  const competing = (await readWeights(b.db, farm, ewe)).find((w) => w.refused);
  assert.equal(competing?.kilograms, 43);
  assert.deepEqual((await readSheepProfile(b.db, farm, ewe)).weights, [{ day, kilograms: 42 }]);
  assert.equal((await readWeighing(b.db, farm, day)).find((s) => s.id === ewe).weighed.kilograms, 42);
  await undoWeightChange(b.db, competing.id);
  await converge("sheep_weight_records");
  const id = (await active())[0].id;
  await correctWeight(a.db, farm, id, { day, kilograms: 44 });
  await converge("sheep_weight_records");
  assert.equal((await active())[0].weight_kg, 44);
  await removeWeight(b.db, farm, id);
  await converge("sheep_weight_records");
  assert.deepEqual(await active(), []);
});

test("05 two locally valid sire edits cannot make a cycle", async () => {
  const { a, b, farm, ram, rows } = await fixture();
  const other = await addSheep(server, userA, farm, { tag_number: "04", sex: "male" });
  await a.connect();
  await b.connect();
  assert.ok((await correctSheep(a.db, farm, ram, { tag: "03", sex: "male", sireId: other })).ok);
  assert.ok((await correctSheep(b.db, farm, other, { tag: "04", sex: "male", sireId: ram })).ok);
  await a.connect();
  await b.connect();
  assert.equal((await rows("sheep")).filter((s) => s.sire_id !== null).length, 1);
  assert.equal((await b.waiting()).refused, 1);
  assert.equal((await readFlock(b.db, farm)).find((s) => s.id === other).refused?.reason, "cycle");
});

test("07 an accepted edit reverted to its starting value still needs acknowledgement", async () => {
  const { a, farm, converge, rows } = await fixture({ bothOwners: true });
  const name = (value) => changeRow(a.db, "farm_members", { farm_id: farm, user_id: userB }, { name: value });
  await name("Fatou");
  await loseReply(a, "farm_members", () => name("Awa"));
  await converge("farm_members");
  assert.equal((await rows("farm_members")).find((r) => r.user_id === userB).name, "Awa");
});

test("07 removal retry cannot revoke a new invitation", async () => {
  const { a, farm, converge, rows } = await fixture({ bothOwners: true });
  await changeRow(a.db, "farm_members", { farm_id: farm, user_id: userB }, { deleted_at: new Date().toISOString() });
  await loseReply(a, "farm_members");
  await join(server, userA, farm, userB, "Awa");
  await converge("farm_members");
  assert.equal((await rows("farm_members")).find((r) => r.user_id === userB).deleted_at, null);
});

test("07 a lost response cannot overwrite a later confirmed rename", async () => {
  const { a, b, farm, rows } = await fixture({ bothOwners: true });
  const key = { farm_id: farm, user_id: userB };
  await changeRow(a.db, "farm_members", key, { name: "Old" });
  await loseReply(a, "farm_members");
  await b.connect();
  await changeRow(b.db, "farm_members", key, { name: "Confirmed" });
  await b.connect();
  await a.connect();
  await a.connect();
  assert.equal((await rows("farm_members")).find((r) => r.user_id === userB).name, "Confirmed");
});

test("07 removing a photo after a lost reply is not a no-op", async () => {
  const { a, farm, ewe, converge, rows } = await fixture();
  const save = (value) => a.db.inOneTransaction((tx) => saveSheepPhotoLocally(tx, farm, ewe, async () => value));
  await save("local");
  await loseReply(a, "sheep");
  await save(null);
  await converge("sheep");
  assert.equal((await rows("sheep")).find((r) => r.id === ewe).photo_path, null);
});

test("09 completing different animals reconciles the checklist and board on both phones", async () => {
  const { a, b, farm, items, rows, converge } = await fixture({ checklist: true });
  await a.tick([items[0]]);
  await b.tick([items[1]]);
  await converge("farm_tasks", "farm_task_animals", "sheep_health_records");
  assert.ok((await rows("farm_tasks"))[0].completed_at);
  for (const phone of [a, b]) {
    assert.deepEqual((await phone.entry()).animals, { total: 2, done: 2 });
    assert.equal(countToDo(await phone.board()), 0);
    assert.equal((await phone.board()).done.length, 1);
  }
  await untickAnimal(b.db, farm, items[0]);
  await converge("farm_tasks", "farm_task_animals", "sheep_health_records");
  assert.equal(countToDo(await a.board()), 1);
});

test("10 bulk action validates every animal before writing; history survives a departure", async () => {
  const { a, b, farm, ewe, lamb, items, converge } = await fixture({ checklist: true });
  await recordLeaving(a.db, farm, lamb, { kind: "sold", day });
  assert.equal((await a.tick(items)).ok, false);
  assert.equal((await a.local("sheep_health_records")).length, 0);
  assert.deepEqual((await a.entry()).animals, { total: 1, done: 0 });
  await a.tick([items[0]]);
  await a.connect();
  await recordLeaving(a.db, farm, ewe, { kind: "dead", day });
  await converge("farm_tasks", "farm_task_animals", "sheep_health_records");
  assert.deepEqual((await b.entry()).animals, { total: 1, done: 1 });
  assert.equal((await b.entry()).list.length, 1);
  assert.equal((await b.local("sheep_health_records")).length, 1);
});

for (const discard of [false, true]) {
  test(`11 rejected sheep and its dependents, discard: ${discard}`, async () => {
    const { a, b, farm, rows, converge } = await fixture();
    const id = uuid();
    await a.add(id, "99", { purchasePrice: 10000 });
    await a.weigh(42, id);
    await recordHealth(a.db, {
      id: uuid(),
      userId: userA,
      farmId: farm,
      sheepId: id,
      day,
      title: "PPR",
      kind: "vaccination",
      notes: null,
      nextDueOn: null,
      withdrawalUntil: null,
    });
    await b.add(uuid(), "99");
    await b.connect();
    await a.connect();
    assert.ok((await a.waiting()).refused > 0);
    if (discard) assert.ok(await undoSheepChange(a.db, id));
    else assert.ok((await correctSheep(a.db, farm, id, { tag: "100", sex: "female" })).ok);
    await converge("sheep", "sheep_health_records", "sheep_weight_records", "sheep_prices");
    assert.equal((await rows("sheep_health_records")).length, discard ? 0 : 1);
  });
}

test("12 new sire precedes an existing lamb's change", async () => {
  const { a, farm, lamb, converge, rows } = await fixture();
  const sire = uuid();
  await a.add(sire, "04", { sex: "male" });
  assert.ok((await correctSheep(a.db, farm, lamb, { tag: "02", sex: "female", sireId: sire })).ok);
  await a.connect();
  assert.equal((await rows("sheep")).find((r) => r.id === lamb).sire_id, sire);
  await converge("sheep");
});

test("13 a newer dose with no next due day ends the reminder on every surface", async () => {
  const { a, farm, ewe } = await fixture();
  await addHealthRecord(server, userA, farm, ewe, { recorded_on: "2026-10-01", next_due_on: "2026-11-01" });
  await addHealthRecord(server, userA, farm, ewe, { recorded_on: day, title: " ppr " });
  await a.connect();
  assert.equal(nextDueOf(await readHealth(a.db, farm, ewe), day), null);
  assert.equal(countToDo(await a.board()), 0);
  assert.deepEqual(await readHealthFlags(a.db, farm, day), {});
});

test("08 an unknown count cannot authorize a sign-out or a change of account", async () => {
  const { checkBeforeSignOut, canOpenAccount } = await import("./local-changes.ts");
  const { a, farm, ewe } = await fixture();
  const unreadable = {
    inOneTransaction: async () => {
      throw new Error("I/O error");
    },
  };
  assert.equal(await checkBeforeSignOut(unreadable, userA, async () => {}), "unknown");
  assert.equal(await canOpenAccount(unreadable, userB), false);
  await a.weigh(51);
  assert.equal(
    await checkBeforeSignOut(a.db, userA, async () => {
      throw new Error("offline");
    }),
    1,
  );
  assert.equal(await checkBeforeSignOut(a.db, userA, a.connect), 0);
  await a.db.inOneTransaction((tx) => saveSheepPhotoLocally(tx, farm, ewe, async () => "local"));
  assert.equal(await checkBeforeSignOut(a.db, userA, a.connect), 1);
  assert.equal(await canOpenAccount(a.db, userB), false);
  assert.equal(await canOpenAccount(a.db, userA), true);
  assert.equal((await a.waiting()).waiting, 1);
});

test("08 a refused row survives an expired session and a rejected account switch", async () => {
  const { forgetUnlessChangesWait, checkBeforeSignOut, canOpenAccount } = await import("./local-changes.ts");
  const { a, b } = await fixture();
  await a.add(uuid(), "conflict");
  await b.add(uuid(), "conflict");
  await b.connect();
  await a.connect();
  assert.equal(await forgetUnlessChangesWait(a.db), false);
  assert.equal(await checkBeforeSignOut(a.db, userA, a.connect), 1);
  assert.equal(await canOpenAccount(a.db, userB), false);
  assert.deepEqual(await a.waiting(), { waiting: 0, refused: 1 });
});

test("07 a retry after restarting does not change a remote edit to a new animal", async () => {
  const { a, b, farm, rows, converge } = await fixture();
  const id = uuid();
  await a.add(id, "new", { name: "First" });
  await loseReply(a, "sheep");
  await b.connect();
  await correctSheep(b.db, farm, id, { tag: "new", name: "Corrected", sex: "female" });
  await b.connect();
  await converge("sheep");
  assert.equal((await rows("sheep")).find((r) => r.id === id).name, "Corrected");
});

test("07/08 v9 pending work survives the upgrade and a restart after server acceptance", async () => {
  const { openNodeDatabase } = await import("../db/testing/node-sqlite.mjs");
  const { createLocalDatabase } = await import("../db/local-database.ts");
  const { migrate } = await import("../db/migrate.ts");
  const { localSchema } = await import("../db/schema.ts");
  const { claimFor } = await import("../db/account.ts");
  const { rmSync } = await import("node:fs");
  const path = `.scratch-restart-${uuid()}.db`;
  const { farm } = await fixture();
  let phone = openNodeDatabase(path);
  try {
    let db = createLocalDatabase(phone.driver);
    await migrate(db, localSchema.slice(0, 9));
    await claimFor(db, userA);
    const [row] = await serverRows(server, "farm_members", `farm_id='${farm}' and user_id='${userB}'`);
    await db.run(
      `insert into farm_members(farm_id,user_id,name,role,created_at,updated_at,local_state,local_revision,local_changes)
      values(?,?,'Binta','worker',?,?,'pending',1,?)`,
      [farm, userB, row.created_at, row.updated_at, JSON.stringify({ name: row.name })],
    );
    await migrate(db, localSchema);
    const calls = { fetchPage: pagesFor(server, userA), sendChange: changesFor(server, userA) };
    await loseReply(
      { send: calls.sendChange, sync: (sendChange) => syncAccount(db, { ...calls, sendChange }, userA), waiting: () => countWaiting(db, userA) },
      "farm_members",
    );
    phone.connection.close();
    phone = openNodeDatabase(path);
    db = createLocalDatabase(phone.driver);
    await migrate(db, localSchema);
    await changeRow(db, "farm_members", { farm_id: farm, user_id: userB }, { name: "Awa" });
    assert.deepEqual(await countWaiting(db, userA), { waiting: 1, refused: 0 });
    await syncAccount(db, calls, userA);
    assert.deepEqual(await countWaiting(db, userA), clear);
    assert.equal((await serverRows(server, "farm_members", `farm_id='${farm}' and user_id='${userB}'`))[0].name, "Awa");
    assert.deepEqual(await db.all("select * from sync_attempts"), []);
  } finally {
    phone.connection.close();
    rmSync(path, { force: true });
  }
});

test("10 a stale offline tick after a departure is rejected without writing care", async () => {
  const { a, b, farm, ewe, items, rows } = await fixture({ checklist: true });
  await b.tick([items[0]]);
  await recordLeaving(a.db, farm, ewe, { kind: "dead", day });
  await a.connect();
  await b.connect();
  assert.equal((await rows("sheep_health_records")).length, 0);
  assert.ok((await b.waiting()).refused > 0);
});

test("01 losing the reply to a tick, then undoing it, cannot orphan an injection", async () => {
  const { a, items, farm, rows, converge } = await fixture({ checklist: true });
  await a.tick([items[0]]);
  await loseReply(a, "farm_task_animals");
  await untickAnimal(a.db, farm, items[0]);
  await converge("farm_task_animals", "sheep_health_records");
  assert.equal((await rows("sheep_health_records")).filter((h) => !h.deleted_at).length, 0);
});

test("13 same-day care uses the latest entry even without a due date; withdrawal still wins", async () => {
  const { a, farm, ewe } = await fixture();
  await addHealthRecord(server, userA, farm, ewe, { title: "PPR", recorded_on: day, next_due_on: day, withdrawal_until: day });
  await addHealthRecord(server, userA, farm, ewe, { title: " ppr ", recorded_on: day });
  await a.connect();
  assert.equal(nextDueOf(await readHealth(a.db, farm, ewe), day), null);
  assert.equal(countToDo(await a.board()), 0);
  assert.equal((await readHealthFlags(a.db, farm, day))[ewe].kind, "withdrawal");
});

for (const discard of [false, true]) {
  test(`11 rejected new parent: preserve lamb, reconcile pending checks and photo (discard ${discard})`, async () => {
    const { recordMating } = await import("../../features/sheep/breeding-records.ts");
    const { createTask } = await import("../../features/tasks/task-records.ts");
    const { a, b, farm, ram, lamb, rows, converge } = await fixture();
    const id = uuid();
    const item = uuid();
    const taskId = uuid();
    await a.add(id, "86");
    await a.db.inOneTransaction((tx) => saveSheepPhotoLocally(tx, farm, id, async () => "uri"));
    assert.ok(
      (
        await recordMating(a.db, {
          userId: userA,
          id: uuid(),
          farmId: farm,
          eweId: id,
          ramId: ram,
          matedOn: day,
          expectedOn: "2027-05-01",
          status: "mated",
          notes: null,
        })
      ).ok,
    );
    assert.ok(
      (
        await createTask(a.db, {
          userId: userA,
          id: taskId,
          farmId: farm,
          title: "Vaccinate",
          dueOn: day,
          kind: "health",
          species: "sheep",
          health: { kind: "vaccination", title: "PPR", nextDueOn: null, withdrawalUntil: null },
          notes: null,
          animals: [
            { id: item, sheepId: id },
            { id: uuid(), sheepId: lamb },
          ],
        })
      ).ok,
    );
    await tickAnimals(a.db, { userId: userA, farmId: farm, taskId, rowIds: [item], today: day, newId: uuid });
    await correctSheep(a.db, farm, lamb, { tag: "02", sex: "female", damId: id });
    await b.add(uuid(), "86");
    await b.connect();
    await a.connect();
    assert.ok((await a.waiting()).refused > 0);
    if (discard) await undoSheepChange(a.db, id);
    else {
      await correctSheep(a.db, farm, id, { tag: "87", sex: "female" });
      await a.connect();
      const { uploadWaitingPhotos } = await import("../../features/sheep/sheep-photos.ts");
      await uploadWaitingPhotos(
        a.db,
        userA,
        () => true,
        async () => {},
      );
    }
    await converge("sheep", "farm_tasks", "farm_task_animals", "sheep_matings", "sheep_health_records");
    assert.deepEqual(await a.db.all("select * from pending_photo_uploads"), []);
    assert.deepEqual(await a.db.all("select * from task_checks"), []);
    assert.equal((await rows("sheep")).find((s) => s.id === lamb).dam_id, discard ? null : id);
    assert.equal((await rows("sheep_matings")).length, discard ? 0 : 1);
  });
}

test("14 missing ancestry is inconclusive and never conceals a known relative", async () => {
  const { readMatingChoices, pedigreeResult } = await import("../../features/sheep/family-records.ts");
  const { a, farm, ewe, ram } = await fixture();
  const result = async () => (await readMatingChoices(a.db, farm, ewe)).choices.find((c) => c.mate.id === ram).check;
  assert.equal((await result()).finding, "insufficient");
  await correctSheep(a.db, farm, ewe, { tag: "01", sex: "female", sireId: ram });
  assert.equal((await result()).finding, "relative");
  const tree = (prefix) =>
    ["", "S", "D", "SS", "SD", "DS", "DD", "SSS", "SSD", "SDS", "SDD", "DSS", "DSD", "DDS", "DDD"].map((path) => ({ path, sheepId: prefix + path }));
  const first = tree("1");
  const second = tree("2");
  assert.equal(pedigreeResult(first, second).finding, "noKnown");
  second.pop();
  assert.equal(pedigreeResult(first, second).finding, "insufficient");
  second[7].sheepId = first[9].sheepId;
  assert.equal(pedigreeResult(first, second).finding, "shared");
});

test("10 reviewing refused care releases only the generated dose and its check", async () => {
  const { a, b, farm, ewe, items, rows, converge } = await fixture({ checklist: true });
  const manual = await addHealthRecord(server, userA, farm, ewe, { title: "PPR", recorded_on: day });
  await b.tick([items[0]]);
  await recordLeaving(a.db, farm, ewe, { kind: "dead", day });
  await a.connect();
  await b.connect();
  const { reviewConflict, restoreConflict } = await import("./conflicts.ts");
  const conflict = await reviewConflict(b.db, farm, false);
  assert.equal(conflict.type, "check");
  assert.equal(await restoreConflict(b.db, farm, conflict), true);
  await converge("farm_task_animals", "sheep_health_records");
  assert.deepEqual(
    (await rows("sheep_health_records")).map((r) => r.id),
    [manual],
  );
});

test("02 two owner devices proposing different costs require review, never a worker decision", async () => {
  const { a, b, farm, converge, rows } = await fixture({ bothOwners: true });
  const { addFeedItem, addFeedMovement } = await import("./testing/phone-and-server.mjs");
  const { addRow } = await import("./local-changes.ts");
  const item = await addFeedItem(server, userA, farm, { name: "Hay" });
  const movement = await addFeedMovement(server, userA, farm, item, { kind: "purchase", quantity: 10, recorded_on: day });
  await a.connect();
  await b.connect();
  for (const device of [a, b]) {
    await addRow(device.db, "feed_purchase_costs", {
      movement_id: movement,
      farm_id: farm,
      total_cost: device === a ? 8000 : 7000,
      created_at: day,
      deleted_at: null,
    });
    await device.connect();
  }
  assert.equal((await rows("feed_purchase_costs"))[0].total_cost, 8000);
  assert.equal((await b.waiting()).refused, 1);
  const { reviewConflict, restoreConflict } = await import("./conflicts.ts");
  assert.equal(await reviewConflict(b.db, farm, false), null);
  const conflict = await reviewConflict(b.db, farm, true);
  assert.equal(conflict.type, "feed");
  assert.equal(conflict.amount, 7000);
  assert.ok(await restoreConflict(b.db, farm, conflict));
  await converge("feed_purchase_costs");
});

test("15 first picture, replacement, lost response and removal converge on two devices", async () => {
  const { a, b, farm, ewe, rows, converge } = await fixture();
  const { webPhoto, uploadWaitingPhotos } = await import("../../features/sheep/sheep-photos.ts");
  const images = new Map();
  const path = `${farm}/${ewe}.jpg`;
  const save = (value) => a.db.inOneTransaction((tx) => saveSheepPhotoLocally(tx, farm, ewe, async () => value && webPhoto(value)));
  const deliver = async (lost = false) =>
    uploadWaitingPhotos(
      a.db,
      userA,
      () => true,
      async (row) => {
        images.set(row.photo_path, row.local_uri);
        if (lost) throw new Error("accepted, reply lost");
      },
    );
  await save("YWJj");
  await a.connect();
  await deliver(true);
  assert.equal((await a.waiting()).waiting, 1);
  await save("ZGVm");
  await deliver();
  await converge("sheep");
  assert.equal(images.get(path), "data:image/jpeg;base64,ZGVm");
  assert.equal((await b.local("sheep")).find((s) => s.id === ewe).photo_path, path);
  await save(null);
  await converge("sheep");
  assert.equal((await rows("sheep")).find((s) => s.id === ewe).photo_path, null);
});

test("16 a dashboard depends on local farm data or dismissal, not on who works there", async () => {
  const { dashboardReady } = await import("../../features/farm/farm-records.ts");
  const { a, b, farm } = await fixture();
  const empty = await createFarm(server, userA, "Solo");
  await a.connect();
  assert.equal(await dashboardReady(a.db, empty, false), false);
  assert.equal(await dashboardReady(a.db, empty, true), true);
  assert.equal(await dashboardReady(a.db, farm, false), true);
  assert.equal(await dashboardReady(b.db, farm, false), true);
  const { createTask } = await import("../../features/tasks/task-records.ts");
  await createTask(a.db, {
    userId: userA,
    farmId: empty,
    id: uuid(),
    title: "Clean",
    kind: "general",
    dueOn: day,
    species: null,
    health: null,
    notes: null,
    animals: [],
  });
  assert.equal(await dashboardReady(a.db, empty, false), true);
});

for (const operation of ["reinvite", "rename"]) {
  test(`07 ambiguous response then successful pull preserves a later ${operation}`, async () => {
    const { a, b, farm, rows } = await fixture({ bothOwners: true });
    const key = { farm_id: farm, user_id: userB };
    await changeRow(a.db, "farm_members", key, operation === "reinvite" ? { deleted_at: new Date().toISOString() } : { name: "Old" });
    let accepted = false;
    const result = await a.sync(async (request) => {
      const response = await a.send(request);
      assert.ok(response.ok && response.rows.length === 1);
      accepted = true;
      if (operation === "reinvite") await join(server, userA, farm, userB, "Confirmed");
      else {
        await b.connect();
        await changeRow(b.db, "farm_members", key, { name: "Confirmed" });
        await b.connect();
      }
      return { ok: false, error: "unknown" };
    });
    assert.ok(accepted);
    assert.deepEqual(result, { ok: false, error: "unknown" });
    await a.connect();
    await b.connect();
    const worker = (await rows("farm_members")).find((r) => r.user_id === userB);
    assert.equal(worker.deleted_at, null);
    assert.equal(worker.name, "Confirmed");
    assert.equal((await a.waiting()).waiting, 0);
    assert.deepEqual(await b.local("farm_members"), await rows("farm_members"));
  });
}

test("04 interleaved corrections keep the accepted daily value visible beside the proposal", async () => {
  const { a, b, farm, ewe, rows, converge } = await fixture();
  await a.weigh(41);
  await converge("sheep_weight_records");
  const [{ id }] = await rows("sheep_weight_records");
  await correctWeight(a.db, farm, id, { day, kilograms: 42 });
  await correctWeight(b.db, farm, id, { day, kilograms: 43 });
  await b.sync(async (request) => {
    if (request.action === "change") await a.connect();
    return b.send(request);
  });
  assert.equal((await rows("sheep_weight_records"))[0].weight_kg, 42);
  assert.equal((await b.waiting()).refused, 1);
  assert.equal((await readWeights(b.db, farm, ewe)).find((w) => w.refused)?.kilograms, 43);
  assert.deepEqual((await readSheepProfile(b.db, farm, ewe)).weights, [{ day, kilograms: 42 }]);
  assert.equal((await readWeighing(b.db, farm, day)).find((s) => s.id === ewe).weighed.kilograms, 42);
  assert.equal((await readFlock(b.db, farm)).find((s) => s.id === ewe).lastWeightKg, 42);
  await undoWeightChange(b.db, id);
  await converge("sheep_weight_records");
});

test("06 a refused sale date cannot set the price on someone else's sale", async () => {
  const { a, b, farm, ewe, rows, converge } = await fixture({ bothOwners: true });
  await recordLeaving(a.db, farm, ewe, { kind: "sold", day });
  await recordLeaving(b.db, farm, ewe, { kind: "sold", day: "2026-12-14", salePrice: 61000 });
  await a.connect();
  await b.connect();
  assert.equal((await rows("sheep")).find((s) => s.id === ewe).sale_date, day);
  assert.deepEqual(await rows("sheep_prices"), []);
  assert.equal((await b.waiting()).refused, 2);
  assert.equal((await b.local("sheep_prices"))[0].sale_price, 61000);
  await undoSheepChange(b.db, ewe);
  await converge("sheep", "sheep_prices");
});

test("15 accepted sheep removal retires its upload, a refused change does not", async () => {
  const { removeSheep } = await import("../../features/sheep/sheep-records.ts");
  const { uploadWaitingPhotos } = await import("../../features/sheep/sheep-photos.ts");
  const { a, farm, ewe, rows, converge } = await fixture();
  await a.db.inOneTransaction((tx) => saveSheepPhotoLocally(tx, farm, ewe, async () => "file:one.jpg"));
  assert.ok((await removeSheep(a.db, farm, ewe)).ok);
  await a.sync(async () => ({ ok: false, refused: { code: "23514", message: "check" } }));
  assert.equal((await a.waiting()).waiting, 1);
  await undoSheepChange(a.db, ewe);
  assert.ok((await removeSheep(a.db, farm, ewe)).ok);
  await a.connect();
  assert.ok((await rows("sheep")).find((s) => s.id === ewe).deleted_at);
  let uploads = 0;
  await uploadWaitingPhotos(
    a.db,
    a.user,
    () => true,
    async () => {
      uploads++;
    },
  );
  assert.equal(uploads, 0);
  await converge("sheep");
});

test("01 an edited provisional dose on the losing phone cannot be uploaded as independent care", async () => {
  const { a, b, items, rows, converge } = await fixture({ checklist: true });
  const { undoHealthChange } = await import("../../features/sheep/health-records.ts");
  await a.tick([items[0]]);
  await b.tick([items[0]]);
  const [draft] = await b.local("sheep_health_records");
  await changeRow(b.db, "sheep_health_records", { id: draft.id }, { notes: "Lot 123" });
  await a.connect();
  await b.connect();
  await b.connect();
  assert.equal((await rows("sheep_health_records")).length, 1);
  const record = await b.db.first("select local_state,notes from sheep_health_records where id=?", [draft.id]);
  assert.deepEqual(record, { local_state: "refused", notes: "Lot 123" });
  await undoHealthChange(b.db, draft.id);
  await converge("farm_tasks", "farm_task_animals", "sheep_health_records");
});

test("01 a successful pull after a missing RPC response must release the delivery marker", async () => {
  const { a, items, rows, converge } = await fixture({ checklist: true });
  await a.tick([items[0]]);
  await a.sync(async (request) => {
    const answer = await a.send(request);
    assert.ok(answer.ok);
    return { ok: false, error: "unknown" };
  });
  await converge("farm_task_animals", "sheep_health_records");
  const [care] = await rows("sheep_health_records");
  await changeRow(a.db, "sheep_health_records", { id: care.id }, { notes: "corrected" });
  await converge("farm_task_animals", "sheep_health_records");
  assert.equal((await rows("sheep_health_records"))[0].notes, "corrected");
  assert.deepEqual(await a.db.all("select * from task_checks"), []);
});

test("01 a pending checklist on an older phone may already have sent its exact dose", async () => {
  const { a, items, rows, converge } = await fixture({ checklist: true });
  await a.tick([items[0]]);
  const [care] = await a.local("sheep_health_records");
  const { syncedTables } = await import("./tables.ts");
  const { creatable, columns } = syncedTables.sheep_health_records;
  const values = Object.fromEntries(creatable.map((name) => [name, care[name]]));
  const answer = await a.send({ action: "add", table: "sheep_health_records", values, columns, key: { id: care.id } });
  assert.ok(answer.ok);
  await converge("farm_task_animals", "sheep_health_records");
  assert.equal((await rows("sheep_health_records")).length, 1);
  assert.equal((await rows("farm_task_animals")).find((r) => r.id === items[0]).health_record_id, care.id);
});

for (const result of ["offline", "unknown"]) {
  test(`07 an accepted rename then a return to the original text survives an ${result} response`, async () => {
    const { a, b, farm, rows } = await fixture({ bothOwners: true });
    const key = { farm_id: farm, user_id: userB };
    await changeRow(a.db, "farm_members", key, { name: "Old" });
    const stopped = await a.sync(async (request) => {
      assert.ok((await a.send(request)).ok);
      await b.connect();
      await changeRow(b.db, "farm_members", key, { name: "Awa" });
      await b.connect();
      return { ok: false, error: result };
    });
    assert.deepEqual(stopped, { ok: false, error: result });
    await a.connect();
    await b.connect();
    assert.equal((await rows("farm_members")).find((row) => row.user_id === userB).name, "Awa");
    assert.equal((await a.waiting()).waiting, 0);
    assert.deepEqual(await b.local("farm_members"), await rows("farm_members"));
  });
}

test("07 accepted photo removed elsewhere stays removed even when the sender missed the response", async () => {
  const { a, b, farm, ewe, rows } = await fixture();
  await a.db.inOneTransaction((tx) => saveSheepPhotoLocally(tx, farm, ewe, async () => "local"));
  await loseReply(a, "sheep");
  await b.connect();
  await changeRow(b.db, "sheep", { id: ewe }, { photo_path: null });
  await b.connect();
  await a.connect();
  await b.connect();
  assert.equal((await rows("sheep")).find((s) => s.id === ewe).photo_path, null);
  assert.equal((await a.waiting()).refused, 1);
  assert.equal((await a.waiting()).waiting, 1);
  await undoSheepChange(a.db, ewe);
  assert.deepEqual(await a.waiting(), clear);
  assert.deepEqual(await a.local("sheep"), await rows("sheep"));
});

test("02 an explicitly cleared first price is not resurrected by an old insert replay", async () => {
  const { a, b, farm, ewe, rows } = await fixture({ bothOwners: true });
  const price = (device, purchasePrice) => correctSheep(device.db, farm, ewe, { tag: "01", sex: "female", purchasePrice });
  await price(a, 35000);
  await loseReply(a, "sheep_prices");
  await b.connect();
  await price(b, null);
  await b.connect();
  await a.connect();
  await a.connect();
  assert.equal((await rows("sheep_prices"))[0].purchase_price, null);
  assert.equal((await a.waiting()).waiting, 0);
});

test("02 workers cannot enqueue prices or costs even from a stale owner form", async () => {
  const { addFeedItem } = await import("./testing/phone-and-server.mjs");
  const { recordMovement } = await import("../../features/farm/feed/feed-records.ts");
  const { a, b, farm, ewe, rows } = await fixture();
  const item = await addFeedItem(server, userA, farm, { name: "Hay" });
  await b.connect();
  await b.add(uuid(), "11", { purchasePrice: 35000 });
  await correctSheep(b.db, farm, ewe, { tag: "01", sex: "female", purchasePrice: 36000 });
  await recordLeaving(b.db, farm, ewe, { kind: "sold", day, salePrice: 65000 });
  const purchase = await recordMovement(b.db, { itemId: item, farmId: farm, id: uuid(), userId: b.user, kind: "purchase", quantity: 5, day, cost: 9000 });
  assert.ok(purchase.ok);
  assert.deepEqual(await b.local("sheep_prices"), []);
  assert.deepEqual(await b.local("feed_purchase_costs"), []);
  const sent = [];
  await b.sync((request) => {
    sent.push(request.table);
    return b.send(request);
  });
  assert.ok(!sent.includes("sheep_prices") && !sent.includes("feed_purchase_costs"));
  assert.deepEqual(await rows("sheep_prices"), []);
  assert.deepEqual(await rows("feed_purchase_costs"), []);
  await a.connect();
  assert.equal((await a.local("sheep")).find((s) => s.id === ewe).status, "sold");
  assert.deepEqual(await b.waiting(), clear);
});

test("12 dependents entered after the sheep pass wait for their new parent, not a permanent refusal", async () => {
  const { a, farm, ewe, converge, rows } = await fixture();
  const id = uuid();
  await a.weigh(31, ewe);
  let inserted = false;
  await a.sync(async (request) => {
    if (!inserted && request.table === "sheep_weight_records") {
      inserted = true;
      await a.add(id, "L1", { purchasePrice: 34000 });
      await a.weigh(22, id);
      await recordHealth(a.db, {
        farmId: farm,
        sheepId: id,
        userId: userA,
        id: uuid(),
        kind: "vaccination",
        title: "PPR",
        day,
        nextDueOn: null,
        withdrawalUntil: null,
        notes: null,
      });
    }
    return a.send(request);
  });
  assert.ok(inserted);
  assert.deepEqual(await a.waiting(), { waiting: 4, refused: 0 });
  await converge("sheep", "sheep_prices", "sheep_weight_records", "sheep_health_records");
  assert.equal((await rows("sheep_health_records"))[0].sheep_id, id);
});

test("12 feed movement and cost added during sync wait for their item", async () => {
  const { a, farm, rows, converge } = await fixture({ bothOwners: true });
  const { createFeedItem, recordMovement } = await import("../../features/farm/feed/feed-records.ts");
  const { addFeedItem } = await import("./testing/phone-and-server.mjs");
  const item = await addFeedItem(server, userA, farm, { name: "Hay" });
  await a.connect();
  await recordMovement(a.db, { itemId: item, farmId: farm, id: uuid(), userId: userA, kind: "usage", quantity: 2, day, species: null });
  let made = false;
  await a.sync(async (request) => {
    if (!made && request.table === "feed_movements") {
      made = true;
      await createFeedItem(a.db, {
        userId: userA,
        farmId: farm,
        id: uuid(),
        name: "Corn",
        unit: "kg",
        lowStockDays: 14,
        species: null,
        notes: null,
        openingStock: { movementId: uuid(), quantity: 10, day, cost: 3000 },
      });
    }
    return a.send(request);
  });
  assert.ok(made);
  assert.deepEqual(await a.waiting(), { waiting: 3, refused: 0 });
  await converge("feed_items", "feed_movements", "feed_purchase_costs");
  assert.equal((await rows("feed_purchase_costs"))[0].total_cost, 3000);
});

test("08 an account claim checks late writes in the very transaction that would erase them", async () => {
  const { a, farm, ewe, rows } = await fixture();
  const { canOpenAccount } = await import("./local-changes.ts");
  const { belongsTo } = await import("../db/account.ts");
  assert.equal(await canOpenAccount(a.db, userB), true);
  // A write that lands after the UI check but before sync claims the phone.
  await a.weigh(38);
  let requests = 0;
  const serve = async () => {
    requests++;
    return { ok: false, error: "offline" };
  };
  const denied = await syncAccount(a.db, { sendChange: serve, fetchPage: serve }, userB, { protectUnsent: true });
  assert.deepEqual(denied, { ok: false, error: "stopped" });
  assert.equal(requests, 0);
  assert.equal(await belongsTo(a.db, userA), true);
  assert.deepEqual(await a.waiting(), { waiting: 1, refused: 0 });
  assert.equal((await readWeights(a.db, farm, ewe))[0].kilograms, 38);
  await a.connect();
  const calls = { sendChange: changesFor(server, userB), fetchPage: pagesFor(server, userB) };
  assert.deepEqual(await syncAccount(a.db, calls, userB, { protectUnsent: true }), { ok: true });
  assert.equal(await belongsTo(a.db, userB), true);
  assert.equal((await rows("sheep_weight_records"))[0].weight_kg, 38);
  assert.deepEqual(await phoneRows(a.db, "sheep_prices"), []);
});

test("06 an exit entered after this run's push cannot silently override a competing exit on pull", async () => {
  const { a, b, farm, ewe, rows, converge } = await fixture();
  const page = pagesFor(server, userB);
  let entered = false;
  await syncAccount(
    b.db,
    {
      sendChange: b.send,
      fetchPage: async (request) => {
        if (!entered && request.feed.table === "sheep") {
          entered = true;
          await recordLeaving(b.db, farm, ewe, { kind: "dead", day });
          await recordLeaving(a.db, farm, ewe, { kind: "sold", day, salePrice: 60000 });
          await a.connect();
        }
        return page(request);
      },
    },
    userB,
  );
  assert.ok(entered);
  await b.connect();
  const animal = (await rows("sheep")).find((row) => row.id === ewe);
  assert.deepEqual([animal.status, animal.sale_date, animal.death_date], ["sold", day, null]);
  assert.equal((await rows("sheep_prices"))[0].sale_price, 60000);
  assert.deepEqual(await b.waiting(), { waiting: 0, refused: 1 });
  assert.equal((await b.local("sheep")).find((row) => row.id === ewe).status, "dead");
  await undoSheepChange(b.db, ewe);
  await converge("sheep", "sheep_prices");
});

test("04 a competing correction pulled before the first send keeps both values for review", async () => {
  const { pullAccount } = await import("./pull.ts");
  const { a, b, farm, ewe, rows, converge } = await fixture();
  await a.weigh(41);
  await converge("sheep_weight_records");
  const [{ id }] = await rows("sheep_weight_records");
  await correctWeight(a.db, farm, id, { day, kilograms: 42 });
  await correctWeight(b.db, farm, id, { day, kilograms: 43 });
  await a.connect();
  await pullAccount(b.db, pagesFor(server, userB), userB);
  await b.connect();
  assert.equal((await rows("sheep_weight_records"))[0].weight_kg, 42);
  assert.equal((await b.waiting()).refused, 1);
  assert.equal((await readWeights(b.db, farm, ewe)).find((row) => row.refused).kilograms, 43);
  await undoWeightChange(b.db, id);
  await converge("sheep_weight_records");
});

for (const synced of [false, true]) {
  test(`Health removal directs to the checklist before changing anything, synced: ${synced}`, async () => {
    const { a, b, farm, ewe, task, items, rows, converge } = await fixture({ checklist: true });
    const manual = await addHealthRecord(server, userA, farm, ewe, { title: "PPR", recorded_on: day });
    await a.connect();
    assert.ok((await a.tick(items)).ok);
    if (synced) await converge("farm_tasks", "farm_task_animals", "sheep_health_records");
    const event = (await a.entry()).list[0].healthRecordId;
    const before = await a.waiting();
    const result = await removeHealth(a.db, farm, event);
    assert.deepEqual(result, { ok: false, error: "checklist" });
    assert.equal((await readHealthEntry(a.db, farm, event)).checklistId, task);
    assert.deepEqual(await a.waiting(), before);
    assert.ok((await a.entry()).completedAt);
    await converge("farm_tasks", "farm_task_animals", "sheep_health_records");
    const active = async () =>
      (await rows("sheep_health_records"))
        .filter((r) => r.sheep_id === ewe && !r.deleted_at)
        .map((r) => r.id)
        .sort();
    assert.deepEqual(await active(), [manual, event].sort());
    assert.ok((await untickAnimal(b.db, farm, items[0])).ok);
    await converge("farm_tasks", "farm_task_animals", "sheep_health_records");
    assert.deepEqual(await active(), [manual]);
    for (const p of [a, b]) {
      assert.equal((await p.entry()).completedAt, null);
      assert.equal((await p.entry()).list[0].healthRecordId, null);
    }
    assert.ok((await removeHealth(a.db, farm, manual)).ok);
    await converge("sheep_health_records");
    assert.deepEqual(await active(), []);
  });
}

const treatment = (withdrawalUntil, nextDueOn) => ({
  title: "Care",
  dueOn: day,
  species: "sheep",
  notes: null,
  kind: "health",
  health: { kind: "treatment", title: "Care", withdrawalUntil, nextDueOn },
});
const short = "2026-12-22";
const long = "2027-01-05";
for (const [label, oldLimit, newLimit, oldDue, newDue] of [
  ["extended", short, long, null, null],
  ["withdrawal added", null, long, null, null],
  ["withdrawal cleared", long, null, null, null],
  ["next due added", null, null, null, long],
  ["next due removed", null, null, short, null],
  ["next due changed", short, short, short, long],
]) {
  test(`stale care plan: ${label}`, async () => {
    const { a, b, farm, ewe, task, items, rows, converge } = await fixture({ checklist: true });
    assert.ok((await correctTask(a.db, farm, task, treatment(oldLimit, oldDue))).ok);
    await converge("farm_tasks");
    assert.ok((await correctTask(a.db, farm, task, treatment(newLimit, newDue))).ok);
    await a.connect();
    assert.equal((await b.entry()).health.withdrawalUntil, oldLimit);
    assert.ok((await b.tick([items[0]])).ok);
    const id = (await b.entry()).list[0].healthRecordId;
    if (label === "extended") await loseReply(b, "farm_task_animals");
    if (label === "withdrawal added") {
      const missing = await b.sync(async (request) => {
        const response = await b.send(request);
        return request.check ? { ok: false, error: "unknown" } : response;
      });
      assert.deepEqual(missing, { ok: false, error: "unknown" });
      // The pull succeeded. Even before the RPC receipt is retried, this
      // phone has received the restriction; do not present a clear animal.
      const observed = await readHealthEntry(b.db, farm, id);
      assert.equal(observed.review?.nowUntil, long);
      assert.equal(observed.withdrawalUntil, long);
      assert.deepEqual((await readHealthFlags(b.db, farm, "2026-12-24"))[ewe], { kind: "withdrawal", until: long });
      assert.ok((await b.waiting()).waiting > 0);
    }
    await converge("sheep_health_records", "farm_tasks", "farm_task_animals");
    const events = await rows("sheep_health_records");
    assert.equal(events.length, 1);
    const [care] = events;
    assert.equal(care.id, id);
    assert.equal(care.recorded_on, day);
    assert.equal(care.deleted_at, null);
    assert.equal(care.withdrawal_until, [oldLimit, newLimit].filter(Boolean).sort().at(-1) ?? null);
    assert.equal(care.next_due_on, [oldDue, newDue].filter(Boolean).sort()[0] ?? null);
    assert.ok(care.plan_review);
    for (const p of [a, b]) {
      assert.equal((await p.entry()).list[0].healthRecordId, id);
      const history = await readHealth(p.db, farm, ewe);
      assert.equal(history.length, 1);
      if (newLimit === long || oldLimit === long) {
        assert.equal(withdrawalOf(history, "2026-12-24")?.until, long);
        assert.deepEqual((await readHealthFlags(p.db, farm, "2026-12-24"))[ewe], { kind: "withdrawal", until: long });
      }
      const event = await readHealthEntry(p.db, farm, id);
      assert.equal((await p.entry()).list[0].reviewDates, true);
      if (oldLimit !== newLimit) assert.equal((await readHealthFlags(p.db, farm, "2027-03-01"))[ewe].kind, "review");
      assert.deepEqual(event.review, { wasDue: oldDue, nowDue: newDue, wasUntil: oldLimit, nowUntil: newLimit });
    }
    const event = await readHealthEntry(a.db, farm, id);
    assert.deepEqual(await correctHealth(a.db, farm, id, { ...event, withdrawalUntil: oldLimit }), { ok: false, error: "review" });
    assert.ok((await correctHealth(a.db, farm, id, { ...event, confirmReview: event.review, nextDueOn: newDue, withdrawalUntil: newLimit })).ok);
    await converge("sheep_health_records");
    const [resolved] = await rows("sheep_health_records");
    assert.equal(resolved.plan_review, null);
    assert.equal(resolved.next_due_on, newDue);
    assert.equal(resolved.withdrawal_until, newLimit);
  });
}

test("a note while the care receipt is in flight cannot clear the safety review", async () => {
  const { a, b, farm, task, items, converge, rows } = await fixture({ checklist: true });
  await correctTask(a.db, farm, task, treatment(short, null));
  await converge("farm_tasks");
  await b.tick([items[0]]);
  await correctTask(a.db, farm, task, treatment(long, null));
  await a.connect();
  const event = await readHealthEntry(b.db, farm, (await b.entry()).list[0].healthRecordId);
  let edited = false;
  assert.deepEqual(
    await b.sync(async (request) => {
      const response = await b.send(request);
      if (request.check) {
        assert.ok((await correctHealth(b.db, farm, event.id, { ...event, notes: "Batch 4" })).ok);
        edited = true;
      }
      return response;
    }),
    { ok: true },
  );
  assert.ok(edited);
  assert.equal((await readHealthEntry(b.db, farm, event.id)).withdrawalUntil, long);
  await converge("sheep_health_records", "farm_task_animals");
  const [saved] = await rows("sheep_health_records");
  assert.equal(saved.notes, "Batch 4");
  assert.equal(saved.withdrawal_until, long);
  assert.ok(saved.plan_review);
});

for (const replacementDay of ["2026-12-19", "2026-12-12"]) {
  test(`price belongs to the sale the owner saw, replacement on ${replacementDay}`, async () => {
    const { a, b, farm, ewe, rows, converge } = await fixture({ bothOwners: true });
    const sale = { kind: "sold", day: "2026-12-12" };
    assert.ok((await recordLeaving(b.db, farm, ewe, sale)).ok);
    await converge("sheep", "sheep_prices");
    const current = async () => (await rows("sheep")).find((s) => s.id === ewe);
    const original = await current();
    assert.ok((await recordLeaving(a.db, farm, ewe, { ...sale, salePrice: 45000 })).ok);
    assert.equal((await readSheepProfile(a.db, farm, ewe)).salePrice, 45000);
    assert.ok((await putBackInFlock(b.db, farm, ewe, { clearSalePrice: true })).ok);
    await b.connect();
    assert.equal((await current()).status, "alive");
    assert.ok((await recordLeaving(b.db, farm, ewe, { kind: "sold", day: replacementDay })).ok);
    await b.connect();
    for (const p of [a, b, a, b]) await p.connect();
    assert.equal((await rows("sheep_prices")).find((r) => !r.deleted_at)?.sale_price ?? null, null);
    assert.equal((await current()).sale_date, replacementDay);
    assert.ok(original.sale_id);
    assert.notEqual((await current()).sale_id, original.sale_id);
    for (const p of [a, b]) {
      const profile = await readSheepProfile(p.db, farm, ewe);
      assert.equal(profile.salePrice, null);
      assert.equal(profile.leftOn, replacementDay);
    }
    assert.deepEqual(await b.waiting(), clear);
    assert.deepEqual(await a.waiting(), { waiting: 0, refused: 1 });
    const [pending] = await a.db.all("select * from sheep_prices where sheep_id=?", [ewe]);
    assert.equal(pending.sale_price, 45000);
    assert.equal(JSON.parse(pending.local_error).code, "saleChanged");
  });
}
test("sale price sent after an in-flight return and resale is a proposal only", async () => {
  const { a, b, farm, ewe, rows, converge } = await fixture({ bothOwners: true });
  const sale = { kind: "sold", day };
  await recordLeaving(b.db, farm, ewe, sale);
  await converge("sheep");
  await recordLeaving(a.db, farm, ewe, { ...sale, salePrice: 45000 });
  let replaced = false;
  await a.sync(async (request) => {
    if (request.table === "sheep_prices" && !replaced) {
      await putBackInFlock(b.db, farm, ewe, { clearSalePrice: true });
      await recordLeaving(b.db, farm, ewe, sale);
      await b.connect();
      replaced = true;
    }
    return a.send(request);
  });
  assert.ok(replaced);
  await a.connect();
  assert.deepEqual(await rows("sheep_prices"), []);
  assert.deepEqual(await a.waiting(), { waiting: 0, refused: 1 });
});

test("stale sale clear must not clear the same amount on a later sale", async () => {
  const { a, b, farm, ewe, rows, converge } = await fixture({ bothOwners: true });
  const sale = { kind: "sold", day, salePrice: 45000 };
  await recordLeaving(a.db, farm, ewe, sale);
  await converge("sheep", "sheep_prices");
  await recordLeaving(a.db, farm, ewe, { ...sale, salePrice: null });
  await putBackInFlock(b.db, farm, ewe, { clearSalePrice: true });
  await b.connect();
  await recordLeaving(b.db, farm, ewe, sale);
  await b.connect();
  for (const p of [a, b, a, b]) await p.connect();
  const [sold] = await rows("sheep_prices");
  assert.equal(sold.sale_price, 45000);
  assert.equal(sold.deleted_at, null);
  assert.equal((await readSheepProfile(a.db, farm, ewe)).salePrice, 45000);
  assert.deepEqual(await a.waiting(), { waiting: 0, refused: 1 });
  const { reviewConflict, restoreConflict } = await import("./conflicts.ts");
  const conflict = await reviewConflict(a.db, farm, true);
  assert.equal(conflict.amount, null);
  assert.equal(conflict.serverAmount, 45000);
  assert.equal(conflict.saleChanged, 1);
  assert.ok(await restoreConflict(a.db, farm, conflict));
  await converge("sheep_prices");
  await recordLeaving(a.db, farm, ewe, { ...sale, salePrice: null });
  await converge("sheep_prices");
  assert.equal((await rows("sheep_prices"))[0].sale_price, null);
});

test("a stale sale form must not rebind the amount after a same-day replacement", async () => {
  const { a, b, farm, ewe, rows, converge } = await fixture({ bothOwners: true });
  const sale = { kind: "sold", day };
  await recordLeaving(b.db, farm, ewe, sale);
  await converge("sheep");
  const opened = await readSheepProfile(a.db, farm, ewe);
  await putBackInFlock(b.db, farm, ewe, { clearSalePrice: true });
  await b.connect();
  await recordLeaving(b.db, farm, ewe, sale);
  await converge("sheep");
  const outcome = await recordLeaving(a.db, farm, ewe, { ...sale, salePrice: 45000, expectedSaleId: opened.saleId ?? null });
  assert.deepEqual(outcome, { ok: false, error: "saleChanged" });
  assert.deepEqual(await a.waiting(), clear);
  assert.deepEqual(await rows("sheep_prices"), []);
});

test("lost sale-price receipt then a same-day replacement: never revive an archived amount", async () => {
  const { a, b, farm, ewe, rows, converge } = await fixture({ bothOwners: true });
  const sale = { kind: "sold", day };
  await recordLeaving(a.db, farm, ewe, sale);
  await converge("sheep");
  await recordLeaving(a.db, farm, ewe, { ...sale, salePrice: 45000 });
  await loseReply(a, "sheep_prices");
  await b.connect();
  await putBackInFlock(b.db, farm, ewe, { clearSalePrice: true });
  await b.connect();
  await recordLeaving(b.db, farm, ewe, sale);
  await b.connect();
  for (const p of [a, b, a, b]) await p.connect();
  assert.equal((await rows("sheep_prices")).filter((r) => r.sale_price !== null && !r.deleted_at).length, 0);
  assert.equal((await readSheepProfile(a.db, farm, ewe)).salePrice, null);
  assert.equal((await readSheepProfile(b.db, farm, ewe)).salePrice, null);
  assert.deepEqual(await a.waiting(), { waiting: 0, refused: 1 });
});

test("an unrelated animal correction is not a new sale; legitimate prices and clears survive", async () => {
  const { a, b, farm, ewe, rows, converge } = await fixture({ bothOwners: true });
  const sale = { kind: "sold", day };
  await recordLeaving(b.db, farm, ewe, sale);
  await converge("sheep");
  const id = (await readSheepProfile(a.db, farm, ewe)).saleId;
  await recordLeaving(a.db, farm, ewe, { ...sale, salePrice: 45000 });
  await correctSheep(b.db, farm, ewe, { sex: "female", tag: "01", name: "Marie", purchasePrice: 35000 });
  await b.connect();
  await converge("sheep", "sheep_prices");
  const [p] = await rows("sheep_prices");
  assert.deepEqual([p.purchase_price, p.sale_price], [35000, 45000]);
  assert.ok(id);
  assert.equal(p.sale_id, id);
  await recordLeaving(a.db, farm, ewe, { ...sale, salePrice: null });
  await loseReply(a, "sheep_prices");
  await converge("sheep", "sheep_prices");
  assert.deepEqual(
    (await rows("sheep_prices")).map((x) => [x.purchase_price, x.sale_price]),
    [[35000, null]],
  );
});

test("resolving a replaced sale keeps the owner's independent pending purchase edit", async () => {
  const { a, b, ewe, farm, converge, rows } = await fixture({ bothOwners: true });
  const sale = { kind: "sold", day };
  await recordLeaving(b.db, farm, ewe, sale);
  await converge("sheep");
  await recordLeaving(a.db, farm, ewe, { ...sale, salePrice: 45000 });
  await correctSheep(a.db, farm, ewe, { tag: "01", sex: "female", purchasePrice: 35000 });
  await putBackInFlock(b.db, farm, ewe, { clearSalePrice: true });
  await b.connect();
  await recordLeaving(b.db, farm, ewe, sale);
  await b.connect();
  await a.connect();
  const { reviewConflict, restoreConflict } = await import("./conflicts.ts");
  const conflict = await reviewConflict(a.db, farm, true);
  assert.equal(conflict.amount, 45000);
  assert.ok(await restoreConflict(a.db, farm, conflict));
  await converge("sheep", "sheep_prices");
  assert.deepEqual(
    (await rows("sheep_prices")).map((p) => [p.purchase_price, p.sale_price]),
    [[35000, null]],
  );
});

test("a replaced, priced sale keeps the farm price and the owner's separate proposal until review", async () => {
  const { a, b, ewe, farm, converge, rows } = await fixture({ bothOwners: true });
  const sale = { kind: "sold", day };
  await recordLeaving(b.db, farm, ewe, sale);
  await converge("sheep");
  const firstDecision = (await readSheepProfile(a.db, farm, ewe)).saleId;
  await recordLeaving(a.db, farm, ewe, { ...sale, salePrice: 45000 });
  await putBackInFlock(b.db, farm, ewe, { clearSalePrice: true });
  await recordLeaving(b.db, farm, ewe, { ...sale, salePrice: 62000 });
  for (const p of [b, a, b, a]) await p.connect();
  const { reviewConflict, restoreConflict } = await import("./conflicts.ts");
  const conflict = await reviewConflict(a.db, farm, true);
  assert.deepEqual([conflict?.amount, conflict?.serverAmount, conflict?.saleChanged], [45000, 62000, 1]);
  assert.equal(await reviewConflict(a.db, farm, false), null);
  assert.deepEqual(await a.waiting(), { waiting: 0, refused: 1 });
  assert.deepEqual(await b.waiting(), clear);
  const [price] = await rows("sheep_prices");
  assert.equal(price.sale_price, 62000);
  assert.notEqual(price.sale_id, firstDecision);
  for (const p of [a, b]) {
    const current = await readSheepProfile(p.db, farm, ewe);
    assert.deepEqual([current.saleId, current.salePrice], [price.sale_id, 62000]);
  }
  // A return is not approval to discard a disputed proposal.
  assert.deepEqual(await putBackInFlock(a.db, farm, ewe, { clearSalePrice: true }), { ok: false, error: "saleChanged" });
  assert.deepEqual(await reviewConflict(a.db, farm, true), conflict);
  assert.ok((await correctSheep(a.db, farm, ewe, { tag: "01", sex: "female", purchasePrice: 35000 })).ok);
  await a.connect();
  assert.deepEqual(await a.waiting(), { waiting: 0, refused: 1 });
  const updated = await reviewConflict(a.db, farm, true);
  assert.deepEqual([updated.amount, updated.serverAmount], [45000, 62000]);
  assert.equal(await restoreConflict(a.db, farm, conflict), false);
  assert.ok(await restoreConflict(a.db, farm, updated));
  await converge("sheep", "sheep_prices");
  assert.equal((await readSheepProfile(a.db, farm, ewe)).salePrice, 62000);
  assert.equal((await rows("sheep_prices"))[0].purchase_price, 35000);
});

for (const [together, purchase] of [
  [false, null],
  [true, null],
  [true, 35000],
]) {
  test(`a new sale amount can replace an archived price after a return; offline throughout: ${together}, purchase: ${purchase}`, async () => {
    const { a, b, ewe, farm, converge, rows } = await fixture({ bothOwners: true });
    const sale = { kind: "sold", day };
    if (purchase) await correctSheep(a.db, farm, ewe, { tag: "01", sex: "female", purchasePrice: purchase });
    await recordLeaving(a.db, farm, ewe, { ...sale, salePrice: 45000 });
    await converge("sheep", "sheep_prices");
    const firstDecision = (await readSheepProfile(a.db, farm, ewe)).saleId;
    await putBackInFlock(a.db, farm, ewe, { clearSalePrice: true });
    if (!together) await a.connect();
    await recordLeaving(a.db, farm, ewe, { ...sale, salePrice: 62000 });
    for (const p of [a, b, a, b]) await p.connect();
    const active = (await rows("sheep_prices")).filter((r) => !r.deleted_at);
    assert.deepEqual(
      active.map((row) => [row.sale_price, row.purchase_price]),
      [[62000, purchase]],
    );
    assert.notEqual(active[0].sale_id, firstDecision);
    for (const p of [a, b]) {
      const current = await readSheepProfile(p.db, farm, ewe);
      assert.deepEqual([current.saleId, current.salePrice], [active[0].sale_id, 62000]);
    }
    await converge("sheep", "sheep_prices");
  });
}

test("an ambiguous treatment receipt shows the longer date immediately and preserves a later note", async () => {
  const { a, b, farm, ewe, items, task, rows, converge } = await fixture({ checklist: true });
  await correctTask(a.db, farm, task, treatment(short, long));
  await converge("farm_tasks");
  await correctTask(a.db, farm, task, treatment(long, short));
  await a.connect();
  await b.tick([items[0]]);
  const id = (await b.entry()).list[0].healthRecordId;
  const result = await b.sync(async (request) => {
    const response = await b.send(request);
    if (!request.check) return response;
    assert.ok(response.ok);
    const event = await readHealthEntry(b.db, farm, id);
    assert.ok((await correctHealth(b.db, farm, id, { ...event, notes: "Batch 21" })).ok);
    return { ok: false, error: "unknown" };
  });
  assert.deepEqual(result, { ok: false, error: "unknown" });
  const observed = await readHealthEntry(b.db, farm, id);
  assert.equal(observed.withdrawalUntil, long);
  assert.equal(observed.nextDueOn, short);
  assert.equal(observed.review?.nowUntil, long);
  assert.equal(observed.notes, "Batch 21");
  assert.deepEqual((await readHealthFlags(b.db, farm, "2026-12-24"))[ewe], { kind: "withdrawal", until: long });
  assert.equal((await b.entry()).list[0].reviewDates, true);
  // Retrying the atomic check releases the note for an ordinary edit on
  // the following pass. Its receipt is not a receipt for that later edit.
  await b.connect();
  assert.deepEqual(await b.waiting(), { waiting: 1, refused: 0 });
  assert.equal((await readHealthEntry(b.db, farm, id)).notes, "Batch 21");
  await converge("sheep_health_records", "farm_task_animals");
  const [saved] = await rows("sheep_health_records");
  assert.equal(saved.notes, "Batch 21");
  assert.equal(saved.withdrawal_until, long);
  assert.equal(saved.next_due_on, short);
  assert.ok(saved.plan_review);
});

// --- One treatment, the dates two people saw, and the dates two people confirmed ---------------
const dec24 = "2026-12-24";
const afterBoth = "2027-03-01";
const plan = (until, due = null) => ({ until, due });
const earliest = (...days) => days.filter(Boolean).sort()[0] ?? null;
const latest = (...days) => days.filter(Boolean).sort().at(-1) ?? null;
const care = ["sheep_health_records", "farm_task_animals", "farm_tasks"];

// The owner's phone has the plan it just saved. The worker's phone still has
// the one both had loaded before.
async function twoPlans(stale, fresh, options = {}) {
  const kit = await fixture({ checklist: true, ...options });
  const { a, b, farm, task, converge } = kit;
  assert.ok((await correctTask(a.db, farm, task, treatment(stale.until, stale.due))).ok);
  await converge("farm_tasks");
  assert.ok((await correctTask(a.db, farm, task, treatment(fresh.until, fresh.due))).ok);
  await a.connect();
  assert.deepEqual((await b.entry()).health, { kind: "treatment", title: "Care", withdrawalUntil: stale.until, nextDueOn: stale.due });
  return kit;
}

// What a phone shows of an event: its dates, the dates to check, and whether
// the flock list holds the animal back on two days.
async function shows(phone, farm, sheep, id) {
  const event = await readHealthEntry(phone.db, farm, id);
  const hold = async (today) => {
    const flag = (await readHealthFlags(phone.db, farm, today))[sheep];
    return flag?.kind === "withdrawal" ? flag.until : flag?.kind === "review" ? "review" : null;
  };
  return { due: event.nextDueOn, until: event.withdrawalUntil, review: event.review ?? null, dec24: await hold(dec24), later: await hold(afterBoth) };
}

// The same phones as `converge`, for a phone that was opened again.
async function inStep(rows, phones, ...tables) {
  for (const phone of [...phones, ...phones]) await phone.connect();
  for (const phone of phones) {
    assert.deepEqual(await phone.waiting(), clear);
    for (const table of tables) assert.deepEqual(await phone.local(table), await rows(table), table);
  }
}

// The server takes what the phone sends of a table, and the phone never hears
// of it. With `pulled`, the reading that follows still goes through.
async function unheard(phone, table, pulled) {
  if (!pulled) return loseReply(phone, table);
  let accepted = false;
  const result = await phone.sync(async (request) => {
    const answer = await phone.send(request);
    if (request.table !== table || request.action === "read") return answer;
    assert.ok(answer.ok, JSON.stringify(answer));
    accepted = true;
    return { ok: false, error: "unknown" };
  });
  assert.equal(accepted, true);
  assert.deepEqual(result, { ok: false, error: "unknown" });
  assert.ok((await phone.waiting()).waiting > 0);
}

// The dates a review holds, without the identity the server gives it.
const shownReview = (row) => {
  const { id: _, ...dates } = JSON.parse(row.plan_review);
  return dates;
};

for (const [label, stale, fresh] of [
  ["withdrawal shortened", plan(long), plan(short)],
  ["withdrawal cleared", plan(long), plan(null)],
  ["withdrawal added", plan(null), plan(long)],
  ["next care moved, withdrawal shortened", plan(long, "2026-12-28"), plan(short, "2027-01-12")],
  ["next care cleared", plan(short, "2026-12-28"), plan(short)],
]) {
  for (const updatedFirst of [true, false]) {
    test(`two completions under different care dates, ${label}, updated plan first: ${updatedFirst}`, async () => {
      const { a, b, farm, ewe, items, rows, converge } = await twoPlans(stale, fresh);
      const independent = await addHealthRecord(server, userA, farm, ewe, { kind: "treatment", title: "Care", recorded_on: day });
      for (const phone of [a, b]) assert.ok((await phone.tick([items[0]])).ok);
      await (updatedFirst ? a : b).connect();
      await (updatedFirst ? b : a).connect();
      await converge(...care);

      const generated = async () => (await rows("sheep_health_records")).filter((row) => row.id !== independent);
      const [event, ...others] = await generated();
      assert.deepEqual(others, [], "one logical completion is one event, and no copy was even written");
      assert.equal(event.deleted_at, null);
      const link = async () => (await rows("farm_task_animals")).find((row) => row.id === items[0]);
      assert.equal((await link()).health_record_id, event.id);
      assert.ok((await link()).done_at);
      // Whoever came first, both sets of dates are kept and the careful ones apply.
      const review = { wasDue: stale.due, nowDue: fresh.due, wasUntil: stale.until, nowUntil: fresh.until };
      const until = latest(stale.until, fresh.until);
      const due = earliest(stale.due, fresh.due);
      assert.deepEqual(shownReview(event), review);
      assert.deepEqual([event.next_due_on, event.withdrawal_until], [due, until]);
      for (const phone of [a, b]) {
        const shown = await shows(phone, farm, ewe, event.id);
        assert.deepEqual([shown.due, shown.until, shown.review], [due, until, review]);
        if (stale.until !== fresh.until) assert.deepEqual([shown.dec24, shown.later], [long, "review"]);
        assert.equal((await phone.entry()).list[0].reviewDates, true);
        assert.equal((await readHealth(phone.db, farm, ewe)).length, 2);
      }

      // Unticking and completing again still work, and the independent entry of
      // the same product and day is nobody's copy.
      assert.ok((await untickAnimal(b.db, farm, items[0])).ok);
      await converge(...care);
      assert.deepEqual(
        (await rows("sheep_health_records")).filter((row) => !row.deleted_at).map((row) => row.id),
        [independent],
      );
      assert.equal((await link()).done_at, null);
      for (const phone of [a, b]) assert.equal((await phone.entry()).completedAt, null);
      assert.ok((await a.tick([items[0]])).ok);
      await converge(...care);
      const again = (await generated()).filter((row) => !row.deleted_at);
      assert.equal(again.length, 1);
      assert.notEqual(again[0].id, event.id);
      assert.deepEqual([again[0].next_due_on, again[0].withdrawal_until, again[0].plan_review], [fresh.due, fresh.until, null]);
      assert.equal((await link()).health_record_id, again[0].id);
    });
  }
}

for (const pulled of [false, true]) {
  test(`a repeated second completion adds no event and does not reopen answered dates, reading after the lost reply: ${pulled}`, async () => {
    const { a, b: first, farm, ewe, items, rows } = await twoPlans(plan(long), plan(short), { onDisk: true });
    let b = first;
    for (const phone of [a, b]) assert.ok((await phone.tick([items[0]])).ok);
    await a.connect();
    await unheard(b, "farm_task_animals", pulled);
    const [opened, ...others] = await rows("sheep_health_records");
    assert.deepEqual(others, []);
    assert.deepEqual(shownReview(opened), { wasDue: null, nowDue: null, wasUntil: long, nowUntil: short });
    assert.equal(opened.withdrawal_until, long);

    // The same request again, from a phone that was stopped in between.
    b = await b.restart();
    assert.ok((await b.waiting()).waiting > 0);
    await b.connect();
    assert.deepEqual(await rows("sheep_health_records"), [opened], "the retry is the same observation: not even the moment of the event moved");

    // The owner sees both plans and answers. The worker's phone then loses the
    // reply to an unrelated second attempt of the very same tick.
    await a.connect();
    const event = await readHealthEntry(a.db, farm, opened.id);
    assert.ok((await correctHealth(a.db, farm, opened.id, { ...event, confirmReview: event.review, nextDueOn: null, withdrawalUntil: short })).ok);
    await a.connect();
    const [answered] = await rows("sheep_health_records");
    assert.deepEqual([answered.next_due_on, answered.withdrawal_until, answered.plan_review], [null, short, null]);
    const replay = await changesFor(
      server,
      userB,
    )({
      table: "farm_task_animals",
      action: "change",
      key: { id: items[0] },
      columns: [],
      values: {},
      check: {
        item: (await rows("farm_task_animals")).find((row) => row.id === items[0]),
        event: { ...opened, id: uuid(), next_due_on: null, withdrawal_until: long, plan_review: null, notes: null },
        generatedId: null,
        observedPlan: { due: null, until: long },
        removed: null,
        removedRevision: null,
      },
    });
    assert.ok(replay.ok, JSON.stringify(replay));
    assert.deepEqual(await rows("sheep_health_records"), [answered], "an answered question is not asked again by the observation it already weighed");
    await inStep(rows, [a, b], ...care);
    for (const phone of [a, b]) {
      assert.deepEqual(await shows(phone, farm, ewe, opened.id), { due: null, until: short, review: null, dec24: null, later: null });
      assert.equal((await phone.entry()).list[0].healthRecordId, opened.id);
    }
  });
}

test("a note typed on the phone that completed first survives the discrepancy it had not heard of", async () => {
  const { a, b, farm, ewe, items, rows, converge } = await twoPlans(plan(long), plan(short));
  for (const phone of [a, b]) assert.ok((await phone.tick([items[0]])).ok);
  await a.connect();
  const id = (await a.entry()).list[0].healthRecordId;
  const mine = await readHealthEntry(a.db, farm, id);
  assert.equal(mine.review, undefined);
  await b.connect();
  assert.ok((await correctHealth(a.db, farm, id, { ...mine, notes: "Left flank" })).ok);
  await converge(...care);
  const [event] = await rows("sheep_health_records");
  assert.deepEqual([event.notes, event.withdrawal_until], ["Left flank", long]);
  assert.deepEqual(shownReview(event), { wasDue: null, nowDue: null, wasUntil: long, nowUntil: short });
  for (const phone of [a, b]) assert.deepEqual((await shows(phone, farm, ewe, id)).dec24, long);
});

// A treatment whose dates are to be checked on both phones: the worker gave it
// under `stale` when the task already said `fresh`.
async function disputed(stale = plan(short, "2026-12-28"), fresh = plan(long, "2027-01-12"), options = {}) {
  const kit = await twoPlans(stale, fresh, options);
  const { b, farm, items, rows, converge } = kit;
  assert.ok((await b.tick([items[0]])).ok);
  await converge(...care);
  const [event] = await rows("sheep_health_records");
  assert.deepEqual(shownReview(event), { wasDue: stale.due, nowDue: fresh.due, wasUntil: stale.until, nowUntil: fresh.until });
  // The person opens the event, sees the dates side by side and confirms a pair.
  const answer = async (phone, choice, notes) => {
    const opened = await readHealthEntry(phone.db, farm, event.id);
    assert.ok(opened.review, "the phone shows what there is to check");
    const entry = { ...opened, ...(notes === undefined ? {} : { notes }), confirmReview: opened.review, nextDueOn: choice.due, withdrawalUntil: choice.until };
    assert.deepEqual(await correctHealth(phone.db, farm, event.id, entry), { ok: true });
  };
  const saved = async () => {
    const [row, ...others] = await rows("sheep_health_records");
    assert.deepEqual(others, []);
    assert.equal(row.id, event.id);
    assert.equal(row.deleted_at, null);
    const link = (await rows("farm_task_animals")).find((item) => item.id === items[0]);
    assert.equal(link.health_record_id, event.id);
    assert.ok(link.done_at);
    return row;
  };
  return { ...kit, event, answer, saved };
}

for (const [label, stale, fresh, first, second] of [
  ["both dates differ", plan(short, "2026-12-28"), plan(long, "2027-01-12"), plan(short, "2026-12-28"), plan(long, "2027-01-12")],
  ["one person clears both dates", plan(short, "2026-12-28"), plan(long, "2027-01-12"), plan(null), plan(long, "2027-01-12")],
  ["one person adds a next care, the other clears the withdrawal", plan(null), plan(long), plan(long, "2027-01-12"), plan(null)],
]) {
  for (const reverse of [false, true]) {
    test(`two answers to one care review, ${label}, B first: ${reverse}`, async () => {
      const { a, b, farm, ewe, event, answer, saved, converge } = await disputed(stale, fresh);
      await answer(a, first);
      await answer(b, second);
      const [early, late] = reverse ? [b, a] : [a, b];
      const [kept, other] = reverse ? [second, first] : [first, second];
      // Before the server has spoken each phone shows what its person confirmed.
      assert.deepEqual([(await shows(a, farm, ewe, event.id)).until, (await shows(b, farm, ewe, event.id)).until], [first.until, second.until]);
      await early.connect();
      let row = await saved();
      assert.deepEqual([row.next_due_on, row.withdrawal_until, row.plan_review], [kept.due, kept.until, null], "the first answer is taken whole");

      await late.connect();
      await converge(...care);
      row = await saved();
      // Never one day of each. Both complete answers wait for a person.
      const choices = { wasDue: kept.due, nowDue: other.due, wasUntil: kept.until, nowUntil: other.until, choices: true };
      const held = [earliest(kept.due, other.due), latest(kept.until, other.until)];
      assert.deepEqual(shownReview(row), choices);
      assert.deepEqual([row.next_due_on, row.withdrawal_until], held);
      for (const phone of [a, b]) {
        assert.deepEqual(await shows(phone, farm, ewe, event.id), { due: held[0], until: held[1], review: choices, dec24: long, later: "review" });
        assert.equal((await phone.entry()).list[0].reviewDates, true);
      }

      // The person whose answer came first sees both and takes the other's dates.
      await answer(early, other);
      await converge(...care);
      row = await saved();
      assert.deepEqual([row.next_due_on, row.withdrawal_until, row.plan_review], [other.due, other.until, null]);
      const hold = other.until !== null && other.until >= dec24 ? other.until : null;
      for (const phone of [a, b]) {
        assert.deepEqual(await shows(phone, farm, ewe, event.id), { due: other.due, until: other.until, review: null, dec24: hold, later: null });
        assert.equal((await phone.entry()).list[0].reviewDates, undefined);
      }
      for (const phone of [a, b, a, b]) await phone.connect();
      assert.deepEqual(await saved(), row, "another sync after the decision changes nothing");
    });
  }
}

for (const reverse of [false, true]) {
  test(`the same answer from two people is one answer, B first: ${reverse}`, async () => {
    const { a, b, farm, ewe, event, answer, saved, converge } = await disputed();
    const same = plan(long, "2026-12-28");
    await answer(a, same);
    await answer(b, same);
    await (reverse ? b : a).connect();
    const row = await saved();
    assert.deepEqual([row.next_due_on, row.withdrawal_until, row.plan_review], [same.due, same.until, null]);
    await (reverse ? a : b).connect();
    await converge(...care);
    assert.deepEqual(await saved(), row);
    for (const phone of [a, b]) assert.deepEqual(await shows(phone, farm, ewe, event.id), { ...same, review: null, dec24: long, later: null });
  });
}

const mine = plan(short, "2026-12-28");
const theirs = plan(long, "2027-01-12");
const bothAnswers = { wasDue: mine.due, nowDue: theirs.due, wasUntil: mine.until, nowUntil: theirs.until, choices: true };
for (const pulled of [false, true]) {
  for (const decided of [false, true]) {
    test(`an accepted answer sent again is not a new answer, reading after the lost reply: ${pulled}, decided before the retry: ${decided}`, async () => {
      const { a: first, b, farm, ewe, event, answer, saved, rows } = await disputed(undefined, undefined, { onDisk: true });
      let a = first;
      await answer(a, mine);
      await answer(b, theirs);
      await unheard(a, "sheep_health_records", pulled);
      let row = await saved();
      assert.deepEqual([row.next_due_on, row.withdrawal_until, row.plan_review], [mine.due, mine.until, null]);
      await b.connect();
      row = await saved();
      assert.deepEqual(shownReview(row), bothAnswers);
      if (decided) {
        // The second person sees both answers and keeps their own dates.
        await answer(b, theirs);
        await b.connect();
        row = await saved();
        assert.deepEqual([row.next_due_on, row.withdrawal_until, row.plan_review], [theirs.due, theirs.until, null]);
      }
      a = await a.restart();
      assert.ok((await a.waiting()).waiting > 0, "the answer still waits after the app was stopped");
      assert.deepEqual((await shows(a, farm, ewe, event.id)).review, null);
      await a.connect();
      assert.deepEqual(await saved(), row, "the retry neither opens a third question nor undoes the decision");
      await inStep(rows, [a, b], ...care);
      assert.deepEqual(await saved(), row);
      const expected = decided
        ? { ...theirs, review: null, dec24: long, later: null }
        : { due: mine.due, until: theirs.until, review: bothAnswers, dec24: long, later: "review" };
      for (const phone of [a, b]) assert.deepEqual(await shows(phone, farm, ewe, event.id), expected);
    });

    test(`a disputed answer sent again does not reopen the decision, reading after the lost reply: ${pulled}, decided before the retry: ${decided}`, async () => {
      const { a, b: first, farm, ewe, event, answer, saved, rows } = await disputed(undefined, undefined, { onDisk: true });
      let b = first;
      await answer(a, mine);
      await answer(b, theirs);
      await a.connect();
      await unheard(b, "sheep_health_records", pulled);
      let row = await saved();
      assert.deepEqual(shownReview(row), bothAnswers);
      await a.connect();
      assert.deepEqual((await shows(a, farm, ewe, event.id)).review, bothAnswers);
      if (decided) {
        await answer(a, mine);
        await a.connect();
        row = await saved();
        assert.deepEqual([row.next_due_on, row.withdrawal_until, row.plan_review], [mine.due, mine.until, null]);
      }
      b = await b.restart();
      assert.ok((await b.waiting()).waiting > 0);
      await b.connect();
      assert.deepEqual(await saved(), row);
      await inStep(rows, [a, b], ...care);
      assert.deepEqual(await saved(), row);
      const expected = decided
        ? { ...mine, review: null, dec24: null, later: null }
        : { due: mine.due, until: theirs.until, review: bothAnswers, dec24: long, later: "review" };
      for (const phone of [a, b]) assert.deepEqual(await shows(phone, farm, ewe, event.id), expected);
    });
  }
}

for (const reverse of [false, true]) {
  test(`a note saved with an answer survives a second answer and the decision, B first: ${reverse}`, async () => {
    const { a, b, event, answer, saved, converge } = await disputed();
    await answer(a, mine, "Vet said 14 days");
    await answer(b, theirs);
    await (reverse ? b : a).connect();
    await (reverse ? a : b).connect();
    await converge(...care);
    let row = await saved();
    assert.equal(row.notes, "Vet said 14 days");
    assert.deepEqual(
      shownReview(row),
      reverse ? { wasDue: theirs.due, nowDue: mine.due, wasUntil: theirs.until, nowUntil: mine.until, choices: true } : bothAnswers,
    );
    await answer(b, mine, "Vet said 14 days. Checked with Awa.");
    // The answer goes alone. What else was typed follows at the next run.
    await b.connect();
    assert.deepEqual(await b.waiting(), { waiting: 1, refused: 0 });
    await converge(...care);
    row = await saved();
    assert.deepEqual(
      [row.id, row.next_due_on, row.withdrawal_until, row.plan_review, row.notes],
      [event.id, mine.due, mine.until, null, "Vet said 14 days. Checked with Awa."],
    );
  });
}

test("an answer that also corrects the day of the event is held against that day, in one request", async () => {
  const { a, b, farm, ewe, event, saved, converge } = await disputed();
  const opened = await readHealthEntry(a.db, farm, event.id);
  // Given five days earlier than noted, and the withdrawal ended before the day that was noted.
  const entry = { ...opened, confirmReview: opened.review, day: "2026-12-10", nextDueOn: null, withdrawalUntil: "2026-12-12" };
  assert.deepEqual(await correctHealth(a.db, farm, event.id, entry), { ok: true });
  await converge(...care);
  const row = await saved();
  assert.deepEqual([row.recorded_on, row.next_due_on, row.withdrawal_until, row.plan_review], ["2026-12-10", null, "2026-12-12", null]);
  for (const phone of [a, b])
    assert.deepEqual(await shows(phone, farm, ewe, event.id), { due: null, until: "2026-12-12", review: null, dec24: null, later: null });
});

test("the first completion sent again after its dates were answered asks nothing", async () => {
  const { a, b, farm, ewe, items, rows, converge } = await twoPlans(plan(short), plan(long));
  assert.ok((await b.tick([items[0]])).ok);
  await loseReply(b, "farm_task_animals");
  const [asked] = await rows("sheep_health_records");
  assert.deepEqual(shownReview(asked), { wasDue: null, nowDue: null, wasUntil: short, nowUntil: long });
  await a.connect();
  const opened = await readHealthEntry(a.db, farm, asked.id);
  assert.deepEqual(await correctHealth(a.db, farm, asked.id, { ...opened, confirmReview: opened.review, nextDueOn: null, withdrawalUntil: short }), {
    ok: true,
  });
  await a.connect();
  const [answered, ...others] = await rows("sheep_health_records");
  assert.deepEqual([answered.withdrawal_until, answered.plan_review, others.length], [short, null, 0]);
  await converge(...care);
  assert.deepEqual(await rows("sheep_health_records"), [answered]);
  for (const phone of [a, b]) assert.deepEqual(await shows(phone, farm, ewe, asked.id), { due: null, until: short, review: null, dec24: null, later: null });
});

// --- A treatment recorded under a checklist that was changed, and an answer sent twice -----------
// What the owner made of the task after the worker's phone had loaded it as a
// treatment with "Care", not to be sold until the later day.
const careTask = (kind, title, until = long) => ({ ...treatment(until, null), health: { kind, title, withdrawalUntil: until, nextDueOn: null } });
for (const [label, changed, now] of [
  ["the health entry taken off the task", { ...treatment(long, null), kind: "general", health: null }, null],
  ["another product", careTask("treatment", "Care Plus"), { kind: "treatment", title: "Care Plus", until: long }],
  ["another kind of care", careTask("deworming", "Care"), { kind: "deworming", title: "Care", until: long }],
  ["another product with a shorter withdrawal", careTask("treatment", "Care Plus", short), { kind: "treatment", title: "Care Plus", until: short }],
]) {
  for (const ownerFirst of [true, false]) {
    test(`a treatment ticked on a checklist the owner has since changed, ${label}, owner first: ${ownerFirst}`, async () => {
      const { a, b, farm, ewe, task, items, rows, converge } = await fixture({ checklist: true });
      assert.ok((await correctTask(a.db, farm, task, treatment(long, null))).ok);
      await converge("farm_tasks");
      assert.ok((await correctTask(a.db, farm, task, changed)).ok);
      await a.connect();
      for (const phone of [a, b]) assert.ok((await phone.tick([items[0]])).ok);
      const [reported] = await readHealth(b.db, farm, ewe);
      assert.deepEqual([reported.kind, reported.title, reported.withdrawalUntil], ["treatment", "Care", long]);
      assert.equal((await readHealth(a.db, farm, ewe)).length, now ? 1 : 0);
      await (ownerFirst ? a : b).connect();
      await (ownerFirst ? b : a).connect();
      await converge(...care);

      // One dose on the server, whoever came first, and it still holds the animal back.
      const [event, ...others] = await rows("sheep_health_records");
      assert.ok(event, "the treatment the worker reported is not gone");
      assert.deepEqual(others, [], "one completion is one dose");
      // The event says what the first report said: the owner's when it came first, never a plan nobody reported.
      const stands = now && ownerFirst ? now : { kind: "treatment", title: "Care" };
      assert.deepEqual(
        [event.kind, event.title, event.recorded_on, event.next_due_on, event.withdrawal_until, event.deleted_at],
        [stands.kind, stands.title, day, null, long, null],
      );
      // What the worker recorded is kept beside what the task says now.
      const disagreement = {
        wasDue: null,
        nowDue: null,
        wasUntil: long,
        nowUntil: now?.until ?? null,
        wasKind: "treatment",
        wasTitle: "Care",
        nowKind: now?.kind ?? null,
        nowTitle: now?.title ?? null,
      };
      assert.deepEqual(shownReview(event), disagreement);
      const link = (await rows("farm_task_animals")).find((row) => row.id === items[0]);
      assert.equal(link.health_record_id, event.id);
      assert.ok(link.done_at);
      for (const phone of [a, b]) {
        const history = await readHealth(phone.db, farm, ewe);
        assert.equal(history.length, 1, "neither phone counts two doses");
        assert.deepEqual([history[0].id, history[0].kind, history[0].title, history[0].refused], [event.id, stands.kind, stands.title, null]);
        assert.deepEqual(await shows(phone, farm, ewe, event.id), {
          due: null,
          until: long,
          review: disagreement,
          dec24: long,
          later: now?.until === long ? null : "review",
        });
        const line = (await phone.entry()).list[0];
        assert.deepEqual([line.healthRecordId, line.reviewDates, Boolean(line.doneAt)], [event.id, true, true]);
      }

      // The owner sees both and confirms what was given: every phone then has exactly that.
      const opened = await readHealthEntry(a.db, farm, event.id);
      const confirmed = { ...opened, confirmReview: opened.review, kind: "treatment", title: "Care", nextDueOn: null, withdrawalUntil: long };
      assert.deepEqual(await correctHealth(a.db, farm, event.id, confirmed), { ok: true });
      await converge(...care);
      const [settled, ...more] = await rows("sheep_health_records");
      assert.deepEqual(
        [settled.id, settled.kind, settled.title, settled.withdrawal_until, settled.plan_review, more.length],
        [event.id, "treatment", "Care", long, null, 0],
      );
      for (const phone of [a, b]) {
        assert.deepEqual(await shows(phone, farm, ewe, event.id), { due: null, until: long, review: null, dec24: long, later: null });
        assert.equal((await readHealth(phone.db, farm, ewe))[0].title, "Care");
      }
    });
  }
}

for (const ownerFirst of [true, false]) {
  test(`two completions under the same checklist are one event with nothing to check, owner first: ${ownerFirst}`, async () => {
    const { a, b, farm, ewe, task, items, rows, converge } = await fixture({ checklist: true });
    assert.ok((await correctTask(a.db, farm, task, treatment(long, null))).ok);
    await converge("farm_tasks");
    for (const phone of [a, b]) assert.ok((await phone.tick([items[0]])).ok);
    await (ownerFirst ? a : b).connect();
    await (ownerFirst ? b : a).connect();
    await converge(...care);
    const [event, ...others] = await rows("sheep_health_records");
    assert.deepEqual([event.kind, event.title, event.withdrawal_until, event.plan_review, others.length], ["treatment", "Care", long, null, 0]);
    for (const phone of [a, b]) assert.deepEqual(await shows(phone, farm, ewe, event.id), { due: null, until: long, review: null, dec24: long, later: null });
  });
}

for (const pulled of [false, true]) {
  for (const restarted of [false, true]) {
    test(`an accepted answer sent again leaves a newer correction of the day alone, reading in between: ${pulled}, restart: ${restarted}`, async () => {
      const { a, b: first, farm, event, saved, rows } = await disputed(undefined, undefined, { onDisk: true });
      let b = first;
      const opened = await readHealthEntry(b.db, farm, event.id);
      const answer = { ...opened, confirmReview: opened.review, day: "2026-12-18", nextDueOn: mine.due, withdrawalUntil: mine.until };
      assert.deepEqual(await correctHealth(b.db, farm, event.id, answer), { ok: true });
      await loseReply(b, "sheep_health_records");
      let row = await saved();
      assert.deepEqual([row.recorded_on, row.next_due_on, row.withdrawal_until, row.plan_review], ["2026-12-18", mine.due, mine.until, null]);

      // The owner sees the 18th, knows it was the 17th, and corrects it.
      await a.connect();
      const seen = await readHealthEntry(a.db, farm, event.id);
      assert.deepEqual([seen.day, seen.review], ["2026-12-18", undefined]);
      assert.deepEqual(await correctHealth(a.db, farm, event.id, { ...seen, day: "2026-12-17" }), { ok: true });
      await a.connect();
      row = await saved();
      assert.equal(row.recorded_on, "2026-12-17");

      if (pulled) {
        // The worker's phone reads the server while its answer still cannot be sent.
        const reading = await b.sync(async (request) => (request.table === "sheep_health_records" ? { ok: false, error: "unknown" } : b.send(request)));
        assert.deepEqual(reading, { ok: false, error: "unknown" });
      }
      if (restarted) b = await b.restart();
      assert.ok((await b.waiting()).waiting > 0);
      await b.connect();
      assert.deepEqual(await saved(), row, "the answer the server already took writes nothing, not even the day");
      await inStep(rows, [a, b], ...care);
      assert.deepEqual(await saved(), row);
      for (const phone of [a, b]) {
        const shown = await readHealthEntry(phone.db, farm, event.id);
        assert.deepEqual([shown.day, shown.nextDueOn, shown.withdrawalUntil, shown.review], ["2026-12-17", mine.due, mine.until, undefined]);
      }

      // A correction the worker makes now, having read the 17th, is a new one.
      const known = await readHealthEntry(b.db, farm, event.id);
      assert.deepEqual(await correctHealth(b.db, farm, event.id, { ...known, day: "2026-12-16" }), { ok: true });
      await inStep(rows, [a, b], ...care);
      assert.equal((await saved()).recorded_on, "2026-12-16");
      for (const phone of [a, b]) assert.equal((await readHealthEntry(phone.db, farm, event.id)).day, "2026-12-16");
    });
  }
}

const offTheTask = { ...treatment(long, null), kind: "general", health: null };
for (const [label, changed, now] of [
  ["the health entry taken off the task", offTheTask, null],
  ["another product", careTask("treatment", "Care Plus"), { kind: "treatment", title: "Care Plus" }],
]) {
  for (const pulled of [false, true]) {
    test(`a late report sent again adds no dose and does not reopen what was checked, ${label}, reading after the lost reply: ${pulled}`, async () => {
      const { a, b: first, farm, ewe, task, items, rows, converge } = await fixture({ checklist: true, onDisk: true });
      let b = first;
      assert.ok((await correctTask(a.db, farm, task, treatment(long, null))).ok);
      await converge("farm_tasks");
      assert.ok((await correctTask(a.db, farm, task, changed)).ok);
      await a.connect();
      for (const phone of [a, b]) assert.ok((await phone.tick([items[0]])).ok);
      await a.connect();
      await unheard(b, "farm_task_animals", pulled);
      const [asked, ...others] = await rows("sheep_health_records");
      assert.deepEqual(others, []);
      assert.deepEqual([asked.withdrawal_until, shownReview(asked).wasTitle, shownReview(asked).nowTitle], [long, "Care", now?.title ?? null]);

      b = await b.restart();
      assert.ok((await b.waiting()).waiting > 0);
      await b.connect();
      assert.deepEqual(await rows("sheep_health_records"), [asked], "the same report again: one dose, and not even its moment moved");

      // The owner checks it and confirms what the task says now, or what was given when it says nothing.
      await a.connect();
      const opened = await readHealthEntry(a.db, farm, asked.id);
      assert.deepEqual(await correctHealth(a.db, farm, asked.id, { ...opened, confirmReview: opened.review }), { ok: true });
      await a.connect();
      const [answered, ...none] = await rows("sheep_health_records");
      assert.deepEqual(
        [answered.kind, answered.title, answered.withdrawal_until, answered.plan_review, none.length],
        [now?.kind ?? "treatment", now?.title ?? "Care", long, null, 0],
      );
      const again = await changesFor(
        server,
        userB,
      )({
        table: "farm_task_animals",
        action: "change",
        key: { id: items[0] },
        columns: [],
        values: {},
        check: {
          item: (await rows("farm_task_animals")).find((row) => row.id === items[0]),
          event: { ...asked, id: uuid(), kind: "treatment", title: "Care", next_due_on: null, withdrawal_until: long, plan_review: null, notes: null },
          generatedId: null,
          observedPlan: { due: null, until: long },
          removed: null,
          removedRevision: null,
        },
      });
      assert.ok(again.ok, JSON.stringify(again));
      assert.deepEqual(await rows("sheep_health_records"), [answered], "a report the decision already weighed asks nothing again");
      await inStep(rows, [a, b], ...care);
      for (const phone of [a, b]) {
        assert.equal((await readHealth(phone.db, farm, ewe)).length, 1);
        assert.deepEqual(await shows(phone, farm, ewe, asked.id), { due: null, until: long, review: null, dec24: long, later: null });
      }
    });
  }
}

test("a late report can be undone from its checklist like any tick, and that is a person's decision", async () => {
  const { a, b, farm, ewe, task, items, rows, converge } = await fixture({ checklist: true });
  assert.ok((await correctTask(a.db, farm, task, treatment(long, null))).ok);
  await converge("farm_tasks");
  assert.ok((await correctTask(a.db, farm, task, offTheTask)).ok);
  await a.connect();
  for (const phone of [a, b]) assert.ok((await phone.tick([items[0]])).ok);
  await converge(...care);
  const [event] = await rows("sheep_health_records");
  assert.deepEqual(await removeHealth(a.db, farm, event.id), { ok: false, error: "checklist" });
  assert.ok((await untickAnimal(a.db, farm, items[0])).ok);
  await converge(...care);
  const [retired, ...others] = await rows("sheep_health_records");
  assert.deepEqual([retired.id, Boolean(retired.deleted_at), others.length], [event.id, true, 0]);
  for (const phone of [a, b]) {
    assert.deepEqual(await readHealth(phone.db, farm, ewe), []);
    assert.equal((await phone.entry()).list[0].doneAt, null);
    assert.equal((await readHealthFlags(phone.db, farm, dec24))[ewe], undefined);
  }
});

for (const reverse of [false, true]) {
  test(`two answers that agree on the dates and not on the day are both kept, B first: ${reverse}`, async () => {
    const { a, b, farm, ewe, event, saved, converge } = await disputed();
    const confirm = async (phone, dayGiven, choice = theirs) => {
      const opened = await readHealthEntry(phone.db, farm, event.id);
      const entry = { ...opened, confirmReview: opened.review, day: dayGiven, nextDueOn: choice.due, withdrawalUntil: choice.until };
      assert.deepEqual(await correctHealth(phone.db, farm, event.id, entry), { ok: true });
    };
    await confirm(a, "2026-12-14");
    await confirm(b, day);
    const [early, late] = reverse ? [b, a] : [a, b];
    const [kept, other] = reverse ? [day, "2026-12-14"] : ["2026-12-14", day];
    await early.connect();
    let row = await saved();
    assert.deepEqual([row.recorded_on, row.next_due_on, row.withdrawal_until, row.plan_review], [kept, theirs.due, theirs.until, null]);
    await late.connect();
    await converge(...care);
    row = await saved();
    const days = { wasDue: theirs.due, nowDue: theirs.due, wasUntil: theirs.until, nowUntil: theirs.until, wasDay: kept, nowDay: other, choices: true };
    assert.deepEqual([row.recorded_on, shownReview(row)], [kept, days]);
    for (const phone of [a, b]) {
      const shown = await readHealthEntry(phone.db, farm, event.id);
      assert.deepEqual([shown.day, shown.review], [kept, days]);
      assert.equal((await phone.entry()).list[0].reviewDates, true);
    }
    // Whoever sees both days decides. That day is then the one on every phone.
    await confirm(early, other);
    await converge(...care);
    row = await saved();
    assert.deepEqual([row.recorded_on, row.next_due_on, row.withdrawal_until, row.plan_review], [other, theirs.due, theirs.until, null]);
    for (const phone of [a, b]) {
      assert.equal((await readHealthEntry(phone.db, farm, event.id)).day, other);
      assert.deepEqual((await shows(phone, farm, ewe, event.id)).review, null);
    }
  });

  test(`two answers that name different care are both kept whole, B first: ${reverse}`, async () => {
    const { a, b, farm, event, saved, converge } = await disputed();
    const confirm = async (phone, kind, title) => {
      const opened = await readHealthEntry(phone.db, farm, event.id);
      const entry = { ...opened, confirmReview: opened.review, kind, title, nextDueOn: theirs.due, withdrawalUntil: theirs.until };
      assert.deepEqual(await correctHealth(phone.db, farm, event.id, entry), { ok: true });
    };
    await confirm(a, "treatment", "Care");
    await confirm(b, "deworming", "Care forte");
    const [early, late] = reverse ? [b, a] : [a, b];
    const sides = [
      ["treatment", "Care"],
      ["deworming", "Care forte"],
    ];
    const [kept, other] = reverse ? [sides[1], sides[0]] : sides;
    await early.connect();
    await late.connect();
    await converge(...care);
    let row = await saved();
    // Never the kind of one answer with the product of the other.
    assert.deepEqual([row.kind, row.title], kept);
    assert.deepEqual(shownReview(row), {
      wasDue: theirs.due,
      nowDue: theirs.due,
      wasUntil: theirs.until,
      nowUntil: theirs.until,
      wasKind: kept[0],
      wasTitle: kept[1],
      nowKind: other[0],
      nowTitle: other[1],
      choices: true,
    });
    for (const phone of [a, b]) {
      const shown = await readHealthEntry(phone.db, farm, event.id);
      assert.deepEqual([shown.kind, shown.title, shown.review?.nowTitle], [...kept, other[1]]);
    }
    await confirm(late, ...other);
    await converge(...care);
    row = await saved();
    assert.deepEqual([row.kind, row.title, row.plan_review], [...other, null]);
  });
}

// --- What was reported is not what was planned, and one tick reported on two days ---------------
// The count of care due that the server's daily job would send for a farm: asked
// of the same function, under the role of the job. Nothing is sent anywhere.
async function careDueOnServer(registration) {
  const answer = await asRole(server, "service_role", null, () =>
    server.query("select care from public.daily_reminders() where registration=$1", [registration]),
  );
  assert.ok(answer.ok, answer.error);
  return Number(answer.result.rows[0]?.care ?? 0);
}
async function registerForReminders(farm) {
  const added = await asRole(server, "authenticated", userA, () =>
    server.query("insert into public.push_tokens(user_id,farm_id,device_id,token,platform) values($1,$2,'fixture','sample','android') returning id", [
      userA,
      farm,
    ]),
  );
  assert.ok(added.ok, added.error);
  return added.result.rows[0].id;
}
// The reminders of the Tasks tab about health, as "product, day, animals".
const healthReminders = async (phone, farm, today) => {
  const board = await readBoard(phone.db, farm, today);
  return [...board.late, ...board.today, ...board.week, ...board.upcoming]
    .filter((item) => item.source === "health")
    .map((item) => [item.title, item.day, item.animals.map((animal) => animal.id)]);
};
const vaccineTask = (title, today) => ({
  title: "Vaccinate",
  dueOn: today,
  species: "sheep",
  notes: null,
  kind: "health",
  health: { kind: "vaccination", title, withdrawalUntil: null, nextDueOn: null },
});

for (const confirmed of ["Vaccine A", "Vaccine B"]) {
  test(`a vaccine the task plans and nobody gave keeps its reminder beside the one that was reported; then ${confirmed} is confirmed`, async () => {
    // The server's job counts from its own day: the dates here are around the real today.
    const now = dayOf(new Date());
    const dueB = dayAfter(now, 1);
    const { a, b, farm, ewe, task, items, rows, converge } = await fixture({ checklist: true });
    const earlier = await addHealthRecord(server, userA, farm, ewe, { title: "Vaccine B", recorded_on: dayAfter(now, -200), next_due_on: dueB });
    assert.ok((await correctTask(a.db, farm, task, vaccineTask("Vaccine A", now))).ok);
    await converge("farm_tasks", "sheep_health_records");
    const registration = await registerForReminders(farm);
    assert.equal(await careDueOnServer(registration), 1);
    for (const phone of [a, b]) assert.deepEqual(await healthReminders(phone, farm, now), [["Vaccine B", dueB, [ewe]]]);

    // The owner makes it a task for B and does not tick it. The worker gives A, as their phone says.
    assert.ok((await correctTask(a.db, farm, task, vaccineTask("Vaccine B", now))).ok);
    await a.connect();
    assert.ok((await tickAnimals(b.db, { farmId: farm, userId: userB, taskId: task, rowIds: [items[0]], today: now, newId: uuid })).ok);
    await converge(...care);

    const given = (await rows("sheep_health_records")).filter((row) => row.id !== earlier);
    assert.equal(given.length, 1);
    const [event] = given;
    assert.deepEqual([event.kind, event.title, event.recorded_on, event.deleted_at], ["vaccination", "Vaccine A", now, null], "the event is what was reported");
    const sides = shownReview(event);
    assert.deepEqual([sides.wasKind, sides.wasTitle, sides.nowKind, sides.nowTitle], ["vaccination", "Vaccine A", "vaccination", "Vaccine B"]);
    assert.equal((await rows("sheep_health_records")).find((row) => row.id === earlier).next_due_on, dueB);
    assert.equal(await careDueOnServer(registration), 1, "what the task plans was not given: B is still due on the server");
    const shown = async (phone) => {
      const history = await readHealth(phone.db, farm, ewe);
      const due = nextDueOf(history, now);
      return {
        history: history.map((record) => [record.title, record.review ? [record.review.wasTitle, record.review.nowTitle] : null]).sort(),
        due: due ? [due.record.title, due.day] : null,
        flag: (await readHealthFlags(phone.db, farm, now))[ewe] ?? null,
        board: await healthReminders(phone, farm, now),
      };
    };
    for (const phone of [a, b]) {
      assert.deepEqual(await shown(phone), {
        // Both products are on the health card: the one reported, with the one the task plans beside it.
        history: [
          ["Vaccine A", ["Vaccine A", "Vaccine B"]],
          ["Vaccine B", null],
        ],
        due: ["Vaccine B", dueB],
        flag: { kind: "due", care: "vaccination", day: dueB, daysLeft: 1 },
        board: [["Vaccine B", dueB, [ewe]]],
      });
      assert.deepEqual(await phone.waiting(), clear);
    }

    const opened = await readHealthEntry(a.db, farm, event.id);
    const later = dayAfter(now, 180);
    const answer = confirmed === "Vaccine A" ? { title: "Vaccine A", nextDueOn: null } : { title: "Vaccine B", nextDueOn: later };
    assert.deepEqual(await correctHealth(a.db, farm, event.id, { ...opened, confirmReview: opened.review, kind: "vaccination", ...answer }), { ok: true });
    await converge(...care);
    const [settled] = (await rows("sheep_health_records")).filter((row) => row.id === event.id);
    assert.deepEqual([settled.title, settled.next_due_on, settled.plan_review], [answer.title, answer.nextDueOn, null]);
    if (confirmed === "Vaccine A") {
      // A was given. B was not: it is due as before, everywhere.
      assert.equal(await careDueOnServer(registration), 1);
      for (const phone of [a, b]) {
        const after = await shown(phone);
        assert.deepEqual([after.due, after.flag?.day, after.board], [["Vaccine B", dueB], dueB, [["Vaccine B", dueB, [ewe]]]]);
      }
    } else {
      // B was given after all: its reminder moves to the next one, as for any vaccination.
      assert.equal(await careDueOnServer(registration), 0);
      for (const phone of [a, b]) {
        const after = await shown(phone);
        assert.deepEqual([after.due, after.flag, after.board], [["Vaccine B", later], null, [["Vaccine B", later, [ewe]]]]);
      }
    }
  });
}

for (const ownerFirst of [true, false]) {
  test(`two people report different vaccines for one tick: no reminder is settled until someone decides, owner first: ${ownerFirst}`, async () => {
    const now = dayOf(new Date());
    const dueB = dayAfter(now, 1);
    const { a, b, farm, ewe, task, items, rows, converge } = await fixture({ checklist: true });
    const earlier = await addHealthRecord(server, userA, farm, ewe, { title: "Vaccine B", recorded_on: dayAfter(now, -200), next_due_on: dueB });
    assert.ok((await correctTask(a.db, farm, task, vaccineTask("Vaccine A", now))).ok);
    await converge("farm_tasks", "sheep_health_records");
    const registration = await registerForReminders(farm);
    assert.ok((await correctTask(a.db, farm, task, vaccineTask("Vaccine B", now))).ok);
    await a.connect();
    const tick = (phone) => tickAnimals(phone.db, { farmId: farm, userId: phone.user, taskId: task, rowIds: [items[0]], today: now, newId: uuid });
    for (const phone of [a, b]) assert.ok((await tick(phone)).ok);
    await (ownerFirst ? a : b).connect();
    await (ownerFirst ? b : a).connect();
    await converge(...care);

    const given = (await rows("sheep_health_records")).filter((row) => row.id !== earlier);
    assert.equal(given.length, 1, "one tick is one event, whatever two people say was given");
    const [event] = given;
    assert.equal(event.title, ownerFirst ? "Vaccine B" : "Vaccine A", "it says what the first report said");
    const sides = shownReview(event);
    assert.deepEqual([sides.wasTitle, sides.nowTitle], ["Vaccine A", "Vaccine B"], "and both products are kept for a person");
    // Whoever came first, B is not counted as given while two people disagree.
    assert.equal(await careDueOnServer(registration), 1);
    for (const phone of [a, b]) {
      assert.equal((await readHealth(phone.db, farm, ewe)).length, 2);
      assert.deepEqual((await readHealthFlags(phone.db, farm, now))[ewe], { kind: "due", care: "vaccination", day: dueB, daysLeft: 1 });
      assert.deepEqual(await healthReminders(phone, farm, now), [["Vaccine B", dueB, [ewe]]]);
    }
    const opened = await readHealthEntry(b.db, farm, event.id);
    const later = dayAfter(now, 180);
    assert.deepEqual(
      await correctHealth(b.db, farm, event.id, { ...opened, confirmReview: opened.review, kind: "vaccination", title: "Vaccine B", nextDueOn: later }),
      {
        ok: true,
      },
    );
    await converge(...care);
    assert.equal(await careDueOnServer(registration), 0);
    for (const phone of [a, b]) assert.deepEqual(await healthReminders(phone, farm, now), [["Vaccine B", later, [ewe]]]);
  });
}

const firstDay = "2026-12-18";
const nextDay = "2026-12-19";
// Both phones have the same treatment checklist. Each ticks on the day it says.
async function tickedOnTwoDays(ownerDay, workerDay, options = {}) {
  const kit = await fixture({ checklist: true, ...options });
  const { a, b, farm, task, items, converge } = kit;
  assert.ok((await correctTask(a.db, farm, task, treatment(long, null))).ok);
  await converge("farm_tasks");
  const tick = (phone, today) => tickAnimals(phone.db, { farmId: farm, userId: phone.user, taskId: task, rowIds: [items[0]], today, newId: uuid });
  assert.ok((await tick(a, ownerDay)).ok);
  assert.ok((await tick(b, workerDay)).ok);
  return kit;
}

for (const laterFirst of [false, true]) {
  test(`one tick reported on two different days keeps both days for a person to choose, later day first: ${laterFirst}`, async () => {
    const { a, b, farm, ewe, items, rows, converge } = await tickedOnTwoDays(firstDay, nextDay);
    await (laterFirst ? b : a).connect();
    await (laterFirst ? a : b).connect();
    await converge(...care);
    const [stands, other] = laterFirst ? [nextDay, firstDay] : [firstDay, nextDay];
    const [event, ...others] = await rows("sheep_health_records");
    assert.deepEqual(others, [], "one item, one event: the second report is not a second dose");
    const bothDays = { wasDue: null, nowDue: null, wasUntil: long, nowUntil: long, wasDay: other, nowDay: stands };
    assert.deepEqual([event.recorded_on, event.withdrawal_until, shownReview(event)], [stands, long, bothDays]);
    const link = (await rows("farm_task_animals")).find((row) => row.id === items[0]);
    assert.deepEqual([link.health_record_id, Boolean(link.done_at)], [event.id, true]);
    for (const phone of [a, b]) {
      const history = await readHealth(phone.db, farm, ewe);
      assert.deepEqual(
        history.map((record) => [record.id, record.day, record.review, record.refused]),
        [[event.id, stands, bothDays, null]],
      );
      assert.equal((await phone.entry()).list[0].reviewDates, true);
      assert.deepEqual((await readHealthFlags(phone.db, farm, dec24))[ewe], { kind: "withdrawal", until: long });
    }
    // Someone who sees both days chooses the other one. Every phone then has that day.
    const opened = await readHealthEntry(a.db, farm, event.id);
    assert.deepEqual(await correctHealth(a.db, farm, event.id, { ...opened, confirmReview: opened.review, day: other }), { ok: true });
    await converge(...care);
    const [settled, ...more] = await rows("sheep_health_records");
    assert.deepEqual([settled.id, settled.recorded_on, settled.plan_review, more.length], [event.id, other, null, 0]);
    for (const phone of [a, b]) {
      const shown = await readHealthEntry(phone.db, farm, event.id);
      assert.deepEqual([shown.day, shown.review], [other, undefined]);
    }
    for (const phone of [a, b, a, b]) await phone.connect();
    assert.deepEqual(await rows("sheep_health_records"), [settled]);
  });

  test(`two reports of one tick on the same day are one event with nothing to check, worker first: ${laterFirst}`, async () => {
    const { a, b, farm, ewe, rows, converge } = await tickedOnTwoDays(firstDay, firstDay);
    await (laterFirst ? b : a).connect();
    await (laterFirst ? a : b).connect();
    await converge(...care);
    const [event, ...others] = await rows("sheep_health_records");
    assert.deepEqual([event.recorded_on, event.plan_review, others.length], [firstDay, null, 0]);
    for (const phone of [a, b]) {
      assert.equal((await readHealth(phone.db, farm, ewe)).length, 1);
      assert.equal((await phone.entry()).list[0].reviewDates, undefined);
    }
  });
}

for (const pulled of [false, true]) {
  test(`a report of another day sent again adds nothing and does not reopen the choice, reading after the lost reply: ${pulled}`, async () => {
    const { a, b: first, farm, ewe, items, rows } = await tickedOnTwoDays(firstDay, nextDay, { onDisk: true });
    let b = first;
    await a.connect();
    await unheard(b, "farm_task_animals", pulled);
    const [asked, ...others] = await rows("sheep_health_records");
    assert.deepEqual(others, []);
    assert.deepEqual([asked.recorded_on, shownReview(asked).wasDay, shownReview(asked).nowDay], [firstDay, nextDay, firstDay]);

    b = await b.restart();
    assert.ok((await b.waiting()).waiting > 0);
    await b.connect();
    assert.deepEqual(await rows("sheep_health_records"), [asked], "the same report again: not a third side, not even a new moment");

    await a.connect();
    const opened = await readHealthEntry(a.db, farm, asked.id);
    assert.deepEqual(opened.review?.wasDay, nextDay);
    assert.deepEqual(await correctHealth(a.db, farm, asked.id, { ...opened, confirmReview: opened.review, day: nextDay }), { ok: true });
    await a.connect();
    const [chosen] = await rows("sheep_health_records");
    assert.deepEqual([chosen.recorded_on, chosen.plan_review], [nextDay, null]);
    for (const [reported, by] of [
      [nextDay, userB],
      [firstDay, userA],
    ]) {
      const again = await changesFor(
        server,
        by,
      )({
        table: "farm_task_animals",
        action: "change",
        key: { id: items[0] },
        columns: [],
        values: {},
        check: {
          item: (await rows("farm_task_animals")).find((row) => row.id === items[0]),
          event: { ...asked, id: uuid(), recorded_on: reported, plan_review: null, notes: null },
          generatedId: null,
          observedPlan: { due: null, until: long },
          removed: null,
          removedRevision: null,
        },
      });
      assert.ok(again.ok, JSON.stringify(again));
    }
    assert.deepEqual(await rows("sheep_health_records"), [chosen], "both days were weighed by the choice: neither report asks again");
    await inStep(rows, [a, b], ...care);
    for (const phone of [a, b]) {
      const history = await readHealth(phone.db, farm, ewe);
      assert.deepEqual(
        history.map((record) => [record.day, record.review, record.refused]),
        [[nextDay, undefined, null]],
      );
    }
  });
}

// --- One person's care decision never takes another's place unseen ------------------------------
// An event both phones have, entered by hand on the farm.
async function sharedCare(values = {}, options = {}) {
  const kit = await fixture({ checklist: true, ...options });
  const { farm, ewe, rows, converge } = kit;
  const id = await addHealthRecord(server, userA, farm, ewe, { kind: "treatment", title: "Care", recorded_on: day, withdrawal_until: short, ...values });
  await converge(...care);
  const correct = async (phone, values) => {
    const opened = (await readHealth(phone.db, farm, ewe)).find((record) => record.id === id);
    return correctHealth(phone.db, farm, id, { ...opened, ...values });
  };
  const stored = async () => (await rows("sheep_health_records")).find((row) => row.id === id);
  // Until when the flock list and the profile of a phone hold the animal back. They always agree.
  const held = async (phone, today = dec24) => {
    const flag = (await readHealthFlags(phone.db, farm, today))[ewe];
    const profile = withdrawalOf(await readHealth(phone.db, farm, ewe), today);
    assert.equal(flag?.kind === "withdrawal" ? flag.until : null, profile?.until ?? null, "the list and the profile say the same");
    return profile?.until ?? null;
  };
  const listed = async (phone) => (await readHealth(phone.db, farm, ewe)).find((record) => record.id === id);
  return { ...kit, id, correct, stored, held, listed };
}
// Everything the rest of the farm has, once both phones have nothing left to say.
const refusedOne = { waiting: 0, refused: 1 };
const shorter = "2026-12-20";

// A person at the phone while its sync is between the push and the reading.
async function betweenPushAndPull(phone, during) {
  let entered = false;
  const pages = pagesFor(server, phone.user);
  const fetchPage = async (request) => {
    if (!entered) {
      entered = true;
      await during();
    }
    return pages(request);
  };
  assert.deepEqual(await syncAccount(phone.db, { sendChange: phone.send, fetchPage }, phone.user), { ok: true });
  assert.ok(entered);
}

for (const choice of ["the farm's version", "this phone's version"]) {
  test(`a refused correction never hides the farm's withdrawal; then ${choice} is chosen`, async () => {
    const { a, b: first, id, correct, stored, held, listed, rows } = await sharedCare({}, { onDisk: true });
    let b = first;
    assert.ok((await correct(a, { withdrawalUntil: long })).ok);
    assert.ok((await correct(b, { withdrawalUntil: shorter })).ok);
    await a.connect();
    await b.connect();
    assert.deepEqual(await b.waiting(), refusedOne);
    assert.equal((await stored()).withdrawal_until, long);
    assert.equal(await held(a), long);
    assert.equal(await held(b), long, "the phone whose correction was refused still holds the animal back");
    b = await b.restart();
    assert.equal(await held(b), long);
    for (const phone of [b, a, b]) await phone.connect();
    assert.equal((await stored()).withdrawal_until, long, "syncing again decides nothing");
    // Both versions are on the phone, for the person who decides.
    const record = await listed(b);
    assert.equal(record.withdrawalUntil, shorter);
    assert.equal(record.accepted?.withdrawalUntil, long);
    if (choice === "the farm's version") {
      assert.ok(await undoHealthChange(b.db, id));
    } else {
      // Nothing retyped: saving the form as it stands is the decision.
      assert.ok((await correct(b, {})).ok);
      assert.deepEqual(await b.waiting(), { waiting: 1, refused: 0 });
    }
    await inStep(rows, [a, b], "sheep_health_records");
    const until = choice === "the farm's version" ? long : shorter;
    assert.equal((await stored()).withdrawal_until, until);
    for (const phone of [a, b]) assert.equal(await held(phone), until === long ? long : null);
  });
}

test("a refused correction that is the more careful one holds the animal back on its own phone", async () => {
  const { a, b, correct, stored, held } = await sharedCare();
  assert.ok((await correct(a, { withdrawalUntil: shorter })).ok);
  assert.ok((await correct(b, { withdrawalUntil: long })).ok);
  await a.connect();
  await b.connect();
  assert.deepEqual(await b.waiting(), refusedOne);
  assert.equal((await stored()).withdrawal_until, shorter);
  assert.equal(await held(b), long);
});

test("a refused correction does not settle or move a reminder of the farm", async () => {
  const { a, b, farm, correct, stored } = await sharedCare({ kind: "vaccination", title: "PPR", withdrawal_until: null, next_due_on: short });
  assert.ok((await correct(a, { nextDueOn: "2026-12-21" })).ok);
  assert.ok((await correct(b, { nextDueOn: null })).ok);
  await a.connect();
  await b.connect();
  assert.deepEqual(await b.waiting(), refusedOne);
  assert.equal((await stored()).next_due_on, "2026-12-21");
  assert.deepEqual(await healthReminders(b, farm, day), await healthReminders(a, farm, day));
  assert.equal((await healthReminders(b, farm, day))[0]?.[1], "2026-12-21");
});

test("a correction typed between the push and the pull does not replace a withdrawal nobody on that phone saw", async () => {
  const { a, b, correct, stored, held, rows } = await sharedCare();
  assert.ok((await correct(a, { withdrawalUntil: long })).ok);
  await a.connect();
  await betweenPushAndPull(b, async () => assert.ok((await correct(b, { withdrawalUntil: shorter })).ok));
  assert.deepEqual(await b.waiting(), refusedOne);
  for (const phone of [b, a, b]) await phone.connect();
  assert.equal((await stored()).withdrawal_until, long);
  assert.equal(await held(b), long);
  assert.ok((await correct(b, { withdrawalUntil: long })).ok);
  await inStep(rows, [a, b], "sheep_health_records");
});

test("a note typed between the push and the pull is not a competing decision", async () => {
  const { a, b, correct, stored, held, rows } = await sharedCare();
  assert.ok((await correct(a, { withdrawalUntil: long })).ok);
  await a.connect();
  await betweenPushAndPull(b, async () => assert.ok((await correct(b, { notes: "Batch 7" })).ok));
  await inStep(rows, [a, b], "sheep_health_records");
  assert.deepEqual([(await stored()).withdrawal_until, (await stored()).notes], [long, "Batch 7"]);
  assert.equal(await held(b), long);
});

test("a correction typed while a note is on its way does not replace care that came back with the reply", async () => {
  const { a, b, correct, stored, held } = await sharedCare();
  assert.ok((await correct(a, { withdrawalUntil: long })).ok);
  await a.connect();
  assert.ok((await correct(b, { notes: "Batch 7" })).ok);
  let typed = false;
  const sent = await b.sync(async (request) => {
    const answer = await b.send(request);
    if (request.table === "sheep_health_records" && answer.ok && answer.rows.length === 1 && request.action === "change" && !typed) {
      typed = true;
      assert.ok((await correct(b, { title: "Care Plus" })).ok);
    }
    return answer;
  });
  assert.deepEqual([sent, typed], [{ ok: true }, true]);
  for (const phone of [b, a, b]) await phone.connect();
  assert.deepEqual(await b.waiting(), refusedOne);
  assert.deepEqual([(await stored()).title, (await stored()).withdrawal_until, (await stored()).notes], ["Care", long, "Batch 7"]);
  assert.equal(await held(b), long);
});

test("a second correction typed while the first is being refused is refused with it", async () => {
  const { a, b, correct, stored, held } = await sharedCare();
  assert.ok((await correct(a, { withdrawalUntil: long })).ok);
  await a.connect();
  assert.ok((await correct(b, { withdrawalUntil: shorter })).ok);
  await b.sync(async (request) => {
    const answer = await b.send(request);
    if (request.table === "sheep_health_records" && request.action === "read") assert.ok((await correct(b, { withdrawalUntil: "2026-12-21" })).ok);
    return answer;
  });
  for (const phone of [b, a, b]) await phone.connect();
  assert.deepEqual(await b.waiting(), refusedOne);
  assert.equal((await stored()).withdrawal_until, long);
  assert.equal(await held(b), long);
});

for (const removedFirst of [false, true]) {
  for (const keep of [false, true]) {
    test(`removing an event and extending its withdrawal wait for a person, removal first: ${removedFirst}, extension kept: ${keep}`, async () => {
      const { a, b, id, farm, correct, stored, held, listed, rows } = await sharedCare();
      assert.ok((await correct(a, { withdrawalUntil: long })).ok);
      assert.ok((await removeHealth(b.db, farm, id)).ok);
      await (removedFirst ? b : a).connect();
      await (removedFirst ? a : b).connect();
      const [winner, other] = removedFirst ? [b, a] : [a, b];
      assert.deepEqual([await winner.waiting(), await other.waiting()], [clear, refusedOne]);
      assert.equal(Boolean((await stored()).deleted_at), removedFirst);
      // Whoever was refused still sees the animal held back and what the farm says now.
      assert.equal(await held(other), long);
      const accepted = (await listed(other)).accepted;
      assert.equal(removedFirst ? accepted : accepted?.withdrawalUntil, removedFirst ? "removed" : long);
      for (const phone of [other, winner, other]) await phone.connect();
      assert.equal(Boolean((await stored()).deleted_at), removedFirst, "syncing again decides nothing");

      if (removedFirst && keep) assert.ok((await correct(a, {})).ok);
      else if (removedFirst || keep) assert.ok(await undoHealthChange(other.db, id));
      else {
        // The farm's version again, then the removal, by someone who has now seen the extension.
        assert.ok(await undoHealthChange(b.db, id));
        assert.ok((await removeHealth(b.db, farm, id)).ok);
      }
      await inStep(rows, [a, b], "sheep_health_records");
      assert.equal(Boolean((await stored()).deleted_at), !keep);
      if (keep) assert.equal((await stored()).withdrawal_until, long);
      for (const phone of [a, b]) assert.equal(await held(phone), keep ? long : null);
    });
  }

  test(`a note and a removal do not merge into a note on nothing, removal first: ${removedFirst}`, async () => {
    const { a, b, id, farm, correct, stored, rows } = await sharedCare();
    assert.ok((await correct(a, { notes: "Batch 7" })).ok);
    assert.ok((await removeHealth(b.db, farm, id)).ok);
    await (removedFirst ? b : a).connect();
    await (removedFirst ? a : b).connect();
    if (removedFirst) {
      assert.deepEqual(await a.waiting(), refusedOne);
      assert.ok(await undoHealthChange(a.db, id));
    }
    // A removal is of the care: a note about it is no reason to keep it.
    await inStep(rows, [a, b], "sheep_health_records");
    assert.ok((await stored()).deleted_at);
  });
}

test("two people who remove the same event agree", async () => {
  const { a, b, id, farm, stored, rows } = await sharedCare();
  for (const phone of [a, b]) assert.ok((await removeHealth(phone.db, farm, id)).ok);
  await a.connect();
  await b.connect();
  await inStep(rows, [a, b], "sheep_health_records");
  assert.ok((await stored()).deleted_at);
});

test("a removal whose reply was lost is not a conflict, and does not undo a later restoration", async () => {
  const { a, b, id, farm, correct, stored, rows } = await sharedCare();
  assert.ok((await removeHealth(b.db, farm, id)).ok);
  await loseReply(b, "sheep_health_records");
  await b.connect();
  assert.deepEqual(await b.waiting(), clear);
  // The other phone had extended it meanwhile and, seeing both, keeps the event.
  assert.ok((await correct(a, { withdrawalUntil: long })).ok);
  await a.connect();
  assert.deepEqual(await a.waiting(), refusedOne);
  assert.ok((await correct(a, {})).ok);
  await inStep(rows, [a, b], "sheep_health_records");
  assert.deepEqual([(await stored()).deleted_at, (await stored()).withdrawal_until], [null, long]);
});

for (const extendedFirst of [true, false]) {
  test(`unticking an animal whose event someone extended waits for a person, extension first: ${extendedFirst}`, async () => {
    const { a, b, farm, ewe, task, items, rows, converge } = await fixture({ checklist: true });
    assert.ok((await correctTask(a.db, farm, task, treatment(short, null))).ok);
    await converge("farm_tasks");
    assert.ok((await a.tick([items[0]])).ok);
    await converge(...care);
    const id = (await a.entry()).list[0].healthRecordId;
    const opened = await readHealthEntry(a.db, farm, id);
    assert.ok((await correctHealth(a.db, farm, id, { ...opened, withdrawalUntil: long })).ok);
    assert.ok((await untickAnimal(b.db, farm, items[0])).ok);
    await (extendedFirst ? a : b).connect();
    await (extendedFirst ? b : a).connect();
    const other = extendedFirst ? b : a;
    assert.ok((await other.waiting()).refused > 0);
    assert.equal(withdrawalOf(await readHealth(other.db, farm, ewe), dec24)?.until, long);
    assert.deepEqual((await readHealthFlags(other.db, farm, dec24))[ewe], { kind: "withdrawal", until: long });
    const event = (await rows("sheep_health_records")).find((row) => row.id === id);
    assert.equal(Boolean(event.deleted_at), !extendedFirst);
    if (extendedFirst) {
      assert.equal(event.withdrawal_until, long);
      assert.ok((await rows("farm_task_animals")).find((row) => row.id === items[0]).done_at);
      const conflict = await reviewConflict(b.db, farm, false);
      assert.equal(conflict.type, "check");
      assert.ok(await restoreConflict(b.db, farm, conflict));
      await converge(...care);
      // Having seen the longer date, the person may still undo the tick.
      assert.ok((await untickAnimal(b.db, farm, items[0])).ok);
      await converge(...care);
      assert.ok((await rows("sheep_health_records"))[0].deleted_at);
    } else {
      assert.ok(await undoHealthChange(a.db, id));
      await converge(...care);
    }
  });
}

test("an untick sent again after a lost reply is one untick", async () => {
  const { a, b, farm, items, rows, converge } = await fixture({ checklist: true });
  assert.ok((await a.tick([items[0]])).ok);
  await converge(...care);
  assert.ok((await untickAnimal(b.db, farm, items[0])).ok);
  await loseReply(b, "farm_task_animals");
  await converge(...care);
  assert.ok((await rows("sheep_health_records"))[0].deleted_at);
});

for (const reverse of [false, true]) {
  test(`two corrections of one event are never mixed into care nobody gave, B first: ${reverse}`, async () => {
    const { a, b, id, correct, stored, held, rows } = await sharedCare();
    // A says it was another product, without a withdrawal. B says until when the first one holds.
    assert.ok((await correct(a, { kind: "deworming", title: "Ivermectin", withdrawalUntil: null })).ok);
    assert.ok((await correct(b, { withdrawalUntil: long })).ok);
    await (reverse ? b : a).connect();
    await (reverse ? a : b).connect();
    const [winner, other] = reverse ? [b, a] : [a, b];
    const whole = reverse ? ["treatment", "Care", long] : ["deworming", "Ivermectin", null];
    const says = (row) => [row.kind, row.title, row.withdrawal_until];
    assert.deepEqual(says(await stored()), whole, "the server has the care of one person, whole");
    assert.deepEqual([await winner.waiting(), await other.waiting()], [clear, refusedOne]);
    assert.equal(await held(other), long, "either side that holds the animal back counts until someone decides");
    assert.ok(await undoHealthChange(other.db, id));
    await inStep(rows, [a, b], "sheep_health_records");
    assert.deepEqual(says(await stored()), whole);
  });

  test(`two plans of one task are never mixed into care nobody planned, B first: ${reverse}`, async () => {
    const { a, b, farm, task, rows, converge } = await fixture({ checklist: true, bothOwners: true });
    assert.ok((await correctTask(a.db, farm, task, treatment(short, null))).ok);
    await converge("farm_tasks");
    const wormer = { ...treatment(null, null), health: { kind: "deworming", title: "Ivermectin", withdrawalUntil: null, nextDueOn: null } };
    const extended = { ...treatment(long, null) };
    assert.ok((await correctTask(a.db, farm, task, wormer)).ok);
    assert.ok((await correctTask(b.db, farm, task, extended)).ok);
    await (reverse ? b : a).connect();
    await (reverse ? a : b).connect();
    const [winner, other] = reverse ? [b, a] : [a, b];
    const plans = async () => (await rows("farm_tasks")).map((row) => [row.health_kind, row.health_title, row.health_withdrawal_until]);
    const whole = reverse ? ["treatment", "Care", long] : ["deworming", "Ivermectin", null];
    assert.deepEqual(await plans(), [whole]);
    assert.deepEqual([await winner.waiting(), await other.waiting()], [clear, refusedOne]);
    const [shown] = (await other.board()).refused;
    assert.deepEqual([shown.accepted?.health?.title, shown.accepted?.health?.withdrawalUntil], [whole[1], whole[2]]);
    // Saving the refused plan as it stands is the decision, after seeing the other one.
    assert.ok((await correctTask(other.db, farm, task, reverse ? wormer : extended)).ok);
    await converge("farm_tasks");
    assert.deepEqual(await plans(), [reverse ? ["deworming", "Ivermectin", null] : ["treatment", "Care", long]]);
  });

  test(`a new day for a task still merges with a new plan, B first: ${reverse}`, async () => {
    const { a, b, farm, task, rows, converge } = await fixture({ checklist: true, bothOwners: true });
    assert.ok((await correctTask(a.db, farm, task, treatment(short, null))).ok);
    await converge("farm_tasks");
    assert.ok((await correctTask(a.db, farm, task, treatment(long, null))).ok);
    assert.ok((await correctTask(b.db, farm, task, { ...treatment(short, null), dueOn: "2026-12-18" })).ok);
    await (reverse ? b : a).connect();
    await (reverse ? a : b).connect();
    await converge("farm_tasks");
    const [row] = await rows("farm_tasks");
    assert.deepEqual([row.due_on, row.health_withdrawal_until], ["2026-12-18", long]);
  });

  test(`two people who enter the same correction agree, B first: ${reverse}`, async () => {
    const { a, b, correct, stored, rows } = await sharedCare();
    for (const phone of [a, b]) assert.ok((await correct(phone, { withdrawalUntil: long })).ok);
    await (reverse ? b : a).connect();
    await (reverse ? a : b).connect();
    await inStep(rows, [a, b], "sheep_health_records");
    assert.equal((await stored()).withdrawal_until, long);
  });
}

test("a correction accepted without a reply is not in conflict with someone's later one", async () => {
  const { a, b, correct, stored, rows } = await sharedCare();
  assert.ok((await correct(b, { withdrawalUntil: shorter })).ok);
  await loseReply(b, "sheep_health_records");
  await a.connect();
  assert.ok((await correct(a, { notes: "Batch 7" })).ok);
  await a.connect();
  await inStep(rows, [a, b], "sheep_health_records");
  assert.deepEqual([(await stored()).withdrawal_until, (await stored()).notes], [shorter, "Batch 7"]);
});

test("a question that arrives under a pending correction is asked, and the correction is kept beside it", async () => {
  const { a, b, farm, ewe, rows, converge } = await tickedOnTwoDays(firstDay, nextDay);
  await a.connect();
  const id = (await a.entry()).list[0].healthRecordId;
  const opened = await readHealthEntry(a.db, farm, id);
  await b.connect();
  assert.ok((await correctHealth(a.db, farm, id, { ...opened, withdrawalUntil: "2027-01-10" })).ok);
  await a.connect();
  assert.ok((await a.waiting()).refused > 0);
  const asked = (await readHealth(a.db, farm, ewe)).find((record) => record.id === id);
  assert.ok(asked.review, "the phone shows the question of the farm");
  assert.equal(withdrawalOf([asked], dec24)?.until, "2027-01-10");
  assert.deepEqual(await correctHealth(a.db, farm, id, { ...asked }), { ok: false, error: "review" });
  assert.ok((await correctHealth(a.db, farm, id, { ...asked, confirmReview: asked.review })).ok);
  await converge(...care);
  const [event] = await rows("sheep_health_records");
  assert.deepEqual([event.withdrawal_until, event.plan_review], ["2027-01-10", null]);
});

for (const [label, reply] of [
  ["", "heard"],
  [", the reply lost", "lost"],
  [", the reply lost and a reading after it", "pulled"],
]) {
  test(`care ticked on a task someone removed is still recorded on the animal${label}`, async () => {
    const { a, b: first, farm, ewe, task, items, rows, converge } = await fixture({ checklist: true, onDisk: true });
    let b = first;
    assert.ok((await correctTask(a.db, farm, task, treatment(long, null))).ok);
    await converge("farm_tasks");
    assert.ok((await b.tick([items[0]])).ok);
    assert.ok((await removeTask(a.db, farm, task)).ok);
    await a.connect();
    if (reply !== "heard") {
      await unheard(b, "farm_task_animals", reply === "pulled");
      b = await b.restart();
    }
    await b.connect();
    await inStep(rows, [a, b], ...care);
    const [event, ...others] = await rows("sheep_health_records");
    assert.deepEqual(others, []);
    assert.deepEqual([event.kind, event.title, event.recorded_on, event.withdrawal_until, event.deleted_at], ["treatment", "Care", day, long, null]);
    // The task plans nothing any more, which is for a person to check.
    assert.deepEqual([shownReview(event).wasTitle, shownReview(event).nowTitle], ["Care", null]);
    assert.ok((await rows("farm_tasks"))[0].deleted_at, "the task stays removed");
    for (const phone of [a, b]) {
      assert.equal(withdrawalOf(await readHealth(phone.db, farm, ewe), dec24)?.until, long);
      assert.deepEqual((await readHealthFlags(phone.db, farm, dec24))[ewe], { kind: "withdrawal", until: long });
    }
    const opened = await readHealthEntry(a.db, farm, event.id);
    assert.ok((await correctHealth(a.db, farm, event.id, { ...opened, confirmReview: opened.review })).ok);
    await inStep(rows, [a, b], ...care);
    assert.equal((await rows("sheep_health_records"))[0].plan_review, null);
  });
}

test("a task removed after its care was ticked leaves the care on the animal", async () => {
  const { a, b, farm, ewe, task, items, rows, converge } = await fixture({ checklist: true });
  assert.ok((await correctTask(a.db, farm, task, treatment(long, null))).ok);
  await converge("farm_tasks");
  assert.ok((await b.tick([items[0]])).ok);
  assert.ok((await removeTask(a.db, farm, task)).ok);
  await b.connect();
  await a.connect();
  await converge(...care);
  const [event] = await rows("sheep_health_records");
  assert.deepEqual([event.withdrawal_until, event.deleted_at, event.plan_review], [long, null, null]);
  for (const phone of [a, b]) assert.equal(withdrawalOf(await readHealth(phone.db, farm, ewe), dec24)?.until, long);
});

for (const removedEvent of [false, true]) {
  test(`a second report of a tick on a removed task is weighed like any other, first event removed since: ${removedEvent}`, async () => {
    const { a, b, farm, ewe, task, items, rows, converge } = await fixture({ checklist: true });
    assert.ok((await correctTask(a.db, farm, task, treatment(long, null))).ok);
    await converge("farm_tasks");
    for (const phone of [a, b]) assert.ok((await phone.tick([items[0]])).ok);
    await a.connect();
    const given = (await a.entry()).list[0].healthRecordId;
    assert.ok((await removeTask(a.db, farm, task)).ok);
    await a.connect();
    if (removedEvent) assert.ok((await removeHealth(a.db, farm, given)).ok);
    await a.connect();
    await converge(...care);
    const active = (await rows("sheep_health_records")).filter((row) => !row.deleted_at);
    assert.equal(active.length, 1, "one dose, whatever happened to the task");
    assert.equal(active[0].id === given, !removedEvent, "a report is not dropped because an earlier event was removed");
    for (const phone of [a, b]) assert.equal(withdrawalOf(await readHealth(phone.db, farm, ewe), dec24)?.until, long);
  });
}

for (const kind of ["sold", "dead"]) {
  test(`care given to an animal that has ${kind === "sold" ? "been sold" : "died"} since can be kept on its card`, async () => {
    const { a, b: first, farm, ewe, task, items, rows, converge } = await fixture({ checklist: true, onDisk: true });
    let b = first;
    assert.ok((await correctTask(a.db, farm, task, treatment(long, null))).ok);
    await converge("farm_tasks");
    assert.ok((await b.tick([items[0]])).ok);
    assert.ok((await recordLeaving(a.db, farm, ewe, { kind, day })).ok);
    await a.connect();
    await b.connect();
    assert.equal((await rows("sheep_health_records")).length, 0);
    assert.ok((await b.waiting()).refused > 0);
    b = await b.restart();
    const conflict = await reviewConflict(b.db, farm, false);
    assert.deepEqual([conflict.type, conflict.care?.title, conflict.care?.day], ["check", "Care", day]);
    assert.ok(await keepReportedCare(b.db, farm, conflict));
    assert.equal(await reviewConflict(b.db, farm, false), null);
    await inStep(rows, [a, b], ...care);
    const [event, ...others] = await rows("sheep_health_records");
    assert.deepEqual(others, []);
    assert.deepEqual([event.title, event.recorded_on, event.withdrawal_until, event.deleted_at], ["Care", day, long, null]);
    // The checklist itself stays as the farm had it: nobody was left to treat.
    assert.equal((await rows("farm_task_animals")).find((row) => row.id === items[0]).done_at, null);
    for (const phone of [a, b]) {
      const history = await readHealth(phone.db, farm, ewe);
      assert.deepEqual([history.length, history[0].refused, history[0].withdrawalUntil], [1, null, long]);
    }
  });
}

// A form keeps what it was opened with. A sync that brings someone else's
// care while it is open must not be undone by saving a note.
for (const refusedBefore of [false, true]) {
  test(`a health form open while the farm's care changes does not write the old care back, already refused: ${refusedBefore}`, async () => {
    const { a, b, farm, id, correct, stored, held, listed } = await sharedCare();
    if (refusedBefore) {
      assert.ok((await correct(a, { withdrawalUntil: "2026-12-26" })).ok);
      assert.ok((await correct(b, { withdrawalUntil: shorter })).ok);
      await a.connect();
      await b.connect();
      assert.deepEqual(await b.waiting(), refusedOne);
    }
    const opened = await readHealthEntry(b.db, farm, id);
    assert.ok((await correct(a, { withdrawalUntil: long })).ok);
    await a.connect();
    await b.connect();
    const saved = await correctHealth(b.db, farm, id, { ...opened, notes: "Batch 7", opened });
    assert.deepEqual(saved, { ok: false, error: "changed" });
    await b.connect();
    assert.equal((await stored()).withdrawal_until, long);
    assert.equal(await held(b), long);
    // Opened again, with the farm's care in view, the note is saved.
    const again = await listed(b);
    assert.ok((await correctHealth(b.db, farm, id, { ...again, notes: "Batch 7", opened: again })).ok);
  });
}

test("a task form open while the plan changes does not write the old plan back", async () => {
  const { a, b, farm, task, rows, converge } = await fixture({ checklist: true, bothOwners: true });
  assert.ok((await correctTask(a.db, farm, task, treatment(short, null))).ok);
  await converge("farm_tasks");
  const opened = await readTaskEntry(b.db, farm, task);
  assert.ok((await correctTask(a.db, farm, task, treatment(long, null))).ok);
  await a.connect();
  await b.connect();
  assert.deepEqual(await correctTask(b.db, farm, task, { ...treatment(short, null), notes: "Gate 2", opened }), { ok: false, error: "changed" });
  await converge("farm_tasks");
  assert.equal((await rows("farm_tasks"))[0].health_withdrawal_until, long);
});

// A tick is two rows on the phone: the checklist's and the event it writes.
// The person did one thing, and is told of one.
const unsent = async () => assert.fail("nothing answers");
const askedAtSignOut = (phone) => checkBeforeSignOut(phone.db, phone.user, unsent);

test("a tick and the event it writes wait as one change, for each animal", async () => {
  const { a, b, farm, ewe, items, rows, converge } = await fixture({ checklist: true });
  assert.ok((await a.tick([items[0]])).ok);
  assert.deepEqual(await a.waiting(), { waiting: 1, refused: 0 });
  assert.equal(await askedAtSignOut(a), 1);
  assert.ok((await a.tick([items[1]])).ok);
  assert.deepEqual(await a.waiting(), { waiting: 2, refused: 0 });
  // An event written on the health card by hand is a change of its own.
  const byHand = {
    farmId: farm,
    sheepId: ewe,
    userId: userA,
    kind: "vaccination",
    title: "PPR",
    day,
    nextDueOn: null,
    withdrawalUntil: null,
    notes: null,
    id: uuid(),
  };
  assert.ok((await recordHealth(a.db, byHand)).ok);
  assert.deepEqual(await a.waiting(), { waiting: 3, refused: 0 });
  assert.equal(await askedAtSignOut(a), 3);
  // The answer is lost: everything the phone cannot be sure of still counts.
  await loseReply(a, "farm_task_animals");
  assert.ok((await a.waiting()).waiting >= 1);
  await converge(...care);
  assert.equal((await rows("sheep_health_records")).length, 3);
  assert.deepEqual(await b.waiting(), clear);
});

test("undoing a tick, and ticking again, wait as one change", async () => {
  const { a, farm, items, rows, converge } = await fixture({ checklist: true });
  await a.tick([items[0]]);
  await converge(...care);
  assert.ok((await untickAnimal(a.db, farm, items[0])).ok);
  assert.deepEqual(await a.waiting(), { waiting: 1, refused: 0 });
  assert.ok((await a.tick([items[0]])).ok);
  assert.deepEqual(await a.waiting(), { waiting: 1, refused: 0 }, "the event removed, the new one and the checklist's row");
  assert.equal(await askedAtSignOut(a), 1);
  await converge(...care);
  assert.equal((await rows("sheep_health_records")).filter((row) => !row.deleted_at).length, 1);
});

for (const kind of ["sold", "dead"]) {
  test(`a refused tick is one refused change, animal ${kind}`, async () => {
    const { a, b, farm, ewe, items } = await fixture({ checklist: true, onDisk: true });
    assert.ok((await b.tick([items[0]])).ok);
    assert.ok((await recordLeaving(a.db, farm, ewe, { kind, day })).ok);
    await a.connect();
    await b.connect();
    assert.deepEqual(await b.waiting(), refusedOne);
    assert.equal(await askedAtSignOut(b), 1);
    const again = await b.restart();
    await again.connect();
    assert.deepEqual(await again.waiting(), refusedOne);
    assert.ok(await keepReportedCare(again.db, farm, await reviewConflict(again.db, farm, false)));
    assert.deepEqual(await again.waiting(), { waiting: 1, refused: 0 }, "the care that is kept");
    await again.connect();
    assert.deepEqual(await again.waiting(), clear);
  });
}

// The event is left out only where the checklist's row stands for it. In any
// other state it is work of its own, and no count may hide it.
test("an event still counts when its checklist row does not wait with it", async () => {
  const { a, farm, items, converge } = await fixture({ checklist: true });
  await a.tick([items[0]]);
  await converge(...care);
  const id = (await a.entry()).list[0].healthRecordId;
  assert.ok((await correctHealth(a.db, farm, id, { ...(await readHealthEntry(a.db, farm, id)), notes: "Batch 7" })).ok);
  assert.deepEqual(await a.waiting(), { waiting: 1, refused: 0 }, "a note on an event whose tick the farm has");
  assert.equal(await askedAtSignOut(a), 1);
  await converge(...care);

  assert.ok((await a.tick([items[1]])).ok);
  const states = (item, event) =>
    a.db.inOneTransaction(async (transaction) => {
      await transaction.run("update farm_task_animals set local_state = ? where id = ?", [item, items[1]]);
      await transaction.run("update sheep_health_records set local_state = ? where updated_at is null", [event]);
    });
  for (const [item, event, expected] of [
    ["pending", "pending", { waiting: 1, refused: 0 }],
    ["refused", "refused", refusedOne],
    ["refused", "pending", { waiting: 1, refused: 1 }],
    ["pending", "refused", { waiting: 1, refused: 1 }],
    ["synced", "pending", { waiting: 1, refused: 0 }],
    ["synced", "refused", refusedOne],
    ["pending", "synced", { waiting: 1, refused: 0 }],
  ]) {
    await states(item, event);
    assert.deepEqual(await a.waiting(), expected, `checklist ${item}, event ${event}`);
  }
});

// --- A form that was open while the farm changed ------------------------------------------------
//
// A form writes everything it shows. What the person did not touch is not
// theirs to write: it stays as the farm has it by the time they save.

const changedMeanwhile = { ok: false, error: "changed" };

test("18 an animal's form keeps what another phone corrected while it was open", async () => {
  const { a, b, farm, ewe, lamb, rows, converge } = await fixture({ bothOwners: true });
  await setPrices(server, userA, farm, ewe, { purchase_price: 35000 });
  await converge("sheep", "sheep_prices");
  const opened = await readSheepEntry(b.db, farm, ewe);
  // The other phone gives the animal a new tag, which its old one leaves to another animal.
  assert.ok((await correctSheep(a.db, farm, ewe, { ...opened, tag: "77", breed: "Ladoum", purchasePrice: 40000 })).ok);
  assert.ok((await correctSheep(a.db, farm, lamb, { tag: "01", sex: "female" })).ok);
  await a.connect();
  await b.connect();

  assert.deepEqual(await correctSheep(b.db, farm, ewe, { ...opened, notes: "Left ear torn", opened }), { ok: true });
  await converge("sheep", "sheep_prices");
  const animal = (await rows("sheep")).find((row) => row.id === ewe);
  assert.deepEqual([animal.tag_number, animal.breed, animal.notes], ["77", "Ladoum", "Left ear torn"]);
  assert.equal((await rows("sheep_prices"))[0].purchase_price, 40000);
});

test("18 two answers to one thing of an animal are not settled by who saves last", async () => {
  const { a, b, farm, ewe, rows, converge } = await fixture({ bothOwners: true });
  await setPrices(server, userA, farm, ewe, { purchase_price: 35000 });
  await converge("sheep", "sheep_prices");
  const opened = await readSheepEntry(b.db, farm, ewe);
  assert.ok((await correctSheep(a.db, farm, ewe, { ...opened, breed: "Ladoum", birthDay: "2026-05-01", purchasePrice: 40000 })).ok);
  await a.connect();
  await b.connect();

  for (const mine of [{ breed: "Touabire" }, { purchasePrice: 45000 }, { purchaseDay: "2026-03-01" }]) {
    assert.deepEqual(await correctSheep(b.db, farm, ewe, { ...opened, ...mine, notes: "Mine", opened }), changedMeanwhile, JSON.stringify(mine));
    assert.deepEqual(await b.waiting(), clear, "nothing was written");
  }
  // The same answer twice is no question.
  assert.deepEqual(await correctSheep(b.db, farm, ewe, { ...opened, breed: "Ladoum", purchasePrice: 40000, opened }), { ok: true });
  await converge("sheep", "sheep_prices");
  assert.equal((await rows("sheep")).find((row) => row.id === ewe).breed, "Ladoum");
});

test("18 a weight's form keeps the day or the kilograms another phone corrected", async () => {
  const { a, b, farm, ewe, rows, converge } = await fixture();
  const id = await addWeight(server, userA, farm, ewe, { measured_on: day, weight_kg: 42 });
  await converge("sheep_weight_records");
  const opened = await readWeight(b.db, farm, id);
  assert.ok((await correctWeight(a.db, farm, id, { day, kilograms: 44 })).ok);
  await a.connect();
  await b.connect();
  assert.deepEqual(await correctWeight(b.db, farm, id, { day, kilograms: 40, opened }), changedMeanwhile);
  assert.ok((await correctWeight(b.db, farm, id, { day: "2026-12-14", kilograms: 42, opened })).ok);
  await converge("sheep_weight_records");
  assert.deepEqual(
    (await rows("sheep_weight_records")).map((row) => [row.measured_on, row.weight_kg]),
    [["2026-12-14", 44]],
  );
});

test("18 a weight the server refused does not take the day of an accepted one", async () => {
  const { a, b, farm, ewe, rows, converge } = await fixture();
  const kept = await addWeight(server, userA, farm, ewe, { measured_on: "2026-12-10", weight_kg: 40 });
  await converge("sheep_weight_records");
  await a.weigh(42);
  await b.weigh(43);
  await a.connect();
  await b.connect();
  const refused = (await readWeights(b.db, farm, ewe)).find((weight) => weight.refused);
  await removeWeight(a.db, farm, (await rows("sheep_weight_records")).find((row) => row.measured_on === day).id);
  await a.connect();
  await b.connect();
  // Nothing accepted has that day any more: only the proposal waits there.
  assert.equal(refused.kilograms, 43);
  assert.deepEqual(await correctWeight(b.db, farm, kept, { day, kilograms: 40 }), { ok: true, replaced: false });
});

test("18 a feed's form and an entry's form keep what another phone corrected", async () => {
  const { a, b, farm, rows, converge } = await fixture({ bothOwners: true });
  const hay = await addFeedItem(server, userA, farm, { name: "Hay", low_stock_days: 14 });
  const bought = await addFeedMovement(server, userA, farm, hay, { kind: "purchase", quantity: 500, recorded_on: day });
  await setFeedCost(server, userA, farm, bought, 96000);
  await converge("feed_items", "feed_movements", "feed_purchase_costs");
  const item = await readFeedItem(b.db, farm, hay);
  const entry = await readFeedMovement(b.db, farm, bought);

  assert.ok((await correctFeedItem(a.db, farm, hay, { ...item, lowStockDays: 21 })).ok);
  assert.ok((await correctMovement(a.db, farm, bought, { ...entry, quantity: 450, cost: 90000 })).ok);
  await a.connect();
  await b.connect();

  assert.deepEqual(await correctFeedItem(b.db, farm, hay, { ...item, lowStockDays: 7, opened: item }), changedMeanwhile);
  assert.deepEqual(await correctMovement(b.db, farm, bought, { ...entry, quantity: 400, opened: entry }), changedMeanwhile);
  assert.deepEqual(await correctMovement(b.db, farm, bought, { ...entry, cost: 80000, notes: "Mine", opened: entry }), changedMeanwhile);
  assert.deepEqual(await b.waiting(), clear, "nothing was written");
  assert.ok((await correctFeedItem(b.db, farm, hay, { ...item, notes: "Behind the barn", opened: item })).ok);
  assert.ok((await correctMovement(b.db, farm, bought, { ...entry, notes: "Market of Thiès", opened: entry })).ok);
  await converge("feed_items", "feed_movements", "feed_purchase_costs");
  const [savedItem] = await rows("feed_items");
  const [savedEntry] = await rows("feed_movements");
  assert.deepEqual([savedItem.low_stock_days, savedItem.notes], [21, "Behind the barn"]);
  assert.deepEqual([savedEntry.quantity, savedEntry.notes], [450, "Market of Thiès"]);
  assert.equal((await rows("feed_purchase_costs"))[0].total_cost, 90000);
});

// --- A ewe lambs once from a mating ---------------------------------------------------------------

const lambing = (phone, farm, ewe, matingId, tag, values = {}) =>
  recordBirth(phone.db, {
    farmId: farm,
    userId: phone.user,
    eweId: ewe,
    matingId,
    id: uuid(),
    ramId: null,
    lambedOn: day,
    stillborn: 0,
    notes: null,
    lambs: [{ id: uuid(), tag, sex: "female" }],
    ...values,
  });

test("19 a mating's form open during the birth does not take the birth back", async () => {
  const { a, b, farm, ewe, ram, rows, converge } = await fixture();
  const mating = await addMating(server, userA, farm, ewe, { ram_id: ram });
  await converge("sheep_matings");
  const opened = await readMatingEntry(b.db, farm, mating);
  const form = { ramId: opened.ramId, matedOn: opened.matedOn, expectedOn: opened.expectedOn, status: "mated", notes: null };
  assert.ok((await lambing(a, farm, ewe, mating, "L-1")).ok);
  await a.connect();
  await b.connect();

  assert.deepEqual(await correctMating(b.db, farm, mating, { ...form, status: "failed", opened }), changedMeanwhile);
  assert.ok((await correctMating(b.db, farm, mating, { ...form, notes: "Pen 2", opened })).ok);
  // The form has no word for a mating that lambed. It must not write another.
  const lambed = await readMatingEntry(b.db, farm, mating);
  assert.ok((await correctMating(b.db, farm, mating, { ...form, notes: "Pen 3", opened: lambed })).ok);
  await converge("sheep", "sheep_matings");
  const [row] = await rows("sheep_matings");
  assert.deepEqual([row.status, row.lambed_on, row.notes], ["lambed", day, "Pen 3"]);
});

test("19 a birth form left open does not enter the lambs a second time", async () => {
  const { a, b, farm, ewe, ram, rows, converge } = await fixture();
  const mating = await addMating(server, userA, farm, ewe, { ram_id: ram });
  await converge("sheep_matings");
  assert.ok((await lambing(a, farm, ewe, mating, "L-1")).ok);
  assert.deepEqual(await lambing(a, farm, ewe, mating, "L-2"), { ok: false, error: "alreadyLambed" }, "on the same phone");
  await a.connect();
  await b.connect();
  assert.deepEqual(await lambing(b, farm, ewe, mating, "L-3"), { ok: false, error: "alreadyLambed" }, "on the other one");
  await converge("sheep", "sheep_matings");
  assert.equal((await rows("sheep")).filter((row) => row.dam_id === ewe).length, 1);
});

// --- Pictures that wait for ever ------------------------------------------------------------------

const picture = (phone, farm, id, uri = "file") => phone.db.inOneTransaction((tx) => saveSheepPhotoLocally(tx, farm, id, async () => uri));
const sendPictures = async (phone) => {
  const sent = [];
  await uploadWaitingPhotos(
    phone.db,
    phone.user,
    () => true,
    async (photo) => sent.push(photo.photo_path),
  );
  return sent;
};

test("20 a picture of an animal the farm deleted does not wait for ever", async () => {
  const { a, b, farm, lamb } = await fixture();
  await picture(b, farm, lamb);
  await b.connect();
  assert.ok((await removeSheep(a.db, farm, lamb)).ok);
  await a.connect();
  await b.connect();
  assert.deepEqual(await sendPictures(b), []);
  assert.deepEqual(await b.waiting(), clear);
  assert.equal(await checkBeforeSignOut(b.db, b.user, unsent), 0);
});

test("20 a picture waits while the deletion of its animal is not settled", async () => {
  const { b, farm, lamb } = await fixture();
  await picture(b, farm, lamb);
  await b.connect();
  assert.ok((await removeSheep(b.db, farm, lamb)).ok);
  assert.deepEqual(await sendPictures(b), []);
  assert.equal((await b.db.all("select * from pending_photo_uploads")).length, 1, "the deletion can still be taken back");
  await b.connect();
  assert.deepEqual(await sendPictures(b), []);
  assert.deepEqual(await b.waiting(), clear);
});

test("20 a new picture outlives the removal of the one before on another phone", async () => {
  const { a, b, farm, ewe, rows, converge } = await fixture();
  await picture(a, farm, ewe);
  await a.connect();
  await sendPictures(a);
  await b.connect();
  await picture(a, farm, ewe, null);
  await picture(b, farm, ewe, "new");
  await a.connect();
  await b.connect();
  assert.deepEqual(await sendPictures(b), [`${farm}/${ewe}.jpg`]);
  await converge("sheep");
  assert.equal((await rows("sheep")).find((row) => row.id === ewe).photo_path, `${farm}/${ewe}.jpg`);
});

test("20 pictures of a farm left behind go with its other rows", async () => {
  const { a, b, farm, ewe } = await fixture();
  const own = await createFarm(server, userB, "Niayes");
  const goat = await addSheep(server, userB, own, { tag_number: "N1" });
  await b.connect();
  await picture(b, farm, ewe);
  await picture(b, own, goat);
  await removeMember(server, userA, farm, userB);
  await b.connect();
  assert.deepEqual(
    (await b.db.all("select farm_id from pending_photo_uploads")).map((row) => row.farm_id),
    [own],
  );
  assert.equal((await a.waiting()).refused, 0);
  await sendPictures(b);
  assert.deepEqual(await b.waiting(), clear);
});
