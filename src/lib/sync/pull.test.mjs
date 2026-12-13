// Checks the pull between a real SQLite (the phone, Node's own) and a real
// Postgres in memory with the migrations and their rules (the server): what
// arrives, in which pages, what is read again, what the phone keeps for itself,
// what happens when the connection drops, and what each person may see.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  asUser,
  createDatabase,
  listMigrationFiles,
  projectDefaults,
  userA,
  userB,
  userC,
  userD,
} from "../../../supabase/tests/server-database.mjs";
import { belongsTo, forgetAccount } from "../db/account.ts";
import { createLocalDatabase } from "../db/local-database.ts";
import { migrate } from "../db/migrate.ts";
import { localColumns, localSchema, mirroredTables } from "../db/schema.ts";
import { openNodeDatabase } from "../db/testing/node-sqlite.mjs";
import { afterRow, pullAccount, wasPulled } from "./pull.ts";
import { momentBefore, serverTimeInMilliseconds } from "./server-time.ts";
import { farmFeeds, feedsOfFarm, membershipsOf, pulledTables } from "./tables.ts";

// --- The phone -----------------------------------------------------------------------
async function openPhone() {
  const { driver } = openNodeDatabase();
  const database = createLocalDatabase(driver);
  await migrate(database, localSchema);
  return database;
}

// The rows of a table as the server gave them, without the phone's own columns.
async function phoneRows(database, table) {
  const { columns, key } = pulledTables[table];
  return database.all(`select ${columns.join(", ")} from ${table} order by ${key.join(", ")}`);
}

const phoneFeeds = async (database) =>
  (await database.all("select table_name, scope_column, scope_value from sync_cursors order by 1, 2, 3")).map(
    (feed) => `${feed.table_name} where ${feed.scope_column} = ${feed.scope_value}`,
  );

// Counts how many times the screens that show a table are told to read it again.
function listenTo(database, tables) {
  const heard = Object.fromEntries(tables.map((table) => [table, 0]));
  for (const table of tables) {
    database.onChange([table], () => {
      heard[table] += 1;
    });
  }
  return heard;
}

// --- The server ----------------------------------------------------------------------
const newServer = () => createDatabase(listMigrationFiles(), projectDefaults.current);

// The same rows read on the server by its administrator, as the API writes
// them: every moment as text, to the millionth of a second.
async function serverRows(server, table, where = "true") {
  const { columns, key } = pulledTables[table];
  const answer = await server.query(
    `select coalesce(json_agg(found), '[]'::json) as rows
     from (select ${columns.join(", ")} from public.${table} where ${where} order by ${key.join(", ")}) found`,
  );
  return answer.rows[0].rows;
}

async function done(outcome) {
  assert.ok(outcome.ok, outcome.error);
  return outcome.result;
}

async function createFarm(server, ownerId, name) {
  const created = await done(await asUser(server, ownerId, () => server.query("insert into public.farms (name) values ($1) returning id", [name])));
  return created.rows[0].id;
}

// The owner makes a code for someone, who joins with it.
async function join(server, ownerId, farmId, userId, memberName) {
  const invited = await done(
    await asUser(server, ownerId, () =>
      server.query("insert into public.farm_invites (farm_id, member_name) values ($1, $2) returning code", [farmId, memberName]),
    ),
  );
  await done(await asUser(server, userId, () => server.query("select public.accept_farm_invite($1)", [invited.rows[0].code])));
}

const removeMember = async (server, ownerId, farmId, userId) =>
  done(
    await asUser(server, ownerId, () =>
      server.query("update public.farm_members set deleted_at = now() where farm_id = $1 and user_id = $2", [farmId, userId]),
    ),
  );

// Answers a page the way the API does: as the signed-in user, with what the
// rules of the server let that user read, in the order asked for, and with
// every moment written by Postgres itself.
function pagesFor(server, userId) {
  return async ({ feed, columns, start, limit }) => {
    const values = [feed.scope.value];
    let where = `${feed.scope.column} = $1`;
    if (start.from === "moment") {
      values.push(start.updatedAt);
      where += " and updated_at >= $2::timestamptz";
    }
    if (start.from === "row") {
      values.push(start.updatedAt, start.id);
      where += ` and (updated_at, ${feed.orderedBy}) > ($2::timestamptz, $3::uuid)`;
    }
    const answer = await asUser(server, userId, () =>
      server.query(
        `select coalesce(json_agg(page), '[]'::json) as rows
         from (select ${columns.join(", ")} from public.${feed.table} where ${where} order by updated_at, ${feed.orderedBy} limit ${limit}) page`,
        values,
      ),
    );
    return answer.ok ? { ok: true, rows: answer.result.rows[0].rows } : { ok: false, error: "unknown" };
  };
}

// Notes every request, and can answer some of them in place of the server.
function watched(fetchPage) {
  const requests = [];
  let instead = null;
  return {
    requests,
    // `rule(request, number)` gives the answer to give, or nothing to let the request through.
    answerInstead(rule) {
      instead = rule;
    },
    async fetchPage(request) {
      requests.push(request);
      const answer = await instead?.(request, requests.length);
      return answer ?? fetchPage(request);
    },
  };
}

