// Checks the pull between a real SQLite (the phone, Node's own) and a real
// Postgres in memory with the migrations and their rules (the server): what
// arrives, in which pages, what is read again, what the phone keeps for itself,
// what happens when the connection drops, and what each person may see.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { asUser, userA, userB, userC, userD } from "../../../supabase/tests/server-database.mjs";
import { belongsTo, forgetAccount } from "../db/account.ts";
import { localColumns, mirroredTables } from "../db/schema.ts";
import { changeRow } from "./local-changes.ts";
import { afterRow, pullAccount, wasPulled } from "./pull.ts";
import { momentBefore, serverTimeInMilliseconds } from "./server-time.ts";
import { farmFeeds, feedsOfFarm, membershipsOf, pushedTables, syncedTables } from "./tables.ts";
import {
  addFeedItem,
  addHealthRecord,
  addMating,
  addFeedMovement,
  addSheep,
  addTask,
  addTaskAnimal,
  addUpkeep,
  addUpkeepRecord,
  addWash,
  addWashing,
  addWeight,
  createFarm,
  done,
  join,
  listenTo,
  newServer,
  openPhone,
  pagesFor,
  phoneFeeds,
  phoneRows,
  pickForWashing,
  removeMember,
  serverRows,
  setFeedCost,
  setPrices,
  watched,
} from "./testing/phone-and-server.mjs";

const shortly = (request) => `${request.feed.table} where ${request.feed.scope.column}: ${request.start.from}`;

// What a phone asks about one farm, in this order. Its owner asks for the
// prices of the animals and the costs of the feed too. A worker's phone never does.
const aWorkerAsks = [
  "farms where id",
  "farm_members where farm_id",
  "sheep where farm_id",
  "sheep_weight_records where farm_id",
  "sheep_health_records where farm_id",
  "sheep_matings where farm_id",
  "farm_tasks where farm_id",
  "farm_task_animals where farm_id",
  "feed_items where farm_id",
  "feed_movements where farm_id",
  "feed_rounds where farm_id",
  "feed_round_items where farm_id",
  "upkeep_items where farm_id",
  "upkeep_item_animals where farm_id",
  "sheep_washes where farm_id",
  "upkeep_records where farm_id",
  "notification_preferences where farm_id",
  "notifications where farm_id",
];
const theOwnerAsks = [
  "farms where id",
  "farm_members where farm_id",
  "sheep where farm_id",
  "sheep_prices where farm_id",
  "finance_entries where farm_id",
  "sheep_weight_records where farm_id",
  "sheep_health_records where farm_id",
  "sheep_matings where farm_id",
  "farm_tasks where farm_id",
  "farm_task_animals where farm_id",
  "feed_items where farm_id",
  "feed_purchase_costs where farm_id",
  "feed_movements where farm_id",
  "feed_rounds where farm_id",
  "feed_round_items where farm_id",
  "upkeep_items where farm_id",
  "upkeep_item_animals where farm_id",
  "sheep_washes where farm_id",
  "upkeep_records where farm_id",
  "notification_preferences where farm_id",
  "notifications where farm_id",
];
const from = (start, asks) => asks.map((ask) => `${ask}: ${start}`);

// --- The checks ----------------------------------------------------------------------
describe("the moments of the server", () => {
  test("are read whatever their precision and their time zone", () => {
    const noon = Date.UTC(2026, 11, 13, 12, 0, 0);
    assert.equal(serverTimeInMilliseconds("2026-12-13T12:00:00+00:00"), noon);
    assert.equal(serverTimeInMilliseconds("2026-12-13T12:00:00Z"), noon);
    assert.equal(serverTimeInMilliseconds("2026-12-13 12:00:00+00"), noon);
    assert.equal(serverTimeInMilliseconds("2026-12-13T12:00:00.5+00:00"), noon + 500);
    assert.equal(serverTimeInMilliseconds("2026-12-13T12:00:00.824123+00:00"), noon + 824);
    assert.equal(serverTimeInMilliseconds("2026-12-13T13:00:00+01:00"), noon);
    assert.equal(serverTimeInMilliseconds("2026-12-13T06:30:00-05:30"), noon);
  });

  test("a text that is not a moment is refused", () => {
    for (const text of ["", "yesterday", "2026-12-13", "2026-12-13T12:00", '2026-12-13T12:00:00"', "2026-12-13T12:00:00+00:00,id.gt.0"]) {
      assert.equal(serverTimeInMilliseconds(text), null, text);
      assert.equal(momentBefore(text, 30), null, text);
    }
  });

  test("a little before a moment", () => {
    assert.equal(momentBefore("2026-12-13T12:00:10.824123+00:00", 30), "2026-12-13T11:59:40.824Z");
    assert.equal(momentBefore("2026-01-01T00:00:05+00:00", 30), "2025-12-31T23:59:35.000Z");
  });
});

describe("what is asked of the server", () => {
  test("the columns and the key of each table are those of the phone's table", async () => {
    const database = await openPhone();
    assert.deepEqual(Object.keys(syncedTables).sort(), [...mirroredTables].sort());

    for (const [name, table] of Object.entries(syncedTables)) {
      const columns = await database.all("select name, pk from pragma_table_info(?)", [name]);
      const mirrored = columns.filter((column) => !localColumns.includes(column.name)).map((column) => column.name);
      const key = columns
        .filter((column) => column.pk > 0)
        .sort((first, second) => first.pk - second.pk)
        .map((column) => column.name);

      assert.deepEqual([...table.columns].sort(), mirrored.sort(), `columns of ${name}`);
      assert.deepEqual(table.key, key, `key of ${name}`);
    }
  });

  test("the columns the phone may change are columns of the table, and never the server's own", () => {
    for (const [name, table] of Object.entries(syncedTables)) {
      for (const column of table.changeable) {
        assert.ok(table.columns.includes(column), `${name}.${column} is a column`);
        assert.ok(![...table.key, "created_at", "updated_at"].includes(column), `${name}.${column} is the server's`);
      }
    }
    assert.deepEqual([...pushedTables].sort(), Object.keys(syncedTables).sort(), "every table has its place in the order of the push, once");
  });

  test("what is sent of a row made on the phone: its key, never the server's own columns, and all that may change later", () => {
    for (const [name, table] of Object.entries(syncedTables)) {
      if (table.creatable.length === 0) {
        continue;
      }
      for (const column of table.creatable) {
        assert.ok(table.columns.includes(column), `${name}.${column} is a column`);
        // Who did it is for the server alone to say.
        assert.ok(!["done_by", "completed_by"].includes(column), `${name}.${column} is the server's`);
        // These say when they were noted, which decides between two of one day.
        const isItsMoment = ["sheep_health_records", "upkeep_records", "sheep_washes"].includes(name) && column === "created_at";
        assert.ok(isItsMoment || !["created_at", "updated_at"].includes(column), `${name}.${column} is the server's`);
      }
      for (const column of table.key) {
        assert.ok(table.creatable.includes(column), `a new row of ${name} goes with its ${column}`);
      }
      for (const column of table.changeable) {
        assert.ok(table.creatable.includes(column), `a new row of ${name} changed before it is sent goes with its ${column}`);
      }
    }
    assert.ok(syncedTables.farms.creatable.length > 0, "a farm is made on the phone");
    assert.deepEqual(syncedTables.farm_members.creatable, [], "the server makes the memberships");
  });

  test("each feed gives every row one place: its scope and its order hold the key", () => {
    const feeds = [membershipsOf(userA), ...feedsOfFarm("some-farm", true)];
    assert.equal(feeds.length, 1 + farmFeeds.length);

    for (const feed of feeds) {
      const table = syncedTables[feed.table];
      // Rows changed at the same moment are told apart by the column of the
      // order, within the scope: between them the two hold the whole key.
      for (const column of table.key) {
        assert.ok([feed.scope.column, feed.orderedBy].includes(column), `${feed.table} by ${feed.scope.column}: ${column} is part of the place`);
      }
      assert.ok(table.key.includes(feed.orderedBy), `${feed.table} is ordered by a column of its key`);
      assert.ok(table.columns.includes(feed.scope.column) && table.columns.includes("updated_at"));
    }
    for (const feed of farmFeeds) {
      assert.ok(!feed.ownRows || syncedTables[feed.table].columns.includes(feed.ownRows));
      // What belongs to an entry is read with it: the entry is in the list, and belongs to nothing itself.
      const entry = farmFeeds.find((one) => one.table === feed.of);
      assert.ok(!feed.of || (entry && !entry.of && !entry.ownerOnly), `${feed.table} belongs to ${feed.of}`);
    }
    assert.equal(farmFeeds[0].table, "farms", "the farm itself is asked for first");
    assert.deepEqual([...new Set(feeds.map((feed) => feed.table))].sort(), Object.keys(syncedTables).sort(), "every table of the phone is asked for");
  });

  test("the money of a farm is asked for by its owner only", () => {
    const tablesOf = (feeds) => feeds.map((feed) => feed.table);
    const forTheOwner = tablesOf(feedsOfFarm("some-farm", true));
    const forAWorker = tablesOf(feedsOfFarm("some-farm", false));

    assert.deepEqual(
      forTheOwner.filter((table) => !forAWorker.includes(table)),
      ["sheep_prices", "finance_entries", "feed_purchase_costs"],
      "what only the owner has",
    );
    assert.deepEqual(forAWorker, [
      "farms",
      "farm_members",
      "sheep",
      "sheep_weight_records",
      "sheep_health_records",
      "sheep_matings",
      "farm_tasks",
      "farm_task_animals",
      "feed_items",
      "feed_movements",
      "feed_rounds",
      "feed_round_items",
      "upkeep_items",
      "upkeep_item_animals",
      "sheep_washes",
      "upkeep_records",
      "notification_preferences",
      "notifications",
    ]);
    // A table whose name speaks of money is never for everyone.
    for (const feed of farmFeeds) {
      if (/price|cost|finance|expense|income|payment/.test(feed.table)) {
        assert.equal(feed.ownerOnly, true, `${feed.table} holds money`);
      }
    }
  });

  test("the rows after a row, in the words of the API", () => {
    assert.equal(
      afterRow({ updatedAt: "2026-12-13T02:44:32.824123+00:00", id: userB }, "user_id"),
      `updated_at.gt."2026-12-13T02:44:32.824123+00:00",and(updated_at.eq."2026-12-13T02:44:32.824123+00:00",user_id.gt."${userB}")`,
    );
  });
});

