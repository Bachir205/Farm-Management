// Checks the washing of the sheep on a real SQLite (Node's own): which sheep a
// washing is for, which time a wash belongs to, when a washing is over and due
// again, what a person ticks, takes back and corrects, and the washes of one
// sheep. The last parts have a real Postgres in memory as the server, with an
// owner's phone and a worker's, one after the other and the other way round.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { asRole, asUser, userA, userB } from "../../../../supabase/tests/server-database.mjs";
import { claimFor } from "../../../lib/db/account.ts";
import { reviewConflict } from "../../../lib/sync/conflicts.ts";
import { countWaiting } from "../../../lib/sync/local-changes.ts";
import { syncAccount } from "../../../lib/sync/sync.ts";
import {
  addSheep,
  addUpkeepRecord,
  addWash,
  addWashing,
  changesFor,
  createFarm,
  done,
  join,
  newServer,
  openPhone,
  pagesFor,
  phoneRows,
  pickForWashing,
  serverRows,
  watched,
} from "../../../lib/sync/testing/phone-and-server.mjs";
import { correctSheep, createSheep, readFlock, recordLeaving } from "../../sheep/sheep-records.ts";
import {
  correctUpkeepItem,
  countRefusedUpkeep,
  createUpkeepItem,
  readUpkeepDone,
  readUpkeepDue,
  readUpkeepOverview,
  removeUpkeepItem,
  resumeUpkeepItem,
  stopUpkeepItem,
  undoUpkeepItemChange,
} from "./upkeep-records.ts";
import {
  closeWashed,
  correctTime,
  correctWash,
  countLeftOn,
  finishWashing,
  isOver,
  noteWash,
  readSheepWash,
  readSheepWashing,
  readWashing,
  readWashingBoard,
  readWashings,
  removeTime,
  removeWash,
  timeOf,
  undoWashChange,
  unwashSheep,
  washAllOn,
  washSheep,
} from "./washing-records.ts";

const awa = "aaaaaaaa-0000-4000-8000-000000000001";
const baobab = "11111111-0000-4000-8000-00000000000a";
const niayes = "22222222-0000-4000-8000-00000000000b";
const noon = "2026-12-13T12:00:00.000Z";
const today = "2026-12-15";

