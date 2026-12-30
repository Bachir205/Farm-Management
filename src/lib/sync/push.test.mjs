// Checks the push between a real SQLite (the phone, Node's own) and a real
// Postgres in memory with the migrations and their rules (the server): how a
// change is written on the phone, what is sent of it, what the phone keeps of
// the answer, what a refusal leaves, what happens when the connection drops or
// the row changes again on the way, a whole run of the sync, and the same for
// a row that the phone makes itself.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { asUser, userA, userB, userC, userD } from "../../../supabase/tests/server-database.mjs";
import { createRound } from "../../features/farm/feed/feed-rounds.ts";
import { belongsTo, forgetAccount } from "../db/account.ts";
import { addExpectedRow, addRow, changeRow, countWaiting, dropChanges, forgetUnlessChangesWait, waitingTables } from "./local-changes.ts";
import { pullAccount, pullClaimed } from "./pull.ts";
import { answerOfFailure, noSuchRow, pushChanges } from "./push.ts";
import { isMadeHere } from "./rows.ts";
import { lastSyncOf, lastSyncTables, syncAccount } from "./sync.ts";
import { pushedTables, syncedTables } from "./tables.ts";
import {
  addSheep,
  changesFor,
  createFarm,
  done,
  join,
  listenTo,
  newServer,
  openPhone,
  pagesFor,
  phoneRows,
  removeMember,
  serverRows,
  watched,
} from "./testing/phone-and-server.mjs";

// A farm of userA with two workers, Moussa (userB) then Awa (userC), and the
// phone of one of its people with everything read.
async function farmWithWorkers(phoneOf = userA) {
  const server = await newServer();
  const database = await openPhone();
  const farmId = await createFarm(server, userA, "Baobab Farm");
  await join(server, userA, farmId, userB, "Moussa");
  await join(server, userA, farmId, userC, "Awa");
  assert.deepEqual(await pullAccount(database, pagesFor(server, phoneOf), phoneOf), { ok: true });
  return {
    server,
    database,
    farmId,
    owner: { farm_id: farmId, user_id: userA },
    moussa: { farm_id: farmId, user_id: userB },
    awa: { farm_id: farmId, user_id: userC },
  };
}

// What the phone holds of one person, with its own columns.
const onPhone = (database, userId) =>
  database.first("select name, deleted_at, local_state, local_error, local_revision, local_changes from farm_members where user_id = ?", [userId]);

const onServer = async (server, userId) => (await serverRows(server, "farm_members", `user_id = '${userId}'`))[0];

const renameElsewhere = async (server, farmId, userId, name) =>
  done(await asUser(server, userA, () => server.query("update public.farm_members set name = $1 where farm_id = $2 and user_id = $3", [name, farmId, userId])));

const noon = "2026-12-13T12:00:00.000Z";

describe("a change made on this phone", () => {
  test("shows at once, waits to be sent, and remembers what the server had", async () => {
    const { server, database, moussa } = await farmWithWorkers();
    const heard = listenTo(database, ["farm_members", "farms"]);

    assert.equal(await changeRow(database, "farm_members", moussa, { name: "Moussa Diop" }), true);
    assert.deepEqual(await onPhone(database, userB), {
      name: "Moussa Diop",
      deleted_at: null,
      local_state: "pending",
      local_error: null,
      local_revision: 1,
      local_changes: '{"name":"Moussa"}',
    });
    assert.deepEqual(heard, { farm_members: 1, farms: 0 }, "the screens that show the table are told");

    // Changed again: what the server had is still the first value.
    await changeRow(database, "farm_members", moussa, { name: "M. Diop", deleted_at: noon });
    const twice = await onPhone(database, userB);
    assert.deepEqual([twice.name, twice.deleted_at, twice.local_revision], ["M. Diop", noon, 2]);
    assert.deepEqual(JSON.parse(twice.local_changes), { name: "Moussa", deleted_at: null });

    // The same values again: nothing happens.
    await changeRow(database, "farm_members", moussa, { name: "M. Diop", deleted_at: noon });
    assert.equal((await onPhone(database, userB)).local_revision, 2);
    assert.deepEqual(heard, { farm_members: 2, farms: 0 });

    // One column put back: the other still waits.
    await changeRow(database, "farm_members", moussa, { name: "Moussa" });
    const one = await onPhone(database, userB);
    assert.deepEqual([one.name, one.local_state, one.local_changes], ["Moussa", "pending", '{"deleted_at":null}']);

    // Everything put back: the row is as the server gave it, and nothing waits.
    await changeRow(database, "farm_members", moussa, { deleted_at: null });
    const back = await onPhone(database, userB);
    assert.deepEqual([back.local_state, back.local_changes, back.local_revision], ["synced", null, 4]);
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members"));
    await server.close();
  });

  test("is only for a row the phone has, and for the columns a phone may change", async () => {
    const { server, database, farmId, moussa } = await farmWithWorkers();
    const before = await onPhone(database, userB);
    const heard = listenTo(database, ["farm_members"]);

    assert.equal(await changeRow(database, "farm_members", { farm_id: farmId, user_id: userD }, { name: "Nobody" }), false);
    await assert.rejects(changeRow(database, "farm_members", moussa, { name: "Moussa Diop", role: "owner" }), /does not change the column "role"/);
    await assert.rejects(changeRow(database, "farm_members", moussa, { updated_at: noon }), /does not change the column "updated_at"/);
    await assert.rejects(changeRow(database, "farms", { id: farmId }, { owner_id: userB }), /does not change the column "owner_id" of farms/);

    assert.deepEqual(await onPhone(database, userB), before, "nothing of a refused change is written");
    assert.deepEqual(heard, { farm_members: 0 });
    await server.close();
  });

  test("can be taken back whole, as long as the server has not accepted it", async () => {
    const { server, database, farmId, moussa, awa } = await farmWithWorkers();
    await changeRow(database, "farm_members", moussa, { name: "Moussa Diop", deleted_at: noon });
    const heard = listenTo(database, ["farm_members"]);

    assert.equal(await dropChanges(database, "farm_members", moussa), true);
    assert.deepEqual(await onPhone(database, userB), {
      name: "Moussa",
      deleted_at: null,
      local_state: "synced",
      local_error: null,
      local_revision: 2,
      local_changes: null,
    });
    assert.deepEqual(heard, { farm_members: 1 });

    // A row without a change, and a row the phone does not have.
    assert.equal(await dropChanges(database, "farm_members", awa), true);
    assert.equal((await onPhone(database, userC)).local_revision, 0);
    assert.equal(await dropChanges(database, "farm_members", { farm_id: farmId, user_id: userD }), false);
    assert.deepEqual(heard, { farm_members: 1 });
    await server.close();
  });

  test("is counted while it waits, and apart once the server has refused it", async () => {
    const { server, database, moussa, awa } = await farmWithWorkers();
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });

    await changeRow(database, "farm_members", moussa, { name: "Moussa Diop" });
    await changeRow(database, "farm_members", awa, { deleted_at: noon });
    assert.deepEqual(await countWaiting(database, userA), { waiting: 2, refused: 0 });

    await database.run("update farm_members set local_state = 'refused' where user_id = ?", [userC]);
    assert.deepEqual(await countWaiting(database, userA), { waiting: 1, refused: 1 });
    assert.deepEqual(await countWaiting(database, userB), { waiting: 0, refused: 0 }, "what another account left is not this one's");
    assert.ok(waitingTables.includes("farm_members"));
    await server.close();
  });
});

describe("what the server is sent", () => {
  test("a new name and a removal: each row with the columns that changed, and the phone takes the answer", async () => {
    const { server, database, farmId, moussa, awa } = await farmWithWorkers();
    const { call: sendChange, requests } = watched(changesFor(server, userA));
    await changeRow(database, "farm_members", awa, { deleted_at: noon });
    await changeRow(database, "farm_members", moussa, { name: "Moussa Diop" });
    const before = await serverRows(server, "farm_members");
    const heard = listenTo(database, ["farm_members"]);

    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true });

    assert.deepEqual(
      requests.map((request) => ({ table: request.table, key: request.key, values: request.values })),
      [
        { table: "farm_members", key: { farm_id: farmId, user_id: userB }, values: { name: "Moussa Diop" } },
        { table: "farm_members", key: { farm_id: farmId, user_id: userC }, values: { deleted_at: noon } },
      ],
      "in the order the phone got the rows, not the order of the changes",
    );
    const after = await serverRows(server, "farm_members");
    assert.equal(after.find((row) => row.user_id === userB).name, "Moussa Diop");
    assert.equal(after.find((row) => row.user_id === userC).deleted_at, "2026-12-13T12:00:00+00:00");
    assert.equal(after.find((row) => row.user_id === userC).name, "Awa");
    assert.deepEqual(
      after.find((row) => row.user_id === userA),
      before.find((row) => row.user_id === userA),
      "a row without a change is not touched",
    );

    assert.deepEqual(await phoneRows(database, "farm_members"), after, "the phone has the server's rows, letter for letter");
    assert.deepEqual(await database.all("select distinct local_state, local_error, local_changes from farm_members"), [
      { local_state: "synced", local_error: null, local_changes: null },
    ]);
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    assert.deepEqual(heard, { farm_members: 2 });

    // Nothing waits any more: the next run asks nothing.
    requests.length = 0;
    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true });
    assert.equal(requests.length, 0);
    await server.close();
  });

  test("only the columns this phone changed: a worker removed elsewhere is not brought back by a new name", async () => {
    const { server, database, farmId, moussa } = await farmWithWorkers();
    await changeRow(database, "farm_members", moussa, { name: "Moussa Diop" });
    await removeMember(server, userA, farmId, userB);
    const removedAt = (await onServer(server, userB)).deleted_at;

    assert.deepEqual(await pushChanges(database, changesFor(server, userA), userA), { ok: true });

    const row = await onServer(server, userB);
    assert.deepEqual([row.name, row.deleted_at], ["Moussa Diop", removedAt]);
    assert.equal((await onPhone(database, userB)).deleted_at, removedAt, "and the phone learns of the removal from the answer");
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members"));
    await server.close();
  });

  test("two changes of one row go together, and a change taken back is not sent", async () => {
    const { server, database, moussa, awa } = await farmWithWorkers();
    const { call: sendChange, requests } = watched(changesFor(server, userA));
    await changeRow(database, "farm_members", moussa, { name: "Moussa Diop" });
    await changeRow(database, "farm_members", moussa, { deleted_at: noon });
    await changeRow(database, "farm_members", awa, { name: "Awa Ndiaye" });
    await changeRow(database, "farm_members", awa, { name: "Awa" });

    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true });

    assert.deepEqual(
      requests.map((request) => request.values),
      [{ name: "Moussa Diop", deleted_at: noon }],
    );
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members"));
    await server.close();
  });

  test("a row marked as waiting with nothing to send is put right without a request", async () => {
    const { server, database } = await farmWithWorkers();
    const { call: sendChange, requests } = watched(changesFor(server, userA));
    await database.run("update farm_members set local_state = 'pending' where user_id = ?", [userB]);

    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true });

    assert.equal(requests.length, 0);
    assert.equal((await onPhone(database, userB)).local_state, "synced");
    await server.close();
  });
});

