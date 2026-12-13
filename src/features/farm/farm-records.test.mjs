// Checks what the screens read about the farm and its people in the phone's
// database, on a real SQLite (Node's own): which farm the app opens on, when
// "no farm" is known and when it is only not known yet, the order of the
// people, and the removal noted before the server's row arrives.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { belongsTo, claimFor, forgetAccount } from "../../lib/db/account.ts";
import { createLocalDatabase } from "../../lib/db/local-database.ts";
import { migrate } from "../../lib/db/migrate.ts";
import { localSchema } from "../../lib/db/schema.ts";
import { openNodeDatabase } from "../../lib/db/testing/node-sqlite.mjs";
import { pullAccount } from "../../lib/sync/pull.ts";
import { chooseFarm, farmTables, readMyFarms } from "./farm-records.ts";
import { membersTables, noteRemoved, readMembers } from "./members/members-records.ts";

const awa = "aaaaaaaa-0000-4000-8000-000000000001";
const moussa = "bbbbbbbb-0000-4000-8000-000000000002";
const ibrahima = "cccccccc-0000-4000-8000-000000000003";
const baobab = "11111111-0000-4000-8000-00000000000a";
const niayes = "22222222-0000-4000-8000-00000000000b";

async function openPhone(userId = awa) {
  const database = createLocalDatabase(openNodeDatabase().driver);
  await migrate(database, localSchema);
  await claimFor(database, userId);
  return database;
}

const day = (number) => `2026-12-${String(number).padStart(2, "0")}T08:00:00+00:00`;

const addFarm = (database, { id, name, deletedAt = null }) =>
  database.run("insert into farms (id, name, owner_id, created_at, updated_at, deleted_at) values (?, ?, ?, ?, ?, ?)", [
    id,
    name,
    awa,
    day(1),
    day(1),
    deletedAt,
  ]);

const addMember = (database, { farmId, userId, role, name = null, joined, deletedAt = null }) =>
  database.run(
    "insert into farm_members (farm_id, user_id, role, name, created_at, updated_at, deleted_at) values (?, ?, ?, ?, ?, ?, ?)",
    [farmId, userId, role, name, day(joined), day(joined), deletedAt],
  );

// The server answers every reading with no row: enough for the phone to know that it was asked.
const serverWithNothing = async () => ({ ok: true, rows: [] });