let made = 0;
const nextId = () => `3a5e0000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;
const insert = (database, table, row) => {
  const columns = Object.keys(row);
  return database.run(`insert into ${table} (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`, Object.values(row)).then(() => row.id);
};

// Awa's phone with her two farms, and at Baobab a flock of four: a ewe, one of
// an unknown age, a ram and a lamb. A ewe that was sold is no longer in it.
async function phoneWithFlock() {
  const database = await openPhone();
  await claimFor(database, awa);
  for (const id of [baobab, niayes]) {
    await insert(database, "farms", { id, name: `Farm ${id.slice(0, 1)}`, owner_id: awa, created_at: noon, updated_at: noon });
    await insert(database, "farm_members", { farm_id: id, user_id: awa, role: "owner", created_at: noon, updated_at: noon });
  }
  const animal = (tag, values = {}) =>
    insert(database, "sheep", {
      id: nextId(),
      farm_id: baobab,
      tag_number: tag,
      sex: "female",
      status: "alive",
      created_at: noon,
      updated_at: noon,
      ...values,
    });
  const flock = {
    ewe: await animal("0101", { name: "Awa", birth_date: "2024-07-08" }),
    old: await animal("0102"),
    ram: await animal("0201", { sex: "male", birth_date: "2023-01-20" }),
    lamb: await animal("0301", { birth_date: "2026-08-02" }),
  };
  const sold = await animal("0099", { status: "sold", sale_date: "2026-12-01" });
  await animal("0001", { farm_id: niayes });
  return { database, flock, sold, animal };
}

const washingFromServer = (database, values = {}) => {
  const group = values.flock_group ?? "all";
  return insert(database, "upkeep_items", {
    id: nextId(),
    farm_id: baobab,
    kind: "washing",
    name: group,
    species: "sheep",
    flock_group: group,
    every_days: 14,
    first_due_on: today,
    created_at: noon,
    updated_at: noon,
    ...values,
  });
};
let moments = 0;
// Moments one after the other, as rows are noted.
const nextMoment = () => new Date(Date.UTC(2026, 11, 15, 8, 0, (moments += 1))).toISOString();
const washFromServer = (database, sheepId, itemId, day, values = {}) =>
  insert(database, "sheep_washes", {
    id: nextId(),
    farm_id: baobab,
    sheep_id: sheepId,
    item_id: itemId,
    washed_on: day,
    created_at: nextMoment(),
    updated_at: noon,
    ...values,
  });
const overFromServer = (database, itemId, day, values = {}) =>
  insert(database, "upkeep_records", {
    id: nextId(),
    farm_id: baobab,
    item_id: itemId,
    kind: "done",
    done_on: day,
    created_at: nextMoment(),
    updated_at: noon,
    ...values,
  });

// Who holds the phone, on that day.
const handOn = (day = today, values = {}) => ({ farmId: baobab, userId: awa, today: day, newId: nextId, at: nextMoment(), ...values });
const ok = async (writing) => assert.deepEqual(await writing, { ok: true });

// A washing in a few words: "2 of 4, due 2026-12-15" and "over 2026-12-15, 4 of 4, due 2026-12-29".
const inWords = (washing) =>
  [washing.time === null ? "" : `over ${washing.time}`, `${washing.washed} of ${washing.total}`, washing.dueOn === null ? "never due" : `due ${washing.dueOn}`]
    .filter(Boolean)
    .join(", ");
const stands = async (database, itemId, day = today) => inWords(await readWashing(database, baobab, itemId, day));
const washedTags = async (database, itemId, day = today) =>
  (await readWashing(database, baobab, itemId, day)).list.filter((animal) => animal.wash).map((animal) => `${animal.tag} ${animal.wash.day}`);
const activeRows = async (database, table, where = "1") => (await database.first(`select count(*) as n from ${table} where deleted_at is null and ${where}`)).n;

describe("which time a wash is for", () => {
  test("the one that is under way as long as nothing is over, and that of its own day", () => {
    assert.equal(timeOf("2026-12-15", [], 14), null);
    assert.equal(timeOf("2026-12-11", ["2026-12-11"], 14), "2026-12-11");
  });

  test("after the last one, that one as long as it is nearer: a sheep was late", () => {
    assert.equal(timeOf("2026-12-12", ["2026-12-11"], 14), "2026-12-11");
    assert.equal(timeOf("2026-12-17", ["2026-12-11"], 14), "2026-12-11");
    assert.equal(timeOf("2026-12-18", ["2026-12-11"], 14), null, "half way it is for the next time");
    assert.equal(timeOf("2026-12-15", ["2026-12-14"], 1), null, "washed every day, each day is a time of its own");
    assert.equal(timeOf("2026-12-15", ["2026-12-14"], 2), null);
    assert.equal(timeOf("2026-12-15", ["2026-12-14"], 3), "2026-12-14");
  });

  test("between two of them, the nearer one by the days between two washings", () => {
    const over = ["2026-12-11", "2026-12-25"];
    assert.equal(timeOf("2026-12-13", over, 14), "2026-12-11");
    assert.equal(timeOf("2026-12-24", over, 14), "2026-12-25");
    assert.equal(timeOf("2026-11-30", over, 14), "2026-12-11", "before the first one");
    assert.equal(timeOf("2026-12-26", over, 14), "2026-12-25");
  });

  test("a washing to do once has one time", () => {
    assert.equal(timeOf("2026-12-11", [], null), null);
    assert.equal(timeOf("2027-03-01", ["2026-12-11"], null), "2026-12-11");
    assert.equal(timeOf("2026-12-01", ["2026-12-11"], null), "2026-12-11");
  });
});

describe("the sheep of a washing", () => {
  test("are those of its group that are in the flock on that day", async () => {
    const { database, flock, sold } = await phoneWithFlock();
    // One that the server refused as a new animal is not in the farm yet, and one entered by mistake never was.
    await insert(database, "sheep", {
      id: nextId(),
      farm_id: baobab,
      tag_number: "0101",
      sex: "female",
      status: "alive",
      created_at: noon,
      local_state: "refused",
    });
    await insert(database, "sheep", {
      id: nextId(),
      farm_id: baobab,
      tag_number: "0900",
      sex: "female",
      status: "alive",
      created_at: noon,
      updated_at: noon,
      deleted_at: noon,
    });
    const tagsOf = async (group) => {
      const washing = await washingFromServer(database, { flock_group: group });
      if (group === "picked") {
        for (const sheepId of [flock.ram, flock.ewe, flock.ewe, sold]) {
          await insert(database, "upkeep_item_animals", {
            id: nextId(),
            farm_id: baobab,
            item_id: washing,
            sheep_id: sheepId,
            created_at: noon,
            updated_at: noon,
          });
        }
        await insert(database, "upkeep_item_animals", {
          id: nextId(),
          farm_id: baobab,
          item_id: washing,
          sheep_id: flock.old,
          created_at: noon,
          updated_at: noon,
          deleted_at: noon,
        });
      }
      const entry = await readWashing(database, baobab, washing, today);
      assert.equal(entry.sheep, entry.list.length);
      return entry.list.map((animal) => animal.tag).join(" ");
    };
    assert.equal(await tagsOf("all"), "0101 0102 0201 0301");
    assert.equal(await tagsOf("ewes"), "0101 0102", "one of an unknown age is grown");
    assert.equal(await tagsOf("rams"), "0201");
    assert.equal(await tagsOf("lambs"), "0301");
    assert.equal(await tagsOf("picked"), "0101 0201", "each once, without the one that was sold and the one taken off");
  });

  test("change with the flock: a lamb is a ewe on its first birthday, and one that is sold leaves", async () => {
    const { database, flock } = await phoneWithFlock();
    await database.run("update sheep set birth_date = '2025-12-16' where id = ?", [flock.lamb]);
    const ewes = await washingFromServer(database, { flock_group: "ewes" });
    assert.equal(await stands(database, ewes, "2026-12-15"), "0 of 2, due 2026-12-15");
    assert.equal(await stands(database, ewes, "2026-12-16"), "0 of 3, due 2026-12-15");
    await ok(recordLeaving(database, baobab, flock.old, { kind: "sold", day: today }));
    assert.equal(await stands(database, ewes, "2026-12-16"), "0 of 2, due 2026-12-15");
  });

  test("a washing with no sheep left is never due", async () => {
    const { database, flock } = await phoneWithFlock();
    const rams = await washingFromServer(database, { flock_group: "rams", first_due_on: "2026-12-01" });
    assert.equal(await stands(database, rams), "0 of 1, due 2026-12-01");
    await ok(recordLeaving(database, baobab, flock.ram, { kind: "dead", day: today }));
    assert.equal(await stands(database, rams), "0 of 0, never due");
    assert.deepEqual((await readWashingBoard(database, baobab, today)).due, []);
    assert.deepEqual(await washAllOn(database, handOn(), rams, { day: today, notes: null }), { ok: false, error: "nobody" });
  });

  test("of another farm, or of one that was deleted, nothing is read", async () => {
    const { database } = await phoneWithFlock();
    const elsewhere = await washingFromServer(database, { farm_id: niayes });
    const deleted = await washingFromServer(database, { deleted_at: noon });
    assert.equal(await readWashing(database, baobab, elsewhere, today), null);
    assert.equal(await readWashing(database, baobab, deleted, today), null);
    assert.deepEqual(await readWashings(database, baobab, today), []);
  });
});

describe("the order of the washings", () => {
  test("is the same on every phone, also of two that say the same", async () => {
    const ids = [nextId(), nextId(), nextId()];
    const orders = [];
    for (const order of [ids, ids.toReversed()]) {
      const { database } = await phoneWithFlock();
      for (const id of order) await washingFromServer(database, { id });
      await database.run("update upkeep_items set stopped_on = ? where id in (?, ?)", [today, ids[0], ids[1]]);
      const { inUse, stopped } = await readUpkeepOverview(database, baobab, "washing", today);
      orders.push([(await readWashings(database, baobab, today)).map((washing) => washing.id), inUse.map((one) => one.id), stopped.map((one) => one.id)]);
    }
    assert.deepEqual(orders[0], orders[1]);
  });
});

describe("ticking the sheep of a washing", () => {
  test("one by one, each once, under the name of whoever holds the phone; with the last one it is over, and due again", async () => {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    assert.equal(await stands(database, washing), "0 of 4, due 2026-12-15");

    await ok(washSheep(database, handOn(), washing, [flock.ewe], today));
    await ok(washSheep(database, handOn(), washing, [flock.ewe, flock.ewe], today));
    assert.equal(await stands(database, washing), "1 of 4, due 2026-12-15");
    assert.deepEqual(await database.all("select sheep_id, item_id, washed_on, done_by, local_state from sheep_washes"), [
      { sheep_id: flock.ewe, item_id: washing, washed_on: today, done_by: awa, local_state: "pending" },
    ]);
    assert.equal(await activeRows(database, "upkeep_records"), 0);

    // The next day, the others.
    await ok(washSheep(database, handOn("2026-12-16"), washing, [flock.old, flock.ram, flock.lamb], "2026-12-16"));
    assert.equal(await stands(database, washing, "2026-12-16"), "over 2026-12-16, 4 of 4, due 2026-12-30");
    assert.deepEqual(await washedTags(database, washing, "2026-12-16"), ["0101 2026-12-15", "0102 2026-12-16", "0201 2026-12-16", "0301 2026-12-16"]);
    assert.deepEqual(await database.all("select done_on, kind, done_by from upkeep_records"), [{ done_on: "2026-12-16", kind: "done", done_by: awa }]);
    const [time] = (await readWashing(database, baobab, washing, "2026-12-16")).times;
    assert.deepEqual(time, { day: "2026-12-16", sheep: 4, people: [awa], notes: null });

    // For some days the page shows the last time, then the next one, with every sheep to wash.
    assert.equal(await stands(database, washing, "2026-12-22"), "over 2026-12-16, 4 of 4, due 2026-12-30");
    assert.equal(await stands(database, washing, "2026-12-23"), "0 of 4, due 2026-12-30");
    assert.equal(await stands(database, washing, "2027-01-02"), "0 of 4, due 2026-12-30");
  });

  test("a sheep that is late for it is ticked for the last time, whose day stays", async () => {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    await ok(washSheep(database, handOn(), washing, [flock.ewe, flock.old, flock.ram], today));
    await ok(finishWashing(database, handOn(), washing));
    assert.equal(await stands(database, washing), "over 2026-12-15, 3 of 4, due 2026-12-29");

    await ok(washSheep(database, handOn("2026-12-18"), washing, [flock.lamb], "2026-12-18"));
    assert.equal(await stands(database, washing, "2026-12-18"), "over 2026-12-15, 4 of 4, due 2026-12-29");
    assert.equal(await activeRows(database, "upkeep_records"), 1);
    // Eight days after, a tick is for the next time.
    await ok(washSheep(database, handOn("2026-12-23"), washing, [flock.lamb], "2026-12-23"));
    assert.equal(await stands(database, washing, "2026-12-23"), "1 of 4, due 2026-12-29");
  });

  test("washings that were left half done are to do again whole once the days between two have passed", async () => {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database, { first_due_on: "2026-12-01" });
    await ok(washSheep(database, handOn("2026-12-01"), washing, [flock.ewe, flock.ram], "2026-12-01"));
    assert.equal(await stands(database, washing, "2026-12-14"), "2 of 4, due 2026-12-01");
    assert.equal(await stands(database, washing, "2026-12-15"), "0 of 4, due 2026-12-01");
    await ok(washSheep(database, handOn(), washing, Object.values(flock), today));
    assert.equal(await stands(database, washing), "over 2026-12-15, 4 of 4, due 2026-12-29");
    // The washes of the 1st were washes all the same, and stay when those of today are taken back.
    await ok(unwashSheep(database, handOn(), washing, flock.ewe));
    assert.deepEqual(
      (await readSheepWashing(database, baobab, flock.ewe, today)).washes.map((wash) => wash.day),
      ["2026-12-01"],
    );
  });

  test("an animal that has left the flock is not washed, and nothing is written of the others", async () => {
    const { database, flock, sold } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    assert.deepEqual(await washSheep(database, handOn(), washing, [flock.ewe, sold], today), { ok: false, error: "notHere" });
    assert.equal(await activeRows(database, "sheep_washes"), 0);
  });

  test("nothing is written for someone who has left the farm, or on a phone that is no longer theirs", async () => {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    const notHere = { ok: false, error: "notHere" };
    const other = handOn(today, { userId: userB });
    assert.deepEqual(await washSheep(database, other, washing, [flock.ewe], today), notHere);
    await database.run("update farm_members set deleted_at = ? where farm_id = ?", [noon, baobab]);
    for (const writing of [
      washSheep(database, handOn(), washing, [flock.ewe], today),
      unwashSheep(database, handOn(), washing, flock.ewe),
      finishWashing(database, handOn(), washing),
      washAllOn(database, handOn(), washing, { day: today, notes: null }),
      noteWash(database, handOn(), flock.ewe, { day: today, notes: null }),
    ]) {
      assert.deepEqual(await writing, notHere);
    }
    assert.equal(await activeRows(database, "sheep_washes"), 0);
    await assert.rejects(washSheep(database, handOn(), washing, [flock.ewe], "2026-12-32"), /not a day of the calendar/);
  });
});

describe("taking a tick back", () => {
  test("where everyone was washed the washing is to do again, with that sheep left; ticked again it is over once more", async () => {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    await ok(washSheep(database, handOn(), washing, Object.values(flock), today));
    await ok(unwashSheep(database, handOn(), washing, flock.lamb));
    assert.equal(await stands(database, washing), "3 of 4, due 2026-12-15");
    assert.equal(await activeRows(database, "upkeep_records"), 0);

    await ok(washSheep(database, handOn("2026-12-16"), washing, [flock.lamb], "2026-12-16"));
    assert.equal(await stands(database, washing, "2026-12-16"), "over 2026-12-16, 4 of 4, due 2026-12-30");
    assert.equal(await activeRows(database, "upkeep_records"), 1);
    // One that was never washed has nothing to take back.
    await ok(unwashSheep(database, handOn("2026-12-16"), washing, flock.lamb));
    await ok(unwashSheep(database, handOn("2026-12-16"), washing, flock.lamb));
    assert.equal(await stands(database, washing, "2026-12-16"), "3 of 4, due 2026-12-15");
  });

  test("where the farm said that it was over without some, it stays over, as long as one was washed", async () => {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    await ok(washSheep(database, handOn(), washing, [flock.ewe, flock.ram], today));
    await ok(finishWashing(database, handOn(), washing));
    await ok(unwashSheep(database, handOn(), washing, flock.ram));
    assert.equal(await stands(database, washing), "over 2026-12-15, 1 of 4, due 2026-12-29");
    await ok(unwashSheep(database, handOn(), washing, flock.ewe));
    assert.equal(await stands(database, washing), "0 of 4, due 2026-12-15", "nobody was washed: it was not over");
  });

  test("where it was over without one who was washed since, it stays over when that is taken back", async () => {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    await ok(washSheep(database, handOn(), washing, [flock.ewe, flock.old, flock.ram], today));
    await ok(finishWashing(database, handOn(), washing));
    const next = "2026-12-16";
    for (const takeBack of [
      () => unwashSheep(database, handOn(next), washing, flock.lamb),
      // The same on her own page.
      async () => removeWash(database, handOn(next), (await readSheepWashing(database, baobab, flock.lamb, next)).last.id),
    ]) {
      await ok(noteWash(database, handOn(next), flock.lamb, { day: next, notes: null }));
      assert.equal(await stands(database, washing, next), "over 2026-12-15, 4 of 4, due 2026-12-29");
      await ok(takeBack());
      assert.equal(await stands(database, washing, next), "over 2026-12-15, 3 of 4, due 2026-12-29");
    }
    assert.equal(await activeRows(database, "upkeep_records"), 1);
  });

  test("it says who washed for the time that shows, each of them once", async () => {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    await washFromServer(database, flock.ewe, washing, "2026-12-14", { done_by: userB });
    await ok(washSheep(database, handOn(), washing, [flock.old, flock.ram], today));
    await washFromServer(database, flock.lamb, washing, today);
    assert.deepEqual((await readWashing(database, baobab, washing, today)).people, [userB, awa]);
    assert.deepEqual((await readWashings(database, baobab, "2026-12-23"))[0].people, [], "nobody has begun the next time");
  });

  test("a washing that nobody has begun cannot be over", async () => {
    const { database } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    assert.deepEqual(await finishWashing(database, handOn(), washing), { ok: false, error: "nobody" });
    assert.equal(await activeRows(database, "upkeep_records"), 0);
  });
});

describe("a washing of another day", () => {
  test("is of all the sheep that are left, and it is over", async () => {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database, { first_due_on: "2026-12-10" });
    await ok(washAllOn(database, handOn(), washing, { day: "2026-12-14", notes: "  With the hose  " }));
    assert.equal(await stands(database, washing), "over 2026-12-14, 4 of 4, due 2026-12-28");
    assert.deepEqual((await readWashing(database, baobab, washing, today)).times, [{ day: "2026-12-14", sheep: 4, people: [awa], notes: "With the hose" }]);

    // Some were ticked today already: the others were washed yesterday.
    const ewes = await washingFromServer(database, { flock_group: "ewes" });
    await ok(washSheep(database, handOn(), ewes, [flock.ewe], today));
    await ok(washAllOn(database, handOn(), ewes, { day: "2026-12-14", notes: null }));
    assert.deepEqual(await washedTags(database, ewes), ["0101 2026-12-15", "0102 2026-12-14"]);
    assert.equal(await stands(database, ewes), "over 2026-12-15, 2 of 2, due 2026-12-29");
  });

  test("one that was forgotten between two others is a time of its own, and the last one still counts", async () => {
    const { database } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    await ok(washAllOn(database, handOn("2026-12-01"), washing, { day: "2026-12-01", notes: null }));
    await ok(washAllOn(database, handOn(), washing, { day: today, notes: null }));
    await ok(washAllOn(database, handOn(), washing, { day: "2026-12-05", notes: null }));
    const entry = await readWashing(database, baobab, washing, today);
    assert.deepEqual(
      entry.times.map((time) => [time.day, time.sheep]),
      [
        [today, 4],
        ["2026-12-05", 4],
        ["2026-12-01", 4],
      ],
    );
    assert.equal(inWords(entry), "over 2026-12-15, 4 of 4, due 2026-12-29");
    // The same day once more adds nothing.
    const before = await activeRows(database, "sheep_washes");
    await ok(washAllOn(database, handOn(), washing, { day: "2026-12-05", notes: null }));
    assert.equal(await activeRows(database, "sheep_washes"), before);
    assert.equal(await activeRows(database, "upkeep_records"), 3);
  });

  test("says beforehand for how many sheep it would be noted, and then it is for these", async () => {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    const left = (day) => countLeftOn(database, baobab, washing, day, today);
    assert.equal(await left("2026-12-14"), 4);
    await ok(washSheep(database, handOn(), washing, [flock.ewe], today));
    assert.equal(await left("2026-12-14"), 3, "one of them is ticked already");
    await ok(finishWashing(database, handOn(), washing));
    // It is over without three of them, who were washed that day after all.
    assert.equal(await left(today), 3);
    assert.equal(await left("2026-12-02"), 4, "a time of its own, for all of them");

    // Of these three, two were washed the day before: the last one alone is left.
    await washFromServer(database, flock.old, washing, "2026-12-14");
    await washFromServer(database, flock.ram, washing, "2026-12-14");
    assert.equal(await left(today), 1);
    await ok(washAllOn(database, handOn(), washing, { day: today, notes: null }));
    assert.deepEqual(await washedTags(database, washing), ["0101 2026-12-15", "0102 2026-12-14", "0201 2026-12-14", "0301 2026-12-15"]);
    assert.equal(await activeRows(database, "sheep_washes"), 4, "nobody is washed twice for one time");
    assert.equal(await activeRows(database, "upkeep_records"), 1);
    assert.equal(await left(today), 0);
    assert.equal(await countLeftOn(database, niayes, washing, today, today), 0, "nothing of another farm");
  });

  test("its day is corrected with the sheep of that day, and what was said of it", async () => {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    await ok(washSheep(database, handOn("2026-12-14"), washing, [flock.ewe], "2026-12-14"));
    await ok(washAllOn(database, handOn(), washing, { day: today, notes: null }));
    const opened = { day: today, notes: null };
    await ok(correctTime(database, handOn(), washing, { day: "2026-12-13", notes: "At the river", opened }));
    assert.deepEqual(await washedTags(database, washing), ["0101 2026-12-14", "0102 2026-12-13", "0201 2026-12-13", "0301 2026-12-13"]);
    const [time] = (await readWashing(database, baobab, washing, today)).times;
    assert.deepEqual([time.day, time.sheep, time.notes], ["2026-12-13", 4, "At the river"]);
    assert.deepEqual(await correctTime(database, handOn(), washing, { day: "2026-12-12", notes: null, opened }), { ok: false, error: "changed" });
  });

  test("one noted by mistake goes with its washes, and the time before it is the last again", async () => {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    await ok(washAllOn(database, handOn("2026-12-01"), washing, { day: "2026-12-01", notes: null }));
    await ok(washAllOn(database, handOn(), washing, { day: today, notes: null }));
    await ok(washSheep(database, handOn("2026-12-16"), washing, [], "2026-12-16"));
    await ok(removeTime(database, handOn(), washing, today));
    assert.equal(await stands(database, washing), "0 of 4, due 2026-12-15");
    assert.equal((await readSheepWashing(database, baobab, flock.ram, today)).last.day, "2026-12-01");
    assert.deepEqual(await removeTime(database, handOn(), washing, today), { ok: false, error: "notHere" });
  });
});

describe("a washing to do once", () => {
  test("is due on its day until it is over, and never again", async () => {
    const { database, flock } = await phoneWithFlock();
    const once = await washingFromServer(database, { every_days: null, first_due_on: "2026-12-10" });
    assert.equal(await stands(database, once), "0 of 4, due 2026-12-10");
    await ok(washSheep(database, handOn("2026-12-10"), once, [flock.ewe], "2026-12-10"));
    assert.equal(await stands(database, once, "2027-02-01"), "1 of 4, due 2026-12-10", "what was washed for it does not age");
    assert.equal(isOver((await readWashings(database, baobab, today))[0]), false);
    await ok(washSheep(database, handOn(), once, [flock.old, flock.ram, flock.lamb], today));
    assert.equal(await stands(database, once), "over 2026-12-15, 4 of 4, never due");
    assert.equal(isOver((await readWashings(database, baobab, today))[0]), true);
    assert.deepEqual((await readWashingBoard(database, baobab, "2027-06-01")).due, []);
  });

  test("once it is over its page has those that were washed, sold since or not, and none that came later", async () => {
    const { database, flock, animal } = await phoneWithFlock();
    const once = await washingFromServer(database, { every_days: null });
    await ok(washSheep(database, handOn(), once, [flock.ewe, flock.ram], today));
    await ok(finishWashing(database, handOn(), once));
    await animal("0400");
    await ok(recordLeaving(database, baobab, flock.ram, { kind: "sold", day: "2026-12-20" }));
    assert.equal(await stands(database, once, "2026-12-21"), "over 2026-12-15, 2 of 2, never due");
    assert.deepEqual(await washedTags(database, once, "2026-12-21"), ["0101 2026-12-15", "0201 2026-12-15"]);
  });
});

describe("a washing that is over although nobody said so", () => {
  test("when the last sheep that was left is sold, it counts as over at once, and is written down with the next sync", async () => {
    const { database, flock, animal } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    await ok(washSheep(database, handOn(), washing, [flock.ewe, flock.old, flock.ram], today));
    await ok(recordLeaving(database, baobab, flock.lamb, { kind: "sold", day: "2026-12-16" }));
    assert.equal(await stands(database, washing, "2026-12-16"), "over 2026-12-15, 3 of 3, due 2026-12-29");
    assert.equal(await activeRows(database, "upkeep_records"), 0);

    const { farmId: _farmId, ...hand } = handOn("2026-12-16");
    assert.equal(await closeWashed(database, hand), true);
    assert.equal(await closeWashed(database, hand), false, "once");
    // A lamb that is born since is for the next time: the last one stays over.
    await animal("0302", { birth_date: "2026-12-16" });
    assert.equal(await stands(database, washing, "2026-12-16"), "over 2026-12-15, 3 of 4, due 2026-12-29");
    assert.equal(await stands(database, washing, "2026-12-23"), "0 of 4, due 2026-12-29");
  });

  test("nothing is written for a washing that is stopped, not begun, or of a farm that was left", async () => {
    const { database, flock } = await phoneWithFlock();
    const stopped = await washingFromServer(database, { stopped_on: today });
    for (const id of Object.values(flock)) await washFromServer(database, id, stopped, today);
    await washingFromServer(database, { flock_group: "rams" });
    const { farmId: _farmId, ...hand } = handOn();
    assert.equal(await closeWashed(database, hand), false);
    assert.equal(await closeWashed(database, { ...hand, userId: userB }), false);
    await database.run("update upkeep_items set stopped_on = null where id = ?", [stopped]);
    await database.run("update farm_members set deleted_at = ? where farm_id = ?", [noon, baobab]);
    assert.equal(await closeWashed(database, hand), false);
    assert.equal(await activeRows(database, "upkeep_records"), 0);
  });
});

describe("a farm that has washed for years", () => {
  // The same numbers at each run.
  const chanceFrom = (start) => {
    let seed = start;
    return (below) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * below);
    };
  };
  const away = (days, from = today) => new Date(Date.parse(`${from}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  // The same phone, with how many washes are taken from it.
  const counting = (database) => {
    const tally = { washes: 0 };
    const counted = (calls) => ({
      ...calls,
      async all(sql, values) {
        const rows = await calls.all(sql, values);
        if (/from sheep_washes/.test(sql)) tally.washes += rows.length;
        return rows;
      },
    });
    const inOneTransaction = (work) => database.inOneTransaction((transaction) => work(counted(transaction)));
    return { tally, from: { ...counted(database), inOneTransaction } };
  };

  test("reads what its lists need, and they say what the whole history says", async () => {
    const { database, flock } = await phoneWithFlock();
    const pick = chanceFrom(7);
    const herd = Object.values(flock);
    for (let round = 0; round < 40; round += 1) {
      const every = [1, 2, 3, 7, 14, null][pick(6)];
      const washing = await washingFromServer(database, { every_days: every, first_due_on: away(-400) });
      // Times that were early or late, said twice, without some of the sheep, or half done and given up.
      let day = away(-pick(6));
      for (let time = 0; time < (every === null ? 2 : 45); time += 1) {
        for (const sheepId of herd) {
          if (pick(8) > 0) await washFromServer(database, sheepId, washing, away(-pick(3), day), { done_by: [awa, userB, null][pick(3)] });
          if (pick(12) === 0) await washFromServer(database, sheepId, washing, away(-pick(3), day));
        }
        if (pick(10) > 0) await overFromServer(database, washing, day);
        if (pick(6) === 0) await overFromServer(database, washing, away(pick(4), day));
        day = away(-Math.max(1, (every ?? 3) + pick(5) - 2), day);
      }
      const whole = await readWashing(database, baobab, washing, today);
      const { times, ...entry } = whole;
      assert.deepEqual(await readWashing(database, baobab, washing, today, { withTimes: false }), { ...entry, times: [] }, `round ${round}`);
      const { list: _list, picked: _picked, refusedTimes: _refused, ...inTheList } = entry;
      assert.deepEqual(await readWashings(database, baobab, today), [inTheList], `round ${round}`);
      const { done: lately } = await readWashingBoard(database, baobab, today);
      const isWritten = (day) => times.some((time) => time.day === day);
      assert.deepEqual(
        lately.filter((over) => isWritten(over.day)).map((over) => [over.day, over.washed, over.people]),
        times
          .filter((time) => time.day >= away(-14))
          .map((time) => [time.day, time.sheep, time.people])
          .reverse(),
        `round ${round}`,
      );
      // One that ended without a word yet is among what was done, and is not in the history.
      assert.ok(
        lately.every((over) => isWritten(over.day) || over.day === entry.lastDoneOn),
        `round ${round}`,
      );
      await database.run("update upkeep_items set deleted_at = ? where id = ?", [noon, washing]);
    }
  });

  test("a tick, a list or the page of a sheep does not read all of it", async () => {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    const herd = Object.values(flock);
    for (let time = 1; time <= 60; time += 1) {
      for (const sheepId of herd) await washFromServer(database, sheepId, washing, away(-14 * time));
      await overFromServer(database, washing, away(-14 * time));
    }
    const someTimes = 5 * herd.length;
    for (const [name, work, most] of [
      ["the lists", (from) => readWashings(from, baobab, today), someTimes],
      ["the tasks", (from) => readWashingBoard(from, baobab, today), someTimes],
      ["its page", (from) => readWashing(from, baobab, washing, today, { withTimes: false }), someTimes],
      // With every wash of her own.
      ["the page of a sheep", (from) => readSheepWashing(from, baobab, flock.ewe, today), someTimes + 60],
      // Once before the tick, and once to see whether anybody is left.
      ["a tick", (from) => ok(washSheep(from, handOn(), washing, [flock.ewe], today)), 2 * someTimes],
    ]) {
      const { tally, from } = counting(database);
      await work(from);
      assert.ok(tally.washes > 0 && tally.washes <= most, `${name} read ${tally.washes} washes, and may read ${most}`);
    }
    assert.equal((await readWashing(database, baobab, washing, today)).times.length, 20, "its history has the last times");
  });
});

