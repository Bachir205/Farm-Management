// Checks how an animal leaves the flock, and how that is taken back: a sale on a day on which its
// care holds it back is looked at before it is recorded, a form that was open while the sale
// changed elsewhere says why nothing was saved, and a sale that is reversed is not a death that is
// corrected. On a real SQLite for each phone, and a real Postgres in memory with the migrations.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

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
import { allDays, readMissing, readMoney, readSales, recordPayment, totalsOf } from "../farm/finance/finance-records.ts";
import { holdsSeen, readHealth, saleHoldsOn } from "./health-records.ts";
import { correctSheep, putBackInFlock, readSheepEntry, readSheepProfile, recordLeaving } from "./sheep-records.ts";

const ok = async (outcome) => assert.deepEqual(await outcome, { ok: true });
const fails = async (outcome, error) => assert.deepEqual(await outcome, { ok: false, error });

let server;
before(async () => {
  server = await newServer();
});
after(() => server.close());

// A farm with a ram, two phones of its owner and one of a worker.
async function aFarm() {
  const [owner, worker] = [randomUUID(), randomUUID()];
  await server.query("insert into auth.users(id) values ($1), ($2)", [owner, worker]);
  const farm = await createFarm(server, owner, "Keur Samba");
  await join(server, owner, farm, worker, "Moussa");
  const ram = await addSheep(server, owner, farm, { tag_number: "014", name: "Samba", sex: "male" });
  const phone = async (user) => {
    const db = await openPhone();
    const calls = { sendChange: changesFor(server, user), fetchPage: pagesFor(server, user) };
    const connect = async () => assert.deepEqual(await syncAccount(db, calls, user), { ok: true });
    await connect();
    return { user, db, connect, profile: () => readSheepProfile(db, farm, ram), waiting: () => countWaiting(db, user) };
  };
  const inStep = async (...phones) => {
    for (const one of [...phones, ...phones]) await one.connect();
  };
  const care = (values) => addHealthRecord(server, worker, farm, ram, { kind: "treatment", title: "Oxytetracycline", recorded_on: "2026-12-05", ...values });
  return { owner, worker, farm, ram, care, inStep, mine: await phone(owner), other: await phone(owner), theirs: await phone(worker) };
}

const record = (values) => ({
  ...{ id: randomUUID(), sheepId: "x", kind: "treatment", title: "Oxytetracycline", day: "2026-12-05" },
  ...{ nextDueOn: null, withdrawalUntil: "2026-12-15", notes: null, refused: null },
  ...values,
});
const daysOf = (records, day) => saleHoldsOn(records, day).map(({ until, isUnsure }) => `${until}${isUnsure ? "?" : ""}`);

describe("what holds an animal back on the day of a sale", () => {
  test("its last day is one of them, the day after is not, and a care given later says nothing of an earlier sale", () => {
    const records = [record({})];
    assert.deepEqual(
      ["2026-12-04", "2026-12-05", "2026-12-14", "2026-12-15", "2026-12-16"].map((day) => daysOf(records, day)),
      [[], ["2026-12-15"], ["2026-12-15"], ["2026-12-15"], []],
    );
    // Over a year, and over a leap day.
    assert.deepEqual(daysOf([record({ day: "2026-12-28", withdrawalUntil: "2027-01-03" })], "2027-01-03"), ["2027-01-03"]);
    assert.deepEqual(daysOf([record({ day: "2028-02-20", withdrawalUntil: "2028-02-29" })], "2028-02-29"), ["2028-02-29"]);
    assert.deepEqual(daysOf([record({ day: "2028-02-20", withdrawalUntil: "2028-02-29" })], "2028-03-01"), []);
    assert.deepEqual(daysOf([record({ withdrawalUntil: null })], "2026-12-10"), []);
  });

  test("of several, each that is not over, the one that ends last first", () => {
    const records = [
      record({ title: "Ivermectin", day: "2026-12-01", withdrawalUntil: "2026-12-28" }),
      record({}),
      record({ title: "Vaccine", day: "2026-12-12", withdrawalUntil: "2026-12-20" }),
    ];
    assert.deepEqual(daysOf(records, "2026-12-10"), ["2026-12-28", "2026-12-15"], "the third was not given yet");
    assert.deepEqual(daysOf(records, "2026-12-15"), ["2026-12-28", "2026-12-20", "2026-12-15"]);
    assert.deepEqual(daysOf(records, "2026-12-21"), ["2026-12-28"]);
  });

  test("dates that nobody has settled on are one, whatever day they name, and so is what the farm refused", () => {
    const disputed = record({ review: { wasDue: null, nowDue: null, wasUntil: "2026-12-15", nowUntil: "2026-12-10" } });
    assert.deepEqual(
      ["2026-12-04", "2026-12-12", "2026-12-20"].map((day) => daysOf([disputed], day)),
      [[], ["2026-12-15?"], ["2026-12-15?"]],
    );
    // The day of the care is in question as well: the first one counts.
    const otherDay = record({ day: "2026-12-05", review: { ...disputed.review, wasDay: "2026-12-05", nowDay: "2026-12-02" } });
    assert.deepEqual(daysOf([otherDay], "2026-12-03"), ["2026-12-15?"]);
    // Only the next care is disputed: that says nothing of a sale.
    const due = { wasDue: "2027-01-01", nowDue: "2027-02-01", wasUntil: "2026-12-15", nowUntil: "2026-12-15" };
    assert.deepEqual([daysOf([record({ review: due })], "2026-12-15"), daysOf([record({ review: due })], "2026-12-16")], [["2026-12-15"], []]);
    // Shortened on this phone, and refused: the later day of the two holds.
    const accepted = { kind: "treatment", title: "Oxytetracycline", day: "2026-12-05", nextDueOn: null, withdrawalUntil: "2026-12-15" };
    const shortened = record({ withdrawalUntil: "2026-12-08", refused: { isNew: false, removal: false }, accepted });
    assert.deepEqual(daysOf([shortened], "2026-12-12"), ["2026-12-15"]);
  });
});

