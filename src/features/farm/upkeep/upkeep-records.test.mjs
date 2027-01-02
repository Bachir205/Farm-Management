// Checks what the screens read and write about the equipment, the cleaning and
// the supplies of a farm, on a real SQLite (Node's own): when each is due again,
// what is to repair, what is left in stock, the forms, and what the Tasks tab
// takes from here. The last part has a real Postgres in memory as the server,
// with an owner's phone and a worker's.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { userA, userB } from "../../../../supabase/tests/server-database.mjs";
import { dayAfter } from "../../../lib/calendar-date.ts";
import { claimFor } from "../../../lib/db/account.ts";
import { countId } from "../../../lib/db/shared-ids.ts";
import { followingDay } from "../../../lib/sync/following.ts";
import { countWaiting } from "../../../lib/sync/local-changes.ts";
import { syncAccount } from "../../../lib/sync/sync.ts";
import {
  addUpkeep,
  addUpkeepRecord,
  changesFor,
  createFarm,
  join,
  newServer,
  openPhone,
  pagesFor,
  serverRows,
} from "../../../lib/sync/testing/phone-and-server.mjs";
import {
  correctUpkeepItem,
  correctUpkeepRecord,
  countedUpkeep,
  countRefusedUpkeep,
  createUpkeepItem,
  markUpkeepDone,
  readUpkeepDone,
  readUpkeepDue,
  readUpkeepEntry,
  readUpkeepOverview,
  readUpkeepRecord,
  recordUpkeep,
  removeUpkeepItem,
  removeUpkeepRecord,
  resumeUpkeepItem,
  stopUpkeepItem,
  supplyStateOf,
  takeBackUpkeep,
  undoUpkeepEntries,
  undoUpkeepItemChange,
  undoUpkeepRecordChange,
  upkeepFor,
  usedLately,
  usualDays,
} from "./upkeep-records.ts";

const awa = "aaaaaaaa-0000-4000-8000-000000000001";
const baobab = "11111111-0000-4000-8000-00000000000a";
const niayes = "22222222-0000-4000-8000-00000000000b";
const noon = "2026-12-13T12:00:00.000Z";
const today = "2026-12-15";

