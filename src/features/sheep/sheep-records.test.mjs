// Checks what the screens read about the animals in the phone's database, on a
// real SQLite (Node's own), and what a person enters there: the flock and its
// order, the ages and the groups, the search, a new animal and its tag number,
// and an animal the server refuses, with a real Postgres in memory as the server.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { userA, userB } from "../../../supabase/tests/server-database.mjs";
import { claimFor, forgetAccount } from "../../lib/db/account.ts";
import { countWaiting } from "../../lib/sync/local-changes.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import { addSheep, addWeight, changesFor, createFarm, join, newServer, openPhone, pagesFor, serverRows } from "../../lib/sync/testing/phone-and-server.mjs";
import {
  compareTags,
  correctSheep,
  countFlock,
  countRefusedSheep,
  createSheep,
  flockTables,
  hasSheep,
  longestSheepText,
  longestTag,
  readFlock,
  readSheepEntry,
  readSheepProfile,
  removeSheep,
  searchFlock,
  searchWords,
  stageOf,
  undoSheepChange,
} from "./sheep-records.ts";

const awa = "aaaaaaaa-0000-4000-8000-000000000001";
const moussa = "bbbbbbbb-0000-4000-8000-000000000002";
const baobab = "11111111-0000-4000-8000-00000000000a";
const niayes = "22222222-0000-4000-8000-00000000000b";
const noon = "2026-12-13T12:00:00.000Z";
const today = "2026-12-13";