describe("an owner's phone", () => {
  test("receives the farm and its people, then what changes", async () => {
    const server = await newServer();
    const database = await openPhone();
    const { call: fetchPage, requests } = watched(pagesFor(server, userA));
    const farmId = await createFarm(server, userA, "Baobab Farm");
    const heard = listenTo(database, ["farms", "farm_members", "sync_cursors"]);

    // The first time: everything.
    assert.deepEqual(await pullAccount(database, fetchPage, userA), { ok: true });

    assert.deepEqual(await phoneRows(database, "farms"), await serverRows(server, "farms"), "the farm, letter for letter");
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members"));
    assert.deepEqual(requests.map(shortly), ["farm_members where user_id: beginning", ...from("beginning", theOwnerAsks)]);
    assert.deepEqual(await phoneFeeds(database), [
      `farm_members where farm_id = ${farmId}`,
      `farm_members where user_id = ${userA}`,
      `farm_task_animals where farm_id = ${farmId}`,
      `farm_tasks where farm_id = ${farmId}`,
      `farms where id = ${farmId}`,
      `feed_items where farm_id = ${farmId}`,
      `feed_movements where farm_id = ${farmId}`,
      `feed_purchase_costs where farm_id = ${farmId}`,
      `feed_round_items where farm_id = ${farmId}`,
      `feed_rounds where farm_id = ${farmId}`,
      `finance_entries where farm_id = ${farmId}`,
      `notification_preferences where farm_id = ${farmId}`,
      `notifications where farm_id = ${farmId}`,
      `sheep where farm_id = ${farmId}`,
      `sheep_health_records where farm_id = ${farmId}`,
      `sheep_matings where farm_id = ${farmId}`,
      `sheep_prices where farm_id = ${farmId}`,
      `sheep_washes where farm_id = ${farmId}`,
      `sheep_weight_records where farm_id = ${farmId}`,
      `upkeep_item_animals where farm_id = ${farmId}`,
      `upkeep_items where farm_id = ${farmId}`,
      `upkeep_records where farm_id = ${farmId}`,
    ]);
    assert.deepEqual(heard, { farms: 1, farm_members: 1, sync_cursors: 22 }, "the owner's own row comes twice and counts once");
    assert.deepEqual(await database.all("select distinct local_state, local_error, local_revision from farm_members"), [
      { local_state: "synced", local_error: null, local_revision: 0 },
    ]);
    assert.equal(await belongsTo(database, userA), true);

    // The next time, with nothing new on the server: the last rows are read again and nothing changes.
    requests.length = 0;
    assert.deepEqual(await pullAccount(database, fetchPage, userA), { ok: true });

    // A farm without animals, without feed, without health events, matings, tasks, upkeep, money or notifications has no last row to start from in those nineteen feeds.
    assert.deepEqual(requests.map(shortly), [
      "farm_members where user_id: moment",
      "farms where id: moment",
      "farm_members where farm_id: moment",
      "sheep where farm_id: beginning",
      "sheep_prices where farm_id: beginning",
      "finance_entries where farm_id: beginning",
      "sheep_weight_records where farm_id: beginning",
      "sheep_health_records where farm_id: beginning",
      "sheep_matings where farm_id: beginning",
      "farm_tasks where farm_id: beginning",
      "farm_task_animals where farm_id: beginning",
      "feed_items where farm_id: beginning",
      "feed_purchase_costs where farm_id: beginning",
      "feed_movements where farm_id: beginning",
      "feed_rounds where farm_id: beginning",
      "feed_round_items where farm_id: beginning",
      "upkeep_items where farm_id: beginning",
      "upkeep_item_animals where farm_id: beginning",
      "sheep_washes where farm_id: beginning",
      "upkeep_records where farm_id: beginning",
      "notification_preferences where farm_id: beginning",
      "notifications where farm_id: beginning",
    ]);
    assert.deepEqual(heard, { farms: 1, farm_members: 1, sync_cursors: 22 }, "no screen is told to read again");

    // The owner renames the farm on another phone.
    await done(await asUser(server, userA, () => server.query("update public.farms set name = 'Ferme du Baobab' where id = $1", [farmId])));
    assert.deepEqual(await pullAccount(database, fetchPage, userA), { ok: true });

    assert.equal((await database.first("select name from farms")).name, "Ferme du Baobab");
    assert.deepEqual(heard, { farms: 2, farm_members: 1, sync_cursors: 22 }, "only the farm changed");

    // A worker joins, is given another name, then is removed.
    await join(server, userA, farmId, userB, "Moussa");
    assert.deepEqual(await pullAccount(database, fetchPage, userA), { ok: true });
    assert.deepEqual(await database.all("select role, name from farm_members order by role"), [
      { role: "owner", name: null },
      { role: "worker", name: "Moussa" },
    ]);

    await done(
      await asUser(server, userA, () =>
        server.query("update public.farm_members set name = 'Moussa Diop' where farm_id = $1 and user_id = $2", [farmId, userB]),
      ),
    );
    await pullAccount(database, fetchPage, userA);
    assert.equal((await database.first("select name from farm_members where user_id = ?", [userB])).name, "Moussa Diop");

    await removeMember(server, userA, farmId, userB);
    await pullAccount(database, fetchPage, userA);
    const removed = await database.first("select deleted_at from farm_members where user_id = ?", [userB]);
    assert.ok(removed.deleted_at, "the worker's row stays, marked as removed");
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members"));
    await server.close();
  });

  test("receives a long list page by page, each row once, rows written together included", async () => {
    const server = await newServer();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    await join(server, userA, farmId, userC, "Awa");
    await join(server, userA, farmId, userD, "Ibrahima");
    // One request that touches the four rows: they all get the same moment.
    await server.query("update public.farm_members set name = name where farm_id = $1", [farmId]);
    const onServer = await serverRows(server, "farm_members");
    assert.equal(new Set(onServer.map((row) => row.updated_at)).size, 1, "the four rows have the same updated_at");

    for (const { pageSize, pages } of [
      { pageSize: 1, pages: ["beginning", "row", "row", "row", "row"] },
      { pageSize: 2, pages: ["beginning", "row", "row"] },
      { pageSize: 3, pages: ["beginning", "row"] },
      { pageSize: 4, pages: ["beginning", "row"] },
      { pageSize: 5, pages: ["beginning"] },
    ]) {
      const database = await openPhone();
      const { call: fetchPage, requests } = watched(pagesFor(server, userA));
      assert.deepEqual(await pullAccount(database, fetchPage, userA, { pageSize }), { ok: true });

      const ofTheFarm = requests.filter((request) => request.feed.table === "farm_members" && request.feed.scope.column === "farm_id");
      assert.deepEqual(
        ofTheFarm.map((request) => request.start.from),
        pages,
        `pages of ${pageSize}`,
      );
      assert.deepEqual(await phoneRows(database, "farm_members"), onServer, `pages of ${pageSize}: every row, once`);

      // Each page starts after the last row of the page before, in the server's own words.
      const ordered = [...onServer].sort((first, second) => (first.user_id < second.user_id ? -1 : 1));
      ofTheFarm.slice(1).forEach((request, index) => {
        const lastOfThePageBefore = ordered[(index + 1) * pageSize - 1];
        assert.deepEqual(request.start, { from: "row", updatedAt: lastOfThePageBefore.updated_at, id: lastOfThePageBefore.user_id });
      });
      const place = await database.first("select updated_at, row_id from sync_cursors where table_name = 'farm_members' and scope_column = 'farm_id'");
      assert.deepEqual(place, { updated_at: ordered[3].updated_at, row_id: ordered[3].user_id });
    }
    await server.close();
  });

  test("reads the last half minute again, where a row can still show up late", async () => {
    const server = await newServer();
    const database = await openPhone();
    const { call: fetchPage, requests } = watched(pagesFor(server, userA));
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    await join(server, userA, farmId, userC, "Awa");
    await pullAccount(database, fetchPage, userA);
    const place = await database.first("select updated_at from sync_cursors where table_name = 'farm_members' and scope_column = 'farm_id'");

    // Two requests that began before the phone's last reading and ended after
    // it: their rows carry a moment that the phone has already passed.
    await server.query("alter table public.farm_members disable trigger farm_members_updated_at");
    await server.query(
      "update public.farm_members set name = 'Moussa, 10 seconds before', updated_at = $1::timestamptz - interval '10 seconds' where user_id = $2",
      [place.updated_at, userB],
    );
    await server.query(
      "update public.farm_members set name = 'Awa, 5 minutes before', updated_at = $1::timestamptz - interval '5 minutes' where user_id = $2",
      [place.updated_at, userC],
    );
    await server.query("alter table public.farm_members enable trigger farm_members_updated_at");

    requests.length = 0;
    await pullAccount(database, fetchPage, userA);

    const again = requests.find((request) => request.feed.scope.column === "farm_id");
    assert.deepEqual(again.start, { from: "moment", updatedAt: momentBefore(place.updated_at, 30) });
    const names = Object.fromEntries((await database.all("select user_id, name from farm_members")).map((row) => [row.user_id, row.name]));
    assert.equal(names[userB], "Moussa, 10 seconds before", "a row that shows up within the half minute arrives");
    assert.equal(names[userC], "Awa", "an older one would be missed: no request of the app lasts that long");
    await server.close();
  });

  test("keeps a change of its own that the server has not accepted yet, and takes the rest of the row", async () => {
    const server = await newServer();
    const database = await openPhone();
    const fetchPage = pagesFor(server, userA);
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    await pullAccount(database, fetchPage, userA);
    const moussa = { farm_id: farmId, user_id: userB };
    const readRow = () =>
      database.first("select name, updated_at, deleted_at, local_state, local_error, local_revision, local_changes from farm_members where user_id = ?", [
        userB,
      ]);
    const onServer = async () => (await serverRows(server, "farm_members", `user_id = '${userB}'`))[0];
    const renameElsewhere = async (name) =>
      done(
        await asUser(server, userA, () => server.query("update public.farm_members set name = $1 where farm_id = $2 and user_id = $3", [name, farmId, userB])),
      );

    // The name is changed on this phone, and to something else on another one.
    await changeRow(database, "farm_members", moussa, { name: "Changed on this phone" });
    await renameElsewhere("Changed elsewhere");
    const heard = listenTo(database, ["farm_members"]);
    await pullAccount(database, fetchPage, userA);
    assert.deepEqual(await readRow(), {
      name: "Changed on this phone",
      updated_at: (await onServer()).updated_at,
      deleted_at: null,
      local_state: "pending",
      local_error: null,
      local_revision: 1,
      local_changes: '{"name":"Changed elsewhere"}',
    });
    assert.deepEqual(heard, { farm_members: 1 });

    // Read again with nothing new on the server: nothing changes.
    await pullAccount(database, fetchPage, userA);
    assert.deepEqual(heard, { farm_members: 1 }, "no screen is told to read again");

    // The worker is removed on the other phone: that column follows the server.
    await removeMember(server, userA, farmId, userB);
    await pullAccount(database, fetchPage, userA);
    const removed = await readRow();
    assert.equal(removed.deleted_at, (await onServer()).deleted_at);
    assert.equal(removed.name, "Changed on this phone");
    assert.equal(removed.local_state, "pending");

    // The same for a change the server has refused: it waits to be fixed, with its reason.
    await database.run("update farm_members set local_state = 'refused', local_error = 'the reason' where user_id = ?", [userB]);
    await renameElsewhere("Changed elsewhere again");
    await pullAccount(database, fetchPage, userA);
    const refused = await readRow();
    assert.deepEqual(
      [refused.name, refused.local_state, refused.local_error, refused.local_changes],
      ["Changed on this phone", "refused", "the reason", '{"name":"Changed elsewhere again"}'],
    );

    // A change the server already has is no longer one: the row is the server's again.
    await renameElsewhere("Changed on this phone");
    await pullAccount(database, fetchPage, userA);
    const same = await readRow();
    assert.deepEqual([same.local_state, same.local_error, same.local_changes, same.local_revision], ["synced", null, null, 1]);
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members"));
    await server.close();
  });

  test("keeps what arrived before the connection dropped, and goes on from there", async () => {
    const server = await newServer();
    const database = await openPhone();
    const { call: fetchPage, requests, answerInstead } = watched(pagesFor(server, userA));
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");

    // No connection at all.
    answerInstead(() => ({ ok: false, error: "offline" }));
    assert.deepEqual(await pullAccount(database, fetchPage, userA), { ok: false, error: "offline" });
    assert.equal(await wasPulled(database, membershipsOf(userA)), false, "nothing is known yet, not even that there is no farm");
    assert.deepEqual(await phoneRows(database, "farms"), []);

    // It drops at the third request, with pages of one row: the second page of the people of the farm.
    requests.length = 0;
    answerInstead((request, number) => (number === 4 ? { ok: false, error: "offline" } : null));
    assert.deepEqual(await pullAccount(database, fetchPage, userA, { pageSize: 1 }), { ok: false, error: "offline" });
    assert.equal(await wasPulled(database, membershipsOf(userA)), true);
    assert.equal((await phoneRows(database, "farms")).length, 1, "the farm is there");
    assert.equal((await phoneRows(database, "farm_members")).length, 1, "and the first page of its people");

    answerInstead(null);
    assert.deepEqual(await pullAccount(database, fetchPage, userA, { pageSize: 1 }), { ok: true });
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members"));

    // The server answers, but with an error.
    answerInstead(() => ({ ok: false, error: "unknown" }));
    assert.deepEqual(await pullAccount(database, fetchPage, userA), { ok: false, error: "unknown" });
    await server.close();
  });

  test("refuses an answer that is not made of rows, and writes none of it", async () => {
    const server = await newServer();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    const good = (await serverRows(server, "farm_members"))[0];
    assert.equal(good.farm_id, farmId);

    const answers = {
      "a page of a web site": "<html>Sign in to the Wi-Fi</html>",
      "something that is not a row": [good, "a text"],
      "a row without one of its columns": [good, { ...good, role: undefined }],
      "a row with a list in a column": [good, { ...good, name: ["Moussa"] }],
      "a moment that is not one": [good, { ...good, updated_at: 'now",id.gt."0' }],
      "an id that is not one": [good, { ...good, farm_id: 'x",and(true' }],
    };
    for (const [what, rows] of Object.entries(answers)) {
      const database = await openPhone();
      assert.deepEqual(await pullAccount(database, async () => ({ ok: true, rows }), userA), { ok: false, error: "unknown" }, what);
      assert.deepEqual(await phoneRows(database, "farm_members"), [], what);
      assert.equal(await wasPulled(database, membershipsOf(userA)), false, what);
    }
    await server.close();
  });
});