describe("a change the server refuses", () => {
  test("waits with its reason, the next rows are sent, and a corrected value goes through", async () => {
    const { server, database, moussa, awa } = await farmWithWorkers();
    const { call: sendChange, requests } = watched(changesFor(server, userA));
    const tooLong = "M".repeat(61);
    await changeRow(database, "farm_members", moussa, { name: tooLong });
    await changeRow(database, "farm_members", awa, { name: "Awa Ndiaye" });
    const heard = listenTo(database, ["farm_members"]);

    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true }, "a refusal is an answer: the run itself went well");

    const refused = await onPhone(database, userB);
    assert.deepEqual([refused.name, refused.local_state, refused.local_revision, refused.local_changes], [tooLong, "refused", 1, '{"name":"Moussa"}']);
    const reason = JSON.parse(refused.local_error);
    assert.equal(reason.code, "23514", "the code of the rule that said no");
    assert.match(reason.message, /farm_members_name_length/);
    assert.equal((await onServer(server, userB)).name, "Moussa");
    assert.equal((await onPhone(database, userC)).local_state, "synced", "the row after it was sent");
    assert.equal((await onServer(server, userC)).name, "Awa Ndiaye");
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 1 });
    assert.deepEqual(heard, { farm_members: 2 });

    // It is not sent again as it is.
    requests.length = 0;
    await pushChanges(database, sendChange, userA);
    assert.equal(requests.length, 0);

    // The user corrects it: it waits again, without the reason, and the server takes it.
    await changeRow(database, "farm_members", moussa, { name: "Moussa Diop" });
    const corrected = await onPhone(database, userB);
    assert.deepEqual([corrected.local_state, corrected.local_error, corrected.local_changes], ["pending", null, '{"name":"Moussa"}']);
    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true });
    assert.equal((await onServer(server, userB)).name, "Moussa Diop");
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members"));
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    await server.close();
  });

  test("what only the owner may do is refused to a worker, and to the owner on their own row", async () => {
    const { server, database, awa } = await farmWithWorkers(userB);
    const before = await serverRows(server, "farm_members");

    // Moussa's phone tries to rename Awa and to remove her.
    await changeRow(database, "farm_members", awa, { name: "Renamed by a worker", deleted_at: noon });
    assert.deepEqual(await pushChanges(database, changesFor(server, userB), userB), { ok: true });

    const refused = await onPhone(database, userC);
    assert.equal(refused.local_state, "refused");
    assert.equal(JSON.parse(refused.local_error).code, noSuchRow, "the server changed no row, and said no more");
    assert.deepEqual(await serverRows(server, "farm_members"), before);

    // Given up: the row is the server's again.
    await dropChanges(database, "farm_members", awa);
    assert.deepEqual(await phoneRows(database, "farm_members"), before);
    assert.deepEqual(await countWaiting(database, userB), { waiting: 0, refused: 0 });
    await server.close();

    // The owner's own row keeps no name.
    const owners = await farmWithWorkers(userA);
    await changeRow(owners.database, "farm_members", owners.owner, { name: "The owner" });
    await pushChanges(owners.database, changesFor(owners.server, userA), userA);
    assert.equal(JSON.parse((await onPhone(owners.database, userA)).local_error).code, noSuchRow);
    assert.equal((await onServer(owners.server, userA)).name, null);
    await owners.server.close();
  });

  test("an answer says no to the row only when it is the database's own", () => {
    const refusal = (status, code) => answerOfFailure(status, { code, message: "why" });
    for (const [status, code] of [
      [400, "23514"],
      [400, "22P02"],
      [400, "P0001"],
      [403, "42501"],
      [409, "23505"],
      [409, "23503"],
    ]) {
      assert.deepEqual(refusal(status, code), { ok: false, refused: { code, message: "why" } }, `${status} ${code}`);
    }

    assert.deepEqual(answerOfFailure(0, { message: "TypeError: Network request failed", code: "" }), { ok: false, error: "offline" });
    for (const [status, code, what] of [
      [401, "42501", "nobody is signed in any more"],
      [401, "PGRST301", "the session has to be renewed"],
      [404, "PGRST205", "the API does not know the table"],
      [400, "PGRST204", "the API does not know the column"],
      [408, "57014", "the server gave up"],
      [429, "", "too many requests"],
      [500, "XX000", "the server failed"],
      [503, "PGRST002", "the server is starting"],
      [403, undefined, "a page that is not the API's"],
      [200, undefined, "an answer that could not be read"],
    ]) {
      assert.deepEqual(refusal(status, code), { ok: false, error: "unknown" }, what);
    }
    assert.deepEqual(answerOfFailure(502, null), { ok: false, error: "unknown" });
  });

  test("a request that the database gave up is known to have changed nothing", () => {
    const answered = (status, code) => answerOfFailure(status, { code, message: "why" });
    for (const [status, code, what] of [
      [500, "40P01", "two requests stood in each other's way"],
      [500, "40001", "something else was written in between"],
      [500, "55P03", "another request held the row for too long"],
      [500, "57014", "it took too long"],
      [503, "53300", "the database takes no more connections"],
      [504, "PGRST003", "no connection to the database came free"],
    ]) {
      assert.deepEqual(answered(status, code), { ok: false, error: "unknown", nothingDone: true }, what);
    }
    for (const [status, code, what] of [
      [500, "40003", "the database does not know itself whether it was written"],
      [503, "08006", "the connection to the database broke off"],
      [503, "PGRST001", "the same, in the words of the API"],
      [500, "XX000", "the server failed"],
      [504, undefined, "something on the way had no patience"],
    ]) {
      assert.deepEqual(answered(status, code), { ok: false, error: "unknown" }, what);
    }
  });
});

describe("a connection that drops", () => {
  test("ends the run at once, loses nothing, and the rows go at the next run", async () => {
    const { server, database, moussa, awa } = await farmWithWorkers();
    const { call: sendChange, requests, answerInstead } = watched(changesFor(server, userA));
    await changeRow(database, "farm_members", moussa, { name: "Moussa Diop" });
    await changeRow(database, "farm_members", awa, { name: "Awa Ndiaye" });
    const waiting = await database.all("select user_id, name, local_state, local_changes from farm_members order by user_id");

    answerInstead(() => ({ ok: false, error: "offline" }));
    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: false, error: "offline" });
    assert.equal(requests.length, 1, "the row after it is not tried");
    assert.deepEqual(await database.all("select user_id, name, local_state, local_changes from farm_members order by user_id"), waiting);

    // The server answers, but not about the row.
    answerInstead(() => ({ ok: false, error: "unknown" }));
    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: false, error: "unknown" });
    assert.deepEqual(await countWaiting(database, userA), { waiting: 2, refused: 0 });

    answerInstead(null);
    requests.length = 0;
    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true });
    assert.equal(requests.length, 2);
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members"));
    await server.close();
  });

  test("after the server took the change: it is sent again, and ends the same", async () => {
    const { server, database, moussa } = await farmWithWorkers();
    const toServer = changesFor(server, userA);
    const { call: sendChange, answerInstead } = watched(toServer);
    await changeRow(database, "farm_members", moussa, { name: "Moussa Diop", deleted_at: noon });

    // The request arrives, its answer does not.
    answerInstead(async (request) => {
      await toServer(request);
      return { ok: false, error: "offline" };
    });
    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: false, error: "offline" });
    assert.equal((await onServer(server, userB)).name, "Moussa Diop");
    assert.equal((await onPhone(database, userB)).local_state, "pending", "the phone cannot know");

    answerInstead(null);
    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true });
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members"));
    assert.equal((await onPhone(database, userB)).local_state, "synced");
    await server.close();
  });

  test("an answer that is not the row that was sent is no answer", async () => {
    const { server, database, moussa } = await farmWithWorkers();
    await changeRow(database, "farm_members", moussa, { name: "Moussa Diop" });
    const waiting = await onPhone(database, userB);
    const good = await onServer(server, userB);

    const answers = {
      "a page of a web site": "<html>Sign in to the Wi-Fi</html>",
      "something that is not a row": ["a text"],
      "a row without one of its columns": [{ ...good, role: undefined }],
      "a moment that is not one": [{ ...good, updated_at: "now" }],
      "another row": [await onServer(server, userC)],
      "two rows": [good, good],
    };
    for (const [what, rows] of Object.entries(answers)) {
      assert.deepEqual(await pushChanges(database, async () => ({ ok: true, rows }), userA), { ok: false, error: "unknown" }, what);
      assert.deepEqual(await onPhone(database, userB), waiting, what);
    }
    await server.close();
  });
});

describe("a row that changes again while it is on its way", () => {
  // Sends the first change, and has the user change the row before the answer is there.
  async function changedOnTheWay(meanwhile) {
    const context = await farmWithWorkers();
    const toServer = changesFor(context.server, userA);
    const { call: sendChange, requests, answerInstead } = watched(toServer);
    await changeRow(context.database, "farm_members", context.moussa, { name: "Sent" });
    answerInstead(async (request, number) => {
      if (number === 1) {
        await meanwhile(context);
      }
      return null;
    });
    assert.deepEqual(await pushChanges(context.database, sendChange, userA), { ok: true });
    assert.equal(requests.length, 1, "the new value waits for the next run");
    return { ...context, sendChange, requests };
  }

  test("keeps the last value, which goes at the next run", async () => {
    const { server, database, sendChange, requests } = await changedOnTheWay(({ database: phone, moussa }) =>
      changeRow(phone, "farm_members", moussa, { name: "Changed on the way" }),
    );

    assert.equal((await onServer(server, userB)).name, "Sent");
    const waiting = await onPhone(database, userB);
    assert.deepEqual(
      [waiting.name, waiting.local_state, waiting.local_revision, waiting.local_changes],
      ["Changed on the way", "pending", 2, '{"name":"Sent"}'],
      "what the server had before is now what it was just sent",
    );
    const updatedAt = (await database.first("select updated_at from farm_members where user_id = ?", [userB])).updated_at;
    assert.equal(updatedAt, (await onServer(server, userB)).updated_at, "the rest of the row is the server's");

    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true });
    assert.deepEqual(requests.at(-1).values, { name: "Changed on the way" });
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members"));
    assert.equal((await onPhone(database, userB)).local_state, "synced");
    await server.close();
  });

  test("a value put back on the way is put back on the server too", async () => {
    const { server, database, sendChange } = await changedOnTheWay(({ database: phone, moussa }) =>
      changeRow(phone, "farm_members", moussa, { name: "Moussa" }),
    );

    assert.equal((await onServer(server, userB)).name, "Sent");
    const waiting = await onPhone(database, userB);
    assert.deepEqual([waiting.name, waiting.local_state, waiting.local_changes], ["Moussa", "pending", '{"name":"Sent"}']);

    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true });
    assert.equal((await onServer(server, userB)).name, "Moussa");
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members"));
    await server.close();
  });

  test("another column changed on the way waits, and the one that was sent is settled", async () => {
    const { server, database, sendChange, requests } = await changedOnTheWay(({ database: phone, moussa }) =>
      changeRow(phone, "farm_members", moussa, { deleted_at: noon }),
    );

    const waiting = await onPhone(database, userB);
    assert.deepEqual([waiting.name, waiting.deleted_at, waiting.local_state, waiting.local_changes], ["Sent", noon, "pending", '{"deleted_at":null}']);

    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true });
    assert.deepEqual(requests.at(-1).values, { deleted_at: noon });
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members"));
    await server.close();
  });

  test("a refusal of the old value is not noted on the new one", async () => {
    const { server, database, moussa } = await farmWithWorkers();
    await changeRow(database, "farm_members", moussa, { name: "M".repeat(61) });
    const toServer = changesFor(server, userA);

    const answered = await pushChanges(
      database,
      async (request) => {
        await changeRow(database, "farm_members", moussa, { name: "Moussa Diop" });
        return toServer(request);
      },
      userA,
    );
    assert.deepEqual(answered, { ok: true });
    const waiting = await onPhone(database, userB);
    assert.deepEqual([waiting.name, waiting.local_state, waiting.local_error], ["Moussa Diop", "pending", null]);
    await server.close();
  });

  test("a row that left the phone on the way is not brought back by the answer", async () => {
    const { server, database, moussa } = await farmWithWorkers();
    await changeRow(database, "farm_members", moussa, { name: "Moussa Diop" });
    const toServer = changesFor(server, userA);

    const answered = await pushChanges(
      database,
      async (request) => {
        // What a reading does to the rows of a farm the person no longer belongs to.
        await database.run("delete from farm_members where user_id = ?", [userB]);
        return toServer(request);
      },
      userA,
    );
    assert.deepEqual(answered, { ok: true });
    assert.equal(await onPhone(database, userB), null);
    await server.close();
  });
});

describe("a phone that changes hands on the way", () => {
  test("nothing more is sent or written once the account has signed out", async () => {
    const { server, database, moussa, awa } = await farmWithWorkers();
    const { call: sendChange, requests, answerInstead } = watched(changesFor(server, userA));
    await changeRow(database, "farm_members", moussa, { name: "Moussa Diop" });
    await changeRow(database, "farm_members", awa, { name: "Awa Ndiaye" });

    answerInstead(async () => {
      await forgetAccount(database);
      return null;
    });
    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: false, error: "stopped" });

    assert.equal(requests.length, 1);
    assert.deepEqual(await phoneRows(database, "farm_members"), [], "the answer was not written into the empty database");
    assert.equal(await belongsTo(database, userA), false);
    await server.close();
  });
});

describe("a session the server ends by itself", () => {
  const rowsOnThePhone = async (database) => {
    const tables = await database.all("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name");
    const counts = {};
    for (const { name } of tables) {
      counts[name] = (await database.first(`select count(*) as count from "${name}"`)).count;
    }
    return counts;
  };

  test("leaves nothing on the phone when nothing waits there", async () => {
    const { server, database } = await farmWithWorkers();
    const heard = listenTo(database, ["farms", "farm_members"]);

    assert.equal(await forgetUnlessChangesWait(database), true);

    const left = await rowsOnThePhone(database);
    assert.ok(Object.keys(left).length >= 7, "every table of the phone was counted: the farm, its people, its animals, their weights and prices");
    assert.deepEqual(
      Object.entries(left).filter(([, rows]) => rows !== 0),
      [],
      "no table holds a row",
    );
    assert.equal(await belongsTo(database, userA), false);
    assert.deepEqual(heard, { farms: 1, farm_members: 1 }, "the screens are told");
    // A phone that holds nothing: nothing happens.
    assert.equal(await forgetUnlessChangesWait(database), true);
    assert.deepEqual(heard, { farms: 1, farm_members: 1 });
    await server.close();
  });

  test("keeps the phone as it is while a change made on it has not been sent, or was refused", async () => {
    const { server, database, moussa } = await farmWithWorkers();
    await changeRow(database, "farm_members", moussa, { name: "Moussa Diop" });
    const before = await rowsOnThePhone(database);

    assert.equal(await forgetUnlessChangesWait(database), false);
    assert.deepEqual(await rowsOnThePhone(database), before);
    assert.deepEqual(await countWaiting(database, userA), { waiting: 1, refused: 0 }, "the change still waits for its owner");

    await database.run("update farm_members set local_state = 'refused' where user_id = ?", [userB]);
    assert.equal(await forgetUnlessChangesWait(database), false);
    assert.deepEqual(await rowsOnThePhone(database), before);

    // The same person signs in again and the change goes: after that the phone can be emptied.
    await database.run("update farm_members set local_state = 'pending' where user_id = ?", [userB]);
    assert.deepEqual(await syncAccount(database, { fetchPage: pagesFor(server, userA), sendChange: changesFor(server, userA) }, userA), { ok: true });
    assert.equal((await onServer(server, userB)).name, "Moussa Diop");
    assert.equal(await forgetUnlessChangesWait(database), true);
    assert.equal((await rowsOnThePhone(database)).farm_members, 0);
    await server.close();
  });
});