const shortly = (request) => `${request.feed.table} where ${request.feed.scope.column}: ${request.start.from}`;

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
    assert.deepEqual(Object.keys(pulledTables).sort(), [...mirroredTables].sort());

    for (const [name, table] of Object.entries(pulledTables)) {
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

  test("each feed gives every row one place: its scope and its order make the key", () => {
    const feeds = [membershipsOf(userA), ...feedsOfFarm("some-farm")];
    assert.equal(feeds.length, 1 + farmFeeds.length);

    for (const feed of feeds) {
      const table = pulledTables[feed.table];
      assert.deepEqual([...new Set([feed.scope.column, feed.orderedBy])].sort(), [...table.key].sort(), `${feed.table} by ${feed.scope.column}`);
      assert.ok(table.columns.includes("updated_at"));
    }
    for (const feed of farmFeeds) {
      assert.ok(!feed.ownRows || pulledTables[feed.table].columns.includes(feed.ownRows));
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
    const { fetchPage, requests } = watched(pagesFor(server, userA));
    const farmId = await createFarm(server, userA, "Baobab Farm");
    const heard = listenTo(database, ["farms", "farm_members", "sync_cursors"]);

    // The first time: everything.
    assert.deepEqual(await pullAccount(database, fetchPage, userA), { ok: true });

    assert.deepEqual(await phoneRows(database, "farms"), await serverRows(server, "farms"), "the farm, letter for letter");
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members"));
    assert.deepEqual(requests.map(shortly), [
      "farm_members where user_id: beginning",
      "farms where id: beginning",
      "farm_members where farm_id: beginning",
    ]);
    assert.deepEqual(await phoneFeeds(database), [
      `farm_members where farm_id = ${farmId}`,
      `farm_members where user_id = ${userA}`,
      `farms where id = ${farmId}`,
    ]);
    assert.deepEqual(heard, { farms: 1, farm_members: 1, sync_cursors: 3 }, "the owner's own row comes twice and counts once");
    assert.deepEqual(await database.all("select distinct local_state, local_error, local_revision from farm_members"), [
      { local_state: "synced", local_error: null, local_revision: 0 },
    ]);
    assert.equal(await belongsTo(database, userA), true);

    // The next time, with nothing new on the server: the last rows are read again and nothing changes.
    requests.length = 0;
    assert.deepEqual(await pullAccount(database, fetchPage, userA), { ok: true });

    assert.deepEqual(requests.map(shortly), [
      "farm_members where user_id: moment",
      "farms where id: moment",
      "farm_members where farm_id: moment",
    ]);
    assert.deepEqual(heard, { farms: 1, farm_members: 1, sync_cursors: 3 }, "no screen is told to read again");

    // The owner renames the farm on another phone.
    await done(await asUser(server, userA, () => server.query("update public.farms set name = 'Ferme du Baobab' where id = $1", [farmId])));
    assert.deepEqual(await pullAccount(database, fetchPage, userA), { ok: true });

    assert.equal((await database.first("select name from farms")).name, "Ferme du Baobab");
    assert.deepEqual(heard, { farms: 2, farm_members: 1, sync_cursors: 3 }, "only the farm changed");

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
      const { fetchPage, requests } = watched(pagesFor(server, userA));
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
    const { fetchPage, requests } = watched(pagesFor(server, userA));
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

  test("keeps a change of its own that the server has not accepted yet", async () => {
    const server = await newServer();
    const database = await openPhone();
    const fetchPage = pagesFor(server, userA);
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    await pullAccount(database, fetchPage, userA);

    await database.run("update farm_members set name = 'Changed on this phone', local_state = 'pending', local_revision = 1 where user_id = ?", [userB]);
    await done(
      await asUser(server, userA, () =>
        server.query("update public.farm_members set name = 'Changed elsewhere' where farm_id = $1 and user_id = $2", [farmId, userB]),
      ),
    );
    await pullAccount(database, fetchPage, userA);
    assert.deepEqual(await database.first("select name, local_state, local_revision from farm_members where user_id = ?", [userB]), {
      name: "Changed on this phone",
      local_state: "pending",
      local_revision: 1,
    });

    // The same for a change the server has refused: it waits to be fixed.
    await database.run("update farm_members set local_state = 'refused' where user_id = ?", [userB]);
    await pullAccount(database, fetchPage, userA);
    assert.equal((await database.first("select name from farm_members where user_id = ?", [userB])).name, "Changed on this phone");

    // A row without a change of its own takes what the server says.
    await database.run("update farm_members set local_state = 'synced' where user_id = ?", [userB]);
    await pullAccount(database, fetchPage, userA);
    assert.equal((await database.first("select name from farm_members where user_id = ?", [userB])).name, "Changed elsewhere");
    await server.close();
  });

  test("keeps what arrived before the connection dropped, and goes on from there", async () => {
    const server = await newServer();
    const database = await openPhone();
    const { fetchPage, requests, answerInstead } = watched(pagesFor(server, userA));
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
    const { fetchPage, requests } = watched(pagesFor(server, userD));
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
    const { fetchPage, requests } = watched(pagesFor(server, userB));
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
    assert.deepEqual(requests.map(shortly), [
      "farm_members where user_id: moment",
      "farms where id: beginning",
      "farm_members where farm_id: beginning",
    ]);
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
    const { fetchPage, requests, answerInstead } = watched(pagesFor(server, userA));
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
