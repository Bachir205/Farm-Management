// Exercise the published protocol, including the interruption BETWEEN the two
// writes. Do not emulate a v9 tick by inserting hand-crafted rows in today's DB.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { applyMigration, asUser, createDatabase, listMigrationFiles, projectDefaults, userA, userB } from "../../../supabase/tests/server-database.mjs";
import * as feed from "../../features/farm/feed/feed-records.ts";
import { createRound, givePortions, readFedOn, readFeedRound } from "../../features/farm/feed/feed-rounds.ts";
import { readSales, recordPayment } from "../../features/farm/finance/finance-records.ts";
import { correctHealth, readHealth, readHealthEntry, undoHealthChange } from "../../features/sheep/health-records.ts";
import { readSheepProfile, putBackInFlock, recordLeaving as recordExit } from "../../features/sheep/sheep-records.ts";
import { reviewConflict } from "./conflicts.ts";
import { readTaskEntry, tickAnimals, untickAnimal } from "../../features/tasks/task-records.ts";
import { createLocalDatabase } from "../db/local-database.ts";
import { migrate, readSchemaVersion } from "../db/migrate.ts";
import { localSchema } from "../db/schema.ts";
import { openNodeDatabase } from "../db/testing/node-sqlite.mjs";
import { changeRow, countWaiting, dropChanges } from "./local-changes.ts";
import { syncAccount } from "./sync.ts";
import {
  addFeedItem,
  addFeedMovement,
  addHealthRecord,
  addSheep,
  addTask,
  addTaskAnimal,
  addUpkeep,
  addUpkeepRecord,
  addWash,
  addWashing,
  changesFor,
  createFarm,
  join,
  listenTo,
  pagesFor,
  phoneRows,
  serverRows,
  setPrices,
} from "./testing/phone-and-server.mjs";