describe("one whole run of the sync", () => {
  const serverFor = (server, userId) => {
    const pages = watched(pagesFor(server, userId));
    const changes = watched(changesFor(server, userId));
    return { pages, changes, calls: { fetchPage: pages.call, sendChange: changes.call } };
  };

  test("sends first, then reads: this phone's change is on the server before its rows are read", async () => {
    const { server, database, farmId, moussa } = await farmWithWorkers();
    const order = [];
    const calls = {
      fetchPage: async (request) => {
        order.push("read");
        return pagesFor(server, userA)(request);
      },
      sendChange: async (request) => {
        order.push("send");
        return changesFor(server, userA)(request);
      },
    };
    // The same name is changed here and on another phone, and someone joins meanwhile.
    await changeRow(database, "farm_members", moussa, { name: "Changed on this phone" });
    await renameElsewhere(server, farmId, userB, "Changed elsewhere");
    await join(server, userA, farmId, userD, "Ibrahima");

    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });

    // The sending, then the person's memberships and the twenty-one tables of the farm.
    assert.deepEqual(order, ["send", ...Array(22).fill("read")]);
    assert.equal((await onServer(server, userB)).name, "Changed on this phone", "the last change to reach the server wins");
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members"));
    assert.equal((await phoneRows(database, "farm_members")).length, 4);
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    await server.close();
  });

  test("without a connection it ends at the first request, and the change waits", async () => {
    const { server, database, moussa } = await farmWithWorkers();
    const { pages, changes, calls } = serverFor(server, userA);
    await changeRow(database, "farm_members", moussa, { name: "Moussa Diop" });
    changes.answerInstead(() => ({ ok: false, error: "offline" }));

    assert.deepEqual(await syncAccount(database, calls, userA), { ok: false, error: "offline" });

    assert.equal(changes.requests.length, 1);
    assert.equal(pages.requests.length, 0, "the reading is not tried");
    assert.deepEqual(await countWaiting(database, userA), { waiting: 1, refused: 0 });
    await server.close();
  });

  test("after an error of the server on a change, the phone is still brought up to date, and the run says it failed", async () => {
    const { server, database, farmId, moussa } = await farmWithWorkers();
    const { changes, calls } = serverFor(server, userA);
    await changeRow(database, "farm_members", moussa, { name: "Moussa Diop" });
    await join(server, userA, farmId, userD, "Ibrahima");
    changes.answerInstead(() => ({ ok: false, error: "unknown" }));

    assert.deepEqual(await syncAccount(database, calls, userA), { ok: false, error: "unknown" });

    assert.equal((await phoneRows(database, "farm_members")).length, 4, "the new worker arrived");
    assert.deepEqual(await countWaiting(database, userA), { waiting: 1, refused: 0 });
    assert.equal((await onPhone(database, userB)).name, "Moussa Diop");

    // The change then goes through and the reading fails: the run fails with the reading's reason.
    const second = serverFor(server, userA);
    second.pages.answerInstead(() => ({ ok: false, error: "offline" }));
    changes.answerInstead(null);
    assert.deepEqual(await syncAccount(database, { fetchPage: second.pages.call, sendChange: changes.call }, userA), { ok: false, error: "offline" });
    assert.equal((await onServer(server, userB)).name, "Moussa Diop", "what could be sent was sent");
    await server.close();
  });

  test("another account's waiting changes are never sent: the phone is emptied first", async () => {
    const { server, database, moussa } = await farmWithWorkers();
    await changeRow(database, "farm_members", moussa, { name: "Changed by the owner" });
    const { changes, calls } = serverFor(server, userC);

    // Awa signs in on the owner's phone, whose session had ended.
    assert.deepEqual(await syncAccount(database, calls, userC), { ok: true });

    assert.equal(changes.requests.length, 0);
    assert.equal((await onServer(server, userB)).name, "Moussa");
    assert.equal(await belongsTo(database, userC), true);
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members"));
    assert.deepEqual(await countWaiting(database, userC), { waiting: 0, refused: 0 });
    await server.close();
  });

  test("a run never takes the phone back for an account that signed out on the way", async () => {
    const { server, database } = await farmWithWorkers();
    const { pages, calls } = serverFor(server, userA);

    // The account signs out between the sending and the reading: after the run
    // has made the database its own and looked at each table for changes to send.
    let transactions = 0;
    const phone = {
      ...database,
      inOneTransaction: async (work) => {
        const result = await database.inOneTransaction(work);
        transactions += 1;
        if (transactions === 1 + pushedTables.length) {
          await forgetAccount(database);
        }
        return result;
      },
    };
    assert.deepEqual(await syncAccount(phone, calls, userA), { ok: false, error: "stopped" });

    assert.equal(await belongsTo(database, userA), false, "the database is nobody's");
    assert.equal((await database.first("select count(*) as count from local_meta")).count, 0);
    assert.deepEqual(await phoneRows(database, "farm_members"), [], "and what the server answered was not written");
    assert.equal(pages.requests.length, 1, "the reading stopped at its first answer");

    // The reading alone, on a phone that is not the account's: the same.
    pages.requests.length = 0;
    assert.deepEqual(await pullClaimed(database, pages.call, userA), { ok: false, error: "stopped" });
    assert.equal(await belongsTo(database, userA), false);
    assert.deepEqual(await phoneRows(database, "farm_members"), []);
    await server.close();
  });

  test("a run that went through leaves its moment, and a run that failed does not move it", async () => {
    const { server, database, moussa, awa } = await farmWithWorkers();
    const { pages, changes, calls } = serverFor(server, userA);
    const heard = listenTo(database, lastSyncTables);
    const at = (moment) => ({ now: () => moment });
    const later = "2026-12-13T13:00:00.000Z";

    // The reading that filled this phone was not a whole run.
    assert.equal(await lastSyncOf(database, userA), null);

    assert.deepEqual(await syncAccount(database, calls, userA, at(noon)), { ok: true });
    assert.equal(await lastSyncOf(database, userA), noon);
    assert.deepEqual(heard, { local_meta: 1 }, "the screen that shows it is told");

    // No connection for the sending: the run ends there.
    await changeRow(database, "farm_members", moussa, { name: "Moussa Diop" });
    changes.answerInstead(() => ({ ok: false, error: "offline" }));
    assert.deepEqual(await syncAccount(database, calls, userA, at(later)), { ok: false, error: "offline" });
    assert.equal(await lastSyncOf(database, userA), noon);

    // An error of the server on the change: the reading went through, the run did not.
    changes.answerInstead(() => ({ ok: false, error: "unknown" }));
    assert.deepEqual(await syncAccount(database, calls, userA, at(later)), { ok: false, error: "unknown" });
    assert.equal(await lastSyncOf(database, userA), noon);

    // The change goes, the reading does not.
    changes.answerInstead(null);
    pages.answerInstead(() => ({ ok: false, error: "offline" }));
    assert.deepEqual(await syncAccount(database, calls, userA, at(later)), { ok: false, error: "offline" });
    assert.equal((await onServer(server, userB)).name, "Moussa Diop");
    assert.equal(await lastSyncOf(database, userA), noon);
    assert.deepEqual(heard, { local_meta: 1 });

    // A change the server refuses waits for the person, not for a connection: the run went through.
    pages.answerInstead(null);
    await changeRow(database, "farm_members", awa, { name: "A".repeat(61) });
    assert.deepEqual(await syncAccount(database, calls, userA, at(later)), { ok: true });
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 1 });
    assert.equal(await lastSyncOf(database, userA), later);
    assert.deepEqual(heard, { local_meta: 2 });

    // Nobody else reads it, and it leaves the phone with the account.
    assert.equal(await lastSyncOf(database, userB), null);
    await forgetAccount(database);
    assert.equal(await lastSyncOf(database, userA), null);
    await server.close();
  });

  test("without a clock handed in, the moment is now, by the phone's clock", async () => {
    const { server, database } = await farmWithWorkers();
    const before = Date.now();

    assert.deepEqual(await syncAccount(database, serverFor(server, userA).calls, userA), { ok: true });

    const moment = await lastSyncOf(database, userA);
    assert.match(moment, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.ok(Date.parse(moment) >= before && Date.parse(moment) <= Date.now(), moment);
    await server.close();
  });

  test("signed out at the very end, a run leaves no moment on the phone", async () => {
    const { server, database } = await farmWithWorkers();
    const { calls } = serverFor(server, userA);

    // How many pieces of work a whole run is, on this phone: the last one notes the moment.
    let transactions = 0;
    let signOutAfter = Infinity;
    const phone = {
      ...database,
      inOneTransaction: async (work) => {
        const result = await database.inOneTransaction(work);
        transactions += 1;
        if (transactions === signOutAfter) {
          await forgetAccount(database);
        }
        return result;
      },
    };
    assert.deepEqual(await syncAccount(phone, calls, userA), { ok: true });
    const wholeRun = transactions;

    // The same run again, and the account signs out when everything is read.
    transactions = 0;
    signOutAfter = wholeRun - 1;
    assert.deepEqual(await syncAccount(phone, calls, userA), { ok: false, error: "stopped" });

    assert.equal(transactions, wholeRun, "the run went as far as its last piece of work");
    assert.equal((await database.first("select count(*) as count from local_meta")).count, 0, "which wrote nothing");
    assert.equal(await lastSyncOf(database, userA), null);
    await server.close();
  });
});

