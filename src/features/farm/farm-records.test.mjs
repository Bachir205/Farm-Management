// Checks what the screens read about the farm and its people in the phone's
// database, on a real SQLite (Node's own): which farm the app opens on, when
// "no farm" is known and when it is only not known yet, a farm created on the
// phone, the order of the people, and what the owner changes about them before
// the server knows.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { belongsTo, claimFor, forgetAccount } from "../../lib/db/account.ts";
import { createLocalDatabase } from "../../lib/db/local-database.ts";
import { migrate } from "../../lib/db/migrate.ts";
import { localSchema } from "../../lib/db/schema.ts";
import { openNodeDatabase } from "../../lib/db/testing/node-sqlite.mjs";
import { addRow, countWaiting } from "../../lib/sync/local-changes.ts";
import { hasNoConnection } from "../sync/sync-status.ts";
import { pullAccount } from "../../lib/sync/pull.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import { feedsOfFarm } from "../../lib/sync/tables.ts";
import { changesFor, newServer, pagesFor, phoneRows, serverRows } from "../../lib/sync/testing/phone-and-server.mjs";
import {
  chooseFarm,
  createFarm,
  dashboardReady,
  dashboardTables,
  discardRefusedFarm,
  farmStatusOf,
  farmTables,
  isWhole,
  longestFarmName,
  readMyFarms,
} from "./farm-records.ts";
import { membersTables, readMembers, readPeople, removeMember, renameMember, undoMemberChange } from "./members/members-records.ts";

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
  database.run("insert into farm_members (farm_id, user_id, role, name, created_at, updated_at, deleted_at) values (?, ?, ?, ?, ?, ?, ?)", [
    farmId,
    userId,
    role,
    name,
    day(joined),
    day(joined),
    deletedAt,
  ]);

// The server answers every reading with no row: enough for the phone to know that it was asked.
const serverWithNothing = async () => ({ ok: true, rows: [] });