const folder = mkdtempSync(path.resolve(".scratch-upgrade-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const copied = new Set();
// A file of the app as it was at a commit, with every file it runs.
function oldSource(file, commit = "08dbd44") {
  const destination = path.join(folder, commit, file);
  if (!copied.has(destination)) {
    copied.add(destination);
    const code = execFileSync("git", ["show", `${commit}:${file}`], { encoding: "utf8", timeout: 10000 });
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, code);
    for (const [, relative] of code.matchAll(/(?:^import(?! type)|^export\s+\{)[^;]*?\bfrom\s+"(\.[^";]+\.ts)";/gm)) {
      oldSource(path.posix.join(path.posix.dirname(file), relative), commit);
    }
  }
  return pathToFileURL(destination).href;
}
const oldApp = async (files, commit) => Object.assign({}, ...(await Promise.all(files.map((file) => import(oldSource(file, commit))))));
const itsPhone = [
  "src/lib/db/local-database.ts",
  "src/lib/db/migrate.ts",
  "src/lib/db/schema.ts",
  "src/lib/sync/sync.ts",
  "src/features/tasks/task-records.ts",
];
const v9 = await oldApp(itsPhone);
// Version 0.3.0, from the commit its APK was built from.
const released = await oldApp([...itsPhone, "src/lib/sync/local-changes.ts", "src/features/farm/upkeep/upkeep-records.ts"], "3a4bda7");
// Version 0.5.0, in the same way: the last one before the notifications.
const beforeNotices = await oldApp([...itsPhone, "src/lib/sync/local-changes.ts", "src/features/farm/upkeep/upkeep-records.ts"], "311adb5");
// Version 0.6.0: the last one before the packs and the rounds of the feed.
const beforeRounds = await oldApp([...itsPhone, "src/lib/sync/local-changes.ts", "src/features/farm/feed/feed-records.ts"], "819d263");
const day = "2026-12-15";
const files = listMigrationFiles();
const audit = readFileSync("supabase/tests/stabilization-preflight.sql", "utf8");

async function interrupted(t, acknowledged, otherFirst, single = false, changed = false, pullReceipt = false) {
  const server = await createDatabase(files.slice(0, 11), projectDefaults.current);
  t.after(() => server.close());
  const farm = await createFarm(server, userA, "Upgrade");
  await join(server, userA, farm, userB, "Samba");
  const sheep = await addSheep(server, userA, farm, { tag_number: "SN-55" });
  const independent = await addHealthRecord(server, userA, farm, sheep, { title: "PPR", recorded_on: day });
  const task = await addTask(server, userA, farm, { kind: "health", title: "Vaccinate", health_kind: "vaccination", health_title: "PPR", due_on: day });
  const item = await addTaskAnimal(server, userA, farm, task, sheep);
  if (!single) await addTaskAnimal(server, userA, farm, task, await addSheep(server, userA, farm, { tag_number: "SN-56" }));
  const opts = (userId) => ({ userId, farmId: farm, taskId: task, rowIds: [item], today: day, newId: randomUUID });
  const phone = async (user) => {
    const file = path.join(folder, randomUUID() + ".db");
    const { driver, connection } = openNodeDatabase(file);
    t.after(() => {
      if (connection.isOpen) connection.close();
    });
    const db = v9.createLocalDatabase(driver);
    await v9.migrate(db, v9.localSchema);
    assert.equal(await readSchemaVersion(db), 9);
    const api = { sendChange: changesFor(server, user), fetchPage: pagesFor(server, user) };
    assert.deepEqual(await v9.syncAccount(db, api, user), { ok: true });
    assert.ok((await v9.tickAnimals(db, opts(user))).ok);
    const link = await db.first("select * from farm_task_animals where id=?", [item]);
    assert.equal(link.local_state, "pending");
    assert.ok(link.health_record_id);
    return { user, file, connection, db, api, generated: link.health_record_id };
  };
  const a = await phone(userA);
  const b = await phone(userB);
  assert.notEqual(a.generated, b.generated);
  let accepted = false;
  const offline = { ok: false, error: "offline" };
  const result = await v9.syncAccount(
    a.db,
    {
      ...a.api,
      sendChange: async (request) => {
        if (accepted) return offline;
        const answer = await a.api.sendChange(request);
        if (request.table === "sheep_health_records" && request.action === "add") {
          assert.equal(answer.rows[0].id, a.generated);
          accepted = true;
          if (!acknowledged) return offline;
        }
        return answer;
      },
    },
    userA,
  );
  assert.deepEqual(result, offline);
  assert.ok(accepted);
  assert.equal((await a.db.first("select local_state from sheep_health_records where id=?", [a.generated])).local_state, acknowledged ? "synced" : "pending");
  assert.equal((await server.query("select health_record_id from farm_task_animals")).rows[0].health_record_id, null);
  assert.equal((await server.query("select id from sheep_health_records")).rows.length, 2);
  assert.deepEqual((await server.query(audit)).rows, []);
  for (const p of [a, b]) p.connection.close();
  if (changed) await server.query("update public.sheep_health_records set notes='Batch verified' where id=$1", [a.generated]);
  for (const migration of files.slice(11, 13)) await applyMigration(server, migration);
  for (const p of [a, b]) {
    const { driver, connection } = openNodeDatabase(p.file);
    t.after(() => {
      if (connection.isOpen) connection.close();
    });
    p.connection = connection;
    p.db = createLocalDatabase(driver);
    await migrate(p.db, localSchema.slice(0, 11));
    assert.equal(await readSchemaVersion(p.db), 11);
    assert.equal((await p.db.first("select health_record_id from farm_task_animals where id=?", [item])).health_record_id, p.generated);
    await migrate(p.db, localSchema);
  }
  for (const migration of files.slice(13)) await applyMigration(server, migration);
  const ordered = otherFirst ? [b, a] : [a, b];
  const sync = async () => {
    for (const p of [...ordered, ...ordered, ...ordered]) assert.deepEqual(await syncAccount(p.db, p.api, p.user), { ok: true });
  };
  async function verify(done) {
    const [link] = await serverRows(server, "farm_task_animals", `id='${item}'`);
    const [parent] = await serverRows(server, "farm_tasks");
    const active = (await serverRows(server, "sheep_health_records"))
      .filter((e) => !e.deleted_at)
      .map((e) => e.id)
      .sort();
    const expected = done ? [independent, link.health_record_id].sort() : [independent];
    assert.equal(Boolean(link.done_at), done);
    assert.equal(Boolean(parent.completed_at), single && done);
    assert.equal(Boolean(link.health_record_id), done);
    assert.deepEqual(active, expected, `active events on server; queues: ${JSON.stringify(await Promise.all([a, b].map((p) => countWaiting(p.db, p.user))))}`);
    for (const p of [a, b]) {
      for (const table of ["farm_tasks", "farm_task_animals", "sheep_health_records"])
        assert.deepEqual(await phoneRows(p.db, table), await serverRows(server, table));
      assert.deepEqual(await countWaiting(p.db, p.user), { waiting: 0, refused: 0 });
      assert.deepEqual((await readHealth(p.db, farm, sheep)).map((e) => e.id).sort(), expected);
      const entry = await readTaskEntry(p.db, farm, task);
      assert.deepEqual(entry.animals, { total: single ? 1 : 2, done: done ? 1 : 0 });
      assert.equal(entry.list[0].healthRecordId, link.health_record_id);
      assert.equal(Boolean(entry.completedAt), single && done);
    }
  }
  if (otherFirst && !changed) {
    // Lose the transaction receipt as well. Neither a retry nor a restart
    // may resurrect a retired provisional entry.
    assert.deepEqual(await syncAccount(b.db, b.api, b.user), { ok: true });
    let accepted = false;
    const failedReply = pullReceipt ? { ok: false, error: "unknown" } : offline;
    const lost = await syncAccount(
      a.db,
      {
        ...a.api,
        sendChange: async (request) => {
          const answer = await a.api.sendChange(request);
          if (!request.check) return answer;
          assert.ok(answer.ok, JSON.stringify(answer));
          accepted = true;
          return failedReply;
        },
      },
      a.user,
    );
    assert.equal(accepted, true);
    assert.deepEqual(lost, failedReply);
    if (pullReceipt) {
      assert.deepEqual((await readHealth(a.db, farm, sheep)).map((event) => event.id).sort(), [independent, b.generated].sort());
      assert.ok((await countWaiting(a.db, a.user)).waiting > 0);
    }
    // Do not depend on a still-live request object in the process.
    a.connection.close();
    const restarted = openNodeDatabase(a.file);
    t.after(() => restarted.connection.close());
    a.db = createLocalDatabase(restarted.driver);
    await migrate(a.db, localSchema);
    assert.ok((await countWaiting(a.db, a.user)).waiting > 0);
  }
  await sync();
  if (changed) {
    const events = await serverRows(server, "sheep_health_records");
    assert.equal(events.filter((r) => !r.deleted_at).length, 3);
    assert.equal(events.find((r) => r.id === a.generated).notes, "Batch verified");
    assert.ok((await countWaiting(a.db, a.user)).refused > 0);
    assert.equal((await a.db.first("select local_state from farm_task_animals where id=?", [item])).local_state, "refused");
    return;
  }
  await verify(true);
  assert.equal((await readTaskEntry(a.db, farm, task)).list[0].healthRecordId, ordered[0].generated);
  assert.ok((await untickAnimal(b.db, farm, item)).ok);
  await sync();
  await verify(false);
  assert.ok((await tickAnimals(a.db, opts(userA))).ok);
  await sync();
  await verify(true);
}
for (const ack of [false, true]) {
  for (const otherFirst of [true, false]) {
    test(`v9 interrupted vaccination: acknowledged=${ack}, other phone first=${otherFirst}`, (t) => interrupted(t, ack, otherFirst));
  }
}
test("v9 interrupted last item: server derives completion despite the old pending summary", (t) => interrupted(t, false, true, true));
for (const ack of [false, true]) {
  test(`v9 interrupted vaccination: a pull follows the lost reconciliation response, old receipt: ${ack}`, (t) =>
    interrupted(t, ack, true, false, false, true));
}

test("preflight reports an active tick whose exact event was deleted and never repairs it", async (t) => {
  const server = await createDatabase(files.slice(0, 13), projectDefaults.current);
  t.after(() => server.close());
  const farm = await createFarm(server, userA, "Archive");
  const sheep = await addSheep(server, userA, farm, { tag_number: "94" });
  const event = await addHealthRecord(server, userA, farm, sheep, { recorded_on: day });
  const task = await addTask(server, userA, farm, { kind: "health", health_kind: "vaccination", health_title: "PPR", due_on: day });
  const item = await addTaskAnimal(server, userA, farm, task, sheep, { done_at: "2026-12-15T08:00:00Z", health_record_id: event });
  assert.deepEqual((await server.query(audit)).rows, []);
  await server.query("update public.sheep_health_records set deleted_at=now() where id=$1", [event]);
  const snapshot = async () =>
    (
      await server.query(
        "select a.*, h.deleted_at as removed, h.updated_at as edited from farm_task_animals a join sheep_health_records h on h.id=a.health_record_id",
      )
    ).rows;
  const before = await snapshot();
  for (let i = 0; i < 2; i++) assert.deepEqual((await server.query(audit)).rows, [{ issue: "deleted_check_event", farm_id: farm, record_id: item }]);
  assert.deepEqual(await snapshot(), before);
  await assert.rejects(applyMigration(server, files[13]), /deleted_check_event/);
  assert.deepEqual(await snapshot(), before);
});
test("v9 conflicting history: do not retire a dose edited on the server", (t) => interrupted(t, false, true, false, true));

test("v9 pending sale price with no decision id: preserve the proposal on upgrade and restart", async (t) => {
  const server = await createDatabase(files.slice(0, 11), projectDefaults.current);
  t.after(() => server.close());
  const farm = await createFarm(server, userA, "Legacy prices");
  const sheep = await addSheep(server, userA, farm, { tag_number: "SN-57", status: "sold", sale_date: day });
  const api = { sendChange: changesFor(server, userA), fetchPage: pagesFor(server, userA) };
  const file = path.join(folder, randomUUID() + ".db");
  const original = openNodeDatabase(file);
  const device = v9.createLocalDatabase(original.driver);
  const { recordLeaving } = await import(oldSource("src/features/sheep/sheep-records.ts"));
  try {
    await v9.migrate(device, v9.localSchema);
    assert.deepEqual(await v9.syncAccount(device, api, userA), { ok: true });
    assert.ok((await recordLeaving(device, farm, sheep, { kind: "sold", day, salePrice: 45000 })).ok);
  } finally {
    original.connection.close();
  }
  for (const migration of files.slice(11)) await applyMigration(server, migration);
  for (let attempt = 0; attempt < 2; attempt++) {
    const { connection, driver } = openNodeDatabase(file);
    try {
      const db = createLocalDatabase(driver);
      await migrate(db, localSchema);
      assert.deepEqual(await syncAccount(db, api, userA), { ok: true });
      assert.deepEqual(await serverRows(server, "sheep_prices"), []);
      const [proposed] = await db.all("select sale_price,local_state from sheep_prices where sheep_id=?", [sheep]);
      assert.deepEqual(proposed, { sale_price: 45000, local_state: "refused" });
      assert.deepEqual(await countWaiting(db, userA), { waiting: 0, refused: 1 });
    } finally {
      connection.close();
    }
  }
});

test("restart with a pending price, then restart after a replacement: preserve the original decision and proposal", async (t) => {
  const server = await createDatabase(files, projectDefaults.current);
  t.after(() => server.close());
  const farm = await createFarm(server, userA, "Owner's sales");
  const sheep = await addSheep(server, userA, farm, { tag_number: "70", status: "sold", sale_date: day });
  const api = { sendChange: changesFor(server, userA), fetchPage: pagesFor(server, userA) };
  const sync = async (db) => assert.deepEqual(await syncAccount(db, api, userA), { ok: true });
  const aFile = path.join(folder, randomUUID() + ".db");
  const open = async (file) => {
    const { driver, connection } = openNodeDatabase(file);
    t.after(() => {
      if (connection.isOpen) connection.close();
    });
    const db = createLocalDatabase(driver);
    await migrate(db, localSchema);
    return { db, connection };
  };
  const a = await open(aFile);
  const b = await open(":memory:");
  await sync(a.db);
  await sync(b.db);
  const original = (await readSheepProfile(a.db, farm, sheep)).saleId;
  assert.ok(original);
  assert.ok((await recordExit(a.db, farm, sheep, { kind: "sold", day, salePrice: 45000, expectedSaleId: original })).ok);
  a.connection.close();
  assert.ok((await putBackInFlock(b.db, farm, sheep, { clearSalePrice: true })).ok);
  await sync(b.db);
  assert.ok((await recordExit(b.db, farm, sheep, { kind: "sold", day })).ok);
  await sync(b.db);
  const replacement = (await serverRows(server, "sheep"))[0].sale_id;
  assert.ok(replacement && replacement !== original);
  for (const restart of [0, 1]) {
    const device = await open(aFile);
    const waiting = await countWaiting(device.db, userA);
    assert.deepEqual(waiting, restart === 0 ? { waiting: 1, refused: 0 } : { waiting: 0, refused: 1 });
    for (const db of [device.db, b.db, device.db, b.db]) await sync(db);
    assert.deepEqual(await serverRows(server, "sheep_prices"), []);
    for (const db of [device.db, b.db]) {
      const visible = await readSheepProfile(db, farm, sheep);
      assert.deepEqual([visible.saleId, visible.salePrice], [replacement, null]);
    }
    const proposal = await reviewConflict(device.db, farm, true);
    assert.deepEqual([proposal.amount, proposal.currentSale, proposal.saleChanged], [45000, replacement, 1]);
    assert.deepEqual(await device.db.first("select sale_id,sale_price from sheep_prices where sheep_id=?", [sheep]), { sale_id: original, sale_price: 45000 });
    assert.deepEqual(await countWaiting(device.db, userA), { waiting: 0, refused: 1 });
    assert.deepEqual(await countWaiting(b.db, userA), { waiting: 0, refused: 0 });
    device.connection.close();
  }
});

test("a care question asked before 0016: named by the upgrade, and an older column-by-column answer is refused, never merged", async (t) => {
  const short = "2026-12-22";
  const long = "2027-01-05";
  const step = files.findIndex((file) => path.basename(file).startsWith("0016_"));
  // The phones run the app of today, which reads the column of 0021 and what 0023 to 0028 and 0031 add: a server without them cannot answer their reading.
  const readByTheApp = files.filter((file) => /^(0021|0023|0024|0025|0026|0027|0028|0031)_/.test(path.basename(file)));
  assert.equal(readByTheApp.length, 8);
  const server = await createDatabase([...files.slice(0, step), ...readByTheApp], projectDefaults.current);
  t.after(() => server.close());
  const farm = await createFarm(server, userA, "Asked before");
  await join(server, userA, farm, userB, "Samba");
  const sheep = await addSheep(server, userA, farm, { tag_number: "SN-61" });
  const task = await addTask(server, userA, farm, {
    kind: "health",
    title: "Treat",
    health_kind: "treatment",
    health_title: "Care",
    health_withdrawal_until: short,
    due_on: day,
  });
  const item = await addTaskAnimal(server, userA, farm, task, sheep);
  const phone = async (user) => {
    const { driver, connection } = openNodeDatabase(path.join(folder, randomUUID() + ".db"));
    t.after(() => {
      if (connection.isOpen) connection.close();
    });
    const db = createLocalDatabase(driver);
    await migrate(db, localSchema);
    const api = { sendChange: changesFor(server, user), fetchPage: pagesFor(server, user) };
    const sync = async () => assert.deepEqual(await syncAccount(db, api, user), { ok: true });
    await sync();
    return { db, user, sync };
  };
  const a = await phone(userA);
  const b = await phone(userB);
  // The owner extends the withdrawal. The worker's phone gives the care under the dates it had.
  await server.query("update public.farm_tasks set health_withdrawal_until=$1 where id=$2", [long, task]);
  assert.ok((await tickAnimals(b.db, { userId: userB, farmId: farm, taskId: task, rowIds: [item], today: day, newId: randomUUID })).ok);
  for (const p of [b, a]) await p.sync();
  const stored = async () => (await serverRows(server, "sheep_health_records"))[0];
  const asked = await stored();
  assert.deepEqual(JSON.parse(asked.plan_review), { wasDue: null, nowDue: null, wasUntil: short, nowUntil: long });
  assert.equal(asked.withdrawal_until, long);

  // What the previous build queued to settle it: three columns, one request, no question named.
  assert.ok(await changeRow(b.db, "sheep_health_records", { id: asked.id }, { plan_review: null, withdrawal_until: short }));
  // This build cannot answer a question it cannot name. Nothing is queued.
  const unnamed = await readHealthEntry(a.db, farm, asked.id);
  assert.deepEqual(unnamed.review, { wasDue: null, nowDue: null, wasUntil: short, nowUntil: long });
  const answer = (opened, until) => correctHealth(a.db, farm, asked.id, { ...opened, confirmReview: opened.review, withdrawalUntil: until });
  assert.deepEqual(await answer(unnamed, long), { ok: false, error: "review" });
  assert.deepEqual(await countWaiting(a.db, userA), { waiting: 0, refused: 0 });

  await applyMigration(server, files[step]);
  const named = await stored();
  const { id: question, ...dates } = JSON.parse(named.plan_review);
  assert.match(question, /^[0-9a-f-]{36}$/);
  assert.deepEqual(dates, JSON.parse(asked.plan_review));
  assert.deepEqual([named.withdrawal_until, named.next_due_on], [long, null]);

  await b.sync();
  assert.deepEqual(await stored(), named, "the older answer changed nothing on the server");
  assert.deepEqual(await countWaiting(b.db, userB), { waiting: 0, refused: 1 });
  assert.equal((await readHealth(b.db, farm, sheep))[0].refused?.isNew, false);

  // The owner's phone reads the name and answers. The worker gives up the refused change.
  await a.sync();
  const opened = await readHealthEntry(a.db, farm, asked.id);
  assert.deepEqual(opened.review, unnamed.review);
  assert.deepEqual(await answer(opened, long), { ok: true });
  assert.ok(await undoHealthChange(b.db, asked.id));
  for (const p of [a, b, a, b]) await p.sync();
  const settled = await stored();
  assert.deepEqual([settled.withdrawal_until, settled.next_due_on, settled.plan_review], [long, null, null]);
  for (const p of [a, b]) {
    assert.deepEqual(await phoneRows(p.db, "sheep_health_records"), [settled]);
    assert.deepEqual(await countWaiting(p.db, p.user), { waiting: 0, refused: 0 });
    assert.equal((await readTaskEntry(p.db, farm, task)).list[0].healthRecordId, asked.id);
  }
});

test("0.3.0 on a server that is ahead of it goes on working, and its update brings what it did not know", async (t) => {
  const step = files.findIndex((file) => path.basename(file).startsWith("0024_"));
  const server = await createDatabase(files.slice(0, step), projectDefaults.current);
  t.after(() => server.close());
  const farm = await createFarm(server, userA, "Baobab");
  await join(server, userA, farm, userB, "Moussa");
  const ewe = await addSheep(server, userA, farm, { tag_number: "0231" });
  const shelter = await addUpkeep(server, userA, farm, { name: "Shelter A" });
  await addUpkeepRecord(server, userB, farm, shelter, { done_on: "2026-12-01" });
  const tasks = {};
  for (const title of ["Mend the fence", "Paint the gate", "Look at the roof"]) {
    tasks[title] = await addTask(server, userA, farm, { title, kind: "maintenance", due_on: day });
  }
  const list = await addTask(server, userA, farm, { title: "Trim the hooves", due_on: day });
  const line = await addTaskAnimal(server, userA, farm, list, ewe);

  const api = { sendChange: changesFor(server, userA), fetchPage: pagesFor(server, userA) };
  const file = path.join(folder, randomUUID() + ".db");
  const opened = openNodeDatabase(file);
  t.after(() => {
    if (opened.connection.isOpen) opened.connection.close();
  });
  const old = released.createLocalDatabase(opened.driver);
  await released.migrate(old, released.localSchema);
  assert.equal(await readSchemaVersion(old), 16);
  const oldSync = async () => assert.deepEqual(await released.syncAccount(old, api, userA), { ok: true });
  await oldSync();

  // The server is updated first. Someone with the new app plans washings, and works.
  for (const migration of files.slice(step)) await applyMigration(server, migration);
  await oldSync();
  const washing = await addWashing(server, userB, farm, { flock_group: "ewes", first_due_on: day });
  await addWash(server, userB, farm, ewe, { item_id: washing, washed_on: day });
  await addUpkeepRecord(server, userB, farm, washing, { done_on: day });
  await addUpkeepRecord(server, userB, farm, shelter, { done_on: day });
  const asWorker = async (sql, values) => assert.ok((await asUser(server, userB, () => server.query(sql, values))).ok);
  await asWorker("update public.farm_tasks set completed_at = now() where id = $1", [tasks["Mend the fence"]]);
  await asWorker("update public.farm_task_animals set done_at = now() where id = $1", [line]);
  await oldSync();

  // The old app shows the washing as one more thing to clean, and stays usable.
  const board = await released.readBoard(old, farm, day);
  assert.deepEqual(board.upkeepDone.map((done) => [done.name, done.kind, done.day]).sort(), [
    ["Shelter A", "cleaning", "2026-12-01"],
    ["Shelter A", "cleaning", day],
    ["ewes", "cleaning", day],
  ]);
  assert.deepEqual(await released.completeTask(old, farm, tasks["Paint the gate"], true, `${day}T09:00:00.000Z`), { ok: true });
  await oldSync();
  const serverHas = async (table, id) => (await serverRows(server, table, `id = '${id}'`))[0];
  assert.equal((await serverHas("farm_tasks", tasks["Paint the gate"])).completed_by, userA, "what the old app does has a name on the server");
  assert.deepEqual(await released.countWaiting(old, userA), { waiting: 0, refused: 0 });
  // One more task is done just before the update, without a connection.
  assert.deepEqual(await released.completeTask(old, farm, tasks["Look at the roof"], true, `${day}T10:00:00.000Z`), { ok: true });
  // All of it was read a good while before: a reading that went on from there would not come back to these rows.
  const later = new Date(Date.now() + 120000).toISOString();
  await old.run("update sync_cursors set updated_at = ? where updated_at is not null", [later]);
  opened.connection.close();

  const updated = openNodeDatabase(file);
  t.after(() => updated.connection.close());
  const database = createLocalDatabase(updated.driver);
  assert.deepEqual(await migrate(database, localSchema), { from: 16, to: localSchema.length });
  assert.deepEqual(await countWaiting(database, userA), { waiting: 1, refused: 0 }, "what waited is still there");
  assert.equal((await database.first("select flock_group from upkeep_items where id = ?", [washing])).flock_group, null, "the old app did not ask for it");

  assert.deepEqual(await syncAccount(database, api, userA), { ok: true });
  for (const table of ["upkeep_items", "upkeep_item_animals", "sheep_washes", "upkeep_records", "farm_tasks", "farm_task_animals", "sheep"]) {
    assert.deepEqual(await phoneRows(database, table), await serverRows(server, table), `${table}: as a phone that starts from nothing has it`);
  }
  assert.equal((await database.first("select flock_group from upkeep_items where id = ?", [washing])).flock_group, "ewes");
  const who = async (column, table, id) => (await database.first(`select ${column} as who from ${table} where id = ?`, [id])).who;
  assert.equal(await who("completed_by", "farm_tasks", tasks["Mend the fence"]), userB);
  assert.equal(await who("completed_by", "farm_tasks", tasks["Look at the roof"]), userA);
  assert.equal(await who("done_by", "farm_task_animals", line), userB);
  assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });

  // Read again, the same rows change nothing, and no screen is told.
  const heard = listenTo(database, ["upkeep_items", "upkeep_records", "farm_tasks", "farm_task_animals", "sheep_washes"]);
  await database.run("update sync_cursors set updated_at = null, row_id = null");
  assert.deepEqual(await syncAccount(database, api, userA), { ok: true });
  assert.deepEqual(Object.values(heard), [0, 0, 0, 0, 0]);
});

