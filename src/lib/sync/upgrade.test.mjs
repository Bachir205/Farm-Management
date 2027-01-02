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
import { createRound, givePortions, readFedOn, readFeedRound, removeFeedings } from "../../features/farm/feed/feed-rounds.ts";
import { allDays, readMoney, readSales, recordPayment, settlePayment, totalsOf } from "../../features/farm/finance/finance-records.ts";
import { makeRegular } from "../../features/farm/upkeep/cleaning-records.ts";
import { countSupply, createUpkeepItem, readUpkeepEntry, recordUpkeep, removeUpkeepItem } from "../../features/farm/upkeep/upkeep-records.ts";
import { readMatingEntry, recordBirth, recordMating } from "../../features/sheep/breeding-records.ts";
import { correctHealth, readHealth, readHealthEntry, undoHealthChange } from "../../features/sheep/health-records.ts";
import { correctSheep, readSheepEntry, readSheepProfile, putBackInFlock, recordLeaving as recordExit } from "../../features/sheep/sheep-records.ts";
import { restoreConflict, reviewConflict } from "./conflicts.ts";
import { completeTask, createTask, itemsOf, readBoard, readTaskEntry, readTasks, tickAnimals, untickAnimal } from "../../features/tasks/task-records.ts";
import { createLocalDatabase } from "../db/local-database.ts";
import { migrate, readSchemaVersion } from "../db/migrate.ts";
import { localSchema } from "../db/schema.ts";
import { countId, plannedId } from "../db/shared-ids.ts";
import { openNodeDatabase } from "../db/testing/node-sqlite.mjs";
import { changeRow, countWaiting, dropChanges } from "./local-changes.ts";
import { syncAccount } from "./sync.ts";
import {
  addFeedItem,
  addFeedMovement,
  addFeedRound,
  addHealthRecord,
  addSheep,
  addTask,
  addTaskAnimal,
  addUpkeep,
  addUpkeepRecord,
  addWash,
  addWashing,
  addWeight,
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
// Version 0.7.0: the last one before two people could note one thing, and one of them take only their own word back.
const beforeNotes = await oldApp(
  [
    ...itsPhone,
    "src/lib/sync/local-changes.ts",
    "src/features/farm/feed/feed-records.ts",
    "src/features/farm/feed/feed-rounds.ts",
    "src/features/farm/finance/finance-records.ts",
    "src/features/farm/upkeep/cleaning-records.ts",
    "src/features/sheep/sheep-records.ts",
  ],
  "b22f980",
);
// Its matings and its supplies, each apart: some of their names are those of the files above.
const itsMatings = await oldApp(["src/features/sheep/breeding-records.ts"], "b22f980");
const itsSupplies = await oldApp(["src/features/farm/upkeep/upkeep-records.ts"], "b22f980");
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
  // The phones run the app of today, which reads the column of 0021 and what 0023 to 0028, 0031 to 0033 and 0039 to 0047 add (that of 0042 with what 0035 made): a server without them cannot answer their reading.
  const readByTheApp = files.filter((file) => /^(0021|0023|0024|0025|0026|0027|0028|0031|0032|0033|0035|0039|004[0-7])_/.test(path.basename(file)));
  assert.equal(readByTheApp.length, 20);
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

// A farm on a server that is up to date, with 100 kg of hay and a round of 23. The owner has the
// new app, and somebody 0.7.0: the worker, or the owner on another phone.
async function besideTheLastVersion(t, person = userB) {
  const server = await createDatabase(files, projectDefaults.current);
  t.after(() => server.close());
  const farm = await createFarm(server, userA, "Baobab");
  await join(server, userA, farm, userB, "Moussa");
  const hay = await addFeedItem(server, userA, farm, { name: "Hay" });
  await addFeedMovement(server, userA, farm, hay, { kind: "purchase", quantity: 100, recorded_on: "2026-12-01" });
  const round = await addFeedRound(server, userA, farm, {}, [[hay, 23]]);
  const api = (user) => ({ sendChange: changesFor(server, user), fetchPage: pagesFor(server, user) });
  const file = path.join(folder, randomUUID() + ".db");
  const opened = openNodeDatabase(file);
  t.after(() => {
    if (opened.connection.isOpen) opened.connection.close();
  });
  const old = beforeNotes.createLocalDatabase(opened.driver);
  await beforeNotes.migrate(old, beforeNotes.localSchema);
  assert.equal(await readSchemaVersion(old), 20);
  const fresh = createLocalDatabase(openNodeDatabase().driver);
  await migrate(fresh, localSchema);
  const oldSync = async () => assert.deepEqual(await beforeNotes.syncAccount(old, api(person), person), { ok: true });
  const newSync = async () => assert.deepEqual(await syncAccount(fresh, api(userA), userA), { ok: true });
  // The same phone with the new app, and what waited on it.
  const update = async () => {
    opened.connection.close();
    const updated = openNodeDatabase(file);
    t.after(() => updated.connection.close());
    const database = createLocalDatabase(updated.driver);
    assert.deepEqual(await migrate(database, localSchema), { from: 20, to: localSchema.length });
    return { database, sync: async () => assert.deepEqual(await syncAccount(database, api(person), person), { ok: true }) };
  };
  const gives = async (app, database, user, note) => {
    const [line] = (await app.readFeedRound(database, farm, round)).lines;
    const given = await app.givePortions(database, {
      ...{ farmId: farm, userId: user, day, portions: [{ base: line.id, itemId: hay, quantity: 23, species: null }] },
      ...(note ? { noteId: note } : {}),
    });
    assert.equal(given.ok, true);
    return given.ids;
  };
  const left = async (app, database) => (await app.readFeedOverview(database, farm, day)).stocks.find((stock) => stock.item.id === hay).stock;
  const feedings = async () => (await serverRows(server, "feed_movements", "kind = 'usage' and deleted_at is null")).map((row) => [row.quantity, row.done_by]);
  return { server, farm, hay, round, person, old, fresh, oldSync, newSync, update, gives, left, feedings };
}
const thisApp = { readFeedRound, givePortions, readFeedOverview: feed.readFeedOverview };

test("0.7.0 takes back a round that the owner gave too: the feeding of the owner stays, with either app and whoever was first", async (t) => {
  for (const oldFirst of [true, false]) {
    const { person, old, fresh, farm, oldSync, newSync, gives, left, feedings } = await besideTheLastVersion(t);
    await oldSync();
    await newSync();
    const note = randomUUID();
    const oldIds = await gives(beforeNotes, old, person);
    const newIds = await gives(thisApp, fresh, userA, note);
    for (const sync of oldFirst ? [oldSync, newSync, oldSync] : [newSync, oldSync, newSync]) await sync();
    assert.deepEqual(await feedings(), [[23, oldFirst ? person : userA]]);
    assert.deepEqual([await left(beforeNotes, old), await left(thisApp, fresh)], [77, 77]);

    // Undo in 0.7.0 takes the row away. The farm keeps the word of the owner, and the old phone has it again.
    assert.deepEqual(await beforeNotes.removeFeedings(old, farm, oldIds), { ok: true });
    for (const sync of [oldSync, newSync, oldSync]) await sync();
    assert.deepEqual(await feedings(), [[23, userA]]);
    assert.deepEqual([await left(beforeNotes, old), await left(thisApp, fresh)], [77, 77]);
    assert.deepEqual(await beforeNotes.countWaiting(old, person), { waiting: 0, refused: 0 });

    // Given again by the old app, and taken back by the owner: it is the worker's then.
    await gives(beforeNotes, old, person);
    await oldSync();
    assert.equal((await feedings()).length, 2, "0.7.0 counts a round that it took back as a second one");
    assert.deepEqual(await removeFeedings(fresh, farm, newIds, { note, quantities: [23] }), { ok: true });
    for (const sync of [newSync, oldSync, newSync]) await sync();
    assert.deepEqual(await feedings(), [[23, person]]);
    assert.deepEqual([await left(beforeNotes, old), await left(thisApp, fresh)], [77, 77]);
  }
});

test("0.7.0 removes a feeding of somebody else for everybody, as it always did", async (t) => {
  const { old, fresh, farm, oldSync, newSync, gives, left, feedings } = await besideTheLastVersion(t);
  await newSync();
  const ids = await gives(thisApp, fresh, userA, randomUUID());
  for (const sync of [newSync, oldSync]) await sync();
  assert.deepEqual(await beforeNotes.removeMovement(old, farm, ids[0]), { ok: true });
  for (const sync of [oldSync, newSync]) await sync();
  assert.deepEqual(await feedings(), []);
  assert.deepEqual([await left(beforeNotes, old), await left(thisApp, fresh)], [100, 100]);
});

test("0.7.0 updated with a round and a finished task that wait: they are there once, with what the other phone noted meanwhile", async (t) => {
  const { server, person, old, fresh, farm, oldSync, newSync, update, gives, left, feedings } = await besideTheLastVersion(t);
  const fence = await addTask(server, userA, farm, { title: "Check the fence", kind: "general", due_on: day, repeat_days: 7 });
  await oldSync();
  await newSync();
  await gives(beforeNotes, old, person);
  assert.deepEqual(await beforeNotes.completeTask(old, farm, fence, true, `${day}T08:00:00.000Z`), { ok: true });
  const note = randomUUID();
  const ids = await gives(thisApp, fresh, userA, note);
  assert.deepEqual(await completeTask(fresh, farm, fence, true, `${day}T08:01:00.000Z`, note), { ok: true });
  await newSync();

  const { database, sync } = await update();
  assert.deepEqual(await countWaiting(database, person), { waiting: 2, refused: 0 }, "what waited is still there");
  assert.equal(await left(thisApp, database), 77);
  for (const each of [sync, newSync, sync]) await each();
  assert.deepEqual(await feedings(), [[23, userA]]);
  for (const [phone, user] of [
    [database, person],
    [fresh, userA],
  ]) {
    assert.deepEqual(await countWaiting(phone, user), { waiting: 0, refused: 0 });
    assert.equal(await left(thisApp, phone), 77);
    for (const table of ["feed_movements", "farm_tasks"]) assert.deepEqual(await phoneRows(phone, table), await serverRows(server, table), table);
  }
  // The farm knows that the worker noted both as well: when the owner takes theirs back, both are the worker's.
  assert.deepEqual(await removeFeedings(fresh, farm, ids, { note, quantities: [23] }), { ok: true, stays: true });
  assert.deepEqual(await completeTask(fresh, farm, fence, false, undefined, note), { ok: true, stays: true });
  for (const each of [newSync, sync]) await each();
  assert.deepEqual(await feedings(), [[23, person]]);
  const tasks = await serverRows(server, "farm_tasks", "deleted_at is null");
  assert.deepEqual(tasks.map((row) => [row.due_on, row.completed_by]).sort(), [
    ["2026-12-15", person],
    ["2026-12-22", null],
  ]);
});

test("0.7.0 gives an animal a birth after what the farm has of it: it is told no, before its update and after it, and the update says why", async (t) => {
  for (const sentBefore of [true, false]) {
    const { server, farm, person, old, oldSync, update } = await besideTheLastVersion(t);
    const ewe = await addSheep(server, userA, farm, { tag_number: "E-1" });
    await oldSync();
    await addWeight(server, userA, farm, ewe, { measured_on: "2026-01-02", weight_kg: 21.5 });
    // It looks at nothing itself.
    const opened = await beforeNotes.readSheepEntry(old, farm, ewe);
    assert.deepEqual(await beforeNotes.correctSheep(old, farm, ewe, { ...opened, birthDay: "2026-02-10", opened }), { ok: true });
    if (sentBefore) {
      await oldSync();
      assert.deepEqual(await beforeNotes.countWaiting(old, person), { waiting: 0, refused: 1 });
      assert.deepEqual((await beforeNotes.readSheepEntry(old, farm, ewe)).refused, { reason: "other", isNew: false, removal: false }, "in the words it has");
    }
    const { database, sync } = await update();
    assert.deepEqual(await countWaiting(database, person), sentBefore ? { waiting: 0, refused: 1 } : { waiting: 1, refused: 0 }, "it is still there");
    await sync();
    assert.equal((await serverRows(server, "sheep"))[0].birth_date, null);
    const now = await readSheepEntry(database, farm, ewe);
    assert.deepEqual([now.birthDay, now.refused.reason, now.noted], ["2026-02-10", "notedBefore", [{ kind: "weight", day: "2026-01-02", kilograms: 21.5 }]]);
    assert.deepEqual(await correctSheep(database, farm, ewe, { ...now, birthDay: "2026-01-02", opened: now }), { ok: true });
    await sync();
    assert.equal((await serverRows(server, "sheep"))[0].birth_date, "2026-01-02");
    assert.deepEqual(await countWaiting(database, person), { waiting: 0, refused: 0 });
  }
});

// 0.7.0 has no word for a stock that was counted, nor for a day that was worked out: it reads a purchase, and any other day.
test("0.7.0 beside counts and days that were worked out: it goes on with them, and its update keeps what waited as it was noted", async (t) => {
  const { server, farm, person, old, fresh, oldSync, newSync, update } = await besideTheLastVersion(t);
  const ewes = [];
  for (const tag of ["E-1", "E-2", "E-3"]) ewes.push(await addSheep(server, userA, farm, { tag_number: tag }));
  await newSync();

  // The owner counts a feed and a supply, finds nothing of another feed, and records a birth without a mating.
  const newFeed = (app, database, user, name, openingStock) => {
    const id = randomUUID();
    const values = { name, unit: "kg", species: null, lowStockDays: 14, notes: null, pack: null };
    return app.createFeedItem(database, { id, farmId: farm, userId: user, ...values, ...(openingStock ? { openingStock } : {}) }).then((outcome) => {
      assert.deepEqual(outcome, { ok: true });
      return id;
    });
  };
  const straw = await newFeed(feed, fresh, userA, "Straw", { movementId: randomUUID(), quantity: 40, day });
  const bran = await newFeed(feed, fresh, userA, "Bran");
  assert.deepEqual(await feed.countFeed(fresh, { farmId: farm, itemId: bran, userId: userA, onHand: 0, day }), { ok: true });
  const newSupply = async (app, database, user, name, openingStock) => {
    const id = randomUUID();
    const values = { name, species: null, everyDays: null, firstDueOn: day, unit: "L", lowStock: 5, notes: null };
    const outcome = await app.createUpkeepItem(database, {
      id,
      farmId: farm,
      userId: user,
      kind: "supply",
      ...values,
      ...(openingStock ? { openingStock } : {}),
    });
    assert.deepEqual(outcome, { ok: true });
    return id;
  };
  const diesel = await newSupply({ createUpkeepItem }, fresh, userA, "Diesel", { recordId: randomUUID(), quantity: 20, day });
  const birthOf = (eweId, tag) => ({
    ...{ id: randomUUID(), farmId: farm, eweId, matingId: null, ramId: null, lambedOn: day, stillborn: 0, notes: null },
    lambs: [{ id: randomUUID(), tag, sex: "female" }],
  });
  const first = birthOf(ewes[0], "L-1");
  assert.deepEqual(await recordBirth(fresh, { ...first, userId: userA }), { ok: true });
  await newSync();
  await oldSync();

  // The old app has the same stocks, and what it gives and corrects reaches the farm.
  const stockOn = async (app, database, id) => (await app.readFeedOverview(database, farm, day)).stocks.find((stock) => stock.item.id === id).stock;
  assert.deepEqual([await stockOn(beforeNotes, old, straw), await stockOn(beforeNotes, old, bran)], [40, 0]);
  const supplyOn = async (app, database, id) => (await app.readUpkeepEntry(database, farm, id, day)).stock;
  assert.equal(await supplyOn(itsSupplies, old, diesel), 20);
  const usage = (itemId, quantity) => ({ id: randomUUID(), farmId: farm, userId: person, itemId, kind: "usage", quantity, day, species: null, notes: null });
  assert.deepEqual(await beforeNotes.recordMovement(old, usage(straw, 5)), { ok: true });
  const [count] = (await beforeNotes.readFeedMovements(old, farm)).filter((movement) => movement.kind === "purchase" && movement.itemId === straw);
  assert.deepEqual(await beforeNotes.correctMovement(old, farm, count.id, { quantity: 42, day, species: null, notes: "Weighed again" }), { ok: true });
  await oldSync();
  await newSync();
  const counted = (await serverRows(server, "feed_movements", `id = '${count.id}'`))[0];
  assert.deepEqual([counted.quantity, counted.notes, counted.counted_after], [42, "Weighed again", 0], "what was counted stays a count");
  assert.equal((await feed.readFeedMovement(fresh, farm, count.id)).onHand, 42, "of so much as they say");
  // It gave 5 on the day of the count and does not say when: that is asked, and what was counted stands until somebody says.
  const strawNow = async () => {
    const { stock, unplaced } = (await feed.readFeedOverview(fresh, farm, day)).stocks.find((one) => one.item.id === straw);
    return [stock, unplaced, await stockOn(beforeNotes, old, straw)];
  };
  assert.deepEqual(await strawNow(), [42, 1, 37]);
  const [toPlace, ...noMore] = (await feed.readFeedMovements(fresh, farm)).filter((movement) => movement.place === "unknown");
  assert.deepEqual([toPlace.quantity, noMore], [5, []]);
  assert.deepEqual(await feed.correctMovement(fresh, farm, toPlace.id, { ...toPlace, order: "after", opened: toPlace }), { ok: true });
  await newSync();
  await oldSync();
  assert.deepEqual(await strawNow(), [37, 0, 37], "they were given after it");
  const matingOn = async (id) => (await serverRows(server, "sheep_matings", `id = '${id}'`))[0];
  assert.deepEqual([(await matingOn(first.id)).mated_on, (await matingOn(first.id)).mated_on_estimated], ["2026-07-18", 1]);

  // Without a connection it notes a first stock, a purchase, a supply, a mating and a birth: then the app is updated.
  const grain = await newFeed(beforeNotes, old, person, "Grain", { movementId: randomUUID(), quantity: 30, day });
  const oil = await newSupply(itsSupplies, old, person, "Oil", { recordId: randomUUID(), quantity: 6, day });
  const mated = randomUUID();
  const mating = {
    id: mated,
    farmId: farm,
    userId: person,
    eweId: ewes[1],
    ramId: null,
    matedOn: "2026-12-01",
    expectedOn: "2027-04-30",
    status: "mated",
    notes: null,
  };
  assert.deepEqual(await itsMatings.recordMating(old, mating), { ok: true });
  const second = birthOf(ewes[2], "L-2");
  assert.deepEqual(await itsMatings.recordBirth(old, { ...second, userId: person }), { ok: true });
  assert.deepEqual(await beforeNotes.recordMovement(old, usage(grain, 4)), { ok: true });
  const waited = await beforeNotes.countWaiting(old, person);
  const { database, sync } = await update();
  assert.deepEqual(await countWaiting(database, person), waited, "what waited is still there");
  assert.equal(await stockOn(feed, database, grain), 26);
  assert.equal((await readMatingEntry(database, farm, second.id)).dayIs, "unknown", "nobody claims to know who said a day of before");
  for (const each of [sync, newSync, sync]) await each();
  for (const [phone, user] of [
    [database, person],
    [fresh, userA],
  ]) {
    assert.deepEqual(await countWaiting(phone, user), { waiting: 0, refused: 0 });
    for (const table of ["feed_items", "feed_movements", "upkeep_items", "upkeep_records", "sheep_matings", "sheep"]) {
      assert.deepEqual(await phoneRows(phone, table), await serverRows(server, table), `${table}: also what the old app had read without all of it`);
    }
    assert.deepEqual([await stockOn(feed, phone, straw), await stockOn(feed, phone, bran), await stockOn(feed, phone, grain)], [37, 0, 26]);
    assert.deepEqual([await supplyOn({ readUpkeepEntry }, phone, diesel), await supplyOn({ readUpkeepEntry }, phone, oil)], [20, 6]);
  }
  // What it noted is what it was called then: a purchase, and a day like any other.
  const opening = (await serverRows(server, "feed_movements", `feed_item_id = '${grain}' and kind = 'purchase'`))[0];
  assert.deepEqual([opening.quantity, opening.counted_after], [30, null]);
  assert.deepEqual([(await matingOn(second.id)).mated_on_estimated, (await matingOn(mated)).mated_on_estimated], [null, null]);

  // Updated, it says so of what it notes from now on.
  const third = birthOf(ewes[1], "L-3");
  assert.deepEqual(await recordBirth(database, { ...third, matingId: mated, lambedOn: "2027-04-28", userId: person }), { ok: true });
  const oats = await newFeed(feed, database, person, "Oats", { movementId: randomUUID(), quantity: 12, day });
  const grease = await newSupply({ createUpkeepItem }, database, person, "Grease");
  assert.deepEqual(await countSupply(database, { farmId: farm, itemId: grease, userId: person, onHand: 0, day }), { ok: true });
  const later = randomUUID();
  assert.deepEqual(await recordMating(database, { ...mating, id: later, eweId: ewes[0], matedOn: "2027-05-01", expectedOn: "2027-09-28" }), { ok: true });
  await sync();
  assert.deepEqual(
    (await serverRows(server, "feed_movements", `feed_item_id = '${oats}'`)).map((row) => [row.quantity, row.counted_after]),
    [[12, 0]],
  );
  assert.deepEqual(
    (await serverRows(server, "upkeep_records", `item_id = '${grease}'`)).map((row) => [row.quantity, row.counted_after]),
    [[0, 0]],
  );
  assert.deepEqual(
    [(await matingOn(mated)).mated_on_estimated, (await matingOn(later)).mated_on_estimated],
    [0, 0],
    "a mating that somebody noted has the day they said",
  );
});

// 0.7.0 does not say of which task it made something regular (see makeRegular), so nobody can take two for one there.
test("0.7.0 makes a list regular: alone there is one washing, also when it waits as the app is updated; beside the new app both stay", async (t) => {
  const review = readFileSync("supabase/tests/contradictions-preflight.sql", "utf8");
  // Every 30 days, as the form of either app proposes it.
  const makes = async (app, database, farm, user, list) => {
    const opened = await app.readTaskEntry(database, farm, list);
    const hand = { farmId: farm, userId: user, today: day, newId: randomUUID };
    const picked = opened.list.map((animal) => animal.sheepId);
    const values = { flockGroup: "picked", name: opened.title, species: opened.species, everyDays: 30, day, picked, notes: opened.notes };
    assert.deepEqual(await app.makeRegular(database, hand, opened, values), { ok: true });
  };
  for (const isUpdated of [false, true]) {
    for (const other of [null, "comes first", "comes second"]) {
      const { server, farm, person, old, fresh, oldSync, newSync, update } = await besideTheLastVersion(t);
      const list = await addTask(server, userA, farm, { title: "Wash two", kind: "cleaning", due_on: day });
      for (const tag of ["E-1", "E-2"]) await addTaskAnimal(server, userA, farm, list, await addSheep(server, userA, farm, { tag_number: tag }));
      for (const sync of [oldSync, newSync]) await sync();
      await makes(beforeNotes, old, farm, person, list);
      if (other) await makes({ readTaskEntry, makeRegular }, fresh, farm, userA, list);
      if (other === "comes first") await newSync();

      const { database, sync } = isUpdated ? await update() : { database: old, sync: oldSync };
      const waits = () => (isUpdated ? countWaiting : beforeNotes.countWaiting)(database, person);
      assert.ok((await waits()).waiting > 0, "it is still there");
      for (const each of [sync, newSync, sync]) await each();
      const made = await serverRows(server, "upkeep_items", "deleted_at is null");
      const one = ["Wash two", 30];
      assert.deepEqual(
        made.map((row) => [row.name, row.every_days]),
        other ? [one, one] : [one],
      );
      assert.equal((await serverRows(server, "upkeep_item_animals", "deleted_at is null")).length, made.length * 2);
      assert.deepEqual(await serverRows(server, "farm_tasks", "deleted_at is null"), []);
      assert.deepEqual(
        [await waits(), await countWaiting(fresh, userA)],
        [
          { waiting: 0, refused: 0 },
          { waiting: 0, refused: 0 },
        ],
      );
      const listed = async () =>
        (await server.query(review)).rows.filter(({ issue }) => issue.endsWith("regular_twice")).map((row) => `${row.issue} ${row.record_id}`);
      assert.deepEqual(await listed(), other ? made.map((row) => `possible_regular_twice ${row.id}`).sort() : []);

      // Somebody removes one of the two: that is all there is to do, on both phones.
      if (!other) continue;
      assert.deepEqual(await removeUpkeepItem(fresh, farm, made[0].id), { ok: true });
      for (const each of [newSync, sync]) await each();
      assert.deepEqual(await listed(), []);
      for (const phone of [database, fresh]) {
        const left = await phone.all("select id, local_state from upkeep_items where deleted_at is null");
        assert.deepEqual(left, [{ id: made[1].id, local_state: "synced" }]);
      }
    }
  }
});

// The payment of a sale that a worker took back, read by the owner on 0.7.0 and on another phone.
async function withALoosePayment(t, other) {
  const kit = await besideTheLastVersion(t, userA);
  const { server, farm, old, fresh, oldSync, newSync } = kit;
  const ram = await addSheep(server, userA, farm, { tag_number: "R-1", sex: "male" });
  await newSync();
  assert.ok((await recordExit(fresh, farm, ram, { kind: "sold", day: "2026-10-01", salePrice: 80000, terms: { received: 50000, buyer: "Ousmane" } })).ok);
  await newSync();
  const [{ termsId }] = (await readSales(fresh, farm)).sales;
  const payment = randomUUID();
  const shares = [{ id: payment, termsId, amount: 20000 }];
  assert.ok((await recordPayment(fresh, { farmId: farm, userId: userA, shares, day: "2026-10-10", notes: null })).ok);
  await newSync();
  const back = "update public.sheep set status = 'alive', sale_date = null, sale_id = null where id = $1";
  assert.ok((await asUser(server, userB, () => server.query(back, [ram]))).ok);
  for (const sync of [newSync, oldSync]) await sync();
  assert.deepEqual(
    (await beforeNotes.readSales(old, farm)).loose.map((one) => one.id),
    [payment],
  );
  assert.deepEqual(
    (await readSales(fresh, farm)).loose.map((one) => one.id),
    [payment],
  );
  assert.deepEqual(await beforeNotes.settlePayment(old, farm, payment, { newId: randomUUID(), termsId: null }), { ok: true });
  assert.deepEqual(await other(kit, payment), { ok: true });
  const incomes = async () => (await serverRows(server, "finance_entries", "deleted_at is null")).map((row) => [row.amount, row.replaces_id]);
  const income = async (app, database) => app.totalsOf(await app.readMoney(database, farm, app.allDays)).income;
  return { ...kit, payment, incomes, income };
}
const itsMoney = { readMoney, totalsOf, allDays };

test("one payment, settled on 0.7.0 and on the new app without a connection, is one income, whoever is first", async (t) => {
  for (const oldFirst of [true, false]) {
    const { old, fresh, payment, oldSync, newSync, incomes, income } = await withALoosePayment(t, ({ fresh: phone, farm }, id) =>
      settlePayment(phone, farm, id, { termsId: null }),
    );
    const [first, last] = oldFirst ? [oldSync, newSync] : [newSync, oldSync];
    for (const sync of [first, last, first, last]) await sync();
    assert.deepEqual(await incomes(), [[20000, payment]]);
    // Whoever came second is told that it is settled, and gives theirs up.
    const [oldWaits, newWaits] = [await beforeNotes.countWaiting(old, userA), await countWaiting(fresh, userA)];
    assert.deepEqual([oldWaits, newWaits][oldFirst ? 0 : 1], { waiting: 0, refused: 0 });
    assert.deepEqual([oldWaits, newWaits][oldFirst ? 1 : 0], { waiting: 0, refused: 1 });
    assert.equal(await income(itsMoney, fresh), 20000, "a refused entry counts nowhere in the new app");
    if (oldFirst) {
      const { fresh: database, farm } = { fresh, farm: (await fresh.first("select id from farms")).id };
      const conflict = await reviewConflict(database, farm, true);
      assert.equal(conflict.reason, "paymentSettled");
      assert.equal(await restoreConflict(database, farm, conflict), true);
      await newSync();
      assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
      assert.equal(await income(itsMoney, database), 20000);
    }
  }
});

test("one payment, settled on two phones that both still have 0.7.0, is one income, also when the first of them drops half way", async (t) => {
  for (const drops of [false, true]) {
    let second;
    const kit = await withALoosePayment(t, async ({ server, farm }, id) => {
      second = beforeNotes.createLocalDatabase(openNodeDatabase().driver);
      await beforeNotes.migrate(second, beforeNotes.localSchema);
      assert.deepEqual(await beforeNotes.syncAccount(second, { sendChange: changesFor(server, userA), fetchPage: pagesFor(server, userA) }, userA), {
        ok: true,
      });
      return beforeNotes.settlePayment(second, farm, id, { newId: randomUUID(), termsId: null });
    });
    const { server, old, oldSync, newSync, fresh, incomes, income } = kit;
    const api = { sendChange: changesFor(server, userA), fetchPage: pagesFor(server, userA) };
    const secondSync = async () => assert.deepEqual(await beforeNotes.syncAccount(second, api, userA), { ok: true });
    if (drops) {
      // The payment is taken back, and what it was does not get there yet.
      let sent = 0;
      const sendChange = async (request) => ((sent += 1) > 1 ? { ok: false, error: "offline" } : api.sendChange(request));
      assert.deepEqual(await beforeNotes.syncAccount(old, { ...api, sendChange }, userA), { ok: false, error: "offline" });
      assert.deepEqual(await incomes(), []);
    } else {
      await oldSync();
    }
    for (const sync of [secondSync, oldSync, secondSync, newSync]) await sync();
    assert.deepEqual(await incomes(), [[20000, kit.payment]], "the farm has it once");
    assert.equal(await income(itsMoney, fresh), 20000);

    // Whoever came second is told that it was not taken. Given up there, both phones have what the farm has.
    const late = drops ? old : second;
    for (const phone of [old, second]) assert.deepEqual(await beforeNotes.countWaiting(phone, userA), { waiting: 0, refused: phone === late ? 1 : 0 });
    const [{ id }] = await late.all("select id from finance_entries where local_state = 'refused'");
    assert.equal(await beforeNotes.undoEntryChange(late, id), true);
    for (const sync of [secondSync, oldSync]) await sync();
    for (const phone of [old, second]) assert.equal(await income(beforeNotes, phone), 20000);
  }
});

test("a payment that was settled on 0.7.0 and waits as the app is updated is still settled once", async (t) => {
  for (const updatedFirst of [true, false]) {
    const { payment, update, newSync, incomes, income } = await withALoosePayment(t, ({ fresh, farm }, id) =>
      settlePayment(fresh, farm, id, { termsId: null }),
    );
    const { database, sync } = await update();
    assert.deepEqual(await countWaiting(database, userA), { waiting: 2, refused: 0 }, "what waited is still there");
    assert.equal(await income(itsMoney, database), 20000);
    for (const each of updatedFirst ? [sync, newSync, sync] : [newSync, sync, newSync]) await each();
    assert.deepEqual(await incomes(), [[20000, payment]]);
    assert.equal(await income(itsMoney, database), 20000);
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: updatedFirst ? 0 : 1 });
  }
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

// Every column that a server has of a table, whatever the app of today reads of it.
const allOf = async (server, table) =>
  (await server.query(`select coalesce(json_agg(found), '[]'::json) as rows from (select * from public.${table} order by 1) found`)).rows[0].rows;

// A farm as 0040 left it: what 0041 to 0047 and versions 23 and 24 of the phone make of it. Nobody has
// an app of that step: its rows are written here as it wrote them. A count says what was seen and all
// that was known to have been used before it, and what had been used that day.
async function farmOf0040(t) {
  const step = files.findIndex((file) => path.basename(file).startsWith("0041_"));
  const server = await createDatabase(files.slice(0, step), projectDefaults.current);
  t.after(() => server.close());
  const farm = await createFarm(server, userA, "Baobab");
  await join(server, userA, farm, userB, "Moussa");
  const as = async (sql, values) => {
    const outcome = await asUser(server, userA, () => server.query(sql, values));
    assert.ok(outcome.ok, outcome.error);
    return outcome.result;
  };
  const moves = async (table, column, item, on, kind, quantity, countedAfter = null, id = randomUUID()) => {
    const dayColumn = table === "feed_movements" ? "recorded_on" : "done_on";
    await as(`insert into public.${table} (id, farm_id, ${column}, kind, ${dayColumn}, quantity, counted_after) values ($1, $2, $3, $4, $5, $6, $7)`, [
      ...[id, farm, item, kind, on, quantity, countedAfter],
    ]);
    // It was noted on that day.
    await server.query(`update public.${table} set created_at = ($2 || 'T10:00:00Z')::timestamptz where id = $1`, [id, on]);
    return id;
  };
  const feeds = {};
  for (const name of ["Hay", "Straw", "Bran", "Salt", "Bought after"]) feeds[name] = await addFeedItem(server, userA, farm, { name, low_stock_days: 3 });
  const fuel = {};
  for (const name of ["Diesel", "Oil"])
    fuel[name] = await addUpkeep(server, userA, farm, { kind: "supply", name, unit: "L", low_stock: 2, essential: true, every_days: null });
  const ids = {};
  for (const [table, column, items] of [
    ["feed_movements", "feed_item_id", { clear: feeds.Hay, unclear: feeds.Straw }],
    ["upkeep_records", "item_id", { clear: fuel.Diesel, unclear: fuel.Oil }],
  ]) {
    // 20.5 were seen on the 10th, once 3 had been used, and 16 were used on the 12th.
    await moves(table, column, items.clear, "2026-12-10", "usage", 3);
    ids[items.clear] = await moves(table, column, items.clear, "2026-12-10", "purchase", 23.5, 3, countId(items.clear));
    await moves(table, column, items.clear, "2026-12-12", "usage", 16);
    // 40 were used on the 14th. The count of the 15th says 40, with or without them: nobody can tell any more.
    await moves(table, column, items.unclear, "2026-12-14", "usage", 40);
    ids[items.unclear] = await moves(table, column, items.unclear, day, "purchase", 40, 0, countId(items.unclear));
  }
  ids[feeds.Bran] = await moves("feed_movements", "feed_item_id", feeds.Bran, "2026-12-09", "purchase", 0, 0, countId(feeds.Bran));
  await moves("feed_movements", "feed_item_id", feeds.Salt, "2026-12-01", "purchase", 50);
  const bought = await moves("feed_movements", "feed_item_id", feeds["Bought after"], "2026-12-01", "purchase", 60, 0, countId(feeds["Bought after"]));
  await as("insert into public.feed_purchase_costs (movement_id, farm_id, total_cost) values ($1, $2, 12000)", [bought, farm]);
  // A cleaning that was planned for the 17th by its name, twice, and a care that two people were told of.
  const shelter = await addUpkeep(server, userA, farm, { name: "Shelter A", every_days: 7, first_due_on: "2026-12-08" });
  for (const title of ["Clean: Shelter A", "Nettoyer : Shelter A"]) await addTask(server, userA, farm, { title, kind: "cleaning", due_on: "2026-12-17" });
  const samba = await addSheep(server, userA, farm, { tag_number: "014" });
  await addHealthRecord(server, userA, farm, samba, { title: "PPR", recorded_on: "2026-06-15", next_due_on: day });
  await server.query("select private.notifications_tick($1::timestamptz, '1 hour')", [`${day}T07:00:00Z`]);
  await server.query(
    `insert into public.notifications (farm_id, user_id, kind, category, priority, item_key, stage, day, details, created_at)
     values ($1, $2, 'care', 'health', 'high', $3, 'today', $4, $5, $6)`,
    [
      farm,
      userA,
      `care:vaccination:${day}:ppr`,
      day,
      JSON.stringify({ care: "vaccination", title: "PPR", count: 1, sheep: samba, tag: "014" }),
      `${day}T07:00:00Z`,
    ],
  );
  // Two of the days on which a buyer was to pay are over.
  for (const [tag, due, price] of [
    ["R-1", "2026-12-01", 20000],
    ["R-2", "2026-12-14", 50000],
  ]) {
    const ram = await addSheep(server, userA, farm, { tag_number: tag, sex: "male" });
    await as("update public.sheep set status = 'sold', sale_date = '2026-11-15' where id = $1", [ram]);
    const [{ sale_id: sale }] = (await server.query("select sale_id from public.sheep where id = $1", [ram])).rows;
    await setPrices(server, userA, farm, ram, {
      sale_price: price,
      sale_terms: JSON.stringify({ id: randomUUID(), sale, received: 0, buyer: "Ousmane", due }),
    });
  }
  const goesOn = async () => {
    for (const migration of files.slice(step)) await applyMigration(server, migration);
  };
  return { server, farm, feeds, fuel, ids, bought, shelter, samba, moves, goesOn };
}

test("a farm of 0040 goes on to 0047: what was seen stays where it can be told, and nobody claims the rest", async (t) => {
  const { server, farm, feeds, fuel, ids, bought, goesOn } = await farmOf0040(t);
  const tables = ["feed_movements", "upkeep_records", "farm_tasks", "notifications", "sheep_prices", "sheep_health_records"];
  const before = Object.fromEntries(await Promise.all(tables.map(async (table) => [table, await allOf(server, table)])));
  await goesOn();

  const added = {
    feed_movements: ["on_hand", "happened_at"],
    upkeep_records: ["on_hand", "happened_at"],
    farm_tasks: ["planned_item_id", "planned_act", "plan_id", "planned_after", "notes_by"],
    notifications: ["animals", "asked_by"],
  };
  for (const table of tables) {
    const now = (await allOf(server, table)).map((row) => Object.fromEntries(Object.entries(row).filter(([column]) => !added[table]?.includes(column))));
    const said = before[table].map((row) => (row.id === bought ? { ...row, counted_after: null } : row));
    const plain = (rows) => rows.map(({ updated_at: _moment, ...row }) => row);
    assert.deepEqual(plain(now), plain(said), `${table}: every row is there, with its id and what it said`);
  }
  const rowsOf = async (table) => Object.fromEntries((await serverRows(server, table)).map((row) => [row.id, row]));
  const [movements, records] = [await rowsOf("feed_movements"), await rowsOf("upkeep_records")];
  assert.deepEqual(
    [
      movements[ids[feeds.Hay]],
      records[ids[fuel.Diesel]],
      movements[ids[feeds.Bran]],
      movements[ids[feeds.Straw]],
      records[ids[fuel.Oil]],
      movements[bought],
    ].map((row) => row.on_hand),
    [20.5, 20.5, 0, null, null, null],
  );
  const left = async (id) => {
    const [row] = (await server.query("select left_now::float8 as left, unplaced::int as unplaced from private.stock_left($1)", [id])).rows;
    return [row.left, row.unplaced];
  };
  assert.deepEqual(
    [await left(feeds.Hay), await left(fuel.Diesel)],
    [
      [4.5, 0],
      [4.5, 0],
    ],
  );
  assert.deepEqual(
    [await left(feeds.Straw), await left(fuel.Oil)],
    [
      [null, 0],
      [null, 0],
    ],
    "to count again: neither 40 nor nothing",
  );
  assert.deepEqual(
    [await left(feeds.Bran), await left(feeds.Salt), await left(feeds["Bought after"])],
    [
      [0, 0],
      [50, 0],
      [60, 0],
    ],
  );
  const { rows: candidates } = await server.query(
    "select kind, state, details ->> 'name' as name from private.reminder_items($1, $2::date) where kind in ('feed', 'supply') order by name",
    [farm, day],
  );
  assert.deepEqual(
    candidates.map((one) => `${one.name} ${one.state}`),
    ["Bran empty", "Hay low"],
    "what is known to be out, or nearly, is still told, and what nobody can tell alarms nobody",
  );

  for (const table of ["farm_tasks", "notifications"]) {
    const filled = (await serverRows(server, table)).flatMap((row) => added[table].filter((column) => row[column] !== null));
    assert.deepEqual(filled, [], "a name says nothing of what a task was planned from, nor an old notification of whom it was for");
  }
  const { rows: owed } = await server.query("select amounts from private.money_owed($1, $2)", [farm, day]);
  assert.deepEqual(owed, [{ amounts: { late: 70000, since: "2026-12-01", lateDays: 2, total: 70000 } }]);
});

test("a phone of that step, with counts, uses, a correction and a planned cleaning that wait, keeps each as it was meant", async (t) => {
  const { server, farm, feeds, fuel, ids, shelter, goesOn } = await farmOf0040(t);
  const database = createLocalDatabase(openNodeDatabase().driver);
  await migrate(database, localSchema.slice(0, 22));
  // As a sync of that step left it: the rows of the farm, in the columns that it had.
  const readFeeds = async () => {
    for (const table of [
      "farms",
      "farm_members",
      "feed_items",
      "feed_movements",
      "upkeep_items",
      "upkeep_records",
      "farm_tasks",
      "sheep",
      "sheep_health_records",
      "notifications",
    ]) {
      const columns = (await database.all("select name from pragma_table_info(?)", [table]))
        .map((column) => column.name)
        .filter((name) => !name.startsWith("local_"));
      for (const row of await allOf(server, table)) {
        const values = columns.map((column) => (typeof row[column] === "boolean" ? Number(row[column]) : (row[column] ?? null)));
        await database.run(`insert into ${table} (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`, values);
      }
    }
  };
  await database.run("insert into local_meta (key, value) values ('account', ?)", [userB]);
  await readFeeds();
  await goesOn();

  // What it noted on the 15th without a connection, as it wrote it: a new feed that was counted first and used
  // then, more use of the hay, a correction of what was counted of the hay, and a cleaning planned by its name.
  const at = `${day}T09:00:00.000Z`;
  const later = `${day}T16:00:00.000Z`;
  const maize = randomUUID();
  const waits = async (table, row, changes = null) => {
    const columns = Object.keys(row);
    await database.run(
      `insert into ${table} (${columns.join(", ")}, local_state, local_revision, local_changes) values (${columns.map(() => "?").join(", ")}, 'pending', 1, ?)`,
      [...Object.values(row), changes && JSON.stringify(changes)],
    );
  };
  await waits("feed_items", { id: maize, farm_id: farm, name: "Maize", unit: "kg", low_stock_days: 3, created_at: at });
  const movement = (feedItemId, kind, quantity, moment, values = {}) =>
    waits("feed_movements", { id: randomUUID(), farm_id: farm, feed_item_id: feedItemId, kind, quantity, recorded_on: day, created_at: moment, ...values });
  await movement(maize, "purchase", 30, at, { id: countId(maize), counted_after: 0 });
  await movement(maize, "usage", 12, later);
  await movement(feeds.Hay, "usage", 2, later);
  await database.run("update feed_movements set quantity = 24.5, local_state = 'pending', local_revision = 1, local_changes = ? where id = ?", [
    JSON.stringify({ quantity: 23.5, counted_after: 3 }),
    ids[feeds.Hay],
  ]);
  await waits("farm_tasks", { id: randomUUID(), farm_id: farm, title: "Nettoyer : Shelter A", kind: "cleaning", due_on: "2026-12-20", created_at: at });
  const waited = await countWaiting(database, userB);
  assert.deepEqual(waited, { waiting: 6, refused: 0 });

  assert.deepEqual(await migrate(database, localSchema), { from: 22, to: localSchema.length });
  assert.deepEqual(await countWaiting(database, userB), waited, "what waited is still there");
  const stocks = async (phone) => {
    const seen = (await feed.readFeedOverview(phone, farm, day)).stocks.map((one) => [one.item.name, one.stock, one.state.status]);
    return Object.fromEntries(seen.map(([name, stock, status]) => [name, [stock, status]]));
  };
  const itself = await stocks(database);
  assert.deepEqual([itself.Maize[0], itself.Hay[0]], [18, 3.5], "30 less 12, and 21.5 less 16 and 2: the correction is of what was seen");
  // Before it has heard anything of the farm as well: what nobody can tell is not known, and nothing is guessed.
  assert.deepEqual(
    [itself.Straw, itself.Bran],
    [
      [null, "unknown"],
      [0, "empty"],
    ],
  );
  const supplyLeft = async (id) => (await readUpkeepEntry(database, farm, id, day)).stock;
  assert.deepEqual([await supplyLeft(fuel.Oil), await supplyLeft(fuel.Diesel)], [null, 4.5]);

  const owner = createLocalDatabase(openNodeDatabase().driver);
  await migrate(owner, localSchema);
  const syncOf = (phone, user) => async () =>
    assert.deepEqual(await syncAccount(phone, { sendChange: changesFor(server, user), fetchPage: pagesFor(server, user) }, user), { ok: true });
  const [theirs, mine] = [syncOf(database, userB), syncOf(owner, userA)];
  for (const sync of [mine, theirs, mine, theirs]) await sync();
  for (const [phone, user] of [
    [database, userB],
    [owner, userA],
  ]) {
    assert.deepEqual(await countWaiting(phone, user), { waiting: 0, refused: 0 });
    const seen = await stocks(phone);
    assert.deepEqual([seen.Maize[0], seen.Hay[0], seen.Bran[0], seen.Straw[0], seen.Salt[0]], [18, 3.5, 0, null, 50]);
    assert.deepEqual([seen.Bran[1], seen.Straw[1]], ["empty", "unknown"]);
    for (const table of ["feed_movements", "upkeep_records", "farm_tasks"])
      assert.deepEqual(await phoneRows(phone, table), await serverRows(server, table), table);
    // A day that somebody planned by the name alone is free for the work itself: nothing is taken for it, nor merged.
    assert.deepEqual((await readUpkeepEntry(phone, farm, fuel.Diesel, day)).stock, 4.5);
  }
  assert.equal((await feed.readFeedMovement(owner, farm, ids[feeds.Hay])).onHand, 21.5);
  const planned = { item: shelter, act: "done" };
  const again = {
    ...{ id: randomUUID(), farmId: farm, userId: userA, animals: [], title: "Clean: Shelter A", kind: "cleaning" },
    species: null,
    dueOn: "2026-12-17",
    health: null,
    notes: null,
    planned,
  };
  assert.deepEqual(await createTask(owner, again), { ok: true });
  assert.equal((await createTask(owner, { ...again, title: "Nettoyer : Shelter A" })).error, "planned");
  await mine();
  assert.equal((await serverRows(server, "farm_tasks", "deleted_at is null")).length, 4);
});

test("0.7.0 beside a cleaning that is planned from its entry: a task like the others, and its update knows which one it is", async (t) => {
  const { server, farm, old, fresh, oldSync, newSync, update } = await besideTheLastVersion(t);
  const today = new Date().toISOString().slice(0, 10);
  const inDays = (days) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  const shelter = await addUpkeep(server, userA, farm, { name: "Shelter A", every_days: 7, first_due_on: today });
  await newSync();
  const plans = (database, user, title, dueOn) =>
    createTask(database, {
      ...{ id: randomUUID(), farmId: farm, userId: user, animals: [], title, kind: "cleaning", species: null, dueOn, health: null, notes: null },
      planned: { item: shelter, act: "done" },
    });
  assert.deepEqual(await plans(fresh, userA, "Clean: Shelter A", inDays(2)), { ok: true });
  assert.deepEqual(await plans(fresh, userA, "Clean: Shelter A", inDays(4)), { ok: true });
  await newSync();
  await oldSync();
  const [first, second] = await beforeNotes.readTasks(old, farm);
  assert.deepEqual([first.title, first.dueOn, second.dueOn], ["Clean: Shelter A", inDays(2), inDays(4)]);

  // It puts the second one off to the day of the first: the farm keeps one, and the old app is left with that one.
  assert.deepEqual(await beforeNotes.correctTask(old, farm, second.id, { ...second, dueOn: inDays(2), notes: "Bring lime", opened: second }), { ok: true });
  for (const sync of [oldSync, newSync, oldSync]) await sync();
  assert.deepEqual(await beforeNotes.countWaiting(old, userB), { waiting: 0, refused: 0 });
  assert.deepEqual(
    (await beforeNotes.readTasks(old, farm)).map((task) => [task.id, task.dueOn, task.notes]),
    [[first.id, inDays(2), "Bring lime"]],
  );

  // It does the one that is left, and takes that back: neither is lost, and there is one again.
  assert.deepEqual(await beforeNotes.completeTask(old, farm, first.id, true), { ok: true });
  await oldSync();
  await newSync();
  assert.deepEqual(await plans(fresh, userA, "Clean: Shelter A", inDays(2)), { ok: true }, "done, it can be planned once more");
  assert.deepEqual(await beforeNotes.completeTask(old, farm, first.id, false), { ok: true });
  for (const sync of [newSync, oldSync, newSync, oldSync]) await sync();
  const open = await serverRows(server, "farm_tasks", "deleted_at is null and completed_at is null");
  assert.equal(open.length, 1);
  assert.deepEqual(await beforeNotes.countWaiting(old, userB), { waiting: 0, refused: 0 });

  // What it had read says from which entry it is once the app is updated, though nothing of it has changed since.
  const { database, sync } = await update();
  await sync();
  assert.deepEqual(await phoneRows(database, "farm_tasks"), await serverRows(server, "farm_tasks"));
  assert.deepEqual(await plans(database, userB, "Nettoyer : Shelter A", inDays(2)), { ok: false, error: "planned", task: open[0].id });
});

const todayIs = () => new Date().toISOString().slice(0, 10);
const daysFrom = (start) => (days) => new Date(Date.parse(`${start}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
// What a phone with the app of today has to do of one entry: what was planned of it, and the next time by itself.
const toDoOf = async (database, farm, item, on) =>
  itemsOf(await readBoard(database, farm, on)).flatMap((row) =>
    row.source === "task" && row.task.planned?.item === item
      ? [`planned ${row.day}${row.task.turn ? ", its turn" : ""}`]
      : row.source === "upkeep" && row.itemId === item && row.need === "done"
        ? [`by itself ${row.day}`]
        : [],
  );

// It knows nothing of an entry and its task being one, and shows both lines. Whichever of them somebody ends there, the farm
// and the app of today have it done, once; and taken back there, it is to do again.
test("0.7.0 beside a cleaning whose day comes to be the one it was planned for: done there by either line, it is done", async (t) => {
  const today = todayIs();
  const inDays = daysFrom(today);
  for (const line of ["the task", "the entry"]) {
    for (const oldFirst of [true, false]) {
      const { server, farm, old, fresh, oldSync, newSync, update } = await besideTheLastVersion(t);
      const shelter = await addUpkeep(server, userA, farm, { name: "Shelter A", every_days: 7, first_due_on: inDays(-2) });
      await newSync();
      const last = { id: randomUUID(), farmId: farm, itemId: shelter, userId: userA, act: "done", day: inDays(-2), notes: null };
      assert.deepEqual(await recordUpkeep(fresh, last), { ok: true });
      const plan = { id: randomUUID(), farmId: farm, userId: userA, animals: [], title: "Clean: Shelter A", kind: "cleaning", species: null };
      await newSync();
      await oldSync();
      // Planned for today with the app of today. And the other phone, which has not heard of it, has it come back today.
      assert.deepEqual(await createTask(fresh, { ...plan, dueOn: today, health: null, notes: "Bring lime", planned: { item: shelter, act: "done" } }), {
        ok: true,
      });
      const { name, species, firstDueOn, notes } = await itsSupplies.readUpkeepEntry(old, farm, shelter, today);
      const opened = { name, species, everyDays: 7, firstDueOn, notes };
      assert.deepEqual(await itsSupplies.correctUpkeepItem(old, farm, shelter, { ...opened, everyDays: 2, opened }), { ok: true });
      for (const sync of oldFirst ? [oldSync, newSync, oldSync] : [newSync, oldSync, newSync]) await sync();
      assert.deepEqual(await toDoOf(fresh, farm, shelter, today), [`planned ${today}, its turn`]);
      const [task] = await beforeNotes.readTasks(old, farm);
      assert.deepEqual([task.dueOn, task.notes], [today, "Bring lime"]);
      assert.equal((await itsSupplies.readUpkeepEntry(old, farm, shelter, today)).dueOn, today, "two lines there");

      const done = { id: randomUUID(), farmId: farm, itemId: shelter, userId: userB, need: "done", day: today };
      const does = async (isDone) => {
        if (line === "the task") return beforeNotes.completeTask(old, farm, task.id, isDone);
        return isDone ? itsSupplies.markUpkeepDone(old, done) : itsSupplies.removeUpkeepRecord(old, farm, done.id);
      };
      const both = oldFirst ? [oldSync, newSync, oldSync] : [newSync, oldSync, newSync, oldSync];
      assert.deepEqual(await does(true), { ok: true });
      for (const sync of both) await sync();
      assert.deepEqual(await toDoOf(fresh, farm, shelter, today), [`by itself ${inDays(2)}`], `${line}, and nothing of it is left`);
      assert.deepEqual(await toDoOf(fresh, farm, shelter, inDays(2)), [`by itself ${inDays(2)}`]);
      assert.notEqual((await beforeNotes.readTasks(old, farm))[0].completedAt, null);
      assert.deepEqual(await beforeNotes.countWaiting(old, userB), { waiting: 0, refused: 0 });
      assert.deepEqual(await does(false), { ok: true });
      for (const sync of both) await sync();
      assert.deepEqual(await toDoOf(fresh, farm, shelter, today), [`planned ${today}, its turn`], `${line}, taken back`);
      assert.equal((await beforeNotes.readTasks(old, farm))[0].completedAt, null);

      // Once it is updated, one line is there too.
      const { database, sync } = await update();
      await sync();
      assert.deepEqual(await toDoOf(database, farm, shelter, today), [`planned ${today}, its turn`]);
      for (const table of ["farm_tasks", "upkeep_items", "upkeep_records"])
        assert.deepEqual(await phoneRows(database, table), await serverRows(server, table), table);
    }
  }
});

test("0.7.0 beside two opposite notes of one cleaning: it has both as one text, and loses neither with what it says of the task", async (t) => {
  const today = todayIs();
  const inDays = daysFrom(today);
  const { server, farm, old, fresh, oldSync, newSync, update } = await besideTheLastVersion(t);
  const shelter = await addUpkeep(server, userA, farm, { name: "Shelter A", every_days: 30, first_due_on: inDays(20) });
  const third = createLocalDatabase(openNodeDatabase().driver);
  await migrate(third, localSchema);
  const itsApi = { sendChange: changesFor(server, userB), fetchPage: pagesFor(server, userB) };
  const thirdSync = async () => assert.deepEqual(await syncAccount(third, itsApi, userB), { ok: true });
  for (const sync of [newSync, thirdSync]) await sync();
  const plans = (database, user, title, notes) =>
    createTask(database, {
      ...{ id: randomUUID(), farmId: farm, userId: user, animals: [], title, kind: "cleaning", species: null, dueOn: inDays(3), health: null, notes },
      planned: { item: shelter, act: "done" },
    });
  const [stay, move] = ["do not move the mats\nthey are wet", "move the mats"];
  assert.deepEqual(await plans(fresh, userA, "Clean: Shelter A", stay), { ok: true });
  assert.deepEqual(await plans(third, userB, "Nettoyer : Shelter A", move), { ok: true });
  for (const sync of [newSync, thirdSync, newSync, oldSync]) await sync();
  const ofEach = [
    { by: userA, text: stay },
    { by: userB, text: move },
  ];
  const seen = async (database) => (await readTasks(database, farm)).map((task) => [task.dueOn, task.notesBy]);
  for (const phone of [fresh, third]) assert.deepEqual(await seen(phone), [[inDays(3), ofEach]]);

  const [task] = await beforeNotes.readTasks(old, farm);
  assert.equal(task.notes, `${stay}\n${move}`);
  // Put off and given an hour there, it has both notes still, each with its name. Written anew there, it has that one, of whoever wrote it.
  assert.deepEqual(
    await beforeNotes.correctTask(old, farm, task.id, { ...task, dueOn: inDays(4), plan: { ...beforeNotes.noPlan, dueAt: "15:00" }, opened: task }),
    {
      ok: true,
    },
  );
  for (const sync of [oldSync, newSync, thirdSync]) await sync();
  for (const phone of [fresh, third]) assert.deepEqual(await seen(phone), [[inDays(4), ofEach]]);
  const [{ notes: _before, ...now }] = await beforeNotes.readTasks(old, farm);
  assert.deepEqual(await beforeNotes.correctTask(old, farm, task.id, { ...now, notes: "The mats stay", opened: { ...now, notes: _before } }), { ok: true });
  for (const sync of [oldSync, newSync, thirdSync]) await sync();
  for (const phone of [fresh, third]) {
    assert.deepEqual(
      (await readTasks(phone, farm)).map((one) => [one.notes, one.notesBy]),
      [["The mats stay", undefined]],
    );
  }
  assert.deepEqual(await beforeNotes.countWaiting(old, userB), { waiting: 0, refused: 0 });

  const { database, sync } = await update();
  await sync();
  assert.deepEqual(await phoneRows(database, "farm_tasks"), await serverRows(server, "farm_tasks"));
});

// The step before the last one: what it had planned, written and done without a connection as the phone goes on to the last one.
test("a phone of the step before, with a plan, a note, a cleaning and a seen notification that wait, keeps each as it was said", async (t) => {
  const today = todayIs();
  const inDays = daysFrom(today);
  const { server, farm, fresh, newSync } = await besideTheLastVersion(t);
  const places = {};
  for (const name of ["Shelter A", "Shelter B", "Shelter C"]) {
    places[name] = await addUpkeep(server, userA, farm, { name, every_days: 2, first_due_on: inDays(20) });
  }
  const ewe = await addSheep(server, userA, farm, { tag_number: "014" });
  await addHealthRecord(server, userA, farm, ewe, { title: "PPR", recorded_on: inDays(-90), next_due_on: today });
  const [{ id: shot }] = await serverRows(server, "sheep_health_records");
  await server.query(
    `insert into public.notifications (farm_id, user_id, kind, category, priority, item_key, stage, day, details, animals, asked_by, created_at)
     values ($1, $2, 'care', 'health', 'high', $3, 'today', $4, $5, $6, $7, $8)`,
    [
      ...[farm, userB, `care:vaccination:${today}:ppr`, today, JSON.stringify({ care: "vaccination", title: "PPR", count: 1, sheep: ewe, tag: "014" })],
      ...[ewe, `${ewe}/${shot}`, `${today}T07:00:00Z`],
    ],
  );
  await newSync();
  const title = (name) => `Clean: ${name}`;
  const values = { farmId: farm, userId: userA, animals: [], kind: "cleaning", species: null, health: null };
  const plans = (name, dueOn, notes) =>
    createTask(fresh, { ...values, id: randomUUID(), title: title(name), dueOn, notes, planned: { item: places[name], act: "done" } });
  assert.deepEqual(await plans("Shelter B", inDays(3), "Bring lime"), { ok: true });
  assert.deepEqual(await plans("Shelter C", inDays(4), "With soap"), { ok: true });
  await newSync();

  // The phone as that step left it, with the rows that it had read.
  const database = createLocalDatabase(openNodeDatabase().driver);
  await migrate(database, localSchema.slice(0, 23));
  await database.run("insert into local_meta (key, value) values ('account', ?)", [userB]);
  for (const table of ["farms", "farm_members", "upkeep_items", "farm_tasks", "sheep", "sheep_health_records", "notifications"]) {
    const columns = (await database.all("select name from pragma_table_info(?)", [table])).map(({ name }) => name).filter((name) => !name.startsWith("local_"));
    for (const row of await allOf(server, table)) {
      const had = columns.map((column) => (typeof row[column] === "boolean" ? Number(row[column]) : (row[column] ?? null)));
      await database.run(`insert into ${table} (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`, had);
    }
  }
  const rowOf = async (name) => (await database.all("select id, notes from farm_tasks where planned_item_id = ?", [places[name]]))[0];
  const [ofB, ofC] = [await rowOf("Shelter B"), await rowOf("Shelter C")];
  const mine = { id: plannedId(places["Shelter A"], "done", inDays(3), 1), plan_id: randomUUID() };
  await database.run(
    `insert into farm_tasks (id, farm_id, title, kind, due_on, notes, planned_item_id, planned_act, plan_id, important, created_at, local_state, local_revision)
     values (?, ?, ?, 'cleaning', ?, 'move the mats', ?, 'done', ?, 0, ?, 'pending', 1)`,
    [mine.id, farm, title("Shelter A"), inDays(3), places["Shelter A"], mine.plan_id, `${today}T08:00:00.000Z`],
  );
  const changes = (id, set, before) =>
    database.run(
      `update farm_tasks set ${Object.keys(set)
        .map((column) => `${column} = ?`)
        .join(", ")}, local_state = 'pending', local_revision = 1, local_changes = ? where id = ?`,
      [...[...Object.values(set), JSON.stringify(before), id]],
    );
  await changes(ofB.id, { notes: "Bring lime and brushes" }, { notes: "Bring lime" });
  const note = randomUUID();
  await changes(ofC.id, { completed_at: `${today}T09:00:00.000Z`, note_id: note }, { completed_at: null, note_id: null });
  const read = `${today}T09:30:00.000Z`;
  await database.run("update notifications set read_at = ?, local_state = 'pending', local_revision = 1, local_changes = ?", [read, '{"read_at":null}']);
  const waited = await countWaiting(database, userB);
  assert.deepEqual(waited, { waiting: 3, refused: 0 }, "what a person has read is not counted");

  // Meanwhile the owner plans the same for the first one, with the opposite beside it.
  assert.deepEqual(await plans("Shelter A", inDays(3), "do not move the mats"), { ok: true });
  await newSync();
  assert.deepEqual(await migrate(database, localSchema), { from: 23, to: localSchema.length });
  assert.deepEqual(await countWaiting(database, userB), waited, "what waited is still there");
  const api = { sendChange: changesFor(server, userB), fetchPage: pagesFor(server, userB) };
  const sync = async () => assert.deepEqual(await syncAccount(database, api, userB), { ok: true });
  for (const each of [sync, newSync, sync]) await each();
  for (const [phone, user] of [
    [database, userB],
    [fresh, userA],
  ]) {
    assert.deepEqual(await countWaiting(phone, user), { waiting: 0, refused: 0 });
    assert.deepEqual(await phoneRows(phone, "farm_tasks"), await serverRows(server, "farm_tasks"));
    const tasks = Object.fromEntries((await readTasks(phone, farm)).map((task) => [task.title, [task.notes, task.completedAt !== null]]));
    assert.deepEqual(tasks, {
      [title("Shelter A")]: ["do not move the mats\nmove the mats", false],
      [title("Shelter B")]: ["Bring lime and brushes", false],
      [title("Shelter C")]: ["With soap", true],
    });
    const [both] = (await readTasks(phone, farm)).filter((task) => task.title === title("Shelter A"));
    assert.deepEqual(
      both.notesBy.map(({ by }) => by),
      [userA, userB],
    );
  }
  // What it was told of has the very entry that asked for it by now, and is read.
  const notices = await database.all("select animals, asked_by, read_at, local_state from notifications");
  assert.deepEqual(
    notices.map((notice) => [notice.animals, notice.asked_by, Date.parse(notice.read_at), notice.local_state]),
    [[ewe, `${ewe}/${shot}`, Date.parse(read), "synced"]],
  );
  assert.equal(Date.parse((await serverRows(server, "notifications"))[0].read_at), Date.parse(read));
});
