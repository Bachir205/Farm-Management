// Two independent phones. The only network here is a transaction running
// under the account's actual Postgres role in the server fixture.
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { before, after, test } from "node:test";

import { userA, userB } from "../../../supabase/tests/server-database.mjs";
import { createSheep, correctSheep, readFlock, readSheepProfile, recordLeaving, putBackInFlock, undoSheepChange } from "../../features/sheep/sheep-records.ts";
import { readHealthFlags, readHealth, recordHealth, nextDueOf } from "../../features/sheep/health-records.ts";
import { noteWeight, readWeighing, readWeights, undoWeightChange, correctWeight, removeWeight } from "../../features/sheep/weight-records.ts";
import { tickAnimals, untickAnimal, readTaskEntry, readBoard, countToDo } from "../../features/tasks/task-records.ts";
import { saveSheepPhotoLocally } from "../../features/sheep/sheep-photos.ts";
import { changeRow, countWaiting } from "./local-changes.ts";
import { syncAccount } from "./sync.ts";
import {
  addSheep,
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
  serverRows,
} from "./testing/phone-and-server.mjs";

const day = "2026-12-15";
const clear = { waiting: 0, refused: 0 };
let server;
before(async () => {
  server = await newServer();
});
after(async () => {
  await server.close();
});

// A farm per test, with separate phones and cursors. Only the PGlite
// process is shared, so the full suite also runs on modest machines.
async function fixture({ bothOwners = false, checklist = false } = {}) {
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
  async function phone(user) {
    const db = await openPhone();
    const send = changesFor(server, user);
    const sync = async (sendChange = send) => syncAccount(db, { sendChange, fetchPage: pagesFor(server, user) }, user);
    const connect = async () => assert.deepEqual(await sync(), { ok: true });
    await connect();
    return {
      user,
      db,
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