test("0.5.0 on a server that tells people of things goes on working, and its update brings what it did not know", async (t) => {
  const step = files.findIndex((file) => path.basename(file).startsWith("0026_"));
  const server = await createDatabase(files.slice(0, step), projectDefaults.current);
  t.after(() => server.close());
  const farm = await createFarm(server, userA, "Baobab");
  await join(server, userA, farm, userB, "Moussa");
  const ewe = await addSheep(server, userA, farm, { tag_number: "0231" });
  const pump = await addUpkeep(server, userA, farm, { kind: "equipment", name: "Water pump", every_days: null });
  const diesel = await addUpkeep(server, userA, farm, { kind: "supply", name: "Diesel", every_days: null, unit: "L" });
  const gate = await addTask(server, userA, farm, { title: "Paint the gate", kind: "maintenance", due_on: day });

  const api = { sendChange: changesFor(server, userA), fetchPage: pagesFor(server, userA) };
  const file = path.join(folder, randomUUID() + ".db");
  const opened = openNodeDatabase(file);
  t.after(() => {
    if (opened.connection.isOpen) opened.connection.close();
  });
  const old = beforeNotices.createLocalDatabase(opened.driver);
  await beforeNotices.migrate(old, beforeNotices.localSchema);
  assert.equal(await readSchemaVersion(old), 18);
  const oldSync = async () => assert.deepEqual(await beforeNotices.syncAccount(old, api, userA), { ok: true });
  await oldSync();

  // The server is updated first, and someone with the new app says what cannot wait.
  for (const migration of files.slice(step)) await applyMigration(server, migration);
  await oldSync();
  const asWorker = async (sql, values) => {
    const written = await asUser(server, userB, () => server.query(sql, values));
    assert.ok(written.ok, written.error);
  };
  const sick = await addHealthRecord(server, userB, farm, ewe, { kind: "treatment", title: "Fever", recorded_on: day, emergency: "open" });
  await addUpkeepRecord(server, userB, farm, pump, { kind: "problem", done_on: day, urgent: true });
  await asWorker("update public.upkeep_items set essential = true where id = $1", [diesel]);
  await asWorker("update public.farm_tasks set due_at = '15:00', remind_before = 60, important = true, assigned_to = $2 where id = $1", [gate, userA]);
  await server.query("select private.notifications_tick()");
  await oldSync();

  // The old app shows them as it always did, and what it corrects leaves the rest as it is.
  assert.deepEqual((await beforeNotices.readBoard(old, farm, day)).today.map((item) => item.need ?? item.source).sort(), ["buy", "repair", "task"]);
  assert.deepEqual(await beforeNotices.completeTask(old, farm, gate, true, `${day}T09:00:00.000Z`), { ok: true });
  await oldSync();
  const [done] = await serverRows(server, "farm_tasks");
  assert.deepEqual([done.completed_by, done.due_at, done.important, done.assigned_to], [userA, "15:00", 1, userA]);
  // One more change is made just before the update, without a connection.
  assert.deepEqual(await beforeNotices.completeTask(old, farm, gate, false, `${day}T10:00:00.000Z`), { ok: true });
  const later = new Date(Date.now() + 120000).toISOString();
  await old.run("update sync_cursors set updated_at = ? where updated_at is not null", [later]);
  opened.connection.close();

  const updated = openNodeDatabase(file);
  t.after(() => updated.connection.close());
  const database = createLocalDatabase(updated.driver);
  assert.deepEqual(await migrate(database, localSchema), { from: 18, to: localSchema.length });
  assert.deepEqual(await countWaiting(database, userA), { waiting: 1, refused: 0 }, "what waited is still there");
  assert.equal((await database.first("select emergency from sheep_health_records where id = ?", [sick])).emergency, null, "the old app did not ask for it");

  assert.deepEqual(await syncAccount(database, api, userA), { ok: true });
  for (const table of ["sheep_health_records", "upkeep_items", "upkeep_records", "farm_tasks"]) {
    assert.deepEqual(await phoneRows(database, table), await serverRows(server, table), `${table}: as a phone that starts from nothing has it`);
  }
  assert.equal((await database.first("select emergency from sheep_health_records where id = ?", [sick])).emergency, "open");
  assert.equal((await database.first("select completed_at from farm_tasks where id = ?", [gate])).completed_at, null);
  assert.ok((await database.all("select 1 from notifications where user_id = ?", [userA])).length > 0, "what its owner was told in the meantime");
  assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
});

