// Checks the birth date of an animal against all that is noted of it, on a real SQLite
// (Node's own): neither is written against the other, and the person hears what stands in the
// way. Then the same between two phones that did not know of each other, with a real Postgres
// in memory as the server. Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { claimFor } from "../../lib/db/account.ts";
import { countWaiting } from "../../lib/sync/local-changes.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import {
  addHealthRecord,
  addSheep,
  addTask,
  addTaskAnimal,
  addWashing,
  addWeight,
  changesFor,
  createFarm,
  join,
  newServer,
  openPhone,
  pagesFor,
  phoneRows,
  serverRows,
} from "../../lib/sync/testing/phone-and-server.mjs";
import {
  correctTime,
  correctWash,
  countLeftOn,
  noteWash,
  readSheepWashing,
  readWashing,
  removeWash,
  washAllOn,
  washSheep,
} from "../farm/upkeep/washing-records.ts";
import { tickAnimals, untickAnimal } from "../tasks/task-records.ts";
import { readNotedBefore } from "./birth-day.ts";
import { correctMating, readMatings, readMatingEntry, recordBirth, recordMating, removeMating } from "./breeding-records.ts";
import { correctHealth, readHealth, recordHealth } from "./health-records.ts";
import { correctSheep, createSheep, readFlock, readSheepEntry, recordLeaving, undoSheepChange } from "./sheep-records.ts";
import { correctWeight, noteWeight, readWeights, removeWeight, undoWeightChange } from "./weight-records.ts";

const awa = "aaaaaaaa-0000-4000-8000-000000000001";
const baobab = "11111111-0000-4000-8000-00000000000a";
const niayes = "22222222-0000-4000-8000-00000000000b";
const noon = "2027-03-01T12:00:00.000Z";
const today = "2027-03-01";
const early = "2027-01-02";
const born = "2027-02-10";

const ok = async (writing) => assert.equal((await writing).ok, true);
const insert = (database, table, values) => {
  const row = { id: randomUUID(), farm_id: baobab, created_at: noon, updated_at: noon, ...values };
  const columns = Object.keys(row);
  return database.run(`insert into ${table} (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`, Object.values(row)).then(() => row.id);
};

async function phoneWithFarm() {
  const database = await openPhone();
  await claimFor(database, awa);
  for (const id of [baobab, niayes]) {
    await database.run("insert into farms (id, name, owner_id, created_at, updated_at) values (?, 'Farm', ?, ?, ?)", [id, awa, noon, noon]);
    await database.run("insert into farm_members (farm_id, user_id, role, created_at, updated_at) values (?, ?, 'owner', ?, ?)", [id, awa, noon, noon]);
  }
  const animal = (tag, values) => insert(database, "sheep", { tag_number: tag, sex: "female", status: "alive", ...values });
  // Corrects one thing of an animal, as its form does.
  const corrects = async (id, change) => {
    const opened = await readSheepEntry(database, baobab, id);
    return correctSheep(database, baobab, id, { ...opened, ...change, opened });
  };
  const birthOf = async (id) => (await database.first("select birth_date from sheep where id = ?", [id])).birth_date;
  return { database, animal, corrects, birthOf };
}
const hand = { farmId: baobab, userId: awa, today, newId: randomUUID, at: noon };