describe("a sale while the care holds the animal back", () => {
  test("is not recorded before the person has looked at it, on the owner's phone and on a worker's", async () => {
    const { farm, ram, care, inStep, mine, theirs } = await aFarm();
    await care({ withdrawal_until: "2026-12-15" });
    await inStep(mine, theirs);
    for (const phone of [mine, theirs]) {
      const price = phone === mine ? { salePrice: 80000, terms: null } : {};
      const sell = (day, values = {}) => recordLeaving(phone.db, farm, ram, { kind: "sold", day, ...price, ...values });
      await fails(sell("2026-12-15"), "hold");
      await fails(sell("2026-12-14", { holdsSeen: "[]" }), "hold");
      assert.deepEqual([(await phone.profile()).status, await phone.waiting()], ["alive", { waiting: 0, refused: 0 }], "nothing was written");
      // The day after its last one, and the day before the care, nothing holds it back.
      await ok(sell("2026-12-16"));
      await ok(sell("2026-12-04"));
      // Seen, and sold all the same.
      const holds = saleHoldsOn(await readHealth(phone.db, farm, ram), "2026-12-15");
      await fails(sell("2026-12-15"), "hold");
      await ok(sell("2026-12-15", { holdsSeen: holdsSeen(holds) }));
      assert.deepEqual([(await phone.profile()).status, (await phone.profile()).leftOn], ["sold", "2026-12-15"]);
      await ok(putBackInFlock(phone.db, farm, ram, { clearSalePrice: phone === mine }));
    }
  });

  test("what was looked at is what there is: a care that arrives while the form is open is shown first", async () => {
    const { farm, ram, care, inStep, mine } = await aFarm();
    await care({ withdrawal_until: "2026-12-15" });
    await inStep(mine);
    const day = "2026-12-14";
    const seen = holdsSeen(saleHoldsOn(await readHealth(mine.db, farm, ram), day));
    await care({ title: "Ivermectin", recorded_on: "2026-12-10", withdrawal_until: "2027-01-05" });
    await inStep(mine);
    await fails(recordLeaving(mine.db, farm, ram, { kind: "sold", day, holdsSeen: seen }), "hold");
    const now = saleHoldsOn(await readHealth(mine.db, farm, ram), day);
    assert.deepEqual(
      now.map(({ title }) => title),
      ["Ivermectin", "Oxytetracycline"],
    );
    await ok(recordLeaving(mine.db, farm, ram, { kind: "sold", day, holdsSeen: holdsSeen(now) }));
    await inStep(mine);
    assert.equal((await serverRows(server, "sheep", `id = '${ram}'`))[0].status, "sold", "the farm takes what has taken place");
  });

  test("a sale that is recorded is looked at again with another day, and with no other correction; a death never", async () => {
    const { farm, ram, care, inStep, mine } = await aFarm();
    await inStep(mine);
    await ok(recordLeaving(mine.db, farm, ram, { kind: "sold", day: "2026-12-10", salePrice: 80000, terms: { received: 20000, buyer: "Awa" } }));
    // Noted afterwards: the animal had been treated before it was sold.
    await care({ withdrawal_until: "2026-12-15" });
    await inStep(mine);
    const opened = await mine.profile();
    const terms = { received: 20000, buyer: "Fatou" };
    const correct = (values) =>
      recordLeaving(mine.db, farm, ram, { expectedSaleId: opened.saleId, opened, kind: "sold", day: "2026-12-10", salePrice: 80000, terms, ...values });
    await ok(correct({}));
    await fails(recordLeaving(mine.db, farm, ram, { opened: await mine.profile(), kind: "sold", day: "2026-12-12", salePrice: 80000, terms }), "hold");
    await ok(recordLeaving(mine.db, farm, ram, { kind: "dead", day: "2026-12-12", salePrice: null }));
    assert.equal((await mine.profile()).status, "dead");
  });
});

