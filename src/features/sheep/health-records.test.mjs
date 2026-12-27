// Checks what the screens read and write about the health of an animal in the
// phone's database, on a real SQLite (Node's own): the events in order, the
// withdrawal period and what is due, the flags of the list, an event recorded,
// corrected and removed, and the same sent to a real Postgres in memory.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { userA, userB } from "../../../supabase/tests/server-database.mjs";
import { claimFor } from "../../lib/db/account.ts";
import { countWaiting } from "../../lib/sync/local-changes.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import {
  addHealthRecord,
  addSheep,
  changesFor,
  createFarm,
  join,
  newServer,
  openPhone,
  pagesFor,
  serverRows,
} from "../../lib/sync/testing/phone-and-server.mjs";
import {
  correctHealth,
  dueStatusOf,
  groupHealth,
  healthFlagOf,
  healthTables,
  latestOfEachCare,
  nextDueOf,
  questionKindOf,
  readHealth,
  readHealthEntry,
  readHealthFlags,
  recordHealth,
  removeHealth,
  undoHealthChange,
  withdrawalOf,
} from "./health-records.ts";

const awa = "aaaaaaaa-0000-4000-8000-000000000001";
const moussa = "bbbbbbbb-0000-4000-8000-000000000002";
const baobab = "11111111-0000-4000-8000-00000000000a";
const niayes = "22222222-0000-4000-8000-00000000000b";
const noon = "2026-12-13T12:00:00.000Z";
const today = "2026-12-09";