describe("the farm the app opens on", () => {
  test("nothing on the phone is not \"no farm\" until the server has been asked", async () => {
    const database = await openPhone();
    assert.deepEqual(await readMyFarms(database, awa), { farm: null, asked: false });

    await pullAccount(database, serverWithNothing, awa);
    assert.deepEqual(await readMyFarms(database, awa), { farm: null, asked: true });
  });

  test("the farm of the person's membership, with what they are there", async () => {
    const database = await openPhone();
    await addFarm(database, { id: baobab, name: "Baobab Farm" });
    await addMember(database, { farmId: baobab, userId: awa, role: "owner", joined: 1 });
    await addMember(database, { farmId: baobab, userId: moussa, role: "worker", name: "Moussa", joined: 2 });

    assert.deepEqual((await readMyFarms(database, awa)).farm, { id: baobab, name: "Baobab Farm", role: "owner" });
  });

  test("a role the app does not know counts as a worker's", async () => {
    const database = await openPhone();
    await addFarm(database, { id: baobab, name: "Baobab Farm" });
    await addMember(database, { farmId: baobab, userId: awa, role: "manager", joined: 1 });

    assert.equal((await readMyFarms(database, awa)).farm.role, "worker");
  });

  test("with several farms: the oldest membership, or the farm chosen on this phone", async () => {
    const database = await openPhone();
    await addFarm(database, { id: niayes, name: "Ferme des Niayes" });
    await addFarm(database, { id: baobab, name: "Baobab Farm" });
    await addMember(database, { farmId: niayes, userId: awa, role: "worker", name: "Awa", joined: 5 });
    await addMember(database, { farmId: baobab, userId: awa, role: "owner", joined: 2 });

    assert.equal((await readMyFarms(database, awa)).farm.name, "Baobab Farm");

    let told = 0;
    database.onChange(farmTables, () => {
      told += 1;
    });
    await chooseFarm(database, niayes);
    assert.equal(told, 1, "the screens are told that the choice changed");
    assert.deepEqual((await readMyFarms(database, awa)).farm, { id: niayes, name: "Ferme des Niayes", role: "worker" });

    // A choice that no longer holds falls back on the first farm.
    await chooseFarm(database, "33333333-0000-4000-8000-00000000000c");
    assert.equal((await readMyFarms(database, awa)).farm.name, "Baobab Farm");
  });

  test("a membership that has ended and a farm that was deleted do not count", async () => {
    const database = await openPhone();
    await addFarm(database, { id: baobab, name: "Baobab Farm" });
    await addFarm(database, { id: niayes, name: "Ferme des Niayes", deletedAt: day(9) });
    await addMember(database, { farmId: baobab, userId: awa, role: "worker", name: "Awa", joined: 2, deletedAt: day(8) });
    await addMember(database, { farmId: niayes, userId: awa, role: "owner", joined: 3 });

    assert.equal((await readMyFarms(database, awa)).farm, null);
  });

  test("what another account left on the phone is not shown, and a reading takes nothing over", async () => {
    const database = await openPhone(awa);
    await addFarm(database, { id: baobab, name: "Baobab Farm" });
    await addMember(database, { farmId: baobab, userId: awa, role: "owner", joined: 1 });
    await addMember(database, { farmId: baobab, userId: moussa, role: "worker", name: "Moussa", joined: 2 });
    await pullAccount(database, serverWithNothing, awa);

    // Moussa signs in on the same phone. He is in that farm too: the phone must ask the server all the same.
    assert.deepEqual(await readMyFarms(database, moussa), { farm: null, asked: false });
    assert.equal(await belongsTo(database, awa), true, "the reading left the database as it was");
    assert.equal((await database.first("select count(*) as count from farm_members")).count, 2);

    // His first run of the sync makes the database his: what was Awa's goes, and the server's answer comes.
    await pullAccount(database, serverWithNothing, moussa);
    assert.deepEqual(await readMyFarms(database, moussa), { farm: null, asked: true });
    assert.equal((await database.first("select count(*) as count from farm_members")).count, 0);
  });

  test("after a sign-out, the reading the screens still make for the person who left writes nothing", async () => {
    const database = await openPhone(awa);
    await addFarm(database, { id: baobab, name: "Baobab Farm" });
    await addMember(database, { farmId: baobab, userId: awa, role: "owner", joined: 1 });
    // The screens read again as soon as the tables are emptied, before they know that nobody is signed in.
    const readings = [];
    database.onChange(farmTables, () => {
      readings.push(readMyFarms(database, awa));
    });

    await forgetAccount(database);

    assert.deepEqual(await Promise.all(readings), [{ farm: null, asked: false }]);
    assert.equal(await belongsTo(database, awa), false);
    assert.equal((await database.first("select count(*) as count from local_meta")).count, 0, "nothing says whose the phone was");
  });
});

describe("the people of a farm", () => {
  async function openWithPeople() {
    const database = await openPhone();
    await addMember(database, { farmId: baobab, userId: ibrahima, role: "worker", name: "Ibrahima", joined: 3 });
    await addMember(database, { farmId: baobab, userId: awa, role: "owner", joined: 5 });
    await addMember(database, { farmId: baobab, userId: moussa, role: "worker", name: "Moussa", joined: 2 });
    await addMember(database, { farmId: niayes, userId: moussa, role: "owner", joined: 1 });
    return database;
  }

  test("the owner first, then the workers in the order they joined, and nobody of another farm", async () => {
    const database = await openWithPeople();

    assert.deepEqual(await readMembers(database, baobab), [
      { userId: awa, role: "owner", name: null },
      { userId: moussa, role: "worker", name: "Moussa" },
      { userId: ibrahima, role: "worker", name: "Ibrahima" },
    ]);
    assert.deepEqual(await readMembers(database, "33333333-0000-4000-8000-00000000000c"), []);
  });

  test("a removal the server has accepted shows at once, and the screens are told", async () => {
    const database = await openWithPeople();
    let told = 0;
    database.onChange(membersTables, () => {
      told += 1;
    });

    await noteRemoved(database, baobab, moussa, "2026-12-13T09:30:00.000Z");

    assert.equal(told, 1);
    assert.deepEqual(
      (await readMembers(database, baobab)).map((member) => member.name),
      [null, "Ibrahima"],
    );
    assert.equal((await readMembers(database, niayes)).length, 1, "the same person in another farm is left alone");
    const row = await database.first("select deleted_at, local_state from farm_members where farm_id = ? and user_id = ?", [baobab, moussa]);
    assert.deepEqual(row, { deleted_at: "2026-12-13T09:30:00.000Z", local_state: "synced" });
  });
});