describe("what each person may see", () => {
  test("a worker receives the farm and all its people, someone without a farm receives nothing", async () => {
    const server = await newServer();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    await join(server, userA, farmId, userC, "Awa");

    const workersPhone = await openPhone();
    assert.deepEqual(await pullAccount(workersPhone, pagesFor(server, userB), userB), { ok: true });
    assert.deepEqual(await phoneRows(workersPhone, "farms"), await serverRows(server, "farms"));
    assert.deepEqual(await phoneRows(workersPhone, "farm_members"), await serverRows(server, "farm_members"));

    const strangersPhone = await openPhone();
    const { call: fetchPage, requests } = watched(pagesFor(server, userD));
    assert.deepEqual(await pullAccount(strangersPhone, fetchPage, userD), { ok: true });
    assert.deepEqual(await phoneRows(strangersPhone, "farms"), []);
    assert.deepEqual(await phoneRows(strangersPhone, "farm_members"), []);
    assert.equal(requests.length, 1, "only their own memberships are asked for");
    assert.equal(await wasPulled(strangersPhone, membershipsOf(userD)), true, "the phone now knows that there is no farm");
    await server.close();
  });

  test("a worker who is removed loses the farm, and gets it back whole when invited again", async () => {
    const server = await newServer();
    const database = await openPhone();
    const { call: fetchPage, requests } = watched(pagesFor(server, userB));
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    await join(server, userA, farmId, userC, "Awa");
    await pullAccount(database, fetchPage, userB);
    assert.equal((await phoneRows(database, "farm_members")).length, 3);

    await removeMember(server, userA, farmId, userB);
    const heard = listenTo(database, ["farms", "farm_members"]);
    requests.length = 0;
    assert.deepEqual(await pullAccount(database, fetchPage, userB), { ok: true });

    assert.deepEqual(await phoneRows(database, "farms"), [], "the farm is gone from the phone");
    const left = await phoneRows(database, "farm_members");
    assert.equal(left.length, 1, "with its other people");
    assert.equal(left[0].user_id, userB);
    assert.ok(left[0].deleted_at, "their own membership stays, and says that it has ended");
    assert.deepEqual(await phoneFeeds(database), [`farm_members where user_id = ${userB}`]);
    assert.deepEqual(requests.map(shortly), ["farm_members where user_id: moment"], "the farm is no longer asked for");
    assert.deepEqual(heard, { farms: 1, farm_members: 2 });

    // Still removed at the next reading: nothing to forget twice.
    assert.deepEqual(await pullAccount(database, fetchPage, userB), { ok: true });
    assert.deepEqual(heard, { farms: 1, farm_members: 2 });

    // Invited again, under another name.
    await join(server, userA, farmId, userB, "Moussa Diop");
    requests.length = 0;
    assert.deepEqual(await pullAccount(database, fetchPage, userB), { ok: true });
    assert.deepEqual(requests.map(shortly), ["farm_members where user_id: moment", ...from("beginning", aWorkerAsks)]);
    assert.deepEqual(await phoneRows(database, "farms"), await serverRows(server, "farms"));
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members"));
    assert.equal((await database.first("select name from farm_members where user_id = ?", [userB])).name, "Moussa Diop");
    await server.close();
  });

  test("someone with two farms receives both", async () => {
    const server = await newServer();
    const database = await openPhone();
    const ownFarm = await createFarm(server, userA, "Baobab Farm");
    const otherFarm = await createFarm(server, userC, "Ferme des Niayes");
    await join(server, userC, otherFarm, userA, "Awa");
    await join(server, userC, otherFarm, userD, "Ibrahima");

    assert.deepEqual(await pullAccount(database, pagesFor(server, userA), userA), { ok: true });

    assert.deepEqual(await phoneRows(database, "farms"), await serverRows(server, "farms"));
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members"));
    assert.deepEqual(
      (await database.all("select farm_id, role from farm_members where user_id = ? order by role", [userA])).map((row) => `${row.role} of ${row.farm_id}`),
      [`owner of ${ownFarm}`, `worker of ${otherFarm}`],
    );
    await server.close();
  });
});