// Ids as the phone makes them, one per row of a test.
let made = 0;
const nextId = () => `4ea17400-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;

// A phone that is Awa's, with her farm and a worker in it, and a second farm.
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
  await database.run("insert into farm_members (farm_id, user_id, role, name, created_at, updated_at) values (?, ?, 'worker', 'Moussa', ?, ?)", [
    baobab,
    moussa,
    noon,
    noon,
  ]);
  return database;
}

// An animal and an event as the server gave them, written straight into the phone's tables.
const fromServer = (database, values) => {
  const row = { id: nextId(), farm_id: baobab, tag_number: "0231", sex: "female", status: "alive", created_at: noon, updated_at: noon, ...values };
  const columns = Object.keys(row);
  return database.run(`insert into sheep (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`, Object.values(row)).then(() => row.id);
};
const cared = (database, sheepId, values) => {
  const row = {
    id: nextId(),
    farm_id: baobab,
    sheep_id: sheepId,
    kind: "vaccination",
    title: "Sheep pox",
    recorded_on: "2026-06-14",
    next_due_on: null,
    withdrawal_until: null,
    notes: null,
    created_at: noon,
    updated_at: noon,
    ...values,
  };
  const columns = Object.keys(row);
  return database
    .run(`insert into sheep_health_records (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`, Object.values(row))
    .then(() => row.id);
};
const event = (sheepId, values) => ({
  id: nextId(),
  farmId: baobab,
  sheepId,
  userId: awa,
  kind: "vaccination",
  title: "Sheep pox",
  day: "2026-12-09",
  nextDueOn: null,
  withdrawalUntil: null,
  notes: null,
  at: noon,
  ...values,
});
const healthRow = (database, id) =>
  database.first(
    "select sheep_id, farm_id, kind, title, recorded_on, next_due_on, withdrawal_until, notes, created_at, deleted_at, local_state, local_changes from sheep_health_records where id = ?",
    [id],
  );

// The records as the pure functions see them, from a few values.
const record = (values) => ({
  id: nextId(),
  sheepId: "x",
  kind: "vaccination",
  title: "Sheep pox",
  day: "2026-06-14",
  nextDueOn: null,
  withdrawalUntil: null,
  notes: null,
  refused: null,
  ...values,
});

describe("what the events say of an animal", () => {
  test("the withdrawal period is the one that ends last, with the treatment it comes from, and none once it has passed", () => {
    const records = [
      record({ kind: "treatment", title: "Oxytetracycline", day: "2026-12-06", withdrawalUntil: "2026-12-20" }),
      record({ kind: "treatment", title: "Ivermectin", day: "2026-12-01", withdrawalUntil: "2026-12-28" }),
      record({ kind: "treatment", title: "Old one", day: "2026-11-01", withdrawalUntil: "2026-11-20" }),
    ];
    assert.deepEqual(withdrawalOf(records, today), { until: "2026-12-28", day: "2026-12-01", title: "Ivermectin" });
    assert.deepEqual(withdrawalOf(records, "2026-12-28"), { until: "2026-12-28", day: "2026-12-01", title: "Ivermectin" }, "the last day counts");
    assert.equal(withdrawalOf(records, "2026-12-29"), null);
    assert.equal(withdrawalOf([], today), null);
    assert.equal(
      withdrawalOf([record({ withdrawalUntil: "2026-12-20", refused: { isNew: false, removal: true } })], today),
      null,
      "an event removed on this phone no longer counts",
    );
  });

  test("the latest event of each vaccine says when the next is due; an older one of the same vaccine says nothing", () => {
    const old = record({ day: "2026-06-14", nextDueOn: "2026-12-14" });
    const again = record({ title: "sheep pox ", day: "2026-12-14", nextDueOn: "2027-06-14" });
    const ppr = record({ title: "PPR", day: "2026-03-01", nextDueOn: "2027-03-01" });
    const wormed = record({ kind: "deworming", title: "Albendazole", day: "2026-09-01", nextDueOn: "2026-12-01" });
    const records = [old, again, ppr, wormed];

    assert.deepEqual(
      latestOfEachCare(records).map((found) => found.id),
      [again.id, wormed.id, ppr.id],
    );
    assert.equal(dueStatusOf(old, records, today), null);
    assert.deepEqual(dueStatusOf(again, records, "2026-12-15"), { record: again, day: "2027-06-14", daysLeft: 181, status: "upToDate" });
    assert.deepEqual(dueStatusOf(wormed, records, today), { record: wormed, day: "2026-12-01", daysLeft: -8, status: "overdue" });
    assert.deepEqual(nextDueOf(records, today), { record: wormed, day: "2026-12-01", daysLeft: -8, status: "overdue" }, "the soonest, overdue first");
    assert.deepEqual(nextDueOf([ppr, again], today)?.day, "2027-03-01");
    assert.equal(nextDueOf([record({ kind: "vet_visit", title: "Check" })], today), null);
  });

  test("care that is still to be checked settles nothing: what was due before it stays due", () => {
    // Ticked on a task that had changed: the server keeps what was reported beside what the task plans.
    const toCheck = {
      wasDue: null,
      nowDue: null,
      wasUntil: null,
      nowUntil: null,
      wasKind: "vaccination",
      wasTitle: "PPR",
      nowKind: "vaccination",
      nowTitle: "Sheep pox",
    };
    const due = record({ day: "2026-06-14", nextDueOn: "2026-12-12" });
    const unconfirmed = record({ day: "2026-12-08", nextDueOn: "2027-06-08", review: toCheck });
    const records = [unconfirmed, due];

    assert.deepEqual(
      latestOfEachCare(records).map((found) => found.id),
      [unconfirmed.id, due.id],
      "both still say something of the sheep pox",
    );
    assert.deepEqual(nextDueOf(records, today), { record: due, day: "2026-12-12", daysLeft: 3, status: "dueSoon" });
    assert.deepEqual(dueStatusOf(due, records, today)?.day, "2026-12-12", "the older event still shows what is due");
    assert.deepEqual(dueStatusOf(unconfirmed, records, today)?.day, "2027-06-08");
    assert.deepEqual(healthFlagOf(records, today), { kind: "due", care: "vaccination", day: "2026-12-12", daysLeft: 3 });

    // Once a person has confirmed it, it is the latest sheep pox like any other.
    const confirmed = { ...unconfirmed, review: undefined };
    assert.deepEqual(
      latestOfEachCare([confirmed, due]).map((found) => found.id),
      [confirmed.id],
    );
    assert.equal(nextDueOf([confirmed, due], today)?.day, "2027-06-08");
    assert.equal(dueStatusOf(due, [confirmed, due], today), null);
    // Dates to check alone do not put the care itself in doubt.
    const datesOnly = { ...unconfirmed, review: { wasDue: null, nowDue: "2027-06-08", wasUntil: null, nowUntil: null } };
    assert.equal(nextDueOf([datesOnly, due], today)?.day, "2027-06-08");
  });

  test("of one day, the care noted last says when the next is due, whoever wrote down the moment", () => {
    const first = record({ id: "a", day: "2026-12-08", nextDueOn: "2026-12-20", notedAt: "2026-12-08T10:00:00.123Z" });
    // The server writes a moment to the millionth of a second and without the zeros at its end, the phone to the thousandth.
    const later = record({ id: "b", day: "2026-12-08", nextDueOn: "2027-06-08", notedAt: "2026-12-08T10:00:00.123456+00:00" });
    for (const records of [
      [first, later],
      [later, first],
    ]) {
      assert.equal(nextDueOf(records, today)?.day, "2027-06-08");
    }
    // The same moment, written in both ways: the ids decide, as on the server.
    const phone = record({ id: "c", day: "2026-12-08", nextDueOn: "2026-12-20", notedAt: "2026-12-08T10:00:00.120Z" });
    const server = record({ id: "d", day: "2026-12-08", nextDueOn: "2027-06-08", notedAt: "2026-12-08T10:00:00.12+00:00" });
    for (const records of [
      [phone, server],
      [server, phone],
    ]) {
      assert.equal(nextDueOf(records, today)?.day, "2027-06-08");
    }
  });

  test("an event that the server refused as a new one ends no reminder, and still holds the animal back", () => {
    const due = record({ day: "2026-06-14", nextDueOn: "2026-12-12" });
    const refused = record({
      day: "2026-12-08",
      nextDueOn: "2027-06-08",
      withdrawalUntil: "2026-12-20",
      refused: { isNew: true, removal: false },
    });
    const records = [refused, due];
    assert.equal(nextDueOf(records, today)?.day, "2026-12-12");
    assert.equal(dueStatusOf(refused, records, today), null, "the farm plans nothing by it");
    assert.equal(withdrawalOf(records, today)?.until, "2026-12-20");
    // While it only waits to be sent, it counts.
    assert.equal(nextDueOf([{ ...refused, refused: null }, due], today)?.day, "2027-06-08");
  });

  test("the words around a question follow what its two sides are", () => {
    const dates = { wasDue: null, nowDue: null, wasUntil: "2026-12-22", nowUntil: "2027-01-05" };
    const care = { ...dates, wasKind: "vaccination", wasTitle: "PPR", nowKind: "vaccination", nowTitle: "Sheep pox" };
    assert.equal(questionKindOf(record({})), null);
    assert.equal(questionKindOf(record({ review: dates })), "dates");
    assert.equal(questionKindOf(record({ title: "PPR", review: care })), "plan", "the event says what was reported: the other side is only planned");
    assert.equal(questionKindOf(record({ title: "PPR", review: { ...care, nowKind: null, nowTitle: null } })), "plan", "also when the task plans nothing");
    assert.equal(questionKindOf(record({ title: "Sheep pox", review: care })), "reports", "the event says one report, the other side is another");
    assert.equal(questionKindOf(record({ review: { ...dates, wasDay: "2026-12-19", nowDay: "2026-12-18" } })), "reports");
    assert.equal(questionKindOf(record({ title: "PPR", review: { ...care, choices: true } })), "answers");
  });

  test("due within a week is said so, and the flag of the list puts a withdrawal before what is due", () => {
    const pox = record({ day: "2026-06-14", nextDueOn: "2026-12-14" });
    assert.equal(dueStatusOf(pox, [pox], "2026-12-07").status, "dueSoon", "seven days before");
    assert.equal(dueStatusOf(pox, [pox], "2026-12-06").status, "upToDate", "eight days before");
    assert.equal(dueStatusOf(pox, [pox], "2026-12-14").status, "dueSoon", "the day itself");
    assert.equal(dueStatusOf(pox, [pox], "2026-12-15").status, "overdue");

    const treated = record({ kind: "treatment", title: "Oxytetracycline", day: "2026-12-06", withdrawalUntil: "2026-12-20" });
    assert.deepEqual(healthFlagOf([pox, treated], today), { kind: "withdrawal", until: "2026-12-20" });
    assert.deepEqual(healthFlagOf([pox], today), { kind: "due", care: "vaccination", day: "2026-12-14", daysLeft: 5 });
    assert.equal(healthFlagOf([pox], "2026-11-01"), null, "nothing to say while it is far");
    assert.equal(healthFlagOf([], today), null);
  });

  test("the three parts of the health section", () => {
    const groups = groupHealth([
      record({ kind: "vet_visit", title: "Lameness" }),
      record({ kind: "deworming", title: "Albendazole" }),
      record({ kind: "treatment", title: "Oxytetracycline" }),
      record({ title: "PPR" }),
    ]);
    assert.deepEqual(Object.fromEntries(Object.entries(groups).map(([group, records]) => [group, records.map((found) => found.title)])), {
      vaccines: ["PPR"],
      treatments: ["Albendazole", "Oxytetracycline"],
      vetVisits: ["Lameness"],
    });
  });
});

describe("the health events read from the phone", () => {
  test("a day whose correction was refused goes back among those of its day, in the order they were noted", async () => {
    const database = await phoneWithFarm();
    const sheepId = await fromServer(database, {});
    await cared(database, sheepId, { recorded_on: "2026-12-08", next_due_on: "2026-12-11", created_at: "2026-12-08T09:00:00.000000+00:00" });
    // Noted an hour later for the same day. This phone has moved it to the day before, which the farm has not taken.
    await cared(database, sheepId, {
      recorded_on: "2026-12-07",
      next_due_on: "2026-12-14",
      created_at: "2026-12-08T10:00:00.000000+00:00",
      local_state: "refused",
      local_error: '{"code":"conflict"}',
      local_changes: '{"recorded_on":"2026-12-08"}',
    });
    const records = await readHealth(database, baobab, sheepId);
    assert.equal(nextDueOf(records, today)?.day, "2026-12-14", "by the event noted last");
    assert.deepEqual((await readHealthFlags(database, baobab, today))[sheepId], { kind: "due", care: "vaccination", day: "2026-12-14", daysLeft: 5 });
  });

  test("are the animal's, the latest first, without the removed ones, with the server's refusal", async () => {
    const database = await phoneWithFarm();
    const sheepId = await fromServer(database, {});
    const other = await fromServer(database, { tag_number: "0150", sex: "male" });
    const pox = await cared(database, sheepId, { next_due_on: "2026-12-14" });
    const treated = await cared(database, sheepId, {
      kind: "treatment",
      title: "Oxytetracycline",
      recorded_on: "2026-12-06",
      withdrawal_until: "2026-12-20",
      notes: "foot rot",
    });
    await cared(database, sheepId, { title: "Removed", recorded_on: "2026-12-07", deleted_at: noon });
    const refused = await cared(database, sheepId, {
      title: "Refused",
      recorded_on: "2026-12-08",
      local_state: "refused",
      local_revision: 1,
      local_changes: "{}",
    });
    await cared(database, other, { title: "Of the ram" });

    const records = await readHealth(database, baobab, sheepId);

    assert.deepEqual(
      records.map((found) => [found.id, found.title, found.day]),
      [
        [refused, "Refused", "2026-12-08"],
        [treated, "Oxytetracycline", "2026-12-06"],
        [pox, "Sheep pox", "2026-06-14"],
      ],
    );
    assert.deepEqual(records[1], {
      id: treated,
      sheepId,
      kind: "treatment",
      title: "Oxytetracycline",
      day: "2026-12-06",
      nextDueOn: null,
      withdrawalUntil: "2026-12-20",
      notes: "foot rot",
      notedAt: noon,
      refused: null,
    });
    assert.deepEqual(records[0].refused, { isNew: false, removal: false });
    assert.deepEqual(await readHealth(database, niayes, sheepId), [], "nothing from another farm");
    assert.equal((await readHealthEntry(database, baobab, pox))?.nextDueOn, "2026-12-14");
    assert.equal(await readHealthEntry(database, baobab, "no-such-id"), null);
    assert.equal(healthTables.includes("sheep_health_records"), true);
  });

  test("the flags of the flock come in one reading, for the animals that have something to say", async () => {
    const database = await phoneWithFarm();
    const treated = await fromServer(database, {});
    const due = await fromServer(database, { tag_number: "0302" });
    const fine = await fromServer(database, { tag_number: "0150", sex: "male" });
    const gone = await fromServer(database, { tag_number: "0001", status: "sold" });
    await cared(database, treated, { next_due_on: "2026-12-14" });
    await cared(database, treated, { kind: "treatment", title: "Oxytetracycline", recorded_on: "2026-12-06", withdrawal_until: "2026-12-20" });
    await cared(database, due, { kind: "deworming", title: "Albendazole", recorded_on: "2026-09-01", next_due_on: "2026-12-01" });
    await cared(database, fine, { title: "PPR", next_due_on: "2027-03-01" });
    await cared(database, gone, { title: "PPR", next_due_on: "2026-12-10" });
    await cared(database, due, { title: "Removed", next_due_on: "2026-12-01", deleted_at: noon });

    const flags = await readHealthFlags(database, baobab, today);

    assert.deepEqual(flags, {
      [treated]: { kind: "withdrawal", until: "2026-12-20" },
      [due]: { kind: "due", care: "deworming", day: "2026-12-01", daysLeft: -8 },
      [gone]: { kind: "due", care: "vaccination", day: "2026-12-10", daysLeft: 1 },
    });
    assert.deepEqual(await readHealthFlags(database, niayes, today), {});
  });
});

describe("a health event entered on this phone", () => {
  test("is written whole, shows at once and waits to be sent", async () => {
    const database = await phoneWithFarm();
    const sheepId = await fromServer(database, { birth_date: "2024-09-12" });

    assert.deepEqual(await recordHealth(database, event(sheepId, { title: " Sheep pox ", nextDueOn: "2027-06-09", notes: "  " })), { ok: true });

    const [recorded] = await readHealth(database, baobab, sheepId);
    assert.deepEqual(
      [recorded.kind, recorded.title, recorded.day, recorded.nextDueOn, recorded.withdrawalUntil, recorded.notes],
      ["vaccination", "Sheep pox", "2026-12-09", "2027-06-09", null, null],
    );
    const row = await healthRow(database, recorded.id);
    assert.deepEqual([row.sheep_id, row.farm_id, row.created_at, row.deleted_at, row.local_state], [sheepId, baobab, noon, null, "pending"]);
    assert.deepEqual(await countWaiting(database, awa), { waiting: 1, refused: 0 });
  });

  test("refuses what the screen checks first, and what needs the animal", async () => {
    const database = await phoneWithFarm();
    const sheepId = await fromServer(database, { birth_date: "2024-09-12" });

    await assert.rejects(recordHealth(database, event(sheepId, { kind: "surgery" })), /kind/);
    await assert.rejects(recordHealth(database, event(sheepId, { title: "   " })), /title/);
    await assert.rejects(recordHealth(database, event(sheepId, { title: "x".repeat(81) })), /title/);
    await assert.rejects(recordHealth(database, event(sheepId, { day: "2026-02-30" })), /day/);
    await assert.rejects(recordHealth(database, event(sheepId, { nextDueOn: "2026-12-08" })), /not before/);
    await assert.rejects(recordHealth(database, event(sheepId, { withdrawalUntil: "yesterday" })), /not before/);
    await assert.rejects(recordHealth(database, event(sheepId, { notes: "x".repeat(1001) })), /Notes/);
    assert.deepEqual(await recordHealth(database, event(sheepId, { day: "2024-09-11" })), { ok: false, error: "dayBeforeBirth" });
    assert.deepEqual(await recordHealth(database, event("no-such-animal", {})), { ok: false, error: "notHere" });
    assert.deepEqual(await recordHealth(database, event(sheepId, { userId: "someone-else" })), { ok: false, error: "notHere" });
    assert.deepEqual(await recordHealth(database, event(sheepId, { farmId: niayes })), { ok: false, error: "notHere" }, "the animal is not in that farm");
    assert.deepEqual(await readHealth(database, baobab, sheepId), []);
  });

  test("is corrected, removed, and given up", async () => {
    const database = await phoneWithFarm();
    const sheepId = await fromServer(database, { birth_date: "2024-09-12" });
    const pox = await cared(database, sheepId, { next_due_on: "2026-12-14" });
    const entry = { kind: "vaccination", title: "Sheep pox", day: "2026-06-14", nextDueOn: "2026-12-21", withdrawalUntil: null, notes: "booster planned" };

    assert.deepEqual(await correctHealth(database, baobab, pox, entry), { ok: true });
    assert.deepEqual(await correctHealth(database, baobab, pox, { ...entry, day: "2024-01-01" }), { ok: false, error: "dayBeforeBirth" });
    assert.deepEqual(await correctHealth(database, niayes, pox, entry), { ok: false, error: "notHere" });
    await assert.rejects(correctHealth(database, baobab, pox, { ...entry, nextDueOn: "2026-06-13" }), /not before/);
    const corrected = await healthRow(database, pox);
    assert.deepEqual([corrected.next_due_on, corrected.notes, corrected.local_state], ["2026-12-21", "booster planned", "pending"]);
    assert.deepEqual(JSON.parse(corrected.local_changes), { next_due_on: "2026-12-14", notes: null }, "the values the server had");

    assert.equal(await undoHealthChange(database, pox), true);
    assert.deepEqual([(await healthRow(database, pox)).next_due_on, (await healthRow(database, pox)).local_state], ["2026-12-14", "synced"]);

    assert.deepEqual(await removeHealth(database, baobab, pox, noon), { ok: true });
    assert.deepEqual(await removeHealth(database, baobab, pox, noon), { ok: false, error: "notHere" });
    assert.deepEqual(await readHealth(database, baobab, sheepId), []);
    assert.equal((await healthRow(database, pox)).deleted_at, noon, "kept for the sync, marked");
  });

  test("reaches the server whole and comes back to every phone of the farm", async () => {
    const server = await newServer();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    const sheepId = await addSheep(server, userA, farmId, { tag_number: "0231", name: "Awa", birth_date: "2024-09-12" });
    await addHealthRecord(server, userB, farmId, sheepId, { kind: "deworming", title: "Albendazole", recorded_on: "2026-09-01", next_due_on: "2026-12-01" });

    // Awa's phone, which knows the farm.
    const database = await openPhone();
    await claimFor(database, userA);
    assert.deepEqual(await syncAccount(database, { fetchPage: pagesFor(server, userA), sendChange: changesFor(server, userA) }, userA), { ok: true });
    assert.deepEqual(
      await recordHealth(database, {
        ...event(sheepId, { kind: "treatment", title: "Oxytetracycline", day: "2026-12-06", withdrawalUntil: "2026-12-20", notes: "foot rot" }),
        farmId,
        userId: userA,
      }),
      { ok: true },
    );
    assert.deepEqual(healthFlagOf(await readHealth(database, farmId, sheepId), today), { kind: "withdrawal", until: "2026-12-20" });
    assert.deepEqual(await syncAccount(database, { fetchPage: pagesFor(server, userA), sendChange: changesFor(server, userA) }, userA), { ok: true });

    const onServer = await serverRows(server, "sheep_health_records");
    assert.deepEqual(onServer.map((row) => [row.kind, row.title, row.recorded_on, row.next_due_on, row.withdrawal_until, row.notes]).sort(), [
      ["deworming", "Albendazole", "2026-09-01", "2026-12-01", null, null],
      ["treatment", "Oxytetracycline", "2026-12-06", null, "2026-12-20", "foot rot"],
    ]);
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });

    // Moussa's phone gets both, and the same flag.
    const workerPhone = await openPhone();
    await claimFor(workerPhone, userB);
    assert.deepEqual(await syncAccount(workerPhone, { fetchPage: pagesFor(server, userB), sendChange: changesFor(server, userB) }, userB), { ok: true });
    assert.equal((await readHealth(workerPhone, farmId, sheepId)).length, 2);
    assert.deepEqual(Object.values(await readHealthFlags(workerPhone, farmId, today)), [{ kind: "withdrawal", until: "2026-12-20" }]);
    await server.close();
  });

  // Two people note the same vaccine of one animal on one day. What was noted
  // last says when the next is due, not what reached the server last.
  for (const earlierFirst of [true, false]) {
    for (const [what, earlier, later] of [
      ["a next day, then none", "2026-12-12", null],
      ["none, then a next day", null, "2026-12-12"],
    ]) {
      test(`noted twice on one day on two phones without a connection: ${what}, the earlier note synced first: ${earlierFirst}`, async () => {
        const server = await newServer();
        const farmId = await createFarm(server, userA, "Baobab Farm");
        await join(server, userA, farmId, userB, "Moussa");
        const sheepId = await addSheep(server, userA, farmId, { tag_number: "0231" });
        const phone = async (id) => {
          const database = await openPhone();
          const sync = async () =>
            assert.deepEqual(await syncAccount(database, { fetchPage: pagesFor(server, id), sendChange: changesFor(server, id) }, id), { ok: true });
          await sync();
          return { id, database, sync };
        };
        const notes = ({ id, database }, nextDueOn, at) =>
          recordHealth(database, { ...event(sheepId, { title: "PPR", day: today, nextDueOn }), farmId, userId: id, at });
        const [awas, moussas] = [await phone(userA), await phone(userB)];
        assert.deepEqual(await notes(awas, earlier, `${today}T08:00:00.000Z`), { ok: true });
        assert.deepEqual(await notes(moussas, later, `${today}T18:00:00.000Z`), { ok: true });
        for (const each of earlierFirst ? [awas, moussas, awas] : [moussas, awas, moussas]) await each.sync();

        for (const { id, database } of [awas, moussas]) {
          const records = await readHealth(database, farmId, sheepId);
          assert.deepEqual(
            records.map((record) => record.nextDueOn),
            [later, earlier],
            "the last note stands first on the card",
          );
          assert.equal(nextDueOf(records, today)?.day ?? null, later);
          assert.equal((await readHealthFlags(database, farmId, today))[sheepId]?.day ?? null, later);
          assert.deepEqual(await countWaiting(database, id), { waiting: 0, refused: 0 });
        }
        // The morning summary of the server reads them in the same order.
        const { rows } = await server.query(
          "select next_due_on::text as due from public.sheep_health_records order by recorded_on desc, created_at desc, id desc",
        );
        assert.deepEqual(
          rows.map((row) => row.due),
          [later, earlier],
        );
        await server.close();
      });
    }
  }
});

describe("an event whose correction the server refused", () => {
  const farmCare = { kind: "vaccination", title: "Sheep pox", day: "2026-06-14", nextDueOn: null, withdrawalUntil: null };
  const refusedCorrection = { isNew: false, removal: false };

  test("holds the animal back until the later of the two days, and gives the farm's care and reminder", () => {
    const shorter = record({
      title: "Mine",
      withdrawalUntil: "2026-12-20",
      nextDueOn: "2027-03-01",
      refused: refusedCorrection,
      accepted: { ...farmCare, title: "Farm's", withdrawalUntil: "2027-01-05", nextDueOn: "2026-12-12" },
    });
    const longer = { ...shorter, withdrawalUntil: "2027-01-20" };
    const cleared = { ...shorter, withdrawalUntil: null };
    assert.equal(withdrawalOf([shorter], today).until, "2027-01-05");
    assert.equal(withdrawalOf([longer], today).until, "2027-01-20");
    assert.equal(withdrawalOf([cleared], today).until, "2027-01-05");
    const due = nextDueOf([shorter], today);
    assert.deepEqual([due.record.title, due.day], ["Farm's", "2026-12-12"]);
  });

  test("still holds the animal back when the farm has no withdrawal and this phone has one", () => {
    const mine = record({ withdrawalUntil: "2026-12-20", refused: refusedCorrection, accepted: farmCare });
    assert.equal(withdrawalOf([mine], today).until, "2026-12-20");
  });

  test("counts as the farm has it while the removal typed here is refused", () => {
    const removedHere = record({ refused: { isNew: false, removal: true }, accepted: { ...farmCare, withdrawalUntil: "2026-12-20" } });
    assert.equal(withdrawalOf([removedHere], today).until, "2026-12-20");
  });

  test("holds the animal back when the farm removed it, and settles no reminder", () => {
    const older = record({ day: "2026-01-10", nextDueOn: "2026-12-10" });
    const corrected = record({ day: "2026-06-14", withdrawalUntil: "2026-12-20", refused: refusedCorrection, accepted: "removed" });
    assert.equal(withdrawalOf([corrected, older], today).until, "2026-12-20");
    assert.equal(nextDueOf([corrected, older], today).record.id, older.id);
  });

  test("is read with the farm's version beside this phone's, and only then", async () => {
    const database = await phoneWithFarm();
    const sheepId = await fromServer(database, {});
    const corrected = await cared(database, sheepId, {
      withdrawal_until: "2026-12-20",
      local_state: "refused",
      local_changes: JSON.stringify({ withdrawal_until: "2027-01-05" }),
    });
    const removedByFarm = await cared(database, sheepId, {
      recorded_on: "2026-05-01",
      notes: "Mine",
      local_state: "refused",
      local_changes: JSON.stringify({ notes: null, deleted_at: noon }),
    });
    const plain = await cared(database, sheepId, { recorded_on: "2026-04-01" });
    const byId = new Map((await readHealth(database, baobab, sheepId)).map((one) => [one.id, one]));
    assert.deepEqual(byId.get(corrected).accepted, { ...farmCare, withdrawalUntil: "2027-01-05" });
    assert.equal(byId.get(corrected).withdrawalUntil, "2026-12-20");
    assert.equal(byId.get(removedByFarm).accepted, "removed");
    assert.equal("accepted" in byId.get(plain), false);
    assert.deepEqual(await readHealthFlags(database, baobab, today), { [sheepId]: { kind: "withdrawal", until: "2027-01-05" } });
  });

  test("shows the farm's notes when this phone changed them, also when it has none", async () => {
    const database = await phoneWithFarm();
    const sheepId = await fromServer(database, {});
    const notesOnly = (before) => cared(database, sheepId, { notes: "Mine", local_state: "refused", local_changes: JSON.stringify(before) });
    const others = await notesOnly({ notes: "Left side" });
    const none = await notesOnly({ notes: null });
    const sameNotes = await notesOnly({ withdrawal_until: "2027-01-05" });
    const byId = new Map((await readHealth(database, baobab, sheepId)).map((one) => [one.id, one]));
    assert.deepEqual(byId.get(others).accepted, { ...farmCare, notes: "Left side" });
    assert.deepEqual(byId.get(none).accepted, { ...farmCare, notes: null });
    assert.deepEqual(byId.get(sameNotes).accepted, { ...farmCare, withdrawalUntil: "2027-01-05" });
    assert.equal(byId.get(none).notes, "Mine");
  });

  test("is not written over by a form that was opened before the event changed", async () => {
    const database = await phoneWithFarm();
    const sheepId = await fromServer(database, {});
    const id = await cared(database, sheepId, {});
    const opened = await readHealthEntry(database, baobab, id);
    const entry = { kind: "vaccination", title: "Sheep pox", day: "2026-06-14", nextDueOn: null, withdrawalUntil: null, notes: "Left side" };
    await database.run("update sheep_health_records set withdrawal_until = '2027-01-05' where id = ?", [id]);
    assert.deepEqual(await correctHealth(database, baobab, id, { ...entry, opened }), { ok: false, error: "changed" });
    const kept = await healthRow(database, id);
    assert.deepEqual([kept.withdrawal_until, kept.notes, kept.local_state], ["2027-01-05", null, "synced"]);
    const reopened = await readHealthEntry(database, baobab, id);
    assert.deepEqual(await correctHealth(database, baobab, id, { ...entry, withdrawalUntil: "2027-01-05", opened: reopened }), { ok: true });
    assert.equal((await healthRow(database, id)).notes, "Left side");
  });
});