describe("a form of a sale that was open while the sale changed elsewhere", () => {
  // The ram is sold for 80,000, of which 20,000 were received, and both phones of the owner have it open.
  async function soldInPart() {
    const found = await aFarm();
    const { farm, ram, inStep, mine, other } = found;
    await ok(recordLeaving(mine.db, farm, ram, { kind: "sold", day: "2026-11-15", salePrice: 80000, terms: { received: 20000, buyer: "Ousmane" } }));
    await inStep(mine, other);
    const opened = await mine.profile();
    const save = (phone, from, { price = 80000, received = 20000, buyer = "Ousmane", due = null } = {}) =>
      recordLeaving(phone.db, farm, ram, {
        expectedSaleId: from.saleId,
        opened: from,
        kind: "sold",
        day: "2026-11-15",
        salePrice: price,
        terms: { received, buyer, due },
      });
    const pay = async (phone, amount, day = "2026-12-07") => {
      const { termsId } = (await readSales(phone.db, farm)).sales[0];
      await ok(recordPayment(phone.db, { farmId: farm, userId: phone.user, shares: [{ id: randomUUID(), termsId, amount }], day, notes: null }));
    };
    return { ...found, opened, save, pay };
  }

  test("another name of the buyer is a sale that changed, and no word of a payment", async () => {
    const { inStep, mine, other, opened, save } = await soldInPart();
    await ok(save(other, await other.profile(), { buyer: "Fatou" }));
    await inStep(other, mine);
    await fails(save(mine, opened, { buyer: "Awa" }), "changed");
    assert.equal((await mine.profile()).saleTerms.buyer, "Fatou", "nothing was written over it");
    // Looked at, and answered: from there on the person's word stands.
    await ok(save(mine, await mine.profile(), { buyer: "Awa" }));
    assert.equal((await mine.profile()).saleTerms.buyer, "Awa");
  });

  test("a payment is only named where one was noted since", async () => {
    const { farm, ram, inStep, mine, other, opened, save, pay } = await soldInPart();
    await pay(other, 10000);
    await inStep(other, mine);
    // The whole price was received on that day, says this form: the payment speaks against that.
    await fails(
      recordLeaving(mine.db, farm, ram, {
        opened,
        expectedSaleId: opened.saleId,
        kind: "sold",
        day: "2026-11-15",
        salePrice: 80000,
        terms: null,
      }),
      "paidSince",
    );
    // Both a new name and a payment: the payment is there, and is said.
    await ok(save(other, await other.profile(), { buyer: "Fatou" }));
    await inStep(other, mine);
    await fails(save(mine, opened, { buyer: "Awa" }), "paidSince");
    // Seen since, it is no news any more.
    const seen = await mine.profile();
    await ok(save(other, await other.profile(), { buyer: "Ndeye" }));
    await inStep(other, mine);
    await fails(save(mine, seen, { buyer: "Awa" }), "changed");
  });

  test("what somebody else changed of the animal itself is no matter, and a price that is newer stays", async () => {
    const { farm, ram, inStep, mine, other, opened, save } = await soldInPart();
    const entry = await readSheepEntry(other.db, farm, ram);
    await ok(correctSheep(other.db, farm, ram, { ...entry, notes: "Sold at the market", opened: entry }));
    await ok(save(other, await other.profile(), { price: 90000 }));
    await inStep(other, mine);
    await ok(save(mine, opened, { buyer: "Awa" }));
    const { salePrice, saleTerms, notes } = await mine.profile();
    assert.deepEqual([salePrice, saleTerms.buyer, saleTerms.received, notes], [90000, "Awa", 20000, "Sold at the market"]);
  });
});