describe("a phone that changes hands", () => {
  test("holds nothing of the account before", async () => {
    const server = await newServer();
    const database = await openPhone();
    const farmOfA = await createFarm(server, userA, "Baobab Farm");
    const farmOfC = await createFarm(server, userC, "Ferme des Niayes");
    await join(server, userC, farmOfC, userB, "Moussa");
    await pullAccount(database, pagesFor(server, userA), userA);
    assert.equal((await database.first("select id from farms")).id, farmOfA);

    assert.deepEqual(await pullAccount(database, pagesFor(server, userB), userB), { ok: true });

    assert.equal(await belongsTo(database, userB), true);
    assert.deepEqual(
      (await database.all("select id from farms")).map((farm) => farm.id),
      [farmOfC],
    );
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members", `farm_id = '${farmOfC}'`));
    assert.ok((await phoneFeeds(database)).every((feed) => !feed.includes(userA) && !feed.includes(farmOfA)));
    await server.close();
  });

  test("a reading under way stops writing when the account signs out", async () => {
    const server = await newServer();
    const database = await openPhone();
    const { call: fetchPage, requests, answerInstead } = watched(pagesFor(server, userA));
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");

    // The account signs out while the second request is on its way.
    answerInstead(async (request, number) => {
      if (number === 2) {
        await forgetAccount(database);
      }
      return null;
    });
    assert.deepEqual(await pullAccount(database, fetchPage, userA), { ok: false, error: "stopped" });

    assert.equal(requests.length, 2, "nothing more is asked");
    assert.deepEqual(await phoneRows(database, "farms"), []);
    assert.deepEqual(await phoneRows(database, "farm_members"), []);
    assert.deepEqual(await phoneFeeds(database), []);
    await server.close();
  });
});

describe("the animals of a farm", () => {
  // A farm of userA with a worker (userB), a ewe with her measurements, a ram,
  // their lamb, two weights of the ewe, and what the ewe cost.
  async function farmWithAnimals() {
    const server = await newServer();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    const ewe = await addSheep(server, userA, farmId, {
      tag_number: "0231",
      name: "Awa",
      breed: "Ladoum",
      birth_date: "2024-09-14",
      height_cm: 78.5,
      body_length_cm: 92,
      purchase_date: "2025-01-10",
      notes: "White, black spot on the left ear",
    });
    const ram = await addSheep(server, userB, farmId, { tag_number: "0150", name: "Samba", sex: "male" });
    const lamb = await addSheep(server, userB, farmId, { tag_number: "0302", sex: "female", birth_date: "2026-06-14", sire_id: ram, dam_id: ewe });
    await addWeight(server, userB, farmId, ewe, { measured_on: "2026-11-02", weight_kg: 52.4 });
    await addWeight(server, userB, farmId, ewe, { measured_on: "2026-12-01", weight_kg: 54 });
    await setPrices(server, userA, farmId, ewe, { purchase_price: 350000 });
    return { server, farmId, ewe, ram, lamb };
  }
  const sheepTables = ["sheep", "sheep_weight_records", "sheep_prices"];

  test("the owner's phone receives them with their weights and their prices, as the server writes them", async () => {
    const { server, ewe, ram, lamb } = await farmWithAnimals();
    const database = await openPhone();
    const heard = listenTo(database, sheepTables);

    assert.deepEqual(await pullAccount(database, pagesFor(server, userA), userA), { ok: true });

    for (const table of sheepTables) {
      assert.deepEqual(await phoneRows(database, table), await serverRows(server, table), `${table}, value for value`);
    }
    assert.deepEqual(heard, { sheep: 1, sheep_weight_records: 1, sheep_prices: 1 });
    const onPhone = await database.first(
      "select tag_number, sex, status, birth_date, height_cm, body_length_cm, width_cm, local_state from sheep where id = ?",
      [ewe],
    );
    assert.deepEqual(onPhone, {
      tag_number: "0231",
      sex: "female",
      status: "alive",
      birth_date: "2024-09-14",
      height_cm: 78.5,
      body_length_cm: 92,
      width_cm: null,
      local_state: "synced",
    });
    assert.deepEqual(await database.first("select sire_id, dam_id from sheep where id = ?", [lamb]), { sire_id: ram, dam_id: ewe });
    assert.deepEqual(await database.all("select measured_on, weight_kg from sheep_weight_records where sheep_id = ? order by measured_on", [ewe]), [
      { measured_on: "2026-11-02", weight_kg: 52.4 },
      { measured_on: "2026-12-01", weight_kg: 54 },
    ]);
    assert.deepEqual(await database.all("select sheep_id, purchase_price, sale_price from sheep_prices"), [
      { sheep_id: ewe, purchase_price: 350000, sale_price: null },
    ]);

    // Read again with nothing new: no screen is told.
    assert.deepEqual(await pullAccount(database, pagesFor(server, userA), userA), { ok: true });
    assert.deepEqual(heard, { sheep: 1, sheep_weight_records: 1, sheep_prices: 1 });
    await server.close();
  });

  test("a worker's phone receives the animals and their weights, and never a price", async () => {
    const { server, farmId } = await farmWithAnimals();
    const database = await openPhone();
    const { call: fetchPage, requests } = watched(pagesFor(server, userB));

    assert.deepEqual(await pullAccount(database, fetchPage, userB), { ok: true });

    assert.deepEqual(await phoneRows(database, "sheep"), await serverRows(server, "sheep"));
    assert.deepEqual(await phoneRows(database, "sheep_weight_records"), await serverRows(server, "sheep_weight_records"));
    assert.deepEqual(await phoneRows(database, "sheep_prices"), [], "no price on a worker's phone");
    assert.deepEqual(requests.map(shortly), ["farm_members where user_id: beginning", ...from("beginning", aWorkerAsks)], "and none was asked for");
    assert.ok(!(await phoneFeeds(database)).some((feed) => feed.startsWith("sheep_prices")), "the phone keeps no place in that feed");

    // If a phone asked all the same, the server would give a worker nothing.
    const pricesOfTheFarm = feedsOfFarm(farmId, true).find((feed) => feed.table === "sheep_prices");
    const answer = await pagesFor(
      server,
      userB,
    )({ feed: pricesOfTheFarm, columns: syncedTables.sheep_prices.columns, start: { from: "beginning" }, limit: 50 });
    assert.deepEqual(answer, { ok: true, rows: [] });
    assert.equal((await serverRows(server, "sheep_prices")).length, 1, "which the server does have");
    await server.close();
  });

  test("a phone holds the prices of the farm its person owns, not of the one they work in", async () => {
    const { server, farmId, ewe } = await farmWithAnimals();
    // userB also has a farm of their own, with an animal and its price.
    const ownFarm = await createFarm(server, userB, "Ferme des Niayes");
    const ownEwe = await addSheep(server, userB, ownFarm, { tag_number: "0001", status: "sold", sale_date: "2026-01-10" });
    await setPrices(server, userB, ownFarm, ownEwe, { purchase_price: 90000, sale_price: 120000 });
    const database = await openPhone();
    const { call: fetchPage, requests } = watched(pagesFor(server, userB));

    assert.deepEqual(await pullAccount(database, fetchPage, userB), { ok: true });

    assert.deepEqual(await database.all("select sheep_id, farm_id, purchase_price, sale_price from sheep_prices"), [
      { sheep_id: ownEwe, farm_id: ownFarm, purchase_price: 90000, sale_price: 120000 },
    ]);
    assert.deepEqual(
      requests.filter((request) => request.feed.table === "sheep_prices").map((request) => request.feed.scope.value),
      [ownFarm],
    );
    assert.equal((await phoneRows(database, "sheep")).length, 4, "the animals of both farms");

    // A price of the other farm that got onto this phone some other way does
    // not stay: neither the row, nor a change to it that waited, nor its place.
    await database.run(
      "insert into sheep_prices (sheep_id, farm_id, purchase_price, created_at, updated_at, local_state, local_revision) values (?, ?, ?, ?, ?, 'pending', 1)",
      [ewe, farmId, 1, "2026-12-13T08:00:00+00:00", "2026-12-13T08:00:00+00:00"],
    );
    await database.run("insert into sync_cursors (table_name, scope_column, scope_value, pulled_at) values ('sheep_prices', 'farm_id', ?, ?)", [
      farmId,
      "2026-12-13T08:00:00Z",
    ]);
    const heard = listenTo(database, ["sheep_prices", "sheep"]);

    assert.deepEqual(await pullAccount(database, fetchPage, userB), { ok: true });

    assert.deepEqual(
      (await database.all("select farm_id from sheep_prices")).map((row) => row.farm_id),
      [ownFarm],
    );
    assert.deepEqual(
      (await phoneFeeds(database)).filter((feed) => feed.startsWith("sheep_prices")),
      [`sheep_prices where farm_id = ${ownFarm}`],
    );
    assert.deepEqual(heard, { sheep_prices: 1, sheep: 0 }, "the screens that show prices are told, the others are not");
    await server.close();
  });

  test("many animals written together arrive page by page, each one once", async () => {
    const server = await newServer();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    // One request for the whole flock: every row gets the same moment.
    await done(
      await asUser(server, userA, () =>
        server.query(
          "insert into public.sheep (farm_id, tag_number, sex) select $1, lpad(number::text, 4, '0'), 'female' from generate_series(1, 7) as number",
          [farmId],
        ),
      ),
    );
    const onServer = await serverRows(server, "sheep");
    assert.equal(new Set(onServer.map((row) => row.updated_at)).size, 1);

    const database = await openPhone();
    const { call: fetchPage, requests } = watched(pagesFor(server, userA));
    assert.deepEqual(await pullAccount(database, fetchPage, userA, { pageSize: 3 }), { ok: true });

    const ofTheFlock = requests.filter((request) => request.feed.table === "sheep");
    assert.deepEqual(
      ofTheFlock.map((request) => request.start.from),
      ["beginning", "row", "row"],
    );
    // The place between two pages is an animal's own id: the farm alone would not tell them apart.
    assert.deepEqual(ofTheFlock[1].start, { from: "row", updatedAt: onServer[2].updated_at, id: onServer[2].id });
    assert.deepEqual(await phoneRows(database, "sheep"), onServer);
    await server.close();
  });

  test("a worker who is removed loses the animals with the farm, and gets them back when invited again", async () => {
    const { server, farmId } = await farmWithAnimals();
    const database = await openPhone();
    const { call: fetchPage, requests } = watched(pagesFor(server, userB));
    await pullAccount(database, fetchPage, userB);
    assert.equal((await phoneRows(database, "sheep")).length, 3);

    await removeMember(server, userA, farmId, userB);
    const heard = listenTo(database, sheepTables);
    assert.deepEqual(await pullAccount(database, fetchPage, userB), { ok: true });

    assert.deepEqual(await phoneRows(database, "sheep"), []);
    assert.deepEqual(await phoneRows(database, "sheep_weight_records"), []);
    assert.deepEqual(await phoneFeeds(database), [`farm_members where user_id = ${userB}`], "and the places kept in its feeds");
    assert.deepEqual(heard, { sheep: 1, sheep_weight_records: 1, sheep_prices: 0 });

    await join(server, userA, farmId, userB, "Moussa");
    requests.length = 0;
    assert.deepEqual(await pullAccount(database, fetchPage, userB), { ok: true });
    assert.deepEqual(requests.map(shortly), ["farm_members where user_id: moment", ...from("beginning", aWorkerAsks)]);
    assert.deepEqual(await phoneRows(database, "sheep"), await serverRows(server, "sheep"));
    assert.deepEqual(await phoneRows(database, "sheep_weight_records"), await serverRows(server, "sheep_weight_records"));
    await server.close();
  });
});