test("0.6.0 on a server that knows packs and rounds goes on working, and its update brings what it did not know", async (t) => {
  const step = files.findIndex((file) => path.basename(file).startsWith("0031_"));
  const server = await createDatabase(files.slice(0, step), projectDefaults.current);
  t.after(() => server.close());
  const farm = await createFarm(server, userA, "Baobab");
  await join(server, userA, farm, userB, "Moussa");
  const hay = await addFeedItem(server, userA, farm, { name: "Hay" });
  const grain = await addFeedItem(server, userA, farm, { name: "Grain" });
  await addFeedMovement(server, userA, farm, hay, { kind: "purchase", quantity: 500, recorded_on: "2026-12-01" });

  const api = { sendChange: changesFor(server, userA), fetchPage: pagesFor(server, userA) };
  const file = path.join(folder, randomUUID() + ".db");
  const opened = openNodeDatabase(file);
  t.after(() => {
    if (opened.connection.isOpen) opened.connection.close();
  });
  const old = beforeRounds.createLocalDatabase(opened.driver);
  await beforeRounds.migrate(old, beforeRounds.localSchema);
  assert.equal(await readSchemaVersion(old), 19);
  const oldSync = async () => assert.deepEqual(await beforeRounds.syncAccount(old, api, userA), { ok: true });
  await oldSync();

  // The server is updated first. A worker with the new app says what a bag holds, and gives a round.
  for (const migration of files.slice(step)) await applyMigration(server, migration);
  await oldSync();
  const other = createLocalDatabase(openNodeDatabase().driver);
  await migrate(other, localSchema);
  const otherSync = async () => {
    const theirs = { sendChange: changesFor(server, userB), fetchPage: pagesFor(server, userB) };
    assert.deepEqual(await syncAccount(other, theirs, userB), { ok: true });
  };
  await otherSync();
  const item = await feed.readFeedItem(other, farm, hay);
  assert.deepEqual(await feed.correctFeedItem(other, farm, hay, { ...item, pack: { unit: "bag", size: 20 }, opened: item }), { ok: true });
  const round = randomUUID();
  const lines = [{ itemId: hay, quantity: 23 }];
  assert.deepEqual(await createRound(other, { id: round, farmId: farm, userId: userB, name: "Morning", species: null, notes: null, lines }), { ok: true });
  const [line] = (await readFeedRound(other, farm, round)).lines;
  await givePortions(other, { farmId: farm, userId: userB, day, portions: [{ base: line.id, itemId: hay, quantity: 23, species: null }] });
  await otherSync();
  await oldSync();

  // The old app has the feeding and the stock, and what it corrects leaves the pack as it is.
  const oldItem = await beforeRounds.readFeedItem(old, farm, hay);
  assert.equal((await beforeRounds.readFeedOverview(old, farm, day)).stocks.find((stock) => stock.item.id === hay).stock, 477);
  assert.deepEqual(await beforeRounds.correctFeedItem(old, farm, hay, { ...oldItem, lowStockDays: 21, opened: oldItem }), { ok: true });
  const fed = randomUUID();
  const feeding = { id: fed, farmId: farm, userId: userA, itemId: hay, kind: "usage", quantity: 7, day, species: null, notes: null };
  assert.deepEqual(await beforeRounds.recordMovement(old, feeding), { ok: true });
  await oldSync();
  const [theHay] = await serverRows(server, "feed_items", `id = '${hay}'`);
  assert.deepEqual([theHay.low_stock_days, theHay.pack_unit, theHay.pack_size], [21, "bag", 20]);
  assert.equal((await serverRows(server, "feed_movements", `id = '${fed}'`))[0].done_by, userA, "the server names whoever fed, also with the old app");

  // More is done just before the update, without a connection: one that waits, and one that the server refused.
  const waits = randomUUID();
  assert.deepEqual(await beforeRounds.recordMovement(old, { ...feeding, id: waits, quantity: 9 }), { ok: true });
  assert.deepEqual(await beforeRounds.correctFeedItem(old, farm, grain, { ...(await beforeRounds.readFeedItem(old, farm, grain)), notes: "Dry" }), {
    ok: true,
  });
  await old.run(`update feed_items set local_state = 'refused', local_error = '{"code":"conflict"}' where id = ?`, [grain]);
  const later = new Date(Date.now() + 120000).toISOString();
  await old.run("update sync_cursors set updated_at = ? where updated_at is not null", [later]);
  opened.connection.close();

  const updated = openNodeDatabase(file);
  t.after(() => updated.connection.close());
  const database = createLocalDatabase(updated.driver);
  assert.deepEqual(await migrate(database, localSchema), { from: 19, to: localSchema.length });
  assert.deepEqual(await countWaiting(database, userA), { waiting: 1, refused: 1 }, "what waited is still there");
  assert.equal((await feed.readFeedItem(database, farm, hay)).pack, null, "the old app did not ask for it");
  assert.equal((await feed.readFeedMovement(database, farm, waits)).doneBy, null);

  assert.deepEqual(await syncAccount(database, api, userA), { ok: true });
  for (const table of ["feed_movements", "feed_rounds", "feed_round_items"]) {
    assert.deepEqual(await phoneRows(database, table), await serverRows(server, table), `${table}: as a phone that starts from nothing has it`);
  }
  assert.deepEqual((await feed.readFeedItem(database, farm, hay)).pack, { unit: "bag", size: 20 });
  assert.equal((await feed.readFeedMovement(database, farm, waits)).doneBy, userA);
  assert.deepEqual(
    (await readFedOn(database, farm, day)).map((one) => [one.quantity, one.doneBy]).sort(([first], [second]) => first - second),
    [
      [7, userA],
      [9, userA],
      [23, userB],
    ],
  );
  assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 1 });
  assert.equal(await feed.undoFeedItemChange(database, grain), true);
  assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
  assert.deepEqual(await phoneRows(database, "feed_items"), await serverRows(server, "feed_items"));
});