describe("a row made on this phone", () => {
  // The phone of someone who has no farm, after the server has said so.
  async function phoneWithoutFarm(userId = userA) {
    const server = await newServer();
    const database = await openPhone();
    assert.deepEqual(await pullAccount(database, pagesFor(server, userId), userId), { ok: true });
    return { server, database };
  }

  // An id as the phone makes them, and the phone's clock.
  const newFarm = "f0000000-0000-4000-8000-00000000000f";
  const otherFarm = "f0000000-0000-4000-8000-0000000000aa";
  const madeAt = "2026-12-13T12:00:00.000Z";

  // What a feature writes when someone creates their farm: the farm, and the
  // membership the server adds by itself when it takes the farm.
  const makeFarm = (database, { id = newFarm, name = "Baobab Farm", ownerId = userA } = {}) =>
    database.inOneTransaction(async (transaction) => {
      await addRow(transaction, "farms", { id, name, owner_id: ownerId, created_at: madeAt, deleted_at: null });
      await addExpectedRow(transaction, "farm_members", { farm_id: id, user_id: ownerId, role: "owner", name: null, created_at: madeAt, deleted_at: null });
    });

  const farmOnPhone = (database, id = newFarm) =>
    database.first("select name, created_at, updated_at, local_state, local_error, local_revision, local_changes from farms where id = ?", [id]);
  const membershipOnPhone = (database, id = newFarm) =>
    database.first("select role, name, updated_at, local_state, local_revision, local_changes from farm_members where farm_id = ?", [id]);
  const whatWasSent = (requests) => requests.map((request) => ({ action: request.action, table: request.table, key: request.key, values: request.values }));
  const theFarm = { id: newFarm };

  // A request that reaches the server, and whose answer does not come back.
  const lostAnswer =
    (toServer, error = "offline") =>
    async (request, number) => {
      if (number === 1) {
        await toServer(request);
        return { ok: false, error };
      }
      return null;
    };

  test("shows at once, whole, and waits to be sent: the server has never had it", async () => {
    const { server, database } = await phoneWithoutFarm();
    const heard = listenTo(database, ["farms", "farm_members"]);

    await makeFarm(database);

    assert.deepEqual(await farmOnPhone(database), {
      name: "Baobab Farm",
      created_at: madeAt,
      updated_at: null,
      local_state: "pending",
      local_error: null,
      local_revision: 1,
      local_changes: null,
    });
    assert.deepEqual(
      await membershipOnPhone(database),
      { role: "owner", name: null, updated_at: null, local_state: "synced", local_revision: 0, local_changes: null },
      "the membership is the server's to make: it is written ahead, and does not wait",
    );
    assert.deepEqual(heard, { farms: 1, farm_members: 1 }, "the screens are told");
    assert.deepEqual(await countWaiting(database, userA), { waiting: 1, refused: 0 }, "one thing waits: the farm");
    assert.deepEqual(await serverRows(server, "farms"), []);
    assert.equal(await forgetUnlessChangesWait(database), false, "a session the server ends does not take it away");
    await server.close();
  });

  test("is only for a table the phone makes rows of, with its key, and without the server's own moment", async () => {
    const { server, database } = await phoneWithoutFarm();
    const heard = listenTo(database, ["farms", "farm_members"]);
    const farm = { id: newFarm, name: "Baobab Farm", owner_id: userA, created_at: madeAt, deleted_at: null };

    await assert.rejects(
      addRow(database, "farm_members", { farm_id: newFarm, user_id: userA, role: "owner", created_at: madeAt }),
      /does not make rows of farm_members/,
    );
    await assert.rejects(addRow(database, "farms", { ...farm, id: undefined }), /needs its "id"/);
    await assert.rejects(addRow(database, "farms", { ...farm, updated_at: madeAt }), /Only the server sets updated_at/);
    await assert.rejects(addRow(database, "farms", { ...farm, colour: "green" }), /has no column "colour"/);
    await assert.rejects(addExpectedRow(database, "farm_members", { farm_id: newFarm, role: "owner", created_at: madeAt }), /needs its "user_id"/);

    assert.deepEqual(await phoneRows(database, "farms"), []);
    assert.deepEqual(await phoneRows(database, "farm_members"), []);
    assert.deepEqual(heard, { farms: 0, farm_members: 0 });

    // The same id twice is a fault of the caller: the phone's table refuses it.
    await addRow(database, "farms", farm);
    await assert.rejects(addRow(database, "farms", farm));
    assert.equal((await phoneRows(database, "farms")).length, 1);
    await server.close();
  });

  test("goes whole in one request, and the phone takes the server's rows: the farm, then the membership the server made", async () => {
    const { server, database } = await phoneWithoutFarm();
    const changes = watched(changesFor(server, userA));
    const order = [];
    const calls = {
      fetchPage: async (request) => {
        order.push(`read ${request.feed.table} by ${request.feed.scope.column}`);
        return pagesFor(server, userA)(request);
      },
      sendChange: async (request) => {
        order.push(`${request.action} ${request.table}`);
        return changes.call(request);
      },
    };
    await makeFarm(database);
    const heard = listenTo(database, ["farms", "farm_members"]);

    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });

    assert.deepEqual(whatWasSent(changes.requests), [
      { action: "add", table: "farms", key: theFarm, values: { id: newFarm, name: "Baobab Farm", owner_id: userA } },
    ]);
    assert.deepEqual(order, [
      "add farms",
      "read farm_members by user_id",
      "read farms by id",
      "read farm_members by farm_id",
      "read sheep by farm_id",
      "read sheep_prices by farm_id",
      "read finance_entries by farm_id",
      "read sheep_weight_records by farm_id",
      "read sheep_health_records by farm_id",
      "read sheep_matings by farm_id",
      "read farm_tasks by farm_id",
      "read farm_task_animals by farm_id",
      "read feed_items by farm_id",
      "read feed_purchase_costs by farm_id",
      "read feed_movements by farm_id",
      "read feed_rounds by farm_id",
      "read feed_round_items by farm_id",
      "read upkeep_items by farm_id",
      "read upkeep_item_animals by farm_id",
      "read sheep_washes by farm_id",
      "read upkeep_records by farm_id",
      "read notification_preferences by farm_id",
      "read notifications by farm_id",
    ]);

    const farms = await serverRows(server, "farms");
    assert.deepEqual([farms.length, farms[0].id, farms[0].name, farms[0].owner_id], [1, newFarm, "Baobab Farm", userA]);
    const members = await serverRows(server, "farm_members");
    assert.deepEqual(
      members.map((member) => [member.farm_id, member.user_id, member.role]),
      [[newFarm, userA, "owner"]],
      "the server added its owner to the farm",
    );

    assert.deepEqual(await phoneRows(database, "farms"), farms, "the phone has the server's farm, letter for letter");
    assert.notEqual(farms[0].created_at, madeAt, "its moments are the server's, not the phone's clock");
    assert.deepEqual(await phoneRows(database, "farm_members"), members, "and the server's membership in place of the one written ahead");
    for (const table of ["farms", "farm_members"]) {
      assert.deepEqual(await database.all(`select distinct local_state, local_error, local_changes from ${table}`), [
        { local_state: "synced", local_error: null, local_changes: null },
      ]);
    }
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    assert.deepEqual(heard, { farms: 1, farm_members: 1 });

    // Nothing waits any more: the next run sends nothing.
    changes.requests.length = 0;
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    assert.equal(changes.requests.length, 0);
    await server.close();
  });

  test("is known by the moment only the server sets, in a table the phone makes rows of", () => {
    const { farms, farm_members: members } = syncedTables;
    assert.equal(isMadeHere(farms, { updated_at: null, local_state: "pending" }), true);
    assert.equal(isMadeHere(farms, { updated_at: null, local_state: "refused" }), true, "refused, it is still to be made on the server");
    assert.equal(isMadeHere(farms, { updated_at: "2026-12-13T12:00:00+00:00", local_state: "pending" }), false, "the server has it: a change");
    assert.equal(isMadeHere(farms, { updated_at: null, local_state: "synced" }), false, "written ahead of the server, not to be sent");
    assert.equal(isMadeHere(members, { updated_at: null, local_state: "pending" }), false, "the phone makes no membership");
  });

  test("the server's answer is the row, also where the server wrote a value its own way", async () => {
    const { server, database } = await phoneWithoutFarm();
    const toServer = changesFor(server, userA);
    await makeFarm(database);

    // The server answers with the name as it keeps it, which is not letter for letter what was sent.
    const answered = await pushChanges(
      database,
      async (request) => {
        const answer = await toServer(request);
        return { ok: true, rows: answer.rows.map((row) => ({ ...row, name: "Baobab farm" })) };
      },
      userA,
    );

    assert.deepEqual(answered, { ok: true });
    const taken = await farmOnPhone(database);
    assert.deepEqual(
      [taken.name, taken.local_state, taken.local_changes],
      ["Baobab farm", "synced", null],
      "nothing changed on the phone since it was sent: the server has everything, and is not sent it again",
    );
    await server.close();
  });

  test("without a connection it stays, and a reading of a server that does not have it yet takes nothing away", async () => {
    const { server, database } = await phoneWithoutFarm();
    const pages = watched(pagesFor(server, userA));
    const changes = watched(changesFor(server, userA));
    const calls = { fetchPage: pages.call, sendChange: changes.call };
    await makeFarm(database);
    const waiting = [await farmOnPhone(database), await membershipOnPhone(database)];

    changes.answerInstead(() => ({ ok: false, error: "offline" }));
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: false, error: "offline" });
    assert.equal(pages.requests.length, 0);
    assert.deepEqual([await farmOnPhone(database), await membershipOnPhone(database)], waiting);

    // The server answers with an error that is not about the farm: the reading
    // runs all the same, and finds no farm for this person on the server.
    changes.answerInstead(() => ({ ok: false, error: "unknown" }));
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: false, error: "unknown" });
    assert.deepEqual(
      pages.requests.map((request) => `${request.feed.table} by ${request.feed.scope.column}`),
      [
        "farm_members by user_id",
        "farms by id",
        "farm_members by farm_id",
        "sheep by farm_id",
        "sheep_prices by farm_id",
        "finance_entries by farm_id",
        "sheep_weight_records by farm_id",
        "sheep_health_records by farm_id",
        "sheep_matings by farm_id",
        "farm_tasks by farm_id",
        "farm_task_animals by farm_id",
        "feed_items by farm_id",
        "feed_purchase_costs by farm_id",
        "feed_movements by farm_id",
        "feed_rounds by farm_id",
        "feed_round_items by farm_id",
        "upkeep_items by farm_id",
        "upkeep_item_animals by farm_id",
        "sheep_washes by farm_id",
        "upkeep_records by farm_id",
        "notification_preferences by farm_id",
        "notifications by farm_id",
      ],
      "the phone asks for the farm it made, which the server does not know",
    );
    assert.deepEqual([await farmOnPhone(database), await membershipOnPhone(database)], waiting, "and keeps it as it is");
    assert.deepEqual(await countWaiting(database, userA), { waiting: 1, refused: 0 });

    changes.answerInstead(null);
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    assert.deepEqual(await phoneRows(database, "farms"), await serverRows(server, "farms"));
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members"));
    await server.close();
  });

  test("sent again after a lost answer, it makes no second row", async () => {
    const { server, database } = await phoneWithoutFarm();
    const toServer = changesFor(server, userA);
    const { call: sendChange, requests, answerInstead } = watched(toServer);
    await makeFarm(database);

    answerInstead(lostAnswer(toServer));
    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: false, error: "offline" });
    assert.equal((await serverRows(server, "farms")).length, 1, "the farm is on the server");
    assert.equal((await farmOnPhone(database)).local_state, "pending", "the phone cannot know");

    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true });

    assert.deepEqual(
      whatWasSent(requests.slice(1)),
      [
        { action: "add", table: "farms", key: theFarm, values: { id: newFarm, name: "Baobab Farm", owner_id: userA } },
        { action: "read", table: "farms", key: theFarm, values: {} },
      ],
      "the server writes nothing and gives no row: the phone reads the row that is there",
    );
    const farms = await serverRows(server, "farms");
    assert.equal(farms.length, 1, "one farm, not two");
    assert.deepEqual(await phoneRows(database, "farms"), farms);
    assert.equal((await farmOnPhone(database)).local_state, "synced");
    assert.equal((await serverRows(server, "farm_members")).length, 1, "and one membership");
    await server.close();
  });

  test("when a reading brings it back before its answer, the phone knows it for its own", async () => {
    const { server, database } = await phoneWithoutFarm();
    const toServer = changesFor(server, userA);
    const changes = watched(toServer);
    const calls = { fetchPage: pagesFor(server, userA), sendChange: changes.call };
    await makeFarm(database);

    // The farm arrives, the server's answer is an error, and the reading of the same run finds the farm.
    changes.answerInstead(lostAnswer(toServer, "unknown"));
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: false, error: "unknown" });

    assert.deepEqual(await phoneRows(database, "farms"), await serverRows(server, "farms"));
    assert.equal((await farmOnPhone(database)).local_state, "synced");
    assert.deepEqual(await phoneRows(database, "farm_members"), await serverRows(server, "farm_members"));
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });

    changes.answerInstead(null);
    changes.requests.length = 0;
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    assert.equal(changes.requests.length, 0, "nothing is sent a second time");
    assert.equal((await serverRows(server, "farms")).length, 1);
    await server.close();
  });

  test("changed before it is sent, it goes with its last values", async () => {
    const { server, database } = await phoneWithoutFarm();
    const { call: sendChange, requests } = watched(changesFor(server, userA));
    await makeFarm(database);
    const heard = listenTo(database, ["farms"]);

    assert.equal(await changeRow(database, "farms", theFarm, { name: "Ferme du Baobab" }), true);
    const renamed = await farmOnPhone(database);
    assert.deepEqual(
      [renamed.name, renamed.updated_at, renamed.local_state, renamed.local_revision, renamed.local_changes],
      ["Ferme du Baobab", null, "pending", 2, null],
      "nothing to remember of the server: it has no such row",
    );
    assert.deepEqual(heard, { farms: 1 });

    // Put back to its first name: it still has to be sent.
    await changeRow(database, "farms", theFarm, { name: "Baobab Farm" });
    assert.deepEqual([(await farmOnPhone(database)).local_state, (await farmOnPhone(database)).local_revision], ["pending", 3]);
    await changeRow(database, "farms", theFarm, { name: "Ferme du Baobab" });

    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true });
    assert.deepEqual(whatWasSent(requests), [
      { action: "add", table: "farms", key: theFarm, values: { id: newFarm, name: "Ferme du Baobab", owner_id: userA } },
    ]);
    assert.deepEqual(await phoneRows(database, "farms"), await serverRows(server, "farms"));
    await server.close();
  });

  test("changed while it is on its way, the last value goes at the next run, as a change", async () => {
    const { server, database } = await phoneWithoutFarm();
    const { call: sendChange, requests, answerInstead } = watched(changesFor(server, userA));
    await makeFarm(database);
    answerInstead(async (request, number) => {
      if (number === 1) {
        await changeRow(database, "farms", theFarm, { name: "Changed on the way" });
      }
      return null;
    });

    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true });

    const onServer = (await serverRows(server, "farms"))[0];
    assert.equal(onServer.name, "Baobab Farm", "the server has what was sent");
    const waiting = await farmOnPhone(database);
    assert.deepEqual(
      [waiting.name, waiting.local_state, waiting.local_revision, waiting.local_changes, waiting.updated_at, waiting.created_at],
      ["Changed on the way", "pending", 2, '{"name":"Baobab Farm"}', onServer.updated_at, onServer.created_at],
      "the row is the server's now, with one change that waits",
    );

    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true });
    assert.deepEqual(whatWasSent(requests.slice(1)), [{ action: "change", table: "farms", key: theFarm, values: { name: "Changed on the way" } }]);
    assert.deepEqual(await phoneRows(database, "farms"), await serverRows(server, "farms"));
    assert.equal((await serverRows(server, "farms")).length, 1);
    await server.close();
  });

  test("found already there and changed since, what differs goes as a change", async () => {
    for (const how of ["found by the next sending", "brought by a reading"]) {
      const { server, database } = await phoneWithoutFarm();
      const toServer = changesFor(server, userA);
      const changes = watched(toServer);
      const calls = { fetchPage: pagesFor(server, userA), sendChange: changes.call };
      await makeFarm(database);

      if (how === "found by the next sending") {
        // The answer is lost, the owner renames the farm, then the connection is back.
        changes.answerInstead(lostAnswer(toServer));
        assert.deepEqual(await syncAccount(database, calls, userA), { ok: false, error: "offline" });
        await changeRow(database, "farms", theFarm, { name: "Renamed since" });
        assert.deepEqual(await pushChanges(database, changes.call, userA), { ok: true });
        assert.deepEqual(
          changes.requests.slice(1).map((request) => request.action),
          ["add", "read"],
        );
      } else {
        // The owner renames the farm while it is on its way, the server answers
        // with an error, and the reading of that run brings the farm.
        changes.answerInstead(async (request, number) => {
          if (number === 1) {
            await toServer(request);
            await changeRow(database, "farms", theFarm, { name: "Renamed since" });
            return { ok: false, error: "unknown" };
          }
          return null;
        });
        assert.deepEqual(await syncAccount(database, calls, userA), { ok: false, error: "unknown" });
      }

      const onServer = (await serverRows(server, "farms"))[0];
      const waiting = await farmOnPhone(database);
      assert.deepEqual(
        [waiting.name, waiting.local_state, waiting.local_changes, waiting.updated_at],
        ["Renamed since", "pending", '{"name":"Baobab Farm"}', onServer.updated_at],
        how,
      );

      changes.answerInstead(null);
      changes.requests.length = 0;
      assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
      assert.deepEqual(whatWasSent(changes.requests), [{ action: "change", table: "farms", key: theFarm, values: { name: "Renamed since" } }], how);
      assert.deepEqual(await phoneRows(database, "farms"), await serverRows(server, "farms"));
      assert.deepEqual(
        (await serverRows(server, "farms")).map((farm) => farm.name),
        ["Renamed since"],
        how,
      );
      await server.close();
    }
  });

  test("the server refuses it: it waits with the reason, the rows after it go, and a corrected one goes through", async () => {
    const { server, database } = await phoneWithoutFarm();
    const { call: sendChange, requests } = watched(changesFor(server, userA));
    await makeFarm(database, { name: "B".repeat(61) });
    await makeFarm(database, { id: otherFarm, name: "Ferme des Niayes" });

    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true }, "a refusal is an answer: the run itself went well");

    const refused = await farmOnPhone(database);
    assert.deepEqual([refused.local_state, refused.updated_at, refused.local_revision], ["refused", null, 1]);
    assert.equal(JSON.parse(refused.local_error).code, "23514");
    assert.match(JSON.parse(refused.local_error).message, /farms_name_length/);
    assert.deepEqual(
      (await serverRows(server, "farms")).map((farm) => farm.name),
      ["Ferme des Niayes"],
      "the farm after it was sent",
    );
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 1 });
    assert.equal(await forgetUnlessChangesWait(database), false);

    // It is not sent again as it is.
    requests.length = 0;
    await pushChanges(database, sendChange, userA);
    assert.equal(requests.length, 0);

    // Corrected, it waits again and the server takes it, as a new row still.
    await changeRow(database, "farms", theFarm, { name: "Baobab Farm" });
    const corrected = await farmOnPhone(database);
    assert.deepEqual([corrected.local_state, corrected.local_error, corrected.local_changes], ["pending", null, null]);
    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true });
    assert.deepEqual(
      requests.map((request) => request.action),
      ["add"],
    );
    assert.deepEqual(await phoneRows(database, "farms"), await serverRows(server, "farms"));
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    await server.close();
  });

  test("a farm for someone else, and an id that is someone else's, are refused", async () => {
    const { server, database } = await phoneWithoutFarm();
    // Another person already has a farm under the id this phone is about to use.
    await done(await asUser(server, userB, () => server.query("insert into public.farms (id, name) values ($1, 'Theirs')", [otherFarm])));
    const before = await serverRows(server, "farms");
    const { call: sendChange, requests } = watched(changesFor(server, userA));
    await makeFarm(database, { ownerId: userB });
    await makeFarm(database, { id: otherFarm, name: "Mine" });

    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true });

    assert.equal(JSON.parse((await farmOnPhone(database)).local_error).code, "42501", "the rules of the server: a farm is made by its owner");
    assert.deepEqual(
      requests.map((request) => `${request.action} ${request.key.id}`),
      [`add ${newFarm}`, `add ${otherFarm}`, `read ${otherFarm}`],
    );
    const taken = await farmOnPhone(database, otherFarm);
    assert.deepEqual([taken.name, taken.local_state, taken.updated_at], ["Mine", "refused", null]);
    assert.equal(JSON.parse(taken.local_error).code, noSuchRow, "a row is there, and it is not this account's to read");
    assert.deepEqual(await serverRows(server, "farms"), before, "nothing of the other person's farm changed");
    await server.close();
  });

  test("given up, it leaves the phone: the server never had it", async () => {
    const { server, database } = await phoneWithoutFarm();
    // One the server refuses, then one that could not be sent.
    await makeFarm(database, { id: otherFarm, name: "B".repeat(61) });
    await makeFarm(database);
    await pushChanges(
      database,
      async (request) => (request.key.id === otherFarm ? changesFor(server, userA)(request) : { ok: false, error: "offline" }),
      userA,
    );
    assert.deepEqual(await countWaiting(database, userA), { waiting: 1, refused: 1 });
    const heard = listenTo(database, ["farms"]);

    assert.equal(await dropChanges(database, "farms", theFarm), true, "one that waits");
    assert.equal(await dropChanges(database, "farms", { id: otherFarm }), true, "one the server refused");

    assert.deepEqual(await phoneRows(database, "farms"), []);
    assert.deepEqual(heard, { farms: 2 });
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    assert.equal(await dropChanges(database, "farms", theFarm), false, "it is no longer there");
    await server.close();
  });

  test("a change to a row the server makes itself waits for the server's row", async () => {
    const { server, database } = await phoneWithoutFarm();
    const changes = watched(changesFor(server, userA));
    const calls = { fetchPage: pagesFor(server, userA), sendChange: changes.call };
    await makeFarm(database);
    // The membership written ahead of the server is changed before the server has made its own.
    const membership = { farm_id: newFarm, user_id: userA };
    await changeRow(database, "farm_members", membership, { name: "Awa" });

    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });

    assert.deepEqual(
      changes.requests.map((request) => `${request.action} ${request.table}`),
      ["add farms"],
      "there is no such row to change on the server yet",
    );
    const onServer = (await serverRows(server, "farm_members"))[0];
    const waiting = await membershipOnPhone(database);
    assert.deepEqual(
      [waiting.name, waiting.local_state, waiting.local_changes, waiting.updated_at],
      ["Awa", "pending", '{"name":null}', onServer.updated_at],
      "the reading brought the server's row, and the change is kept on it",
    );

    // From then on it is a change like any other: sent, and here refused by
    // the rules of the server (the owner's own row keeps no name).
    changes.requests.length = 0;
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    assert.deepEqual(whatWasSent(changes.requests), [{ action: "change", table: "farm_members", key: membership, values: { name: "Awa" } }]);
    assert.equal((await membershipOnPhone(database)).local_state, "refused");
    await server.close();
  });

  test("a farm made while a reading is under way is not taken for one the person has left", async () => {
    const { server, database } = await phoneWithoutFarm();
    // The person creates the farm at the worst moment: after the reading has
    // their memberships, and before it removes the farms they no longer have.
    let transactions = 0;
    let made = false;
    const phone = {
      ...database,
      inOneTransaction: async (work) => {
        transactions += 1;
        if (transactions === 2 && !made) {
          made = true;
          await makeFarm(database);
        }
        return database.inOneTransaction(work);
      },
    };

    assert.deepEqual(await pullClaimed(phone, pagesFor(server, userA), userA), { ok: true });

    assert.equal(made, true);
    assert.equal((await farmOnPhone(database))?.local_state, "pending", "the farm is still there, waiting to be sent");
    assert.equal((await membershipOnPhone(database))?.role, "owner");

    assert.deepEqual(await syncAccount(database, { fetchPage: pagesFor(server, userA), sendChange: changesFor(server, userA) }, userA), { ok: true });
    assert.deepEqual(await phoneRows(database, "farms"), await serverRows(server, "farms"));
    await server.close();
  });
});