describe("a washing that two people said was over, on two days", () => {
  // Three washed on the 15th, when one of them says that it is over; the last one on the 16th.
  async function saidTwice() {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    for (const id of [flock.ewe, flock.old, flock.ram]) await washFromServer(database, id, washing, today, { done_by: awa });
    await overFromServer(database, washing, today, { notes: "Without the lamb" });
    await washFromServer(database, flock.lamb, washing, "2026-12-16", { done_by: userB });
    await overFromServer(database, washing, "2026-12-16");
    return { database, flock, washing, hand: handOn("2026-12-16") };
  }
  const timesIn = async (database, washing, day = "2026-12-16") =>
    (await readWashing(database, baobab, washing, day)).times.map((time) => `${time.day}: ${time.sheep}, ${time.notes}`);

  test("is one washing, that was over on the last of them", async () => {
    const { database, washing } = await saidTwice();
    assert.equal(await stands(database, washing, "2026-12-16"), "over 2026-12-16, 4 of 4, due 2026-12-30");
    assert.deepEqual(await timesIn(database, washing), ["2026-12-16: 4, Without the lamb"]);
    assert.deepEqual(
      (await readWashingBoard(database, baobab, "2026-12-16")).done.map((over) => [over.day, over.washed, over.people]),
      [["2026-12-16", 4, [awa, userB]]],
    );
  });

  test("the last tick taken back takes the word that came with it, and leaves the one that was said without her", async () => {
    const { database, flock, washing, hand } = await saidTwice();
    await ok(unwashSheep(database, hand, washing, flock.lamb));
    assert.equal(await stands(database, washing, "2026-12-16"), "over 2026-12-15, 3 of 4, due 2026-12-29");
    assert.deepEqual(await timesIn(database, washing), ["2026-12-15: 3, Without the lamb"]);
    assert.equal(await activeRows(database, "upkeep_records"), 1);
  });

  test("a tick from before both words takes both with it", async () => {
    const { database, flock, washing, hand } = await saidTwice();
    await ok(unwashSheep(database, hand, washing, flock.ewe));
    assert.equal(await stands(database, washing, "2026-12-16"), "3 of 4, due 2026-12-15");
    assert.equal(await activeRows(database, "upkeep_records"), 0);
  });

  test("its day is corrected as one, and it is removed as one", async () => {
    const { database, washing, hand } = await saidTwice();
    await ok(correctTime(database, hand, washing, { day: "2026-12-14", notes: null, opened: { day: "2026-12-16", notes: "Without the lamb" } }));
    assert.deepEqual(await timesIn(database, washing), ["2026-12-14: 4, null"]);
    assert.deepEqual(await washedTags(database, washing, "2026-12-16"), ["0101 2026-12-15", "0102 2026-12-15", "0201 2026-12-15", "0301 2026-12-14"]);
    await ok(removeTime(database, hand, washing, "2026-12-14"));
    assert.equal(await stands(database, washing, "2026-12-16"), "0 of 4, due 2026-12-15");
    assert.equal(await activeRows(database, "sheep_washes"), 0);
  });

  test("so is one of which some sheep were washed twice and others were not", async () => {
    const { database, flock, washing } = await saidTwice();
    await washFromServer(database, flock.ram, washing, "2026-12-16");
    assert.equal(await stands(database, washing, "2026-12-16"), "over 2026-12-16, 4 of 4, due 2026-12-30");
    // Once the two others are washed again as well, the flock was washed twice.
    for (const id of [flock.ewe, flock.old]) await washFromServer(database, id, washing, "2026-12-16");
    assert.deepEqual(await timesIn(database, washing), ["2026-12-16: 4, null", "2026-12-15: 3, Without the lamb"]);
  });

  test("a word from an earlier version of the app, which ticks no sheep, is one of the same washing", async () => {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    for (const id of Object.values(flock)) await washFromServer(database, id, washing, today);
    await overFromServer(database, washing, today);
    await overFromServer(database, washing, "2026-12-16");
    assert.equal(await stands(database, washing, "2026-12-16"), "over 2026-12-16, 4 of 4, due 2026-12-30");
  });

  test("a washing to do once is over once, however far apart the two days are", async () => {
    const { database, flock } = await phoneWithFlock();
    const once = await washingFromServer(database, { every_days: null });
    for (const id of [flock.ewe, flock.old, flock.ram]) await washFromServer(database, id, once, today);
    await overFromServer(database, once, today);
    await washFromServer(database, flock.lamb, once, "2026-12-30");
    await overFromServer(database, once, "2026-12-30");
    assert.equal(await stands(database, once, "2026-12-30"), "over 2026-12-30, 4 of 4, never due");
    assert.deepEqual(await timesIn(database, once, "2026-12-30"), ["2026-12-30: 4, null"]);
  });
});