describe("the farm the app opens on", () => {
  test('nothing on the phone is not "no farm" until the server has been asked', async () => {
    const database = await openPhone();
    assert.deepEqual(await readMyFarms(database, awa), { farm: null, farms: [], asked: false, removed: false });

    await pullAccount(database, serverWithNothing, awa);
    assert.deepEqual(await readMyFarms(database, awa), { farm: null, farms: [], asked: true, removed: false });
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

  test("the farms to choose from are all those the person is in, the first one joined first, each with what they are there", async () => {
    const database = await openPhone();
    const thies = "33333333-0000-4000-8000-00000000000c";
    const kaolack = "44444444-0000-4000-8000-00000000000d";
    await addFarm(database, { id: niayes, name: "Ferme des Niayes" });
    await addFarm(database, { id: baobab, name: "Baobab Farm" });
    await addFarm(database, { id: thies, name: "Thiès", deletedAt: day(9) });
    await addFarm(database, { id: kaolack, name: "Kaolack" });
    await addMember(database, { farmId: niayes, userId: awa, role: "worker", name: "Awa", joined: 5 });
    await addMember(database, { farmId: baobab, userId: awa, role: "owner", joined: 2 });
    // Not hers to choose: a farm that was deleted, one she was taken out of, and the membership of somebody else.
    await addMember(database, { farmId: thies, userId: awa, role: "owner", joined: 3 });
    await addMember(database, { farmId: kaolack, userId: awa, role: "worker", name: "Awa", joined: 4, deletedAt: day(8) });
    await addMember(database, { farmId: kaolack, userId: moussa, role: "worker", name: "Moussa", joined: 1 });

    const expected = [
      { id: baobab, name: "Baobab Farm", role: "owner" },
      { id: niayes, name: "Ferme des Niayes", role: "worker" },
    ];
    assert.deepEqual((await readMyFarms(database, awa)).farms, expected);

    // Choosing one changes the farm the app is on, never the list.
    await chooseFarm(database, niayes);
    const afterChoice = await readMyFarms(database, awa);
    assert.deepEqual([afterChoice.farm, afterChoice.farms], [expected[1], expected]);
    // Moussa's own list on his own phone would have Kaolack: here it is Awa's phone, and he is told nothing.
    assert.deepEqual((await readMyFarms(database, moussa)).farms, []);
  });

  test("a membership that has ended and a farm that was deleted do not count", async () => {
    const database = await openPhone();
    await addFarm(database, { id: baobab, name: "Baobab Farm" });
    await addFarm(database, { id: niayes, name: "Ferme des Niayes", deletedAt: day(9) });
    await addMember(database, { farmId: baobab, userId: awa, role: "worker", name: "Awa", joined: 2, deletedAt: day(8) });
    await addMember(database, { farmId: niayes, userId: awa, role: "owner", joined: 3 });

    assert.equal((await readMyFarms(database, awa)).farm, null);
  });

  // The rows of one farm as the server gives them, and a server that answers
  // the readings of the sync from them: the person's memberships, then the
  // farm, then its people. `reachable` can cut the connection for some of them.
  const membershipOf = (farmId, { deletedAt = null } = {}) => ({
    farm_id: farmId,
    user_id: awa,
    role: "owner",
    name: null,
    created_at: day(1),
    updated_at: day(2),
    deleted_at: deletedAt,
  });
  const farmCalled = (id, name, { deletedAt = null } = {}) => ({ id, name, owner_id: awa, created_at: day(1), updated_at: day(2), deleted_at: deletedAt });
  const serverWith =
    ({ memberships, farms }, reachable = () => true) =>
    async ({ feed }) => {
      if (!reachable(feed)) {
        return { ok: false, error: "offline" };
      }
      if (feed.table === "farms") {
        return { ok: true, rows: farms.filter((farm) => farm.id === feed.scope.value) };
      }
      if (feed.table === "farm_members") {
        return { ok: true, rows: memberships.filter((membership) => membership[feed.scope.column] === feed.scope.value) };
      }
      // These farms have no animals yet.
      return { ok: true, rows: [] };
    };
  const isTheirMemberships = (feed) => feed.table === "farm_members" && feed.scope.column === "user_id";

  test('a farm the phone has heard of and not received yet is not "no farm"', async () => {
    const database = await openPhone();
    const onServer = { memberships: [membershipOf(baobab)], farms: [farmCalled(baobab, "Baobab Farm")] };

    // Someone who has a farm signs in on a new phone, and the connection drops
    // between the answer about their memberships and the farm itself.
    assert.deepEqual(await pullAccount(database, serverWith(onServer, isTheirMemberships), awa), { ok: false, error: "offline" });
    assert.equal((await database.first("select count(*) as count from farm_members")).count, 1, "the membership arrived");
    assert.deepEqual(
      await readMyFarms(database, awa),
      { farm: null, farms: [], asked: false, removed: false },
      "the phone knows of a farm it does not have: it must not offer to create one",
    );

    // The connection is back: the farm arrives.
    assert.deepEqual(await pullAccount(database, serverWith(onServer), awa), { ok: true });
    assert.deepEqual(await readMyFarms(database, awa), {
      farm: { id: baobab, name: "Baobab Farm", role: "owner" },
      farms: [{ id: baobab, name: "Baobab Farm", role: "owner" }],
      asked: true,
      removed: false,
    });
  });

  test("a new phone opens the farm once it has read all of it, or with what came when the connection drops", async () => {
    const onServer = { memberships: [membershipOf(baobab)], farms: [farmCalled(baobab, "Baobab Farm")] };
    const requests = 1 + feedsOfFarm(baobab, true).length;

    for (let dropped = 1; dropped <= requests + 1; dropped += 1) {
      const database = await openPhone();
      let number = 0;
      const fetchPage = async (request) => {
        number += 1;
        // Opened now, the app would show a farm without animals and with nothing to do.
        assert.deepEqual(await readMyFarms(database, awa), { farm: null, farms: [], asked: false, removed: false }, `before request ${number}`);
        return number === dropped ? { ok: false, error: "offline" } : serverWith(onServer)(request);
      };
      assert.deepEqual(await pullAccount(database, fetchPage, awa), dropped > requests ? { ok: true } : { ok: false, error: "offline" });

      // The first two requests say that there is a farm, and which one.
      const { farm, asked } = await readMyFarms(database, awa);
      assert.deepEqual([farm?.name, asked], dropped <= 2 ? [undefined, false] : ["Baobab Farm", true], `request ${dropped} is lost`);
      if (farm) {
        assert.equal(await isWhole(database, farm), dropped > requests, `request ${dropped} is lost: the screens say that something may be missing`);
        assert.deepEqual(await pullAccount(database, serverWith(onServer), awa), { ok: true });
        assert.equal(await isWhole(database, farm), true, "and no longer once the rest has come");
      }
    }
  });

  test("a farm that takes long to come opens on what is there, and the rest follows", async () => {
    const onServer = { memberships: [membershipOf(baobab)], farms: [farmCalled(baobab, "Baobab Farm")] };
    const database = await openPhone();
    const opened = [];
    const fetchPage = async (request) => {
      const { farm } = await readMyFarms(database, awa);
      opened.push(farm ? await isWhole(database, farm) : null);
      return serverWith(onServer)(request);
    };
    assert.deepEqual(await pullAccount(database, fetchPage, awa, { longestWait: 0 }), { ok: true });
    // The memberships, the farm and its people come first. The farm is then open, and not whole before the end.
    assert.deepEqual(opened, [
      null,
      null,
      null,
      ...feedsOfFarm(baobab, true)
        .slice(2)
        .map(() => false),
    ]);
    assert.equal(await isWhole(database, { id: baobab, role: "owner" }), true);
  });

  test("a farm is whole on a phone that was asked to keep everything it may have", async () => {
    // A worker's phone never has the money of the farm: nothing is missing there.
    const onServer = { memberships: [{ ...membershipOf(baobab), role: "worker", name: "Awa" }], farms: [farmCalled(baobab, "Baobab Farm")] };
    const database = await openPhone();
    assert.deepEqual(await pullAccount(database, serverWith(onServer), awa), { ok: true });
    const { farm } = await readMyFarms(database, awa);
    assert.deepEqual([farm.role, await isWhole(database, farm)], ["worker", true]);
    assert.equal(await isWhole(database, { ...farm, role: "owner" }), false, "made an owner, she has not had the prices yet");

    // A new version of the app also keeps something that the one before did not know.
    await database.run("delete from sync_cursors where table_name in ('upkeep_items', 'upkeep_records')");
    assert.equal(await isWhole(database, farm), false);
    assert.deepEqual(await pullAccount(database, serverWith(onServer), awa), { ok: true });
    assert.equal(await isWhole(database, farm), true);
  });

  test("a farm that only this phone has is whole", async () => {
    const database = await openPhone();
    await pullAccount(database, serverWithNothing, awa);
    await createFarm(database, { id: baobab, name: "Baobab Farm", ownerId: awa });
    const { farm } = await readMyFarms(database, awa);
    assert.equal(await isWhole(database, farm), true);
  });

  test("with two farms, the one that arrived opens while the other is still on its way", async () => {
    const database = await openPhone();
    const onServer = {
      memberships: [membershipOf(baobab), { ...membershipOf(niayes), role: "worker", name: "Awa", created_at: day(5) }],
      farms: [farmCalled(baobab, "Baobab Farm"), farmCalled(niayes, "Ferme des Niayes")],
    };

    // The connection drops after the first farm.
    const untilTheSecondFarm = (feed) => feed.scope.value !== niayes;
    assert.deepEqual(await pullAccount(database, serverWith(onServer, untilTheSecondFarm), awa), { ok: false, error: "offline" });
    assert.deepEqual(await readMyFarms(database, awa), {
      farm: { id: baobab, name: "Baobab Farm", role: "owner" },
      farms: [{ id: baobab, name: "Baobab Farm", role: "owner" }],
      asked: false,
      removed: false,
    });
  });

  test('a check that failed is never "no farm", and only a phone that reached nothing is told that it has no connection', async () => {
    const onServer = { memberships: [membershipOf(baobab)], farms: [farmCalled(baobab, "Baobab Farm")] };
    const failures = [
      { what: "no connection", answer: { ok: false, error: "offline" }, isOffline: true },
      { what: "a server that answers with an error", answer: { ok: false, error: "unknown" }, isOffline: false },
      { what: "a server that does not answer in time", answer: { ok: false, error: "offline", gaveUp: true }, isOffline: false },
    ];
    for (const { what, answer, isOffline } of failures) {
      // Before anything is known, and once the server has said that there is a farm and not which one.
      for (const reachable of [() => false, isTheirMemberships]) {
        const database = await openPhone();
        const fetchPage = async (request) => (reachable(request.feed) ? serverWith(onServer)(request) : answer);
        const says = async (run) => farmStatusOf(awa, await readMyFarms(database, awa), run);
        assert.equal(await says({ syncing: true, lastResult: null }), "loading", what);
        const lastResult = await pullAccount(database, fetchPage, awa);
        assert.deepEqual(lastResult, answer, `${what}: the reason is kept`);
        assert.equal(await says({ syncing: false, lastResult }), "unknown", `${what}: nobody is offered to create a farm`);
        assert.equal(hasNoConnection(lastResult), isOffline, what);
        // Asked again: the server is being heard, then the farm is there. Nothing was made on this phone meanwhile.
        assert.equal(await says({ syncing: true, lastResult }), "loading", what);
        const again = await pullAccount(database, serverWith(onServer), awa);
        assert.deepEqual([await says({ syncing: false, lastResult: again }), hasNoConnection(again)], ["ready", false], what);
        assert.deepEqual(await database.all("select id, name from farms"), [{ id: baobab, name: "Baobab Farm" }], "one farm, the one of the server");

        // From then on the farm opens whatever becomes of the connection.
        const later = await pullAccount(database, async () => answer, awa);
        assert.equal(await says({ syncing: false, lastResult: later }), "ready", `${what}: what the phone has stays open`);
        assert.equal((await readMyFarms(database, awa)).farm.name, "Baobab Farm");
      }
    }

    // The server says that there is none: only now is a farm to be created.
    const nobody = await openPhone();
    const answered = await pullAccount(nobody, serverWithNothing, awa);
    assert.equal(farmStatusOf(awa, await readMyFarms(nobody, awa), { syncing: false, lastResult: answered }), "none");
    // Being read, and signed out.
    assert.equal(farmStatusOf(awa, null, { syncing: false, lastResult: null }), "starting");
    assert.equal(farmStatusOf(null, null, { syncing: false, lastResult: null }), "none");
  });

  test('a farm that was asked for and is gone, or left, is "no farm"', async () => {
    // Its owner has deleted it: the farm arrives, marked as deleted.
    const deleted = await openPhone();
    const gone = { memberships: [membershipOf(baobab)], farms: [farmCalled(baobab, "Baobab Farm", { deletedAt: day(9) })] };
    assert.deepEqual(await pullAccount(deleted, serverWith(gone), awa), { ok: true });
    assert.deepEqual(await readMyFarms(deleted, awa), { farm: null, farms: [], asked: true, removed: false });

    // The membership has ended: the phone does not even ask for that farm.
    const left = await openPhone();
    const ended = { memberships: [membershipOf(baobab, { deletedAt: day(8) })], farms: [farmCalled(baobab, "Baobab Farm")] };
    assert.deepEqual(await pullAccount(left, serverWith(ended), awa), { ok: true });
    assert.deepEqual(await readMyFarms(left, awa), { farm: null, farms: [], asked: true, removed: true }, "and it knows why there is none");
  });

  test("someone who was taken out of their farm is told apart from someone who never had one", async () => {
    // Never had a farm: the server was asked, and has nothing.
    const fresh = await openPhone();
    await pullAccount(fresh, serverWithNothing, awa);
    assert.equal((await readMyFarms(fresh, awa)).removed, false);

    // Works on a farm: nothing to say.
    const database = await openPhone();
    const worker = { ...membershipOf(baobab), role: "worker", name: "Awa", created_at: day(3) };
    const onServer = { memberships: [worker], farms: [farmCalled(baobab, "Baobab Farm")] };
    assert.deepEqual(await pullAccount(database, serverWith(onServer), awa), { ok: true });
    assert.deepEqual(await readMyFarms(database, awa), {
      farm: { id: baobab, name: "Baobab Farm", role: "worker" },
      farms: [{ id: baobab, name: "Baobab Farm", role: "worker" }],
      asked: true,
      removed: false,
    });

    // The owner takes her out: at the next reading the farm leaves the phone, and her ended membership stays to say why.
    onServer.memberships = [{ ...worker, updated_at: day(8), deleted_at: day(8) }];
    assert.deepEqual(await pullAccount(database, serverWith(onServer), awa), { ok: true });
    assert.deepEqual(await readMyFarms(database, awa), { farm: null, farms: [], asked: true, removed: true });
    assert.equal((await database.first("select count(*) as count from farms")).count, 0, "nothing of the farm is kept");
    assert.deepEqual(await database.all("select farm_id, user_id from farm_members"), [{ farm_id: baobab, user_id: awa }]);

    // Without a connection it is still known: the phone has it.
    const offline = async () => ({ ok: false, error: "offline" });
    assert.deepEqual(await pullAccount(database, offline, awa), { ok: false, error: "offline" });
    assert.deepEqual(await readMyFarms(database, awa), { farm: null, farms: [], asked: true, removed: true });

    // She is let in again with a new code: the same membership holds again, and the farm is back.
    onServer.memberships = [{ ...worker, updated_at: day(9), deleted_at: null }];
    assert.deepEqual(await pullAccount(database, serverWith(onServer), awa), { ok: true });
    assert.deepEqual(await readMyFarms(database, awa), {
      farm: { id: baobab, name: "Baobab Farm", role: "worker" },
      farms: [{ id: baobab, name: "Baobab Farm", role: "worker" }],
      asked: true,
      removed: false,
    });
  });

  test("only the last farm that was joined says whether someone was taken out", async () => {
    // Taken out of a farm long ago, she made her own since: nothing to say, with or without that farm.
    const database = await openPhone();
    await addFarm(database, { id: niayes, name: "Ferme des Niayes" });
    await addMember(database, { farmId: baobab, userId: awa, role: "worker", name: "Awa", joined: 2, deletedAt: day(4) });
    await addMember(database, { farmId: niayes, userId: awa, role: "owner", joined: 6 });
    await pullAccount(database, serverWithNothing, awa);
    assert.equal((await readMyFarms(database, awa)).removed, false);
    await database.run("update farms set deleted_at = ? where id = ?", [day(9), niayes]);
    const afterHerOwnFarm = await readMyFarms(database, awa);
    assert.deepEqual([afterHerOwnFarm.farm, afterHerOwnFarm.removed], [null, false], "her own farm is gone: nobody took her out of it");

    // Taken out of the farm she joined last, while she still works on an older one: the app is on that one.
    const two = await openPhone();
    await addFarm(two, { id: baobab, name: "Baobab Farm" });
    await addMember(two, { farmId: baobab, userId: awa, role: "worker", name: "Awa", joined: 2 });
    await addMember(two, { farmId: niayes, userId: awa, role: "worker", name: "Awa", joined: 6, deletedAt: day(8) });
    const stillOnOne = await readMyFarms(two, awa);
    assert.deepEqual([stillOnOne.farm?.name, stillOnOne.removed], ["Baobab Farm", false]);

    // What another person's membership became says nothing of this one.
    const other = await openPhone();
    await pullAccount(other, serverWithNothing, awa);
    await addMember(other, { farmId: baobab, userId: moussa, role: "worker", name: "Moussa", joined: 7, deletedAt: day(8) });
    assert.deepEqual(await readMyFarms(other, awa), { farm: null, farms: [], asked: true, removed: false });
  });

  test("what another account left on the phone is not shown, and a reading takes nothing over", async () => {
    const database = await openPhone(awa);
    await addFarm(database, { id: baobab, name: "Baobab Farm" });
    await addMember(database, { farmId: baobab, userId: awa, role: "owner", joined: 1 });
    await addMember(database, { farmId: baobab, userId: moussa, role: "worker", name: "Moussa", joined: 2 });
    await pullAccount(database, serverWithNothing, awa);

    // Moussa signs in on the same phone. He is in that farm too: the phone must ask the server all the same.
    assert.deepEqual(await readMyFarms(database, moussa), { farm: null, farms: [], asked: false, removed: false });
    assert.equal(await belongsTo(database, awa), true, "the reading left the database as it was");
    assert.equal((await database.first("select count(*) as count from farm_members")).count, 2);

    // His first run of the sync makes the database his: what was Awa's goes, and the server's answer comes.
    await pullAccount(database, serverWithNothing, moussa);
    assert.deepEqual(await readMyFarms(database, moussa), { farm: null, farms: [], asked: true, removed: false });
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

    assert.deepEqual(await Promise.all(readings), [{ farm: null, farms: [], asked: false, removed: false }]);
    assert.equal(await belongsTo(database, awa), false);
    assert.equal((await database.first("select count(*) as count from local_meta")).count, 0, "nothing says whose the phone was");
  });
});

describe("a farm created on this phone", () => {
  const noon = "2026-12-13T12:00:00.000Z";
  // Someone the server has answered about: they have no farm.
  async function openWithoutFarm() {
    const database = await openPhone();
    await pullAccount(database, serverWithNothing, awa);
    assert.deepEqual(await readMyFarms(database, awa), { farm: null, farms: [], asked: true, removed: false });
    return database;
  }

  // The server refuses the farm but still answers the rest of the sync.
  async function refusedCreation() {
    const database = await openWithoutFarm();
    await createFarm(database, { id: baobab, name: "Baobab Farm", ownerId: awa });
    const server = {
      fetchPage: serverWithNothing,
      sendChange: async () => ({ ok: false, refused: { code: "23514", message: "name not accepted" } }),
    };
    assert.deepEqual(await syncAccount(database, server, awa), { ok: true });
    return database;
  }

  test("a refused farm still opens, marked for its owner, until they give it up with its membership", async () => {
    const database = await refusedCreation();
    assert.deepEqual((await readMyFarms(database, awa)).farm, { id: baobab, name: "Baobab Farm", role: "owner", creationRefused: true });
    assert.deepEqual(await countWaiting(database, awa), { waiting: 0, refused: 1 });
    const farmPlaces = () => database.all("select table_name from sync_cursors where scope_value = ?", [baobab]);
    assert.ok((await farmPlaces()).length > 0);

    let told = 0;
    database.onChange(farmTables, () => {
      told += 1;
    });
    assert.equal(await discardRefusedFarm(database, baobab, awa), true);
    assert.equal(told, 1, "nothing appears half removed");
    assert.deepEqual(await readMyFarms(database, awa), { farm: null, farms: [], asked: true, removed: false }, "the account's own feed stays");
    assert.deepEqual(await readMembers(database, baobab), []);
    assert.deepEqual(await farmPlaces(), []);
    assert.deepEqual(await database.all("select key from local_meta where value = ?", [baobab]), []);
    assert.deepEqual(await countWaiting(database, awa), { waiting: 0, refused: 0 });
    assert.equal(await discardRefusedFarm(database, baobab, awa), false, "a second press changes nothing");
  });

  test("only the owner's own refused creation can be taken off this phone", async () => {
    const database = await refusedCreation();
    await createFarm(database, { id: niayes, name: "Ferme des Niayes", ownerId: awa });
    assert.equal(await discardRefusedFarm(database, niayes, awa), false, "this one is pending, not refused");
    assert.equal(await discardRefusedFarm(database, baobab, moussa), false, "another account");
    assert.equal(await discardRefusedFarm(database, baobab, awa), true);
    assert.equal((await readMyFarms(database, awa)).farm.id, niayes);
    assert.deepEqual(await countWaiting(database, awa), { waiting: 1, refused: 0 });
    assert.equal((await database.first("select value from local_meta where key = 'current-farm'")).value, niayes);
  });

  test("a late confirmation cannot throw away a farm the server knows or leave other rows behind", async () => {
    for (const change of [
      "update farms set updated_at = '2026-12-13T00:00:00Z'",
      "update farm_members set updated_at = '2026-12-13T00:00:00Z'",
      "update farm_members set local_state = 'pending'",
      "update farms set owner_id = 'someone-else'",
    ]) {
      const database = await refusedCreation();
      await database.run(change);
      assert.equal(await discardRefusedFarm(database, baobab, awa), false, change);
      assert.equal((await readMembers(database, baobab)).length, 1);
      assert.equal((await readMyFarms(database, awa)).farm.id, baobab);
    }
    const database = await refusedCreation();
    await addMember(database, { farmId: baobab, userId: moussa, role: "worker", name: "Moussa", joined: 2 });
    assert.equal(await discardRefusedFarm(database, baobab, awa), false);
    assert.equal((await readMembers(database, baobab)).length, 2);
  });

  test("what was entered in a refused farm goes with it, unless the server knows any of it", async () => {
    const ewe = "5eeb0000-0000-4000-8000-000000000001";
    const itsAnimals = ["sheep", "sheep_weight_records", "sheep_prices"];
    const rowsOf = async (database) => {
      const counts = {};
      for (const table of itsAnimals) {
        counts[table] = (await database.first(`select count(*) as rows from ${table}`)).rows;
      }
      return counts;
    };
    // The owner went on working in the farm before the server said no: an animal, its weight, its price.
    const enterAnAnimal = (database) =>
      database.inOneTransaction(async (transaction) => {
        await addRow(transaction, "sheep", {
          id: ewe,
          farm_id: baobab,
          tag_number: "0231",
          sex: "female",
          status: "alive",
          created_at: noon,
          deleted_at: null,
        });
        await addRow(transaction, "sheep_weight_records", {
          id: "5eeb0000-0000-4000-8000-0000000000aa",
          farm_id: baobab,
          sheep_id: ewe,
          measured_on: "2026-12-13",
          weight_kg: 54,
          created_at: noon,
          deleted_at: null,
        });
        await addRow(transaction, "sheep_prices", { sheep_id: ewe, farm_id: baobab, purchase_price: 350000, created_at: noon, deleted_at: null });
      });

    const database = await refusedCreation();
    await enterAnAnimal(database);
    assert.deepEqual(await countWaiting(database, awa), { waiting: 3, refused: 1 });
    const heard = Object.fromEntries(itsAnimals.map((table) => [table, 0]));
    for (const table of itsAnimals) {
      database.onChange([table], () => {
        heard[table] += 1;
      });
    }

    assert.equal(await discardRefusedFarm(database, baobab, awa), true);

    assert.deepEqual(await rowsOf(database), { sheep: 0, sheep_weight_records: 0, sheep_prices: 0 }, "none of it could ever have been sent");
    assert.deepEqual(heard, { sheep: 1, sheep_weight_records: 1, sheep_prices: 1 }, "the screens that showed it are told");
    assert.deepEqual(await readMyFarms(database, awa), { farm: null, farms: [], asked: true, removed: false });
    assert.deepEqual(await countWaiting(database, awa), { waiting: 0, refused: 0 });

    // An animal the server has given a moment to: then the server knows this farm, whatever the phone believes.
    const known = await refusedCreation();
    await enterAnAnimal(known);
    await known.run("update sheep set updated_at = '2026-12-13T00:00:00+00:00', local_state = 'synced'");
    assert.equal(await discardRefusedFarm(known, baobab, awa), false);
    assert.deepEqual(await rowsOf(known), { sheep: 1, sheep_weight_records: 1, sheep_prices: 1 }, "nothing is touched");
    assert.equal((await readMyFarms(known, awa)).farm.id, baobab);
  });

  test("if removing the farm fails, its membership and its place are kept too", async () => {
    const database = await refusedCreation();
    await database.exec("create trigger stop before delete on farms begin select raise(abort, 'stop'); end");
    await assert.rejects(discardRefusedFarm(database, baobab, awa), /stop/);
    assert.equal((await readMyFarms(database, awa)).farm.creationRefused, true);
    assert.equal((await readMembers(database, baobab)).length, 1);
  });

  test("is the person's own at once: the app opens on it, its owner is in its people, and it waits to be sent", async () => {
    const database = await openWithoutFarm();
    let told = 0;
    database.onChange(farmTables, () => {
      told += 1;
    });

    assert.equal(await createFarm(database, { id: baobab, name: "  Baobab Farm  ", ownerId: awa, at: noon }), true);

    assert.equal(told, 1, "the screens are told once, when all of it is written");
    assert.deepEqual((await readMyFarms(database, awa)).farm, { id: baobab, name: "Baobab Farm", role: "owner" }, "without the spaces typed around the name");
    assert.deepEqual(await readMembers(database, baobab), [{ userId: awa, role: "owner", name: null, refused: false }]);
    assert.deepEqual(await database.first("select owner_id, created_at, updated_at, deleted_at, local_state from farms where id = ?", [baobab]), {
      owner_id: awa,
      created_at: noon,
      updated_at: null,
      deleted_at: null,
      local_state: "pending",
    });
    assert.deepEqual(await countWaiting(database, awa), { waiting: 1, refused: 0 });

    // Closed and opened again without a connection: it is still there.
    assert.deepEqual((await readMyFarms(database, awa)).farm, { id: baobab, name: "Baobab Farm", role: "owner" });
  });

  test("without a moment given, it is made now by the phone's clock", async () => {
    const database = await openWithoutFarm();
    await createFarm(database, { id: baobab, name: "Baobab Farm", ownerId: awa });

    const madeAt = (await database.first("select created_at from farms where id = ?", [baobab])).created_at;
    assert.match(madeAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.ok(Math.abs(Date.parse(madeAt) - Date.now()) < 5000);
  });

  test("the app opens on the farm that was just made, also for someone who is in another one", async () => {
    const database = await openPhone();
    await addFarm(database, { id: niayes, name: "Ferme des Niayes" });
    await addMember(database, { farmId: niayes, userId: awa, role: "worker", name: "Awa", joined: 2 });
    assert.equal((await readMyFarms(database, awa)).farm.name, "Ferme des Niayes");

    await createFarm(database, { id: baobab, name: "Baobab Farm", ownerId: awa, at: noon });

    assert.deepEqual((await readMyFarms(database, awa)).farm, { id: baobab, name: "Baobab Farm", role: "owner" });
  });

  test("a name the server would refuse is not written", async () => {
    const database = await openWithoutFarm();

    for (const name of ["", "   ", "B".repeat(longestFarmName + 1)]) {
      await assert.rejects(createFarm(database, { id: baobab, name, ownerId: awa }), /1 to 60 characters/, JSON.stringify(name));
    }
    assert.equal((await database.first("select count(*) as count from farms")).count, 0);
    assert.equal((await database.first("select count(*) as count from farm_members")).count, 0);

    // The longest name, counted in characters as the server counts them.
    const longest = "é".repeat(longestFarmName - 1) + "🐑";
    assert.equal(await createFarm(database, { id: baobab, name: longest, ownerId: awa }), true);
    assert.equal((await readMyFarms(database, awa)).farm.name, longest);
  });

  test("nothing is written on a phone that is not this person's", async () => {
    const database = await openWithoutFarm();

    // Moussa signs in, and presses before his first run of the sync has made the phone his.
    assert.equal(await createFarm(database, { id: baobab, name: "Baobab Farm", ownerId: moussa }), false);
    // Awa has signed out.
    await forgetAccount(database);
    assert.equal(await createFarm(database, { id: baobab, name: "Baobab Farm", ownerId: awa }), false);

    assert.equal((await database.first("select count(*) as count from farms")).count, 0);
    assert.equal((await database.first("select count(*) as count from farm_members")).count, 0);
    assert.equal((await database.first("select count(*) as count from local_meta")).count, 0);
  });

  test("the sync sends it: the server has the farm under the phone's id, with its owner, and the phone has the server's rows", async () => {
    const server = await newServer();
    const database = await openPhone();
    const calls = { fetchPage: pagesFor(server, awa), sendChange: changesFor(server, awa) };
    assert.deepEqual(await syncAccount(database, calls, awa), { ok: true });
    assert.deepEqual(await readMyFarms(database, awa), { farm: null, farms: [], asked: true, removed: false });

    await createFarm(database, { id: baobab, name: "Baobab Farm", ownerId: awa });
    const before = await readMyFarms(database, awa);
    assert.deepEqual(await syncAccount(database, calls, awa), { ok: true });

    const farms = await serverRows(server, "farms");
    assert.deepEqual(
      farms.map((farm) => [farm.id, farm.name, farm.owner_id]),
      [[baobab, "Baobab Farm", awa]],
    );
    assert.deepEqual(await phoneRows(database, "farms"), farms);
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members"));
    assert.deepEqual(await countWaiting(database, awa), { waiting: 0, refused: 0 });
    assert.deepEqual((await readMyFarms(database, awa)).farm, before.farm, "nothing changes for the screens");
    assert.deepEqual(await readMyFarms(database, awa), {
      farm: { id: baobab, name: "Baobab Farm", role: "owner" },
      farms: [{ id: baobab, name: "Baobab Farm", role: "owner" }],
      asked: true,
      removed: false,
    });
    assert.deepEqual(await readMembers(database, baobab), [{ userId: awa, role: "owner", name: null, refused: false }]);
    await server.close();
  });
});

describe("what Home shows of a farm", () => {
  const noon = "2026-12-13T12:00:00.000Z";
  // The first thing of each kind that a farm can have, as the phone keeps it.
  const id = "f1450000-0000-4000-8000-000000000001";
  const firsts = {
    sheep: { tag_number: "0231", sex: "female", status: "alive" },
    feed_items: { name: "Hay", unit: "kg", low_stock_days: 14 },
    farm_tasks: { title: "Fix the gate", kind: "general", due_on: "2026-12-15" },
    upkeep_items: { kind: "cleaning", name: "Shelter A", every_days: 14, first_due_on: "2026-12-15" },
  };

  test("is the day's work as soon as there is an animal, a feed, a task, a tool or something to clean", async () => {
    assert.deepEqual([...dashboardTables].sort(), Object.keys(firsts).sort(), "and it is read again when one of them changes");
    for (const [table, values] of Object.entries(firsts)) {
      const database = await openPhone();
      await addFarm(database, { id: baobab, name: "Baobab Farm" });
      await addFarm(database, { id: niayes, name: "Ferme des Niayes" });
      assert.equal(await dashboardReady(database, baobab, false), false, "nothing yet");
      await addRow(database, table, { id, farm_id: baobab, ...values, created_at: noon, deleted_at: null });
      assert.equal(await dashboardReady(database, baobab, false), true, table);
      assert.equal(await dashboardReady(database, niayes, false), false, "of that farm alone");
      await database.run(`update ${table} set deleted_at = ? where id = ?`, [noon, id]);
      assert.equal(await dashboardReady(database, baobab, false), false, `${table}: what was deleted does not count`);
    }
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
      { userId: awa, role: "owner", name: null, refused: false },
      { userId: moussa, role: "worker", name: "Moussa", refused: false },
      { userId: ibrahima, role: "worker", name: "Ibrahima", refused: false },
    ]);
    assert.deepEqual(await readMembers(database, "33333333-0000-4000-8000-00000000000c"), []);
  });

  test("someone who has left is no longer in the list, and what they did keeps their name", async () => {
    const database = await openWithPeople();
    await removeMember(database, baobab, moussa);
    assert.equal((await readMembers(database, baobab)).length, 2);
    assert.deepEqual(await readPeople(database, baobab), {
      [awa]: { role: "owner", name: null },
      [moussa]: { role: "worker", name: "Moussa" },
      [ibrahima]: { role: "worker", name: "Ibrahima" },
    });
    assert.deepEqual(await readPeople(database, niayes), { [moussa]: { role: "owner", name: null } });
  });

  const names = async (database, farmId = baobab) => (await readMembers(database, farmId)).map((person) => person.name);
  const rowOf = (database, userId, farmId = baobab) =>
    database.first("select name, deleted_at, local_state, local_changes from farm_members where farm_id = ? and user_id = ?", [farmId, userId]);

  test("a new name shows at once and waits for the server, and the screens are told", async () => {
    const database = await openWithPeople();
    let told = 0;
    database.onChange(membersTables, () => {
      told += 1;
    });

    assert.equal(await renameMember(database, baobab, moussa, "Moussa Diop"), true);

    assert.equal(told, 1);
    assert.deepEqual(await names(database), [null, "Moussa Diop", "Ibrahima"]);
    assert.deepEqual(await rowOf(database, moussa), {
      name: "Moussa Diop",
      deleted_at: null,
      local_state: "pending",
      local_changes: '{"name":"Moussa"}',
    });
    assert.equal(await renameMember(database, baobab, "33333333-0000-4000-8000-00000000000c", "Nobody"), false);
  });

  test("a worker who is removed leaves the list at once, in that farm only", async () => {
    const database = await openWithPeople();
    let told = 0;
    database.onChange(membersTables, () => {
      told += 1;
    });

    assert.equal(await removeMember(database, baobab, moussa, "2026-12-13T09:30:00.000Z"), true);

    assert.equal(told, 1);
    assert.deepEqual(await names(database), [null, "Ibrahima"]);
    assert.equal((await readMembers(database, niayes)).length, 1, "the same person in another farm is left alone");
    assert.deepEqual(await rowOf(database, moussa), {
      name: "Moussa",
      deleted_at: "2026-12-13T09:30:00.000Z",
      local_state: "pending",
      local_changes: '{"deleted_at":null}',
    });

    // Without a moment given, it is now by the phone's clock, written as the server reads it.
    await removeMember(database, baobab, ibrahima);
    const removedAt = (await rowOf(database, ibrahima)).deleted_at;
    assert.match(removedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.ok(Math.abs(Date.parse(removedAt) - Date.now()) < 5000);
  });

  test("a change the server refuses is shown on the person, and can be given up", async () => {
    const database = await openWithPeople();
    await removeMember(database, baobab, moussa, "2026-12-13T09:30:00.000Z");
    await renameMember(database, baobab, ibrahima, "Ibou");
    // What the sync writes when the server says no.
    await database.run("update farm_members set local_state = 'refused', local_error = '{}' where farm_id = ? and user_id in (?, ?)", [
      baobab,
      moussa,
      ibrahima,
    ]);

    assert.deepEqual(await readMembers(database, baobab), [
      { userId: awa, role: "owner", name: null, refused: false },
      { userId: moussa, role: "worker", name: "Moussa", refused: true },
      { userId: ibrahima, role: "worker", name: "Ibou", refused: true },
    ]);

    assert.equal(await undoMemberChange(database, baobab, moussa), true);
    assert.equal(await undoMemberChange(database, baobab, ibrahima), true);
    assert.deepEqual(await readMembers(database, baobab), [
      { userId: awa, role: "owner", name: null, refused: false },
      { userId: moussa, role: "worker", name: "Moussa", refused: false },
      { userId: ibrahima, role: "worker", name: "Ibrahima", refused: false },
    ]);
    assert.deepEqual(await rowOf(database, moussa), { name: "Moussa", deleted_at: null, local_state: "synced", local_changes: null });
  });
});