describe("an animal entered on this phone", () => {
  const madeAt = "2026-12-13T12:00:00.000Z";
  const ewe = "5eeb0000-0000-4000-8000-000000000001";
  const ram = "5eeb0000-0000-4000-8000-000000000002";
  const lamb = "5eeb0000-0000-4000-8000-000000000003";
  const weight = "5eeb0000-0000-4000-8000-0000000000aa";

  // What the form of a new animal writes: the whole row, as the phone knows it.
  const animal = (farmId, id, values) => ({
    id,
    farm_id: farmId,
    tag_number: "0231",
    name: null,
    breed: null,
    colors: null,
    traits: null,
    sex: "female",
    birth_date: null,
    sire_id: null,
    dam_id: null,
    status: "alive",
    height_cm: null,
    body_length_cm: null,
    width_cm: null,
    purchase_date: null,
    sale_date: null,
    death_date: null,
    photo_path: null,
    notes: null,
    created_at: madeAt,
    deleted_at: null,
    ...values,
  });
  const onPhone = (database, id) =>
    database.first("select tag_number, updated_at, local_state, local_error, local_revision, local_changes from sheep where id = ?", [id]);
  const sent = (requests) => requests.map((request) => `${request.action} ${request.table}`);

  test("goes whole in one request, from a worker's phone too, and the phone takes the server's row", async () => {
    const { server, database, farmId } = await farmWithWorkers(userB);
    const changes = watched(changesFor(server, userB));
    const heard = listenTo(database, ["sheep"]);

    await addRow(database, "sheep", animal(farmId, ewe, { name: "Awa", breed: "Ladoum", birth_date: "2024-09-14", height_cm: 78.5 }));

    assert.deepEqual(await onPhone(database, ewe), {
      tag_number: "0231",
      updated_at: null,
      local_state: "pending",
      local_error: null,
      local_revision: 1,
      local_changes: null,
    });
    assert.deepEqual(await countWaiting(database, userB), { waiting: 1, refused: 0 });
    assert.deepEqual(await serverRows(server, "sheep"), []);

    assert.deepEqual(await syncAccount(database, { fetchPage: pagesFor(server, userB), sendChange: changes.call }, userB), { ok: true });

    assert.deepEqual(sent(changes.requests), ["add sheep"]);
    const [request] = changes.requests;
    assert.deepEqual(request.key, { id: ewe });
    assert.deepEqual(
      Object.keys(request.values).sort(),
      [...syncedTables.sheep.creatable].sort(),
      "everything the phone may say of an animal, and nothing of the server's",
    );
    assert.deepEqual(
      [request.values.farm_id, request.values.tag_number, request.values.sex, request.values.status, request.values.birth_date, request.values.height_cm],
      [farmId, "0231", "female", "alive", "2024-09-14", 78.5],
    );

    const [onServer] = await serverRows(server, "sheep");
    assert.deepEqual(
      [onServer.id, onServer.farm_id, onServer.tag_number, onServer.name, onServer.sex, onServer.status, onServer.birth_date, onServer.height_cm],
      [ewe, farmId, "0231", "Awa", "female", "alive", "2024-09-14", 78.5],
      "under the id the phone made",
    );
    assert.notEqual(onServer.created_at, madeAt, "the moments are the server's own");
    assert.deepEqual(await phoneRows(database, "sheep"), [onServer], "and the phone has the server's row");
    assert.equal((await onPhone(database, ewe)).local_state, "synced");
    assert.deepEqual(await countWaiting(database, userB), { waiting: 0, refused: 0 });
    assert.deepEqual(heard, { sheep: 2 }, "the list is told when the animal is written, and when the server has taken it");
    await server.close();
  });

  test("a tag number that another phone used first is refused, the animals after it go, and it goes with another tag", async () => {
    const { server, database, farmId } = await farmWithWorkers();
    const { call: sendChange, requests } = watched(changesFor(server, userA));
    // Moussa entered #0231 on his phone, which this phone has not heard of yet.
    await addSheep(server, userB, farmId, { tag_number: "0231" });
    await addRow(database, "sheep", animal(farmId, ewe, { tag_number: "0231", name: "Awa" }));
    await addRow(database, "sheep", animal(farmId, ram, { tag_number: "0150", sex: "male" }));

    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true }, "a refusal is an answer: the run itself went well");

    const refused = await onPhone(database, ewe);
    assert.deepEqual([refused.local_state, refused.updated_at, refused.local_revision], ["refused", null, 1]);
    const reason = JSON.parse(refused.local_error);
    assert.equal(reason.code, "23505", "the code of a value that is already used");
    assert.match(reason.message, /sheep_tag_key/, "and the rule that said no");
    assert.equal((await onPhone(database, ram)).local_state, "synced", "the animal after it was sent");
    assert.deepEqual((await serverRows(server, "sheep")).map((row) => row.tag_number).sort(), ["0150", "0231"]);
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 1 });

    // It is not sent again as it is.
    requests.length = 0;
    await pushChanges(database, sendChange, userA);
    assert.equal(requests.length, 0);

    // With another tag it waits again, and goes as the new animal it still is.
    assert.equal(await changeRow(database, "sheep", { id: ewe }, { tag_number: "0232" }), true);
    const corrected = await onPhone(database, ewe);
    assert.deepEqual([corrected.tag_number, corrected.local_state, corrected.local_error, corrected.local_changes], ["0232", "pending", null, null]);
    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true });
    assert.deepEqual(sent(requests), ["add sheep"]);
    assert.deepEqual((await serverRows(server, "sheep")).map((row) => row.tag_number).sort(), ["0150", "0231", "0232"]);
    assert.equal((await serverRows(server, "sheep", `id = '${ewe}'`))[0].name, "Awa");
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });

    // Given up instead, a new animal leaves the phone: the server never had it.
    await addRow(database, "sheep", animal(farmId, lamb, { tag_number: "0231" }));
    await pushChanges(database, sendChange, userA);
    assert.equal((await onPhone(database, lamb)).local_state, "refused");
    assert.equal(await dropChanges(database, "sheep", { id: lamb }), true);
    assert.equal(await onPhone(database, lamb), null);
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    await server.close();
  });

  test("a lamb goes after the parents it names, with its weight and its price after it", async () => {
    const { server, database, farmId } = await farmWithWorkers();
    const changes = watched(changesFor(server, userA));
    // Entered in the order a person does: the parents, then their lamb.
    await addRow(database, "sheep", animal(farmId, ram, { tag_number: "0150", sex: "male" }));
    await addRow(database, "sheep", animal(farmId, ewe, { tag_number: "0231" }));
    await addRow(database, "sheep", animal(farmId, lamb, { tag_number: "0302", birth_date: "2026-06-14", sire_id: ram, dam_id: ewe }));
    await addRow(database, "sheep_weight_records", {
      id: weight,
      farm_id: farmId,
      sheep_id: lamb,
      measured_on: "2026-12-01",
      weight_kg: 28.5,
      notes: null,
      created_at: madeAt,
      deleted_at: null,
    });
    await addRow(database, "sheep_prices", { sheep_id: ewe, farm_id: farmId, purchase_price: 350000, sale_price: null, created_at: madeAt, deleted_at: null });
    assert.deepEqual(await countWaiting(database, userA), { waiting: 5, refused: 0 });

    assert.deepEqual(await syncAccount(database, { fetchPage: pagesFor(server, userA), sendChange: changes.call }, userA), { ok: true });

    assert.deepEqual(sent(changes.requests), ["add sheep", "add sheep", "add sheep", "add sheep_weight_records", "add sheep_prices"]);
    assert.deepEqual(
      changes.requests.slice(0, 3).map((request) => request.key.id),
      [ram, ewe, lamb],
      "in the order they were entered",
    );
    for (const table of ["sheep", "sheep_weight_records", "sheep_prices"]) {
      const onServer = await serverRows(server, table);
      assert.ok(onServer.length > 0, table);
      assert.deepEqual(await phoneRows(database, table), onServer, `${table}: the phone has the server's rows`);
    }
    const [theLamb] = await serverRows(server, "sheep", `id = '${lamb}'`);
    assert.deepEqual([theLamb.sire_id, theLamb.dam_id], [ram, ewe]);
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    await server.close();
  });

  test("what the server would refuse is refused: parents it does not have, and a price from a worker", async () => {
    const { server, database, farmId } = await farmWithWorkers(userB);
    const theirEwe = await addSheep(server, userA, farmId, { tag_number: "0231" });
    assert.deepEqual(await pullAccount(database, pagesFor(server, userB), userB), { ok: true });
    const { call: sendChange } = watched(changesFor(server, userB));

    // A lamb whose sire this phone made up, and a price that no screen lets a worker write.
    await addRow(database, "sheep", animal(farmId, lamb, { tag_number: "0302", sire_id: ram }));
    await addRow(database, "sheep_prices", { sheep_id: theirEwe, farm_id: farmId, purchase_price: 1, sale_price: null, created_at: madeAt, deleted_at: null });

    assert.deepEqual(await pushChanges(database, sendChange, userB), { ok: true });

    const lambOnPhone = await onPhone(database, lamb);
    assert.equal(lambOnPhone.local_state, "refused");
    assert.equal(JSON.parse(lambOnPhone.local_error).code, "23503", "no such sire");
    const price = await database.first("select local_state, local_error from sheep_prices where sheep_id = ?", [theirEwe]);
    assert.equal(price.local_state, "refused");
    assert.equal(JSON.parse(price.local_error).code, "42501", "money is the owner's to write");
    assert.deepEqual(await serverRows(server, "sheep_prices"), []);
    assert.equal((await serverRows(server, "sheep")).length, 1, "and the lamb is not there either");
    await server.close();
  });

  test("the rows that wait are found through their own index, not by reading every animal", async () => {
    const { server, database, farmId } = await farmWithWorkers();
    await addRow(database, "sheep", animal(farmId, ewe, {}));

    // Every question a run of the sync and the count of what waits ask about the state of a row.
    const asked = [];
    const noting = (calls) => ({
      ...calls,
      first: (sql, values) => {
        asked.push(sql);
        return calls.first(sql, values);
      },
      all: (sql, values) => {
        asked.push(sql);
        return calls.all(sql, values);
      },
    });
    const listened = { ...noting(database), inOneTransaction: (work) => database.inOneTransaction((transaction) => work(noting(transaction))) };
    await countWaiting(listened, userA);
    assert.deepEqual(await syncAccount(listened, { fetchPage: pagesFor(server, userA), sendChange: changesFor(server, userA) }, userA), { ok: true });
    await forgetUnlessChangesWait(listened);

    for (const table of [
      "sheep",
      "sheep_weight_records",
      "sheep_prices",
      "sheep_health_records",
      "sheep_matings",
      "feed_items",
      "feed_movements",
      "feed_purchase_costs",
      "feed_rounds",
      "feed_round_items",
      "farm_tasks",
      "farm_task_animals",
      "upkeep_items",
      "upkeep_records",
      "upkeep_item_animals",
      "sheep_washes",
      "finance_entries",
    ]) {
      const aboutItsState = [...new Set(asked.filter((sql) => new RegExp(`from ${table}\\b`).test(sql) && /\blocal_state\s*(=|<>)/.test(sql)))];
      assert.ok(aboutItsState.length >= 3, `${table}: the push, the pull and the count each ask (${aboutItsState.length})`);
      for (const sql of aboutItsState) {
        const plan = await database.all(`explain query plan ${sql}`, Array(sql.split("?").length - 1).fill(0));
        const how = plan.map((step) => step.detail).join(" | ");
        assert.match(how, new RegExp(`USING (COVERING )?INDEX ${table}_waiting_idx`), `${table}: ${sql.replace(/\s+/g, " ").slice(0, 90)}`);
      }
    }
    // The tasks that no server has written, which each run looks for, have one too (see dropUnexpected).
    const [madeHere] = asked.filter((sql) => /from farm_tasks where updated_at is null/.test(sql));
    const [step] = await database.all(`explain query plan ${madeHere}`);
    assert.match(step.detail, /USING (COVERING )?INDEX farm_tasks_here_idx/);
    await server.close();
  });
});