// Ids as the phone makes them, one per animal of a test.
let made = 0;
const nextId = () => `5eeb0000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;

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
  await database.run("insert into farm_members (farm_id, user_id, role, name, created_at, updated_at) values (?, ?, 'worker', 'Moussa', ?, ?)", [baobab, moussa, noon, noon]);
  return database;
}

// An animal as the server gave it, written straight into the phone's table.
const fromServer = (database, values) => {
  const row = { id: nextId(), farm_id: baobab, tag_number: "0001", sex: "female", status: "alive", created_at: noon, updated_at: noon, ...values };
  const columns = Object.keys(row);
  return database.run(`insert into sheep (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`, Object.values(row)).then(() => row.id);
};
const weigh = (database, sheepId, measuredOn, kilograms, more = {}) => {
  const row = { id: nextId(), farm_id: baobab, sheep_id: sheepId, measured_on: measuredOn, weight_kg: kilograms, created_at: noon, updated_at: noon, ...more };
  const columns = Object.keys(row);
  return database.run(`insert into sheep_weight_records (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`, Object.values(row));
};
const entered = (values) => ({ id: nextId(), farmId: baobab, userId: awa, tag: "0231", sex: "female", at: noon, ...values });
const tags = (animals) => animals.map((animal) => animal.tag);

describe("tag numbers in order", () => {
  test("as a person counts them, whatever the zeros and the capitals", () => {
    const shuffled = ["A10", "10", "0231", "a2", "9", "0150", "SN-2024-0231", "SN-2024-0031", "B1", "1000"];
    assert.deepEqual([...shuffled].sort(compareTags), ["9", "10", "0150", "0231", "1000", "a2", "A10", "B1", "SN-2024-0031", "SN-2024-0231"]);
    assert.equal(compareTags("0231", "0231"), 0);
    assert.ok(compareTags("7", "007") < 0, "the same number: the shorter writing first");
    assert.ok(compareTags("a2", "A2") !== 0 && compareTags("a2", "A2") === -compareTags("A2", "a2"), "two writings never share a place");
    assert.ok(compareTags("12", "12b") < 0);
  });
});

describe("the flock of a farm", () => {
  test("is the animals that are alive and were not deleted, by tag number, each with its last weight", async () => {
    const database = await phoneWithFarm();
    const awaTheEwe = await fromServer(database, { tag_number: "0231", name: "Awa", birth_date: "2024-09-14" });
    const samba = await fromServer(database, { tag_number: "0150", name: "Samba", sex: "male" });
    await fromServer(database, { tag_number: "9", birth_date: "2026-06-14" });
    await fromServer(database, { tag_number: "0400", status: "sold" });
    await fromServer(database, { tag_number: "0401", status: "dead" });
    await fromServer(database, { tag_number: "0402", deleted_at: noon });
    await fromServer(database, { tag_number: "0500", farm_id: niayes });
    await weigh(database, awaTheEwe, "2026-11-02", 52.4);
    await weigh(database, awaTheEwe, "2026-12-01", 54);
    await weigh(database, awaTheEwe, "2026-12-05", 99, { deleted_at: noon });
    // Two weights of the same day: the one noted last.
    await weigh(database, samba, "2026-12-01", 95, { created_at: "2026-12-01T08:00:00+00:00" });
    await weigh(database, samba, "2026-12-01", 96.5, { created_at: "2026-12-01T09:00:00+00:00" });

    assert.deepEqual(await readFlock(database, baobab), [
      { id: (await database.first("select id from sheep where tag_number = '9'")).id, tag: "9", name: null, sex: "female", birthDay: "2026-06-14", lastWeightKg: null, refused: null },
      { id: samba, tag: "0150", name: "Samba", sex: "male", birthDay: null, lastWeightKg: 96.5, refused: null },
      { id: awaTheEwe, tag: "0231", name: "Awa", sex: "female", birthDay: "2024-09-14", lastWeightKg: 54, refused: null },
    ]);
    assert.deepEqual(tags(await readFlock(database, niayes)), ["0500"]);
    assert.deepEqual(await readFlock(database, "no-such-farm"), []);
    assert.deepEqual([...flockTables], ["sheep", "sheep_weight_records"], "the list is read again when an animal or a weight changes");
  });

  test("an animal the server refused comes first, with the reason the screen has words for", async () => {
    const database = await phoneWithFarm();
    await fromServer(database, { tag_number: "0100" });
    const refused = (tag, error) => fromServer(database, { tag_number: tag, updated_at: null, local_state: "refused", local_error: error });
    await refused("0900", JSON.stringify({ code: "23505", message: 'duplicate key value violates unique constraint "sheep_tag_key"' }));
    await refused("0901", JSON.stringify({ code: "23503", message: "no such sire" }));
    await refused("0902", JSON.stringify({ code: "23505", message: "another unique rule" }));
    await refused("0903", "not a reason at all");
    await refused("0904", null);
    // An animal the server has, and a change to it that the server refused.
    await fromServer(database, { tag_number: "0905", local_state: "refused", local_error: JSON.stringify({ code: "23514", message: "a rule about its measurements" }) });
    // One that was deleted on this phone, which the server keeps because it has a lamb there: in the server's own words.
    const keptByTheServer = JSON.stringify({ code: "23514", message: "an animal that has offspring cannot be deleted, mark it sold or dead instead" });
    await fromServer(database, { tag_number: "0906", deleted_at: noon, local_state: "refused", local_changes: JSON.stringify({ deleted_at: null }), local_error: keptByTheServer });
    // Deleted here for no reason the screen has words for, and one that was sold meanwhile.
    await fromServer(database, { tag_number: "0907", deleted_at: noon, local_state: "refused", local_changes: JSON.stringify({ deleted_at: null }), local_error: null });
    await fromServer(database, { tag_number: "0908", status: "sold", local_state: "refused", local_error: null });
    // Deleted for good, and sold: neither is in the flock.
    await fromServer(database, { tag_number: "0909", deleted_at: noon });
    await fromServer(database, { tag_number: "0910", status: "sold" });

    const flock = await readFlock(database, baobab);
    const said = (animal) => {
      if (!animal.refused) {
        return "fine";
      }
      return [animal.refused.reason, animal.refused.isNew ? "new" : "a change", ...(animal.refused.removal ? ["deleted here"] : [])].join(", ");
    };
    assert.deepEqual(
      flock.map((animal) => `${animal.tag} ${said(animal)}`),
      [
        "0900 tagTaken, new",
        "0901 other, new",
        "0902 other, new",
        "0903 other, new",
        "0904 other, new",
        "0905 other, a change",
        "0906 hasOffspring, a change, deleted here",
        "0907 other, a change, deleted here",
        "0908 other, a change",
        "0100 fine",
      ],
      "whatever the server refused is in the list, also when it was to delete the animal",
    );
    assert.equal(await countRefusedSheep(database, baobab), 9);
    assert.equal(await countRefusedSheep(database, niayes), 0);
  });

  test("what an animal is called at its age, and how the groups are counted", () => {
    const animal = (sex, birthDay) => ({ id: nextId(), tag: "1", name: null, sex, birthDay, lastWeightKg: null, refused: null });
    assert.deepEqual(stageOf(animal("female", "2024-09-14"), today), { stage: "ewe", age: { years: 2, months: 2, days: 820 } });
    assert.equal(stageOf(animal("male", "2023-01-01"), today).stage, "ram");
    assert.equal(stageOf(animal("female", "2026-06-14"), today).stage, "eweLamb");
    assert.equal(stageOf(animal("male", "2026-12-13"), today).stage, "ramLamb");
    assert.equal(stageOf(animal("female", "2025-12-14"), today).stage, "eweLamb", "a lamb until the day of its first year");
    assert.equal(stageOf(animal("female", "2025-12-13"), today).stage, "ewe");
    assert.deepEqual(stageOf(animal("male", null), today), { stage: "ram", age: null }, "an animal whose birth is not known counts as grown");

    const flock = [
      animal("female", "2024-09-14"),
      animal("female", null),
      animal("male", "2023-01-01"),
      animal("female", "2026-06-14"),
      animal("male", "2026-11-30"),
    ];
    assert.deepEqual(countFlock(flock, today), { all: 5, ewes: 2, rams: 1, lambs: 2 });
    assert.deepEqual(countFlock([], today), { all: 0, ewes: 0, rams: 0, lambs: 0 });
  });

  test("the search finds a tag number or a name, whatever the capitals, the accents and the #", () => {
    const animal = (tag, name, sex = "female", birthDay = null) => ({ id: nextId(), tag, name, sex, birthDay, lastWeightKg: null, refused: null });
    const flock = [animal("0231", "Awa"), animal("0150", "Samba", "male"), animal("0302", null, "female", "2026-06-14"), animal("SN-0231", "Bébé", "male", "2026-10-01")];
    const found = (typed, filter = "all") => tags(searchFlock(flock, filter, typed, today));

    assert.deepEqual(found(""), ["0231", "0150", "0302", "SN-0231"], "nothing typed: everyone, in the order given");
    assert.deepEqual(found("  "), ["0231", "0150", "0302", "SN-0231"]);
    assert.deepEqual(found("0231"), ["0231", "SN-0231"]);
    assert.deepEqual(found("#0231"), ["0231", "SN-0231"]);
    assert.deepEqual(found("sn-02"), ["SN-0231"]);
    assert.deepEqual(found("AWA"), ["0231"]);
    assert.deepEqual(found("bebe"), ["SN-0231"]);
    assert.deepEqual(found("BÉB"), ["SN-0231"]);
    assert.deepEqual(found("amb"), ["0150"]);
    assert.deepEqual(found("zzz"), []);
    assert.deepEqual(found("", "ewes"), ["0231"]);
    assert.deepEqual(found("", "rams"), ["0150"]);
    assert.deepEqual(found("", "lambs"), ["0302", "SN-0231"]);
    assert.deepEqual(found("0231", "lambs"), ["SN-0231"], "the group and what was typed, together");
    assert.equal(searchWords("  #SN  0231 Bébé "), "sn 0231 bebe");
  });
});

describe("an animal entered on the phone", () => {
  test("is in the flock at once, and waits to be sent", async () => {
    const database = await phoneWithFarm();
    let told = 0;
    database.onChange(flockTables, () => {
      told += 1;
    });
    const id = nextId();

    assert.deepEqual(await createSheep(database, entered({ id, tag: "  0231 ", name: " Awa ", breed: "Ladoum", birthDay: "2024-09-14" })), { ok: true });

    assert.deepEqual(await readFlock(database, baobab), [
      { id, tag: "0231", name: "Awa", sex: "female", birthDay: "2024-09-14", lastWeightKg: null, refused: null },
    ]);
    assert.deepEqual(
      await database.first("select farm_id, tag_number, name, breed, sex, birth_date, status, created_at, updated_at, deleted_at, local_state, local_revision from sheep"),
      {
        farm_id: baobab,
        tag_number: "0231",
        name: "Awa",
        breed: "Ladoum",
        sex: "female",
        birth_date: "2024-09-14",
        status: "alive",
        created_at: noon,
        updated_at: null,
        deleted_at: null,
        local_state: "pending",
        local_revision: 1,
      },
    );
    assert.equal(told, 1, "the list is told");
    assert.deepEqual(await countWaiting(database, awa), { waiting: 1, refused: 0 });
    assert.equal(await hasSheep(database, baobab), true);
    assert.equal(await hasSheep(database, niayes), false);

    // The least a person can say of an animal: its tag number and its sex.
    assert.deepEqual(await createSheep(database, entered({ tag: "0150", sex: "male", name: "  ", breed: "" })), { ok: true });
    assert.deepEqual(await database.first("select name, breed, birth_date, sex from sheep where tag_number = '0150'"), { name: null, breed: null, birth_date: null, sex: "male" });
  });

  test("without a moment given, it is entered now by the phone's clock", async () => {
    const database = await phoneWithFarm();
    const before = Date.now();
    assert.deepEqual(await createSheep(database, { ...entered({}), at: undefined }), { ok: true });
    const { created_at: createdAt } = await database.first("select created_at from sheep");
    assert.ok(Date.parse(createdAt) >= before && Date.parse(createdAt) <= Date.now(), createdAt);
  });

  test("a tag number belongs to one animal of a farm, whatever its capitals", async () => {
    const database = await phoneWithFarm();
    assert.deepEqual(await createSheep(database, entered({ tag: "SN-0231" })), { ok: true });
    await fromServer(database, { tag_number: "0400", status: "sold" });
    await fromServer(database, { tag_number: "0402", deleted_at: noon });

    assert.deepEqual(await createSheep(database, entered({ tag: "SN-0231" })), { ok: false, error: "tagTaken" });
    assert.deepEqual(await createSheep(database, entered({ tag: " sn-0231 " })), { ok: false, error: "tagTaken" });
    assert.deepEqual(await createSheep(database, entered({ tag: "0400" })), { ok: false, error: "tagTaken" }, "an animal that was sold keeps its tag number");
    assert.equal((await database.first("select count(*) as rows from sheep")).rows, 3, "nothing was written");

    assert.deepEqual(await createSheep(database, entered({ tag: "0402" })), { ok: true }, "the tag of an animal entered by mistake and deleted is free again");
    assert.deepEqual(await createSheep(database, entered({ tag: "SN-0231", farmId: niayes })), { ok: true }, "another farm has its own tag numbers");
  });

  test("values the screen checks first are refused loudly, and nothing is written", async () => {
    const database = await phoneWithFarm();
    await assert.rejects(createSheep(database, entered({ tag: "   " })), /tag number has 1 to/);
    await assert.rejects(createSheep(database, entered({ tag: "9".repeat(longestTag + 1) })), /tag number has 1 to/);
    await assert.rejects(createSheep(database, entered({ name: "n".repeat(longestSheepText + 1) })), /characters at most/);
    await assert.rejects(createSheep(database, entered({ breed: "b".repeat(longestSheepText + 1) })), /characters at most/);
    await assert.rejects(createSheep(database, entered({ sex: "ewe" })), /female or male/);
    for (const birthDay of ["2026-02-31", "14/06/2026", "2026-6-14", ""]) {
      await assert.rejects(createSheep(database, entered({ birthDay })), /not a day of the calendar/, birthDay);
    }
    assert.equal(await hasSheep(database, baobab), false);
    assert.deepEqual(await createSheep(database, entered({ tag: "9".repeat(longestTag), name: "é".repeat(longestSheepText) })), { ok: true }, "the longest that fits, counted in letters");
  });

  test("nothing is written on a phone that is not this person's, or for a farm they have left", async () => {
    const database = await phoneWithFarm();
    assert.deepEqual(await createSheep(database, entered({ userId: moussa })), { ok: false, error: "notHere" }, "the phone is Awa's");
    await database.run("update farm_members set deleted_at = ? where farm_id = ? and user_id = ?", [noon, baobab, awa]);
    assert.deepEqual(await createSheep(database, entered({})), { ok: false, error: "notHere" }, "her membership has ended");
    assert.deepEqual(await createSheep(database, entered({ farmId: "a-farm-of-someone-else" })), { ok: false, error: "notHere" });
    await forgetAccount(database);
    assert.deepEqual(await createSheep(database, entered({ farmId: niayes })), { ok: false, error: "notHere" }, "she has signed out");
    assert.equal((await database.first("select count(*) as rows from sheep")).rows, 0);
  });
});

describe("the profile of an animal", () => {
  test("is what the phone has of it, with its last weight and the day it was weighed", async () => {
    const database = await phoneWithFarm();
    const awaTheEwe = await fromServer(database, { tag_number: "0231", name: "Awa", breed: "Ladoum", birth_date: "2024-09-14" });
    const samba = await fromServer(database, { tag_number: "0150", sex: "male" });
    await weigh(database, awaTheEwe, "2026-11-02", 52.4);
    await weigh(database, awaTheEwe, "2026-12-01", 54.5);
    await weigh(database, awaTheEwe, "2026-12-05", 99, { deleted_at: noon });
    await weigh(database, samba, "2026-12-01", 95, { created_at: "2026-12-01T08:00:00+00:00" });
    await weigh(database, samba, "2026-12-01", 96.5, { created_at: "2026-12-01T09:00:00+00:00" });

    assert.deepEqual(await readSheepProfile(database, baobab, awaTheEwe), {
      id: awaTheEwe,
      tag: "0231",
      name: "Awa",
      sex: "female",
      breed: "Ladoum",
      birthDay: "2024-09-14",
      status: "alive",
      lastWeight: { kilograms: 54.5, day: "2026-12-01" },
      refused: null,
    });
    assert.deepEqual(await readSheepProfile(database, baobab, samba), {
      id: samba,
      tag: "0150",
      name: null,
      sex: "male",
      breed: null,
      birthDay: null,
      status: "alive",
      lastWeight: { kilograms: 96.5, day: "2026-12-01" },
      refused: null,
    });
  });

  test("an animal that was sold or died still has one, a deleted one has none", async () => {
    const database = await phoneWithFarm();
    const sold = await fromServer(database, { tag_number: "0400", status: "sold" });
    const dead = await fromServer(database, { tag_number: "0401", status: "dead" });
    const deleted = await fromServer(database, { tag_number: "0402", deleted_at: noon });
    const elsewhere = await fromServer(database, { tag_number: "0500", farm_id: niayes });
    // Deleted on this phone, which the server refused: it waits there to be put back.
    const kept = await fromServer(database, { tag_number: "0403", deleted_at: noon, local_state: "refused", local_changes: JSON.stringify({ deleted_at: null }) });

    assert.equal((await readSheepProfile(database, baobab, sold)).status, "sold");
    assert.equal((await readSheepProfile(database, baobab, dead)).status, "dead");
    assert.equal((await readSheepProfile(database, baobab, sold)).lastWeight, null);
    assert.equal(await readSheepProfile(database, baobab, deleted), null);
    assert.equal(await readSheepProfile(database, baobab, elsewhere), null, "an animal of another farm is not this farm's");
    assert.equal((await readSheepProfile(database, niayes, elsewhere)).tag, "0500");
    assert.equal(await readSheepProfile(database, baobab, "no-such-animal"), null);
    assert.deepEqual((await readSheepProfile(database, baobab, kept)).refused, { reason: "other", isNew: false, removal: true });
    assert.equal(await readSheepEntry(database, baobab, kept), null, "there is nothing to correct in an animal that is deleted here");
  });
});

describe("an animal entered by mistake", () => {
  test("is deleted on the phone at once, waits to be sent, and its tag number is free again", async () => {
    const database = await phoneWithFarm();
    const mistake = await fromServer(database, { tag_number: "0231", name: "Awa" });
    await fromServer(database, { tag_number: "0150", sex: "male" });
    await weigh(database, mistake, "2026-12-01", 54);
    let told = 0;
    database.onChange(flockTables, () => {
      told += 1;
    });

    assert.deepEqual(await removeSheep(database, baobab, mistake, "2026-12-14T09:30:00.000Z"), { ok: true });

    assert.deepEqual(tags(await readFlock(database, baobab)), ["0150"], "it has left the flock");
    assert.equal(told, 1, "the list is told");
    assert.deepEqual(await database.first("select deleted_at, local_state, local_changes from sheep where id = ?", [mistake]), {
      deleted_at: "2026-12-14T09:30:00.000Z",
      local_state: "pending",
      local_changes: JSON.stringify({ deleted_at: null }),
    });
    assert.deepEqual(await countWaiting(database, awa), { waiting: 1, refused: 0 });
    assert.equal(await readSheepProfile(database, baobab, mistake), null);
    assert.equal(await readSheepEntry(database, baobab, mistake), null);
    assert.deepEqual(await removeSheep(database, baobab, mistake), { ok: false, error: "notHere" }, "a second press finds nothing");
    assert.deepEqual(await createSheep(database, entered({ tag: "0231", name: "Awa", sex: "male" })), { ok: true }, "entered again, as it should have been");
    assert.deepEqual(tags(await readFlock(database, baobab)), ["0150", "0231"]);
  });

  test("without a moment given, it is deleted now by the phone's clock", async () => {
    const database = await phoneWithFarm();
    const mistake = await fromServer(database, { tag_number: "0231" });
    const before = Date.now();
    assert.deepEqual(await removeSheep(database, baobab, mistake), { ok: true });
    const { deleted_at: deletedAt } = await database.first("select deleted_at from sheep where id = ?", [mistake]);
    assert.ok(Date.parse(deletedAt) >= before && Date.parse(deletedAt) <= Date.now(), deletedAt);
  });

  test("the last animal of a farm can go: the farm then has none", async () => {
    const database = await phoneWithFarm();
    const only = await fromServer(database, { tag_number: "0231" });
    assert.equal(await hasSheep(database, baobab), true);
    assert.deepEqual(await removeSheep(database, baobab, only), { ok: true });
    assert.equal(await hasSheep(database, baobab), false);
    assert.deepEqual(await readFlock(database, baobab), []);
  });

  test("an animal that has a lamb on this phone stays, and the form is told before it offers to delete it", async () => {
    const database = await phoneWithFarm();
    const dam = await fromServer(database, { tag_number: "0094" });
    const sire = await fromServer(database, { tag_number: "0108", sex: "male" });
    const lamb = await fromServer(database, { tag_number: "0302", sire_id: sire, dam_id: dam, birth_date: "2026-06-14" });

    assert.deepEqual(await removeSheep(database, baobab, dam), { ok: false, error: "hasOffspring" });
    assert.deepEqual(await removeSheep(database, baobab, sire), { ok: false, error: "hasOffspring" });
    assert.equal((await readSheepEntry(database, baobab, dam)).hasOffspring, true);
    assert.equal((await readSheepEntry(database, baobab, sire)).hasOffspring, true);
    assert.equal((await readSheepEntry(database, baobab, lamb)).hasOffspring, false);
    assert.deepEqual(tags(await readFlock(database, baobab)), ["0094", "0108", "0302"], "nothing was deleted");
    assert.deepEqual(await countWaiting(database, awa), { waiting: 0, refused: 0 });

    // The lamb was the mistake: once it is deleted, its parents have no offspring left.
    assert.deepEqual(await removeSheep(database, baobab, lamb), { ok: true });
    assert.equal((await readSheepEntry(database, baobab, dam)).hasOffspring, false);
    assert.deepEqual(await removeSheep(database, baobab, dam), { ok: true });
    assert.deepEqual(tags(await readFlock(database, baobab)), ["0108"]);
  });

  test("nothing is deleted for another farm, or of an animal the phone does not have", async () => {
    const database = await phoneWithFarm();
    const mine = await fromServer(database, { tag_number: "0231" });
    assert.deepEqual(await removeSheep(database, niayes, mine), { ok: false, error: "notHere" });
    assert.deepEqual(await removeSheep(database, baobab, "no-such-animal"), { ok: false, error: "notHere" });
    assert.deepEqual(tags(await readFlock(database, baobab)), ["0231"]);
    assert.deepEqual(await countWaiting(database, awa), { waiting: 0, refused: 0 });
  });
});

describe("with the server", () => {
  // The farm of userA with a worker (userB) on a real server, and the owner's phone with everything read.
  async function ownersPhone() {
    const server = await newServer();
    const database = await openPhone();
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await join(server, userA, farmId, userB, "Moussa");
    const calls = { fetchPage: pagesFor(server, userA), sendChange: changesFor(server, userA) };
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    return { server, database, farmId, calls };
  }
  const enter = (farmId, values) => ({ id: nextId(), farmId, userId: userA, tag: "0231", sex: "female", ...values });

  test("the sync sends a new animal, and the flock is then the server's", async () => {
    const { server, database, farmId, calls } = await ownersPhone();
    const id = nextId();
    assert.deepEqual(await createSheep(database, enter(farmId, { id, name: "Awa", breed: "Ladoum", birthDay: "2024-09-14" })), { ok: true });

    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });

    const [onServer] = await serverRows(server, "sheep");
    assert.deepEqual(
      [onServer.id, onServer.farm_id, onServer.tag_number, onServer.name, onServer.breed, onServer.sex, onServer.birth_date, onServer.status],
      [id, farmId, "0231", "Awa", "Ladoum", "female", "2024-09-14", "alive"],
    );
    assert.deepEqual(await readFlock(database, farmId), [
      { id, tag: "0231", name: "Awa", sex: "female", birthDay: "2024-09-14", lastWeightKg: null, refused: null },
    ]);
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    await server.close();
  });

  test("a tag number taken on another phone meanwhile: the animal is refused, then goes with another tag, or leaves the phone", async () => {
    const { server, database, farmId, calls } = await ownersPhone();
    // Moussa enters #0231 on his phone. This phone has not synced since.
    await addSheep(server, userB, farmId, { tag_number: "0231", name: "Entered by Moussa" });
    const mine = nextId();
    assert.deepEqual(await createSheep(database, enter(farmId, { id: mine, name: "Awa" })), { ok: true }, "nothing on this phone says the tag is taken");

    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });

    const flock = await readFlock(database, farmId);
    assert.deepEqual(
      flock.map((animal) => [animal.tag, animal.name, animal.refused]),
      [
        ["0231", "Awa", { reason: "tagTaken", isNew: true, removal: false }],
        ["0231", "Entered by Moussa", null],
      ],
      "both are in the list: the one the server refused first, with why",
    );
    assert.equal(await countRefusedSheep(database, farmId), 1);
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 1 });
    // What the form shows to correct it.
    assert.deepEqual(await readSheepEntry(database, farmId, mine), {
      tag: "0231",
      name: "Awa",
      breed: null,
      sex: "female",
      birthDay: null,
      refused: { reason: "tagTaken", isNew: true, removal: false },
      hasOffspring: false,
    });
    assert.equal(await readSheepEntry(database, farmId, "no-such-animal"), null);
    assert.equal(await readSheepEntry(database, "another-farm", mine), null);

    // The tag of another animal of the list is no way out, and one that is free is.
    const asEntered = { tag: "0231", sex: "female", name: "Awa" };
    assert.deepEqual(await correctSheep(database, farmId, mine, asEntered), { ok: false, error: "tagTaken" });
    assert.deepEqual(await correctSheep(database, farmId, mine, { ...asEntered, tag: " 0232 ", breed: "Ladoum", birthDay: "2024-09-14" }), { ok: true });
    assert.deepEqual(await countWaiting(database, userA), { waiting: 1, refused: 0 });
    assert.equal((await readFlock(database, farmId)).find((animal) => animal.id === mine).refused, null, "it waits again, without the reason");
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    assert.deepEqual(
      (await serverRows(server, "sheep")).map((row) => `${row.tag_number} ${row.name} ${row.breed} ${row.birth_date}`).sort(),
      ["0231 Entered by Moussa null null", "0232 Awa Ladoum 2024-09-14"],
      "it went whole, as it was corrected",
    );
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    const corrected = { tag: "0232", sex: "female", name: "Awa", breed: "Ladoum", birthDay: "2024-09-14" };
    assert.deepEqual(await correctSheep(database, farmId, mine, corrected), { ok: true }, "an animal's own tag number is not another animal's");
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 }, "and saying again what the phone has changes nothing");
    await assert.rejects(correctSheep(database, farmId, mine, { ...corrected, tag: "" }), /tag number has 1 to/);
    await assert.rejects(correctSheep(database, farmId, mine, { ...corrected, birthDay: "2026-02-31" }), /not a day of the calendar/);
    assert.deepEqual(await correctSheep(database, farmId, "no-such-animal", { ...corrected, tag: "0999" }), { ok: false, error: "notHere" });

    // An animal the server has is corrected the same way: only what changed is sent.
    const changes = [];
    const noting = { ...calls, sendChange: (request) => (changes.push(request), calls.sendChange(request)) };
    assert.deepEqual(await correctSheep(database, farmId, mine, { ...corrected, name: "Awa Ndiaye", sex: "male" }), { ok: true });
    assert.deepEqual(await countWaiting(database, userA), { waiting: 1, refused: 0 });
    assert.deepEqual(await syncAccount(database, noting, userA), { ok: true });
    assert.deepEqual(
      changes.map((request) => [request.action, request.table, request.values]),
      [["change", "sheep", { name: "Awa Ndiaye", sex: "male" }]],
    );
    const [onServer] = await serverRows(server, "sheep", `id = '${mine}'`);
    assert.deepEqual([onServer.name, onServer.sex, onServer.tag_number, onServer.breed], ["Awa Ndiaye", "male", "0232", "Ladoum"]);

    // A correction the server refuses (the tag Moussa's animal has, which this
    // phone is made to forget): the animal stays, marked, and giving the
    // correction up puts back what the server has.
    await database.run("delete from sheep where id <> ?", [mine]);
    assert.deepEqual(await correctSheep(database, farmId, mine, { ...corrected, tag: "0231", name: "Awa Ndiaye", sex: "male" }), { ok: true });
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    assert.deepEqual((await readFlock(database, farmId)).find((animal) => animal.id === mine).refused, { reason: "tagTaken", isNew: false, removal: false });
    assert.equal(await undoSheepChange(database, mine), true);
    const back = (await readFlock(database, farmId)).find((animal) => animal.id === mine);
    assert.deepEqual([back.tag, back.refused], ["0232", null], "the animal is still there, as the server has it");
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });

    // Another one refused the same way, and given up: it leaves the phone, and nothing of it reaches the server.
    const givenUp = nextId();
    await createSheep(database, enter(farmId, { id: givenUp, tag: "0240" }));
    await addSheep(server, userB, farmId, { tag_number: "0240" });
    await syncAccount(database, calls, userA);
    assert.deepEqual((await readFlock(database, farmId))[0].refused, { reason: "tagTaken", isNew: true, removal: false });
    assert.equal(await undoSheepChange(database, givenUp), true);
    assert.ok(!(await readFlock(database, farmId)).some((animal) => animal.id === givenUp));
    assert.equal(await undoSheepChange(database, givenUp), false, "a second press finds nothing");
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    assert.equal((await serverRows(server, "sheep", `id = '${givenUp}'`)).length, 0);
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    await server.close();
  });

  test("a deleted animal is marked as deleted on the server, and its tag number is given again in the same run", async () => {
    const { server, database, farmId, calls } = await ownersPhone();
    const mistake = nextId();
    await createSheep(database, enter(farmId, { id: mistake, name: "Awa", sex: "male" }));
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });

    // Entered as a ram by mistake: deleted, and entered again as a ewe, before the phone has a connection.
    assert.deepEqual(await removeSheep(database, farmId, mistake), { ok: true });
    const again = nextId();
    assert.deepEqual(await createSheep(database, enter(farmId, { id: again, name: "Awa" })), { ok: true });
    assert.deepEqual(await countWaiting(database, userA), { waiting: 2, refused: 0 });

    const changes = [];
    const noting = { ...calls, sendChange: (request) => (changes.push(request), calls.sendChange(request)) };
    assert.deepEqual(await syncAccount(database, noting, userA), { ok: true });

    assert.deepEqual(
      changes.map((request) => [request.action, request.key.id, Object.keys(request.values).join()]).slice(0, 1),
      [["change", mistake, "deleted_at"]],
      "the deletion goes first, alone in its request: the tag number is free when the new animal arrives",
    );
    const onServer = await serverRows(server, "sheep");
    assert.deepEqual(
      onServer.map((row) => [row.id, row.sex, row.deleted_at === null ? "there" : "deleted"]).sort(),
      [
        [mistake, "male", "deleted"],
        [again, "female", "there"],
      ].sort(),
    );
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    assert.deepEqual(
      (await readFlock(database, farmId)).map((animal) => [animal.id, animal.refused]),
      [[again, null]],
    );
    await server.close();
  });

  test("an animal deleted before it was ever sent reaches the server as a deleted one, and does not come back", async () => {
    const { server, database, farmId, calls } = await ownersPhone();
    const mistake = nextId();
    await createSheep(database, enter(farmId, { id: mistake }));
    assert.deepEqual(await removeSheep(database, farmId, mistake), { ok: true });
    assert.deepEqual(await readFlock(database, farmId), []);
    assert.deepEqual(await countWaiting(database, userA), { waiting: 1, refused: 0 }, "it still waits: its sending may already be on its way");

    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    const [onServer] = await serverRows(server, "sheep", `id = '${mistake}'`);
    assert.ok(onServer.deleted_at !== null, "the server has it, deleted");
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    assert.deepEqual(await readFlock(database, farmId), [], "a reading of the server does not bring it back");
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    await server.close();
  });

  test("an animal whose sending arrived, and that is deleted before the answer is known, is deleted on the server too", async () => {
    const { server, database, farmId, calls } = await ownersPhone();
    const mistake = nextId();
    await createSheep(database, enter(farmId, { id: mistake }));
    // The server takes the animal, and its answer is lost on the way back.
    let lost = 0;
    const losingTheAnswer = {
      ...calls,
      sendChange: async (request) => {
        const answer = await calls.sendChange(request);
        if (request.action === "add" && lost === 0) {
          lost += 1;
          return { ok: false, error: "offline" };
        }
        return answer;
      },
    };
    assert.deepEqual(await syncAccount(database, losingTheAnswer, userA), { ok: false, error: "offline" });
    assert.equal((await serverRows(server, "sheep", `id = '${mistake}'`)).length, 1, "the server has it");

    assert.deepEqual(await removeSheep(database, farmId, mistake), { ok: true });
    // The first run finds the animal already there and reads it, the next one sends the deletion.
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });

    const [onServer] = await serverRows(server, "sheep", `id = '${mistake}'`);
    assert.ok(onServer.deleted_at !== null, "it did not stay in the flock of the other phones");
    assert.deepEqual(await readFlock(database, farmId), []);
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    await server.close();
  });

  test("the server keeps an animal that has a lamb this phone does not know: it comes back first in the list, with why, to be put back", async () => {
    const { server, database, farmId, calls } = await ownersPhone();
    const dam = nextId();
    await createSheep(database, enter(farmId, { id: dam, tag: "0094", name: "Coumba" }));
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    await addWeight(server, userA, farmId, dam, { measured_on: "2026-12-01", weight_kg: 61 });
    // Moussa records her lamb on his phone. This phone has not synced since.
    await addSheep(server, userB, farmId, { tag_number: "0302", dam_id: dam, birth_date: "2026-06-14" });

    assert.deepEqual(await removeSheep(database, farmId, dam), { ok: true }, "nothing on this phone says she has a lamb");
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });

    const [onServer] = await serverRows(server, "sheep", `id = '${dam}'`);
    assert.equal(onServer.deleted_at, null, "the server kept her");
    const flock = await readFlock(database, farmId);
    assert.deepEqual(
      flock.map((animal) => [animal.tag, animal.lastWeightKg, animal.refused]),
      [
        ["0094", 61, { reason: "hasOffspring", isNew: false, removal: true }],
        ["0302", null, null],
      ],
      "she is in the list again, first, with the reason, and her lamb has arrived",
    );
    assert.equal(await countRefusedSheep(database, farmId), 1);
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 1 });
    assert.deepEqual((await readSheepProfile(database, farmId, dam)).refused, { reason: "hasOffspring", isNew: false, removal: true });
    assert.equal(await readSheepEntry(database, farmId, dam), null);

    // Giving the deletion up puts her back as the server has her.
    assert.equal(await undoSheepChange(database, dam), true);
    const back = (await readFlock(database, farmId)).find((animal) => animal.id === dam);
    assert.deepEqual([back.tag, back.refused], ["0094", null]);
    assert.equal((await readSheepEntry(database, farmId, dam)).hasOffspring, true, "and the phone now knows why");
    assert.deepEqual(await removeSheep(database, farmId, dam), { ok: false, error: "hasOffspring" });
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    await server.close();
  });

  test("a worker deletes an animal like the owner", async () => {
    const { server, farmId } = await ownersPhone();
    const entered = await addSheep(server, userA, farmId, { tag_number: "0231" });
    const workersPhone = await openPhone();
    const workersCalls = { fetchPage: pagesFor(server, userB), sendChange: changesFor(server, userB) };
    assert.deepEqual(await syncAccount(workersPhone, workersCalls, userB), { ok: true });
    assert.deepEqual(tags(await readFlock(workersPhone, farmId)), ["0231"]);

    assert.deepEqual(await removeSheep(workersPhone, farmId, entered), { ok: true });
    assert.deepEqual(await syncAccount(workersPhone, workersCalls, userB), { ok: true });

    const [onServer] = await serverRows(server, "sheep", `id = '${entered}'`);
    assert.ok(onServer.deleted_at !== null);
    assert.deepEqual(await countWaiting(workersPhone, userB), { waiting: 0, refused: 0 });
    await server.close();
  });
});