describe("a birth date against what an animal already has", () => {
  test("is refused with all that is from before it, the first first, and nothing is written", async () => {
    const { database, animal, corrects, birthOf } = await phoneWithFarm();
    const ewe = await animal("0101", { purchase_date: "2027-01-01" });
    const ram = await animal("0201", { sex: "male" });
    await insert(database, "sheep_weight_records", { sheep_id: ewe, measured_on: early, weight_kg: 21.5 });
    await insert(database, "sheep_health_records", { sheep_id: ewe, kind: "vet_visit", title: "Checkup", recorded_on: "2027-01-03" });
    await insert(database, "sheep_washes", { sheep_id: ewe, washed_on: "2027-01-04" });
    const mated = { expected_lambing_on: "2027-06-04", stillborn_count: 0 };
    await insert(database, "sheep_matings", { ewe_id: ewe, ram_id: ram, mated_on: "2027-01-05", status: "mated", ...mated });
    await insert(database, "sheep_matings", { ewe_id: ewe, ram_id: null, mated_on: "2026-08-09", status: "lambed", lambed_on: "2027-01-06", ...mated });
    const list = await insert(database, "farm_tasks", { title: "Trim the hooves", kind: "general", due_on: early });
    await insert(database, "farm_task_animals", { task_id: list, sheep_id: ewe, done_at: "2027-01-07T12:00:00+00:00" });
    await animal("0301", { dam_id: ewe, birth_date: "2027-01-06" });
    // None of these stands in the way: removed, never the farm's, of a list that is gone, of another animal, or not before.
    await insert(database, "sheep_weight_records", { sheep_id: ewe, measured_on: early, weight_kg: 20, deleted_at: noon });
    await insert(database, "sheep_weight_records", { sheep_id: ewe, measured_on: early, weight_kg: 20, updated_at: null, local_state: "refused" });
    const gone = await insert(database, "farm_tasks", { title: "Gone", kind: "general", due_on: early, deleted_at: noon });
    await insert(database, "farm_task_animals", { task_id: gone, sheep_id: ewe, done_at: "2027-01-07T12:00:00Z" });
    await insert(database, "sheep_weight_records", { sheep_id: ram, measured_on: early, weight_kg: 60 });
    await insert(database, "sheep_weight_records", { sheep_id: ewe, measured_on: born, weight_kg: 30 });

    const noted = [
      { kind: "purchase", day: "2027-01-01" },
      { kind: "weight", day: early, kilograms: 21.5 },
      { kind: "health", day: "2027-01-03", care: "vet_visit", title: "Checkup" },
      { kind: "wash", day: "2027-01-04" },
      { kind: "mating", day: "2027-01-05" },
      { kind: "lamb", day: "2027-01-06", tag: "0301" },
      { kind: "lambing", day: "2027-01-06" },
      { kind: "task", day: "2027-01-07", title: "Trim the hooves" },
    ];
    // Its form asks for the day of the purchase itself: here it was left out, as by an animal whose form was never opened.
    const { purchaseDay: _left, ...entry } = await readSheepEntry(database, baobab, ewe);
    assert.deepEqual(await correctSheep(database, baobab, ewe, { ...entry, birthDay: born }), { ok: false, error: "notedBefore", noted });
    assert.equal(await birthOf(ewe), null);
    assert.deepEqual(await countWaiting(database, awa), { waiting: 0, refused: 1 });
    // The ram is in it by his mating, and by his weight.
    assert.deepEqual(await corrects(ram, { birthDay: born }), {
      ok: false,
      error: "notedBefore",
      noted: [
        { kind: "weight", day: early, kilograms: 60 },
        { kind: "mating", day: "2027-01-05" },
      ],
    });
    // On the very day it was weighed, and on any day before all of it, it can have been born.
    await ok(corrects(ram, { birthDay: early }));
    await ok(corrects(ewe, { birthDay: "2026-08-09", purchaseDay: "2027-01-01" }));
    assert.deepEqual([await birthOf(ram), await birthOf(ewe)], [early, "2026-08-09"]);
    await ok(corrects(ewe, { birthDay: null }));
    assert.equal(await birthOf(ewe), null, "nobody has to know it");
  });

  test("is not before the birth of a lamb, nor after that of a parent, whoever is corrected", async () => {
    const { database, animal, corrects, birthOf } = await phoneWithFarm();
    const dam = await animal("0101", { birth_date: "2025-01-01" });
    const young = await animal("0102", { birth_date: "2026-12-01" });
    const lamb = await animal("0301", { dam_id: dam, birth_date: "2026-06-01" });
    assert.deepEqual(await corrects(dam, { birthDay: "2026-06-02" }), {
      ok: false,
      error: "notedBefore",
      noted: [{ kind: "lamb", day: "2026-06-01", tag: "0301" }],
    });
    const younger = (tag, day) => ({ ok: false, error: "parentYounger", noted: [{ kind: "dam", day, tag }] });
    assert.deepEqual(await corrects(lamb, { birthDay: "2024-12-31" }), younger("0101", "2025-01-01"));
    assert.deepEqual(await corrects(lamb, { damId: young }), younger("0102", "2026-12-01"));
    const newcomer = (values) =>
      createSheep(database, { id: randomUUID(), farmId: baobab, userId: awa, tag: "0302", sex: "male", birthDay: "2026-11-30", ...values });
    assert.deepEqual(await newcomer({ damId: young }), younger("0102", "2026-12-01"));
    assert.equal((await readFlock(database, baobab)).length, 3, "nothing is written");
    await ok(newcomer({ damId: dam }));
    await ok(corrects(lamb, { birthDay: null, damId: young }));
    assert.equal(await birthOf(lamb), null);
  });

  test("is not after the day it was sold or died", async () => {
    const { database, animal, corrects, birthOf } = await phoneWithFarm();
    const sold = await animal("0101", {});
    const dead = await animal("0102", {});
    await ok(recordLeaving(database, baobab, sold, { kind: "sold", day: early, salePrice: 50000 }));
    await ok(recordLeaving(database, baobab, dead, { kind: "dead", day: "2027-01-05" }));
    for (const [id, kind, day] of [
      [sold, "sale", early],
      [dead, "death", "2027-01-05"],
    ]) {
      assert.deepEqual(await corrects(id, { birthDay: born }), { ok: false, error: "notedBefore", noted: [{ kind, day }] });
      await ok(corrects(id, { birthDay: day }));
      assert.equal(await birthOf(id), day);
    }
  });

  test("that already contradicts them keeps nothing else from being corrected, and can be put right", async () => {
    const { database, animal, corrects, birthOf } = await phoneWithFarm();
    const ewe = await animal("0101", { birth_date: born });
    const weight = await insert(database, "sheep_weight_records", { sheep_id: ewe, measured_on: early, weight_kg: 21.5 });
    await ok(corrects(ewe, { name: "Awa", breed: "Ladoum" }));
    assert.equal((await corrects(ewe, { birthDay: "2027-01-20" })).error, "notedBefore", "closer is not enough");
    await ok(corrects(ewe, { birthDay: early }));
    assert.equal(await birthOf(ewe), early);
    // Or the other way round: what was noted was wrong.
    await database.run("update sheep set birth_date = ? where id = ?", [born, ewe]);
    assert.deepEqual(await correctWeight(database, baobab, weight, { day: early, kilograms: 21.5 }), { ok: false, error: "dayBeforeBirth" });
    await ok(correctWeight(database, baobab, weight, { day: born, kilograms: 21.5 }));
    assert.deepEqual(await readNotedBefore(database, baobab, ewe, born), []);
  });
});