describe("the feed entered on this phone", () => {
  const madeAt = "2026-12-15T07:00:00.000Z";
  const hay = "feed0000-0000-4000-8000-000000000001";
  const concentrate = "feed0000-0000-4000-8000-000000000002";
  const bought = "feed0000-0000-4000-8000-0000000000a1";
  const fed = "feed0000-0000-4000-8000-0000000000a2";

  // What the forms write: the whole rows, as the phone knows them.
  const item = (farmId, id, values) => ({
    id,
    farm_id: farmId,
    name: "Hay",
    unit: "kg",
    species: null,
    low_stock_days: 14,
    notes: null,
    created_at: madeAt,
    deleted_at: null,
    ...values,
  });
  const movement = (farmId, id, feedItemId, values) => ({
    id,
    farm_id: farmId,
    feed_item_id: feedItemId,
    kind: "usage",
    quantity: 23,
    recorded_on: "2026-12-15",
    species: null,
    notes: null,
    created_at: madeAt,
    deleted_at: null,
    ...values,
  });
  const sent = (requests) => requests.map((request) => `${request.action} ${request.table}`);

  test("an item, its purchase and what it cost go in that order from the owner's phone, and the phone takes the server's rows", async () => {
    const { server, database, farmId } = await farmWithWorkers();
    const changes = watched(changesFor(server, userA));
    await addRow(database, "feed_items", item(farmId, hay, {}));
    await addRow(database, "feed_items", item(farmId, concentrate, { name: "Concentrate", species: "sheep", low_stock_days: 7, notes: "Bags of 50 kg" }));
    await addRow(database, "feed_movements", movement(farmId, bought, hay, { kind: "purchase", quantity: 500.5, recorded_on: "2026-12-01" }));
    await addRow(database, "feed_movements", movement(farmId, fed, hay, { species: "sheep" }));
    await addRow(database, "feed_purchase_costs", { movement_id: bought, farm_id: farmId, total_cost: 96000, created_at: madeAt, deleted_at: null });
    assert.deepEqual(await countWaiting(database, userA), { waiting: 5, refused: 0 });

    assert.deepEqual(await syncAccount(database, { fetchPage: pagesFor(server, userA), sendChange: changes.call }, userA), { ok: true });

    assert.deepEqual(sent(changes.requests), ["add feed_items", "add feed_items", "add feed_movements", "add feed_movements", "add feed_purchase_costs"]);
    for (const table of ["feed_items", "feed_movements", "feed_purchase_costs"]) {
      const onServer = await serverRows(server, table);
      assert.ok(onServer.length > 0, table);
      assert.deepEqual(await phoneRows(database, table), onServer, `${table}: the phone has the server's rows`);
    }
    const [theConcentrate] = await serverRows(server, "feed_items", `id = '${concentrate}'`);
    assert.deepEqual([theConcentrate.species, theConcentrate.low_stock_days, theConcentrate.notes], ["sheep", 7, "Bags of 50 kg"]);
    const [thePurchase] = await serverRows(server, "feed_movements", `id = '${bought}'`);
    assert.deepEqual([thePurchase.kind, thePurchase.quantity, thePurchase.recorded_on], ["purchase", 500.5, "2026-12-01"]);
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    await server.close();
  });

  test("a worker's item and feeding go through, and a cost that no screen lets a worker write is refused", async () => {
    const { server, database, farmId } = await farmWithWorkers(userB);
    const { call: sendChange } = watched(changesFor(server, userB));
    await addRow(database, "feed_items", item(farmId, hay, {}));
    await addRow(database, "feed_movements", movement(farmId, bought, hay, { kind: "purchase", quantity: 100, recorded_on: "2026-12-10" }));
    await addRow(database, "feed_purchase_costs", { movement_id: bought, farm_id: farmId, total_cost: 1, created_at: madeAt, deleted_at: null });

    assert.deepEqual(await pushChanges(database, sendChange, userB), { ok: true });

    assert.equal((await serverRows(server, "feed_items")).length, 1);
    assert.equal((await serverRows(server, "feed_movements")).length, 1);
    const cost = await database.first("select local_state, local_error from feed_purchase_costs where movement_id = ?", [bought]);
    assert.equal(cost.local_state, "refused");
    assert.equal(JSON.parse(cost.local_error).code, "42501", "money is the owner's to write");
    assert.deepEqual(await serverRows(server, "feed_purchase_costs"), []);
    await server.close();
  });

  test("a movement of an item the server does not have is refused, and goes once the item has", async () => {
    const { server, database, farmId } = await farmWithWorkers();
    const changes = watched(changesFor(server, userA));
    // The movement names an item this phone made up.
    await addRow(database, "feed_movements", movement(farmId, fed, hay, {}));

    assert.deepEqual(await pushChanges(database, changes.call, userA), { ok: true });

    const onPhone = await database.first("select local_state, local_error from feed_movements where id = ?", [fed]);
    assert.equal(onPhone.local_state, "refused");
    assert.equal(JSON.parse(onPhone.local_error).code, "23503", "no such item");

    // Corrected: the item is entered, and the movement is sent again.
    await addRow(database, "feed_items", item(farmId, hay, {}));
    await changeRow(database, "feed_movements", { id: fed }, { quantity: 24 });
    assert.deepEqual(await pushChanges(database, changes.call, userA), { ok: true });
    assert.deepEqual(sent(changes.requests), ["add feed_movements", "add feed_items", "add feed_movements"]);
    assert.deepEqual(
      (await serverRows(server, "feed_movements")).map((row) => [row.id, row.quantity]),
      [[fed, 24]],
    );
    await server.close();
  });

  test("a round that is entered while the lines of another one are on their way waits for the next run, and this one ends", async () => {
    const { server, database, farmId } = await farmWithWorkers();
    const changes = watched(changesFor(server, userA));
    for (const [id, name] of [
      [hay, "Hay"],
      [concentrate, "Concentrate"],
    ]) {
      await addRow(database, "feed_items", item(farmId, id, { name }));
    }
    const enters = async (id, name, lines) =>
      assert.deepEqual(
        await createRound(database, {
          id,
          farmId,
          userId: userA,
          name,
          species: null,
          notes: null,
          lines: lines.map(([itemId, quantity]) => ({ itemId, quantity })),
        }),
        { ok: true },
      );
    const [morning, evening] = ["feed0000-0000-4000-8000-0000000000b1", "feed0000-0000-4000-8000-0000000000b2"];
    await enters(morning, "Morning", [
      [hay, 23],
      [concentrate, 6],
    ]);
    // Entered in the moment in which the run is past the rounds, and at their lines.
    let isEntered = false;
    const sendChange = async (request) => {
      if (request.table === "feed_round_items" && !isEntered) {
        isEntered = true;
        await enters(evening, "Evening", [
          [hay, 20],
          [concentrate, 5],
        ]);
      }
      return changes.call(request);
    };
    // A run that goes over the same row again and again never ends, and sends nothing any more.
    let looks = 0;
    const counted = {
      ...database,
      inOneTransaction: (work) => {
        looks += 1;
        if (looks > 1000) throw new Error("The run goes round in circles.");
        return database.inOneTransaction(work);
      },
    };
    assert.deepEqual(await pushChanges(counted, sendChange, userA), { ok: true });
    assert.deepEqual(sent(changes.requests), ["add feed_items", "add feed_items", "add feed_rounds", "add feed_round_items", "add feed_round_items"]);
    assert.deepEqual(await countWaiting(database, userA), { waiting: 3, refused: 0 }, "the other round, whole");

    assert.deepEqual(await syncAccount(database, { fetchPage: pagesFor(server, userA), sendChange: changes.call }, userA), { ok: true });
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    assert.deepEqual((await serverRows(server, "feed_round_items")).map((row) => [row.round_id, row.quantity, row.place]).sort(), [
      [morning, 23, 0],
      [morning, 6, 1],
      [evening, 20, 0],
      [evening, 5, 1],
    ]);
    for (const table of ["feed_rounds", "feed_round_items"]) assert.deepEqual(await phoneRows(database, table), await serverRows(server, table), table);
    await server.close();
  });

  test("what the phone adds to a row to send it is the name of no column", () => {
    for (const [table, { columns }] of Object.entries(syncedTables)) {
      for (const own of ["arrival", "local_state", "local_error", "local_revision", "local_changes"]) assert.ok(!columns.includes(own), `${table}.${own}`);
    }
  });
});