test("0.5.0 corrects a sale and leaves the day by which the rest is to be paid, which it does not know", async (t) => {
  const server = await createDatabase(files, projectDefaults.current);
  t.after(() => server.close());
  const farm = await createFarm(server, userA, "Baobab");
  const rams = [
    await addSheep(server, userA, farm, { tag_number: "bought", sex: "male" }),
    await addSheep(server, userA, farm, { tag_number: "born here", sex: "male" }),
  ];
  await setPrices(server, userA, farm, rams[0], { purchase_price: 35000 });
  const api = { sendChange: changesFor(server, userA), fetchPage: pagesFor(server, userA) };
  // The owner's two phones: only one of them was updated.
  const opened = [openNodeDatabase(), openNodeDatabase()];
  t.after(() => opened.forEach(({ connection }) => connection.close()));
  const old = beforeNotices.createLocalDatabase(opened[0].driver);
  await beforeNotices.migrate(old, beforeNotices.localSchema);
  const database = createLocalDatabase(opened[1].driver);
  await migrate(database, localSchema);
  const oldSync = async () => assert.deepEqual(await beforeNotices.syncAccount(old, api, userA), { ok: true });
  const newSync = async () => assert.deepEqual(await syncAccount(database, api, userA), { ok: true });
  const { recordLeaving: oldExit, readSheepProfile: oldProfile } = await oldApp(["src/features/sheep/sheep-records.ts"], "311adb5");
  const sale = (values) => ({ kind: "sold", day, salePrice: 80000, terms: { received: 50000, buyer: "Ousmane" }, ...values });

  for (const ram of rams) {
    const { tag_number: name } = (await serverRows(server, "sheep", `id = '${ram}'`))[0];
    const onOldPhone = async (values) => {
      await oldSync();
      assert.deepEqual(await oldExit(old, farm, ram, sale(values)), { ok: true }, name);
      await oldSync();
      assert.deepEqual(await beforeNotices.countWaiting(old, userA), { waiting: 0, refused: 0 }, name);
      await newSync();
    };
    const onNewPhone = async (values) => {
      await newSync();
      assert.deepEqual(await recordExit(database, farm, ram, sale(values)), { ok: true }, name);
      await newSync();
      assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 }, name);
    };
    // What the server has of the sale, what the phone with the new app shows, and whether both phones hold the server's row.
    const stands = async (label, [received, due]) => {
      const [{ sale_terms: terms }] = await serverRows(server, "sheep_prices", `sheep_id = '${ram}'`);
      const has = JSON.parse(terms);
      assert.deepEqual([has.received, has.due ?? null], [received, due], `${name}: ${label}, on the server`);
      const shown = (await readSales(database, farm)).sales.find((one) => one.termsId === has.id);
      assert.deepEqual([shown.received, shown.due ?? null], [received, due], `${name}: ${label}, on the new phone`);
      await oldSync();
      for (const phone of [old, database]) {
        assert.equal((await phone.first("select sale_terms from sheep_prices where sheep_id = ?", [ram])).sale_terms, terms, `${name}: ${label}`);
      }
      assert.equal((await oldProfile(old, farm, ram)).saleTerms.received, received, `${name}: ${label}, on the old phone`);
    };

    await onNewPhone({ terms: { received: 50000, buyer: "Ousmane", due: "2027-01-15" } });
    await stands("said on the new phone", [50000, "2027-01-15"]);
    await onOldPhone({ terms: { received: 60000, buyer: "Ousmane" } });
    await stands("what was received is corrected", [60000, "2027-01-15"]);
    await onOldPhone({ day: "2026-12-16", salePrice: 85000, terms: { received: 60000, buyer: null } });
    await stands("the day of the sale, its price and the buyer too", [60000, "2027-01-15"]);

    // The answer to a correction is lost. Nothing is, although this version then asks which of the two counts.
    await oldSync();
    assert.deepEqual(await oldExit(old, farm, ram, sale({ day: "2026-12-16", salePrice: 85000, terms: { received: 65000, buyer: null } })), { ok: true });
    let lost = 0;
    const losing = async (request) => {
      const answer = await api.sendChange(request);
      if (request.table === "sheep_prices" && lost === 0) {
        lost += 1;
        return { ok: false, error: "offline" };
      }
      return answer;
    };
    await beforeNotices.syncAccount(old, { ...api, sendChange: losing }, userA);
    assert.equal(lost, 1);
    await oldSync();
    if ((await beforeNotices.countWaiting(old, userA)).refused > 0) await beforeNotices.dropChanges(old, "sheep_prices", { sheep_id: ram });
    assert.deepEqual(await beforeNotices.countWaiting(old, userA), { waiting: 0, refused: 0 });
    await newSync();
    await stands("after an answer that was lost", [65000, "2027-01-15"]);

    // The owner takes the day away: a phone that never knew it does not bring it back.
    await onNewPhone({ day: "2026-12-16", salePrice: 85000, terms: { received: 65000, buyer: null, due: null } });
    await stands("the day is taken away", [65000, null]);
    await onOldPhone({ day: "2026-12-16", salePrice: 85000, terms: { received: 70000, buyer: null } });
    await stands("and what was received corrected after that", [70000, null]);
    await onOldPhone({ day: "2026-12-17", salePrice: 85000, terms: { received: 70000, buyer: null } });
    await stands("and the day of the sale", [70000, null]);

    // Sold later than the rest was to be paid: that day says nothing any more.
    await onNewPhone({ day: "2026-12-17", salePrice: 85000, terms: { received: 70000, buyer: null, due: "2026-12-20" } });
    await onOldPhone({ day: "2026-12-21", salePrice: 85000, terms: { received: 70000, buyer: null } });
    await stands("sold after the day it was to be paid", [70000, null]);
  }
});