describe("the feed of a farm", () => {
  // A farm of userA with a worker (userB), hay for the whole farm and
  // concentrate for the sheep, a purchase of each, what the sheep ate on two
  // days, and what the purchase of hay cost.
  async function farmWithFeed() {
    const server = await newServer();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    const hay = await addFeedItem(server, userA, farmId, { name: "Hay", low_stock_days: 10, notes: "From the market of Thiès" });
    const concentrate = await addFeedItem(server, userB, farmId, { name: "Concentrate", species: "sheep" });
    const hayBought = await addFeedMovement(server, userA, farmId, hay, { kind: "purchase", quantity: 500, recorded_on: "2026-12-01" });
    await addFeedMovement(server, userA, farmId, concentrate, { kind: "purchase", quantity: 300.5, recorded_on: "2026-12-02" });
    await addFeedMovement(server, userB, farmId, hay, { quantity: 23, recorded_on: "2026-12-14", species: "sheep" });
    await addFeedMovement(server, userB, farmId, hay, { quantity: 24.5, recorded_on: "2026-12-15", species: "sheep" });
    await setFeedCost(server, userA, farmId, hayBought, 96000);
    return { server, farmId, hay, concentrate, hayBought };
  }
  const feedTables = ["feed_items", "feed_movements", "feed_purchase_costs"];

  test("the owner's phone receives the items, the movements and the costs, as the server writes them", async () => {
    const { server, hay, hayBought } = await farmWithFeed();
    const database = await openPhone();
    const heard = listenTo(database, feedTables);

    assert.deepEqual(await pullAccount(database, pagesFor(server, userA), userA), { ok: true });

    for (const table of feedTables) {
      assert.deepEqual(await phoneRows(database, table), await serverRows(server, table), `${table}, value for value`);
    }
    assert.deepEqual(heard, { feed_items: 1, feed_movements: 1, feed_purchase_costs: 1 });
    assert.deepEqual(await database.first("select name, unit, species, low_stock_days, notes, local_state from feed_items where id = ?", [hay]), {
      name: "Hay",
      unit: "kg",
      species: null,
      low_stock_days: 10,
      notes: "From the market of Thiès",
      local_state: "synced",
    });
    assert.deepEqual(await database.all("select kind, quantity, recorded_on, species from feed_movements where feed_item_id = ? order by recorded_on", [hay]), [
      { kind: "purchase", quantity: 500, recorded_on: "2026-12-01", species: null },
      { kind: "usage", quantity: 23, recorded_on: "2026-12-14", species: "sheep" },
      { kind: "usage", quantity: 24.5, recorded_on: "2026-12-15", species: "sheep" },
    ]);
    assert.deepEqual(await database.all("select movement_id, total_cost from feed_purchase_costs"), [{ movement_id: hayBought, total_cost: 96000 }]);

    // Read again with nothing new: no screen is told.
    assert.deepEqual(await pullAccount(database, pagesFor(server, userA), userA), { ok: true });
    assert.deepEqual(heard, { feed_items: 1, feed_movements: 1, feed_purchase_costs: 1 });
    await server.close();
  });

  test("a worker's phone receives the items and the movements, and never a cost", async () => {
    const { server, farmId } = await farmWithFeed();
    const database = await openPhone();
    const { call: fetchPage, requests } = watched(pagesFor(server, userB));

    assert.deepEqual(await pullAccount(database, fetchPage, userB), { ok: true });

    assert.deepEqual(await phoneRows(database, "feed_items"), await serverRows(server, "feed_items"));
    assert.deepEqual(await phoneRows(database, "feed_movements"), await serverRows(server, "feed_movements"));
    assert.deepEqual(await phoneRows(database, "feed_purchase_costs"), [], "no cost on a worker's phone");
    assert.deepEqual(requests.map(shortly), ["farm_members where user_id: beginning", ...from("beginning", aWorkerAsks)], "and none was asked for");
    assert.ok(!(await phoneFeeds(database)).some((feed) => feed.startsWith("feed_purchase_costs")), "the phone keeps no place in that feed");

    // If a phone asked all the same, the server would give a worker nothing.
    const costsOfTheFarm = feedsOfFarm(farmId, true).find((feed) => feed.table === "feed_purchase_costs");
    const answer = await pagesFor(
      server,
      userB,
    )({ feed: costsOfTheFarm, columns: syncedTables.feed_purchase_costs.columns, start: { from: "beginning" }, limit: 50 });
    assert.deepEqual(answer, { ok: true, rows: [] });
    assert.equal((await serverRows(server, "feed_purchase_costs")).length, 1, "which the server does have");
    await server.close();
  });

  test("a phone holds the costs of the farm its person owns, not of the one they work in", async () => {
    const { server, farmId, hayBought } = await farmWithFeed();
    // userB also has a farm of their own, with a purchase and its cost.
    const ownFarm = await createFarm(server, userB, "Ferme des Niayes");
    const ownHay = await addFeedItem(server, userB, ownFarm, { name: "Foin" });
    const ownPurchase = await addFeedMovement(server, userB, ownFarm, ownHay, { kind: "purchase", quantity: 100, recorded_on: "2026-12-10" });
    await setFeedCost(server, userB, ownFarm, ownPurchase, 20000);
    const database = await openPhone();
    const { call: fetchPage, requests } = watched(pagesFor(server, userB));

    assert.deepEqual(await pullAccount(database, fetchPage, userB), { ok: true });

    assert.deepEqual(await database.all("select movement_id, farm_id, total_cost from feed_purchase_costs"), [
      { movement_id: ownPurchase, farm_id: ownFarm, total_cost: 20000 },
    ]);
    assert.deepEqual(
      requests.filter((request) => request.feed.table === "feed_purchase_costs").map((request) => request.feed.scope.value),
      [ownFarm],
    );
    assert.equal((await phoneRows(database, "feed_items")).length, 3, "the feed of both farms");

    // A cost of the other farm that got onto this phone some other way does not stay.
    await database.run(
      "insert into feed_purchase_costs (movement_id, farm_id, total_cost, created_at, updated_at, local_state, local_revision) values (?, ?, ?, ?, ?, 'pending', 1)",
      [hayBought, farmId, 1, "2026-12-13T08:00:00+00:00", "2026-12-13T08:00:00+00:00"],
    );
    assert.deepEqual(await pullAccount(database, fetchPage, userB), { ok: true });
    assert.deepEqual(
      (await database.all("select farm_id from feed_purchase_costs")).map((row) => row.farm_id),
      [ownFarm],
    );
    await server.close();
  });

  test("a worker who is removed loses the feed with the farm, and gets it back when invited again", async () => {
    const { server, farmId } = await farmWithFeed();
    const database = await openPhone();
    const { call: fetchPage } = watched(pagesFor(server, userB));
    await pullAccount(database, fetchPage, userB);
    assert.equal((await phoneRows(database, "feed_movements")).length, 4);

    await removeMember(server, userA, farmId, userB);
    const heard = listenTo(database, feedTables);
    assert.deepEqual(await pullAccount(database, fetchPage, userB), { ok: true });

    assert.deepEqual(await phoneRows(database, "feed_items"), []);
    assert.deepEqual(await phoneRows(database, "feed_movements"), []);
    assert.deepEqual(heard, { feed_items: 1, feed_movements: 1, feed_purchase_costs: 0 });

    await join(server, userA, farmId, userB, "Moussa");
    assert.deepEqual(await pullAccount(database, fetchPage, userB), { ok: true });
    assert.deepEqual(await phoneRows(database, "feed_items"), await serverRows(server, "feed_items"));
    assert.deepEqual(await phoneRows(database, "feed_movements"), await serverRows(server, "feed_movements"));
    await server.close();
  });
});

