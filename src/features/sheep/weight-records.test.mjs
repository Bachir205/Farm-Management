// Checks what the screens read and write about the weights of an animal in
// the phone's database, on a real SQLite (Node's own): what may be typed, the
// weights in order with the change since the one before, a weight noted,
// corrected and removed, and the same sent to a real Postgres in memory.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { userA, userB } from "../../../supabase/tests/server-database.mjs";
import { claimFor } from "../../lib/db/account.ts";
import { countWaiting } from "../../lib/sync/local-changes.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import { addSheep, addWeight, changesFor, createFarm, join, newServer, openPhone, pagesFor, serverRows } from "../../lib/sync/testing/phone-and-server.mjs";
import { correctSheep, createSheep, readFlock, readSheepProfile, undoSheepChange } from "./sheep-records.ts";
import {
  changeBetween,
  correctWeight,
  heaviestKg,
  inSessionOrder,
  isFarFrom,
  kilogramsFrom,
  noteWeight,
  readWeighing,
  readWeight,
  readWeights,
  removeWeight,
  takeBackWeight,
  undoWeightChange,
  weightAsTyped,
  weightTables,
  weightToType,
} from "./weight-records.ts";

const awa = "aaaaaaaa-0000-4000-8000-000000000001";
const moussa = "bbbbbbbb-0000-4000-8000-000000000002";
const baobab = "11111111-0000-4000-8000-00000000000a";
const niayes = "22222222-0000-4000-8000-00000000000b";
const noon = "2026-12-13T12:00:00.000Z";

