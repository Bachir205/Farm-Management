// Exercise the published protocol, including the interruption BETWEEN the two
// writes. Do not emulate a v9 tick by inserting hand-crafted rows in today's DB.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { createDatabase, listMigrationFiles, projectDefaults, userA, userB } from "../../../supabase/tests/server-database.mjs";
import { readHealth } from "../../features/sheep/health-records.ts";
import { readTaskEntry, tickAnimals, untickAnimal } from "../../features/tasks/task-records.ts";
import { createLocalDatabase } from "../db/local-database.ts";
import { migrate, readSchemaVersion } from "../db/migrate.ts";
import { localSchema } from "../db/schema.ts";
import { openNodeDatabase } from "../db/testing/node-sqlite.mjs";
import { countWaiting } from "./local-changes.ts";
import { syncAccount } from "./sync.ts";
import {
  addHealthRecord,
  addSheep,
  addTask,
  addTaskAnimal,
  changesFor,
  createFarm,
  join,
  pagesFor,
  phoneRows,
  serverRows,
} from "./testing/phone-and-server.mjs";

const folder = mkdtempSync(path.resolve(".scratch-upgrade-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const copied = new Set();
function oldSource(file) {
  const destination = path.join(folder, file);
  if (!copied.has(file)) {
    copied.add(file);
    const code = execFileSync("git", ["show", `08dbd44:${file}`], { encoding: "utf8", timeout: 10000 });
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, code);
    for (const [, relative] of code.matchAll(/(?:^import(?! type)|^export\s+\{)[^;]*?\bfrom\s+"(\.[^";]+\.ts)";/gm)) {
      oldSource(path.posix.join(path.posix.dirname(file), relative));
    }
  }
  return pathToFileURL(destination).href;
}
const v9 = Object.assign(
  {},
  ...(await Promise.all(
    ["src/lib/db/local-database.ts", "src/lib/db/migrate.ts", "src/lib/db/schema.ts", "src/lib/sync/sync.ts", "src/features/tasks/task-records.ts"].map(
      (file) => import(oldSource(file)),
    ),
  )),
);
const day = "2026-12-15";
const files = listMigrationFiles();
const audit = readFileSync("supabase/tests/stabilization-preflight.sql", "utf8");

async function interrupted(t, acknowledged, otherFirst, single = false, changed = false) {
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
  for (const migration of files.slice(11, 13)) await server.exec(readFileSync(migration, "utf8"));
  for (const p of [a, b]) {
    const { driver, connection } = openNodeDatabase(p.file);
    t.after(() => connection.close());
    p.db = createLocalDatabase(driver);
    await migrate(p.db, localSchema.slice(0, 11));
    assert.equal(await readSchemaVersion(p.db), 11);
    assert.equal((await p.db.first("select health_record_id from farm_task_animals where id=?", [item])).health_record_id, p.generated);
    await migrate(p.db, localSchema);
  }
  for (const migration of files.slice(13)) await server.exec(readFileSync(migration, "utf8"));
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
    const lost = await syncAccount(
      a.db,
      {
        ...a.api,
        sendChange: async (request) => {
          const answer = await a.api.sendChange(request);
          if (!request.check) return answer;
          assert.ok(answer.ok, JSON.stringify(answer));
          accepted = true;
          return offline;
        },
      },
      a.user,
    );
    assert.equal(accepted, true);
    assert.deepEqual(lost, offline);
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
  for (const migration of files.slice(11)) await server.exec(readFileSync(migration, "utf8"));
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
