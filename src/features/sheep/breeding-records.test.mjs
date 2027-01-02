// Checks what the screens read and write about the breeding in the phone's
// database, on a real SQLite (Node's own): the matings with their animals,
// where a gestation stands, the numbers of the herd, a mating recorded,
// corrected and removed, a birth that enters the lambs, and the same sent to
// a real Postgres in memory.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { userA, userB } from "../../../supabase/tests/server-database.mjs";
import { claimFor } from "../../lib/db/account.ts";
import { countWaiting } from "../../lib/sync/local-changes.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import { addMating, addSheep, changesFor, createFarm, join, newServer, openPhone, pagesFor, serverRows } from "../../lib/sync/testing/phone-and-server.mjs";
import {
  breedingSummary,
  breedingTables,
  correctMating,
  gestationDays,
  gestationOf,
  openMatingOf,
  readCarrying,
  readMatingEntry,
  readMatings,
  readMatingsOf,
  recordBirth,
  recordMating,
  removeMating,
  undoMatingChange,
  upcomingLambings,
} from "./breeding-records.ts";
import { readFamily } from "./family-records.ts";
import { readFlock } from "./sheep-records.ts";
import { readWeights } from "./weight-records.ts";

const awa = "aaaaaaaa-0000-4000-8000-000000000001";
const moussa = "bbbbbbbb-0000-4000-8000-000000000002";
const baobab = "11111111-0000-4000-8000-00000000000a";
const niayes = "22222222-0000-4000-8000-00000000000b";
const noon = "2026-12-13T12:00:00.000Z";
const today = "2026-12-09";