describe("what is noted of an animal that was born later", () => {
  test("a mating of it, or a birth so soon, is not written, and the birth is said", async () => {
    const { database, animal } = await phoneWithFarm();
    const [ewe, young] = [await animal("0101", { birth_date: "2025-01-01" }), await animal("0102", { birth_date: born })];
    const [ram, late] = [await animal("0201", { sex: "male" }), await animal("0202", { sex: "male", birth_date: born })];
    const mating = (eweId, ramId, matedOn) =>
      recordMating(database, {
        ...{ id: randomUUID(), farmId: baobab, userId: awa, eweId, ramId, matedOn, status: "mated", notes: null },
        expectedOn: "2027-07-01",
      });
    assert.deepEqual(await mating(young, ram, early), { ok: false, error: "eweUnborn", born });
    assert.deepEqual(await mating(ewe, late, early), { ok: false, error: "ramUnborn", born });
    await ok(mating(ewe, late, born));
    const [{ id }] = await readMatings(database, baobab);
    const opened = await readMatingEntry(database, baobab, id);
    const entry = { ramId: late, matedOn: early, expectedOn: opened.expectedOn, status: "mated", notes: null };
    assert.deepEqual(await correctMating(database, baobab, id, { ...entry, opened }), { ok: false, error: "ramUnborn", born });
    await ok(correctMating(database, baobab, id, { ...entry, ramId: ram, opened }));

    const birth = (eweId, ramId, lambedOn) =>
      recordBirth(database, {
        ...{ farmId: baobab, eweId, ramId, matingId: null, id: randomUUID(), userId: awa, lambedOn, stillborn: 0, notes: null },
        lambs: [{ id: randomUUID(), tag: `L-${lambedOn}`, sex: "female" }],
      });
    // A lambing dates the mating that nobody recorded: 150 days before it.
    assert.deepEqual(await birth(young, ram, "2027-06-01"), { ok: false, error: "eweUnborn", born });
    assert.deepEqual(await birth(ewe, late, today), { ok: false, error: "ramUnborn", born });
    assert.equal((await readFlock(database, baobab)).length, 4, "no lamb is entered");
    await ok(birth(ewe, ram, today));
    await ok(birth(young, late, "2027-07-10"));
  });

  test("a mating from before that contradicts a birth can be corrected, and lambs as it did", async () => {
    const { database, animal } = await phoneWithFarm();
    const ewe = await animal("0101", { birth_date: born });
    const mated = { ewe_id: ewe, ram_id: null, mated_on: early, expected_lambing_on: "2027-06-01", status: "mated", stillborn_count: 0 };
    const id = await insert(database, "sheep_matings", mated);
    const opened = await readMatingEntry(database, baobab, id);
    const entry = { ramId: null, matedOn: early, expectedOn: "2027-06-01", status: "pregnant", notes: "Seen" };
    await ok(correctMating(database, baobab, id, { ...entry, opened }));
    const lambed = { farmId: baobab, eweId: ewe, ramId: null, matingId: id, id: randomUUID(), userId: awa, stillborn: 1, notes: null, lambs: [] };
    assert.deepEqual(await recordBirth(database, { ...lambed, lambedOn: "2027-02-09" }), { ok: false, error: "eweUnborn", born });
    await ok(recordBirth(database, { ...lambed, lambedOn: today }));
  });

  test("a wash of it is not written for that day, by itself or with the others", async () => {
    const { database, animal } = await phoneWithFarm();
    const [ewe, lamb] = [await animal("0101", {}), await animal("0301", { birth_date: born })];
    const unborn = { ok: false, error: "unborn", tag: "0301", born };
    assert.deepEqual(await noteWash(database, hand, lamb, { day: early, notes: null }), unborn);
    await ok(noteWash(database, hand, lamb, { day: born, notes: null }));
    const [wash] = (await readSheepWashing(database, baobab, lamb, today)).washes;
    const version = { day: early, notes: null, opened: { day: born, notes: null } };
    assert.deepEqual(await correctWash(database, hand, wash.id, version), unborn);
    assert.equal((await readSheepWashing(database, baobab, lamb, today)).last.day, born);

    const washing = await insert(database, "upkeep_items", {
      ...{ kind: "washing", name: "wash-all", species: "sheep", flock_group: "all", every_days: 14, first_due_on: early, essential: 0 },
    });
    assert.deepEqual(await washSheep(database, hand, washing, [ewe, lamb], early), unborn);
    assert.equal(await countLeftOn(database, baobab, washing, early, today), 1, "the lamb is not among them");
    await ok(washAllOn(database, hand, washing, { day: early, notes: null }));
    const washesOf = (day) =>
      database.all("select sheep_id, washed_on from sheep_washes where item_id = ? and washed_on = ? and deleted_at is null", [washing, day]);
    assert.deepEqual(
      (await washesOf(early)).map(({ sheep_id: id }) => id),
      [ewe],
    );
    // All were washed later on: that time cannot be moved to a day before the lamb.
    await ok(washAllOn(database, hand, washing, { day: "2027-02-20", notes: null }));
    const moved = { day: "2027-01-20", notes: null, opened: { day: "2027-02-20", notes: null } };
    assert.deepEqual(await correctTime(database, hand, washing, moved), unborn);
    assert.equal((await washesOf("2027-02-20")).length, 2, "nothing is moved");
    await ok(correctTime(database, hand, washing, { ...moved, day: born }));
    assert.equal((await readWashing(database, baobab, washing, born)).washed, 2);
    const lambs = await insert(database, "upkeep_items", {
      ...{ kind: "washing", name: "wash-picked", species: "sheep", flock_group: "picked", every_days: 14, first_due_on: early, essential: 0 },
    });
    await insert(database, "upkeep_item_animals", { item_id: lambs, sheep_id: lamb });
    assert.deepEqual(await washAllOn(database, hand, lambs, { day: early, notes: null }), { ok: false, error: "nobody" });
  });
});