describe("the health events entered on this phone", () => {
  const madeAt = "2026-12-15T07:00:00.000Z";
  const awa = "5eed0000-0000-4000-8000-000000000001";
  const pox = "5eed0000-0000-4000-8000-0000000000b1";
  const footRot = "5eed0000-0000-4000-8000-0000000000b2";
  const event = (farmId, id, values) => ({
    id,
    farm_id: farmId,
    sheep_id: awa,
    kind: "vaccination",
    title: "Sheep pox",
    recorded_on: "2026-12-15",
    next_due_on: null,
    withdrawal_until: null,
    notes: null,
    created_at: madeAt,
    deleted_at: null,
    ...values,
  });
  const sent = (requests) => requests.map((request) => `${request.action} ${request.table}`);

  test("an animal and its events go in that order, from a worker's phone too, and the phone takes the server's rows", async () => {
    const { server, database, farmId } = await farmWithWorkers(userB);
    const changes = watched(changesFor(server, userB));
    await addRow(database, "sheep", {
      id: awa,
      farm_id: farmId,
      tag_number: "0231",
      name: "Awa",
      sex: "female",
      status: "alive",
      created_at: madeAt,
      deleted_at: null,
    });
    await addRow(database, "sheep_health_records", event(farmId, pox, { recorded_on: "2026-06-14", next_due_on: "2026-12-14" }));
    await addRow(
      database,
      "sheep_health_records",
      event(farmId, footRot, { kind: "treatment", title: "Oxytetracycline", recorded_on: "2026-12-06", withdrawal_until: "2026-12-20", notes: "foot rot" }),
    );
    assert.deepEqual(await countWaiting(database, userB), { waiting: 3, refused: 0 });

    assert.deepEqual(await syncAccount(database, { fetchPage: pagesFor(server, userB), sendChange: changes.call }, userB), { ok: true });

    assert.deepEqual(sent(changes.requests), ["add sheep", "add sheep_health_records", "add sheep_health_records"]);
    const onServer = await serverRows(server, "sheep_health_records");
    assert.equal(onServer.length, 2);
    assert.deepEqual(await phoneRows(database, "sheep_health_records"), onServer, "the phone has the server's rows");
    const [theTreatment] = await serverRows(server, "sheep_health_records", `id = '${footRot}'`);
    assert.deepEqual([theTreatment.kind, theTreatment.withdrawal_until, theTreatment.notes], ["treatment", "2026-12-20", "foot rot"]);
    assert.deepEqual(await countWaiting(database, userB), { waiting: 0, refused: 0 });
    await server.close();
  });

  test("a correction and a removal go as changes, and what the server would refuse is refused", async () => {
    const { server, database, farmId } = await farmWithWorkers();
    const changes = watched(changesFor(server, userA));
    await addRow(database, "sheep", {
      id: awa,
      farm_id: farmId,
      tag_number: "0231",
      name: "Awa",
      sex: "female",
      status: "alive",
      created_at: madeAt,
      deleted_at: null,
    });
    await addRow(database, "sheep_health_records", event(farmId, pox, { recorded_on: "2026-06-14", next_due_on: "2026-12-14" }));
    assert.deepEqual(await pushChanges(database, changes.call, userA), { ok: true });

    await changeRow(database, "sheep_health_records", { id: pox }, { next_due_on: "2026-12-21", notes: "booster" });
    assert.deepEqual(await pushChanges(database, changes.call, userA), { ok: true });
    const [corrected] = await serverRows(server, "sheep_health_records", `id = '${pox}'`);
    assert.deepEqual([corrected.next_due_on, corrected.notes], ["2026-12-21", "booster"]);

    // A next due day before the day of the event: the server says no, the phone keeps the row refused.
    await changeRow(database, "sheep_health_records", { id: pox }, { next_due_on: "2026-01-01" });
    assert.deepEqual(await pushChanges(database, changes.call, userA), { ok: true });
    const refused = await database.first("select local_state, local_error from sheep_health_records where id = ?", [pox]);
    assert.equal(refused.local_state, "refused");
    assert.equal(JSON.parse(refused.local_error).code, "23514", "a check of the server");

    await changeRow(database, "sheep_health_records", { id: pox }, { next_due_on: "2026-12-21", deleted_at: madeAt });
    assert.deepEqual(await pushChanges(database, changes.call, userA), { ok: true });
    const [removed] = await serverRows(server, "sheep_health_records", `id = '${pox}'`);
    assert.notEqual(removed.deleted_at, null);
    assert.deepEqual(sent(changes.requests), [
      "add sheep",
      "add sheep_health_records",
      "change sheep_health_records",
      "change sheep_health_records",
      "change sheep_health_records",
    ]);
    await server.close();
  });
});

describe("the matings entered on this phone", () => {
  const madeAt = "2026-12-15T07:00:00.000Z";
  const awa = "6a7e0000-0000-4000-8000-000000000001";
  const samba = "6a7e0000-0000-4000-8000-000000000002";
  const mating = "6a7e0000-0000-4000-8000-0000000000c1";
  const lamb = "6a7e0000-0000-4000-8000-0000000000d1";
  const animal = (farmId, id, values) => ({
    id,
    farm_id: farmId,
    tag_number: "0231",
    sex: "female",
    status: "alive",
    created_at: madeAt,
    deleted_at: null,
    ...values,
  });
  const sent = (requests) => requests.map((request) => `${request.action} ${request.table}`);

  test("the ewe, the ram, their mating, then the lamb of the birth go in that order, and the server refuses a mating whose ewe is a male", async () => {
    const { server, database, farmId } = await farmWithWorkers(userB);
    const changes = watched(changesFor(server, userB));
    await addRow(database, "sheep", animal(farmId, awa, {}));
    await addRow(database, "sheep", animal(farmId, samba, { tag_number: "0150", sex: "male" }));
    await addRow(database, "sheep_matings", {
      id: mating,
      farm_id: farmId,
      ewe_id: awa,
      ram_id: samba,
      mated_on: "2026-07-15",
      expected_lambing_on: "2026-12-12",
      status: "mated",
      lambed_on: null,
      stillborn_count: 0,
      notes: null,
      created_at: madeAt,
      deleted_at: null,
    });
    assert.deepEqual(await syncAccount(database, { fetchPage: pagesFor(server, userB), sendChange: changes.call }, userB), { ok: true });
    assert.deepEqual(sent(changes.requests), ["add sheep", "add sheep", "add sheep_matings"]);
    assert.deepEqual(await phoneRows(database, "sheep_matings"), await serverRows(server, "sheep_matings"), "the phone has the server's row");

    // The birth: the mating is lambed, and the lamb names its parents.
    await changeRow(database, "sheep_matings", { id: mating }, { status: "lambed", lambed_on: "2026-12-10", stillborn_count: 1 });
    await addRow(database, "sheep", animal(farmId, lamb, { tag_number: "0302", birth_date: "2026-12-10", dam_id: awa, sire_id: samba }));
    assert.deepEqual(await syncAccount(database, { fetchPage: pagesFor(server, userB), sendChange: changes.call }, userB), { ok: true });
    assert.deepEqual(sent(changes.requests).slice(3), ["add sheep", "change sheep_matings"]);
    const [onServer] = await serverRows(server, "sheep_matings");
    assert.deepEqual([onServer.status, onServer.lambed_on, onServer.stillborn_count], ["lambed", "2026-12-10", 1]);
    const [theLamb] = await serverRows(server, "sheep", `id = '${lamb}'`);
    assert.deepEqual([theLamb.dam_id, theLamb.sire_id, theLamb.birth_date], [awa, samba, "2026-12-10"]);

    // A mating whose ewe is the ram: the server says no, the phone keeps it refused.
    const wrong = "6a7e0000-0000-4000-8000-0000000000c2";
    await addRow(database, "sheep_matings", {
      id: wrong,
      farm_id: farmId,
      ewe_id: samba,
      ram_id: null,
      mated_on: "2026-07-15",
      expected_lambing_on: "2026-12-12",
      status: "mated",
      lambed_on: null,
      stillborn_count: 0,
      notes: null,
      created_at: madeAt,
      deleted_at: null,
    });
    assert.deepEqual(await pushChanges(database, changes.call, userB), { ok: true });
    const refused = await database.first("select local_state, local_error from sheep_matings where id = ?", [wrong]);
    assert.equal(refused.local_state, "refused");
    assert.equal(JSON.parse(refused.local_error).code, "23514", "the check of the server");
    await server.close();
  });
});

describe("the tasks entered on this phone", () => {
  const madeAt = "2026-12-15T08:00:00.000Z";
  const awa = "7a5e0000-0000-4000-8000-000000000001";
  const task = "7a5e0000-0000-4000-8000-0000000000e1";
  const row = "7a5e0000-0000-4000-8000-0000000000f1";
  const event = "7a5e0000-0000-4000-8000-000000000091";
  const sent = (requests) => requests.map((request) => `${request.action} ${request.table}`);

  test("the animal, the task, then its row go in that order, a tick with its health event follows, and the server refuses a row of an animal it does not have", async () => {
    const { server, database, farmId } = await farmWithWorkers(userB);
    const changes = watched(changesFor(server, userB));
    await addRow(database, "sheep", { id: awa, farm_id: farmId, tag_number: "0231", sex: "female", status: "alive", created_at: madeAt, deleted_at: null });
    await addRow(database, "farm_tasks", {
      id: task,
      farm_id: farmId,
      title: "Deworm the ewes",
      kind: "health",
      species: "sheep",
      due_on: "2026-12-20",
      completed_at: null,
      health_kind: "deworming",
      health_title: "Albendazole",
      health_next_due_on: "2027-03-20",
      health_withdrawal_until: null,
      notes: null,
      created_at: madeAt,
      deleted_at: null,
    });
    await addRow(database, "farm_task_animals", {
      id: row,
      task_id: task,
      sheep_id: awa,
      farm_id: farmId,
      done_at: null,
      health_record_id: null,
      created_at: madeAt,
      deleted_at: null,
    });
    assert.deepEqual(await syncAccount(database, { fetchPage: pagesFor(server, userB), sendChange: changes.call }, userB), { ok: true });
    assert.deepEqual(sent(changes.requests), ["add sheep", "add farm_tasks", "add farm_task_animals"]);
    assert.deepEqual(await phoneRows(database, "farm_tasks"), await serverRows(server, "farm_tasks"), "the phone has the server's row");
    assert.deepEqual(await phoneRows(database, "farm_task_animals"), await serverRows(server, "farm_task_animals"));

    // The tick: the health event it wrote goes before the row that names it, and the task is completed.
    await addRow(database, "sheep_health_records", {
      id: event,
      farm_id: farmId,
      sheep_id: awa,
      kind: "deworming",
      title: "Albendazole",
      recorded_on: "2026-12-20",
      next_due_on: "2027-03-20",
      withdrawal_until: null,
      notes: null,
      created_at: madeAt,
      deleted_at: null,
    });
    await changeRow(database, "farm_task_animals", { id: row }, { done_at: "2026-12-20T08:10:00.000Z", health_record_id: event });
    await changeRow(database, "farm_tasks", { id: task }, { completed_at: "2026-12-20T08:10:00.000Z" });
    assert.deepEqual(await syncAccount(database, { fetchPage: pagesFor(server, userB), sendChange: changes.call }, userB), { ok: true });
    assert.deepEqual(sent(changes.requests).slice(3), ["add sheep_health_records", "change farm_tasks", "change farm_task_animals"]);
    const [onServer] = await serverRows(server, "farm_task_animals");
    assert.equal(onServer.health_record_id, event);
    assert.notEqual(onServer.done_at, null);
    assert.notEqual((await serverRows(server, "farm_tasks"))[0].completed_at, null);

    // A row of an animal the server does not have: the server says no, the phone keeps it refused.
    const wrong = "7a5e0000-0000-4000-8000-0000000000f2";
    await addRow(database, "farm_task_animals", {
      id: wrong,
      task_id: task,
      sheep_id: "7a5e0000-0000-4000-8000-000000000099",
      farm_id: farmId,
      done_at: null,
      health_record_id: null,
      created_at: madeAt,
      deleted_at: null,
    });
    assert.deepEqual(await pushChanges(database, changes.call, userB), { ok: true });
    const refused = await database.first("select local_state, local_error from farm_task_animals where id = ?", [wrong]);
    assert.equal(refused.local_state, "refused");
    assert.equal(JSON.parse(refused.local_error).code, "23503", "the key of the server");
    await server.close();
  });
});

