// Checks what the closed sections of the form say of an animal, on a real
// SQLite (Node's own): its parents, its colours and traits, its measures, its
// purchase with the price that is the owner's alone, and its notes. The last
// part has a real Postgres in memory as the server.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { userA, userB } from "../../../supabase/tests/server-database.mjs";
import { claimFor } from "../../lib/db/account.ts";
import { countWaiting } from "../../lib/sync/local-changes.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import { addSheep, changesFor, createFarm, join, newServer, openPhone, pagesFor, serverRows } from "../../lib/sync/testing/phone-and-server.mjs";
import { removeMating } from "./breeding-records.ts";
import {
  correctSheep,
  createSheep,
  highestPrice,
  largestCm,
  longestNotes,
  longestRemark,
  readFlock,
  readParentChoices,
  readSheepEntry,
  readSheepProfile,
} from "./sheep-records.ts";

const awa = "aaaaaaaa-0000-4000-8000-000000000001";
const baobab = "11111111-0000-4000-8000-00000000000a";
const niayes = "22222222-0000-4000-8000-00000000000b";
const noon = "2026-12-13T12:00:00.000Z";

let made = 0;
const nextId = () => `de7a0000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;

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

// An animal as the server gave it, written straight into the phone's table.
const fromServer = (database, values) => {
  const row = { id: nextId(), farm_id: baobab, tag_number: `T${made}`, sex: "female", status: "alive", created_at: noon, updated_at: noon, ...values };
  const columns = Object.keys(row);
  return database.run(`insert into sheep (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`, Object.values(row)).then(() => row.id);
};
const entered = (values) => ({ id: nextId(), farmId: baobab, userId: awa, tag: "0313", sex: "female", at: noon, ...values });
const sheepRow = (database, id) => database.first("select * from sheep where id = ?", [id]);
const priceRow = (database, id) =>
  database.first("select purchase_price, sale_price, local_state, local_changes, updated_at, deleted_at from sheep_prices where sheep_id = ?", [id]);
const tags = (animals) => animals.map((animal) => animal.tag);

describe("what the closed sections say of a new animal", () => {
  test("is written with it: parents, colours and traits, measures, the day it was bought and notes", async () => {
    const database = await phoneWithFarm();
    const sire = await fromServer(database, { tag_number: "0108", name: "Modou", sex: "male" });
    const dam = await fromServer(database, { tag_number: "0094", sex: "female" });
    const id = nextId();

    assert.deepEqual(
      await createSheep(
        database,
        entered({
          id,
          birthDay: "2026-06-14",
          sireId: sire,
          damId: dam,
          colors: "  White, black head ",
          traits: "Long legs",
          heightCm: 62.5,
          bodyLengthCm: 75,
          widthCm: 24,
          purchaseDay: "2026-09-01",
          notes: "  Bought at the market of Thiès.\nCalm.  ",
        }),
      ),
      { ok: true },
    );

    const row = await sheepRow(database, id);
    assert.deepEqual(
      [row.sire_id, row.dam_id, row.colors, row.traits, row.height_cm, row.body_length_cm, row.width_cm, row.purchase_date, row.notes, row.local_state],
      [sire, dam, "White, black head", "Long legs", 62.5, 75, 24, "2026-09-01", "Bought at the market of Thiès.\nCalm.", "pending"],
    );
    assert.equal(await priceRow(database, id), null, "no price was said: no row holds none");

    const read = await readSheepEntry(database, baobab, id);
    assert.deepEqual(
      [read.sireId, read.sire, read.damId, read.dam],
      [sire, { id: sire, tag: "0108", name: "Modou" }, dam, { id: dam, tag: "0094", name: null }],
    );
    assert.deepEqual(
      [read.colors, read.traits, read.heightCm, read.bodyLengthCm, read.widthCm, read.purchaseDay, read.notes, read.purchasePrice],
      ["White, black head", "Long legs", 62.5, 75, 24, "2026-09-01", "Bought at the market of Thiès.\nCalm.", null],
    );
    const profile = await readSheepProfile(database, baobab, id);
    assert.deepEqual(
      [profile.sire, profile.dam, profile.colors, profile.heightCm, profile.purchaseDay, profile.purchasePrice, profile.notes],
      [
        { id: sire, tag: "0108", name: "Modou" },
        { id: dam, tag: "0094", name: null },
        "White, black head",
        62.5,
        "2026-09-01",
        null,
        "Bought at the market of Thiès.\nCalm.",
      ],
    );
  });

  test("an animal entered with its first fields alone has nothing in them, and texts that are only spaces are nothing", async () => {
    const database = await phoneWithFarm();
    const id = nextId();
    await createSheep(database, entered({ id, colors: "   ", notes: "" }));
    const row = await sheepRow(database, id);
    assert.deepEqual(
      [row.sire_id, row.dam_id, row.colors, row.traits, row.height_cm, row.body_length_cm, row.width_cm, row.purchase_date, row.notes],
      [null, null, null, null, null, null, null, null, null],
    );
  });

  test("what it cost is the owner's row, written with the animal as a whole", async () => {
    const database = await phoneWithFarm();
    const id = nextId();
    assert.deepEqual(await createSheep(database, entered({ id, purchaseDay: "2026-09-01", purchasePrice: 65000 })), { ok: true });
    assert.deepEqual(await priceRow(database, id), {
      purchase_price: 65000,
      sale_price: null,
      local_state: "pending",
      local_changes: null,
      updated_at: null,
      deleted_at: null,
    });
    assert.equal((await readSheepEntry(database, baobab, id)).purchasePrice, 65000);
    assert.deepEqual(await countWaiting(database, awa), { waiting: 2, refused: 0 });

    // A tag number that is taken: neither the animal nor its price is written.
    const second = nextId();
    assert.deepEqual(await createSheep(database, entered({ id: second, purchasePrice: 70000 })), { ok: false, error: "tagTaken" });
    assert.equal(await sheepRow(database, second), null);
    assert.equal(await priceRow(database, second), null);
    // A free animal is a price of zero, which is a price.
    const gift = nextId();
    await createSheep(database, entered({ id: gift, tag: "0314", purchasePrice: 0 }));
    assert.equal((await priceRow(database, gift)).purchase_price, 0);
  });

  test("what the screen checks first is refused outright, and nothing is written", async () => {
    const database = await phoneWithFarm();
    const ram = await fromServer(database, { sex: "male" });
    for (const [values, said] of [
      [{ heightCm: 0 }, /measure/],
      [{ bodyLengthCm: -3 }, /measure/],
      [{ widthCm: largestCm + 0.1 }, /measure/],
      [{ heightCm: 62.55 }, /measure/],
      [{ heightCm: Number.NaN }, /measure/],
      [{ colors: "c".repeat(longestRemark + 1) }, /characters at most/],
      [{ traits: "t".repeat(longestRemark + 1) }, /characters at most/],
      [{ notes: "n".repeat(longestNotes + 1) }, /characters at most/],
      [{ purchaseDay: "2026-02-31" }, /not a day of the calendar/],
      [{ purchaseDay: "01/09/2026" }, /not a day of the calendar/],
      [{ birthDay: "2026-06-14", purchaseDay: "2026-06-13" }, /before it is born/],
      [{ purchasePrice: 65000.5 }, /whole number/],
      [{ purchasePrice: -1 }, /whole number/],
      [{ purchasePrice: highestPrice + 1 }, /whole number/],
      [{ sireId: ram, damId: ram }, /two animals/],
    ]) {
      await assert.rejects(createSheep(database, entered(values)), said, JSON.stringify(values));
    }
    assert.deepEqual(tags(await readFlock(database, baobab)), [(await sheepRow(database, ram)).tag_number]);
    // The longest and the largest that fit.
    assert.deepEqual(
      await createSheep(
        database,
        entered({
          colors: "é".repeat(longestRemark),
          notes: "n".repeat(longestNotes),
          heightCm: largestCm,
          widthCm: 0.1,
          birthDay: "2026-06-14",
          purchaseDay: "2026-06-14",
          purchasePrice: highestPrice,
        }),
      ),
      { ok: true },
    );
  });
});

describe("the parents of an animal", () => {
  test("are a male and a female of its farm that were not deleted", async () => {
    const database = await phoneWithFarm();
    const ram = await fromServer(database, { sex: "male" });
    const ewe = await fromServer(database, { sex: "female" });
    const deletedRam = await fromServer(database, { sex: "male", deleted_at: noon });
    const ramElsewhere = await fromServer(database, { sex: "male", farm_id: niayes });
    const soldRam = await fromServer(database, { sex: "male", status: "sold", sale_date: "2026-10-01" });

    for (const [parents, error] of [
      [{ sireId: ewe }, "sireUnfit"],
      [{ damId: ram }, "damUnfit"],
      [{ sireId: deletedRam }, "sireUnfit"],
      [{ sireId: ramElsewhere }, "sireUnfit"],
      [{ sireId: "no-such-animal" }, "sireUnfit"],
      [{ sireId: ram, damId: "no-such-animal" }, "damUnfit"],
    ]) {
      const id = nextId();
      assert.deepEqual(await createSheep(database, entered({ id, tag: `L${made}`, ...parents })), { ok: false, error }, JSON.stringify(parents));
      assert.equal(await sheepRow(database, id), null);
    }
    // A sire that was sold is still its sire.
    assert.deepEqual(await createSheep(database, entered({ tag: "L1", sireId: soldRam, damId: ewe })), { ok: true });
  });

  test("are never the animal itself nor one of its descendants: a family tree has no circle", async () => {
    const database = await phoneWithFarm();
    const grandsire = await fromServer(database, { tag_number: "G", sex: "male" });
    const sire = await fromServer(database, { tag_number: "S", sex: "male", sire_id: grandsire });
    const lamb = await fromServer(database, { tag_number: "L", sex: "male", sire_id: sire });
    const stranger = await fromServer(database, { tag_number: "X", sex: "male" });
    const entryOf = async (id) => {
      const row = await sheepRow(database, id);
      return { tag: row.tag_number, sex: row.sex };
    };

    assert.deepEqual(
      await correctSheep(database, baobab, grandsire, { ...(await entryOf(grandsire)), sireId: grandsire }),
      { ok: false, error: "sireUnfit" },
      "itself",
    );
    assert.deepEqual(
      await correctSheep(database, baobab, grandsire, { ...(await entryOf(grandsire)), sireId: sire }),
      { ok: false, error: "sireUnfit" },
      "its son",
    );
    assert.deepEqual(
      await correctSheep(database, baobab, grandsire, { ...(await entryOf(grandsire)), sireId: lamb }),
      { ok: false, error: "sireUnfit" },
      "its grandson",
    );
    assert.equal((await sheepRow(database, grandsire)).sire_id, null);
    assert.deepEqual(await correctSheep(database, baobab, grandsire, { ...(await entryOf(grandsire)), sireId: stranger }), { ok: true });
    // The stranger is now at the head of the line: the lamb is its great-grandson, three generations down.
    assert.deepEqual(await correctSheep(database, baobab, stranger, { ...(await entryOf(stranger)), sireId: lamb }), { ok: false, error: "sireUnfit" });
    assert.deepEqual(tags(await readParentChoices(database, baobab, "male", stranger)), [], "no male of the farm can be its sire: they all descend from it");
    assert.deepEqual(tags(await readParentChoices(database, baobab, "male", lamb)), ["G", "S", "X"], "and the lamb may be given any of its elders");
  });

  test("the sex that a lamb gives its parents is read with them, for the form", async () => {
    const database = await phoneWithFarm();
    const ram = await fromServer(database, { sex: "male" });
    const ewe = await fromServer(database, {});
    const lamb = await fromServer(database, { sire_id: ram, dam_id: ewe });
    assert.deepEqual(
      [
        (await readSheepEntry(database, baobab, ram)).sexFixed,
        (await readSheepEntry(database, baobab, ewe)).sexFixed,
        (await readSheepEntry(database, baobab, lamb)).sexFixed,
      ],
      ["male", "female", null],
    );
  });

  test("are corrected, cleared, and left alone by a correction that does not speak of them", async () => {
    const database = await phoneWithFarm();
    const ram = await fromServer(database, { tag_number: "0108", sex: "male" });
    const otherRam = await fromServer(database, { tag_number: "0109", sex: "male" });
    const ewe = await fromServer(database, { tag_number: "0094" });
    const lamb = await fromServer(database, { tag_number: "0313", sire_id: ram, dam_id: ewe, colors: "White", notes: "Twin" });
    const basics = { tag: "0313", sex: "female" };

    assert.deepEqual(await correctSheep(database, baobab, lamb, { ...basics, name: "Awa" }), { ok: true });
    let row = await sheepRow(database, lamb);
    assert.deepEqual([row.name, row.sire_id, row.dam_id, row.colors, row.notes], ["Awa", ram, ewe, "White", "Twin"], "what the sections say is as it was");
    assert.deepEqual(JSON.parse(row.local_changes), { name: null }, "and only the name waits to be sent");

    assert.deepEqual(
      await correctSheep(database, baobab, lamb, { ...basics, name: "Awa", sireId: otherRam, damId: null, colors: null, notes: "Twin of 0314" }),
      { ok: true },
    );
    row = await sheepRow(database, lamb);
    assert.deepEqual([row.sire_id, row.dam_id, row.colors, row.notes], [otherRam, null, null, "Twin of 0314"]);
    assert.deepEqual((await readSheepEntry(database, baobab, lamb)).dam, null);
  });

  test("that the animal already has do not keep the rest from being corrected when they are gone from the phone", async () => {
    const database = await phoneWithFarm();
    const ram = await fromServer(database, { sex: "male" });
    const lamb = await fromServer(database, { tag_number: "0313", sire_id: ram, dam_id: "a-dam-the-phone-never-received" });
    await database.run("update sheep set deleted_at = ? where id = ?", [noon, ram]);

    const read = await readSheepEntry(database, baobab, lamb);
    assert.deepEqual(
      [read.sireId, read.sire, read.damId, read.dam],
      [ram, null, "a-dam-the-phone-never-received", null],
      "the form knows that it has parents it cannot name",
    );
    // Said again as they are: accepted. Another parent that does not fit: refused.
    assert.deepEqual(
      await correctSheep(database, baobab, lamb, { tag: "0313", sex: "female", name: "Awa", sireId: ram, damId: "a-dam-the-phone-never-received" }),
      { ok: true },
    );
    assert.deepEqual(await correctSheep(database, baobab, lamb, { tag: "0313", sex: "female", damId: "another-unknown-dam" }), {
      ok: false,
      error: "damUnfit",
    });
  });

  test("the animals offered as a sire or a dam: of that sex, the living first, never itself, its descendants, a deleted or a refused one", async () => {
    const database = await phoneWithFarm();
    const ram = await fromServer(database, { tag_number: "0108", sex: "male" });
    const son = await fromServer(database, { tag_number: "0200", sex: "male", sire_id: ram });
    await fromServer(database, { tag_number: "0201", sex: "male", sire_id: son });
    await fromServer(database, { tag_number: "0050", sex: "male" });
    await fromServer(database, { tag_number: "0020", sex: "male", status: "dead", death_date: "2026-03-01" });
    await fromServer(database, { tag_number: "0010", sex: "male", status: "sold", sale_date: "2026-01-01" });
    await fromServer(database, { tag_number: "0300", sex: "male", deleted_at: noon });
    await fromServer(database, { tag_number: "0400", sex: "male", farm_id: niayes });
    await fromServer(database, { tag_number: "0500", sex: "male", updated_at: null, local_state: "refused", local_error: "23505: sheep_tag_key" });
    const ewe = await fromServer(database, { tag_number: "0094" });
    await fromServer(database, { tag_number: "0095", dam_id: ewe });

    assert.deepEqual(
      tags(await readParentChoices(database, baobab, "male", null)),
      ["0050", "0108", "0200", "0201", "0010", "0020"],
      "for a new animal: every male, the living first",
    );
    assert.deepEqual(tags(await readParentChoices(database, baobab, "male", ram)), ["0050", "0010", "0020"], "for the ram: not itself, its son, its grandson");
    assert.deepEqual(
      tags(await readParentChoices(database, baobab, "male", son)),
      ["0050", "0108", "0010", "0020"],
      "for its son: the ram again, not the grandson",
    );
    assert.deepEqual(tags(await readParentChoices(database, baobab, "female", ewe)), [], "for the ewe: her lamb is her only female, and descends from her");
    assert.deepEqual(tags(await readParentChoices(database, baobab, "female", ram)), ["0094", "0095"]);
    assert.deepEqual(tags(await readParentChoices(database, niayes, "male", null)), ["0400"]);
  });
});

describe("the sex of an animal", () => {
  test("cannot change once it is the sire or the dam of another, as on the server", async () => {
    const database = await phoneWithFarm();
    const ram = await fromServer(database, { tag_number: "0108", sex: "male" });
    const ewe = await fromServer(database, { tag_number: "0094" });
    const lamb = await fromServer(database, { tag_number: "0313", sire_id: ram, dam_id: ewe });

    assert.deepEqual(await correctSheep(database, baobab, ram, { tag: "0108", sex: "female" }), { ok: false, error: "sexFixed" });
    assert.deepEqual(await correctSheep(database, baobab, ewe, { tag: "0094", sex: "male" }), { ok: false, error: "sexFixed" });
    assert.deepEqual([(await sheepRow(database, ram)).sex, (await sheepRow(database, ewe)).sex], ["male", "female"]);
    // Everything else of it is corrected, and a lamb is still what it is said to be.
    assert.deepEqual(await correctSheep(database, baobab, ram, { tag: "0108", sex: "male", name: "Modou" }), { ok: true });
    assert.deepEqual(await correctSheep(database, baobab, lamb, { tag: "0313", sex: "male" }), { ok: true });
    // The lamb was entered by mistake and deleted: its mother has no offspring left.
    await database.run("update sheep set deleted_at = ? where id = ?", [noon, lamb]);
    assert.deepEqual(await correctSheep(database, baobab, ewe, { tag: "0094", sex: "male" }), { ok: true });
  });

  // A mating as the server gave it.
  async function matingFromServer(database, ewe, ram) {
    const id = nextId();
    await database.run(
      `insert into sheep_matings (id, farm_id, ewe_id, ram_id, mated_on, expected_lambing_on, status, stillborn_count, created_at, updated_at)
       values (?, ?, ?, ?, '2026-12-01', '2027-04-30', 'mated', 0, ?, ?)`,
      [id, baobab, ewe, ram, noon, noon],
    );
    return id;
  }
  const sexesFixed = async (database, ...animals) => {
    const read = [];
    for (const id of animals) read.push((await readSheepEntry(database, baobab, id)).sexFixed);
    return read;
  };

  test("cannot change while a mating is recorded for it, as the ewe or as the ram", async () => {
    const database = await phoneWithFarm();
    const ram = await fromServer(database, { tag_number: "0108", sex: "male" });
    const ewe = await fromServer(database, { tag_number: "0094" });
    const mating = await matingFromServer(database, ewe, ram);

    assert.deepEqual(await sexesFixed(database, ram, ewe), ["male", "female"], "the form says so before anything is typed");
    assert.deepEqual(await correctSheep(database, baobab, ram, { tag: "0108", sex: "female" }), { ok: false, error: "sexFixed" });
    assert.deepEqual(await correctSheep(database, baobab, ewe, { tag: "0094", sex: "male" }), { ok: false, error: "sexFixed" });
    assert.deepEqual([(await sheepRow(database, ram)).sex, (await sheepRow(database, ewe)).sex], ["male", "female"]);
    // Everything else of it is corrected.
    assert.deepEqual(await correctSheep(database, baobab, ewe, { tag: "0094", sex: "female", name: "Coumba" }), { ok: true });

    // The mating was recorded by mistake: without it, the sex of both can be corrected.
    assert.deepEqual(await removeMating(database, baobab, mating), { ok: true });
    assert.deepEqual(await sexesFixed(database, ram, ewe), [null, null]);
    assert.deepEqual(await correctSheep(database, baobab, ewe, { tag: "0094", sex: "male" }), { ok: true });
  });

  test("can be put right when the mating of another phone says the other one", async () => {
    // One phone recorded her mating while another, without a connection, made her a ram.
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, { tag_number: "0094", sex: "male" });
    await matingFromServer(database, ewe, null);

    assert.deepEqual(await sexesFixed(database, ewe), [null]);
    assert.deepEqual(await correctSheep(database, baobab, ewe, { tag: "0094", sex: "female" }), { ok: true });
    assert.deepEqual(await sexesFixed(database, ewe), ["female"]);
  });
});

describe("what an animal cost", () => {
  const basics = { tag: "0313", sex: "female" };

  test("is noted, corrected and emptied by its owner, beside what it was sold for", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, { tag_number: "0313" });

    assert.deepEqual(await correctSheep(database, baobab, ewe, { ...basics, purchaseDay: "2026-09-01", purchasePrice: 65000 }, noon), { ok: true });
    assert.deepEqual(await priceRow(database, ewe), {
      purchase_price: 65000,
      sale_price: null,
      local_state: "pending",
      local_changes: null,
      updated_at: null,
      deleted_at: null,
    });
    assert.equal((await readSheepProfile(database, baobab, ewe)).purchasePrice, 65000);

    // The server has taken it, and what she was sold for is beside it.
    await database.run("update sheep_prices set updated_at = ?, sale_price = 90000, local_state = 'synced' where sheep_id = ?", [noon, ewe]);
    assert.deepEqual(await correctSheep(database, baobab, ewe, { ...basics, purchaseDay: "2026-09-01", purchasePrice: 60000 }), { ok: true });
    let price = await priceRow(database, ewe);
    assert.deepEqual(
      [price.purchase_price, price.sale_price, price.local_state, JSON.parse(price.local_changes)],
      [60000, 90000, "pending", { purchase_price: 65000 }],
    );

    assert.deepEqual(await correctSheep(database, baobab, ewe, { ...basics, purchaseDay: null, purchasePrice: null }), { ok: true });
    price = await priceRow(database, ewe);
    assert.deepEqual([price.purchase_price, price.sale_price], [null, 90000], "the sale price is not the form's to touch");
    assert.equal((await sheepRow(database, ewe)).purchase_date, null);
  });

  test("is left alone by whoever does not say it: a worker's phone writes no price and makes no row", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, { tag_number: "0313" });

    assert.deepEqual(await correctSheep(database, baobab, ewe, { ...basics, purchaseDay: "2026-09-01", notes: "Calm" }), { ok: true });
    assert.equal(await priceRow(database, ewe), null);
    assert.equal((await database.first("select count(*) as rows from sheep_prices")).rows, 0);

    // On the owner's phone: a correction that says nothing of the price keeps it.
    await correctSheep(database, baobab, ewe, { ...basics, purchasePrice: 65000 });
    await correctSheep(database, baobab, ewe, { ...basics, name: "Awa" });
    assert.equal((await priceRow(database, ewe)).purchase_price, 65000);
  });

  test("is written with the animal or not at all", async () => {
    const database = await phoneWithFarm();
    const ewe = await fromServer(database, { tag_number: "0313" });
    await fromServer(database, { tag_number: "0314" });
    const told = [];
    database.onChange(["sheep"], () => told.push("sheep"));
    database.onChange(["sheep_prices"], () => told.push("sheep_prices"));

    // The tag number of another animal: the correction is refused whole.
    assert.deepEqual(await correctSheep(database, baobab, ewe, { tag: "0314", sex: "female", notes: "Calm", purchasePrice: 65000 }), {
      ok: false,
      error: "tagTaken",
    });
    assert.equal(await priceRow(database, ewe), null);
    assert.equal((await sheepRow(database, ewe)).notes, null);
    // A price that is not one: nothing of the correction is written either.
    await assert.rejects(correctSheep(database, baobab, ewe, { ...basics, notes: "Calm", purchasePrice: 1.5 }), /whole number/);
    assert.equal((await sheepRow(database, ewe)).notes, null);
    assert.deepEqual(told, []);

    assert.deepEqual(await correctSheep(database, baobab, ewe, { ...basics, notes: "Calm", purchasePrice: 65000 }), { ok: true });
    assert.deepEqual(told.sort(), ["sheep", "sheep_prices"], "the screens are told of both, once each");
    assert.equal(
      await correctSheep(database, baobab, "no-such-animal", { ...basics, tag: "0999", purchasePrice: 1 }).then((result) => result.error),
      "notHere",
    );
    assert.equal((await database.first("select count(*) as rows from sheep_prices")).rows, 1);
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

  test("a lamb entered with its parents and its price, without a connection: the server takes the family in one run, and a worker's phone gets it without the price", async () => {
    const { server, database, farmId, calls } = await ownersPhone();
    const ram = nextId();
    const ewe = nextId();
    const lamb = nextId();
    // The lamb is typed first on purpose: the phone still sends the parents before it? No: rows go in the order the phone got them, so the parents are entered first.
    await createSheep(database, { id: ram, farmId, userId: userA, tag: "0108", sex: "male" });
    await createSheep(database, { id: ewe, farmId, userId: userA, tag: "0094", sex: "female" });
    assert.deepEqual(
      await createSheep(database, {
        id: lamb,
        farmId,
        userId: userA,
        tag: "0313",
        sex: "female",
        birthDay: "2026-06-14",
        sireId: ram,
        damId: ewe,
        colors: "White",
        traits: "Long legs",
        heightCm: 62.5,
        bodyLengthCm: 75,
        widthCm: 24,
        purchaseDay: "2026-09-01",
        purchasePrice: 65000,
        notes: "Calm",
      }),
      { ok: true },
    );

    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });

    const [onServer] = await serverRows(server, "sheep", `id = '${lamb}'`);
    assert.deepEqual(
      [
        onServer.sire_id,
        onServer.dam_id,
        onServer.colors,
        onServer.traits,
        onServer.height_cm,
        onServer.body_length_cm,
        onServer.width_cm,
        onServer.purchase_date,
        onServer.notes,
      ],
      [ram, ewe, "White", "Long legs", 62.5, 75, 24, "2026-09-01", "Calm"],
    );
    const [priceOnServer] = await serverRows(server, "sheep_prices");
    assert.deepEqual([priceOnServer.sheep_id, priceOnServer.purchase_price, priceOnServer.sale_price], [lamb, 65000, null]);
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });

    // Moussa's phone: everything of the animal, and nothing of what it cost.
    const workersPhone = await openPhone();
    const workersCalls = { fetchPage: pagesFor(server, userB), sendChange: changesFor(server, userB) };
    assert.deepEqual(await syncAccount(workersPhone, workersCalls, userB), { ok: true });
    const seen = await readSheepProfile(workersPhone, farmId, lamb);
    assert.deepEqual(
      [seen.sire?.tag, seen.dam?.tag, seen.colors, seen.heightCm, seen.purchaseDay, seen.purchasePrice, seen.notes],
      ["0108", "0094", "White", 62.5, "2026-09-01", null, "Calm"],
    );
    assert.equal((await readSheepEntry(workersPhone, farmId, lamb)).purchasePrice, null);
    assert.equal((await workersPhone.first("select count(*) as rows from sheep_prices")).rows, 0);

    // He corrects her notes and her measures: the server keeps the owner's price as it is.
    assert.deepEqual(
      await correctSheep(workersPhone, farmId, lamb, { tag: "0313", sex: "female", birthDay: "2026-06-14", heightCm: 64, notes: "Calm, eats well" }),
      { ok: true },
    );
    assert.deepEqual(await syncAccount(workersPhone, workersCalls, userB), { ok: true });
    const [corrected] = await serverRows(server, "sheep", `id = '${lamb}'`);
    assert.deepEqual([corrected.height_cm, corrected.notes, corrected.sire_id, corrected.colors], [64, "Calm, eats well", ram, "White"]);
    assert.equal((await serverRows(server, "sheep_prices"))[0].purchase_price, 65000);
    assert.equal((await workersPhone.first("select count(*) as rows from sheep_prices")).rows, 0);
    assert.deepEqual(await countWaiting(workersPhone, userB), { waiting: 0, refused: 0 });
    await server.close();
  });

  test("a sex that the phone lets change because it does not know the lamb yet: the server refuses, and the animal waits to be put right", async () => {
    const { server, database, farmId, calls } = await ownersPhone();
    const ewe = nextId();
    await createSheep(database, { id: ewe, farmId, userId: userA, tag: "0094", sex: "female" });
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    // Moussa records a lamb of hers on his phone. This phone has not read it yet.
    await addSheep(server, userB, farmId, { tag_number: "0313", dam_id: ewe });

    assert.deepEqual(await correctSheep(database, farmId, ewe, { tag: "0094", sex: "male" }), { ok: true }, "nothing on this phone says she has a lamb");
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });

    const [onServer] = await serverRows(server, "sheep", `id = '${ewe}'`);
    assert.equal(onServer.sex, "female", "the server kept her as she was");
    const refused = (await readFlock(database, farmId)).find((animal) => animal.id === ewe);
    assert.deepEqual(refused.refused, { reason: "other", isNew: false, removal: false });
    // The lamb has arrived with that run: the phone now refuses by itself.
    assert.deepEqual(await correctSheep(database, farmId, ewe, { tag: "0094", sex: "male", name: "Coumba" }), { ok: false, error: "sexFixed" });
    assert.deepEqual(await correctSheep(database, farmId, ewe, { tag: "0094", sex: "female", name: "Coumba" }), { ok: true });
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    assert.equal((await serverRows(server, "sheep", `id = '${ewe}'`))[0].name, "Coumba");
    await server.close();
  });

  test("a parent chosen on the phone that another phone deleted meanwhile: the server refuses the lamb with it", async () => {
    const { server, database, farmId, calls } = await ownersPhone();
    const ram = await addSheep(server, userA, farmId, { tag_number: "0108", sex: "male" });
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    // Entered by mistake, and deleted on another phone.
    await server.query("update public.sheep set deleted_at = now() where id = $1", [ram]);

    const lamb = nextId();
    assert.deepEqual(await createSheep(database, { id: lamb, farmId, userId: userA, tag: "0313", sex: "female", sireId: ram }), { ok: true });
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });

    const waiting = (await readFlock(database, farmId)).find((animal) => animal.id === lamb);
    assert.deepEqual(waiting.refused, { reason: "other", isNew: true, removal: false });
    assert.equal((await serverRows(server, "sheep", `id = '${lamb}'`)).length, 0);
    // The form no longer names that sire, and saving without it sends the lamb.
    const read = await readSheepEntry(database, farmId, lamb);
    assert.deepEqual([read.sireId, read.sire], [ram, null]);
    assert.deepEqual(await correctSheep(database, farmId, lamb, { tag: "0313", sex: "female", sireId: null }), { ok: true });
    assert.deepEqual(await syncAccount(database, calls, userA), { ok: true });
    assert.equal((await serverRows(server, "sheep", `id = '${lamb}'`))[0].sire_id, null);
    assert.deepEqual(await countWaiting(database, userA), { waiting: 0, refused: 0 });
    await server.close();
  });
});