describe("back into the flock", () => {
  const moneyOf = async ({ db }, farm) => ({
    income: totalsOf(await readMoney(db, farm, allDays)).income,
    owed: (await readSales(db, farm)).sales.map((sale) => sale.owed),
    loose: (await readSales(db, farm)).loose.map(({ amount }) => amount),
    toComplete: (await readMissing(db, farm, allDays)).map(({ type }) => type),
  });

  test("a sale that was paid whole goes with its price, and one that was paid later leaves that payment to be looked at", async () => {
    for (const later of [null, 10000]) {
      const { farm, ram, inStep, mine, other, theirs } = await aFarm();
      const terms = later === null ? null : { received: 20000, buyer: "Ousmane" };
      await ok(recordLeaving(mine.db, farm, ram, { kind: "sold", day: "2026-11-15", salePrice: 80000, terms }));
      if (later !== null) {
        const { termsId } = (await readSales(mine.db, farm)).sales[0];
        await ok(
          recordPayment(mine.db, { farmId: farm, userId: mine.user, shares: [{ id: randomUUID(), termsId, amount: later }], day: "2026-12-07", notes: null }),
        );
      }
      await inStep(mine, other, theirs);
      const before = await moneyOf(mine, farm);
      assert.equal(before.income, later === null ? 80000 : 30000);
      // What the question says of it: what was received that day goes, what was paid since stays.
      const { saleTerms, saleId } = await mine.profile();
      assert.deepEqual(
        [saleTerms?.received, saleTerms?.paidSince, saleTerms?.payments],
        later === null ? [undefined, undefined, undefined] : [20000, 10000, 1],
      );
      // Asked, and answered with no: all of it is as it was.
      assert.deepEqual([await moneyOf(mine, farm), await mine.waiting()], [before, { waiting: 0, refused: 0 }]);

      await ok(putBackInFlock(mine.db, farm, ram, { clearSalePrice: true, expectedSaleId: saleId }));
      const afterwards = later === null ? { income: 0, owed: [], loose: [], toComplete: [] } : { income: 0, owed: [], loose: [10000], toComplete: ["payment"] };
      assert.deepEqual(await moneyOf(mine, farm), afterwards);
      await inStep(mine, other, theirs);
      for (const phone of [mine, other]) {
        assert.deepEqual([(await phone.profile()).status, (await phone.profile()).salePrice, await moneyOf(phone, farm)], ["alive", null, afterwards]);
      }
      assert.equal(
        (await serverRows(server, "finance_entries", `farm_id = '${farm}' and deleted_at is null`)).length,
        later === null ? 0 : 1,
        "kept once, and not doubled",
      );
      // The worker sees the animal in the flock, and no money anywhere.
      assert.equal((await theirs.profile()).status, "alive");
      assert.equal((await theirs.db.all("select id from finance_entries")).length + (await theirs.db.all("select sheep_id from sheep_prices")).length, 0);
    }
  });

  test("a sale that somebody else has replaced is not reversed by a form of before, and a death touches no money", async () => {
    const { farm, ram, inStep, mine, other, theirs } = await aFarm();
    await ok(recordLeaving(mine.db, farm, ram, { kind: "sold", day: "2026-11-15", salePrice: 80000, terms: null }));
    await inStep(mine, other);
    const { saleId } = await mine.profile();
    await ok(putBackInFlock(other.db, farm, ram, { clearSalePrice: true }));
    await ok(recordLeaving(other.db, farm, ram, { kind: "sold", day: "2026-12-01", salePrice: 90000, terms: null }));
    await inStep(other, mine);
    await fails(putBackInFlock(mine.db, farm, ram, { clearSalePrice: true, expectedSaleId: saleId }), "saleChanged");
    assert.deepEqual([(await mine.profile()).status, (await mine.profile()).salePrice], ["sold", 90000]);

    const ewe = await addSheep(server, theirs.user, farm, { tag_number: "020" });
    await inStep(theirs, mine);
    await ok(recordLeaving(theirs.db, farm, ewe, { kind: "dead", day: "2026-12-10" }));
    await inStep(theirs, mine);
    const money = await moneyOf(mine, farm);
    assert.equal((await readSheepProfile(mine.db, farm, ewe)).leftOn, "2026-12-10");
    await ok(putBackInFlock(mine.db, farm, ewe, { clearSalePrice: true, expectedSaleId: null }));
    await inStep(mine, theirs);
    for (const phone of [mine, theirs]) {
      const back = await readSheepProfile(phone.db, farm, ewe);
      assert.deepEqual([back.status, back.leftOn], ["alive", null]);
    }
    assert.deepEqual(await moneyOf(mine, farm), money);
  });
});