describe("the health events of the farm", () => {
  async function farmWithHealth() {
    const server = await newServer();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    const awa = await addSheep(server, userA, farmId, { tag_number: "0231", name: "Awa" });
    const pox = await addHealthRecord(server, userA, farmId, awa, {
      kind: "vaccination",
      title: "Sheep pox",
      recorded_on: "2026-06-14",
      next_due_on: "2026-12-14",
    });
    await addHealthRecord(server, userB, farmId, awa, {
      kind: "treatment",
      title: "Oxytetracycline",
      recorded_on: "2026-12-06",
      withdrawal_until: "2026-12-20",
      notes: "foot rot",
    });
    return { server, farmId, awa, pox };
  }

  test("every phone of the farm receives them as the server writes them, the worker's too", async () => {
    const { server, awa } = await farmWithHealth();
    for (const userId of [userA, userB]) {
      const database = await openPhone();
      const heard = listenTo(database, ["sheep_health_records"]);

      assert.deepEqual(await pullAccount(database, pagesFor(server, userId), userId), { ok: true });

      assert.deepEqual(await phoneRows(database, "sheep_health_records"), await serverRows(server, "sheep_health_records"), "value for value");
      assert.deepEqual(heard, { sheep_health_records: 1 });
      assert.deepEqual(
        await database.all(
          "select kind, title, recorded_on, next_due_on, withdrawal_until, notes, local_state from sheep_health_records where sheep_id = ? order by recorded_on",
          [awa],
        ),
        [
          {
            kind: "vaccination",
            title: "Sheep pox",
            recorded_on: "2026-06-14",
            next_due_on: "2026-12-14",
            withdrawal_until: null,
            notes: null,
            local_state: "synced",
          },
          {
            kind: "treatment",
            title: "Oxytetracycline",
            recorded_on: "2026-12-06",
            next_due_on: null,
            withdrawal_until: "2026-12-20",
            notes: "foot rot",
            local_state: "synced",
          },
        ],
      );
      // Read again with nothing new: no screen is told.
      assert.deepEqual(await pullAccount(database, pagesFor(server, userId), userId), { ok: true });
      assert.deepEqual(heard, { sheep_health_records: 1 });
    }
    await server.close();
  });

  test("a correction and a removal made elsewhere reach the phone", async () => {
    const { server, pox } = await farmWithHealth();
    const database = await openPhone();
    assert.deepEqual(await pullAccount(database, pagesFor(server, userA), userA), { ok: true });

    await done(await asUser(server, userB, () => server.query("update public.sheep_health_records set next_due_on = '2026-12-21' where id = $1", [pox])));
    assert.deepEqual(await pullAccount(database, pagesFor(server, userA), userA), { ok: true });
    assert.equal((await database.first("select next_due_on from sheep_health_records where id = ?", [pox])).next_due_on, "2026-12-21");

    await done(await asUser(server, userA, () => server.query("update public.sheep_health_records set deleted_at = now() where id = $1", [pox])));
    assert.deepEqual(await pullAccount(database, pagesFor(server, userA), userA), { ok: true });
    assert.notEqual((await database.first("select deleted_at from sheep_health_records where id = ?", [pox])).deleted_at, null, "kept, marked as deleted");
    await server.close();
  });
});

describe("the matings of the farm", () => {
  test("every phone of the farm receives them as the server writes them, and what changes elsewhere", async () => {
    const server = await newServer();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    const awa = await addSheep(server, userA, farmId, { tag_number: "0231", name: "Awa" });
    const samba = await addSheep(server, userA, farmId, { tag_number: "0150", name: "Samba", sex: "male" });
    const mating = await addMating(server, userB, farmId, awa, { ram_id: samba, mated_on: "2026-07-15", expected_lambing_on: "2026-12-12" });

    for (const userId of [userA, userB]) {
      const database = await openPhone();
      assert.deepEqual(await pullAccount(database, pagesFor(server, userId), userId), { ok: true });
      assert.deepEqual(await phoneRows(database, "sheep_matings"), await serverRows(server, "sheep_matings"), "value for value");
      assert.deepEqual(
        await database.first("select ewe_id, ram_id, mated_on, expected_lambing_on, status, lambed_on, stillborn_count, local_state from sheep_matings"),
        {
          ewe_id: awa,
          ram_id: samba,
          mated_on: "2026-07-15",
          expected_lambing_on: "2026-12-12",
          status: "mated",
          lambed_on: null,
          stillborn_count: 0,
          local_state: "synced",
        },
      );
      await done(
        await asUser(server, userA, () =>
          server.query("update public.sheep_matings set status = 'lambed', lambed_on = '2026-12-10', stillborn_count = 1 where id = $1", [mating]),
        ),
      );
      assert.deepEqual(await pullAccount(database, pagesFor(server, userId), userId), { ok: true });
      assert.deepEqual(await database.first("select status, lambed_on, stillborn_count from sheep_matings where id = ?", [mating]), {
        status: "lambed",
        lambed_on: "2026-12-10",
        stillborn_count: 1,
      });
      await done(
        await asUser(server, userA, () =>
          server.query("update public.sheep_matings set status = 'mated', lambed_on = null, stillborn_count = 0 where id = $1", [mating]),
        ),
      );
    }
    await server.close();
  });
});