describe("a birth entered on one phone and what was noted on another", () => {
  let server;
  before(async () => {
    server = await newServer();
  });
  after(() => server.close());

  // The owner's phone and the worker's, with an animal whose birth nobody has entered.
  async function twoPhones() {
    const [owner, worker] = [randomUUID(), randomUUID()];
    await server.query("insert into auth.users (id) values ($1), ($2)", [owner, worker]);
    const farm = await createFarm(server, owner, "Baobab");
    await join(server, owner, farm, worker, "Moussa");
    const ewe = await addSheep(server, owner, farm, { tag_number: "0101" });
    const phone = async (user) => {
      const db = await openPhone();
      const send = changesFor(server, user);
      const sync = (sendChange = send) => syncAccount(db, { sendChange, fetchPage: pagesFor(server, user) }, user);
      const connect = async () => assert.deepEqual(await sync(), { ok: true });
      await connect();
      return {
        ...{ user, db, send, sync, connect },
        // What waits, and what the farm would not take.
        queue: () => countWaiting(db, user),
        bornOn: async (birthDay, id = ewe) => {
          const opened = await readSheepEntry(db, farm, id);
          return correctSheep(db, farm, id, { ...opened, opened, birthDay });
        },
        animal: async (id = ewe) => (await readFlock(db, farm)).find((animal) => animal.id === id),
      };
    };
    const rows = (table, where = "deleted_at is null") => serverRows(server, table, `farm_id = '${farm}' and ${where}`);
    const birth = async (id = ewe) => (await rows("sheep")).find((row) => row.id === id).birth_date;
    const [first, second] = [await phone(owner), await phone(worker)];
    // Both have what the farm has, and nothing waits.
    const agree = async (...tables) => {
      for (const one of [first, second, first, second]) await one.connect();
      for (const one of [first, second]) {
        for (const table of ["sheep", ...tables]) {
          const known = await phoneRows(one.db, table);
          assert.deepEqual(
            known.filter((row) => row.farm_id === farm),
            await serverRows(server, table, `farm_id = '${farm}'`),
            table,
          );
        }
        assert.deepEqual(await one.queue(), { waiting: 0, refused: 0 });
      }
    };
    return { farm, ewe, owner: first, worker: second, phone, rows, birth, agree };
  }
  const loses = async (one, table) => {
    let isLost = false;
    await one.sync(async (request) => {
      if (isLost) return { ok: false, error: "offline" };
      const answer = await one.send(request);
      isLost = request.table === table && request.action !== "read";
      return isLost ? { ok: false, error: "offline" } : answer;
    });
    assert.ok(isLost);
  };

  // Each thing that can be noted of the animal on a day, with its table and how its phone shows that it was refused.
  const events = {
    "a weight": {
      table: "sheep_weight_records",
      notes: ({ db, user }, { farm, ewe }) => noteWeight(db, { id: randomUUID(), farmId: farm, sheepId: ewe, userId: user, day: early, kilograms: 21.5 }),
      refusal: async ({ db }, { farm, ewe }) => (await readWeights(db, farm, ewe))[0].refused,
      said: { kind: "weight", day: early, kilograms: 21.5 },
    },
    "a visit of the vet": {
      table: "sheep_health_records",
      notes: ({ db, user }, { farm, ewe }) =>
        recordHealth(db, {
          ...{ id: randomUUID(), farmId: farm, sheepId: ewe, userId: user, day: early, kind: "vet_visit", title: "Checkup" },
          ...{ nextDueOn: null, withdrawalUntil: null, notes: null },
        }),
      refusal: async ({ db }, { farm, ewe }) => (await readHealth(db, farm, ewe))[0].refused,
      said: { kind: "health", day: early, care: "vet_visit", title: "Checkup" },
    },
    "a mating": {
      table: "sheep_matings",
      notes: ({ db, user }, { farm, ewe }) =>
        recordMating(db, {
          ...{ id: randomUUID(), farmId: farm, eweId: ewe, userId: user, ramId: null, matedOn: early, expectedOn: "2027-06-01" },
          ...{ status: "mated", notes: null },
        }),
      refusal: async ({ db }, { farm }) => (await readMatings(db, farm))[0].refused,
      said: { kind: "mating", day: early },
    },
    "a wash": {
      table: "sheep_washes",
      notes: ({ db, user }, { farm, ewe }) => noteWash(db, { ...hand, farmId: farm, userId: user }, ewe, { day: early, notes: null }),
      refusal: async ({ db }, { farm, ewe }) => (await readSheepWashing(db, farm, ewe, today)).washes[0].refused,
      said: { kind: "wash", day: early },
    },
  };

  for (const [name, event] of Object.entries(events)) {
    test(`${name} first: the birth is refused with it, and put right by a person`, async () => {
      for (const lost of [false, true]) {
        const found = await twoPhones();
        const { owner, worker, ewe, birth, agree } = found;
        await ok(event.notes(worker, found));
        await ok(owner.bornOn(born));
        await worker.connect();
        if (lost) await loses(owner, "sheep");
        await owner.connect();
        assert.equal(await birth(), null, "the farm keeps what was noted, and no birth");
        const { refused, birthDay } = await owner.animal();
        assert.deepEqual([refused, birthDay], [{ reason: "notedBefore", isNew: false, removal: false }, born]);
        const entry = await readSheepEntry(owner.db, found.farm, ewe);
        assert.deepEqual(entry.noted, [event.said], "the form says what stands in the way");
        assert.deepEqual(await owner.bornOn(born), { ok: false, error: "notedBefore", noted: [event.said] }, "also when it is saved again as it is");
        await ok(owner.bornOn(early));
        await agree(event.table);
        assert.equal(await birth(), early);
        assert.equal((await found.rows(event.table)).length, 1);
      }
    });

    test(`the birth first: ${name} is refused and says why, and goes on once the birth is put right`, async () => {
      for (const lost of [false, true]) {
        const found = await twoPhones();
        const { owner, worker, agree, rows, birth } = found;
        await ok(event.notes(worker, found));
        await ok(owner.bornOn(born));
        await owner.connect();
        if (lost) await loses(worker, event.table);
        await worker.connect();
        assert.deepEqual(await rows(event.table), [], "the farm has none of it");
        assert.deepEqual(await event.refusal(worker, found), { isNew: true, removal: false, unborn: true });
        assert.deepEqual(await worker.queue(), { waiting: 0, refused: 1 });
        // Nothing the farm refused stands in the way of the birth: correcting that sends it again.
        await ok(worker.bornOn(early));
        await agree(event.table);
        assert.equal(await birth(), early);
        assert.equal((await rows(event.table)).length, 1, "what was noted is there, once");
      }
    });
  }

  test("a person can also hold on to the birth, and take back or move what was noted", async () => {
    const found = await twoPhones();
    const { owner, worker, farm, ewe, agree, rows, birth } = found;
    await ok(events["a weight"].notes(worker, found));
    await ok(owner.bornOn(born));
    await owner.connect();
    await worker.connect();
    const [weight] = await readWeights(worker.db, farm, ewe);
    assert.equal((await correctWeight(worker.db, farm, weight.id, { day: "2027-02-01", kilograms: 21.5 })).error, "dayBeforeBirth");
    await ok(correctWeight(worker.db, farm, weight.id, { day: born, kilograms: 21.5 }));
    await agree("sheep_weight_records");
    assert.deepEqual([await birth(), (await rows("sheep_weight_records"))[0].measured_on], [born, born]);

    const other = await twoPhones();
    await ok(events["a weight"].notes(other.worker, other));
    await ok(other.owner.bornOn(born));
    await other.owner.connect();
    await other.worker.connect();
    const [wrong] = await readWeights(other.worker.db, other.farm, other.ewe);
    assert.equal(await undoWeightChange(other.worker.db, wrong.id), true);
    await other.agree("sheep_weight_records");
    assert.deepEqual([await other.birth(), await other.rows("sheep_weight_records")], [born, []]);
  });

  test("the owner removes the wrong weight, and saves the birth again as it stands", async () => {
    const found = await twoPhones();
    const { owner, worker, farm, ewe, agree, birth } = found;
    await ok(events["a weight"].notes(worker, found));
    await worker.connect();
    await ok(owner.bornOn(born));
    await owner.connect();
    assert.equal((await owner.animal()).refused.reason, "notedBefore");
    const [weight] = await readWeights(owner.db, farm, ewe);
    await ok(removeWeight(owner.db, farm, weight.id));
    assert.equal((await readSheepEntry(owner.db, farm, ewe)).noted, undefined, "nothing stands in the way any more");
    await ok(owner.bornOn(born));
    await agree("sheep_weight_records");
    assert.equal(await birth(), born);
  });

  // Everything that waits goes in one run, and the farm refuses none of it.
  const goesAtOnce = async (one) => {
    const refusals = [];
    const outcome = await one.sync(async (request) => {
      const answer = await one.send(request);
      if (answer.refused) refusals.push([request.table, answer.refused.message]);
      return answer;
    });
    assert.deepEqual([outcome, refusals, await one.queue()], [{ ok: true }, [], { waiting: 0, refused: 0 }]);
  };

  test("a birth and what was noted, both corrected without a connection, go in the order the farm takes them", async () => {
    const found = await twoPhones();
    const { owner, farm, ewe, rows, birth, agree } = found;
    const { db, user } = owner;
    await ok(events["a weight"].notes(owner, found));
    await ok(events["a visit of the vet"].notes(owner, found));
    await ok(events["a mating"].notes(owner, found));
    await ok(events["a wash"].notes(owner, found));
    const list = await addTask(server, user, farm, { title: "Hooves", kind: "general", due_on: early });
    const row = await addTaskAnimal(server, user, farm, list, ewe);
    await owner.connect();
    const tick = { farmId: farm, taskId: list, rowIds: [row], userId: user, today: early, newId: randomUUID, at: `${early}T10:00:00.000Z` };
    await ok(tickAnimals(db, tick));
    await goesAtOnce(owner);

    // All of it is of another day, and then the birth can be too.
    const [weight] = await readWeights(db, farm, ewe);
    await ok(correctWeight(db, farm, weight.id, { day: "2027-02-20", kilograms: 21.5 }));
    const [visit] = await readHealth(db, farm, ewe);
    await ok(correctHealth(db, farm, visit.id, { ...visit, day: "2027-02-21", opened: visit }));
    const [mating] = await readMatings(db, farm);
    await ok(removeMating(db, farm, mating.id));
    const [wash] = (await readSheepWashing(db, farm, ewe, today)).washes;
    await ok(removeWash(db, { ...hand, farmId: farm, userId: user }, wash.id));
    assert.equal((await owner.bornOn(born)).noted.length, 1, "the tick is left");
    await ok(untickAnimal(db, farm, row));
    await ok(owner.bornOn(born));
    // Something new of the same animal goes along, after its birth.
    await ok(noteWeight(db, { id: randomUUID(), farmId: farm, sheepId: ewe, userId: user, day: born, kilograms: 4 }));
    await goesAtOnce(owner);
    assert.equal(await birth(), born);
    const daysOf = async () => (await rows("sheep_weight_records")).map((one) => one.measured_on).sort();
    assert.deepEqual(await daysOf(), [born, "2027-02-20"]);

    // Back to an earlier day: then the birth goes first.
    await ok(owner.bornOn(early));
    for (const one of await readWeights(db, farm, ewe)) {
      if (one.day === born) await ok(correctWeight(db, farm, one.id, { day: early, kilograms: 4 }));
    }
    await goesAtOnce(owner);
    assert.deepEqual([await birth(), await daysOf()], [early, [early, "2027-02-20"]]);
    await agree("sheep_weight_records", "sheep_health_records", "sheep_matings", "sheep_washes");
  });

  test("the births of a whole family, corrected without a connection, go in one run", async () => {
    const found = await twoPhones();
    const { owner, farm, ewe, birth, agree } = found;
    const born = (id, day) => owner.bornOn(day, id);
    const lamb = await addSheep(server, owner.user, farm, { tag_number: "0301", dam_id: ewe, birth_date: "2024-01-01" });
    const ofLamb = await addSheep(server, owner.user, farm, { tag_number: "0302", dam_id: lamb, birth_date: "2025-01-01" });
    const weight = await addWeight(server, owner.user, farm, ofLamb, { measured_on: "2025-01-02", weight_kg: 4 });
    await owner.connect();
    await ok(born(ewe, "2023-01-01"));
    await goesAtOnce(owner);
    // Each a year later, from the youngest up: the weight makes room for the last one, and so on.
    await ok(correctWeight(owner.db, farm, weight, { day: "2026-01-02", kilograms: 4 }));
    await ok(born(ofLamb, "2026-01-01"));
    await ok(born(lamb, "2025-06-01"));
    await ok(born(ewe, "2024-06-01"));
    await goesAtOnce(owner);
    assert.deepEqual([await birth(), await birth(lamb), await birth(ofLamb)], ["2024-06-01", "2025-06-01", "2026-01-01"]);
    // And back again, from the oldest down.
    await ok(born(ewe, "2020-01-01"));
    await ok(born(lamb, "2021-01-01"));
    await ok(born(ofLamb, "2022-01-01"));
    await goesAtOnce(owner);
    assert.deepEqual([await birth(), await birth(lamb), await birth(ofLamb)], ["2020-01-01", "2021-01-01", "2022-01-01"]);
    await agree("sheep_weight_records");
  });

  test("a birth that is corrected together with the sex goes before the mating that needs both, although that was from before it", async () => {
    const found = await twoPhones();
    const { owner, farm, ewe, birth, rows, agree } = found;
    const { db, user } = owner;
    const mother = await addSheep(server, user, farm, { tag_number: "0102" });
    await owner.connect();
    const mating = randomUUID();
    await ok(
      recordMating(db, {
        ...{ id: mating, farmId: farm, userId: user, eweId: mother, ramId: null, matedOn: early, expectedOn: "2027-06-01" },
        ...{ status: "mated", notes: null },
      }),
    );
    await goesAtOnce(owner);

    // The animal was entered as a ewe: it is a ram, born later, and the mating was with him, after that.
    const animal = await readSheepEntry(db, farm, ewe);
    await ok(correctSheep(db, farm, ewe, { ...animal, opened: animal, sex: "male", birthDay: born }));
    const opened = await readMatingEntry(db, farm, mating);
    await ok(correctMating(db, farm, mating, { ramId: ewe, matedOn: "2027-02-20", expectedOn: "2027-07-20", status: "mated", notes: null, opened }));
    await goesAtOnce(owner);
    assert.equal(await birth(), born);
    assert.deepEqual(
      (await rows("sheep_matings")).map((row) => [row.ram_id, row.mated_on]),
      [[ewe, "2027-02-20"]],
    );
    await agree("sheep_matings");
  });

  test("the owner gives the birth up: the animal is as the farm has it", async () => {
    const found = await twoPhones();
    await ok(events["a visit of the vet"].notes(found.worker, found));
    await found.worker.connect();
    await ok(found.owner.bornOn(born));
    await found.owner.connect();
    await undoSheepChange(found.owner.db, found.ewe);
    await found.agree("sheep_health_records");
    assert.equal(await found.birth(), null);
  });

  test("a tick on a list counts by its day, with its care or without", async () => {
    for (const health of [null, { health_kind: "vaccination", health_title: "PPR" }]) {
      const found = await twoPhones();
      const { owner, worker, farm, ewe, birth, rows } = found;
      const list = await addTask(server, owner.user, farm, { title: "Hooves", kind: health ? "health" : "general", due_on: early, ...health });
      const row = await addTaskAnimal(server, owner.user, farm, list, ewe);
      await owner.connect();
      await worker.connect();
      const tick = { farmId: farm, taskId: list, rowIds: [row], userId: worker.user, today: early, newId: randomUUID, at: `${early}T10:00:00.000Z` };
      await ok(tickAnimals(worker.db, tick));
      await worker.connect();
      await ok(owner.bornOn(born));
      await owner.connect();
      assert.equal(await birth(), null);
      const said = health ? { kind: "health", day: early, care: "vaccination", title: "PPR" } : { kind: "task", day: early, title: "Hooves" };
      assert.deepEqual((await readSheepEntry(owner.db, farm, ewe)).noted, [said]);
      assert.equal((await rows("farm_task_animals"))[0].done_at !== null, true, "the tick stands");

      // And the tick second.
      const other = await twoPhones();
      const late = await addTask(server, other.owner.user, other.farm, { title: "Hooves", kind: health ? "health" : "general", due_on: early, ...health });
      const line = await addTaskAnimal(server, other.owner.user, other.farm, late, other.ewe);
      await other.owner.connect();
      await other.worker.connect();
      await ok(tickAnimals(other.worker.db, { ...tick, farmId: other.farm, taskId: late, rowIds: [line], userId: other.worker.user }));
      await ok(other.owner.bornOn(born));
      await other.owner.connect();
      await other.worker.connect();
      assert.equal(await other.birth(), born);
      assert.deepEqual([(await other.rows("farm_task_animals"))[0].done_at, await other.rows("sheep_health_records")], [null, []]);
      assert.deepEqual(await other.worker.queue(), { waiting: 0, refused: 1 }, "the worker hears of it");
    }
  });

  test("a lamb and its dam: whichever birth comes second is refused, also when the lamb is new", async () => {
    for (const lambFirst of [true, false]) {
      const found = await twoPhones();
      const { owner, worker, farm, ewe, rows, birth, agree } = found;
      const lamb = randomUUID();
      const entry = { id: lamb, farmId: farm, userId: worker.user, tag: "0301", sex: "female", birthDay: early, damId: ewe };
      await ok(createSheep(worker.db, entry));
      await ok(owner.bornOn(born));
      const [one, other] = lambFirst ? [worker, owner] : [owner, worker];
      await one.connect();
      await other.connect();
      if (lambFirst) {
        assert.deepEqual([await birth(), await birth(lamb)], [null, early]);
        assert.deepEqual((await readSheepEntry(owner.db, farm, ewe)).noted, [{ kind: "lamb", day: early, tag: "0301" }]);
      } else {
        assert.deepEqual([await birth(), (await rows("sheep")).length], [born, 1]);
        assert.deepEqual((await worker.animal(lamb)).refused, { reason: "parentYounger", isNew: true, removal: false });
        assert.deepEqual((await readSheepEntry(worker.db, farm, lamb)).noted, [{ kind: "dam", day: born, tag: "0101" }]);
      }
      // The birth of the dam is put right: the lamb goes on by itself.
      await ok((lambFirst ? owner : worker).bornOn("2025-01-01"));
      await agree();
      assert.deepEqual([await birth(), await birth(lamb)], ["2025-01-01", early]);
    }
  });

  test("a purchase entered on one phone, and a later birth on the other", async () => {
    const found = await twoPhones();
    const { owner, worker, farm, ewe, birth } = found;
    const opened = await readSheepEntry(worker.db, farm, ewe);
    await ok(correctSheep(worker.db, farm, ewe, { ...opened, opened, purchaseDay: early }));
    await ok(owner.bornOn(born));
    await worker.connect();
    await owner.connect();
    assert.equal(await birth(), null);
    const { refused } = await owner.animal();
    assert.deepEqual(refused, { reason: "notedBefore", isNew: false, removal: false });
    assert.deepEqual((await readSheepEntry(owner.db, farm, ewe)).noted, [{ kind: "purchase", day: early }]);
  });

  test("the audit: a weighing and a visit in January, a birth in February", async () => {
    const found = await twoPhones();
    const { owner, worker, birth } = found;
    await ok(events["a weight"].notes(worker, found));
    await ok(events["a visit of the vet"].notes(worker, found));
    await worker.connect();
    await owner.connect();
    assert.deepEqual(await owner.bornOn(born), {
      ok: false,
      error: "notedBefore",
      noted: [events["a visit of the vet"].said, events["a weight"].said],
    });
    await found.agree("sheep_weight_records", "sheep_health_records");
    assert.equal(await birth(), null);
  });

  test("an app of before is held to the same, and only for what it changes", async () => {
    const { owner, farm, ewe } = await twoPhones();
    const as = changesFor(server, owner.user);
    await addWeight(server, owner.user, farm, ewe, { measured_on: early, weight_kg: 21 });
    await addHealthRecord(server, owner.user, farm, ewe, { kind: "vet_visit", title: "Checkup", recorded_on: early });
    const change = (values) => as({ table: "sheep", action: "change", key: { id: ewe }, values, columns: ["id", "birth_date"] });
    assert.deepEqual(await change({ birth_date: born }), {
      ok: false,
      refused: { code: "23514", message: "the animal has records from before its birth" },
    });
    assert.equal((await change({ birth_date: early })).ok, true);
    const washing = await addWashing(server, owner.user, farm, {});
    const wash = { id: randomUUID(), farm_id: farm, sheep_id: ewe, item_id: washing, washed_on: "2027-01-01" };
    const refused = await as({ table: "sheep_washes", action: "add", key: { id: wash.id }, values: wash, columns: ["id"] });
    assert.deepEqual(refused, { ok: false, refused: { code: "23514", message: "the animal was not born yet" } });
  });
});
