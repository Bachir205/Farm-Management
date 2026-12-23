import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { correctSheep, createSheep, readSheepEntry } from "../../features/sheep/sheep-records.ts";
import { withConnectionCheck } from "./connection-check.ts";
import { countWaiting } from "./local-changes.ts";
import { syncAccount } from "./sync.ts";
import { changesFor, createFarm, newServer, openPhone, pagesFor, serverRows } from "./testing/phone-and-server.mjs";

const seen = "2026-12-15T08:00:00.123456+00:00";
const later = "2026-12-15T09:30:00.5+00:00";
const row = { id: "a1", name: "Aida", updated_at: seen };
const about = { table: "sheep", key: { id: "a1" }, columns: ["id", "name", "updated_at"] };
const rename = { ...about, action: "change", version: seen, values: { name: "Binta" } };
const offline = { ok: false, error: "offline" };

// A phone whose server gives these answers, one after the other, and a clock
// that moves only when it is told to.
function phone(...answers) {
  const asked = [];
  const clock = { now: 1_000_000 };
  const send = withConnectionCheck(
    async (request) => {
      asked.push(request.action);
      return answers.shift() ?? { ok: true, rows: [row] };
    },
    () => clock.now,
  );
  return { asked, clock, send };
}

test("a change does not leave a phone that hears nothing from the server", async () => {
  for (const error of ["offline", "unknown"]) {
    const { asked, send } = phone({ ok: false, error });
    assert.deepEqual(await send(rename), { ok: false, error, nothingDone: true });
    assert.deepEqual(asked, ["read"], "only the reading was tried");
  }
});

test("a server that has just answered is not asked again whether it is there", async () => {
  const { asked, clock, send } = phone();
  await send(rename);
  assert.deepEqual(asked, ["read", "change"]);
  clock.now += 5_000;
  await send(rename);
  assert.deepEqual(asked, ["read", "change", "change"]);
  clock.now += 5_001;
  await send(rename);
  assert.deepEqual(asked, ["read", "change", "change", "read", "change"]);
});

test("a refusal is an answer too", async () => {
  const refusal = { ok: false, refused: { code: "23514", message: "no" } };
  const { asked, send } = phone(refusal, refusal);
  assert.deepEqual(await send(rename), refusal);
  assert.deepEqual(await send(rename), { ok: true, rows: [row] });
  assert.deepEqual(asked, ["read", "change", "change"]);
});

test("a change that was sent and not answered may have arrived, and the next one asks again first", async () => {
  const { asked, send } = phone({ ok: true, rows: [row] }, offline, offline);
  assert.deepEqual(await send(rename), offline);
  assert.deepEqual(await send(rename), { ...offline, nothingDone: true });
  assert.deepEqual(asked, ["read", "change", "read"]);
});

test("the clock of the phone may be set back", async () => {
  const { asked, clock, send } = phone();
  await send(rename);
  clock.now -= 3_600_000;
  await send(rename);
  assert.deepEqual(asked, ["read", "change", "read", "change"]);
});

test("a reading asked by the sync goes by itself", async () => {
  const { asked, send } = phone(offline);
  assert.deepEqual(await send({ ...about, action: "read", values: {} }), offline);
  assert.deepEqual(asked, ["read"]);
});

test("a change meant for an earlier version of the row is not sent when the row says so", async () => {
  const { asked, send } = phone({ ok: true, rows: [{ ...row, updated_at: later }] });
  assert.deepEqual(await send(rename), { ok: true, rows: [] });
  assert.deepEqual(asked, ["read"]);
});

test("a row that is already there is not sent as new", async () => {
  const { asked, send } = phone();
  assert.deepEqual(await send({ ...about, action: "add", values: row }), { ok: true, rows: [] });
  assert.deepEqual(asked, ["read"]);
});

test("the server decides about everything the reading does not settle", async () => {
  const other = { ok: true, rows: [{ ...row, updated_at: later }] };
  const none = { ok: true, rows: [] };
  const cases = {
    "a new row": [{ ...about, action: "add", values: row }, none],
    "a row that is gone": [rename, none],
    // The last name counts, whatever the version.
    "a change for any version": [{ ...about, action: "change", values: { name: "Binta" } }, other],
    "a tick": [{ ...rename, table: "farm_task_animals", check: { version: seen } }, other],
  };
  for (const [name, [request, reading]] of Object.entries(cases)) {
    const { asked, send } = phone(reading);
    assert.deepEqual(await send(request), { ok: true, rows: [row] }, name);
    assert.deepEqual(asked, ["read", request.action], name);
  }
});

// The same with a real farm: what was typed in a field without a network, and
// tried there again and again, is nobody's disagreement afterwards.
test("a name typed where there is no network joins what someone else changed in the meantime", async () => {
  const server = await newServer();
  const owner = randomUUID();
  await server.query("insert into auth.users(id) values ($1)", [owner]);
  const farm = await createFarm(server, owner, "Baobab");
  const devices = [];
  for (let number = 0; number < 2; number++) {
    const db = await openPhone();
    const device = { db, connected: true, writes: 0, now: 0 };
    const reach = changesFor(server, owner);
    const pages = pagesFor(server, owner);
    const sendChange = withConnectionCheck(
      async (request) => {
        if (!device.connected) return offline;
        if (request.action !== "read") device.writes++;
        return reach(request);
      },
      () => device.now,
    );
    // A minute passes between two attempts.
    device.sync = () => {
      device.now += 60_000;
      return syncAccount(db, { sendChange, fetchPage: async (page) => (device.connected ? pages(page) : offline) }, owner);
    };
    devices.push(device);
  }
  const [field, house] = devices;
  const ewe = randomUUID();
  const edit = async ({ db }, change) => {
    const opened = await readSheepEntry(db, farm, ewe);
    assert.deepEqual(await correctSheep(db, farm, ewe, { ...opened, ...change, opened }), { ok: true });
  };
  assert.deepEqual(await field.sync(), { ok: true });
  assert.deepEqual(await createSheep(field.db, { id: ewe, farmId: farm, userId: owner, tag: "01", sex: "female" }), { ok: true });
  assert.deepEqual(await field.sync(), { ok: true });
  assert.deepEqual(await house.sync(), { ok: true });

  field.connected = false;
  await edit(field, { name: "Aida" });
  for (let attempt = 0; attempt < 3; attempt++) assert.equal((await field.sync()).error, "offline");
  assert.deepEqual(await field.db.all("select * from sync_attempts"), [], "nothing is on its way");
  await edit(house, { breed: "Ladoum" });
  assert.deepEqual(await house.sync(), { ok: true });

  field.connected = true;
  field.writes = 0;
  assert.deepEqual(await field.sync(), { ok: true });
  assert.equal(field.writes, 1, "only the change for the version that stands there was sent");
  assert.deepEqual(await house.sync(), { ok: true });
  const [stored] = await serverRows(server, "sheep", `id = '${ewe}'`);
  assert.deepEqual([stored.name, stored.breed], ["Aida", "Ladoum"]);
  for (const device of devices) {
    assert.deepEqual(await countWaiting(device.db, owner), { waiting: 0, refused: 0 });
    const shown = await device.db.first("select name, breed from sheep where id = ?", [ewe]);
    assert.deepEqual([shown.name, shown.breed], ["Aida", "Ladoum"]);
  }
  await server.close();
});