describe("the washes of one sheep", () => {
  const readOf = (database, sheepId, day = today) => readSheepWashing(database, baobab, sheepId, day);

  test("never washed, she has the day of the next washing she is part of, if there is one", async () => {
    const { database, flock } = await phoneWithFlock();
    assert.deepEqual(await readOf(database, flock.ewe), { washes: [], last: null, next: null });
    await washingFromServer(database, { flock_group: "ewes", first_due_on: "2026-12-20" });
    assert.deepEqual((await readOf(database, flock.ewe)).next, { day: "2026-12-20", daysLeft: 5, everyDays: 14 });
    assert.equal((await readOf(database, flock.ram)).next, null);
    await washingFromServer(database, { every_days: null, first_due_on: "2026-12-12" });
    assert.deepEqual((await readOf(database, flock.ewe)).next, { day: "2026-12-12", daysLeft: -3, everyDays: null }, "the soonest of two");
  });

  test("washed by herself between two washings: her last wash moves, the day of the group does not", async () => {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    await ok(washAllOn(database, handOn(), washing, { day: today, notes: null }));
    await ok(noteWash(database, handOn("2026-12-20"), flock.ewe, { day: "2026-12-20", notes: "Muddy" }));
    const { washes, last, next } = await readOf(database, flock.ewe, "2026-12-20");
    assert.deepEqual([last.day, last.by, last.notes], ["2026-12-20", awa, "Muddy"]);
    assert.deepEqual(
      washes.map((wash) => wash.day),
      ["2026-12-20", today],
    );
    assert.deepEqual(next, { day: "2026-12-29", daysLeft: 9, everyDays: 14 });
    assert.equal((await database.first("select item_id from sheep_washes where washed_on = '2026-12-20'")).item_id, null);
    assert.equal(await stands(database, washing, "2026-12-29"), "0 of 4, due 2026-12-29", "she is washed again with the group");

    // A few days before the next one it is the same: that one has not begun.
    await ok(noteWash(database, handOn("2026-12-26"), flock.ewe, { day: "2026-12-26", notes: null }));
    assert.equal((await database.first("select item_id from sheep_washes where washed_on = '2026-12-26'")).item_id, null);
    assert.equal(await stands(database, washing, "2026-12-26"), "0 of 4, due 2026-12-29");
    assert.deepEqual((await readOf(database, flock.ewe, "2026-12-26")).next, { day: "2026-12-29", daysLeft: 3, everyDays: 14 });
  });

  test("washed on the day her group is due, or while it is under way, she is ticked there too", async () => {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    await ok(noteWash(database, handOn(), flock.ewe, { day: today, notes: null }));
    assert.equal(await stands(database, washing), "1 of 4, due 2026-12-15");
    assert.deepEqual((await readOf(database, flock.ewe)).next, { day: "2026-12-29", daysLeft: 14, everyDays: 14 }, "her next time, while others are left");
    assert.deepEqual((await readOf(database, flock.ram)).next, { day: today, daysLeft: 0, everyDays: 14 });
    // The last ones of the group, each on their own page.
    for (const sheepId of [flock.old, flock.ram, flock.lamb]) await ok(noteWash(database, handOn(), sheepId, { day: today, notes: null }));
    assert.equal(await stands(database, washing), "over 2026-12-15, 4 of 4, due 2026-12-29");

    // Begun before its day, it is under way.
    await ok(washSheep(database, handOn("2026-12-27"), washing, [flock.ram], "2026-12-27"));
    await ok(noteWash(database, handOn("2026-12-27"), flock.ewe, { day: "2026-12-27", notes: null }));
    assert.equal(await stands(database, washing, "2026-12-27"), "2 of 4, due 2026-12-29");
  });

  test("late for a washing that was over without her, she is ticked for that one", async () => {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    await ok(washSheep(database, handOn(), washing, [flock.old, flock.ram, flock.lamb], today));
    await ok(finishWashing(database, handOn(), washing));
    await ok(noteWash(database, handOn("2026-12-17"), flock.ewe, { day: "2026-12-17", notes: null }));
    assert.equal(await stands(database, washing, "2026-12-17"), "over 2026-12-15, 4 of 4, due 2026-12-29");
  });

  test("two notes of one day are one wash; a second press adds nothing", async () => {
    const { database, flock } = await phoneWithFlock();
    await washFromServer(database, flock.ewe, null, today, { done_by: userB });
    await washFromServer(database, flock.ewe, null, today, { done_by: awa });
    await ok(noteWash(database, handOn(), flock.ewe, { day: today, notes: null }));
    const { washes, last } = await readOf(database, flock.ewe);
    assert.equal(washes.length, 1);
    assert.equal(last.by, awa, "whoever noted it last");
    assert.equal(await activeRows(database, "sheep_washes"), 2);
  });

  test("taken back, the wash before it is the last again; it goes with every note of that day", async () => {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database, { flock_group: "ewes" });
    await washFromServer(database, flock.ewe, null, "2026-12-01", { done_by: userB });
    await washFromServer(database, flock.ewe, null, today);
    await ok(washSheep(database, handOn(), washing, [flock.ewe, flock.old], today));
    assert.equal(await stands(database, washing), "over 2026-12-15, 2 of 2, due 2026-12-29");
    await ok(removeWash(database, handOn(), (await readOf(database, flock.ewe)).last.id));
    assert.deepEqual([(await readOf(database, flock.ewe)).last.day, (await readOf(database, flock.ewe)).last.by], ["2026-12-01", userB]);
    assert.equal(await stands(database, washing), "1 of 2, due 2026-12-15", "she is to wash with her group again");
  });

  test("its day is corrected, and the washing that was over with it alone follows", async () => {
    const { database, flock } = await phoneWithFlock();
    const rams = await washingFromServer(database, { flock_group: "rams" });
    const everyone = await washingFromServer(database);
    await ok(washSheep(database, handOn(), rams, [flock.ram], today));
    await ok(washSheep(database, handOn(), everyone, Object.values(flock), today));
    const { last } = await readOf(database, flock.ram);
    const opened = { day: today, notes: null };
    await ok(correctWash(database, handOn(), last.id, { day: "2026-12-14", notes: "In the evening", opened }));
    const now = await readOf(database, flock.ram);
    assert.equal(now.washes.length, 1, "both notes of that day have moved");
    assert.deepEqual([now.last.day, now.last.notes], ["2026-12-14", "In the evening"]);
    assert.equal(await stands(database, rams), "over 2026-12-14, 1 of 1, due 2026-12-28");
    assert.equal(await stands(database, everyone), "over 2026-12-15, 4 of 4, due 2026-12-29", "the others were washed on that day");
    assert.deepEqual(await correctWash(database, handOn(), last.id, { day: "2026-12-10", notes: null, opened }), { ok: false, error: "changed" });
    assert.deepEqual(await readSheepWash(database, baobab, last.id), {
      id: last.id,
      day: "2026-12-14",
      by: awa,
      notes: "In the evening",
      refused: null,
      sheepId: flock.ram,
    });
    assert.equal(await readSheepWash(database, niayes, last.id), null);
  });

  test("a sheep that was sold keeps her washes, and has no next one", async () => {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    await ok(washAllOn(database, handOn(), washing, { day: today, notes: null }));
    await ok(recordLeaving(database, baobab, flock.ewe, { kind: "sold", day: today }));
    const { last, next } = await readOf(database, flock.ewe);
    assert.deepEqual([last.day, next], [today, null]);
    assert.deepEqual(await noteWash(database, handOn("2026-12-16"), flock.ewe, { day: "2026-12-16", notes: null }), { ok: false, error: "notHere" });
  });
});