let made = 0;
const nextId = () => `b4eed000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;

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

// An animal and a mating as the server gave them, written straight into the phone's tables.
const fromServer = (database, values) => {
  const row = { id: nextId(), farm_id: baobab, tag_number: "0231", sex: "female", status: "alive", created_at: noon, updated_at: noon, ...values };
  const columns = Object.keys(row);
  return database.run(`insert into sheep (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`, Object.values(row)).then(() => row.id);
};
const matedOnServer = (database, eweId, values) => {
  const row = {
    id: nextId(),
    farm_id: baobab,
    ewe_id: eweId,
    ram_id: null,
    mated_on: "2026-07-15",
    expected_lambing_on: "2026-12-12",
    status: "mated",
    lambed_on: null,
    stillborn_count: 0,
    notes: null,
    created_at: noon,
    updated_at: noon,
    ...values,
  };
  const columns = Object.keys(row);
  return database.run(`insert into sheep_matings (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`, Object.values(row)).then(() => row.id);
};
const mating = (eweId, values) => ({
  id: nextId(),
  farmId: baobab,
  eweId,
  userId: awa,
  ramId: null,
  matedOn: "2026-07-15",
  expectedOn: "2026-12-12",
  status: "mated",
  notes: null,
  at: noon,
  ...values,
});
const matingRow = (database, id) =>
  database.first(
    "select ewe_id, ram_id, mated_on, expected_lambing_on, status, lambed_on, stillborn_count, notes, deleted_at, local_state, local_changes from sheep_matings where id = ?",
    [id],
  );
// A mating as the pure functions see it.
const seen = (values) => ({
  id: nextId(),
  ewe: { id: "e1", tag: "0231", name: "Awa" },
  ram: null,
  ramId: null,
  matedOn: "2026-07-15",
  expectedOn: "2026-12-12",
  status: "mated",
  lambedOn: null,
  stillborn: 0,
  notes: null,
  refused: null,
  ...values,
});

describe("where a gestation stands", () => {
  test("the day of the gestation, the days left and whether the lambing is soon", () => {
    assert.deepEqual(gestationOf(seen({}), "2026-12-09"), { day: 148, daysLeft: 3, progress: 148 / 151, state: "soon" });
    assert.deepEqual(gestationOf(seen({}), "2026-12-12").state, "dueToday");
    assert.deepEqual(gestationOf(seen({}), "2026-12-13"), { day: 152, daysLeft: -1, progress: 1, state: "overdue" });
    assert.equal(gestationOf(seen({}), "2026-11-28").state, "soon", "fourteen days before");
    assert.equal(gestationOf(seen({}), "2026-11-27").state, "later", "fifteen days before");
    assert.deepEqual(gestationOf(seen({}), "2026-07-15").day, 1, "the day of the mating is day 1");
    assert.equal(gestationOf(seen({}), "2026-07-01").day, 1, "never before day 1");
    assert.equal(gestationDays, 150);
  });

  test("the lambings to come, the nearest first, and the numbers of the herd", () => {
    const soon = seen({ ewe: { id: "e1", tag: "0231", name: "Awa" }, ramId: "r1", expectedOn: "2026-12-12" });
    const later = seen({ ewe: { id: "e2", tag: "0187", name: "Fatou" }, ramId: "r1", matedOn: "2026-08-03", expectedOn: "2026-12-31", status: "pregnant" });
    const far = seen({ ewe: { id: "e3", tag: "0154", name: null }, ramId: "r2", matedOn: "2026-09-10", expectedOn: "2027-02-07" });
    const lambed = seen({ ewe: { id: "e4", tag: "0100", name: null }, status: "lambed", lambedOn: "2026-12-01" });
    const failed = seen({ ewe: { id: "e5", tag: "0101", name: null }, status: "failed" });
    const removed = seen({ ewe: { id: "e6", tag: "0102", name: null }, refused: { isNew: false, removal: true } });
    const matings = [far, lambed, later, failed, soon, removed];

    assert.deepEqual(
      upcomingLambings(matings).map((found) => found.ewe.tag),
      ["0231", "0187", "0154"],
    );
    assert.deepEqual(breedingSummary(matings, today), { confirmed: 1, unconfirmed: 2, lambingSoon: 1, ramsInUse: 2 }, "a mating alone is no gestation");
    assert.deepEqual(
      breedingSummary(matings, "2026-12-20"),
      { confirmed: 1, unconfirmed: 2, lambingSoon: 2, ramsInUse: 2 },
      "one overdue and one within two weeks",
    );
    assert.deepEqual(breedingSummary([], today), { confirmed: 0, unconfirmed: 0, lambingSoon: 0, ramsInUse: 0 });
    assert.equal(openMatingOf(matings, "e2")?.expectedOn, "2026-12-31");
    assert.equal(openMatingOf(matings, "e4"), null);
    const twice = [
      seen({ ewe: { id: "e9", tag: "0900", name: null }, matedOn: "2026-06-01", expectedOn: "2026-10-29" }),
      seen({ ewe: { id: "e9", tag: "0900", name: null }, matedOn: "2026-08-01", expectedOn: "2026-12-29" }),
    ];
    assert.equal(openMatingOf(twice, "e9")?.matedOn, "2026-08-01", "the latest mating of a ewe mated twice");
    const { confirmed, unconfirmed } = breedingSummary(twice, today);
    assert.deepEqual([confirmed, unconfirmed], [0, 1], "a ewe counts once");
    const known = [{ ...twice[0], status: "pregnant" }, twice[1]];
    assert.equal(openMatingOf(known, "e9")?.matedOn, "2026-06-01", "the one that she is known to carry from comes first");
    assert.deepEqual([breedingSummary(known, today).confirmed, breedingSummary(known, today).unconfirmed], [1, 0]);
  });
});

describe("the matings read from the phone", () => {
  test("are the farm's with their animals, the latest first, without the removed ones, with the server's refusal", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, { name: "Awa" });
    const ram = await fromServer(database, { tag_number: "0150", name: "Samba", sex: "male" });
    const goneRam = await fromServer(database, { tag_number: "0001", sex: "male", deleted_at: noon });
    const first = await matedOnServer(database, ewe, { ram_id: ram });
    const second = await matedOnServer(database, ewe, {
      ram_id: goneRam,
      mated_on: "2026-08-03",
      expected_lambing_on: "2026-12-31",
      status: "pregnant",
      notes: "seen",
    });
    await matedOnServer(database, ewe, { mated_on: "2026-09-01", deleted_at: noon });
    const refused = await matedOnServer(database, ewe, { mated_on: "2026-10-01", local_state: "refused", local_revision: 1, local_changes: "{}" });

    const matings = await readMatings(database, baobab);
    assert.deepEqual(
      matings.map((found) => [found.id, found.matedOn, found.ram?.tag ?? null, found.status]),
      [
        [refused, "2026-10-01", null, "mated"],
        [second, "2026-08-03", null, "pregnant"],
        [first, "2026-07-15", "0150", "mated"],
      ],
    );
    assert.deepEqual(matings[2], {
      id: first,
      ewe: { id: ewe, tag: "0231", name: "Awa" },
      ram: { id: ram, tag: "0150", name: "Samba" },
      ramId: ram,
      matedOn: "2026-07-15",
      dayIs: "said",
      expectedOn: "2026-12-12",
      status: "mated",
      lambedOn: null,
      stillborn: 0,
      notes: null,
      refused: null,
    });
    assert.deepEqual([matings[1].ram, matings[1].ramId], [null, goneRam], "a deleted ram is not named, but the mating keeps him");
    assert.deepEqual(matings[0].refused, { isNew: false, removal: false });
    assert.deepEqual(await readMatings(database, niayes), []);
    assert.equal((await readMatingsOf(database, baobab, ram)).length, 1, "the ram's own matings");
    assert.equal((await readMatingsOf(database, baobab, ewe)).length, 3);
    assert.equal((await readMatingEntry(database, baobab, second))?.notes, "seen");
    assert.equal(await readMatingEntry(database, baobab, "no-such-id"), null);
    assert.deepEqual(await readCarrying(database, baobab), { [ewe]: "confirmed" }, "one of her matings is a gestation");
    assert.ok(breedingTables.includes("sheep_matings"));
  });

  test("the ewes that carry are the living ones with a mating that waits", async () => {
    const database = await phoneWithFarm();
    const carrying = await fromServer(database, {});
    const lambed = await fromServer(database, { tag_number: "0187" });
    const sold = await fromServer(database, { tag_number: "0188", status: "sold" });
    await matedOnServer(database, carrying, { status: "pregnant" });
    await matedOnServer(database, lambed, { status: "lambed", lambed_on: "2026-12-01" });
    await matedOnServer(database, sold, {});
    const mated = await fromServer(database, { tag_number: "0189" });
    await matedOnServer(database, mated, {});
    assert.deepEqual(await readCarrying(database, baobab), { [carrying]: "confirmed", [mated]: "unconfirmed" });
    const matings = await readMatings(database, baobab);
    assert.deepEqual(
      breedingSummary(matings, today),
      { confirmed: 1, unconfirmed: 1, lambingSoon: 2, ramsInUse: 0 },
      "nothing is awaited from one that was sold",
    );
    assert.deepEqual([upcomingLambings(matings).length, openMatingOf(matings, sold)], [2, null]);
  });
});

describe("a mating entered on this phone", () => {
  test("is written whole, shows at once and waits to be sent", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, {});
    const ram = await fromServer(database, { tag_number: "0150", sex: "male" });

    assert.deepEqual(await recordMating(database, mating(ewe, { ramId: ram, notes: " at the pen " })), { ok: true });

    const [recorded] = await readMatings(database, baobab);
    assert.deepEqual(
      [recorded.ewe.id, recorded.ram?.id, recorded.matedOn, recorded.expectedOn, recorded.status, recorded.notes],
      [ewe, ram, "2026-07-15", "2026-12-12", "mated", "at the pen"],
    );
    assert.deepEqual(gestationOf(recorded, today).daysLeft, 3);
    assert.equal((await matingRow(database, recorded.id)).local_state, "pending");
    assert.deepEqual(await countWaiting(database, awa), { waiting: 1, refused: 0 });
  });

  test("refuses what the screen checks first, and what needs the animals", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, {});
    const ram = await fromServer(database, { tag_number: "0150", sex: "male" });
    const otherEwe = await fromServer(database, { tag_number: "0187" });
    const goneRam = await fromServer(database, { tag_number: "0001", sex: "male", deleted_at: noon });

    await assert.rejects(recordMating(database, mating(ewe, { matedOn: "2026-02-30" })), /day/);
    await assert.rejects(recordMating(database, mating(ewe, { expectedOn: "2026-07-14" })), /not expected before/);
    await assert.rejects(recordMating(database, mating(ewe, { status: "lambed" })), /birth/);
    await assert.rejects(recordMating(database, mating(ewe, { notes: "x".repeat(1001) })), /Notes/);
    assert.deepEqual(await recordMating(database, mating(ram, {})), { ok: false, error: "notAEwe" });
    assert.deepEqual(await recordMating(database, mating(ewe, { ramId: otherEwe })), { ok: false, error: "notARam" });
    assert.deepEqual(await recordMating(database, mating(ewe, { ramId: ewe })), { ok: false, error: "notARam" });
    assert.deepEqual(await recordMating(database, mating(ewe, { ramId: goneRam })), { ok: false, error: "notARam" });
    assert.deepEqual(await recordMating(database, mating(ewe, { farmId: niayes })), { ok: false, error: "notAEwe" }, "the ewe is not in that farm");
    assert.deepEqual(await recordMating(database, mating(ewe, { userId: "someone-else" })), { ok: false, error: "notHere" });
    assert.deepEqual(await readMatings(database, baobab), []);
  });

  test("is corrected, removed, and given up", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, {});
    const ram = await fromServer(database, { tag_number: "0150", sex: "male" });
    const id = await matedOnServer(database, ewe, {});
    const entry = { ramId: ram, matedOn: "2026-07-16", expectedOn: "2026-12-13", status: "pregnant", notes: "seen by the vet" };

    assert.deepEqual(await correctMating(database, baobab, id, entry), { ok: true });
    assert.deepEqual(await correctMating(database, baobab, id, { ...entry, ramId: ewe }), { ok: false, error: "notARam" });
    assert.deepEqual(await correctMating(database, niayes, id, entry), { ok: false, error: "notHere" });
    const corrected = await matingRow(database, id);
    assert.deepEqual(
      [corrected.ram_id, corrected.mated_on, corrected.expected_lambing_on, corrected.status, corrected.notes, corrected.local_state],
      [ram, "2026-07-16", "2026-12-13", "pregnant", "seen by the vet", "pending"],
    );
    assert.deepEqual(JSON.parse(corrected.local_changes), {
      ram_id: null,
      mated_on: "2026-07-15",
      expected_lambing_on: "2026-12-12",
      // The day that was typed is the person's own.
      mated_on_estimated: null,
      status: "mated",
      notes: null,
    });

    assert.equal(await undoMatingChange(database, id), true);
    assert.deepEqual([(await matingRow(database, id)).status, (await matingRow(database, id)).local_state], ["mated", "synced"]);

    assert.deepEqual(await removeMating(database, baobab, id, noon), { ok: true });
    assert.deepEqual(await removeMating(database, baobab, id, noon), { ok: false, error: "notHere" });
    assert.deepEqual(await readMatings(database, baobab), []);
    assert.equal((await matingRow(database, id)).deleted_at, noon);
  });
});

describe("a birth entered on this phone", () => {
  const lamb = (values) => ({ id: nextId(), tag: "0302", sex: "female", ...values });
  const birth = (eweId, values) => ({
    farmId: baobab,
    eweId,
    matingId: null,
    id: nextId(),
    ramId: null,
    userId: awa,
    lambedOn: "2026-12-08",
    stillborn: 0,
    notes: null,
    lambs: [],
    at: noon,
    ...values,
  });

  test("lambs the mating that was recorded, and enters the lambs with their parents and their weight, as a whole", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, {});
    const ram = await fromServer(database, { tag_number: "0150", name: "Samba", sex: "male" });
    const matingId = await matedOnServer(database, ewe, { ram_id: ram });
    const weightId = nextId();

    assert.deepEqual(
      await recordBirth(
        database,
        birth(ewe, {
          matingId,
          stillborn: 1,
          notes: "twins, one born dead",
          lambs: [lamb({ weight: { id: weightId, kilograms: 3.5 } }), lamb({ tag: "0303", sex: "male", name: "Biram" })],
        }),
      ),
      { ok: true },
    );

    const row = await matingRow(database, matingId);
    assert.deepEqual(
      [row.status, row.lambed_on, row.stillborn_count, row.notes, row.local_state],
      ["lambed", "2026-12-08", 1, "twins, one born dead", "pending"],
    );
    const flock = await readFlock(database, baobab);
    const lambs = flock.filter((animal) => animal.birthDay === "2026-12-08").sort((first, second) => first.tag.localeCompare(second.tag));
    assert.deepEqual(
      lambs.map((animal) => [animal.tag, animal.sex, animal.name]),
      [
        ["0302", "female", null],
        ["0303", "male", "Biram"],
      ],
    );
    const family = await readFamily(database, baobab, lambs[0].id);
    assert.deepEqual([family.ancestors.S?.id, family.ancestors.D?.id], [ram, ewe], "the ram is the sire and the ewe the dam");
    assert.deepEqual(
      (await readWeights(database, baobab, lambs[0].id)).map((weight) => [weight.id, weight.day, weight.kilograms]),
      [[weightId, "2026-12-08", 3.5]],
    );
    assert.deepEqual(await readWeights(database, baobab, lambs[1].id), []);
    assert.deepEqual(await readCarrying(database, baobab), {}, "the ewe no longer carries");
    assert.deepEqual(await countWaiting(database, awa), { waiting: 4, refused: 0 }, "the mating, two lambs and a weight");
  });

  test("keeps what was noted of the mating when the birth has no notes of its own", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, {});
    const matingId = await matedOnServer(database, ewe, { notes: "at the pen" });

    assert.deepEqual(await recordBirth(database, birth(ewe, { matingId, lambs: [lamb({})] })), { ok: true });

    const row = await matingRow(database, matingId);
    assert.deepEqual(
      [row.status, row.notes, Object.keys(JSON.parse(row.local_changes)).sort()],
      // It was there before the birth: its day was said by a person.
      ["lambed", "at the pen", ["lambed_on", "mated_on_estimated", "status"]],
      "the notes are not among what changed",
    );
  });

  test("without a recorded mating, writes one dated by the usual gestation, lambed", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, {});
    const ram = await fromServer(database, { tag_number: "0150", sex: "male" });
    const id = nextId();

    assert.deepEqual(await recordBirth(database, birth(ewe, { id, ramId: ram, lambs: [lamb({})] })), { ok: true });

    const row = await matingRow(database, id);
    assert.deepEqual(
      [row.ewe_id, row.ram_id, row.mated_on, row.expected_lambing_on, row.status, row.lambed_on],
      [ewe, ram, "2026-07-11", "2026-12-08", "lambed", "2026-12-08"],
    );
    const [theLamb] = (await readFlock(database, baobab)).filter((animal) => animal.tag === "0302");
    const family = await readFamily(database, baobab, theLamb.id);
    assert.deepEqual([family.ancestors.S?.id, family.ancestors.D?.id], [ram, ewe]);
    assert.deepEqual(await recordBirth(database, birth(ewe, { stillborn: 2 })), { ok: true }, "nothing born alive, counted all the same");
    assert.equal((await readMatingsOf(database, baobab, ewe)).length, 2);
  });

  test("writes nothing when a lamb cannot be entered, and refuses what the screen checks first", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, {});
    const ram = await fromServer(database, { tag_number: "0150", sex: "male" });
    const matingId = await matedOnServer(database, ewe, { ram_id: ram });

    assert.deepEqual(await recordBirth(database, birth(ewe, { matingId, lambs: [lamb({}), lamb({ tag: "0231" })] })), {
      ok: false,
      error: "lamb",
      tag: "0231",
      reason: "tagTaken",
    });
    assert.deepEqual(
      [(await matingRow(database, matingId)).status, (await readFlock(database, baobab)).length],
      ["mated", 2],
      "the mating and the first lamb were undone with it",
    );
    assert.deepEqual(await recordBirth(database, birth(ewe, { matingId })), { ok: false, error: "nothingBorn" });
    assert.deepEqual(await recordBirth(database, birth(ram, { lambs: [lamb({})] })), { ok: false, error: "notAEwe" });
    assert.deepEqual(await recordBirth(database, birth(ewe, { ramId: ewe, lambs: [lamb({})] })), { ok: false, error: "notARam" });
    assert.deepEqual(await recordBirth(database, birth(ewe, { matingId: "no-such-mating", lambs: [lamb({})] })), { ok: false, error: "notHere" });
    assert.deepEqual(await recordBirth(database, birth(ewe, { userId: "someone-else", lambs: [lamb({})] })), { ok: false, error: "notHere" });
    await assert.rejects(recordBirth(database, birth(ewe, { lambedOn: "2026-02-30", lambs: [lamb({})] })), /day/);
    await assert.rejects(recordBirth(database, birth(ewe, { stillborn: 11, lambs: [lamb({})] })), /born dead/);
    await assert.rejects(recordBirth(database, birth(ewe, { lambs: [lamb({ weight: { id: nextId(), kilograms: 0 } })] })), /weight at birth/);
    await assert.rejects(recordBirth(database, birth(ewe, { matingId, lambedOn: "2026-07-01", lambs: [lamb({})] })), /before her mating/);
    assert.deepEqual(await countWaiting(database, awa), { waiting: 0, refused: 0 });
  });

  test("reaches the server whole, in the order it wants, and comes back to every phone of the farm", async () => {
    const server = await newServer();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    const ewe = await addSheep(server, userA, farmId, { tag_number: "0231", name: "Awa" });
    const ram = await addSheep(server, userA, farmId, { tag_number: "0150", name: "Samba", sex: "male" });
    const matingId = await addMating(server, userB, farmId, ewe, { ram_id: ram });

    const database = await openPhone();
    await claimFor(database, userB);
    const calls = { fetchPage: pagesFor(server, userB), sendChange: changesFor(server, userB) };
    assert.deepEqual(await syncAccount(database, calls, userB), { ok: true });
    assert.deepEqual(breedingSummary(await readMatings(database, farmId), today), { confirmed: 0, unconfirmed: 1, lambingSoon: 1, ramsInUse: 1 });

    const lambId = nextId();
    const weightId = nextId();
    assert.deepEqual(
      await recordBirth(database, {
        ...birth(ewe, { matingId, lambs: [{ id: lambId, tag: "0302", sex: "female", weight: { id: weightId, kilograms: 3.5 } }] }),
        farmId,
        userId: userB,
      }),
      { ok: true },
    );
    assert.deepEqual(await syncAccount(database, calls, userB), { ok: true });

    const [onServer] = await serverRows(server, "sheep_matings");
    assert.deepEqual([onServer.status, onServer.lambed_on], ["lambed", "2026-12-08"]);
    const [theLamb] = await serverRows(server, "sheep", `id = '${lambId}'`);
    assert.deepEqual([theLamb.tag_number, theLamb.dam_id, theLamb.sire_id, theLamb.birth_date], ["0302", ewe, ram, "2026-12-08"]);
    assert.deepEqual(
      (await serverRows(server, "sheep_weight_records")).map((row) => [row.sheep_id, row.weight_kg]),
      [[lambId, 3.5]],
    );
    assert.deepEqual(await countWaiting(database, userB), { waiting: 0, refused: 0 });

    const ownerPhone = await openPhone();
    await claimFor(ownerPhone, userA);
    assert.deepEqual(await syncAccount(ownerPhone, { fetchPage: pagesFor(server, userA), sendChange: changesFor(server, userA) }, userA), { ok: true });
    assert.equal((await readMatingsOf(ownerPhone, farmId, ewe))[0].status, "lambed");
    assert.equal((await readFlock(ownerPhone, farmId)).length, 3);
    await server.close();
  });
});