let made = 0;
const nextId = () => `0b5e0000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;

// A phone that is Awa's, with her two farms.
async function phoneWithFarm() {
  const database = await openPhone();
  await claimFor(database, awa);
  for (const [id, name] of [
    [baobab, "Baobab Farm"],
    [niayes, "Ferme des Niayes"],
  ]) {
    await database.run("insert into farms (id, name, owner_id, created_at, updated_at) values (?, ?, ?, ?, ?)", [id, name, awa, noon, noon]);
    await database.run("insert into farm_members (farm_id, user_id, role, created_at, updated_at) values (?, ?, 'owner', ?, ?)", [id, awa, noon, noon]);
  }
  return database;
}

// Rows as the server gave them, written straight into the phone's tables.
const insert = (database, table, row) => {
  const columns = Object.keys(row);
  return database.run(`insert into ${table} (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`, Object.values(row)).then(() => row.id);
};
const itemFromServer = (database, values) =>
  insert(database, "upkeep_items", {
    id: nextId(),
    farm_id: baobab,
    kind: "cleaning",
    name: `Entry ${made}`,
    species: null,
    every_days: 14,
    first_due_on: today,
    created_at: noon,
    updated_at: noon,
    ...values,
  });
const recordFromServer = (database, itemId, values) =>
  insert(database, "upkeep_records", {
    id: nextId(),
    farm_id: baobab,
    item_id: itemId,
    kind: "done",
    done_on: today,
    // A moment of its own, as the server gives one.
    created_at: `2026-12-01T08:00:${String(made % 60).padStart(2, "0")}.000000+00:00`,
    updated_at: noon,
    ...values,
  });
const rowsOf = (database, table) => database.all(`select * from ${table} order by created_at, id`);

// An entry in a few words: "Shelter A: due 2026-12-20, in 5 days, last 2026-12-06".
const inWords = (upkeep) =>
  [
    upkeep.problem ? "to repair" : "",
    upkeep.dueOn === null ? "never due" : `due ${upkeep.dueOn}, in ${upkeep.daysLeft} days`,
    upkeep.lastDoneOn === null ? "" : `last ${upkeep.lastDoneOn}`,
  ]
    .filter(Boolean)
    .join(", ")
    .replace(/^/, `${upkeep.name}: `);
const listed = async (database, kind, day = today) => {
  const { inUse, stopped } = await readUpkeepOverview(database, baobab, kind, day);
  return { inUse: inUse.map(inWords), stopped: stopped.map((upkeep) => upkeep.name) };
};

describe("when something is due again", () => {
  test("the first time on the day the farm gave, then so many days after the last day it was done", async () => {
    const database = await phoneWithFarm();
    const shelter = await itemFromServer(database, { name: "Shelter A", first_due_on: "2026-12-10" });
    assert.deepEqual((await listed(database, "cleaning")).inUse, ["Shelter A: due 2026-12-10, in -5 days"]);

    await recordFromServer(database, shelter, { done_on: "2026-12-12" });
    // Noted later, for an earlier day: the last day it was done is still the 12th.
    await recordFromServer(database, shelter, { done_on: "2026-11-28" });
    assert.deepEqual((await listed(database, "cleaning")).inUse, ["Shelter A: due 2026-12-26, in 11 days, last 2026-12-12"]);
  });

  test("the numbers that are offered are days, not months: from the end of January each leads that many days further, over a leap year too", async () => {
    const expected = {
      "2027-01-31": { 7: "2027-02-07", 14: "2027-02-14", 30: "2027-03-02", 90: "2027-05-01", 180: "2027-07-30", 365: "2028-01-31" },
      "2028-01-31": { 7: "2028-02-07", 14: "2028-02-14", 30: "2028-03-01", 90: "2028-04-30", 180: "2028-07-29", 365: "2029-01-30" },
    };
    for (const [doneOn, dueAfter] of Object.entries(expected)) {
      const database = await phoneWithFarm();
      for (const [of, kind] of [
        ["service", "equipment"],
        ["cleaning", "cleaning"],
      ]) {
        for (const days of usualDays[of]) {
          const id = await itemFromServer(database, { kind, name: `${of} ${days}`, every_days: days, first_due_on: "2026-12-31" });
          await recordFromServer(database, id, { done_on: doneOn });
          const { inUse } = await readUpkeepOverview(database, baobab, kind, doneOn);
          const { dueOn, daysLeft, everyDays } = inUse.find((upkeep) => upkeep.id === id);
          assert.deepEqual({ dueOn, daysLeft, everyDays }, { dueOn: dueAfter[days], daysLeft: days, everyDays: days }, `${of}, ${days} days after ${doneOn}`);
        }
      }
      // A task that comes back goes by the same days.
      for (const days of usualDays.task) {
        const next = dueAfter[days] ?? dayAfter(doneOn, days);
        assert.equal(followingDay(doneOn, days, doneOn), next, `a task, ${days} days after ${doneOn}`);
      }
    }
  });

  test("a record that was taken back does not count, and the first day is there again", async () => {
    const database = await phoneWithFarm();
    const shelter = await itemFromServer(database, { name: "Shelter A", first_due_on: "2026-12-10" });
    await recordFromServer(database, shelter, { done_on: "2026-12-12", deleted_at: noon });
    assert.deepEqual((await listed(database, "cleaning")).inUse, ["Shelter A: due 2026-12-10, in -5 days"]);
  });

  test("a tool without a service is never due, and one that broke is to repair until it is repaired", async () => {
    const database = await phoneWithFarm();
    const pump = await itemFromServer(database, { kind: "equipment", name: "Water pump", every_days: null, first_due_on: "2020-01-01" });
    assert.deepEqual((await listed(database, "equipment")).inUse, ["Water pump: never due"]);

    const broken = await recordFromServer(database, pump, { kind: "problem", done_on: "2026-12-12", notes: "No water comes up" });
    const [upkeep] = (await readUpkeepOverview(database, baobab, "equipment", today)).inUse;
    assert.deepEqual(upkeep.problem, { recordId: broken, day: "2026-12-12", notes: "No water comes up" });

    // A service does not repair it, and neither does a repair from before the problem.
    await recordFromServer(database, pump, { kind: "done", done_on: "2026-12-13" });
    await recordFromServer(database, pump, { kind: "repair", done_on: "2026-12-11" });
    assert.deepEqual((await listed(database, "equipment")).inUse, ["Water pump: to repair, never due, last 2026-12-13"]);

    const repaired = await recordFromServer(database, pump, { kind: "repair", done_on: "2026-12-14" });
    assert.deepEqual((await listed(database, "equipment")).inUse, ["Water pump: never due, last 2026-12-13"]);
    // Of one day, the one noted last counts: it broke again.
    await recordFromServer(database, pump, { kind: "problem", done_on: "2026-12-14", created_at: "2026-12-14T18:00:00.000000+00:00" });
    assert.deepEqual((await listed(database, "equipment")).inUse, ["Water pump: to repair, never due, last 2026-12-13"]);
    await database.run("update upkeep_records set deleted_at = ? where id = ?", [noon, repaired]);
    assert.deepEqual((await listed(database, "equipment")).inUse, ["Water pump: to repair, never due, last 2026-12-13"]);
  });

  test("a cleaning is never to repair, whatever another version of the app noted of it", async () => {
    const database = await phoneWithFarm();
    const shelter = await itemFromServer(database, { name: "Shelter A" });
    await recordFromServer(database, shelter, { kind: "problem" });
    assert.deepEqual((await listed(database, "cleaning")).inUse, ["Shelter A: due 2026-12-15, in 0 days"]);
    assert.deepEqual(
      (await readUpkeepDue(database, baobab, today)).map((due) => due.need),
      ["done"],
    );
  });
});

describe("the lists of the equipment and of the cleaning", () => {
  test("have what is to repair first, then what is due soonest, then the rest by name; what is no longer used apart", async () => {
    const database = await phoneWithFarm();
    await itemFromServer(database, { kind: "equipment", name: "wheelbarrow", every_days: null });
    await itemFromServer(database, { kind: "equipment", name: "Scale", every_days: null });
    await itemFromServer(database, { kind: "equipment", name: "Generator", every_days: 90, first_due_on: "2027-01-10" });
    await itemFromServer(database, { kind: "equipment", name: "Sprayer", every_days: 30, first_due_on: "2026-12-14" });
    const pump = await itemFromServer(database, { kind: "equipment", name: "Water pump", every_days: 90, first_due_on: "2027-02-01" });
    await recordFromServer(database, pump, { kind: "problem" });
    await itemFromServer(database, { kind: "equipment", name: "Old pump", stopped_on: "2026-12-01" });
    await itemFromServer(database, { kind: "equipment", name: "Entered twice", deleted_at: noon });
    await itemFromServer(database, { name: "Shelter A" });
    await itemFromServer(database, { farm_id: niayes, kind: "equipment", name: "Of the other farm" });

    const { inUse, stopped } = await readUpkeepOverview(database, baobab, "equipment", today);
    assert.deepEqual(
      inUse.map((upkeep) => upkeep.name),
      ["Water pump", "Sprayer", "Generator", "Scale", "wheelbarrow"],
    );
    assert.deepEqual(
      stopped.map((upkeep) => [upkeep.name, upkeep.stoppedOn]),
      [["Old pump", "2026-12-01"]],
    );
    assert.deepEqual((await listed(database, "cleaning")).inUse, ["Shelter A: due 2026-12-15, in 0 days"]);
  });

  test("show under one species the entries of that species and those of the whole farm", async () => {
    const database = await phoneWithFarm();
    await itemFromServer(database, { name: "Shelter A", species: "sheep" });
    await itemFromServer(database, { name: "Coop", species: "poultry" });
    await itemFromServer(database, { name: "Store" });
    const { inUse } = await readUpkeepOverview(database, baobab, "cleaning", today);
    const names = (filter) => upkeepFor(inUse, filter).map((upkeep) => upkeep.name);
    assert.deepEqual(names("all"), ["Coop", "Shelter A", "Store"]);
    assert.deepEqual(names("sheep"), ["Shelter A", "Store"]);
    assert.deepEqual(names("poultry"), ["Coop", "Store"]);
  });

  test("put first what the server refused, of an entry or of what was noted for it, even when it is no longer used", async () => {
    const database = await phoneWithFarm();
    const refused = { local_state: "refused", local_error: '{"code":"23514"}', local_revision: 1 };
    await itemFromServer(database, { name: "Store", first_due_on: "2026-12-01" });
    const coop = await itemFromServer(database, { name: "Coop", first_due_on: "2027-03-01" });
    await recordFromServer(database, coop, { done_on: "2027-02-20", updated_at: null, ...refused });
    await itemFromServer(database, { name: "Shelter A", stopped_on: today, local_changes: '{"stopped_on":null}', ...refused });
    const removed = await itemFromServer(database, { name: "Shelter B", deleted_at: noon, local_changes: '{"deleted_at":null}', ...refused });
    await itemFromServer(database, { name: "Trough", updated_at: null, ...refused });

    const { inUse, stopped } = await readUpkeepOverview(database, baobab, "cleaning", today);
    assert.deepEqual(
      inUse.map((upkeep) => [upkeep.name, upkeep.refused, upkeep.toReview]),
      [
        ["Shelter A", { isNew: false, removal: false }, 0],
        ["Shelter B", { isNew: false, removal: true }, 0],
        ["Trough", { isNew: true, removal: false }, 0],
        ["Coop", null, 1],
        ["Store", null, 0],
      ],
    );
    assert.deepEqual(stopped, []);
    assert.deepEqual(await countRefusedUpkeep(database, baobab), { equipment: 0, cleaning: 4, supply: 0, washing: 0 });
    assert.deepEqual(await countRefusedUpkeep(database, niayes), { equipment: 0, cleaning: 0, supply: 0, washing: 0 });

    // The refused record is in the log of its entry, to be dealt with there.
    const entry = await readUpkeepEntry(database, baobab, coop, today);
    assert.deepEqual(
      entry.records.map((record) => [record.day, record.refused]),
      [["2027-02-20", { isNew: true, removal: false }]],
    );
    assert.equal((await readUpkeepEntry(database, baobab, removed, today)).refused.removal, true);
  });

  test("an entry has its log, the latest day first, and of one day what was noted last", async () => {
    const database = await phoneWithFarm();
    const pump = await itemFromServer(database, { kind: "equipment", name: "Water pump", every_days: 90, notes: "Behind the well" });
    await recordFromServer(database, pump, { done_on: "2026-12-01", notes: "Oil changed" });
    await recordFromServer(database, pump, { kind: "problem", done_on: "2026-12-12" });
    await recordFromServer(database, pump, { kind: "repair", done_on: "2026-12-12", notes: "New seal" });
    await recordFromServer(database, pump, { done_on: "2026-12-14", deleted_at: noon });

    const entry = await readUpkeepEntry(database, baobab, pump, today);
    assert.deepEqual([entry.name, entry.everyDays, entry.notes, entry.dueOn, entry.problem], ["Water pump", 90, "Behind the well", "2027-03-01", null]);
    assert.deepEqual(
      entry.records.map((record) => [record.act, record.day, record.notes]),
      [
        ["repair", "2026-12-12", "New seal"],
        ["problem", "2026-12-12", null],
        ["done", "2026-12-01", "Oil changed"],
      ],
    );
    const record = await readUpkeepRecord(database, baobab, entry.records[0].id);
    assert.deepEqual(
      [record.act, record.day, record.notes, record.item.name, record.item.kind],
      ["repair", "2026-12-12", "New seal", "Water pump", "equipment"],
    );

    assert.equal(await readUpkeepEntry(database, niayes, pump, today), null, "not of that farm");
    assert.equal(await readUpkeepRecord(database, niayes, entry.records[0].id), null);
    await database.run("update upkeep_items set deleted_at = ? where id = ?", [noon, pump]);
    assert.equal(await readUpkeepEntry(database, baobab, pump, today), null);
    assert.equal(await readUpkeepRecord(database, baobab, entry.records[0].id), null, "the log of a deleted entry went with it");
  });
});

describe("what the forms write", () => {
  const newItem = (values) => ({
    id: nextId(),
    farmId: baobab,
    userId: awa,
    kind: "cleaning",
    name: "Shelter A",
    species: null,
    everyDays: 14,
    firstDueOn: today,
    notes: null,
    at: noon,
    ...values,
  });
  const newRecord = (itemId, values) => ({ id: nextId(), farmId: baobab, itemId, userId: awa, act: "done", day: today, notes: null, at: noon, ...values });

  test("a cleaning and a tool, as they were typed", async () => {
    const database = await phoneWithFarm();
    const shelter = nextId();
    assert.deepEqual(await createUpkeepItem(database, newItem({ id: shelter, name: "  Shelter A ", species: "sheep", notes: " Straw out first " })), {
      ok: true,
    });
    assert.deepEqual(await createUpkeepItem(database, newItem({ kind: "equipment", name: "Wheelbarrow", everyDays: null, notes: "  " })), { ok: true });

    const [cleaning, tool] = await database.all("select * from upkeep_items order by kind");
    assert.deepEqual(
      [cleaning.id, cleaning.kind, cleaning.name, cleaning.species, cleaning.every_days, cleaning.first_due_on, cleaning.notes, cleaning.stopped_on],
      [shelter, "cleaning", "Shelter A", "sheep", 14, today, "Straw out first", null],
    );
    assert.deepEqual([cleaning.created_at, cleaning.updated_at, cleaning.local_state, cleaning.local_revision], [noon, null, "pending", 1]);
    assert.deepEqual([tool.kind, tool.every_days, tool.notes], ["equipment", null, null]);
    assert.deepEqual(await countWaiting(database, awa), { waiting: 2, refused: 0 });
  });

  test("refuses what the screen checks first", async () => {
    const database = await phoneWithFarm();
    await assert.rejects(createUpkeepItem(database, newItem({ name: " " })), /name/);
    await assert.rejects(createUpkeepItem(database, newItem({ name: "x".repeat(61) })), /name/);
    await assert.rejects(createUpkeepItem(database, newItem({ notes: "x".repeat(1001) })), /notes/);
    for (const everyDays of [0, 731, 1.5, null]) {
      await assert.rejects(createUpkeepItem(database, newItem({ everyDays })), /days/, `every ${everyDays} days`);
    }
    await assert.rejects(createUpkeepItem(database, newItem({ kind: "equipment", everyDays: 731 })), /days/);
    await assert.rejects(createUpkeepItem(database, newItem({ firstDueOn: "2026-02-30" })), /day/);
    assert.equal((await rowsOf(database, "upkeep_items")).length, 0, "nothing was written on the way");

    const shelter = await itemFromServer(database, {});
    await assert.rejects(recordUpkeep(database, newRecord(shelter, { day: "2026-13-01" })), /day/);
    await assert.rejects(recordUpkeep(database, newRecord(shelter, { notes: "x".repeat(1001) })), /notes/);
    await assert.rejects(recordUpkeep(database, newRecord(shelter, { act: "problem" })), /cleaning/, "a cleaning does not break");
    await assert.rejects(stopUpkeepItem(database, baobab, shelter, "2026-02-30"), /day/);
    assert.equal((await rowsOf(database, "upkeep_records")).length, 0);
  });

  test("nothing is written for someone who is no longer in the farm, or on a phone that is not theirs", async () => {
    const database = await phoneWithFarm();
    const pump = await itemFromServer(database, { farm_id: niayes, kind: "equipment" });
    await database.run("update farm_members set deleted_at = ? where farm_id = ?", [noon, niayes]);
    const nothing = { ok: false, error: "notHere" };
    assert.deepEqual(await createUpkeepItem(database, newItem({ farmId: niayes })), nothing);
    assert.deepEqual(await createUpkeepItem(database, newItem({ userId: userB })), nothing);
    assert.deepEqual(await recordUpkeep(database, newRecord(pump, { farmId: niayes })), nothing);
    assert.deepEqual(await markUpkeepDone(database, { ...newRecord(pump, { farmId: niayes }), need: "done" }), nothing);
    assert.deepEqual(await recordUpkeep(database, newRecord(nextId(), {})), nothing, "no such entry");
    assert.equal((await rowsOf(database, "upkeep_records")).length, 0);
  });

  test("a correction writes what the person changed, and leaves what another phone changed in the meantime", async () => {
    const database = await phoneWithFarm();
    const pump = await itemFromServer(database, { kind: "equipment", name: "Pump", every_days: 90, first_due_on: "2027-01-10" });
    const opened = await readUpkeepEntry(database, baobab, pump, today);
    // Meanwhile the sync brings a note of someone else.
    await database.run("update upkeep_items set notes = 'Behind the well' where id = ?", [pump]);

    const values = { name: "Water pump", species: null, everyDays: 60, firstDueOn: "2027-01-10", notes: null };
    assert.deepEqual(await correctUpkeepItem(database, baobab, pump, { ...values, opened }), { ok: true });
    const [row] = await rowsOf(database, "upkeep_items");
    assert.deepEqual([row.name, row.every_days, row.notes, row.local_state], ["Water pump", 60, "Behind the well", "pending"]);
    assert.deepEqual(JSON.parse(row.local_changes), { name: "Pump", every_days: 90 });

    // The same column changed on both sides: nothing is written, the person looks at it again.
    assert.deepEqual(await correctUpkeepItem(database, baobab, pump, { ...values, name: "Big pump", opened }), { ok: false, error: "changed" });
    assert.deepEqual(await correctUpkeepItem(database, niayes, pump, values), { ok: false, error: "notHere" });
    // A tool may lose its service; a cleaning always has its days.
    assert.deepEqual(await correctUpkeepItem(database, baobab, pump, { ...values, everyDays: null }), { ok: true });
    assert.equal((await rowsOf(database, "upkeep_items"))[0].every_days, null);
    const shelter = await itemFromServer(database, {});
    await assert.rejects(correctUpkeepItem(database, baobab, shelter, { ...values, everyDays: null }), /days/);
  });

  test("what the farm no longer uses leaves the list and the reminders, keeps its log, and can be used again", async () => {
    const database = await phoneWithFarm();
    const shelter = await itemFromServer(database, { name: "Shelter A", first_due_on: "2026-12-01" });
    await recordFromServer(database, shelter, { done_on: "2026-11-20" });
    assert.deepEqual(await stopUpkeepItem(database, baobab, shelter, today), { ok: true });

    assert.deepEqual(await listed(database, "cleaning"), { inUse: [], stopped: ["Shelter A"] });
    assert.deepEqual(await readUpkeepDue(database, baobab, today), []);
    assert.equal((await readUpkeepEntry(database, baobab, shelter, today)).records.length, 1);
    // Stopped again later, it keeps its first day.
    assert.deepEqual(await stopUpkeepItem(database, baobab, shelter, "2026-12-16"), { ok: true });
    assert.equal((await readUpkeepEntry(database, baobab, shelter, today)).stoppedOn, today);

    assert.deepEqual(await resumeUpkeepItem(database, baobab, shelter), { ok: true });
    assert.deepEqual((await listed(database, "cleaning")).inUse, ["Shelter A: due 2026-12-04, in -11 days, last 2026-11-20"]);
    assert.equal((await rowsOf(database, "upkeep_items"))[0].local_state, "synced", "back as the server has it");
  });

  test("an entry made by mistake is deleted with its log", async () => {
    const database = await phoneWithFarm();
    const shelter = await itemFromServer(database, {});
    const cleaned = await recordFromServer(database, shelter, {});
    assert.deepEqual(await removeUpkeepItem(database, baobab, shelter, noon), { ok: true });
    assert.deepEqual(await listed(database, "cleaning"), { inUse: [], stopped: [] });
    assert.deepEqual(await readUpkeepDone(database, baobab, today), []);
    assert.equal(await readUpkeepRecord(database, baobab, cleaned), null);
    const gone = { ok: false, error: "notHere" };
    assert.deepEqual(await removeUpkeepItem(database, baobab, shelter), gone);
    assert.deepEqual(await stopUpkeepItem(database, baobab, shelter, today), gone);
    assert.deepEqual(await resumeUpkeepItem(database, baobab, shelter), gone);
    assert.deepEqual(await recordUpkeep(database, newRecord(shelter, {})), gone);
  });

  test("a service with its notes, corrected, then taken back", async () => {
    const database = await phoneWithFarm();
    const pump = await itemFromServer(database, { kind: "equipment", name: "Water pump", every_days: 90 });
    const id = nextId();
    assert.deepEqual(await recordUpkeep(database, newRecord(pump, { id, day: "2026-12-14", notes: " Oil changed " })), { ok: true });
    assert.deepEqual((await listed(database, "equipment")).inUse, ["Water pump: due 2027-03-14, in 89 days, last 2026-12-14"]);
    const opened = await readUpkeepRecord(database, baobab, id);
    assert.deepEqual([opened.notes, opened.day], ["Oil changed", "2026-12-14"]);

    assert.deepEqual(await correctUpkeepRecord(database, baobab, id, { day: "2026-12-10", notes: "Oil changed", opened }), { ok: true });
    assert.deepEqual((await listed(database, "equipment")).inUse, ["Water pump: due 2027-03-10, in 85 days, last 2026-12-10"]);
    assert.deepEqual(await correctUpkeepRecord(database, baobab, id, { day: "2026-12-11", notes: null, opened }), { ok: false, error: "changed" });
    await assert.rejects(correctUpkeepRecord(database, baobab, id, { day: "2026-12-32", notes: null }), /day/);

    assert.deepEqual(await removeUpkeepRecord(database, baobab, id, noon), { ok: true });
    assert.deepEqual((await listed(database, "equipment")).inUse, ["Water pump: due 2026-12-15, in 0 days"]);
    assert.deepEqual(await removeUpkeepRecord(database, baobab, id), { ok: false, error: "notHere" });
    assert.deepEqual(await correctUpkeepRecord(database, baobab, id, { day: today, notes: null }), { ok: false, error: "notHere" });
  });

  test("a repair cannot be from before the problem it puts right", async () => {
    const database = await phoneWithFarm();
    const pump = await itemFromServer(database, { kind: "equipment", name: "Water pump", every_days: null });
    await recordFromServer(database, pump, { kind: "problem", done_on: "2026-12-12" });
    const before = { ok: false, error: "beforeProblem" };
    assert.deepEqual(await recordUpkeep(database, newRecord(pump, { act: "repair", day: "2026-12-11" })), before);
    assert.equal((await rowsOf(database, "upkeep_records")).length, 1, "nothing was written");

    const repaired = nextId();
    assert.deepEqual(await recordUpkeep(database, newRecord(pump, { id: repaired, act: "repair", day: "2026-12-12" })), { ok: true });
    assert.deepEqual((await listed(database, "equipment")).inUse, ["Water pump: never due"]);
    // Corrected to an earlier day, it would leave the tool to repair without a word.
    assert.deepEqual(await correctUpkeepRecord(database, baobab, repaired, { day: "2026-12-11", notes: null }), before);
    assert.deepEqual(await correctUpkeepRecord(database, baobab, repaired, { day: "2026-12-13", notes: null }), { ok: true });
    // A tool that broke again and was repaired again: the first repair still has the days before the first problem closed to it alone.
    await recordFromServer(database, pump, { kind: "problem", done_on: "2026-12-14" });
    await recordFromServer(database, pump, { kind: "repair", done_on: "2026-12-15" });
    assert.deepEqual(await recordUpkeep(database, newRecord(pump, { act: "repair", day: "2026-11-02", notes: "An older one, for the log" })), { ok: true });
    assert.deepEqual((await listed(database, "equipment")).inUse, ["Water pump: never due"]);
  });

  test("a problem and its repair of one day stand in the order they were noted, also on a phone whose clock is behind", async () => {
    const database = await phoneWithFarm();
    const pump = await itemFromServer(database, { kind: "equipment", name: "Water pump", every_days: null });
    // Noted on another phone, whose clock is ten minutes ahead of this one's.
    await recordFromServer(database, pump, { kind: "problem", created_at: "2026-12-15T10:10:00.123456+00:00" });
    const at = "2026-12-15T10:00:00.000Z";
    await recordUpkeep(database, newRecord(pump, { act: "repair", at }));
    assert.deepEqual((await listed(database, "equipment")).inUse, ["Water pump: never due"]);
    await recordUpkeep(database, newRecord(pump, { act: "problem", at }));
    assert.deepEqual((await listed(database, "equipment")).inUse, ["Water pump: to repair, never due"]);
    await markUpkeepDone(database, { id: nextId(), farmId: baobab, itemId: pump, userId: awa, need: "repair", day: today, at });
    assert.deepEqual((await listed(database, "equipment")).inUse, ["Water pump: never due"]);
    assert.deepEqual(
      (await readUpkeepEntry(database, baobab, pump, today)).records.map((record) => record.act),
      ["repair", "problem", "repair", "problem"],
    );
  });

  test("one press says that it was done today, and a second press adds nothing", async () => {
    const database = await phoneWithFarm();
    const shelter = await itemFromServer(database, { name: "Shelter A", first_due_on: "2026-12-10" });
    const done = (values) => ({ id: nextId(), farmId: baobab, itemId: shelter, userId: awa, need: "done", day: today, at: noon, ...values });
    assert.deepEqual(await markUpkeepDone(database, done()), { ok: true });
    assert.deepEqual(await markUpkeepDone(database, done()), { ok: true });
    assert.deepEqual((await readUpkeepDone(database, baobab, today))[0].people, [awa], "under the name of whoever holds the phone, at once");
    assert.deepEqual((await listed(database, "cleaning")).inUse, ["Shelter A: due 2026-12-29, in 14 days, last 2026-12-15"]);
    assert.equal((await rowsOf(database, "upkeep_records")).length, 1);
    // The next day is another day.
    assert.deepEqual(await markUpkeepDone(database, done({ day: "2026-12-16" })), { ok: true });
    assert.equal((await rowsOf(database, "upkeep_records")).length, 2);

    // The same for a repair, which is only noted while there is something to repair.
    const pump = await itemFromServer(database, { kind: "equipment", name: "Water pump", every_days: null });
    const repair = () => done({ itemId: pump, need: "repair" });
    assert.deepEqual(await markUpkeepDone(database, repair()), { ok: true });
    assert.equal((await readUpkeepEntry(database, baobab, pump, today)).records.length, 0, "nothing was broken");
    await recordFromServer(database, pump, { kind: "problem", done_on: "2026-12-12" });
    assert.deepEqual(await markUpkeepDone(database, repair()), { ok: true });
    assert.deepEqual(await markUpkeepDone(database, repair()), { ok: true });
    assert.deepEqual(
      (await readUpkeepEntry(database, baobab, pump, today)).records.map((record) => [record.act, record.day]),
      [
        ["repair", today],
        ["problem", "2026-12-12"],
      ],
    );
    // A problem that another phone dated tomorrow, by its own clock, can still be repaired today.
    await recordFromServer(database, pump, { kind: "problem", done_on: "2026-12-16" });
    assert.deepEqual(await markUpkeepDone(database, repair()), { ok: true });
    assert.equal((await readUpkeepEntry(database, baobab, pump, today)).problem, null);
  });
});

describe("what waits for the person after a refusal", () => {
  const refused = { local_state: "refused", local_error: '{"code":"conflict"}', local_revision: 1 };

  test("a cleaning, a repair and a purchase that the server refused leave the entry as the farm has it", async () => {
    const database = await phoneWithFarm();
    const shelter = await itemFromServer(database, { name: "Shelter A", first_due_on: "2026-12-10" });
    await recordFromServer(database, shelter, { updated_at: null, ...refused });
    assert.deepEqual((await listed(database, "cleaning")).inUse, ["Shelter A: due 2026-12-10, in -5 days"], "never taken by the farm");
    await recordFromServer(database, shelter, { ...refused, local_changes: '{"done_on":"2026-12-02"}' });
    assert.deepEqual((await listed(database, "cleaning")).inUse, ["Shelter A: due 2026-12-16, in 1 days, last 2026-12-02"], "moved here to today");
    await recordFromServer(database, shelter, { done_on: "2026-12-05", deleted_at: noon, ...refused, local_changes: '{"deleted_at":null}' });
    assert.deepEqual((await listed(database, "cleaning")).inUse, ["Shelter A: due 2026-12-19, in 4 days, last 2026-12-05"], "removed here, kept there");

    const pump = await itemFromServer(database, { kind: "equipment", name: "Water pump", every_days: null });
    await recordFromServer(database, pump, { kind: "problem", done_on: "2026-12-12" });
    await recordFromServer(database, pump, { kind: "repair", updated_at: null, ...refused });
    assert.deepEqual((await listed(database, "equipment")).inUse, ["Water pump: to repair, never due"]);
    assert.deepEqual(
      (await readUpkeepDue(database, baobab, today)).map((due) => [due.name, due.need, due.day]),
      [
        ["Shelter A", "done", "2026-12-19"],
        ["Water pump", "repair", today],
      ],
    );

    const diesel = await itemFromServer(database, { kind: "supply", name: "Diesel", every_days: null, unit: "L", low_stock: 5 });
    await recordFromServer(database, diesel, { kind: "purchase", quantity: 4 });
    await recordFromServer(database, diesel, { kind: "purchase", quantity: 40, updated_at: null, ...refused });
    const [supply] = (await readUpkeepOverview(database, baobab, "supply", today)).inUse;
    assert.deepEqual([supply.stock, supplyStateOf(supply), supply.toReview], [4, "low", 1]);
  });

  test("an entry whose correction was refused is still reminded of, as the farm has it", async () => {
    const database = await phoneWithFarm();
    // Put off to January on this phone.
    const shelter = await itemFromServer(database, {
      name: "Shelter B",
      first_due_on: "2027-01-10",
      ...refused,
      local_changes: '{"name":"Shelter A","first_due_on":"2026-12-10"}',
    });
    // Put away on this phone, and deleted on this phone: the farm goes on with both.
    const coop = await itemFromServer(database, { name: "Coop", stopped_on: today, ...refused, local_changes: '{"stopped_on":null}' });
    const store = await itemFromServer(database, { name: "Store", deleted_at: noon, ...refused, local_changes: '{"deleted_at":null}' });
    // Deleted by the farm while this phone corrected it, and one the farm never had.
    await itemFromServer(database, { name: "Trough", ...refused, local_changes: `{"name":"Tank","deleted_at":"${noon}"}` });
    await itemFromServer(database, { name: "Gutter", updated_at: null, ...refused });
    assert.deepEqual(
      (await readUpkeepDue(database, baobab, today)).map((due) => [due.itemId, due.name, due.day]).sort((one, other) => one[1].localeCompare(other[1])),
      [
        [coop, "Coop", today],
        [shelter, "Shelter A", "2026-12-10"],
        [store, "Store", today],
      ],
    );
    // The screen still shows what this phone said, to be settled there.
    const overview = await readUpkeepOverview(database, baobab, "cleaning", today);
    assert.deepEqual(overview.inUse.map((upkeep) => upkeep.name).sort(), ["Coop", "Gutter", "Shelter B", "Store", "Trough"]);
    assert.deepEqual(
      countedUpkeep(overview)
        .map((upkeep) => upkeep.name)
        .sort(),
      ["Coop", "Shelter A", "Store"],
    );
  });

  test("a problem and a repair of the same moment, written by the phone and by the server, stand as on the server", async () => {
    const database = await phoneWithFarm();
    const pump = await itemFromServer(database, { kind: "equipment", name: "Water pump", every_days: null });
    // By their text the repair would come last: it is a thousandth before.
    await recordFromServer(database, pump, { kind: "repair", created_at: "2026-12-15T10:00:00.123Z" });
    await recordFromServer(database, pump, { kind: "problem", created_at: "2026-12-15T10:00:00.123456+00:00" });
    assert.deepEqual((await listed(database, "equipment")).inUse, ["Water pump: to repair, never due"]);
  });
});

describe("what the Tasks tab takes from here", () => {
  test("a cleaning or a service on the day it is due, and a repair today, until it is done", async () => {
    const database = await phoneWithFarm();
    const shelter = await itemFromServer(database, { name: "Shelter A", species: "sheep", first_due_on: "2026-12-10" });
    const pump = await itemFromServer(database, { kind: "equipment", name: "Water pump", every_days: 90, first_due_on: "2026-12-18" });
    const broken = await recordFromServer(database, pump, { kind: "problem", done_on: "2026-12-12", notes: "No water comes up" });
    await itemFromServer(database, { kind: "equipment", name: "Wheelbarrow", every_days: null });
    await itemFromServer(database, { name: "Coop", stopped_on: "2026-12-01", first_due_on: "2026-12-01" });
    await itemFromServer(database, { name: "Refused", first_due_on: "2026-12-01", local_state: "refused", local_revision: 1, updated_at: null });

    const due = await readUpkeepDue(database, baobab, today);
    assert.deepEqual(due, [
      {
        itemId: pump,
        kind: "equipment",
        need: "repair",
        name: "Water pump",
        species: null,
        everyDays: 90,
        doneToday: false,
        problem: { recordId: broken, day: "2026-12-12", notes: "No water comes up" },
        day: today,
      },
      {
        itemId: pump,
        kind: "equipment",
        need: "done",
        name: "Water pump",
        species: null,
        everyDays: 90,
        doneToday: false,
        problem: null,
        day: "2026-12-18",
      },
      {
        itemId: shelter,
        kind: "cleaning",
        need: "done",
        name: "Shelter A",
        species: "sheep",
        everyDays: 14,
        doneToday: false,
        problem: null,
        day: "2026-12-10",
      },
    ]);
    // Done today, the next one says so: nobody is asked for it again on the same day.
    await recordFromServer(database, shelter, {});
    const [, , next] = await readUpkeepDue(database, baobab, today);
    assert.deepEqual([next.name, next.day, next.doneToday], ["Shelter A", "2026-12-29", true]);
  });

  test("what was done in the last two weeks, once for a day, with the way to take the last one back", async () => {
    const database = await phoneWithFarm();
    const shelter = await itemFromServer(database, { name: "Shelter A", species: "sheep" });
    const pump = await itemFromServer(database, { kind: "equipment", name: "Water pump", every_days: null });
    await recordFromServer(database, shelter, { done_on: "2026-11-30" });
    await recordFromServer(database, shelter, { done_on: "2026-12-01" });
    // Two people noted the same cleaning.
    await recordFromServer(database, shelter, { done_on: "2026-12-14" });
    await recordFromServer(database, shelter, { done_on: "2026-12-14" });
    await recordFromServer(database, pump, { kind: "problem", done_on: "2026-12-02" });
    await recordFromServer(database, pump, { kind: "repair", done_on: "2026-12-03" });
    await recordFromServer(database, pump, { kind: "problem", done_on: "2026-12-05" });
    await recordFromServer(database, pump, { kind: "repair", done_on: "2026-12-06" });
    // Repaired, and broken again the same day: the repair is no answer any more.
    const generator = await itemFromServer(database, { kind: "equipment", name: "Generator", every_days: null });
    await recordFromServer(database, generator, { kind: "repair", done_on: "2026-12-04", created_at: "2026-12-04T09:00:00.000000+00:00" });
    await recordFromServer(database, generator, { kind: "problem", done_on: "2026-12-04", created_at: "2026-12-04T17:00:00.000000+00:00" });
    // Nobody is asked again for what the farm no longer cleans.
    const store = await itemFromServer(database, { name: "Store", stopped_on: "2026-12-10" });
    await recordFromServer(database, store, { done_on: "2026-12-02" });

    const done = await readUpkeepDone(database, baobab, today);
    assert.deepEqual(
      done.map((one) => [one.name, one.act, one.day, one.last]),
      [
        ["Shelter A", "done", "2026-12-14", true],
        ["Water pump", "repair", "2026-12-06", true],
        ["Generator", "repair", "2026-12-04", false],
        ["Water pump", "repair", "2026-12-03", false],
        ["Store", "done", "2026-12-02", false],
        ["Shelter A", "done", "2026-12-01", false],
      ],
      "the one of fifteen days ago is in the log of the shelter",
    );
    assert.deepEqual([done[0].itemId, done[0].kind, done[0].species], [shelter, "cleaning", "sheep"]);
    // These rows are from before the farm knew who did what.
    assert.ok(done.every((one) => one.people.length === 0));

    // One of the two notes of that day is taken back: the shelter was cleaned all the same.
    const back = (one, entries = one.entries) => undoUpkeepEntries(database, baobab, { ...one, entries }, noon);
    assert.deepEqual([done[0].entries.length, new Set(done[0].entries.map((entry) => entry.id)).size], [2, 2]);
    const [first, second] = done[0].entries;
    assert.deepEqual(await back(done[0], [first]), { ok: true });
    assert.deepEqual((await listed(database, "cleaning")).inUse, ["Shelter A: due 2026-12-28, in 13 days, last 2026-12-14"]);
    // And the other one: it is due again from the day before.
    assert.deepEqual(await back(done[0], [first, second]), { ok: false, error: "changed" }, "one of them is gone: nothing is taken back");
    assert.deepEqual(await back(done[0], [second]), { ok: true });
    assert.deepEqual((await listed(database, "cleaning")).inUse, ["Shelter A: due 2026-12-15, in 0 days, last 2026-12-01"]);
    assert.deepEqual(await back(done[1]), { ok: true });
    assert.deepEqual((await listed(database, "equipment")).inUse, ["Generator: to repair, never due", "Water pump: to repair, never due"]);
    assert.deepEqual(await back(done[1]), { ok: false, error: "changed" });
    assert.deepEqual(await back(done[1], []), { ok: false, error: "notHere" });
    assert.deepEqual(
      (await readUpkeepDone(database, baobab, today))
        .filter((one) => one.name !== "Generator" && one.name !== "Store")
        .map((one) => [one.name, one.day, one.last]),
      [
        // A repair from before the problem that stands is no answer to it.
        ["Water pump", "2026-12-03", false],
        ["Shelter A", "2026-12-01", true],
      ],
    );
  });
});

describe("the supplies", () => {
  // A supply as the server gave it, with what was bought (more than 0) and used (less than 0) of it.
  const supply = async (database, values, ...quantities) => {
    const id = await itemFromServer(database, { kind: "supply", name: "Diesel", every_days: null, unit: "L", ...values });
    for (const quantity of quantities) {
      await recordFromServer(database, id, { kind: quantity > 0 ? "purchase" : "usage", quantity: Math.abs(quantity) });
    }
    return id;
  };
  const stockOf = (upkeep) => `${upkeep.name}: ${upkeep.stock ?? "?"} ${upkeep.unit}, ${supplyStateOf(upkeep)}`;
  const inStock = async (database) => (await readUpkeepOverview(database, baobab, "supply", today)).inUse.map(stockOf);
  const typed = { farmId: baobab, userId: awa, at: noon };
  const newSupply = (values) => ({
    ...typed,
    id: nextId(),
    kind: "supply",
    name: "Diesel",
    species: null,
    everyDays: null,
    firstDueOn: today,
    unit: "L",
    lowStock: 5,
    notes: null,
    ...values,
  });
  const newMovement = (itemId, act, quantity, values) => ({ ...typed, id: nextId(), itemId, act, day: today, quantity, notes: null, ...values });

  test("what is left is what was bought minus what was used, and says when it is time to buy", async () => {
    const database = await phoneWithFarm();
    await supply(database, { name: "Diesel", low_stock: 5 }, 20, -12.5, -2.5);
    await supply(database, { name: "Engine oil", unit: "cans", low_stock: 1 }, 3, -1);
    await supply(database, { name: "Grease", unit: "kg" }, 0.1, 0.2, -0.29);
    await supply(database, { name: "Petrol" }, 10, -10);
    await supply(database, { name: "Adblue" }, 1, -2.5);
    // What was taken back does not count, and nothing is known of the last one yet.
    const coolant = await supply(database, { name: "Coolant", low_stock: 5 }, 6);
    await recordFromServer(database, coolant, { kind: "usage", quantity: 4, deleted_at: noon });
    await supply(database, { name: "Brake fluid" });

    // Used up first, then what is at its warning or under it, then the rest, each by name.
    assert.deepEqual(await inStock(database), [
      "Adblue: -1.5 L, empty",
      "Petrol: 0 L, empty",
      "Diesel: 5 L, low",
      // Nobody has counted it: that is not nothing, and no alarm.
      "Brake fluid: ? L, unknown",
      "Coolant: 6 L, ok",
      "Engine oil: 2 cans, ok",
      "Grease: 0.01 kg, ok",
    ]);
  });

  test("a supply is in its own list, and a tool or a cleaning has no stock", async () => {
    const database = await phoneWithFarm();
    await supply(database, {}, 20);
    await supply(database, { name: "Old oil", stopped_on: "2026-12-01" });
    await itemFromServer(database, { kind: "equipment", name: "Water pump", every_days: null });
    await itemFromServer(database, { name: "Shelter A" });
    assert.deepEqual(await listed(database, "supply"), { inUse: ["Diesel: never due"], stopped: ["Old oil"] });
    for (const kind of ["equipment", "cleaning"]) {
      const { inUse } = await readUpkeepOverview(database, baobab, kind, today);
      assert.deepEqual(
        inUse.map((upkeep) => [upkeep.unit, upkeep.lowStock, upkeep.stock, supplyStateOf(upkeep)]),
        [[null, null, null, null]],
        kind,
      );
    }
  });

  test("its page has every purchase and usage with its quantity, and what was used in the last 30 days", async () => {
    const database = await phoneWithFarm();
    const diesel = await supply(database, { low_stock: 5, notes: "Behind the store" });
    await recordFromServer(database, diesel, { kind: "purchase", quantity: 40, done_on: "2026-11-10", notes: "At the station" });
    await recordFromServer(database, diesel, { kind: "usage", quantity: 8, done_on: "2026-11-15" });
    await recordFromServer(database, diesel, { kind: "usage", quantity: 2.5, done_on: "2026-11-16" });
    await recordFromServer(database, diesel, { kind: "purchase", quantity: 3, done_on: "2026-12-01" });
    await recordFromServer(database, diesel, { kind: "usage", quantity: 1.25, notes: "For the pump" });
    // Its removal was refused and waits for someone: the farm still has it, and so it counts.
    const removed = await recordFromServer(database, diesel, { kind: "usage", quantity: 7, done_on: "2026-12-14", deleted_at: noon });
    await database.run("update upkeep_records set local_state = 'refused', local_changes = ? where id = ?", ['{"deleted_at":null}', removed]);

    const entry = await readUpkeepEntry(database, baobab, diesel, today);
    assert.deepEqual([entry.unit, entry.lowStock, entry.stock, entry.notes, entry.toReview], ["L", 5, 24.25, "Behind the store", 1]);
    assert.deepEqual(
      entry.records.map((record) => [record.act, record.day, record.quantity, record.notes]),
      [
        ["usage", today, 1.25, "For the pump"],
        ["usage", "2026-12-14", 7, null],
        ["purchase", "2026-12-01", 3, null],
        ["usage", "2026-11-16", 2.5, null],
        ["usage", "2026-11-15", 8, null],
        ["purchase", "2026-11-10", 40, "At the station"],
      ],
    );
    assert.equal(usedLately(entry.records, today), 10.75);
    // The purchase of 40 litres and the usage of 8 are from before those days.
    assert.equal(usedLately(entry.records, "2027-01-20"), 0);
    const record = await readUpkeepRecord(database, baobab, entry.records[0].id);
    assert.deepEqual([record.quantity, record.item.kind, record.item.unit], [1.25, "supply", "L"]);
  });

  test("is entered with what there is of it, as a count of that day, or as a purchase when it has a cost: both, or neither", async () => {
    const database = await phoneWithFarm();
    const diesel = newSupply({ unit: " L ", openingStock: { recordId: nextId(), quantity: 12.5, day: today } });
    assert.deepEqual(await createUpkeepItem(database, diesel), { ok: true });
    assert.deepEqual(await createUpkeepItem(database, newSupply({ name: "Oil", unit: "cans", lowStock: null })), { ok: true });
    const [first, second] = await database.all("select * from upkeep_items order by name");
    assert.deepEqual([first.kind, first.unit, first.low_stock, first.every_days, first.local_state], ["supply", "L", 5, null, "pending"]);
    assert.deepEqual([second.unit, second.low_stock], ["cans", null]);
    const records = await rowsOf(database, "upkeep_records");
    assert.deepEqual(
      records.map((record) => [record.id, record.item_id, record.kind, record.counted_after, record.done_on, record.quantity, record.created_at]),
      [[countId(diesel.id), diesel.id, "purchase", 0, today, 12.5, noon]],
      "it was counted: nobody said that it was bought",
    );
    assert.deepEqual(await inStock(database), ["Diesel: 12.5 L, ok", "Oil: ? cans, unknown"]);
    const petrol = newSupply({ name: "Petrol", openingStock: { recordId: nextId(), quantity: 5, day: today, cost: { amount: 4000 } } });
    assert.deepEqual(await createUpkeepItem(database, petrol), { ok: true });
    const [bought] = (await rowsOf(database, "upkeep_records")).filter((record) => record.item_id === petrol.id);
    assert.deepEqual([bought.id, bought.kind, bought.counted_after], [petrol.openingStock.recordId, "purchase", null]);
    const costs = await database.all("select upkeep_record_id, amount from finance_entries");
    assert.deepEqual(
      costs.map((row) => ({ ...row })),
      [{ upkeep_record_id: bought.id, amount: 4000 }],
      "one cost, of what was bought",
    );

    await database.run("create trigger full before insert on upkeep_records begin select raise(abort, 'the phone is full'); end");
    await assert.rejects(createUpkeepItem(database, newSupply({ openingStock: { recordId: nextId(), quantity: 1, day: today } })), /the phone is full/);
    assert.equal((await rowsOf(database, "upkeep_items")).length, 3, "the entry did not stay without its stock");
  });

  test("refuses what the screen checks first", async () => {
    const database = await phoneWithFarm();
    for (const unit of [null, " ", "x".repeat(21)]) {
      await assert.rejects(createUpkeepItem(database, newSupply({ unit })), /unit/, `the unit ${unit}`);
    }
    for (const quantity of [0, -1, 1.005, 1_000_000, Number.NaN]) {
      await assert.rejects(createUpkeepItem(database, newSupply({ lowStock: quantity })), /quantity/, `a warning of ${quantity}`);
      // Nothing can be counted, and not be bought.
      const openingStock = { recordId: nextId(), quantity, day: today, ...(quantity === 0 ? { cost: { amount: 5000 } } : {}) };
      await assert.rejects(createUpkeepItem(database, newSupply({ openingStock })), /quantity/, `a stock of ${quantity}`);
    }
    await assert.rejects(createUpkeepItem(database, newSupply({ everyDays: 30 })), /never due/);
    const tool = { kind: "equipment", unit: null, lowStock: null };
    await assert.rejects(createUpkeepItem(database, newSupply({ ...tool, unit: "L" })), /unit/, "a tool is not counted");
    await assert.rejects(createUpkeepItem(database, newSupply({ ...tool, lowStock: 5 })), /unit/);
    await assert.rejects(createUpkeepItem(database, newSupply({ ...tool, openingStock: { recordId: nextId(), quantity: 1, day: today } })), /stock/);
    assert.deepEqual([await rowsOf(database, "upkeep_items"), await rowsOf(database, "upkeep_records")], [[], []], "nothing was written on the way");

    const diesel = await supply(database, {});
    const pump = await itemFromServer(database, { kind: "equipment", name: "Water pump" });
    await assert.rejects(recordUpkeep(database, newMovement(diesel, "usage", null)), /quantity/);
    await assert.rejects(recordUpkeep(database, newMovement(diesel, "purchase", 0)), /quantity/);
    await assert.rejects(recordUpkeep(database, newMovement(pump, "done", 3)), /quantity/);
    await assert.rejects(recordUpkeep(database, newMovement(pump, "purchase", 3)), /purchase/, "a tool is not bought by the litre");
    await assert.rejects(recordUpkeep(database, newMovement(diesel, "done", null)), /done/);
    await assert.rejects(markUpkeepDone(database, { ...typed, id: nextId(), itemId: diesel, need: "done", day: today }), /quantity/);
    assert.equal((await rowsOf(database, "upkeep_records")).length, 0);
  });

  test("a usage and a purchase count at once, corrected and taken back too", async () => {
    const database = await phoneWithFarm();
    const diesel = await supply(database, { low_stock: 5 }, 20);
    const used = newMovement(diesel, "usage", 16.5, { notes: " For the generator " });
    assert.deepEqual(await recordUpkeep(database, used), { ok: true });
    assert.deepEqual(await inStock(database), ["Diesel: 3.5 L, low"]);
    const opened = await readUpkeepRecord(database, baobab, used.id);
    assert.deepEqual([opened.quantity, opened.notes], [16.5, "For the generator"]);

    // The day alone was changed elsewhere in the meantime: the quantity typed here goes beside it.
    await database.run("update upkeep_records set done_on = '2026-12-14' where id = ?", [used.id]);
    const correct = (values) => correctUpkeepRecord(database, baobab, used.id, { day: opened.day, notes: opened.notes, ...values, opened });
    assert.deepEqual(await correct({ quantity: 6.5 }), { ok: true });
    assert.deepEqual(await inStock(database), ["Diesel: 13.5 L, ok"]);
    assert.equal((await readUpkeepRecord(database, baobab, used.id)).day, "2026-12-14");
    assert.deepEqual(await correct({ quantity: 7 }), { ok: false, error: "changed" });
    await assert.rejects(correct({ quantity: null }), /quantity/);

    assert.deepEqual(await recordUpkeep(database, newMovement(diesel, "purchase", 10)), { ok: true });
    assert.deepEqual(await removeUpkeepRecord(database, baobab, used.id, noon), { ok: true });
    assert.deepEqual(await inStock(database), ["Diesel: 30 L, ok"]);
  });

  test("a correction of a supply writes what the person changed of its unit and its warning", async () => {
    const database = await phoneWithFarm();
    const diesel = await supply(database, { low_stock: 5 }, 20);
    const opened = await readUpkeepEntry(database, baobab, diesel, today);
    const values = { name: "Diesel", species: null, everyDays: null, firstDueOn: opened.firstDueOn, unit: "L", lowStock: 25, notes: null };
    assert.deepEqual(await correctUpkeepItem(database, baobab, diesel, { ...values, opened }), { ok: true });
    assert.deepEqual(JSON.parse((await rowsOf(database, "upkeep_items"))[0].local_changes), { low_stock: 5 });
    assert.deepEqual(await inStock(database), ["Diesel: 20 L, low"]);
    // Without a warning it is only asked for once nothing is left.
    assert.deepEqual(await correctUpkeepItem(database, baobab, diesel, { ...values, unit: "litres", lowStock: null }), { ok: true });
    assert.deepEqual(await inStock(database), ["Diesel: 20 litres, ok"]);
    await assert.rejects(correctUpkeepItem(database, baobab, diesel, { ...values, unit: null }), /unit/);
  });

  test("is to buy today when nothing is left, and within the week when it runs low", async () => {
    const database = await phoneWithFarm();
    const oil = await supply(database, { name: "Engine oil", unit: "cans" }, 1, -1);
    const diesel = await supply(database, { low_stock: 5 }, 20, -16);
    await supply(database, { name: "Petrol", low_stock: 5 }, 20);
    await supply(database, { name: "Old oil", stopped_on: "2026-12-01" });
    await supply(database, { name: "Refused", local_state: "refused", local_revision: 1, updated_at: null });
    await supply(database, { name: "Mistake", deleted_at: noon });
    const toBuy = { kind: "supply", need: "buy", species: null, everyDays: null, doneToday: false, problem: null };
    assert.deepEqual(await readUpkeepDue(database, baobab, today), [
      { ...toBuy, itemId: oil, name: "Engine oil", left: { quantity: 0, unit: "cans" }, day: today },
      { ...toBuy, itemId: diesel, name: "Diesel", left: { quantity: 4, unit: "L" }, day: "2026-12-22" },
    ]);
    assert.deepEqual(await readUpkeepDone(database, baobab, today), [], "a purchase is not one of the things done");
  });
});

describe("what the server refused", () => {
  const refuse = (database, table, id, error = { code: "23514" }) =>
    database.run(`update ${table} set local_state = 'refused', local_error = ? where id = ?`, [JSON.stringify(error), id]);
  const newShelter = async (database) => {
    const id = nextId();
    const cleaned = nextId();
    await createUpkeepItem(database, {
      id,
      farmId: baobab,
      userId: awa,
      kind: "cleaning",
      name: "Shelter A",
      species: null,
      everyDays: 14,
      firstDueOn: today,
      notes: null,
      at: noon,
    });
    await recordUpkeep(database, { id: cleaned, farmId: baobab, itemId: id, userId: awa, act: "done", day: today, notes: null, at: noon });
    return { id, cleaned };
  };
  const statesOf = async (database, table) => (await rowsOf(database, table)).map((row) => row.local_state);

  test("a corrected entry goes again with what waited for it, also when it is saved as it is", async () => {
    const database = await phoneWithFarm();
    const { id, cleaned } = await newShelter(database);
    const values = { name: "Shelter A", species: null, everyDays: 14, firstDueOn: today, notes: null };
    for (const everyDays of [21, 21]) {
      await refuse(database, "upkeep_items", id);
      await refuse(database, "upkeep_records", cleaned, { code: "23503" });
      assert.deepEqual(await correctUpkeepItem(database, baobab, id, { ...values, everyDays }), { ok: true });
      assert.deepEqual([await statesOf(database, "upkeep_items"), await statesOf(database, "upkeep_records")], [["pending"], ["pending"]]);
    }
    // A record refused for a reason of its own waits for the person.
    await refuse(database, "upkeep_records", cleaned);
    await correctUpkeepItem(database, baobab, id, { ...values, everyDays: 7 });
    assert.deepEqual(await statesOf(database, "upkeep_records"), ["refused"]);
    assert.deepEqual(await correctUpkeepRecord(database, baobab, cleaned, { day: today, notes: null }), { ok: true });
    assert.deepEqual(await statesOf(database, "upkeep_records"), ["pending"], "saved as it is, it gets another try");
  });

  test("says what the farm has instead, when it has another version", async () => {
    const database = await phoneWithFarm();
    const refused = { local_state: "refused", local_error: '{"code":"conflict"}', local_revision: 1 };
    const before = (values) => JSON.stringify(values);
    const supply = { kind: "supply", every_days: null, unit: "L", low_stock: 10 };
    const diesel = await itemFromServer(database, { ...supply, name: "Diesel", ...refused, local_changes: before({ low_stock: 5 }) });
    await itemFromServer(database, { ...supply, name: "Petrol", deleted_at: noon, ...refused, local_changes: before({ deleted_at: null }) });
    await itemFromServer(database, { ...supply, name: "Oil", ...refused, local_changes: before({ unit: "cans", deleted_at: noon }) });
    await itemFromServer(database, { ...supply, name: "Grease", updated_at: null, ...refused });
    const { inUse } = await readUpkeepOverview(database, baobab, "supply", today);
    const version = { everyDays: null, flockGroup: null, unit: "L", lowStock: 10, notes: null };
    assert.deepEqual(
      inUse.map((upkeep) => [upkeep.name, upkeep.accepted]),
      [
        ["Diesel", { ...version, name: "Diesel", lowStock: 5 }],
        // The server never had it: there is nothing to compare.
        ["Grease", undefined],
        ["Oil", "removed"],
        ["Petrol", { ...version, name: "Petrol" }],
      ],
    );

    const used = { kind: "usage", quantity: 7, notes: "Pump" };
    await recordFromServer(database, diesel, { ...used, ...refused, local_changes: before({ quantity: 5, notes: null }) });
    await recordFromServer(database, diesel, { ...used, done_on: "2026-12-14" });
    const { records } = await readUpkeepEntry(database, baobab, diesel, today);
    assert.deepEqual(
      records.map((record) => [record.quantity, record.accepted]),
      [
        [7, { day: today, quantity: 5, notes: null }],
        [7, undefined],
      ],
    );
  });

  test("giving up an entry the server never had takes its new records with it; one it has is put back", async () => {
    const database = await phoneWithFarm();
    const { id } = await newShelter(database);
    await refuse(database, "upkeep_items", id);
    assert.equal(await undoUpkeepItemChange(database, id), true);
    assert.deepEqual([await rowsOf(database, "upkeep_items"), await rowsOf(database, "upkeep_records")], [[], []]);
    assert.deepEqual(await countWaiting(database, awa), { waiting: 0, refused: 0 });

    const coop = await itemFromServer(database, { name: "Coop" });
    await recordFromServer(database, coop, {});
    await removeUpkeepItem(database, baobab, coop);
    await refuse(database, "upkeep_items", coop);
    assert.equal(await undoUpkeepItemChange(database, coop), true);
    assert.equal((await readUpkeepEntry(database, baobab, coop, today)).records.length, 1);
    assert.equal(await undoUpkeepItemChange(database, nextId()), false);
  });

  test("giving up an entry that cannot be finished gives up nothing", async () => {
    const database = await phoneWithFarm();
    const { id } = await newShelter(database);
    await refuse(database, "upkeep_items", id);
    await database.run("create trigger full before delete on upkeep_items begin select raise(abort, 'the phone is full'); end");
    await assert.rejects(undoUpkeepItemChange(database, id), /the phone is full/);
    assert.deepEqual([(await rowsOf(database, "upkeep_items")).length, (await rowsOf(database, "upkeep_records")).length], [1, 1]);
  });

  test("an entry that is deleted takes what was refused of its log with it; one the farm deleted stays until that is settled", async () => {
    const database = await phoneWithFarm();
    const { id, cleaned } = await newShelter(database);
    await refuse(database, "upkeep_records", cleaned);
    assert.deepEqual(await removeUpkeepItem(database, baobab, id), { ok: true });
    assert.deepEqual([await listed(database, "cleaning"), await rowsOf(database, "upkeep_records")], [{ inUse: [], stopped: [] }, []]);

    // Deleted on another phone: the banner counts the refused record, so there is a way to it.
    const coop = await itemFromServer(database, { name: "Coop", deleted_at: noon, first_due_on: "2026-12-01" });
    const record = await recordFromServer(database, coop, { local_state: "refused", local_error: '{"code":"conflict"}', local_changes: '{"notes":"By hand"}' });
    assert.deepEqual(await countRefusedUpkeep(database, baobab), { equipment: 0, cleaning: 1, supply: 0, washing: 0 });
    const overview = await readUpkeepOverview(database, baobab, "cleaning", today);
    assert.deepEqual(
      overview.inUse.map((upkeep) => [upkeep.name, upkeep.toReview, upkeep.removed]),
      [["Coop", 1, true]],
    );
    assert.deepEqual([countedUpkeep(overview), await readUpkeepDue(database, baobab, today)], [[], []], "and nobody is reminded of it");
    assert.equal((await readUpkeepEntry(database, baobab, coop, today)).records.length, 1);
    assert.equal((await readUpkeepRecord(database, baobab, record)).item.name, "Coop");
    await undoUpkeepRecordChange(database, record);
    assert.deepEqual(await listed(database, "cleaning"), { inUse: [], stopped: [] });
    assert.deepEqual(await countRefusedUpkeep(database, baobab), { equipment: 0, cleaning: 0, supply: 0, washing: 0 });
  });

  test("a record is given up in the same way", async () => {
    const database = await phoneWithFarm();
    const shelter = await itemFromServer(database, { name: "Shelter A" });
    const cleaned = await recordFromServer(database, shelter, { done_on: "2026-12-12" });
    await correctUpkeepRecord(database, baobab, cleaned, { day: "2026-12-13", notes: null });
    await refuse(database, "upkeep_records", cleaned);
    assert.equal(await undoUpkeepRecordChange(database, cleaned), true);
    assert.deepEqual((await listed(database, "cleaning")).inUse, ["Shelter A: due 2026-12-26, in 11 days, last 2026-12-12"]);

    const id = nextId();
    await recordUpkeep(database, { id, farmId: baobab, itemId: shelter, userId: awa, act: "done", day: today, notes: null, at: noon });
    await refuse(database, "upkeep_records", id);
    assert.equal(await undoUpkeepRecordChange(database, id), true);
    assert.equal(await undoUpkeepRecordChange(database, id), false);
    assert.equal((await rowsOf(database, "upkeep_records")).length, 1);
  });
});

describe("with the server", () => {
  // The farm of userA with a worker (userB) on a real server, and each one's phone with everything read.
  async function twoPhones() {
    const server = await newServer();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    const phone = async (id) => ({ id, database: await openPhone(), calls: { fetchPage: pagesFor(server, id), sendChange: changesFor(server, id) } });
    const owner = await phone(userA);
    const worker = await phone(userB);
    const shelter = await addUpkeep(server, userA, farmId, { name: "Shelter A" });
    const pump = await addUpkeep(server, userA, farmId, { kind: "equipment", name: "Water pump", every_days: 90, first_due_on: "2027-01-10" });
    for (const each of [owner, worker]) {
      await sync(each);
    }
    return { server, farmId, owner, worker, shelter, pump };
  }
  const sync = async (phone) => assert.deepEqual(await syncAccount(phone.database, phone.calls, phone.id), { ok: true });
  const seenOn = async (phone, farmId, kind) => (await readUpkeepOverview(phone.database, farmId, kind, today)).inUse.map(inWords);
  // Everything has arrived, and nothing is left to settle.
  const settled = async (...phones) => {
    for (const phone of phones) {
      assert.deepEqual(await countWaiting(phone.database, phone.id), { waiting: 0, refused: 0 });
    }
  };

  test("a tool and its problem entered by a worker without a connection reach the owner, who repairs it", async () => {
    const { server, farmId, owner, worker } = await twoPhones();
    const generator = nextId();
    await createUpkeepItem(worker.database, {
      id: generator,
      farmId,
      userId: userB,
      kind: "equipment",
      name: "Generator",
      species: null,
      everyDays: null,
      firstDueOn: today,
      notes: null,
    });
    await recordUpkeep(worker.database, { id: nextId(), farmId, itemId: generator, userId: userB, act: "problem", day: today, notes: "Does not start" });
    await sync(worker);
    await sync(owner);
    assert.deepEqual(await seenOn(owner, farmId, "equipment"), ["Generator: to repair, never due", "Water pump: due 2027-01-10, in 26 days"]);

    await markUpkeepDone(owner.database, { id: nextId(), farmId, itemId: generator, userId: userA, need: "repair", day: today });
    await sync(owner);
    await sync(worker);
    assert.deepEqual(await seenOn(worker, farmId, "equipment"), ["Water pump: due 2027-01-10, in 26 days", "Generator: never due"]);
    assert.equal((await serverRows(server, "upkeep_records")).length, 2);
    await settled(owner, worker);
    await server.close();
  });

  test("what one press noted is not taken back once somebody has corrected it, or said what it cost", async () => {
    for (const what of ["a correction that was read", "a correction that was not read", "its cost"]) {
      const { server, farmId, owner, worker, pump } = await twoPhones();
      await addUpkeepRecord(server, userA, farmId, pump, { kind: "problem", done_on: "2026-12-10" });
      for (const phone of [owner, worker]) await sync(phone);
      const presses = what === "its cost" ? owner : worker;
      const noted = { id: nextId(), day: today };
      await markUpkeepDone(presses.database, { ...noted, farmId, itemId: pump, userId: presses.id, need: "repair" });
      await sync(presses);
      await sync(owner);
      const opened = await readUpkeepRecord(owner.database, farmId, noted.id);
      const { day, quantity } = opened.record ?? opened;
      const values = { day, quantity: quantity ?? null, notes: what === "its cost" ? null : "New seal" };
      assert.deepEqual(
        await correctUpkeepRecord(owner.database, farmId, noted.id, { ...values, ...(what === "its cost" ? { cost: { amount: 4000 } } : {}) }),
        { ok: true },
        what,
      );
      await sync(owner);
      const isHeard = what !== "a correction that was not read";
      if (isHeard) await sync(presses);
      assert.deepEqual(await takeBackUpkeep(presses.database, farmId, noted), isHeard ? { ok: false, error: "changed" } : { ok: true });
      for (const phone of [presses, owner]) await sync(phone);
      const row = (await serverRows(server, "upkeep_records")).find((one) => one.id === noted.id);
      assert.equal(row.deleted_at, null, `${what}: the farm keeps it`);
      assert.deepEqual(
        await countWaiting(presses.database, presses.id),
        { waiting: 0, refused: isHeard ? 0 : 1 },
        "a person decides on what they had not read",
      );
      await server.close();
    }
  });

  for (const ownerFirst of [true, false]) {
    test(`the same cleaning noted on both phones without a connection (${ownerFirst ? "owner" : "worker"} first): both agree on the next one, and one press takes it back`, async () => {
      const { server, farmId, owner, worker, shelter } = await twoPhones();
      await markUpkeepDone(owner.database, { id: nextId(), farmId, itemId: shelter, userId: userA, need: "done", day: "2026-12-14" });
      await markUpkeepDone(worker.database, { id: nextId(), farmId, itemId: shelter, userId: userB, need: "done", day: "2026-12-14" });
      const [first, last] = ownerFirst ? [owner, worker] : [worker, owner];
      for (const phone of [first, last, first]) {
        await sync(phone);
      }
      for (const phone of [owner, worker]) {
        assert.deepEqual(await seenOn(phone, farmId, "cleaning"), ["Shelter A: due 2026-12-28, in 13 days, last 2026-12-14"]);
        const done = await readUpkeepDone(phone.database, farmId, today);
        assert.deepEqual(
          done.map((one) => [one.name, one.day, one.last]),
          [["Shelter A", "2026-12-14", true]],
        );
        assert.deepEqual([...done[0].people].sort(), [userA, userB], "both of them did it");
        assert.deepEqual((await readUpkeepEntry(phone.database, farmId, shelter, today)).records.map((record) => record.by).sort(), [userA, userB]);
      }
      const [both] = await readUpkeepDone(worker.database, farmId, today);
      assert.deepEqual(both.entries.map((entry) => entry.by).sort(), [userA, userB]);
      assert.deepEqual(await undoUpkeepEntries(worker.database, farmId, both), { ok: true });
      await sync(worker);
      await sync(owner);
      assert.deepEqual(await seenOn(owner, farmId, "cleaning"), ["Shelter A: due 2026-12-15, in 0 days"]);
      await settled(owner, worker);
      await server.close();
    });

    test(`done in one press on both phones (${ownerFirst ? "owner" : "worker"} first): each takes back their own press and leaves the other's`, async () => {
      for (const what of ["cleaning", "repair"]) {
        for (const heard of [false, true]) {
          const { server, farmId, owner, worker, shelter, pump } = await twoPhones();
          const [first, last] = ownerFirst ? [owner, worker] : [worker, owner];
          const [itemId, need] = what === "cleaning" ? [shelter, "done"] : [pump, "repair"];
          if (what === "repair") {
            await addUpkeepRecord(server, userA, farmId, pump, { kind: "problem", done_on: "2026-12-10" });
            await sync(first);
            await sync(last);
          }
          const pressed = async (phone) => {
            const noted = { id: nextId(), day: today };
            assert.deepEqual(await markUpkeepDone(phone.database, { ...noted, farmId, itemId, userId: phone.id, need }), { ok: true });
            return noted;
          };
          await pressed(first);
          await sync(first);
          // Having read it already, the second press writes nothing: it says the same.
          if (heard) await sync(last);
          const noted = await pressed(last);
          if (!heard) await sync(last);
          assert.deepEqual(await takeBackUpkeep(last.database, farmId, noted), heard ? { ok: true, stays: true } : { ok: true });
          for (const phone of [last, first, last]) await sync(phone);
          const records = (await serverRows(server, "upkeep_records")).filter(
            (row) => row.deleted_at === null && row.kind === (what === "repair" ? "repair" : "done"),
          );
          assert.deepEqual(
            records.map((row) => row.done_by),
            [first.id],
          );
          const seen = what === "cleaning" ? "Shelter A: due 2026-12-29, in 14 days, last 2026-12-15" : "Water pump: due 2027-01-10, in 26 days";
          for (const phone of [owner, worker]) assert.deepEqual(await seenOn(phone, farmId, what === "cleaning" ? "cleaning" : "equipment"), [seen]);
          await settled(owner, worker);
          await server.close();
        }
      }
    });

    // What was noted last of a day counts, not what reached the server last.
    for (const repairedAtNoon of [true, false]) {
      const story = repairedAtNoon ? "breaks again after its repair" : "is repaired after a second person says that it is broken";
      test(`a tool that ${story} on the same day, noted on two phones without a connection (${ownerFirst ? "owner" : "worker"} first)`, async () => {
        const { server, farmId, owner, worker, pump } = await twoPhones();
        await recordUpkeep(owner.database, {
          id: nextId(),
          farmId,
          itemId: pump,
          userId: userA,
          act: "problem",
          day: today,
          notes: "It leaks",
          at: `${today}T08:00:00.000Z`,
        });
        await sync(owner);
        await sync(worker);

        const [noon, evening] = [`${today}T12:00:00.000Z`, `${today}T18:00:00.000Z`];
        const repair = { id: nextId(), farmId, itemId: pump, userId: userA, need: "repair", day: today, at: repairedAtNoon ? noon : evening };
        const problem = {
          id: nextId(),
          farmId,
          itemId: pump,
          userId: userB,
          act: "problem",
          day: today,
          notes: "No water",
          at: repairedAtNoon ? evening : noon,
        };
        assert.deepEqual(await markUpkeepDone(owner.database, repair), { ok: true });
        assert.deepEqual(await recordUpkeep(worker.database, problem), { ok: true });

        const [first, last] = ownerFirst ? [owner, worker] : [worker, owner];
        for (const phone of [first, last, first]) {
          await sync(phone);
        }
        const order = repairedAtNoon ? ["problem", "repair", "problem"] : ["repair", "problem", "problem"];
        for (const phone of [owner, worker]) {
          const entry = await readUpkeepEntry(phone.database, farmId, pump, today);
          assert.equal(entry.problem?.recordId, repairedAtNoon ? problem.id : undefined);
          assert.deepEqual(
            entry.records.map((record) => record.act),
            order,
          );
        }
        // The morning summary of the server reads them in the same order.
        const { rows } = await server.query("select kind from public.upkeep_records order by done_on desc, created_at desc, id desc");
        assert.deepEqual(
          rows.map((row) => row.kind),
          order,
        );
        await settled(owner, worker);
        await server.close();
      });
    }

    test(`cleaned on different days without a connection (${ownerFirst ? "owner" : "worker"} first): both stay, and the later one counts`, async () => {
      const { server, farmId, owner, worker, shelter } = await twoPhones();
      await recordUpkeep(owner.database, { id: nextId(), farmId, itemId: shelter, userId: userA, act: "done", day: "2026-12-12", notes: "By hand" });
      await recordUpkeep(worker.database, { id: nextId(), farmId, itemId: shelter, userId: userB, act: "done", day: "2026-12-14", notes: null });
      const [first, last] = ownerFirst ? [owner, worker] : [worker, owner];
      for (const phone of [first, last, first]) {
        await sync(phone);
      }
      for (const phone of [owner, worker]) {
        assert.deepEqual(await seenOn(phone, farmId, "cleaning"), ["Shelter A: due 2026-12-28, in 13 days, last 2026-12-14"]);
        assert.equal((await readUpkeepEntry(phone.database, farmId, shelter, today)).records.length, 2);
      }
      await settled(owner, worker);
      await server.close();
    });

    test(`what is said of an entry on two phones merges column by column (${ownerFirst ? "owner" : "worker"} first), and both stopping it is one decision`, async () => {
      const { server, farmId, owner, worker, shelter } = await twoPhones();
      const values = { name: "Shelter A", species: null, everyDays: 14, firstDueOn: "2026-12-15", notes: null };
      const correct = async (phone, change) => {
        const opened = await readUpkeepEntry(phone.database, farmId, shelter, today);
        assert.deepEqual(await correctUpkeepItem(phone.database, farmId, shelter, { ...values, ...change, opened }), { ok: true });
      };
      await correct(owner, { everyDays: 7 });
      await correct(worker, { notes: "Straw out first" });
      await stopUpkeepItem(owner.database, farmId, shelter, "2026-12-14");
      await stopUpkeepItem(worker.database, farmId, shelter, "2026-12-15");
      const [first, last] = ownerFirst ? [owner, worker] : [worker, owner];
      for (const phone of [first, last, first]) {
        await sync(phone);
      }
      const day = ownerFirst ? "2026-12-14" : "2026-12-15";
      for (const phone of [owner, worker]) {
        const entry = await readUpkeepEntry(phone.database, farmId, shelter, today);
        assert.deepEqual([entry.everyDays, entry.notes, entry.stoppedOn, entry.refused], [7, "Straw out first", day, null]);
      }
      await settled(owner, worker);
      await server.close();
    });

    test(`an entry deleted on one phone while the other notes something for it (${ownerFirst ? "owner" : "worker"} first) is gone from both, and nothing is refused`, async () => {
      const { server, farmId, owner, worker, shelter } = await twoPhones();
      await removeUpkeepItem(owner.database, farmId, shelter);
      await markUpkeepDone(worker.database, { id: nextId(), farmId, itemId: shelter, userId: userB, need: "done", day: today });
      const [first, last] = ownerFirst ? [owner, worker] : [worker, owner];
      for (const phone of [first, last, first]) {
        await sync(phone);
      }
      for (const phone of [owner, worker]) {
        assert.deepEqual(await seenOn(phone, farmId, "cleaning"), []);
        assert.deepEqual(await readUpkeepDone(phone.database, farmId, today), []);
      }
      await settled(owner, worker);
      await server.close();
    });
  }

  const addDiesel = async ({ server, farmId, owner, worker }) => {
    const diesel = await addUpkeep(server, userA, farmId, { kind: "supply", name: "Diesel", every_days: null, unit: "L", low_stock: 5 });
    const bought = await addUpkeepRecord(server, userA, farmId, diesel, { kind: "purchase", quantity: 20, done_on: "2026-12-10" });
    await sync(owner);
    await sync(worker);
    return { diesel, bought };
  };
  const stockOn = async (phone, farmId) =>
    (await readUpkeepOverview(phone.database, farmId, "supply", today)).inUse.map(
      (upkeep) => `${upkeep.name}: ${upkeep.stock} ${upkeep.unit}, ${supplyStateOf(upkeep)}`,
    );

  for (const ownerFirst of [true, false]) {
    test(`fuel used and bought on both phones without a connection (${ownerFirst ? "owner" : "worker"} first): both agree on what is left`, async () => {
      const both = await twoPhones();
      const { server, farmId, owner, worker } = both;
      const { diesel } = await addDiesel(both);
      const note = (phone, act, quantity) =>
        recordUpkeep(phone.database, { id: nextId(), farmId, itemId: diesel, userId: phone.id, act, day: today, quantity, notes: null });
      await note(owner, "usage", 9.5);
      // The same quantity of the same day, by someone else: it was used twice.
      await note(worker, "usage", 9.5);
      await note(worker, "purchase", 3.25);
      // A new supply with what there is of it: the entry goes before its first purchase.
      const oil = { id: nextId(), farmId, userId: userB, kind: "supply", name: "Engine oil", species: null, everyDays: null, firstDueOn: today, unit: "cans" };
      await createUpkeepItem(worker.database, { ...oil, notes: null, openingStock: { recordId: nextId(), quantity: 2, day: today } });

      const [first, last] = ownerFirst ? [owner, worker] : [worker, owner];
      for (const phone of [first, last, first]) {
        await sync(phone);
      }
      for (const phone of [owner, worker]) {
        assert.deepEqual(await stockOn(phone, farmId), ["Diesel: 4.25 L, low", "Engine oil: 2 cans, ok"]);
      }
      assert.equal((await serverRows(server, "upkeep_records")).length, 5);
      await settled(owner, worker);
      await server.close();
    });
  }

  test("a purchase corrected to two quantities: the second person is told, and can take the farm's or keep their own", async () => {
    const both = await twoPhones();
    const { server, farmId, owner, worker } = both;
    const { bought } = await addDiesel(both);
    const correct = async (phone, quantity) => {
      const opened = await readUpkeepRecord(phone.database, farmId, bought);
      return correctUpkeepRecord(phone.database, farmId, bought, { day: opened.day, notes: opened.notes, quantity, opened });
    };
    await correct(owner, 25);
    await correct(worker, 30);
    await sync(owner);
    await sync(worker);
    assert.deepEqual(await countRefusedUpkeep(worker.database, farmId), { equipment: 0, cleaning: 0, supply: 1, washing: 0 });
    // Until they decide, both go by what the farm has.
    assert.deepEqual([await stockOn(owner, farmId), await stockOn(worker, farmId)], [["Diesel: 25 L, ok"], ["Diesel: 25 L, ok"]]);
    // Both quantities are there to compare.
    const { quantity, refused, accepted } = await readUpkeepRecord(worker.database, farmId, bought);
    assert.deepEqual([quantity, refused, accepted], [30, { isNew: false, removal: false }, { day: "2026-12-10", quantity: 25, notes: null }]);

    // Saved again as it is, the person has decided: theirs goes.
    assert.deepEqual(await correct(worker, 30), { ok: true });
    await sync(worker);
    await sync(owner);
    assert.deepEqual([await stockOn(owner, farmId), await stockOn(worker, farmId)], [["Diesel: 30 L, ok"], ["Diesel: 30 L, ok"]]);
    await settled(owner, worker);
    await server.close();
  });

  test("the same record corrected to two days: the second person is told, and can take the farm's day", async () => {
    const { server, farmId, owner, worker, shelter } = await twoPhones();
    const cleaned = await addUpkeepRecord(server, userA, farmId, shelter, { done_on: "2026-12-10" });
    await sync(owner);
    await sync(worker);
    await correctUpkeepRecord(owner.database, farmId, cleaned, { day: "2026-12-11", notes: null });
    await correctUpkeepRecord(worker.database, farmId, cleaned, { day: "2026-12-13", notes: null });
    await sync(owner);
    await sync(worker);

    assert.equal((await serverRows(server, "upkeep_records"))[0].done_on, "2026-12-11");
    assert.deepEqual(await countWaiting(worker.database, userB), { waiting: 0, refused: 1 });
    assert.deepEqual(await countRefusedUpkeep(worker.database, farmId), { equipment: 0, cleaning: 1, supply: 0, washing: 0 });
    const [upkeep] = (await readUpkeepOverview(worker.database, farmId, "cleaning", today)).inUse;
    assert.equal(upkeep.toReview, 1);
    const { day, accepted } = await readUpkeepRecord(worker.database, farmId, cleaned);
    assert.deepEqual([day, accepted], ["2026-12-13", { day: "2026-12-11", quantity: null, notes: null }]);

    await undoUpkeepRecordChange(worker.database, cleaned);
    assert.deepEqual(await seenOn(worker, farmId, "cleaning"), ["Shelter A: due 2026-12-25, in 10 days, last 2026-12-11"]);
    await sync(worker);
    await settled(owner, worker);
    await server.close();
  });

  test("a cleaning whose answer was lost is noted once, and taken back after that it stays taken back", async () => {
    const { server, farmId, owner, worker, shelter } = await twoPhones();
    let lost = false;
    const losing = {
      ...worker.calls,
      sendChange: async (request) => {
        const answer = await worker.calls.sendChange(request);
        if (request.table === "upkeep_records" && !lost) {
          lost = true;
          return { ok: false, error: "offline" };
        }
        return answer;
      },
    };
    await markUpkeepDone(worker.database, { id: nextId(), farmId, itemId: shelter, userId: userB, need: "done", day: today });
    assert.equal((await syncAccount(worker.database, losing, userB)).ok, false);
    assert.equal((await serverRows(server, "upkeep_records")).length, 1, "it had arrived");
    const [noted] = await readUpkeepDone(worker.database, farmId, today);
    assert.deepEqual(await undoUpkeepEntries(worker.database, farmId, noted), { ok: true });
    await sync(worker);
    await sync(worker);
    await sync(owner);

    const rows = await serverRows(server, "upkeep_records");
    assert.deepEqual([rows.length, rows[0].deleted_at !== null], [1, true]);
    for (const phone of [owner, worker]) {
      assert.deepEqual(await seenOn(phone, farmId, "cleaning"), ["Shelter A: due 2026-12-15, in 0 days"]);
    }
    await settled(owner, worker);
    await server.close();
  });

  test("the phone and the morning summary agree on what is due", async () => {
    const { server, farmId, owner } = await twoPhones();
    const day = (await server.query("select current_date::text as today")).rows[0].today;
    // Every entry of the farm in the states the summary tells apart, by days from the server's own day.
    const from = async (days) => (await server.query("select (current_date + $1::int)::text as day", [days])).rows[0].day;
    const add = async (values, ...records) => {
      const id = await addUpkeep(server, userA, farmId, { ...values, first_due_on: await from(values.first_due_on ?? 0) });
      for (const [kind, days] of records) {
        await addUpkeepRecord(server, userA, farmId, id, { kind, done_on: await from(days) });
      }
    };
    await server.query("update public.upkeep_items set deleted_at = now()");
    await add({ first_due_on: -3 });
    await add({ first_due_on: 0 });
    await add({ first_due_on: 1 });
    await add({ first_due_on: -40 }, ["done", -14]);
    await add({ first_due_on: -40 }, ["done", -13]);
    await add({ kind: "equipment", first_due_on: 3 });
    await add({ kind: "equipment", first_due_on: 4 });
    await add({ kind: "equipment", every_days: null }, ["problem", -2]);
    await add({ kind: "equipment", every_days: null }, ["problem", -2], ["repair", -1]);
    await add({ kind: "equipment", every_days: 90 }, ["problem", -2], ["done", 0]);
    // Supplies: one that nobody has counted nor bought, used up, at the warning, over it, and one without a warning.
    for (const [low_stock, ...quantities] of [[5], [null, 20, -20], [5, 20, -15], [5, 20, -14.99], [null, 20, -19.99]]) {
      const id = await addUpkeep(server, userA, farmId, { kind: "supply", every_days: null, unit: "L", low_stock });
      for (const quantity of quantities) {
        await addUpkeepRecord(server, userA, farmId, id, { kind: quantity > 0 ? "purchase" : "usage", quantity: Math.abs(quantity), done_on: day });
      }
    }
    await server.query(
      "insert into public.push_tokens (user_id, farm_id, device_id, token, platform) values ($1, $2, 'phone', 'ExponentPushToken[test]', 'android')",
      [userA, farmId],
    );
    await syncAccount(owner.database, owner.calls, userA);

    const due = await readUpkeepDue(owner.database, farmId, day);
    const soon = await from(3);
    const counted = {
      cleaning: due.filter((one) => one.kind === "cleaning" && one.day <= day).length,
      equipment: new Set(due.filter((one) => one.kind === "equipment" && one.day <= soon).map((one) => one.itemId)).size,
      feed: due.filter((one) => one.need === "buy").length,
    };
    const summary = (await server.query("select cleaning, equipment, feed from public.daily_reminders()")).rows[0];
    assert.deepEqual({ cleaning: Number(summary.cleaning), equipment: Number(summary.equipment), feed: Number(summary.feed) }, counted);
    assert.deepEqual(counted, { cleaning: 3, equipment: 3, feed: 2 });
    await server.close();
  });
});