describe("entering, correcting and stopping a washing", () => {
  const values = { name: "", species: "sheep", flockGroup: "all", everyDays: 14, firstDueOn: today, notes: null };
  const enter = (database, typed = {}, picks) =>
    createUpkeepItem(database, { ...values, ...typed, id: nextId(), farmId: baobab, userId: awa, kind: "washing", at: noon, ...(picks ? { picks } : {}) });
  const only = async (database) => (await readWashings(database, baobab, today))[0];

  test("without a name it is called by its sheep, and follows them; with one it keeps it", async () => {
    const { database } = await phoneWithFlock();
    await ok(enter(database));
    const washing = await only(database);
    assert.deepEqual([washing.ownName, washing.flockGroup, washing.name], [null, "all", "all"]);
    await ok(correctUpkeepItem(database, baobab, washing.id, { ...values, flockGroup: "ewes" }));
    assert.deepEqual([(await only(database)).ownName, (await only(database)).name], [null, "ewes"]);
    await ok(correctUpkeepItem(database, baobab, washing.id, { ...values, name: " Before the feast ", flockGroup: "ewes" }));
    await ok(correctUpkeepItem(database, baobab, washing.id, { ...values, name: "Before the feast", flockGroup: "rams" }));
    assert.deepEqual([(await only(database)).ownName, (await only(database)).flockGroup], ["Before the feast", "rams"]);
  });

  test("the sheep that are picked are written with it, and corrected one by one", async () => {
    const { database, flock } = await phoneWithFlock();
    await ok(
      enter(database, { flockGroup: "picked", everyDays: null }, [
        { id: nextId(), sheepId: flock.ewe },
        { id: nextId(), sheepId: flock.ram },
      ]),
    );
    const { id } = await only(database);
    const entry = () => readWashing(database, baobab, id, today);
    assert.deepEqual((await entry()).picked.sort(), [flock.ewe, flock.ram].sort());
    const typed = { ...values, flockGroup: "picked", everyDays: null };
    const picks = { added: [{ id: nextId(), sheepId: flock.lamb }], removed: [flock.ram], at: noon };
    await ok(correctUpkeepItem(database, baobab, id, { ...typed, opened: typed, picks }));
    assert.deepEqual(
      (await entry()).list.map((animal) => animal.tag),
      ["0101", "0301"],
    );
    // Picked once more, she is there once.
    await ok(correctUpkeepItem(database, baobab, id, { ...typed, picks: { added: [{ id: nextId(), sheepId: flock.lamb }], removed: [] } }));
    assert.equal(await activeRows(database, "upkeep_item_animals"), 2);
  });

  test("what the form checks first is never written", async () => {
    const { database, flock } = await phoneWithFlock();
    await assert.rejects(enter(database, { flockGroup: null }), /which sheep/);
    await assert.rejects(enter(database, { species: null }), /which sheep/);
    await assert.rejects(enter(database, { flockGroup: "picked" }), /picked/);
    await assert.rejects(enter(database, {}, [{ id: nextId(), sheepId: flock.ewe }]), /picked/);
    await assert.rejects(enter(database, { everyDays: 0 }), /due again/);
    await assert.rejects(enter(database, { name: "x".repeat(61) }), /name/);
    await assert.rejects(
      createUpkeepItem(database, { ...values, id: nextId(), farmId: baobab, userId: awa, kind: "cleaning", name: "Shelter A" }),
      /which sheep/,
      "a cleaning of a place has no sheep",
    );
    assert.deepEqual(await readWashings(database, baobab, today), []);
  });

  test("stopped, nobody is reminded of it, and its sheep have no next wash; taken back, it is due as before", async () => {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    await ok(stopUpkeepItem(database, baobab, washing, today));
    assert.deepEqual((await readWashingBoard(database, baobab, today)).due, []);
    assert.equal((await readSheepWashing(database, baobab, flock.ewe, today)).next, null);
    await ok(resumeUpkeepItem(database, baobab, washing));
    assert.equal((await readWashingBoard(database, baobab, today)).due.length, 1);
  });

  test("deleted, it is gone with its times, and the sheep that were washed stay washed", async () => {
    const { database, flock } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    await ok(washAllOn(database, handOn(), washing, { day: today, notes: null }));
    await ok(removeUpkeepItem(database, baobab, washing));
    assert.deepEqual(await readWashings(database, baobab, today), []);
    assert.deepEqual((await readWashingBoard(database, baobab, today)).done, []);
    const { last } = await readSheepWashing(database, baobab, flock.ewe, today);
    assert.equal(last.day, today);
    // Her wash can still be corrected and removed, on her page.
    await ok(correctWash(database, handOn(), last.id, { day: "2026-12-14", notes: null, opened: { day: today, notes: null } }));
    await ok(removeWash(database, handOn(), last.id));
    assert.equal((await readSheepWashing(database, baobab, flock.ewe, today)).last, null);
  });

  test("the lists of the places, and what is done of them, have no washing among them", async () => {
    const { database } = await phoneWithFlock();
    const washing = await washingFromServer(database);
    await ok(washAllOn(database, handOn(), washing, { day: today, notes: null }));
    for (const kind of ["cleaning", "equipment", "supply"]) {
      assert.deepEqual(await readUpkeepOverview(database, baobab, kind, today), { inUse: [], stopped: [] });
    }
    assert.deepEqual(await readUpkeepDue(database, baobab, today), []);
    assert.deepEqual(await readUpkeepDone(database, baobab, today), []);
  });
});