test("0.3.0 updated with a refused entry: what the farm has of it is whole again once it is settled", async (t) => {
  const server = await createDatabase(files, projectDefaults.current);
  t.after(() => server.close());
  const farm = await createFarm(server, userA, "Baobab");
  const washing = await addWashing(server, userA, farm, { flock_group: "rams" });
  const api = { sendChange: changesFor(server, userA), fetchPage: pagesFor(server, userA) };
  const file = path.join(folder, randomUUID() + ".db");
  const opened = openNodeDatabase(file);
  t.after(() => {
    if (opened.connection.isOpen) opened.connection.close();
  });
  const old = released.createLocalDatabase(opened.driver);
  await released.migrate(old, released.localSchema);
  assert.deepEqual(await released.syncAccount(old, api, userA), { ok: true });
  // Two people give the washing other days, one of them with the old app.
  assert.ok((await asUser(server, userA, () => server.query("update public.upkeep_items set every_days = 21 where id = $1", [washing]))).ok);
  await released.changeRow(old, "upkeep_items", { id: washing }, { every_days: 7 });
  assert.deepEqual(await released.syncAccount(old, api, userA), { ok: true });
  assert.deepEqual(await released.countWaiting(old, userA), { waiting: 0, refused: 1 });
  opened.connection.close();

  const updated = openNodeDatabase(file);
  t.after(() => updated.connection.close());
  const database = createLocalDatabase(updated.driver);
  await migrate(database, localSchema);
  assert.deepEqual(await syncAccount(database, api, userA), { ok: true });
  const [theirs] = await serverRows(server, "upkeep_items");
  assert.deepEqual(await database.first("select every_days, flock_group, local_state from upkeep_items"), {
    every_days: 7,
    flock_group: "rams",
    local_state: "refused",
  });
  assert.ok(await dropChanges(database, "upkeep_items", { id: washing }));
  assert.deepEqual(await phoneRows(database, "upkeep_items"), [theirs]);
  assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
});