// Ids as the phone makes them, one per row of a test.
let made = 0;
const nextId = () => `3e160000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;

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

// An animal and a weight as the server gave them, written straight into the phone's tables.
const fromServer = (database, values) => {
  const row = { id: nextId(), farm_id: baobab, tag_number: "0231", sex: "female", status: "alive", created_at: noon, updated_at: noon, ...values };
  const columns = Object.keys(row);
  return database.run(`insert into sheep (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`, Object.values(row)).then(() => row.id);
};
const weighed = (database, sheepId, measuredOn, kilograms, more = {}) => {
  const row = { id: nextId(), farm_id: baobab, sheep_id: sheepId, measured_on: measuredOn, weight_kg: kilograms, created_at: noon, updated_at: noon, ...more };
  const columns = Object.keys(row);
  return database
    .run(`insert into sheep_weight_records (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`, Object.values(row))
    .then(() => row.id);
};
const noted = (sheepId, values) => ({ id: nextId(), farmId: baobab, sheepId, userId: awa, day: "2026-12-13", kilograms: 54.5, at: noon, ...values });
const weightRow = (database, id) =>
  database.first(
    "select sheep_id, farm_id, measured_on, weight_kg, notes, created_at, updated_at, deleted_at, local_state, local_changes from sheep_weight_records where id = ?",
    [id],
  );
const shown = (weights) => weights.map((weight) => [weight.day, weight.kilograms, weight.change]);

describe("a weight as it is typed", () => {
  test("only what can be part of a weight is kept: three digits, one sign, one decimal", () => {
    for (const [typed, kept] of [
      ["54", "54"],
      ["54.5", "54.5"],
      ["54,5", "54,5"],
      ["5a4 kg", "54"],
      ["54.55", "54.5"],
      ["54..5", "54.5"],
      ["54,5,5", "54,5"],
      ["1234", "123"],
      ["1234.5", "123.5"],
      [",5", "0,5"],
      ["54.", "54."],
      ["", ""],
    ]) {
      assert.equal(weightAsTyped(typed), kept, typed);
    }
  });

  test("the comma and the point say the same weight, and what is not a weight is none", () => {
    assert.equal(kilogramsFrom("54,5"), 54.5);
    assert.equal(kilogramsFrom("54.5"), 54.5);
    assert.equal(kilogramsFrom(" 54 "), 54);
    assert.equal(kilogramsFrom("54."), 54, "a sign with nothing after it yet");
    assert.equal(kilogramsFrom("0,4"), 0.4);
    assert.equal(kilogramsFrom("250"), 250);
    for (const typed of ["", "0", "0,0", "abc", "54.55", "5 4", "-5", "1234", ",5"]) {
      assert.equal(kilogramsFrom(typed), null, typed);
    }
    assert.equal(weightToType(54.5, ","), "54,5");
    assert.equal(weightToType(54, ","), "54");
    assert.equal(weightToType(54.5, "."), "54.5");
  });

  test("the change between two weights is a tenth of a kilogram, and a weight far from the last one is asked about", () => {
    assert.equal(changeBetween(54.5, 54), 0.5);
    assert.equal(changeBetween(54, 54.3), -0.3, "not -0.29999999999999716");
    assert.equal(changeBetween(54, 54), 0);

    assert.equal(isFarFrom(108, 54), false, "twice the last weight is still a weight");
    assert.equal(isFarFrom(108.1, 54), true);
    assert.equal(isFarFrom(27, 54), false);
    assert.equal(isFarFrom(26.9, 54), true);
    assert.equal(isFarFrom(545, 54.5), true, "the decimal sign forgotten");
    assert.equal(isFarFrom(5.4, 54), true, "the decimal sign one place too early");
    assert.equal(isFarFrom(56.6, 54.5), false);
  });
});

describe("the weights of an animal", () => {
  test("are read the latest first, each with the change since the one before", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, { tag_number: "0231" });
    const ram = await fromServer(database, { tag_number: "0150", sex: "male" });
    await weighed(database, ewe, "2026-11-09", 51.9);
    await weighed(database, ewe, "2026-12-01", 54);
    await weighed(database, ewe, "2026-06-09", 20);
    await weighed(database, ewe, "2026-10-01", 60, { deleted_at: noon });
    await weighed(database, ram, "2026-12-05", 96);

    assert.deepEqual(shown(await readWeights(database, baobab, ewe)), [
      ["2026-12-01", 54, { kilograms: 2.1, since: "2026-11-09" }],
      ["2026-11-09", 51.9, { kilograms: 31.9, since: "2026-06-09" }],
      ["2026-06-09", 20, null],
    ]);
    assert.equal(
      (await readWeights(database, baobab, ewe)).every((weight) => weight.refused === null),
      true,
    );
    assert.deepEqual(await readWeights(database, niayes, ewe), [], "nothing for another farm");
    assert.deepEqual(await readWeights(database, baobab, "no-such-animal"), []);
    assert.deepEqual([...weightTables], ["sheep", "sheep_weight_records"]);
  });

  test("two weights of one day: the one noted last comes first", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, {});
    // The one noted in the evening reached the phone first: the order is the one of the moments, not of the ids.
    await weighed(database, ewe, "2026-12-01", 55, { created_at: "2026-12-01T17:00:00.000Z" });
    await weighed(database, ewe, "2026-12-01", 54, { created_at: "2026-12-01T08:00:00.000Z" });

    assert.deepEqual(shown(await readWeights(database, baobab, ewe)), [
      ["2026-12-01", 55, { kilograms: 1, since: "2026-12-01" }],
      ["2026-12-01", 54, null],
    ]);
  });

  test("the profile gives them all for the curve, the first weighing first, and the last one with the change since the one before", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, {});
    assert.deepEqual([(await readSheepProfile(database, baobab, ewe)).lastWeight, (await readSheepProfile(database, baobab, ewe)).weights], [null, []]);

    await weighed(database, ewe, "2026-11-09", 51.9);
    let profile = await readSheepProfile(database, baobab, ewe);
    assert.deepEqual([profile.lastWeight, profile.weights], [{ kilograms: 51.9, day: "2026-11-09", change: null }, [{ day: "2026-11-09", kilograms: 51.9 }]]);

    // Noted after the others, for a day before them: the curve has it at its day.
    await weighed(database, ewe, "2026-12-01", 54);
    await weighed(database, ewe, "2026-12-05", 99, { deleted_at: noon });
    await weighed(database, ewe, "2026-06-09", 20);
    profile = await readSheepProfile(database, baobab, ewe);
    assert.deepEqual(profile.lastWeight, { kilograms: 54, day: "2026-12-01", change: { kilograms: 2.1, since: "2026-11-09" } });
    assert.deepEqual(profile.weights, [
      { day: "2026-06-09", kilograms: 20 },
      { day: "2026-11-09", kilograms: 51.9 },
      { day: "2026-12-01", kilograms: 54 },
    ]);
  });

  test("the weights of the profile are those of the list, turned round", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, {});
    await weighed(database, ewe, "2026-12-01", 55, { created_at: "2026-12-01T17:00:00.000Z" });
    await weighed(database, ewe, "2026-12-01", 54, { created_at: "2026-12-01T08:00:00.000Z" });
    await weighed(database, ewe, "2026-11-09", 51.9);
    await weighed(database, ewe, "2026-12-13", 54.5);

    const listed = (await readWeights(database, baobab, ewe)).map((weight) => ({ day: weight.day, kilograms: weight.kilograms }));
    assert.deepEqual((await readSheepProfile(database, baobab, ewe)).weights, listed.reverse());
    assert.equal(listed.length, 4);
  });
});

describe("a weighing session", () => {
  const day = "2026-12-13";
  const said = (animals) =>
    animals.map((animal) => [animal.tag, animal.weighed?.kilograms ?? null, animal.before ? `${animal.before.kilograms} on ${animal.before.day}` : null]);

  test("has the living animals of the farm by tag number, each with its weight of the day and the last one before it", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, { tag_number: "0231", name: "Awa", birth_date: "2024-09-14" });
    const ram = await fromServer(database, { tag_number: "0150", sex: "male" });
    await fromServer(database, { tag_number: "9" });
    await fromServer(database, { tag_number: "0400", status: "sold", sale_date: "2026-10-01" });
    await fromServer(database, { tag_number: "0401", status: "dead" });
    await fromServer(database, { tag_number: "0402", deleted_at: noon });
    await fromServer(database, { tag_number: "0500", farm_id: niayes });
    // Entered here and refused by the server: it waits to be put right, and so would its weight.
    await fromServer(database, { tag_number: "0600", updated_at: null, local_state: "refused", local_error: "23505: sheep_tag_key" });
    await weighed(database, ewe, "2026-11-09", 51.9);
    await weighed(database, ewe, "2026-12-01", 54);
    await weighed(database, ewe, day, 54.5);
    await weighed(database, ewe, "2026-12-05", 99, { deleted_at: noon });
    // Weighed after the day of the session (a phone whose clock was ahead): not "before".
    await weighed(database, ram, "2026-12-20", 97);
    await weighed(database, ram, "2026-11-09", 96);

    const session = await readWeighing(database, baobab, day);
    assert.deepEqual(said(session), [
      ["9", null, null],
      ["0150", null, "96 on 2026-11-09"],
      ["0231", 54.5, "54 on 2026-12-01"],
    ]);
    assert.deepEqual(
      session.find((animal) => animal.tag === "0231"),
      {
        id: ewe,
        tag: "0231",
        name: "Awa",
        sex: "female",
        birthDay: "2024-09-14",
        weighed: { kilograms: 54.5, at: noon },
        before: { kilograms: 54, day: "2026-12-01" },
      },
    );
    assert.deepEqual(said(await readWeighing(database, niayes, day)), [["0500", null, null]]);
    assert.deepEqual(said(await readWeighing(database, "a-farm-the-phone-does-not-have", day)), []);
  });

  test("counts an animal as weighed once its weight is noted, and a second weight of the day corrects the first", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, { tag_number: "0231" });
    const ram = await fromServer(database, { tag_number: "0150", sex: "male" });
    await weighed(database, ewe, "2026-12-01", 54);
    const weighedOf = async () =>
      (await readWeighing(database, baobab, day)).filter((animal) => animal.weighed !== null).map((animal) => [animal.tag, animal.weighed.kilograms]);

    assert.deepEqual(await weighedOf(), []);
    assert.deepEqual(await noteWeight(database, noted(ewe, { day, kilograms: 55.2, at: "2026-12-13T09:00:00.000Z" })), { ok: true, replaced: false });
    assert.deepEqual(await weighedOf(), [["0231", 55.2]]);
    assert.deepEqual(await noteWeight(database, noted(ram, { day, kilograms: 96.5, at: "2026-12-13T09:05:00.000Z" })), { ok: true, replaced: false });
    // The ewe goes through the scale again: one weight for the day, the last one typed.
    assert.deepEqual(await noteWeight(database, noted(ewe, { day, kilograms: 55.4, at: "2026-12-13T09:10:00.000Z" })), { ok: true, replaced: true });
    assert.deepEqual(await weighedOf(), [
      ["0150", 96.5],
      ["0231", 55.4],
    ]);
    assert.equal((await database.first("select count(*) as rows from sheep_weight_records where measured_on = ? and deleted_at is null", [day])).rows, 2);
    // A weight removed by mistake: the animal is to weigh again.
    const { id } = await database.first("select id from sheep_weight_records where sheep_id = ? and measured_on = ?", [ram, day]);
    await removeWeight(database, baobab, id);
    assert.deepEqual(await weighedOf(), [["0231", 55.4]]);
  });

  test("its list has the animals still to weigh first, then those that are done, the last one weighed first", () => {
    const animal = (tag, at) => ({ id: tag, tag, name: null, sex: "female", birthDay: null, weighed: at ? { kilograms: 50, at } : null, before: null });
    const session = [
      animal("0094", "2026-12-13T09:00:00.000Z"),
      animal("0150", null),
      // The server writes its moments another way than the phone: an hour later all the same.
      animal("0231", "2026-12-13T10:00:00+00:00"),
      animal("0302", null),
      animal("0313", "2026-12-13T09:30:00.000Z"),
    ];
    assert.deepEqual(
      inSessionOrder(session).map((each) => each.tag),
      ["0150", "0302", "0231", "0313", "0094"],
    );
    assert.deepEqual(
      session.map((each) => each.tag),
      ["0094", "0150", "0231", "0302", "0313"],
      "what it was given is as it was",
    );
    assert.deepEqual(inSessionOrder([]), []);
  });
});

describe("a weight noted on the phone", () => {
  test("is the animal's at once, and waits to be sent", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, { birth_date: "2024-09-14" });
    await weighed(database, ewe, "2026-11-09", 51.9);
    let told = 0;
    database.onChange(weightTables, () => {
      told += 1;
    });
    const id = nextId();

    assert.deepEqual(await noteWeight(database, noted(ewe, { id, day: "2026-12-13", kilograms: 54.5 })), { ok: true, replaced: false });

    assert.deepEqual(shown(await readWeights(database, baobab, ewe)), [
      ["2026-12-13", 54.5, { kilograms: 2.6, since: "2026-11-09" }],
      ["2026-11-09", 51.9, null],
    ]);
    assert.deepEqual(await weightRow(database, id), {
      sheep_id: ewe,
      farm_id: baobab,
      measured_on: "2026-12-13",
      weight_kg: 54.5,
      notes: null,
      created_at: noon,
      updated_at: null,
      deleted_at: null,
      local_state: "pending",
      local_changes: null,
    });
    assert.equal(told, 1, "the screens are told once");
    assert.deepEqual(await countWaiting(database, awa), { waiting: 1, refused: 0 });
    assert.equal((await readFlock(database, baobab))[0].lastWeightKg, 54.5, "the list has it too");
  });

  test("without a moment given, it is noted now by the phone's clock", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, {});
    const id = nextId();
    const before = Date.now();
    await noteWeight(database, { id, farmId: baobab, sheepId: ewe, userId: awa, day: "2026-12-13", kilograms: 54 });
    const at = Date.parse((await weightRow(database, id)).created_at);
    assert.ok(at >= before && at <= Date.now());
  });

  test("a second weight of the same day corrects the first: an animal has one weight a day", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, {});
    const first = nextId();
    await noteWeight(database, noted(ewe, { id: first, kilograms: 54.5 }));

    assert.deepEqual(await noteWeight(database, noted(ewe, { kilograms: 55 })), { ok: true, replaced: true });

    assert.deepEqual(shown(await readWeights(database, baobab, ewe)), [["2026-12-13", 55, null]]);
    assert.equal((await database.first("select count(*) as rows from sheep_weight_records")).rows, 1, "no second row");
    assert.deepEqual(await countWaiting(database, awa), { waiting: 1, refused: 0 });

    // The same for a weight the server has: only its kilograms wait.
    const ram = await fromServer(database, { tag_number: "0150", sex: "male" });
    const fromTheServer = await weighed(database, ram, "2026-12-13", 96);
    assert.deepEqual(await noteWeight(database, noted(ram, { kilograms: 96.5 })), { ok: true, replaced: true });
    const row = await weightRow(database, fromTheServer);
    assert.deepEqual([row.weight_kg, row.local_state, row.local_changes], [96.5, "pending", JSON.stringify({ weight_kg: 96 })]);
    assert.deepEqual(await noteWeight(database, noted(ram, { kilograms: 96 })), { ok: true, replaced: true });
    assert.equal((await weightRow(database, fromTheServer)).local_state, "synced", "back to what the server has: nothing waits");

    // A weight that was removed does not hold its day.
    await removeWeight(database, baobab, first, noon);
    assert.deepEqual(await noteWeight(database, noted(ewe, { kilograms: 53 })), { ok: true, replaced: false });
    assert.deepEqual(shown(await readWeights(database, baobab, ewe)), [["2026-12-13", 53, null]]);
  });

  test("the day cannot be before the birth, and what the screen checks first is refused loudly", async () => {
    const database = await phoneWithFarm();
    const lamb = await fromServer(database, { tag_number: "0302", birth_date: "2026-06-14" });
    const unknownBirth = await fromServer(database, { tag_number: "0303" });

    assert.deepEqual(await noteWeight(database, noted(lamb, { day: "2026-06-13", kilograms: 4 })), { ok: false, error: "dayBeforeBirth" });
    assert.deepEqual(
      await noteWeight(database, noted(lamb, { day: "2026-06-14", kilograms: 4 })),
      { ok: true, replaced: false },
      "weighed the day it was born",
    );
    assert.deepEqual(await noteWeight(database, noted(unknownBirth, { day: "2001-01-01", kilograms: 40 })), { ok: true, replaced: false });

    for (const day of ["2026-02-31", "13/12/2026", ""]) {
      await assert.rejects(noteWeight(database, noted(unknownBirth, { day })), /not a day of the calendar/, day);
    }
    for (const kilograms of [0, -1, heaviestKg + 0.1, 54.55, Number.NaN]) {
      await assert.rejects(noteWeight(database, noted(unknownBirth, { kilograms })), /more than 0 and at most 250 kg/, String(kilograms));
    }
    assert.deepEqual(await noteWeight(database, noted(unknownBirth, { day: "2026-12-12", kilograms: heaviestKg })), { ok: true, replaced: false });
    assert.deepEqual(await noteWeight(database, noted(unknownBirth, { day: "2026-12-11", kilograms: 0.1 })), { ok: true, replaced: false });
    assert.equal((await database.first("select count(*) as rows from sheep_weight_records")).rows, 4, "only what was accepted is there");
  });

  test("nothing is written on a phone that is not this person's, for a farm they have left, or for an animal that is not there", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, {});
    const deleted = await fromServer(database, { tag_number: "0402", deleted_at: noon });
    const elsewhere = await fromServer(database, { tag_number: "0500", farm_id: niayes });

    assert.deepEqual(await noteWeight(database, noted(ewe, { userId: moussa })), { ok: false, error: "notHere" }, "the phone is Awa's");
    assert.deepEqual(await noteWeight(database, noted(deleted)), { ok: false, error: "notHere" });
    assert.deepEqual(await noteWeight(database, noted("no-such-animal")), { ok: false, error: "notHere" });
    assert.deepEqual(await noteWeight(database, noted(elsewhere)), { ok: false, error: "notHere" }, "an animal of another farm");
    await database.run("update farm_members set deleted_at = ? where farm_id = ? and user_id = ?", [noon, baobab, awa]);
    assert.deepEqual(await noteWeight(database, noted(ewe)), { ok: false, error: "notHere" }, "no longer in the farm");
    assert.equal((await database.first("select count(*) as rows from sheep_weight_records")).rows, 0);
  });
});

describe("a weight corrected or removed", () => {
  test("its kilograms and its day change on the phone, and only what changed waits", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, { birth_date: "2024-09-14" });
    const older = await weighed(database, ewe, "2026-11-09", 51.9);
    const latest = await weighed(database, ewe, "2026-12-01", 45);

    assert.deepEqual(await readWeight(database, baobab, latest), { id: latest, sheepId: ewe, day: "2026-12-01", kilograms: 45 });
    assert.deepEqual(await correctWeight(database, baobab, latest, { day: "2026-12-01", kilograms: 54 }), { ok: true, replaced: false });
    let row = await weightRow(database, latest);
    assert.deepEqual([row.weight_kg, row.measured_on, row.local_state, row.local_changes], [54, "2026-12-01", "pending", JSON.stringify({ weight_kg: 45 })]);

    assert.deepEqual(await correctWeight(database, baobab, latest, { day: "2026-12-02", kilograms: 54 }), { ok: true, replaced: false });
    row = await weightRow(database, latest);
    assert.deepEqual([row.measured_on, row.local_changes], ["2026-12-02", JSON.stringify({ weight_kg: 45, measured_on: "2026-12-01" })]);
    assert.deepEqual(shown(await readWeights(database, baobab, ewe)), [
      ["2026-12-02", 54, { kilograms: 2.1, since: "2026-11-09" }],
      ["2026-11-09", 51.9, null],
    ]);

    assert.deepEqual(
      await correctWeight(database, baobab, latest, { day: "2026-11-09", kilograms: 54 }),
      { ok: false, error: "dayTaken" },
      "the other weight has that day",
    );
    assert.deepEqual(await correctWeight(database, baobab, latest, { day: "2024-09-13", kilograms: 54 }), { ok: false, error: "dayBeforeBirth" });
    await removeWeight(database, baobab, older, noon);
    assert.deepEqual(
      await correctWeight(database, baobab, latest, { day: "2026-11-09", kilograms: 54 }),
      { ok: true, replaced: false },
      "a removed weight does not hold its day",
    );

    await assert.rejects(correctWeight(database, baobab, latest, { day: "2026-12-02", kilograms: 0 }), /more than 0/);
    await assert.rejects(correctWeight(database, baobab, latest, { day: "tomorrow", kilograms: 54 }), /not a day of the calendar/);
    assert.deepEqual(await correctWeight(database, niayes, latest, { day: "2026-12-02", kilograms: 54 }), { ok: false, error: "notHere" });
    assert.deepEqual(
      await correctWeight(database, baobab, older, { day: "2026-12-03", kilograms: 54 }),
      { ok: false, error: "notHere" },
      "a removed weight is not corrected",
    );
    assert.deepEqual(await correctWeight(database, baobab, "no-such-weight", { day: "2026-12-02", kilograms: 54 }), { ok: false, error: "notHere" });
    assert.equal(await readWeight(database, baobab, older), null);
    assert.equal(await readWeight(database, niayes, latest), null);
  });

  test("removed, it leaves the animal at once, its row is kept and waits to be sent as removed", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, {});
    const older = await weighed(database, ewe, "2026-11-09", 51.9);
    const latest = await weighed(database, ewe, "2026-12-01", 54);

    assert.deepEqual(await removeWeight(database, baobab, latest, noon), { ok: true, replaced: false });

    assert.deepEqual(shown(await readWeights(database, baobab, ewe)), [["2026-11-09", 51.9, null]]);
    const row = await weightRow(database, latest);
    assert.deepEqual([row.deleted_at, row.local_state, row.local_changes], [noon, "pending", JSON.stringify({ deleted_at: null })]);
    assert.equal((await readFlock(database, baobab))[0].lastWeightKg, 51.9, "the list goes back to the weight before");
    assert.deepEqual(await removeWeight(database, baobab, latest, noon), { ok: false, error: "notHere" }, "it is already removed");
    assert.deepEqual(await removeWeight(database, niayes, older, noon), { ok: false, error: "notHere" });
    assert.deepEqual(await removeWeight(database, baobab, "no-such-weight"), { ok: false, error: "notHere" });

    // One noted on this phone and not sent yet is kept too, as a removed one: its sending may be on its way.
    const here = nextId();
    await noteWeight(database, noted(ewe, { id: here, day: "2026-12-10", kilograms: 55 }));
    const before = Date.now();
    assert.deepEqual(await removeWeight(database, baobab, here), { ok: true, replaced: false });
    const removedHere = await weightRow(database, here);
    assert.ok(Date.parse(removedHere.deleted_at) >= before, "removed now by the phone's clock");
    assert.deepEqual([removedHere.updated_at, removedHere.local_state], [null, "pending"]);
  });

  test("giving up a change puts the weight back as the server has it, and one the server never had leaves the phone", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, {});
    const fromTheServer = await weighed(database, ewe, "2026-12-01", 54);
    const here = nextId();
    await noteWeight(database, noted(ewe, { id: here, day: "2026-12-10", kilograms: 55 }));
    await correctWeight(database, baobab, fromTheServer, { day: "2026-12-02", kilograms: 45 });

    assert.equal(await undoWeightChange(database, fromTheServer), true);
    assert.equal(await undoWeightChange(database, here), true);
    assert.equal(await undoWeightChange(database, "no-such-weight"), false);

    assert.deepEqual(shown(await readWeights(database, baobab, ewe)), [["2026-12-01", 54, null]]);
    assert.equal(await weightRow(database, here), null);
    assert.deepEqual(await countWaiting(database, awa), { waiting: 0, refused: 0 });
  });
});

describe("with the server", () => {
  async function ownersPhone() {
    const server = await newServer();
    const database = await openPhone();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    const calls = { fetchPage: pagesFor(server, userA), sendChange: changesFor(server, userA) };
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    return { server, database, farmId, calls };
  }
  const weights = (server) => serverRows(server, "sheep_weight_records");

  test("the sync sends a weight, its correction and its removal, and a second weight of the day stays one row", async () => {
    const { server, database, farmId, calls } = await ownersPhone();
    const ewe = await addSheep(server, userA, farmId, { tag_number: "0231", birth_date: "2024-09-14" });
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    const id = nextId();

    assert.deepEqual(await noteWeight(database, { id, farmId, sheepId: ewe, userId: userA, day: "2026-12-01", kilograms: 54.5 }), {
      ok: true,
      replaced: false,
    });
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    let [onServer] = await weights(server);
    assert.deepEqual(
      [onServer.id, onServer.farm_id, onServer.sheep_id, onServer.measured_on, onServer.weight_kg, onServer.deleted_at],
      [id, farmId, ewe, "2026-12-01", 54.5, null],
    );
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });

    assert.deepEqual(await noteWeight(database, { id: nextId(), farmId, sheepId: ewe, userId: userA, day: "2026-12-01", kilograms: 55 }), {
      ok: true,
      replaced: true,
    });
    assert.deepEqual(await correctWeight(database, farmId, id, { day: "2026-12-02", kilograms: 55 }), { ok: true, replaced: false });
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    const afterCorrection = await weights(server);
    assert.deepEqual(
      afterCorrection.map((row) => [row.id, row.measured_on, row.weight_kg]),
      [[id, "2026-12-02", 55]],
    );

    assert.deepEqual(await removeWeight(database, farmId, id), { ok: true, replaced: false });
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    [onServer] = await weights(server);
    assert.ok(onServer.deleted_at !== null, "marked as removed, the row kept");
    assert.deepEqual(await readWeights(database, farmId, ewe), []);
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    await server.close();
  });

  test("a worker notes a weight like the owner, and each phone gets the other's", async () => {
    const { server, database, farmId, calls } = await ownersPhone();
    const ewe = await addSheep(server, userA, farmId, { tag_number: "0231" });
    await addWeight(server, userA, farmId, ewe, { measured_on: "2026-11-09", weight_kg: 51.9 });
    const workersPhone = await openPhone();
    const workersCalls = { fetchPage: pagesFor(server, userB), sendChange: changesFor(server, userB) };
    assert.deepEqual(await syncAccount(workersPhone, workersCalls, userB), { ok: true });

    assert.deepEqual(await noteWeight(workersPhone, { id: nextId(), farmId, sheepId: ewe, userId: userB, day: "2026-12-01", kilograms: 54 }), {
      ok: true,
      replaced: false,
    });
    assert.deepEqual(await syncAccount(workersPhone, workersCalls, userB), { ok: true });
    assert.deepEqual(await countWaiting(workersPhone, userB), { waiting: 0, refused: 0 });

    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    assert.deepEqual(shown(await readWeights(database, farmId, ewe)), [
      ["2026-12-01", 54, { kilograms: 2.1, since: "2026-11-09" }],
      ["2026-11-09", 51.9, null],
    ]);
    await server.close();
  });

  test("a weight that was just noted is taken back alone: what somebody else noted or corrected of that day stays", async () => {
    const day = "2026-12-01";
    for (const [what, { had = null, heard = true, corrected = null, both = false, sent = true }] of Object.entries({
      "a new one that was not sent": { sent: false },
      "a new one that was sent": {},
      "one that took the place of another, not sent": { had: 51.9, sent: false },
      "one that took the place of another, sent": { had: 51.9 },
      "one that the owner corrected, which this phone has read": { corrected: 55 },
      "one that the owner corrected, which this phone has not read": { corrected: 55, heard: false },
      "one that took the place of another and was corrected, not read": { had: 51.9, corrected: 55, heard: false },
      "a second one of that day, which the farm did not take": { both: true },
    })) {
      const { server, database, farmId, calls } = await ownersPhone();
      const ewe = await addSheep(server, userA, farmId, { tag_number: "0231" });
      const first = had === null ? null : await addWeight(server, userA, farmId, ewe, { measured_on: day, weight_kg: had });
      const workersPhone = await openPhone();
      const workersCalls = { fetchPage: pagesFor(server, userB), sendChange: changesFor(server, userB) };
      const connects = async (...who) => {
        for (const one of who) {
          assert.deepEqual(await syncAccount(...(one === userA ? [database, calls, userA] : [workersPhone, workersCalls, userB])), { ok: true });
        }
      };
      await connects(userA, userB);
      if (both) await noteWeight(database, { id: nextId(), farmId, sheepId: ewe, userId: userA, day, kilograms: 60 });
      const id = nextId();
      const noted = { sheepId: ewe, day, kilograms: 54 };
      const { replaced } = await noteWeight(workersPhone, { ...noted, id, farmId, userId: userB });
      assert.equal(replaced, had !== null);
      if (sent) await connects(userA, userB, userA);
      if (corrected !== null) {
        assert.equal((await correctWeight(database, farmId, first ?? id, { day, kilograms: corrected })).ok, true);
        await connects(userA);
        if (heard) await connects(userB);
      }
      const outcome = await takeBackWeight(workersPhone, farmId, { ...noted, id, replaced: had });
      assert.deepEqual(outcome, corrected !== null && heard ? { ok: false, error: "changed" } : { ok: true, replaced: had !== null }, what);
      await connects(userB, userA, userB);
      const stands = corrected ?? had ?? (both ? 60 : null);
      const active = (await weights(server)).filter((row) => row.deleted_at === null);
      assert.deepEqual(
        active.map((row) => row.weight_kg),
        stands === null ? [] : [stands],
        what,
      );
      assert.equal((await readFlock(database, farmId))[0].lastWeightKg, stands, what);
      assert.equal((await readFlock(workersPhone, farmId))[0].lastWeightKg, stands, what);
      assert.deepEqual(await countWaiting(workersPhone, userB), { waiting: 0, refused: corrected !== null && !heard ? 1 : 0 }, `${what}: a person decides`);
      await server.close();
    }
  });

  test("noted for an animal entered without a connection, under a tag number another phone took: the weight waits for the animal and goes with it once it is corrected", async () => {
    const { server, database, farmId, calls } = await ownersPhone();
    await addSheep(server, userB, farmId, { tag_number: "0231", name: "Entered by Moussa" });
    const mine = nextId();
    const weight = nextId();
    await createSheep(database, { id: mine, farmId, userId: userA, tag: "0231", sex: "female", name: "Awa" });
    assert.deepEqual(await noteWeight(database, { id: weight, farmId, sheepId: mine, userId: userA, day: "2026-12-01", kilograms: 54 }), {
      ok: true,
      replaced: false,
    });

    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });

    assert.deepEqual(
      await countWaiting(database, userA),
      { waiting: 0, refused: 2 },
      "the server takes neither the animal nor a weight for an animal it does not have",
    );
    assert.equal((await weights(server)).length, 0);
    const [refused] = await readWeights(database, farmId, mine);
    assert.deepEqual([refused.kilograms, refused.refused], [54, { isNew: true, removal: false }], "the weight is still the animal's on the phone");

    assert.deepEqual(await correctSheep(database, farmId, mine, { tag: "0232", sex: "female", name: "Awa" }), { ok: true });
    assert.deepEqual(await countWaiting(database, userA), { waiting: 2, refused: 0 }, "corrected, the animal gets another try, and so does its weight");
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });

    assert.deepEqual(
      (await weights(server)).map((row) => [row.id, row.sheep_id, row.weight_kg]),
      [[weight, mine, 54]],
    );
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    await server.close();
  });

  test("the same, given up: the weight noted for an animal the server never had goes with it", async () => {
    const { server, database, farmId, calls } = await ownersPhone();
    await addSheep(server, userB, farmId, { tag_number: "0231" });
    const mine = nextId();
    await createSheep(database, { id: mine, farmId, userId: userA, tag: "0231", sex: "female" });
    await noteWeight(database, { id: nextId(), farmId, sheepId: mine, userId: userA, day: "2026-12-01", kilograms: 54 });
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 2 });

    assert.equal(await undoSheepChange(database, mine), true);

    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 }, "nothing is left that no screen could put right");
    assert.equal((await database.first("select count(*) as rows from sheep_weight_records")).rows, 0);
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    assert.equal((await weights(server)).length, 0);
    await server.close();
  });

  test("giving up a change to an animal the server has leaves its weights alone, the one not sent yet too", async () => {
    const { server, database, farmId, calls } = await ownersPhone();
    const ewe = await addSheep(server, userA, farmId, { tag_number: "0231" });
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    const weight = nextId();
    await noteWeight(database, { id: weight, farmId, sheepId: ewe, userId: userA, day: "2026-12-01", kilograms: 54 });
    await correctSheep(database, farmId, ewe, { tag: "0231", sex: "female", name: "Awa" });

    assert.equal(await undoSheepChange(database, ewe), true);

    assert.deepEqual(shown(await readWeights(database, farmId, ewe)), [["2026-12-01", 54, null]]);
    assert.deepEqual(await countWaiting(database, userA), { waiting: 1, refused: 0 }, "the weight still waits to be sent");
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    assert.deepEqual(
      (await weights(server)).map((row) => [row.id, row.weight_kg]),
      [[weight, 54]],
    );
    await server.close();
  });
});