describe("what the Tasks tab takes from the washings", () => {
  test("those that are due, with how far they are, and those that were over in the last weeks, with who washed", async () => {
    const { database, flock } = await phoneWithFlock();
    const everyone = await washingFromServer(database, { first_due_on: "2026-12-12" });
    const rams = await washingFromServer(database, { flock_group: "rams", name: "Before the show", every_days: null, first_due_on: "2026-12-20" });
    await washFromServer(database, flock.old, everyone, "2026-12-14", { done_by: userB });
    await ok(washSheep(database, handOn(), everyone, [flock.ewe], today));
    const board = await readWashingBoard(database, baobab, today);
    assert.deepEqual(board.due, [
      { ownName: null, sheep: 4, group: "all", itemId: everyone, everyDays: 14, washed: 2, total: 4, doneToday: false, day: "2026-12-12" },
      { ownName: "Before the show", sheep: 1, group: "rams", itemId: rams, everyDays: null, washed: 0, total: 1, doneToday: false, day: "2026-12-20" },
    ]);
    assert.deepEqual(board.done, []);

    await ok(washSheep(database, handOn(), everyone, [flock.ram, flock.lamb], today));
    await overFromServer(database, everyone, "2026-11-30");
    await overFromServer(database, everyone, "2026-12-01");
    const later = await readWashingBoard(database, baobab, today);
    assert.deepEqual(
      later.due.map((due) => [due.itemId, due.day, due.washed, due.doneToday]),
      [
        [everyone, "2026-12-29", 0, true],
        [rams, "2026-12-20", 0, false],
      ],
    );
    assert.deepEqual(
      later.done.map((over) => [over.day, over.washed, over.people]),
      [
        ["2026-12-01", 0, []],
        [today, 4, [userB, awa]],
      ],
    );
  });
});

// --- Two phones ----------------------------------------------------------------------------------

// A farm of userA with Moussa (userB) as a worker, a flock of four, and both phones up to date.
async function twoPhones() {
  const server = await newServer();
  const farmId = await createFarm(server, userA, "Baobab Farm");
  await join(server, userA, farmId, userB, "Moussa");
  const flock = {};
  for (const [name, values] of Object.entries({
    ewe: { tag_number: "0101" },
    old: { tag_number: "0102" },
    ram: { tag_number: "0201", sex: "male" },
    lamb: { tag_number: "0301", birth_date: "2026-08-02" },
  })) {
    flock[name] = await addSheep(server, userA, farmId, values);
  }
  const phone = async (userId) => {
    const database = await openPhone();
    const changes = watched(changesFor(server, userId));
    const sync = async (day = today) => {
      const answer = await syncAccount(database, { fetchPage: pagesFor(server, userId), sendChange: changes.call }, userId);
      // As the app does after each sync that went through (see sync-context.tsx).
      if (answer.ok) await closeWashed(database, { userId, today: day, newId: nextId, at: nextMoment() });
      return answer;
    };
    const hand = (day = today) => ({ farmId, userId, today: day, newId: nextId, at: nextMoment() });
    return { database, userId, changes, sync, hand };
  };
  const owner = await phone(userA);
  const worker = await phone(userB);
  const everyone = [owner, worker];
  const syncAll = async (phones = everyone, day = today) => {
    for (let round = 0; round < 3; round += 1) {
      for (const one of phones) assert.deepEqual(await one.sync(day), { ok: true });
    }
  };
  // Both phones and the server have the same rows, nothing waits and nothing was refused.
  const agree = async (washing, words, day = today) => {
    for (const one of everyone) {
      for (const table of ["upkeep_items", "upkeep_item_animals", "sheep_washes", "upkeep_records"]) {
        assert.deepEqual(await phoneRows(one.database, table), await serverRows(server, table), table);
      }
      assert.deepEqual(await countWaiting(one.database, one.userId), { waiting: 0, refused: 0 });
      if (washing) assert.equal(inWords(await readWashing(one.database, farmId, washing, day)), words);
    }
  };
  return { server, farmId, flock, owner, worker, syncAll, agree };
}
const orders = [
  ["the owner's phone first", (owner, worker) => [owner, worker]],
  ["the worker's phone first", (owner, worker) => [worker, owner]],
];