test("0.3.0 on a server that knows what buyers owe keeps it, and its update brings it with all the money of the farm", async (t) => {
  const step = files.findIndex((file) => path.basename(file).startsWith("0025_"));
  const server = await createDatabase(files.slice(0, step), projectDefaults.current);
  t.after(() => server.close());
  const farm = await createFarm(server, userA, "Baobab");
  const ram = await addSheep(server, userA, farm, { tag_number: "0231", sex: "male" });
  const api = { sendChange: changesFor(server, userA), fetchPage: pagesFor(server, userA) };
  const file = path.join(folder, randomUUID() + ".db");
  const opened = openNodeDatabase(file);
  t.after(() => {
    if (opened.connection.isOpen) opened.connection.close();
  });
  const old = released.createLocalDatabase(opened.driver);
  await released.migrate(old, released.localSchema);
  const oldSync = async () => assert.deepEqual(await released.syncAccount(old, api, userA), { ok: true });
  await oldSync();
  const sheepOf030 = await oldApp(["src/features/sheep/sheep-records.ts"], "3a4bda7");
  const sells = async (salePrice) => assert.ok((await sheepOf030.recordLeaving(old, farm, ram, { kind: "sold", day, salePrice })).ok);
  await sells(80000);
  await oldSync();

  // The server is updated first. On the owner's other phone, with the new app, a part of the price is still owed.
  for (const migration of files.slice(step)) await applyMigration(server, migration);
  await oldSync();
  const { driver, connection } = openNodeDatabase(path.join(folder, randomUUID() + ".db"));
  t.after(() => connection.close());
  const other = createLocalDatabase(driver);
  await migrate(other, localSchema);
  const otherSync = async () => assert.deepEqual(await syncAccount(other, api, userA), { ok: true });
  await otherSync();
  const owed = async (database) => (await readSales(database, farm)).sales.map((sale) => [sale.price, sale.received, sale.buyer, sale.owed]);
  assert.deepEqual(await owed(other), [[80000, 80000, null, 0]], "a sale from before counts as paid");
  const partly = { kind: "sold", day, salePrice: 80000, terms: { received: 50000, buyer: "Ousmane" } };
  assert.ok((await recordExit(other, farm, ram, partly)).ok);
  await otherSync();
  const [{ termsId }] = (await readSales(other, farm)).sales;
  const shares = [{ id: randomUUID(), termsId, amount: 10000 }];
  assert.ok((await recordPayment(other, { farmId: farm, userId: userA, shares, day, notes: null })).ok);
  await otherSync();

  // The old app reads that price, and corrects it: what is said of who owes stays on the server.
  await oldSync();
  await sells(85000);
  await oldSync();
  assert.deepEqual(await released.countWaiting(old, userA), { waiting: 0, refused: 0 });
  await otherSync();
  assert.deepEqual(await owed(other), [[85000, 50000, "Ousmane", 25000]]);

  // Another correction waits without a connection when the app is updated. All of it was read a good while before.
  await sells(90000);
  await old.run("update sync_cursors set updated_at = ? where updated_at is not null", [new Date(Date.now() + 120000).toISOString()]);
  opened.connection.close();
  const updated = openNodeDatabase(file);
  t.after(() => updated.connection.close());
  const database = createLocalDatabase(updated.driver);
  assert.deepEqual(await migrate(database, localSchema), { from: 16, to: localSchema.length });
  assert.deepEqual(await countWaiting(database, userA), { waiting: 1, refused: 0 }, "what waited is still there");
  assert.deepEqual(await syncAccount(database, api, userA), { ok: true });
  await otherSync();
  for (const phone of [database, other]) {
    assert.deepEqual(await owed(phone), [[90000, 50000, "Ousmane", 30000]]);
    assert.deepEqual(await countWaiting(phone, userA), { waiting: 0, refused: 0 });
    for (const table of ["sheep_prices", "finance_entries"]) assert.deepEqual(await phoneRows(phone, table), await serverRows(server, table));
  }
});