describe("the tasks of the farm", () => {
  test("every phone of the farm receives them with their animals as the server writes them, and what changes elsewhere", async () => {
    const server = await newServer();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    const awa = await addSheep(server, userA, farmId, { tag_number: "0231", name: "Awa" });
    const pox = await addHealthRecord(server, userA, farmId, awa, { title: "Sheep pox" });
    const task = await addTask(server, userB, farmId, {
      title: "Vaccinate the ewes",
      kind: "health",
      species: "sheep",
      due_on: "2026-12-20",
      health_kind: "vaccination",
      health_title: "Sheep pox",
      health_next_due_on: "2027-12-20",
    });
    const row = await addTaskAnimal(server, userB, farmId, task, awa);

    for (const userId of [userA, userB]) {
      const database = await openPhone();
      assert.deepEqual(await pullAccount(database, pagesFor(server, userId), userId), { ok: true });
      assert.deepEqual(await phoneRows(database, "farm_tasks"), await serverRows(server, "farm_tasks"), "value for value");
      assert.deepEqual(await phoneRows(database, "farm_task_animals"), await serverRows(server, "farm_task_animals"), "value for value");
      assert.deepEqual(
        await database.first(
          "select title, kind, species, due_on, completed_at, health_kind, health_title, health_next_due_on, health_withdrawal_until, local_state from farm_tasks",
        ),
        {
          title: "Vaccinate the ewes",
          kind: "health",
          species: "sheep",
          due_on: "2026-12-20",
          completed_at: null,
          health_kind: "vaccination",
          health_title: "Sheep pox",
          health_next_due_on: "2027-12-20",
          health_withdrawal_until: null,
          local_state: "synced",
        },
      );
      assert.deepEqual(await database.first("select task_id, sheep_id, done_at, health_record_id from farm_task_animals"), {
        task_id: task,
        sheep_id: awa,
        done_at: null,
        health_record_id: null,
      });
      // Ticked on another phone, with the event it wrote.
      await done(
        await asUser(server, userA, () => server.query("update public.farm_task_animals set done_at = now(), health_record_id = $2 where id = $1", [row, pox])),
      );
      await done(await asUser(server, userA, () => server.query("update public.farm_tasks set completed_at = now() where id = $1", [task])));
      assert.deepEqual(await pullAccount(database, pagesFor(server, userId), userId), { ok: true });
      const ticked = await database.first("select done_at, health_record_id from farm_task_animals where id = ?", [row]);
      assert.notEqual(ticked.done_at, null);
      assert.equal(ticked.health_record_id, pox);
      assert.notEqual((await database.first("select completed_at from farm_tasks where id = ?", [task])).completed_at, null);
      // Unticked again, for the other phone to see the same start.
      await done(
        await asUser(server, userA, () => server.query("update public.farm_task_animals set done_at = null, health_record_id = null where id = $1", [row])),
      );
      await done(await asUser(server, userA, () => server.query("update public.farm_tasks set completed_at = null where id = $1", [task])));
    }
    await server.close();
  });
});

describe("the equipment, the cleaning and the supplies of the farm", () => {
  test("a supply comes with its unit, its warning and its quantities, as numbers", async () => {
    const server = await newServer();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    const diesel = await addUpkeep(server, userA, farmId, { kind: "supply", name: "Diesel", every_days: null, unit: "L", low_stock: 7.5 });
    await addUpkeepRecord(server, userA, farmId, diesel, { kind: "purchase", quantity: 20 });
    await addUpkeepRecord(server, userA, farmId, diesel, { kind: "usage", quantity: 0.25 });
    const database = await openPhone();
    assert.deepEqual(await pullAccount(database, pagesFor(server, userA), userA), { ok: true });
    assert.deepEqual(await phoneRows(database, "upkeep_items"), await serverRows(server, "upkeep_items"), "value for value");
    assert.deepEqual(await phoneRows(database, "upkeep_records"), await serverRows(server, "upkeep_records"), "value for value");
    assert.deepEqual(await database.first("select kind, every_days, unit, low_stock from upkeep_items"), {
      kind: "supply",
      every_days: null,
      unit: "L",
      low_stock: 7.5,
    });
    assert.deepEqual(await database.all("select kind, quantity from upkeep_records order by kind"), [
      { kind: "purchase", quantity: 20 },
      { kind: "usage", quantity: 0.25 },
    ]);
    await server.close();
  });

  test("every phone of the farm receives them as the server writes them, and what changes elsewhere", async () => {
    const server = await newServer();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    const shelter = await addUpkeep(server, userB, farmId, { name: "Shelter A", species: "sheep" });
    const pump = await addUpkeep(server, userA, farmId, { kind: "equipment", name: "Water pump", every_days: null, notes: "Behind the well" });
    const broken = await addUpkeepRecord(server, userB, farmId, pump, { kind: "problem", done_on: "2026-12-14", notes: "No water comes up" });

    for (const userId of [userA, userB]) {
      const database = await openPhone();
      const heard = listenTo(database, ["upkeep_items", "upkeep_records"]);
      assert.deepEqual(await pullAccount(database, pagesFor(server, userId), userId), { ok: true });
      assert.deepEqual(await phoneRows(database, "upkeep_items"), await serverRows(server, "upkeep_items"), "value for value");
      assert.deepEqual(await phoneRows(database, "upkeep_records"), await serverRows(server, "upkeep_records"), "value for value");
      assert.deepEqual(
        await database.all("select kind, name, species, every_days, first_due_on, notes, stopped_on, local_state from upkeep_items order by name"),
        [
          {
            kind: "cleaning",
            name: "Shelter A",
            species: "sheep",
            every_days: 14,
            first_due_on: "2026-12-15",
            notes: null,
            stopped_on: null,
            local_state: "synced",
          },
          {
            kind: "equipment",
            name: "Water pump",
            species: null,
            every_days: null,
            first_due_on: "2026-12-15",
            notes: "Behind the well",
            stopped_on: null,
            local_state: "synced",
          },
        ],
      );
      assert.deepEqual(await database.first("select item_id, kind, done_on, notes, local_state from upkeep_records"), {
        item_id: pump,
        kind: "problem",
        done_on: "2026-12-14",
        notes: "No water comes up",
        local_state: "synced",
      });
      assert.deepEqual(heard, { upkeep_items: 1, upkeep_records: 1 });

      // On another phone the problem turns out to be the next day's, and the shelter is no longer cleaned.
      await done(await asUser(server, userA, () => server.query("update public.upkeep_records set done_on = '2026-12-15' where id = $1", [broken])));
      await done(await asUser(server, userB, () => server.query("update public.upkeep_items set stopped_on = '2026-12-15' where id = $1", [shelter])));
      assert.deepEqual(await pullAccount(database, pagesFor(server, userId), userId), { ok: true });
      assert.equal((await database.first("select done_on from upkeep_records where id = ?", [broken])).done_on, "2026-12-15");
      assert.equal((await database.first("select stopped_on from upkeep_items where id = ?", [shelter])).stopped_on, "2026-12-15");
      // Put back, for the other phone to see the same start.
      await done(await asUser(server, userA, () => server.query("update public.upkeep_records set done_on = '2026-12-14' where id = $1", [broken])));
      await done(await asUser(server, userB, () => server.query("update public.upkeep_items set stopped_on = null where id = $1", [shelter])));
    }
    await server.close();
  });
});

describe("the washing of the sheep, and who did what", () => {
  test("every phone of the farm receives them as the server writes them, and what changes elsewhere", async () => {
    const server = await newServer();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    const ewe = await addSheep(server, userA, farmId, { tag_number: "0231" });
    const everyone = await addWashing(server, userA, farmId, {});
    const once = await addWashing(server, userB, farmId, { every_days: null, flock_group: "picked" });
    const pick = await pickForWashing(server, userB, farmId, once, ewe);
    const washed = await addWash(server, userB, farmId, ewe, { item_id: everyone, washed_on: "2026-12-14" });
    await addWash(server, userA, farmId, ewe, { washed_on: "2026-12-15", notes: "After the rain" });
    await addUpkeepRecord(server, userB, farmId, everyone, { done_on: "2026-12-14" });
    const task = await addTask(server, userA, farmId, { title: "Mend the fence", kind: "maintenance" });
    await done(await asUser(server, userB, () => server.query("update public.farm_tasks set completed_at = now() where id = $1", [task])));
    const list = await addTask(server, userA, farmId, { title: "Trim the hooves" });
    const line = await addTaskAnimal(server, userA, farmId, list, ewe);
    await done(await asUser(server, userB, () => server.query("update public.farm_task_animals set done_at = now() where id = $1", [line])));

    const tables = ["upkeep_items", "upkeep_item_animals", "sheep_washes", "upkeep_records", "farm_tasks", "farm_task_animals"];
    for (const userId of [userA, userB]) {
      const database = await openPhone();
      assert.deepEqual(await pullAccount(database, pagesFor(server, userId), userId), { ok: true });
      for (const table of tables) {
        assert.deepEqual(await phoneRows(database, table), await serverRows(server, table), `${table}, value for value`);
      }
      assert.deepEqual(await database.all("select flock_group, every_days, species from upkeep_items order by flock_group"), [
        { flock_group: "all", every_days: 14, species: "sheep" },
        { flock_group: "picked", every_days: null, species: "sheep" },
      ]);
      assert.deepEqual(await database.all("select item_id, washed_on, notes, done_by, local_state from sheep_washes order by washed_on"), [
        { item_id: everyone, washed_on: "2026-12-14", notes: null, done_by: userB, local_state: "synced" },
        { item_id: null, washed_on: "2026-12-15", notes: "After the rain", done_by: userA, local_state: "synced" },
      ]);
      // Whoever holds the phone, the work has the name of the one who did it.
      assert.equal((await database.first("select completed_by from farm_tasks where id = ?", [task])).completed_by, userB);
      assert.equal((await database.first("select done_by from farm_task_animals where id = ?", [line])).done_by, userB);
      assert.equal((await database.first("select done_by from upkeep_records")).done_by, userB);

      // On another phone the wash turns out to be of the day before, and the ewe is no longer picked.
      await done(await asUser(server, userA, () => server.query("update public.sheep_washes set washed_on = '2026-12-13' where id = $1", [washed])));
      await done(await asUser(server, userA, () => server.query("update public.upkeep_item_animals set deleted_at = now() where id = $1", [pick])));
      assert.deepEqual(await pullAccount(database, pagesFor(server, userId), userId), { ok: true });
      assert.deepEqual(await database.first("select washed_on, done_by from sheep_washes where id = ?", [washed]), { washed_on: "2026-12-13", done_by: userB });
      assert.notEqual((await database.first("select deleted_at from upkeep_item_animals")).deleted_at, null);
      // Put back, for the other phone to see the same start.
      await done(await asUser(server, userA, () => server.query("update public.sheep_washes set washed_on = '2026-12-14' where id = $1", [washed])));
      await done(await asUser(server, userA, () => server.query("update public.upkeep_item_animals set deleted_at = null where id = $1", [pick])));
    }
    await server.close();
  });
});