describe("two phones without a connection", () => {
  for (const [order, sorted] of orders) {
    test(`each washes a part of the flock: together it is over, on both phones, under their two names, ${order}`, async () => {
      const { server, farmId, flock, owner, worker, syncAll, agree } = await twoPhones();
      const washing = await addWashing(server, userA, farmId, { first_due_on: today });
      await syncAll();
      await ok(washSheep(owner.database, owner.hand(), washing, [flock.ewe, flock.old], today));
      await ok(washSheep(worker.database, worker.hand(), washing, [flock.ram, flock.lamb], today));
      assert.equal(inWords(await readWashing(owner.database, farmId, washing, today)), "2 of 4, due 2026-12-15");

      await syncAll(sorted(owner, worker));
      await agree(washing, "over 2026-12-15, 4 of 4, due 2026-12-29");
      for (const { database } of [owner, worker]) {
        const { list, times } = await readWashing(database, farmId, washing, today);
        assert.deepEqual(
          list.map((animal) => animal.wash.by),
          [userA, userA, userB, userB],
        );
        assert.deepEqual([times.length, times[0].people.sort()], [1, [userA, userB].sort()]);
      }
      const due = await server.query("select count(*)::int as n from public.upkeep_records where done_on = '2026-12-15' and deleted_at is null");
      assert.ok(due.rows[0].n >= 1, "the server knows that it is over, for the morning summary");
      await server.close();
    });

    test(`both mark everyone washed: it shows once, and one tick taken back brings it back for both, ${order}`, async () => {
      const { server, farmId, flock, owner, worker, syncAll, agree } = await twoPhones();
      const washing = await addWashing(server, userA, farmId, { first_due_on: today });
      await syncAll();
      for (const one of [owner, worker]) await ok(washAllOn(one.database, one.hand(), washing, { day: today, notes: null }));
      await syncAll(sorted(owner, worker));
      await agree(washing, "over 2026-12-15, 4 of 4, due 2026-12-29");
      assert.equal((await serverRows(server, "sheep_washes", "deleted_at is null")).length, 8, "what each of them noted is kept");
      const page = await readSheepWashing(owner.database, farmId, flock.ewe, today);
      assert.equal(page.washes.length, 1);
      assert.equal((await readWashing(owner.database, farmId, washing, today)).times.length, 1);

      await ok(unwashSheep(worker.database, worker.hand(), washing, flock.lamb));
      await syncAll(sorted(owner, worker));
      await agree(washing, "3 of 4, due 2026-12-15");
      await ok(washSheep(owner.database, owner.hand(), washing, [flock.lamb], today));
      await syncAll(sorted(owner, worker));
      await agree(washing, "over 2026-12-15, 4 of 4, due 2026-12-29");
      await server.close();
    });

    test(`one says that it is over without the last sheep, the other washes her: it is one washing, ${order}`, async () => {
      const { server, farmId, flock, owner, worker, syncAll, agree } = await twoPhones();
      const washing = await addWashing(server, userA, farmId, { first_due_on: today });
      await syncAll();
      await ok(washSheep(owner.database, owner.hand(), washing, [flock.ewe, flock.old, flock.ram], today));
      await syncAll();
      await ok(finishWashing(owner.database, owner.hand("2026-12-16"), washing));
      await ok(washSheep(worker.database, worker.hand("2026-12-16"), washing, [flock.lamb], "2026-12-16"));
      await syncAll(sorted(owner, worker), "2026-12-16");
      for (const { database } of [owner, worker]) {
        const entry = await readWashing(database, farmId, washing, "2026-12-16");
        assert.deepEqual([entry.washed, entry.total], [4, 4]);
        // The worker's phone wrote that it was over on the 16th with the last one: that is the day it was.
        assert.equal(entry.dueOn, "2026-12-30");
      }
      await agree(washing, "over 2026-12-16, 4 of 4, due 2026-12-30", "2026-12-16");
      await server.close();
    });

    test(`one takes a sheep back while the other says that everyone is washed, ${order}`, async () => {
      const { server, farmId, flock, owner, worker, syncAll, agree } = await twoPhones();
      const washing = await addWashing(server, userA, farmId, { first_due_on: today });
      await syncAll();
      await ok(washSheep(worker.database, worker.hand(), washing, [flock.ewe, flock.old, flock.ram], today));
      await syncAll();
      await ok(unwashSheep(worker.database, worker.hand(), washing, flock.ram));
      await ok(washSheep(owner.database, owner.hand(), washing, [flock.lamb], today));
      await syncAll(sorted(owner, worker));
      // It was over as far as the owner knew, and it stays so: the ram shows as not washed, on his page as well.
      await agree(washing, "over 2026-12-15, 3 of 4, due 2026-12-29");
      assert.equal((await readSheepWashing(owner.database, farmId, flock.ram, today)).last, null);
      await ok(washSheep(owner.database, owner.hand(), washing, [flock.ram], today));
      await syncAll();
      await agree(washing, "over 2026-12-15, 4 of 4, due 2026-12-29");
      await server.close();
    });

    test(`both pick the same sheep, and one takes her off again, ${order}`, async () => {
      const { server, farmId, flock, owner, worker, syncAll, agree } = await twoPhones();
      const washing = await addWashing(server, userA, farmId, { flock_group: "picked", every_days: null, first_due_on: today });
      await pickForWashing(server, userA, farmId, washing, flock.ewe);
      await syncAll();
      const values = { name: "", species: "sheep", flockGroup: "picked", everyDays: null, firstDueOn: today, notes: null };
      const pick = (one, added, removed = []) =>
        correctUpkeepItem(one.database, farmId, washing, {
          ...values,
          opened: values,
          picks: { added: added.map((sheepId) => ({ id: nextId(), sheepId })), removed },
        });
      await ok(pick(owner, [flock.ram]));
      await ok(pick(worker, [flock.ram, flock.lamb]));
      await syncAll(sorted(owner, worker));
      await agree(washing, "0 of 3, due 2026-12-15");
      await ok(pick(owner, [], [flock.ram, flock.ewe]));
      await ok(pick(worker, [], [flock.ram]));
      await syncAll(sorted(owner, worker));
      await agree(washing, "0 of 1, due 2026-12-15");
      await server.close();
    });

    test(`both correct the day of one wash: the second is asked, with both days to compare, ${order}`, async () => {
      const { server, farmId, flock, owner, worker, syncAll, agree } = await twoPhones();
      const wash = await addWash(server, userB, farmId, flock.ewe, { washed_on: today });
      await syncAll();
      const opened = { day: today, notes: null };
      const days = new Map([
        [owner, "2026-12-14"],
        [worker, "2026-12-13"],
      ]);
      for (const [one, day] of days) await ok(correctWash(one.database, one.hand(), wash, { day, notes: null, opened }));
      const [first, second] = sorted(owner, worker);
      await syncAll([first, second]);
      assert.equal((await serverRows(server, "sheep_washes"))[0].washed_on, days.get(first));
      const page = await readSheepWashing(second.database, farmId, flock.ewe, today);
      assert.equal(page.last, null, "a wash with a question is not said to be the last one");
      assert.deepEqual(
        page.washes.map((one) => [one.day, one.refused, one.accepted]),
        [[days.get(second), { isNew: false, removal: false }, { day: days.get(first), notes: null }]],
      );
      assert.deepEqual(await countWaiting(second.database, second.userId), { waiting: 0, refused: 1 });
      const question = await reviewConflict(second.database, farmId, false);
      assert.deepEqual([question.type, question.label, question.sheep], ["wash", `#0101 · ${days.get(second)}`, flock.ewe], "the way to it");
      assert.ok(await undoWashChange(second.database, wash));
      assert.equal(await reviewConflict(second.database, farmId, false), null);
      await syncAll();
      await agree();
      assert.equal((await readSheepWashing(second.database, farmId, flock.ewe, today)).last.day, days.get(first));

      // Or they keep their own: they save it again, with the other one in view.
      for (const [one, day] of [
        [first, "2026-12-11"],
        [second, "2026-12-10"],
      ]) {
        await ok(correctWash(one.database, one.hand(), wash, { day, notes: null, opened: { day: days.get(first), notes: null } }));
      }
      await syncAll([first, second]);
      const mine = await readSheepWash(second.database, farmId, wash);
      await ok(correctWash(second.database, second.hand(), wash, { day: mine.day, notes: mine.notes, opened: { day: mine.day, notes: mine.notes } }));
      await syncAll();
      await agree();
      assert.equal((await serverRows(server, "sheep_washes"))[0].washed_on, "2026-12-10");
      await server.close();
    });
  }

  test("the farm deletes the washing while the worker ticks: the sheep stay washed, and nothing is refused", async () => {
    const { server, farmId, flock, owner, worker, syncAll, agree } = await twoPhones();
    const washing = await addWashing(server, userA, farmId, { first_due_on: today });
    await syncAll();
    await ok(removeUpkeepItem(owner.database, farmId, washing));
    await ok(washSheep(worker.database, worker.hand(), washing, Object.values(flock), today));
    await syncAll();
    await agree();
    for (const { database } of [owner, worker]) {
      assert.equal(await readWashing(database, farmId, washing, today), null);
      assert.deepEqual((await readSheepWashing(database, farmId, flock.ewe, today)).last?.by, userB);
    }
    await server.close();
  });

  test("a sheep that one sells while the other washes her is washed and sold", async () => {
    const { server, farmId, flock, owner, worker, syncAll, agree } = await twoPhones();
    const washing = await addWashing(server, userA, farmId, { first_due_on: today });
    await syncAll();
    await ok(recordLeaving(owner.database, farmId, flock.lamb, { kind: "sold", day: today }));
    await ok(washSheep(worker.database, worker.hand(), washing, Object.values(flock), today));
    await syncAll();
    await agree(washing, "over 2026-12-15, 4 of 4, due 2026-12-29");
    await server.close();
  });
});

describe("a washing and a connection that drops", () => {
  test("whatever answer is lost, sheep are washed once, and the washing is over once", async () => {
    const { server, farmId, flock, worker, syncAll, agree } = await twoPhones();
    const washing = await addWashing(server, userA, farmId, { first_due_on: today });
    await syncAll();
    await ok(washSheep(worker.database, worker.hand(), washing, Object.values(flock), today));
    const lost = new Set();
    worker.changes.answerInstead(async (request) => {
      const name = `${request.action} ${request.key.id}`;
      if (request.action === "read" || lost.has(name)) return null;
      lost.add(name);
      await changesFor(server, userB)(request);
      return { ok: false, error: "offline" };
    });
    for (let run = 0; run < 5; run += 1) assert.deepEqual(await worker.sync(), { ok: false, error: "offline" });
    await syncAll();
    assert.equal(lost.size, 5);
    await agree(washing, "over 2026-12-15, 4 of 4, due 2026-12-29");
    assert.equal((await serverRows(server, "sheep_washes")).length, 4);
    assert.equal((await serverRows(server, "upkeep_records")).length, 1);
    await server.close();
  });

  test("a tick whose answer was lost, taken back and done again before the next sync, is one wash of that person", async () => {
    const { server, farmId, flock, worker, syncAll, agree } = await twoPhones();
    const washing = await addWashing(server, userA, farmId, { flock_group: "rams", first_due_on: today });
    await syncAll();
    await ok(washSheep(worker.database, worker.hand(), washing, [flock.ram], today));
    let isLost = false;
    worker.changes.answerInstead(async (request) => {
      if (isLost || request.table !== "sheep_washes") return null;
      isLost = true;
      await changesFor(server, userB)(request);
      return { ok: false, error: "offline" };
    });
    assert.deepEqual(await worker.sync(), { ok: false, error: "offline" });
    await ok(unwashSheep(worker.database, worker.hand(), washing, flock.ram));
    await ok(washSheep(worker.database, worker.hand(), washing, [flock.ram], today));
    await syncAll();
    await agree(washing, "over 2026-12-15, 1 of 1, due 2026-12-29");
    const active = await serverRows(server, "sheep_washes", "deleted_at is null");
    assert.deepEqual(
      active.map((wash) => wash.done_by),
      [userB],
    );
    await server.close();
  });
});