describe("the equipment and the cleaning entered on this phone", () => {
  const madeAt = "2026-12-15T07:00:00.000Z";
  const pump = "0b5e0000-0000-4000-8000-000000000001";
  const shelter = "0b5e0000-0000-4000-8000-000000000002";
  const broken = "0b5e0000-0000-4000-8000-0000000000a1";
  const cleaned = "0b5e0000-0000-4000-8000-0000000000a2";

  // What the forms write: the whole rows, as the phone knows them.
  const entry = (farmId, id, values) => ({
    id,
    farm_id: farmId,
    kind: "cleaning",
    name: "Shelter A",
    species: null,
    every_days: 14,
    first_due_on: "2026-12-15",
    notes: null,
    stopped_on: null,
    created_at: madeAt,
    deleted_at: null,
    ...values,
  });
  const record = (farmId, id, itemId, values) => ({
    id,
    farm_id: farmId,
    item_id: itemId,
    kind: "done",
    done_on: "2026-12-15",
    notes: null,
    created_at: madeAt,
    deleted_at: null,
    ...values,
  });
  const sent = (requests) => requests.map((request) => `${request.action} ${request.table}`);

  test("an entry goes before what was done of it, from a worker's phone too, and the phone takes the server's rows", async () => {
    const { server, database, farmId } = await farmWithWorkers(userB);
    const changes = watched(changesFor(server, userB));
    await addRow(database, "upkeep_items", entry(farmId, pump, { kind: "equipment", name: "Water pump", every_days: null }));
    await addRow(database, "upkeep_records", record(farmId, broken, pump, { kind: "problem", notes: "No water comes up" }));
    await addRow(database, "upkeep_items", entry(farmId, shelter, { species: "sheep" }));
    await addRow(database, "upkeep_records", record(farmId, cleaned, shelter, {}));
    assert.deepEqual(await countWaiting(database, userB), { waiting: 4, refused: 0 });

    assert.deepEqual(await syncAccount(database, { fetchPage: pagesFor(server, userB), sendChange: changes.call }, userB), { ok: true });

    assert.deepEqual(sent(changes.requests), ["add upkeep_items", "add upkeep_items", "add upkeep_records", "add upkeep_records"]);
    for (const table of ["upkeep_items", "upkeep_records"]) {
      const onServer = await serverRows(server, table);
      assert.equal(onServer.length, 2, table);
      assert.deepEqual(await phoneRows(database, table), onServer, `${table}: the phone has the server's rows`);
    }
    const [thePump] = await serverRows(server, "upkeep_items", `id = '${pump}'`);
    assert.deepEqual([thePump.kind, thePump.name, thePump.every_days], ["equipment", "Water pump", null]);
    assert.deepEqual(await countWaiting(database, userB), { waiting: 0, refused: 0 });

    // A correction, a cleaning taken back and an entry no longer in use go as changes, with what changed alone.
    await changeRow(database, "upkeep_items", { id: shelter }, { every_days: 7, stopped_on: "2026-12-16" });
    await changeRow(database, "upkeep_records", { id: cleaned }, { deleted_at: madeAt });
    assert.deepEqual(await pushChanges(database, changes.call, userB), { ok: true });
    assert.deepEqual(
      changes.requests.slice(4).map((request) => [request.action, request.table, Object.keys(request.values).sort()]),
      [
        ["change", "upkeep_items", ["every_days", "stopped_on"]],
        ["change", "upkeep_records", ["deleted_at"]],
      ],
    );
    const [theShelter] = await serverRows(server, "upkeep_items", `id = '${shelter}'`);
    assert.deepEqual([theShelter.every_days, theShelter.stopped_on], [7, "2026-12-16"]);
    assert.notEqual((await serverRows(server, "upkeep_records", `id = '${cleaned}'`))[0].deleted_at, null);
    await server.close();
  });

  test("what the server would refuse is refused, with what was done of it", async () => {
    const { server, database, farmId } = await farmWithWorkers();
    const changes = watched(changesFor(server, userA));
    // No form lets a cleaning go without its days.
    await addRow(database, "upkeep_items", entry(farmId, shelter, { every_days: null }));
    await addRow(database, "upkeep_records", record(farmId, cleaned, shelter, {}));

    assert.deepEqual(await pushChanges(database, changes.call, userA), { ok: true });

    const codeOf = async (table, id) => {
      const row = await database.first(`select local_state, local_error from ${table} where id = ?`, [id]);
      return [row.local_state, JSON.parse(row.local_error).code];
    };
    assert.deepEqual(await codeOf("upkeep_items", shelter), ["refused", "23514"], "a check of the server");
    assert.deepEqual(await codeOf("upkeep_records", cleaned), ["refused", "23503"], "no such entry");
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 2 });
    await server.close();
  });

  test("a record made while its new entry waits for an answer stays until the entry is there", async () => {
    const { server, database, farmId } = await farmWithWorkers();
    const toServer = changesFor(server, userA);
    const { call: sendChange, requests, answerInstead } = watched(toServer);
    await addRow(database, "upkeep_items", entry(farmId, shelter, {}));
    // The person changes the entry and notes the cleaning while the entry is on its way.
    answerInstead(async (request) => {
      if (request.action === "add" && request.table === "upkeep_items" && requests.length === 1) {
        await changeRow(database, "upkeep_items", { id: shelter }, { every_days: 7 });
        await addRow(database, "upkeep_records", record(farmId, cleaned, shelter, {}));
      }
      return null;
    });

    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true });
    assert.deepEqual(await pushChanges(database, sendChange, userA), { ok: true });

    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    const [theShelter] = await serverRows(server, "upkeep_items");
    assert.equal(theShelter.every_days, 7);
    assert.equal((await serverRows(server, "upkeep_records")).length, 1);
    await server.close();
  });
});

describe("the washing of the sheep entered on this phone, and who did what", () => {
  const madeAt = "2026-12-15T07:00:00.000Z";
  const plan = "0b5e0000-0000-4000-8000-000000000011";
  const ewe = "0b5e0000-0000-4000-8000-000000000012";
  const pick = "0b5e0000-0000-4000-8000-000000000013";
  const wash = "0b5e0000-0000-4000-8000-000000000014";
  const alone = "0b5e0000-0000-4000-8000-000000000015";
  const over = "0b5e0000-0000-4000-8000-000000000016";
  const task = "0b5e0000-0000-4000-8000-000000000017";

  // What the screens write: the whole rows, as the phone knows them, under the name of its person.
  const row = (farmId, id, values) => ({ id, farm_id: farmId, notes: null, created_at: madeAt, deleted_at: null, ...values });
  async function washOffline(database, farmId, userId) {
    const { notes: _notes, ...picked } = row(farmId, pick, { item_id: plan, sheep_id: ewe });
    await addRow(database, "upkeep_records", row(farmId, over, { item_id: plan, kind: "done", done_on: "2026-12-15", done_by: userId }));
    await addRow(database, "sheep_washes", row(farmId, wash, { item_id: plan, sheep_id: ewe, washed_on: "2026-12-15", done_by: userId }));
    await addRow(database, "sheep_washes", row(farmId, alone, { item_id: null, sheep_id: ewe, washed_on: "2026-12-10", done_by: userId }));
    await addRow(database, "upkeep_item_animals", picked);
    await addRow(
      database,
      "upkeep_items",
      row(farmId, plan, { kind: "washing", name: "picked", species: "sheep", flock_group: "picked", every_days: 14, first_due_on: "2026-12-15" }),
    );
  }

  test("the washing, its sheep, those that were washed, then the word that it is over: in that order, and nobody's name is sent", async () => {
    const { server, database, farmId } = await farmWithWorkers(userB);
    await addRow(database, "sheep", { id: ewe, farm_id: farmId, tag_number: "0231", sex: "female", status: "alive", created_at: madeAt });
    await washOffline(database, farmId, userB);
    const changes = watched(changesFor(server, userB));
    assert.deepEqual(await countWaiting(database, userB), { waiting: 6, refused: 0 });

    assert.deepEqual(await syncAccount(database, { fetchPage: pagesFor(server, userB), sendChange: changes.call }, userB), { ok: true });

    assert.deepEqual(
      changes.requests.map((request) => `${request.action} ${request.table}`),
      ["add sheep", "add upkeep_items", "add upkeep_item_animals", "add sheep_washes", "add sheep_washes", "add upkeep_records"],
    );
    assert.ok(changes.requests.every((request) => !("done_by" in request.values) && !("completed_by" in request.values)));
    for (const table of ["upkeep_items", "upkeep_item_animals", "sheep_washes", "upkeep_records"]) {
      assert.deepEqual(await phoneRows(database, table), await serverRows(server, table), `${table}: the phone has the server's rows`);
    }
    const names = await server.query("select done_by from public.sheep_washes union all select done_by from public.upkeep_records");
    assert.deepEqual(names.rows, [{ done_by: userB }, { done_by: userB }, { done_by: userB }]);
    assert.deepEqual(await countWaiting(database, userB), { waiting: 0, refused: 0 });
    await server.close();
  });

  test("sent again after a lost answer, a wash is still one wash, of the same person", async () => {
    const { server, database, farmId } = await farmWithWorkers(userB);
    await addRow(database, "sheep", { id: ewe, farm_id: farmId, tag_number: "0231", sex: "female", status: "alive", created_at: madeAt });
    await washOffline(database, farmId, userB);
    const changes = watched(changesFor(server, userB));
    const lost = new Set();
    changes.answerInstead(async (request) => {
      const name = `${request.table} ${request.key.id}`;
      if (request.action !== "add" || lost.has(name)) return null;
      lost.add(name);
      // The server takes it, and its answer never comes.
      await changesFor(server, userB)(request);
      return { ok: false, error: "offline" };
    });
    for (let run = 0; run < 6; run += 1) {
      assert.deepEqual(await pushChanges(database, changes.call, userB), { ok: false, error: "offline" });
    }
    assert.deepEqual(await syncAccount(database, { fetchPage: pagesFor(server, userB), sendChange: changes.call }, userB), { ok: true });
    assert.deepEqual(await countWaiting(database, userB), { waiting: 0, refused: 0 });
    for (const table of ["upkeep_items", "upkeep_item_animals", "sheep_washes", "upkeep_records"]) {
      const onServer = await serverRows(server, table);
      assert.equal(onServer.length, table === "sheep_washes" ? 2 : 1, table);
      assert.deepEqual(await phoneRows(database, table), onServer, table);
    }
    await server.close();
  });

  test("two people who take the same wash back, or the same sheep off a washing, took one decision", async () => {
    const { server, database, farmId } = await farmWithWorkers(userB);
    await addRow(database, "sheep", { id: ewe, farm_id: farmId, tag_number: "0231", sex: "female", status: "alive", created_at: madeAt });
    await washOffline(database, farmId, userB);
    const calls = { fetchPage: pagesFor(server, userB), sendChange: changesFor(server, userB) };
    assert.deepEqual(await syncAccount(database, calls, userB), { ok: true });

    for (const [table, id] of [
      ["sheep_washes", wash],
      ["upkeep_item_animals", pick],
    ]) {
      await done(await asUser(server, userA, () => server.query(`update public.${table} set deleted_at = now() where id = $1`, [id])));
      await changeRow(database, table, { id }, { deleted_at: "2026-12-16T08:00:00.000Z" });
      assert.deepEqual(await syncAccount(database, calls, userB), { ok: true });
      assert.deepEqual(await phoneRows(database, table), await serverRows(server, table), table);
    }
    assert.deepEqual(await countWaiting(database, userB), { waiting: 0, refused: 0 });
    await server.close();
  });

  test("a task that is done, and one done again by someone else, come back with their name", async () => {
    const { server, database, farmId } = await farmWithWorkers(userB);
    const calls = { fetchPage: pagesFor(server, userB), sendChange: changesFor(server, userB) };
    await addRow(database, "farm_tasks", row(farmId, task, { title: "Mend the fence", kind: "maintenance", due_on: "2026-12-15", completed_at: null }));
    await changeRow(database, "farm_tasks", { id: task }, { completed_at: madeAt });
    assert.deepEqual(await syncAccount(database, calls, userB), { ok: true });
    const who = async () => (await database.first("select completed_by from farm_tasks where id = ?", [task])).completed_by;
    assert.equal(await who(), userB);

    await done(await asUser(server, userA, () => server.query("update public.farm_tasks set completed_at = null where id = $1", [task])));
    await done(await asUser(server, userA, () => server.query("update public.farm_tasks set completed_at = now() where id = $1", [task])));
    assert.deepEqual(await syncAccount(database, calls, userB), { ok: true });
    assert.equal(await who(), userA);
    await server.close();
  });
});