// What the screens say of an entry is worked out from the rows that belong to
// it: the stock of a supply from what was bought and used, whether an animal
// may be sold from its care. They come in several requests, and a phone is
// looked at in between.
describe("a phone that is looked at while it reads", () => {
  // Which rows belong to which entry, from the links between the tables of the
  // server: a table that is added later is among them by itself.
  async function linksOf(server) {
    const found = await server.query(
      `select child.relname as rows, linked.attname as column, entry.relname as entry
       from pg_constraint link
       join pg_class child on child.oid = link.conrelid
       join pg_class entry on entry.oid = link.confrelid
       cross join lateral unnest(link.conkey) as own(number)
       join pg_attribute linked on linked.attrelid = link.conrelid and linked.attnum = own.number
       where link.contype = 'f' and link.connamespace = 'public'::regnamespace and linked.attname <> 'farm_id'
       order by 1, 2`,
    );
    return found.rows.filter((link) => link.rows in syncedTables && link.entry in syncedTables && link.rows !== link.entry && link.entry !== "farms");
  }
  // An animal is shown without the tasks it is on, and its care without the
  // task that asked for it: these rows belong to their task. In the same way
  // those of a washing belong to the washing: nobody would sell a sheep, or
  // treat one, for a wash that is not there yet.
  const apart = ["farm_task_animals of sheep", "farm_task_animals of sheep_health_records", "sheep_washes of sheep", "upkeep_item_animals of sheep"];
  const named = (link) => `${link.rows} of ${link.entry}`;

  // One entry of each kind, with one row or more of everything that can belong to it.
  async function addOneOfEach(server, farmId, tag) {
    const ewe = await addSheep(server, userA, farmId, { tag_number: `${tag}1` });
    const ram = await addSheep(server, userA, farmId, { tag_number: `${tag}2`, sex: "male" });
    await addWeight(server, userB, farmId, ewe, { measured_on: "2026-12-01", weight_kg: 54 });
    await setPrices(server, userA, farmId, ewe, { purchase_price: 350000 });
    await addHealthRecord(server, userB, farmId, ewe, {
      kind: "treatment",
      title: "Oxytetracycline",
      recorded_on: "2026-12-20",
      withdrawal_until: "2027-01-05",
    });
    await addMating(server, userB, farmId, ewe, { ram_id: ram });
    const task = await addTask(server, userA, farmId, { title: `Hooves ${tag}`, kind: "health" });
    await addTaskAnimal(server, userA, farmId, task, ewe);
    const hay = await addFeedItem(server, userA, farmId, { name: `Hay ${tag}` });
    const bought = await addFeedMovement(server, userA, farmId, hay, { kind: "purchase", quantity: 500 });
    await setFeedCost(server, userA, farmId, bought, 96000);
    await addFeedMovement(server, userB, farmId, hay, { quantity: 23 });
    const diesel = await addUpkeep(server, userA, farmId, { kind: "supply", name: `Diesel ${tag}`, every_days: null, unit: "L" });
    await addUpkeepRecord(server, userA, farmId, diesel, { kind: "purchase", quantity: 100 });
    await addUpkeepRecord(server, userB, farmId, diesel, { kind: "usage", quantity: 5.5 });
    const washing = await addWashing(server, userA, farmId, { flock_group: "picked" });
    await pickForWashing(server, userA, farmId, washing, ewe);
    await addWash(server, userB, farmId, ewe, { item_id: washing });
    await addUpkeepRecord(server, userB, farmId, washing, {});
  }

  // A look at the phone: the entries it has gained since `before` that lack something the server has of them.
  async function misread(database, links, onServer, before) {
    const wrong = new Set();
    for (const link of links) {
      const { key } = syncedTables[link.rows];
      const here = new Set((await phoneRows(database, link.rows)).map((row) => key.map((column) => row[column]).join(" ")));
      const gained = new Set((await phoneRows(database, link.entry)).map((row) => row.id).filter((id) => !before.has(id)));
      for (const row of onServer[link.rows]) {
        if (gained.has(row[link.column]) && !here.has(key.map((column) => row[column]).join(" "))) {
          wrong.add(`${link.entry} without its ${link.rows}`);
        }
      }
    }
    return [...wrong];
  }

  for (const [who, userId] of [
    ["the owner", userA],
    ["a worker", userB],
  ]) {
    test(`never shows an entry without what belongs to it, wherever the connection drops: ${who}`, async () => {
      const server = await newServer();
      const farmId = await createFarm(server, userA, "Baobab Farm");
      await join(server, userA, farmId, userB, "Moussa");
      const asked = feedsOfFarm(farmId, userId === userA).map((feed) => feed.table);
      const links = (await linksOf(server)).filter((link) => asked.includes(link.rows) && !apart.includes(named(link)));
      assert.ok(links.length > 6, "the links of the server's tables are found");

      const phones = [];
      for (const tag of ["A", "B"]) {
        await addOneOfEach(server, farmId, tag);
        const onServer = Object.fromEntries(await Promise.all(asked.map(async (table) => [table, await serverRows(server, table)])));
        // The first time on new phones, then what is new since on the phones that have the rest.
        const requests = 1 + asked.length;
        for (let dropped = 1; dropped <= requests + 1; dropped += 1) {
          const database = phones[dropped] ?? (await openPhone());
          phones[dropped] = database;
          const before = new Set((await Promise.all(asked.map((table) => phoneRows(database, table)))).flat().map((row) => row.id));
          const look = async (when) => assert.deepEqual(await misread(database, links, onServer, before), [], `${tag}, request ${dropped} is lost, ${when}`);

          const { call: fetchPage, answerInstead } = watched(pagesFor(server, userId));
          answerInstead(async (request, number) => {
            await look(`before request ${number}`);
            return number === dropped ? { ok: false, error: "offline" } : null;
          });
          assert.deepEqual(await pullAccount(database, fetchPage, userId), dropped > requests ? { ok: true } : { ok: false, error: "offline" });
          await look("at the end");

          answerInstead((request, number) => look(`the time after, before request ${number}`).then(() => null));
          assert.deepEqual(await pullAccount(database, fetchPage, userId), { ok: true });
          for (const table of asked) {
            assert.deepEqual(await phoneRows(database, table), onServer[table], `${table} is whole in the end`);
          }
        }
      }
      await server.close();
    });
  }

  // Another phone sends an entry, then what belongs to it.
  for (const apartBy of [0, 1]) {
    test(`an entry that is entered while the phone reads never comes alone, sent ${apartBy} requests before what belongs to it`, async () => {
      const server = await newServer();
      const farmId = await createFarm(server, userA, "Baobab Farm");
      const requests = 1 + farmFeeds.length;
      for (let at = 1; at <= requests; at += 1) {
        const database = await openPhone();
        const { call: fetchPage, answerInstead } = watched(pagesFor(server, userA));
        let diesel;
        answerInstead(async (request, number) => {
          if (number === at) {
            diesel = await addUpkeep(server, userA, farmId, { kind: "supply", name: `Diesel ${apartBy} ${at}`, every_days: null, unit: "L" });
          }
          if (number === at + apartBy) {
            await addUpkeepRecord(server, userA, farmId, diesel, { kind: "purchase", quantity: 100 });
          }
          return null;
        });
        assert.deepEqual(await pullAccount(database, fetchPage, userA), { ok: true });
        const alone = await database.all("select name from upkeep_items i where not exists (select 1 from upkeep_records r where r.item_id = i.id)");
        assert.deepEqual(alone, [], `entered at request ${at}`);
        // Of a supply whose purchase was sent after the last request, the rest of the test needs it all.
        if (at + apartBy > requests) {
          await addUpkeepRecord(server, userA, farmId, diesel, { kind: "purchase", quantity: 100 });
        }
      }
      await server.close();
    });
  }
});