describe("the morning summary of the server", () => {
  test("counts a washing on the days the phone says that it is due, whatever was washed and said", async () => {
    const { server, farmId, flock, owner, syncAll } = await twoPhones();
    const [{ day }] = (await server.query("select current_date::text as day")).rows;
    const away = (days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
    await done(
      await asUser(server, userA, () =>
        server.query("insert into public.push_tokens (user_id, farm_id, device_id, token, platform) values ($1, $2, 'own', 'phone', 'android')", [
          userA,
          farmId,
        ]),
      ),
    );
    // Animals about to be a year old, and one that has just been.
    const herd = Object.values(flock);
    for (const [index, days] of [-364, -365, -366, -400].entries()) {
      herd.push(await addSheep(server, userA, farmId, { tag_number: `Y${index}`, birth_date: away(days), sex: index % 2 ? "male" : "female" }));
    }
    // The same numbers at each run.
    let seed = 20261225;
    const pick = (below) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * below);
    };
    const counted = [0, 0];
    for (let round = 0; round < 80; round += 1) {
      const every = [null, 1, 2, 3, 7, 14][pick(6)];
      const group = ["all", "ewes", "rams", "lambs", "picked"][pick(5)];
      const washing = await addWashing(server, userA, farmId, { flock_group: group, every_days: every, first_due_on: away(pick(30) - 25) });
      for (const sheepId of herd) {
        if (group === "picked" && pick(3) === 0) await pickForWashing(server, userA, farmId, washing, sheepId);
      }
      const over = Array.from({ length: pick(3) }, () => away(-pick(every === null ? 20 : every * 2 + 2)));
      for (const on of over) await addUpkeepRecord(server, userA, farmId, washing, { done_on: on });
      const thorough = pick(3);
      for (const sheepId of herd) {
        for (let wash = pick(3); wash > 0 || (thorough === 0 && wash === 0); wash -= 1) {
          await addWash(server, userB, farmId, sheepId, { item_id: washing, washed_on: away(-pick((every ?? 14) + 3)) });
        }
      }
      await syncAll([owner], day);
      const [mine] = await readWashings(owner.database, farmId, day);
      const isDue = mine.dueOn !== null && mine.dueOn <= day;
      const answer = await asRole(server, "service_role", null, () => server.query("select cleaning from public.daily_reminders()"));
      const theirs = Number((await done(answer)).rows[0]?.cleaning ?? 0);
      const case_ = JSON.stringify({ round, every, group, over: over.sort(), says: inWords(mine) });
      // What the phone has just written down as over reaches the server with the sync that follows, which was one of the three.
      assert.equal(theirs, isDue ? 1 : 0, case_);
      counted[theirs] += 1;
      await done(await asUser(server, userA, () => server.query("update public.upkeep_items set deleted_at = now() where id = $1", [washing])));
    }
    assert.ok(counted[0] > 15 && counted[1] > 15, `both answers came up: ${counted}`);
    await server.close();
  });
});

describe("what the server refuses of a washing", () => {
  test("a wash, a sheep that was picked and the word that it was over count as the farm has them", async () => {
    const { database, flock } = await phoneWithFlock();
    const refused = { local_state: "refused", local_error: '{"code":"conflict"}', local_revision: 1 };
    const washing = await washingFromServer(database, { flock_group: "picked" });
    const pick = (sheepId, values = {}) =>
      insert(database, "upkeep_item_animals", {
        id: nextId(),
        farm_id: baobab,
        item_id: washing,
        sheep_id: sheepId,
        created_at: noon,
        updated_at: noon,
        ...values,
      });
    await pick(flock.ewe);
    await pick(flock.ram);
    // Taken off here and kept by the farm; picked here, and not taken by it.
    await pick(flock.old, { deleted_at: noon, ...refused, local_changes: '{"deleted_at":null}' });
    await pick(flock.lamb, { updated_at: null, ...refused });
    assert.equal(await stands(database, washing), "0 of 3, due 2026-12-15");

    await washFromServer(database, flock.ewe, washing, today);
    await washFromServer(database, flock.ram, washing, today, { updated_at: null, ...refused });
    await washFromServer(database, flock.old, washing, today, { deleted_at: noon, ...refused, local_changes: '{"deleted_at":null}' });
    assert.equal(await stands(database, washing), "2 of 3, due 2026-12-15");
    assert.deepEqual(await washedTags(database, washing), ["0101 2026-12-15", "0102 2026-12-15"]);
    await overFromServer(database, washing, today, { updated_at: null, ...refused });
    assert.equal(await stands(database, washing), "2 of 3, due 2026-12-15", "it is not over for the farm");
    assert.equal((await readWashingBoard(database, baobab, today)).due[0].day, today);
  });

  test("a washing whose correction was refused is reminded of as the farm has it", async () => {
    const { database } = await phoneWithFlock();
    const refused = { local_state: "refused", local_error: '{"code":"conflict"}', local_revision: 1 };
    const washing = await washingFromServer(database, {
      flock_group: "rams",
      name: "rams",
      first_due_on: "2027-01-20",
      ...refused,
      local_changes: '{"flock_group":"ewes","name":"ewes","first_due_on":"2026-12-12"}',
    });
    const { due } = await readWashingBoard(database, baobab, today);
    assert.deepEqual(
      due.map((one) => [one.itemId, one.group, one.day, one.total]),
      [[washing, "ewes", "2026-12-12", 2]],
    );
  });

  test("a new sheep whose tag is taken takes her wash with her: both go once the tag is right", async () => {
    const { server, farmId, owner, worker, syncAll, agree } = await twoPhones();
    const washing = await addWashing(server, userA, farmId, { first_due_on: today });
    await syncAll();
    await addSheep(server, userA, farmId, { tag_number: "0500" });
    const newcomer = nextId();
    await ok(
      createSheep(worker.database, {
        id: newcomer,
        farmId,
        userId: userB,
        tag: "0500",
        name: null,
        breed: null,
        sex: "female",
        birthDay: null,
        sireId: null,
        damId: null,
        at: nextMoment(),
      }),
    );
    await ok(noteWash(worker.database, worker.hand(), newcomer, { day: today, notes: null }));
    assert.deepEqual(await worker.sync(), { ok: true });
    assert.deepEqual(await countWaiting(worker.database, userB), { waiting: 0, refused: 2 });

    const [animal] = (await readFlock(worker.database, farmId)).filter((one) => one.id === newcomer);
    await ok(
      correctSheep(worker.database, farmId, newcomer, {
        tag: "0501",
        name: animal.name,
        breed: null,
        sex: "female",
        birthDay: null,
        sireId: null,
        damId: null,
      }),
    );
    await syncAll([worker, owner]);
    await agree(washing, "1 of 6, due 2026-12-15");
    await server.close();
  });

  test("a washing the server does not take is given up with its times, and the sheep that were washed stay so", async () => {
    const { server, farmId, flock, worker, syncAll, agree } = await twoPhones();
    await syncAll();
    const washing = nextId();
    const typed = { name: "", species: "sheep", flockGroup: "picked", everyDays: 14, firstDueOn: today, notes: null };
    const picks = [{ id: nextId(), sheepId: flock.ram }];
    await ok(createUpkeepItem(worker.database, { ...typed, id: washing, farmId, userId: userB, kind: "washing", at: nextMoment(), picks }));
    await ok(washSheep(worker.database, worker.hand(), washing, [flock.ram], today));
    worker.changes.answerInstead((request) =>
      request.table === "upkeep_items" ? { ok: false, refused: { code: "23514", message: "a rule of a later server" } } : null,
    );
    assert.deepEqual(await worker.sync(), { ok: true });
    // The entry, the sheep that was picked, her wash and the word that it was over.
    assert.deepEqual(await countWaiting(worker.database, userB), { waiting: 0, refused: 4 });
    assert.deepEqual(await countRefusedUpkeep(worker.database, farmId), { equipment: 0, cleaning: 0, supply: 0, washing: 3 });
    assert.equal(await reviewConflict(worker.database, farmId, false), null, "all of it is settled with the washing");
    const [listed] = await readWashings(worker.database, farmId, today);
    assert.deepEqual(listed.refused, { isNew: true, removal: false });
    assert.deepEqual((await readWashingBoard(worker.database, farmId, today)).due, []);

    // Saved again, everything gets another try; given up, the wash alone is left.
    await ok(correctUpkeepItem(worker.database, farmId, washing, { ...typed, opened: typed }));
    assert.deepEqual(await countWaiting(worker.database, userB), { waiting: 4, refused: 0 });
    assert.deepEqual(await worker.sync(), { ok: true });
    assert.ok(await undoUpkeepItemChange(worker.database, washing));
    worker.changes.answerInstead(null);
    await syncAll();
    await agree();
    assert.deepEqual(await serverRows(server, "upkeep_items"), []);
    const [kept] = await serverRows(server, "sheep_washes");
    assert.deepEqual([kept.sheep_id, kept.item_id, kept.done_by], [flock.ram, null, userB]);
    await server.close();
  });

  test("a sheep that is picked and refused is settled with the washing", async () => {
    const { server, farmId, flock, worker, syncAll, agree } = await twoPhones();
    const washing = await addWashing(server, userA, farmId, { flock_group: "picked", first_due_on: today });
    await pickForWashing(server, userA, farmId, washing, flock.ewe);
    await syncAll();
    const typed = { name: "", species: "sheep", flockGroup: "picked", everyDays: 14, firstDueOn: today, notes: null };
    const add = { added: [{ id: nextId(), sheepId: flock.ram }], removed: [] };
    await ok(correctUpkeepItem(worker.database, farmId, washing, { ...typed, opened: typed, picks: add }));
    worker.changes.answerInstead((request) =>
      request.table === "upkeep_item_animals" ? { ok: false, refused: { code: "23503", message: "not there" } } : null,
    );
    assert.deepEqual(await worker.sync(), { ok: true });
    worker.changes.answerInstead(null);
    const [listed] = await readWashings(worker.database, farmId, today);
    assert.deepEqual([listed.refused, listed.accepted], [{ isNew: false, removal: false }, undefined]);
    assert.ok(await undoUpkeepItemChange(worker.database, washing));
    await syncAll();
    await agree(washing, "0 of 1, due 2026-12-15");
    await server.close();
  });

  test("someone removed from the farm changes nothing more there", async () => {
    const { server, farmId, flock, worker, syncAll } = await twoPhones();
    const washing = await addWashing(server, userA, farmId, { first_due_on: today });
    await syncAll();
    await ok(washSheep(worker.database, worker.hand(), washing, [flock.ewe], today));
    await done(
      await asUser(server, userA, () => server.query("update public.farm_members set deleted_at = now() where farm_id = $1 and user_id = $2", [farmId, userB])),
    );
    assert.deepEqual(await worker.sync(), { ok: true });
    assert.deepEqual(await serverRows(server, "sheep_washes"), []);
    assert.equal((await worker.database.first("select count(*) as n from sheep_washes")).n, 0, "the farm has left the phone with all its rows");
    await server.close();
  });
});
