// Checks the money of a farm as its owner sees it, on a real SQLite (Node's own):
// what counts and on which day, what is missing, what buyers still owe, what each
// animal cost and brought in, and what the forms write. The last part has a real
// Postgres in memory as the server, with two phones of the owner and a worker's.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { claimFor } from "../../../lib/db/account.ts";
import { answerId } from "../../../lib/db/shared-ids.ts";
import { keepAmount, restoreConflict, reviewConflict } from "../../../lib/sync/conflicts.ts";
import { addRow, countWaiting } from "../../../lib/sync/local-changes.ts";
import { syncAccount } from "../../../lib/sync/sync.ts";
import {
  addFeedItem,
  addHealthRecord,
  addSheep,
  addTask,
  addTaskAnimal,
  changesFor,
  createFarm,
  join,
  newServer,
  openPhone,
  pagesFor,
  phoneRows,
  serverRows,
} from "../../../lib/sync/testing/phone-and-server.mjs";
import { correctHealth, readHealthCost, readHealthEntry, recordHealth, removeHealth, undoHealthChange } from "../../sheep/health-records.ts";
import { correctSheep, createSheep, putBackInFlock, readSheepEntry, readSheepProfile, recordLeaving, undoSheepChange } from "../../sheep/sheep-records.ts";
import { readTaskEntry, tickAnimals } from "../../tasks/task-records.ts";
import { recordMovement } from "../feed/feed-records.ts";
import { correctUpkeepItem, correctUpkeepRecord, createUpkeepItem, recordUpkeep, removeUpkeepRecord, undoUpkeepItemChange } from "../upkeep/upkeep-records.ts";
import { readCost } from "./cost-records.ts";
import {
  allDays,
  byCategory,
  byMonth,
  categoryOf,
  correctEntry,
  correctPayment,
  createEntry,
  daysOf,
  debtsOf,
  firstMonthOf,
  highestAmount,
  linesFor,
  linesOfTheFarm,
  monthBeside,
  owedInAll,
  periodOfMonth,
  readEntry,
  readMissing,
  readMoney,
  readMoneyByAnimal,
  readSales,
  recordPayment,
  removeEntry,
  settlePayment,
  shareOut,
  totalsOf,
  undoEntryChange,
} from "./finance-records.ts";

const awa = "aaaaaaaa-0000-4000-8000-000000000001";
const moussa = "bbbbbbbb-0000-4000-8000-000000000002";
const baobab = "11111111-0000-4000-8000-00000000000a";
const niayes = "22222222-0000-4000-8000-00000000000b";
const noon = "2026-12-13T12:00:00.000Z";
const today = "2026-12-15";
const december = periodOfMonth("2026-12");

let made = 0;
const nextId = () => `f1a0ce00-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;

// A phone that is Awa's: she owns one farm, and works on another.
async function phoneWithFarm() {
  const database = await openPhone();
  await claimFor(database, awa);
  for (const [id, name, owner, role] of [
    [baobab, "Baobab Farm", awa, "owner"],
    [niayes, "Ferme des Niayes", moussa, "worker"],
  ]) {
    await database.run("insert into farms (id, name, owner_id, created_at, updated_at) values (?, ?, ?, ?, ?)", [id, name, owner, noon, noon]);
    await database.run("insert into farm_members (farm_id, user_id, role, created_at, updated_at) values (?, ?, ?, ?, ?)", [id, awa, role, noon, noon]);
  }
  return database;
}

// A row as the server gave it, written straight into the phone's table.
const insert = (database, table, values) => {
  const row = { farm_id: baobab, created_at: noon, updated_at: noon, ...values };
  const columns = Object.keys(row);
  return database
    .run(`insert into ${table} (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`, Object.values(row))
    .then(() => row.id ?? row.sheep_id);
};
const sheep = (database, tag, values = {}) => insert(database, "sheep", { id: nextId(), tag_number: tag, sex: "female", status: "alive", ...values });
const soldSheep = (database, tag, day, values = {}) => sheep(database, tag, { status: "sold", sale_date: day, sale_id: nextId(), ...values });
const prices = (database, sheepId, values) => insert(database, "sheep_prices", { sheep_id: sheepId, ...values });
const saleIdOf = async (database, sheepId) => (await database.first("select sale_id from sheep where id = ?", [sheepId])).sale_id;
// What an animal was sold for, and on which terms when not everything was paid.
const soldFor = async (database, sheepId, price, terms = null, values = {}) => {
  const sale = await saleIdOf(database, sheepId);
  const id = terms ? (terms.id ?? nextId()) : null;
  const text = terms && JSON.stringify({ id, sale: terms.sale ?? sale, received: terms.received, buyer: terms.buyer ?? null });
  await prices(database, sheepId, { sale_price: price, sale_id: sale, sale_terms: text, ...values });
  return id;
};
const entry = (database, values) =>
  insert(database, "finance_entries", { id: nextId(), kind: "expense", category: "other", amount: 1000, entered_on: "2026-12-10", ...values });
const payment = (database, sheepId, termsId, amount, day, values = {}) =>
  entry(database, { kind: "income", category: "animals", amount, entered_on: day, species: "sheep", sheep_id: sheepId, sale_terms_id: termsId, ...values });
const cost = (database, column, id, amount, values = {}) => entry(database, { id, [column]: id, amount, entered_on: null, ...values });

// A line in a few words: "expense animals 35000 on 2026-12-01 (bought #A-1)".
const inWords = (line) =>
  `${line.kind} ${line.category} ${line.amount} on ${line.day} (${[line.source, line.sheep && `#${line.sheep.tag}`, line.what].filter(Boolean).join(" ")})`;
const linesOf = async (database, period = december, farm = baobab) => (await readMoney(database, farm, period)).map(inWords);
const missingOf = async (database, period = december) =>
  (await readMissing(database, baobab, period)).map((one) => [one.type, one.sheep?.tag ?? one.what, one.day ?? one.amount ?? one.payment.amount].join(" "));
const refuse = (database, table, id, code = "conflict") =>
  database.run(`update ${table} set local_state = 'refused', local_error = ? where id = ?`, [JSON.stringify({ code }), id]);
const accept = (database, table, id) =>
  database.run(`update ${table} set local_state = 'synced', local_changes = null, updated_at = '2026-12-14T08:00:00+00:00' where id = ?`, [id]);
const rowsOf = (database, table) => database.all(`select * from ${table} order by created_at, rowid`);
const ok = async (outcome) => assert.deepEqual(await outcome, { ok: true });
const fails = async (outcome, error) => assert.deepEqual(await outcome, { ok: false, error });

describe("what counts", () => {
  test("every source once, on the day it was paid or received, the last day first", async () => {
    const database = await phoneWithFarm();
    const ewe = await sheep(database, "E-1", { purchase_date: "2026-12-01" });
    await prices(database, ewe, { purchase_price: 35000 });
    const ram = await soldSheep(database, "R-1", "2026-12-12", { name: "Samba", sex: "male" });
    await soldFor(database, ram, 80000);
    const hay = await insert(database, "feed_items", { id: nextId(), name: "Hay", unit: "kg", low_stock_days: 14 });
    const boughtHay = await insert(database, "feed_movements", { id: nextId(), feed_item_id: hay, kind: "purchase", quantity: 100, recorded_on: "2026-12-03" });
    await insert(database, "feed_purchase_costs", { movement_id: boughtHay, total_cost: 20000 });
    const dose = await insert(database, "sheep_health_records", {
      id: nextId(),
      sheep_id: ewe,
      kind: "treatment",
      title: "Ivermectin",
      recorded_on: "2026-12-04",
    });
    await cost(database, "health_record_id", dose, 1500, { category: "care" });
    const pump = await insert(database, "upkeep_items", { id: nextId(), kind: "equipment", name: "Water pump", first_due_on: today });
    await cost(database, "upkeep_item_id", pump, 90000, { category: "equipment", entered_on: "2026-12-05" });
    const repair = await insert(database, "upkeep_records", { id: nextId(), item_id: pump, kind: "repair", done_on: "2026-12-06" });
    await cost(database, "upkeep_record_id", repair, 4000, { category: "equipment" });
    const diesel = await insert(database, "upkeep_items", { id: nextId(), kind: "supply", name: "Diesel", unit: "L", first_due_on: today });
    const filled = await insert(database, "upkeep_records", { id: nextId(), item_id: diesel, kind: "purchase", quantity: 20, done_on: "2026-12-07" });
    await cost(database, "upkeep_record_id", filled, 14000, { category: "fuel" });
    await entry(database, { category: "wages", amount: 60000, entered_on: "2026-12-14", notes: "Moussa" });
    await entry(database, { kind: "income", category: "milk", amount: 3000, entered_on: "2026-12-13", species: "sheep", sheep_id: ewe });

    assert.deepEqual(await linesOf(database), [
      "expense wages 60000 on 2026-12-14 (entry)",
      "income milk 3000 on 2026-12-13 (entry #E-1)",
      "income animals 80000 on 2026-12-12 (sold #R-1)",
      "expense fuel 14000 on 2026-12-07 (supply Diesel)",
      "expense equipment 4000 on 2026-12-06 (upkeep Water pump)",
      "expense equipment 90000 on 2026-12-05 (tool Water pump)",
      "expense care 1500 on 2026-12-04 (care #E-1 Ivermectin)",
      "expense feed 20000 on 2026-12-03 (feed Hay)",
      "expense animals 35000 on 2026-12-01 (bought #E-1)",
    ]);
    const lines = await readMoney(database, baobab, december);
    assert.deepEqual(totalsOf(lines), { income: 83000, expenses: 224500, result: -141500 });
    assert.deepEqual(byCategory(lines, "expense"), [
      { category: "equipment", amount: 94000, count: 2 },
      { category: "wages", amount: 60000, count: 1 },
      { category: "animals", amount: 35000, count: 1 },
      { category: "feed", amount: 20000, count: 1 },
      { category: "fuel", amount: 14000, count: 1 },
      { category: "care", amount: 1500, count: 1 },
    ]);
    assert.deepEqual(byCategory(lines, "income"), [
      { category: "animals", amount: 80000, count: 1 },
      { category: "milk", amount: 3000, count: 1 },
    ]);
    // What opens each line: the animal for what it cost and was sold for, else the record itself.
    assert.deepEqual(
      lines.map((line) => line.id).filter((id) => [ewe, ram, boughtHay, dose, pump, repair, filled].includes(id)),
      [ram, filled, repair, pump, dose, boughtHay, ewe],
    );
    assert.equal(lines[0].notes, "Moussa");
    assert.deepEqual(await linesOf(database, periodOfMonth("2026-11")), []);
    assert.deepEqual(await linesOf(database, december, niayes), [], "nothing of the farm where she works");
  });

  test("nothing that was taken back, that is not known, or that cost nothing", async () => {
    const database = await phoneWithFarm();
    const gone = { deleted_at: noon };
    const deleted = await sheep(database, "E-1", { purchase_date: "2026-12-01", ...gone });
    await prices(database, deleted, { purchase_price: 35000 });
    const deletedDose = { id: nextId(), sheep_id: deleted, kind: "treatment", title: "Ivermectin", recorded_on: "2026-12-04" };
    await cost(database, "health_record_id", await insert(database, "sheep_health_records", deletedDose), 1500);

    const ewe = await sheep(database, "E-2", { purchase_date: "2026-12-01" });
    await prices(database, ewe, { purchase_price: 40000, ...gone });
    const dose = { sheep_id: ewe, kind: "treatment", title: "Ivermectin", recorded_on: "2026-12-04" };
    await cost(database, "health_record_id", await insert(database, "sheep_health_records", { id: nextId(), ...dose, ...gone }), 1500);
    await cost(database, "health_record_id", await insert(database, "sheep_health_records", { id: nextId(), ...dose }), 1500, gone);
    await cost(database, "health_record_id", await insert(database, "sheep_health_records", { id: nextId(), ...dose }), 0);

    const hay = await insert(database, "feed_items", { id: nextId(), name: "Hay", unit: "kg", low_stock_days: 14, ...gone });
    const movement = { feed_item_id: hay, kind: "purchase", quantity: 100, recorded_on: "2026-12-03" };
    await insert(database, "feed_purchase_costs", { movement_id: await insert(database, "feed_movements", { id: nextId(), ...movement }), total_cost: 20000 });
    const pump = await insert(database, "upkeep_items", { id: nextId(), kind: "equipment", name: "Water pump", first_due_on: today, ...gone });
    await cost(database, "upkeep_item_id", pump, 90000, { entered_on: "2026-12-05" });
    await cost(
      database,
      "upkeep_record_id",
      await insert(database, "upkeep_records", { id: nextId(), item_id: pump, kind: "repair", done_on: "2026-12-06" }),
      4000,
    );
    const tractor = await insert(database, "upkeep_items", { id: nextId(), kind: "equipment", name: "Tractor", first_due_on: today });
    await cost(
      database,
      "upkeep_record_id",
      await insert(database, "upkeep_records", { id: nextId(), item_id: tractor, kind: "repair", done_on: "2026-12-06", ...gone }),
      4000,
    );
    await entry(database, gone);
    // An animal that is alive again, with the price of the sale it had.
    const back = await sheep(database, "E-3");
    await prices(database, back, { sale_price: 80000, sale_id: nextId() });
    // The price that an earlier sale left.
    const again = await soldSheep(database, "E-4", "2026-12-08");
    await prices(database, again, { sale_price: 80000, sale_id: nextId() });
    await soldSheep(database, "E-5", "2026-12-08");
    // One that was entered by mistake, and one whose price the server put away.
    await soldFor(database, await soldSheep(database, "E-6", "2026-12-08", gone), 80000);
    await soldFor(database, await soldSheep(database, "E-7", "2026-12-08"), 80000, null, gone);
    assert.deepEqual(await linesOf(database), []);
  });

  test("an event whose removal the farm refused still stands, and its cost with it", async () => {
    const database = await phoneWithFarm();
    const ewe = await sheep(database, "E-1");
    const dose = await insert(database, "sheep_health_records", {
      id: nextId(),
      sheep_id: ewe,
      kind: "treatment",
      title: "Ivermectin",
      recorded_on: "2026-12-04",
    });
    await cost(database, "health_record_id", dose, 1500, { category: "care" });
    await database.run("update sheep_health_records set deleted_at = ?, local_state = 'refused', local_changes = '{\"deleted_at\":null}' where id = ?", [
      noon,
      dose,
    ]);
    assert.deepEqual(await linesOf(database), ["expense care 1500 on 2026-12-04 (care #E-1 Ivermectin)"]);
  });

  test("a category that a later version of the app knows is among the others", () => {
    assert.deepEqual([categoryOf("expense", "animal_insurance"), categoryOf("income", "wages"), categoryOf("expense", "wages")], ["other", "other", "wages"]);
  });

  test("under one species, what is for the whole farm is left out, and said apart", async () => {
    const database = await phoneWithFarm();
    await entry(database, { amount: 1, species: "sheep" });
    await entry(database, { amount: 2, species: "poultry" });
    await entry(database, { amount: 4 });
    const lines = await readMoney(database, baobab, december);
    assert.deepEqual(
      ["all", "sheep", "poultry"].map((filter) => totalsOf(linesFor(lines, filter)).expenses),
      [7, 1, 2],
    );
    assert.equal(totalsOf(linesOfTheFarm(lines)).expenses, 4);
  });

  test("by month, for a year, from the first month that has any", async () => {
    const database = await phoneWithFarm();
    assert.equal(firstMonthOf([], today), "2026-12");
    await entry(database, { amount: 500, entered_on: "2025-11-30" });
    await entry(database, { kind: "income", amount: 900, entered_on: "2026-01-01" });
    await entry(database, { amount: 300, entered_on: "2026-01-31" });
    await entry(database, { amount: 200, entered_on: "2026-12-31" });
    const lines = await readMoney(database, baobab, allDays);
    assert.equal(firstMonthOf(lines, today), "2025-11");

    const months = byMonth(lines, 2026, "2026-12");
    assert.equal(months.length, 12);
    assert.deepEqual(months[0], { month: "2026-12", income: 0, expenses: 200, result: -200 });
    assert.deepEqual(months.at(-1), { month: "2026-01", income: 900, expenses: 300, result: 600 });
    assert.deepEqual(
      byMonth([], 2026, "2026-03").map((month) => month.month),
      ["2026-03", "2026-02", "2026-01"],
    );
    assert.deepEqual([monthBeside("2026-12", 1), monthBeside("2026-01", -1)], ["2027-01", "2025-12"]);
  });

  test("the first month is that of what counts, whatever else is older", async () => {
    const database = await phoneWithFarm();
    // Bought and sold long ago, without a price; fed, serviced and treated without a cost.
    await soldSheep(database, "E-1", "2024-05-01", { purchase_date: "2023-02-01" });
    const old = await soldSheep(database, "E-2", "2025-03-04");
    const terms = await soldFor(database, old, 60000, { received: 0 });
    assert.deepEqual(await readMoney(database, baobab, allDays), []);
    await payment(database, old, terms, 10000, "2025-04-02");
    assert.equal(firstMonthOf(await readMoney(database, baobab, allDays), today), "2025-04");
  });

  test("an amount that nobody has said yet is reached from its month, however old, and leaves once it is said", async () => {
    const reached = async (database) => firstMonthOf(await readMoney(database, baobab, allDays), today, await readMissing(database, baobab, allDays));
    // Each of them alone, with no other money on the farm.
    const alone = {
      bought: (database) => sheep(database, "E-1", { purchase_date: "2025-03-14" }),
      sold: (database) => soldSheep(database, "E-2", "2025-03-14"),
      feed: async (database) => {
        const hay = await insert(database, "feed_items", { id: nextId(), name: "Hay", unit: "kg", low_stock_days: 14 });
        await insert(database, "feed_movements", { id: nextId(), feed_item_id: hay, kind: "purchase", quantity: 50, recorded_on: "2025-03-14" });
      },
      supply: async (database) => {
        const diesel = await insert(database, "upkeep_items", { id: nextId(), kind: "supply", name: "Diesel", unit: "L", first_due_on: today });
        await insert(database, "upkeep_records", { id: nextId(), item_id: diesel, kind: "purchase", quantity: 20, done_on: "2025-03-14" });
      },
    };
    for (const [type, enter] of Object.entries(alone)) {
      const database = await phoneWithFarm();
      assert.equal(await reached(database), "2026-12", "nothing leads back on a farm without money");
      await enter(database);
      assert.equal(await reached(database), "2025-03", type);
      for (const period of ["2025-03", "2025"]) {
        assert.deepEqual(
          (await readMissing(database, baobab, daysOf(period))).map((one) => [one.type, one.day]),
          [[type, "2025-03-14"]],
        );
      }
      assert.deepEqual(await readMissing(database, baobab, daysOf("2025-04")), []);
    }
    // What is of no day at all is to complete in every month, and leads to none.
    const database = await phoneWithFarm();
    const ewe = await sheep(database, "E-3");
    await prices(database, ewe, { purchase_price: 30000 });
    assert.equal(await reached(database), "2026-12");
    // Completed at its place, the price counts in its month, which stays as easy to reach.
    const bought = await sheep(database, "E-4", { purchase_date: "2025-03-14" });
    assert.equal(await reached(database), "2025-03");
    const opened = await readSheepEntry(database, baobab, bought);
    await ok(correctSheep(database, baobab, bought, { ...opened, purchasePrice: 45000, opened }));
    assert.deepEqual(
      (await readMissing(database, baobab, daysOf("2025-03"))).map((one) => one.type),
      ["noDay"],
    );
    assert.equal(totalsOf(await readMoney(database, baobab, daysOf("2025-03"))).expenses, 45000);
    assert.equal(await reached(database), "2025-03");
  });
});

describe("a sale that was not paid whole", () => {
  test("counts what was received on the day of the sale, then each payment on its own day", async () => {
    const database = await phoneWithFarm();
    const ram = await soldSheep(database, "R-1", "2026-11-28");
    const terms = await soldFor(database, ram, 80000, { received: 50000, buyer: "Ousmane" });
    await payment(database, ram, terms, 20000, "2026-12-09");
    assert.deepEqual(await linesOf(database, periodOfMonth("2026-11")), ["income animals 50000 on 2026-11-28 (sold #R-1 Ousmane)"]);
    assert.deepEqual(await linesOf(database), ["income animals 20000 on 2026-12-09 (payment #R-1 Ousmane)"]);

    const { sales, loose } = await readSales(database, baobab);
    assert.deepEqual(
      sales.map((sale) => [sale.sheep.tag, sale.price, sale.received, sale.buyer, sale.payments.length, sale.owed]),
      [["R-1", 80000, 50000, "Ousmane", 1, 10000]],
    );
    assert.deepEqual(loose, []);
    const profile = await readSheepProfile(database, baobab, ram);
    assert.deepEqual([profile.salePrice, profile.saleTerms], [80000, { id: terms, received: 50000, buyer: "Ousmane", paidSince: 20000, payments: 1 }]);
  });

  test("the terms of another sale count for nothing, and the owner is told", async () => {
    const database = await phoneWithFarm();
    const ram = await soldSheep(database, "R-1", "2026-12-08");
    const terms = await soldFor(database, ram, 80000, { sale: nextId(), received: 50000, buyer: "Ousmane" });
    await payment(database, ram, terms, 20000, "2026-12-09");
    assert.deepEqual(await linesOf(database), ["income animals 80000 on 2026-12-08 (sold #R-1)"], "as an earlier version of the app means it: paid whole");
    assert.deepEqual(await missingOf(database), ["payment R-1 20000", "outdated R-1 2026-12-08"]);
    assert.equal((await readSheepProfile(database, baobab, ram)).saleTerms, undefined);
  });

  test("a payment whose sale was taken back counts nowhere until the owner says what it is", async () => {
    const database = await phoneWithFarm();
    const ram = await sheep(database, "R-1");
    const id = await payment(database, ram, nextId(), 20000, "2026-12-09", { notes: "Cash" });
    assert.deepEqual(await linesOf(database), []);
    assert.deepEqual(await missingOf(database), ["payment R-1 20000"]);
    assert.deepEqual(await missingOf(database, periodOfMonth("2026-01")), ["payment R-1 20000"], "whatever the month");

    await ok(settlePayment(database, baobab, id, { termsId: null, at: noon }));
    assert.deepEqual(await linesOf(database), ["income other 20000 on 2026-12-09 (entry #R-1)"]);
    assert.deepEqual(await missingOf(database), []);
    // Under an id that every phone of the owner works out alike.
    assert.equal((await readEntry(database, baobab, answerId(id))).notes, "Cash");
    await fails(settlePayment(database, baobab, id, { termsId: null }), "notHere");
  });

  test("or that it is for the sale that the animal has now", async () => {
    const database = await phoneWithFarm();
    const ram = await soldSheep(database, "R-1", "2026-12-08");
    const terms = await soldFor(database, ram, 80000, { received: 65000 });
    const id = await payment(database, ram, nextId(), 20000, "2026-12-09");
    const early = await payment(database, ram, nextId(), 5000, "2026-12-07");
    assert.deepEqual(
      (await readSales(database, baobab)).loose.map((one) => one.currentTerms),
      [terms, terms],
    );
    await fails(settlePayment(database, baobab, id, { termsId: terms }), "tooMuch");
    await fails(settlePayment(database, baobab, early, { termsId: terms }), "beforeSale");
    await fails(settlePayment(database, baobab, id, { termsId: nextId() }), "changed");
    await database.run("update finance_entries set amount = 15000 where id = ?", [id]);
    await ok(settlePayment(database, baobab, id, { termsId: terms }));
    const [sale] = (await readSales(database, baobab)).sales;
    assert.deepEqual([sale.owed, sale.payments.length], [0, 1]);
  });

  test("more than the price is shown, never lost: the price was corrected, or two phones noted one payment", async () => {
    const database = await phoneWithFarm();
    const ram = await soldSheep(database, "R-1", "2026-12-08");
    const terms = await soldFor(database, ram, 60000, { received: 50000 });
    await payment(database, ram, terms, 20000, "2026-12-09");
    const { sales } = await readSales(database, baobab);
    assert.equal(sales[0].owed, -10000);
    assert.deepEqual([debtsOf(sales), owedInAll(sales)], [[], 0]);
    assert.equal(totalsOf(await readMoney(database, baobab, december)).income, 70000);
    assert.deepEqual(await missingOf(database, periodOfMonth("2026-01")), ["overpaid R-1 10000"]);
  });

  test("a price that waits for a review counts as the farm has it", async () => {
    const database = await phoneWithFarm();
    const ram = await soldSheep(database, "R-1", "2026-12-08");
    const sale = await saleIdOf(database, ram);
    const farms = JSON.stringify({ id: nextId(), sale, received: 10000, buyer: null });
    await prices(database, ram, {
      sale_price: 45000,
      sale_id: nextId(),
      local_state: "refused",
      local_error: '{"code":"saleChanged"}',
      local_changes: JSON.stringify({ sale_price: 70000, sale_id: sale, sale_terms: farms }),
    });
    assert.deepEqual(await linesOf(database), ["income animals 10000 on 2026-12-08 (sold #R-1)"]);
    assert.equal((await readSales(database, baobab)).sales[0].owed, 60000);
    assert.equal((await readSheepProfile(database, baobab, ram)).saleTerms.received, 10000);
  });

  test("those who owe, by their name whatever its capitals, and what one amount pays of their sales", async () => {
    const database = await phoneWithFarm();
    const sell = async (tag, day, price, received, buyer) => {
      const id = await soldSheep(database, tag, day);
      await soldFor(database, id, price, { received, buyer });
      return id;
    };
    await sell("R-2", "2026-12-05", 90000, 30000, "ousmane ");
    await sell("R-1", "2026-12-01", 80000, 50000, "Ousmane");
    await sell("R-3", "2026-12-02", 50000, 0, null);
    await sell("R-4", "2026-12-03", 50000, 10000, null);
    await soldFor(database, await soldSheep(database, "R-5", "2026-12-03"), 40000);
    const { sales } = await readSales(database, baobab);
    const debts = debtsOf(sales);
    assert.deepEqual(
      debts.map((debt) => [debt.buyer, debt.owed, debt.sales.map((sale) => sale.sheep.tag)]),
      [
        ["Ousmane", 90000, ["R-1", "R-2"]],
        [null, 50000, ["R-3"]],
        [null, 40000, ["R-4"]],
      ],
    );
    assert.equal(owedInAll(sales), 180000);
    const shared = (amount) => shareOut(amount, debts[0].sales).map((share) => [share.sale.sheep.tag, share.amount]);
    assert.deepEqual(shared(20000), [["R-1", 20000]]);
    assert.deepEqual(shared(45000), [
      ["R-1", 30000],
      ["R-2", 15000],
    ]);
    assert.deepEqual(shared(90000), [
      ["R-1", 30000],
      ["R-2", 60000],
    ]);
  });

  test("whoever agreed on a day comes first, by that day, and then those who did not, by their oldest sale", async () => {
    const database = await phoneWithFarm();
    for (const [tag, day, buyer, due] of [
      ["R-1", "2026-10-01", "Aminata", null],
      ["R-2", "2026-11-20", "Fatou", "2027-01-15"],
      ["R-3", "2026-12-01", "Ousmane", "2027-02-01"],
      ["R-4", "2026-12-02", "Ousmane", "2026-12-10"],
      ["R-5", "2026-09-01", null, null],
      ["R-6", "2026-12-03", "Awa", "2026-12-15"],
    ]) {
      const id = await soldSheep(database, tag, day);
      await soldFor(database, id, 50000, { received: 10000, buyer });
      if (due) await database.run("update sheep_prices set sale_terms = json_set(sale_terms, '$.due', ?) where sheep_id = ?", [due, id]);
    }
    const debts = debtsOf((await readSales(database, baobab)).sales);
    assert.deepEqual(
      debts.map((debt) => debt.buyer ?? debt.sales[0].sheep.tag),
      ["Ousmane", "Awa", "Fatou", "R-5", "Aminata"],
    );
  });
});

describe("what is missing", () => {
  test("a purchase without its cost, an animal without its price, and a price without its day", async () => {
    const database = await phoneWithFarm();
    await sheep(database, "E-1", { purchase_date: "2026-12-01" });
    await prices(database, await sheep(database, "E-2"), { purchase_price: 40000 });
    // Given to the farm: they cost nothing, and it is known.
    await prices(database, await sheep(database, "E-3", { purchase_date: "2026-12-02" }), { purchase_price: 0 });
    await prices(database, await sheep(database, "E-4"), { purchase_price: 0 });
    await soldSheep(database, "R-1", "2026-12-08");
    const hay = await insert(database, "feed_items", { id: nextId(), name: "Hay", unit: "kg", low_stock_days: 14 });
    const movement = (kind, values = {}) =>
      insert(database, "feed_movements", { id: nextId(), feed_item_id: hay, kind, quantity: 100, recorded_on: "2026-12-03", ...values });
    await movement("purchase");
    await movement("usage");
    await movement("purchase", { deleted_at: noon });
    await insert(database, "feed_purchase_costs", { movement_id: await movement("purchase"), total_cost: 0 });
    await insert(database, "feed_purchase_costs", { movement_id: await movement("purchase", { recorded_on: "2026-12-02" }), total_cost: 5, deleted_at: noon });
    const diesel = await insert(database, "upkeep_items", { id: nextId(), kind: "supply", name: "Diesel", unit: "L", first_due_on: today });
    const record = (kind, values = {}) => insert(database, "upkeep_records", { id: nextId(), item_id: diesel, kind, done_on: "2026-12-07", ...values });
    await record("purchase", { quantity: 20 });
    await record("usage", { quantity: 5 });
    await cost(database, "upkeep_record_id", await record("purchase", { quantity: 10 }), 0);

    assert.deepEqual(await missingOf(database), [
      "sold R-1 2026-12-08",
      "bought E-1 2026-12-01",
      "noDay E-2 40000",
      "feed Hay 2026-12-03",
      "feed Hay 2026-12-02",
      "supply Diesel 2026-12-07",
    ]);
    assert.deepEqual(await missingOf(database, periodOfMonth("2026-11")), ["noDay E-2 40000"], "each month its own, and what is of no month everywhere");
  });
});

describe("by animal", () => {
  test("what each brought in, minus what it cost, its care and what was typed for it", async () => {
    const database = await phoneWithFarm();
    const bought = await soldSheep(database, "R-1", "2026-12-08", { purchase_date: "2026-03-01" });
    const terms = await soldFor(database, bought, 80000, { received: 50000 }, { purchase_price: 35000 });
    await payment(database, bought, terms, 10000, "2026-12-09");
    const dose = await insert(database, "sheep_health_records", {
      id: nextId(),
      sheep_id: bought,
      kind: "treatment",
      title: "Ivermectin",
      recorded_on: "2026-05-04",
    });
    await cost(database, "health_record_id", dose, 1500);
    await entry(database, { category: "transport", amount: 2500, species: "sheep", sheep_id: bought });
    const born = await soldSheep(database, "R-2", "2026-12-10");
    await soldFor(database, born, 60000);
    const dead = await sheep(database, "E-1", { status: "dead", death_date: "2026-12-11" });
    await prices(database, dead, { purchase_price: 40000 });
    const milked = await sheep(database, "E-2");
    await prices(database, milked, { purchase_price: 30000 });
    await entry(database, { kind: "income", category: "milk", amount: 9000, species: "sheep", sheep_id: milked });
    await sheep(database, "E-3");
    await prices(database, await sheep(database, "E-4", { deleted_at: noon }), { purchase_price: 70000 });

    assert.deepEqual(
      (await readMoneyByAnimal(database, baobab)).map((one) => [
        one.sheep.tag,
        one.status,
        one.sold,
        one.owed,
        one.bought,
        one.care,
        one.spent,
        one.got,
        one.result,
      ]),
      [
        ["E-1", "dead", null, 0, 40000, 0, 0, 0, -40000],
        ["R-2", "sold", 60000, 0, null, 0, 0, 0, 60000],
        ["R-1", "sold", 80000, 20000, 35000, 1500, 2500, 0, 41000],
        ["E-2", "alive", null, 0, 30000, 0, 0, 9000, -21000],
      ],
    );
  });

  test("an animal appears with the first amount that names it, and none before", async () => {
    const database = await phoneWithFarm();
    const ewe = await sheep(database, "E-1");
    await sheep(database, "E-2");
    await entry(database, { category: "feed", amount: 45000, species: "sheep" });
    assert.deepEqual(await readMoneyByAnimal(database, baobab), [], "two sheep are there, and no amount is of one of them");
    await entry(database, { category: "transport", amount: 1200, species: "sheep", sheep_id: ewe });
    assert.deepEqual(
      (await readMoneyByAnimal(database, baobab)).map((one) => [one.sheep.tag, one.spent, one.result]),
      [["E-1", 1200, -1200]],
    );
  });
});

describe("what came in less what went out, and what an animal is estimated to leave", () => {
  const animalOf = async (database, id) => (await readMoneyByAnimal(database, baobab)).find((one) => one.sheep.id === id);
  const monthOfCash = async (database, month) => totalsOf(await readMoney(database, baobab, periodOfMonth(month)));

  test("a sale that is paid in two parts: the money of each month, and one estimate with what is owed beside it", async () => {
    const database = await phoneWithFarm();
    const ram = await soldSheep(database, "R-1", "2026-12-08", { purchase_date: "2026-12-01" });
    const terms = await soldFor(database, ram, 80000, { received: 20000, buyer: "Ousmane" }, { purchase_price: 35000 });
    assert.deepEqual(await monthOfCash(database, "2026-12"), { income: 20000, expenses: 35000, result: -15000 });
    const before = await animalOf(database, ram);
    assert.deepEqual([before.result, before.owed, before.missing], [45000, 60000, []]);

    // The rest comes in January: it is of that month, and the estimate is the same without anything owed.
    await payment(database, ram, terms, 60000, "2027-01-10");
    assert.deepEqual(await monthOfCash(database, "2026-12"), { income: 20000, expenses: 35000, result: -15000 });
    assert.deepEqual(await monthOfCash(database, "2027-01"), { income: 60000, expenses: 0, result: 60000 });
    const after = await animalOf(database, ram);
    assert.deepEqual([after.result, after.owed, after.missing], [45000, 0, []]);
  });

  test("a price that nobody has said is named with the estimate, whichever it is, and the estimate changes once it is said", async () => {
    const database = await phoneWithFarm();
    // Sold, and nobody has said for how much; bought, and nobody has said for how much; and both.
    const noSale = await soldSheep(database, "A", "2026-12-08", { purchase_date: "2026-03-01" });
    await prices(database, noSale, { purchase_price: 30000 });
    const noPurchase = await soldSheep(database, "B", "2026-12-08", { purchase_date: "2026-03-01" });
    await soldFor(database, noPurchase, 60000);
    const neither = await soldSheep(database, "C", "2026-12-08", { purchase_date: "2026-03-01" });
    await entry(database, { category: "transport", amount: 500, species: "sheep", sheep_id: neither });
    // Born here: there is no purchase whose price could be missing.
    const born = await soldSheep(database, "D", "2026-12-08", { birth_date: "2025-01-01" });
    await soldFor(database, born, 50000);
    // Still in the flock: it has no sale, so no price of one is missing.
    const here = await sheep(database, "E", { purchase_date: "2026-03-01" });
    await prices(database, here, { purchase_price: 25000 });
    const missing = [];
    for (const id of [noSale, noPurchase, neither, born, here]) {
      missing.push((await animalOf(database, id)).missing);
    }
    assert.deepEqual(missing, [["sold"], ["bought"], ["sold", "bought"], [], []]);
    // What the month asks to complete are the same prices.
    assert.deepEqual((await missingOf(database)).length + (await missingOf(database, periodOfMonth("2026-03"))).length, 4);
    await database.run("update sheep_prices set purchase_price = 20000 where sheep_id = ?", [noPurchase]);
    const said = await animalOf(database, noPurchase);
    assert.deepEqual([said.result, said.missing], [40000, []]);
  });

  test("of the whole farm and of one species: what is of no species counts in the first alone, by month and by year", async () => {
    const database = await phoneWithFarm();
    await entry(database, { kind: "income", category: "other", amount: 100000, entered_on: "2026-12-03" });
    await entry(database, { category: "care", amount: 73000, entered_on: "2026-12-04", species: "sheep" });
    for (const period of ["2026-12", "2026"]) {
      const lines = await readMoney(database, baobab, daysOf(period));
      const results = (filter) => totalsOf(linesFor(lines, filter)).result;
      assert.deepEqual([results("all"), results("sheep"), results("poultry")], [27000, -73000, 0], period);
      assert.deepEqual(totalsOf(linesOfTheFarm(lines)), { income: 100000, expenses: 0, result: 100000 }, "what one species alone leaves out");
    }
  });
});

describe("what the owner types", () => {
  const typed = (values = {}) => ({ category: "transport", amount: 12500, day: "2026-12-10", sheepId: null, species: null, notes: null, ...values });
  const enter = (database, values = {}) => {
    const id = nextId();
    return createEntry(database, { id, farmId: baobab, userId: awa, kind: "expense", at: noon, ...typed(values) }).then((result) => ({ id, result }));
  };

  test("an entry, for the farm or for one animal, corrected and taken back", async () => {
    const database = await phoneWithFarm();
    const ewe = await sheep(database, "E-1");
    const { id, result } = await enter(database, { sheepId: ewe, notes: "  Lorry " });
    assert.deepEqual(result, { ok: true });
    assert.deepEqual(await readEntry(database, baobab, id), {
      ...typed({ sheepId: ewe, species: "sheep", notes: "Lorry" }),
      ...{ id, kind: "expense", sheep: { id: ewe, tag: "E-1", name: null }, termsId: null, refused: false },
    });
    assert.deepEqual(await countWaiting(database, awa), { waiting: 1, refused: 0 });

    const opened = await readEntry(database, baobab, id);
    await ok(correctEntry(database, baobab, id, { ...typed({ amount: 13000 }), opened }));
    assert.deepEqual(await linesOf(database), ["expense transport 13000 on 2026-12-10 (entry)"]);
    await ok(removeEntry(database, baobab, id, noon));
    assert.deepEqual([await linesOf(database), await readEntry(database, baobab, id)], [[], null]);
    await fails(removeEntry(database, baobab, id), "notHere");
    await fails(correctEntry(database, baobab, id, typed()), "notHere");
  });

  test("refuses what the screen checks first", async () => {
    const database = await phoneWithFarm();
    for (const amount of [0, -5, 12.5, highestAmount + 1, Number.NaN]) {
      await assert.rejects(enter(database, { amount }), /whole number of the farm's money/, String(amount));
    }
    await assert.rejects(enter(database, { day: "2026-02-31" }), /not a day of the calendar/);
    await assert.rejects(enter(database, { category: "Rent and water" }), /a word of the app/);
    await assert.rejects(enter(database, { notes: "x".repeat(1001) }), /at most 1000/);
    assert.deepEqual(await rowsOf(database, "finance_entries"), []);
  });

  test("nothing for someone who does not own the farm, nor for an animal that is not there", async () => {
    const database = await phoneWithFarm();
    const here = { id: nextId(), userId: awa, kind: "expense", at: noon };
    await fails(createEntry(database, { ...here, farmId: niayes, ...typed() }), "notHere");
    await fails(createEntry(database, { ...here, farmId: baobab, userId: moussa, ...typed() }), "notHere");
    await fails(createEntry(database, { ...here, farmId: baobab, ...typed({ sheepId: nextId() }) }), "notHere");
    assert.deepEqual(await rowsOf(database, "finance_entries"), []);
  });

  test("a correction writes what the person changed, and nothing over what another phone changed", async () => {
    const database = await phoneWithFarm();
    const id = await entry(database, { category: "transport", amount: 12500 });
    const opened = await readEntry(database, baobab, id);
    await database.run("update finance_entries set notes = 'By lorry' where id = ?", [id]);
    await ok(correctEntry(database, baobab, id, { ...typed({ amount: 13000 }), opened }));
    const row = await database.first("select amount, notes, local_changes from finance_entries where id = ?", [id]);
    assert.deepEqual(row, { amount: 13000, notes: "By lorry", local_changes: '{"amount":12500}' });
    await fails(correctEntry(database, baobab, id, { ...typed({ amount: 14000 }), opened }), "changed");
  });

  test("a category that this version does not know stays, unless another one is chosen", async () => {
    const database = await phoneWithFarm();
    const id = await entry(database, { category: "animal_insurance", amount: 12500 });
    const opened = await readEntry(database, baobab, id);
    await ok(correctEntry(database, baobab, id, { ...typed({ category: opened.category, amount: 13000 }), opened }));
    assert.equal((await readEntry(database, baobab, id)).category, "animal_insurance");
  });

  test("one the server refused goes again as it is, or is given up", async () => {
    const database = await phoneWithFarm();
    const { id } = await enter(database);
    await refuse(database, "finance_entries", id, "23514");
    assert.equal((await readMoney(database, baobab, december))[0].refused, true);
    const opened = await readEntry(database, baobab, id);
    await ok(correctEntry(database, baobab, id, { ...typed(), opened }));
    assert.deepEqual(await countWaiting(database, awa), { waiting: 1, refused: 0 });
    await refuse(database, "finance_entries", id, "23514");
    assert.equal(await undoEntryChange(database, id), true);
    assert.deepEqual(await rowsOf(database, "finance_entries"), []);
  });

  test("a payment of what is owed, of one sale or of several, and never more", async () => {
    const database = await phoneWithFarm();
    const [first, second] = [await soldSheep(database, "R-1", "2026-12-01"), await soldSheep(database, "R-2", "2026-12-05")];
    const terms = [
      await soldFor(database, first, 80000, { received: 50000, buyer: "Ousmane" }),
      await soldFor(database, second, 90000, { received: 30000, buyer: "Ousmane" }),
    ];
    const pay = (shares, values = {}) =>
      recordPayment(database, {
        ...{ farmId: baobab, userId: awa, day: "2026-12-10", notes: null, at: noon, ...values },
        shares: shares.map(([termsId, amount]) => ({ id: nextId(), termsId, amount })),
      });
    await fails(pay([[terms[0], 30001]]), "tooMuch");
    await fails(pay([[terms[1], 10]], { day: "2026-12-04" }), "beforeSale");
    await fails(pay([[nextId(), 10]]), "changed");
    await fails(pay([[terms[0], 10]], { userId: moussa }), "notHere");
    // The second one is too much: neither is written.
    await fails(
      pay([
        [terms[0], 30000],
        [terms[1], 60001],
      ]),
      "tooMuch",
    );
    assert.deepEqual(await rowsOf(database, "finance_entries"), []);
    await ok(
      pay([
        [terms[0], 30000],
        [terms[1], 15000],
      ]),
    );
    const owed = async () => (await readSales(database, baobab)).sales.map((sale) => sale.owed);
    assert.deepEqual(await owed(), [0, 45000]);

    const [one] = (await readSales(database, baobab)).sales[1].payments;
    const opened = { amount: one.amount, day: one.day, notes: one.notes };
    await fails(correctPayment(database, baobab, one.id, { ...opened, amount: 60001, opened }), "tooMuch");
    await fails(correctPayment(database, baobab, one.id, { ...opened, day: "2026-12-04", opened }), "beforeSale");
    await ok(correctPayment(database, baobab, one.id, { ...opened, amount: 60000, notes: "Mobile money", opened }));
    assert.deepEqual(await owed(), [0, 0]);
    await fails(correctPayment(database, baobab, one.id, { ...opened, amount: 50000, opened }), "changed");
    await fails(correctEntry(database, baobab, one.id, typed()), "notHere");
    await ok(removeEntry(database, baobab, one.id, noon));
    assert.deepEqual(await owed(), [0, 60000]);
  });
});

describe("the terms of a sale, on the page of the animal", () => {
  const priceRow = (database, id) => database.first("select sale_price, sale_id, sale_terms, purchase_price from sheep_prices where sheep_id = ?", [id]);
  const sell = (database, id, values) => recordLeaving(database, baobab, id, { kind: "sold", day: "2026-12-10", salePrice: 80000, ...values }, noon);

  test("a part received: the terms are of that sale, and keep their id when its day, its price or the part is corrected", async () => {
    const database = await phoneWithFarm();
    const ram = await sheep(database, "R-1");
    await ok(sell(database, ram, { terms: { received: 50000, buyer: "  Ousmane " } }));
    const row = await priceRow(database, ram);
    const terms = JSON.parse(row.sale_terms);
    assert.match(terms.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.deepEqual(terms, { id: terms.id, sale: await saleIdOf(database, ram), received: 50000, buyer: "Ousmane", due: null });
    assert.equal(row.sale_id, terms.sale);

    await payment(database, ram, terms.id, 10000, "2026-12-12");
    await ok(sell(database, ram, { day: "2026-12-11", salePrice: 85000, terms: { received: 45000, buyer: null } }));
    const later = JSON.parse((await priceRow(database, ram)).sale_terms);
    assert.deepEqual(later, { id: terms.id, sale: await saleIdOf(database, ram), received: 45000, buyer: null, due: null });
    assert.notEqual(later.sale, terms.sale, "another day is another sale");
    assert.equal((await readSales(database, baobab)).sales[0].owed, 30000);

    // Only the price is said: what is owed stays said.
    await ok(sell(database, ram, { day: "2026-12-11", salePrice: 90000 }));
    assert.equal((await readSales(database, baobab)).sales[0].owed, 35000);
  });

  test("the day that the rest is to be paid by is one of the terms: it stays, changes and goes with them", async () => {
    const database = await phoneWithFarm();
    const ram = await sheep(database, "R-1");
    const terms = { received: 50000, buyer: "Ousmane", due: "2027-01-15" };
    await ok(sell(database, ram, { terms }));
    const stored = async () => JSON.parse((await priceRow(database, ram)).sale_terms);
    const first = await stored();
    assert.deepEqual(first, { id: first.id, sale: await saleIdOf(database, ram), ...terms });
    const dueOf = async () => [(await readSales(database, baobab)).sales[0].due, (await readSheepProfile(database, baobab, ram)).saleTerms.due];
    assert.deepEqual(await dueOf(), ["2027-01-15", "2027-01-15"]);
    // Only the price is said, or another day of the sale: it stays.
    await ok(sell(database, ram, { salePrice: 90000 }));
    await ok(sell(database, ram, { day: "2026-12-11", salePrice: 90000 }));
    assert.deepEqual(await dueOf(), ["2027-01-15", "2027-01-15"]);
    await ok(sell(database, ram, { day: "2026-12-11", terms: { ...terms, due: "2026-12-11" } }));
    assert.deepEqual(await dueOf(), ["2026-12-11", "2026-12-11"], "the day of the sale itself");
    // Taken away, it is said that there is none: the server keeps the day when nothing is said of it (0027).
    await ok(sell(database, ram, { day: "2026-12-11", terms: { ...terms, due: null } }));
    assert.deepEqual(await dueOf(), [undefined, undefined]);
    assert.equal((await stored()).due, null);
    for (const due of ["2026-12-09", "2027-02-30", "soon"]) await assert.rejects(sell(database, ram, { terms: { ...terms, due } }), /to be paid by/, due);
    // What another version of the app wrote there and is no day says nothing.
    const { due: _due, ...without } = terms;
    await database.run("update sheep_prices set sale_terms = ?", [
      JSON.stringify({ ...first, sale: await saleIdOf(database, ram), ...without, due: "one day" }),
    ]);
    assert.deepEqual(await dueOf(), [undefined, undefined]);
  });

  test("a correction that says the same as an earlier version of the app did leaves its words, and sends nothing", async () => {
    const database = await phoneWithFarm();
    const ram = await sheep(database, "R-1");
    const terms = { received: 50000, buyer: "Ousmane" };
    await ok(sell(database, ram, { terms }));
    // Version 0.5.0 says nothing of a day.
    const { due: _due, ...known } = JSON.parse((await priceRow(database, ram)).sale_terms);
    const text = JSON.stringify(known);
    await database.run("update sheep_prices set sale_terms = ?, updated_at = ?, local_state = 'synced'", [text, noon]);
    const row = () => database.first("select sale_terms, local_state, local_changes from sheep_prices where sheep_id = ?", [ram]);
    await ok(sell(database, ram, { terms }));
    assert.deepEqual(await row(), { sale_terms: text, local_state: "synced", local_changes: null });
    await ok(sell(database, ram, { salePrice: 85000 }));
    assert.deepEqual([(await row()).sale_terms, Object.keys(JSON.parse((await row()).local_changes))], [text, ["sale_price"]]);
    await ok(sell(database, ram, { salePrice: 85000, terms: { ...terms, received: 45000 } }));
    assert.deepEqual(JSON.parse((await row()).sale_terms), { ...known, received: 45000, due: null });
  });

  test("a sale is not said to be paid whole over a payment that the person has not seen", async () => {
    const database = await phoneWithFarm();
    const ram = await sheep(database, "R-1");
    await ok(sell(database, ram, { terms: { received: 50000, buyer: null } }));
    const { id } = JSON.parse((await priceRow(database, ram)).sale_terms);
    const paid = await payment(database, ram, id, 10000, "2026-12-12");
    await fails(sell(database, ram, { terms: null }), "paidSince");
    await fails(sell(database, ram, { salePrice: null }), "paidSince");
    assert.equal((await readSales(database, baobab)).sales[0].owed, 20000, "nothing is written");
    await ok(removeEntry(database, baobab, paid, noon));
    await ok(sell(database, ram, { terms: null }));
    assert.deepEqual(await priceRow(database, ram), {
      ...{ sale_price: 80000, sale_id: await saleIdOf(database, ram), sale_terms: null, purchase_price: null },
    });
    assert.deepEqual(await linesOf(database), ["income animals 80000 on 2026-12-10 (sold #R-1)"]);
  });

  test("a sale that is taken back takes its terms, a payment waits, and the next sale has its own", async () => {
    const database = await phoneWithFarm();
    const ram = await sheep(database, "R-1", { purchase_date: "2026-12-01" });
    await prices(database, ram, { purchase_price: 35000 });
    await ok(sell(database, ram, { terms: { received: 50000, buyer: "Ousmane" } }));
    const { id } = JSON.parse((await priceRow(database, ram)).sale_terms);
    await payment(database, ram, id, 10000, "2026-12-12");
    await ok(putBackInFlock(database, baobab, ram, { clearSalePrice: true, at: noon }));
    assert.deepEqual(await priceRow(database, ram), { sale_price: null, sale_id: null, sale_terms: null, purchase_price: 35000 });
    assert.deepEqual(await linesOf(database), ["expense animals 35000 on 2026-12-01 (bought #R-1)"]);
    assert.deepEqual(await missingOf(database), ["payment R-1 10000"]);

    await ok(sell(database, ram, { terms: { received: 60000, buyer: "Fatou" } }));
    assert.notEqual(JSON.parse((await priceRow(database, ram)).sale_terms).id, id);
    assert.deepEqual(await missingOf(database), ["payment R-1 10000"]);
    await ok(recordLeaving(database, baobab, ram, { kind: "dead", day: "2026-12-12", salePrice: null }, noon));
    assert.equal((await priceRow(database, ram)).sale_terms, null);
  });

  test("a sale after one that someone else took back is another debt, although this phone still has the price of the first", async () => {
    const database = await phoneWithFarm();
    const ram = await sheep(database, "R-1");
    await ok(sell(database, ram, { terms: { received: 50000, buyer: "Ousmane" } }));
    const { id } = JSON.parse((await priceRow(database, ram)).sale_terms);
    // The reading of the animal came before that of its price.
    await database.run("update sheep set status = 'alive', sale_date = null, sale_id = null where id = ?", [ram]);
    await ok(sell(database, ram, { day: "2026-12-14", terms: { received: 10000, buyer: "Fatou" } }));
    assert.notEqual(JSON.parse((await priceRow(database, ram)).sale_terms).id, id);
  });

  test("refuses what the screen checks first", async () => {
    const database = await phoneWithFarm();
    const ram = await sheep(database, "R-1");
    for (const [values, message] of [
      [{ terms: { received: 80000, buyer: null } }, /less than the price/],
      [{ terms: { received: -1, buyer: null } }, /whole number from 0/],
      [{ terms: { received: null, buyer: null } }, /less than the price/],
      [{ terms: { received: 10, buyer: null }, salePrice: null }, /less than the price/],
      [{ terms: { received: 10, buyer: "x".repeat(61) } }, /60 characters/],
    ]) {
      await assert.rejects(sell(database, ram, values), message);
    }
    assert.deepEqual(await rowsOf(database, "sheep_prices"), []);
  });

  test("someone who corrects a sale without a word about its price leaves the terms alone", async () => {
    const database = await phoneWithFarm();
    const ram = await sheep(database, "R-1");
    await ok(sell(database, ram, { terms: { received: 50000, buyer: null } }));
    const before = await priceRow(database, ram);
    await ok(recordLeaving(database, baobab, ram, { kind: "sold", day: "2026-12-10" }, noon));
    assert.deepEqual(await priceRow(database, ram), before);
  });
});

describe("what something cost, entered with it", () => {
  const careOf = (sheepId, values = {}) => ({
    ...{ farmId: baobab, sheepId, userId: awa, kind: "treatment", title: "Ivermectin", day: "2026-12-04" },
    ...{ nextDueOn: null, withdrawalUntil: null, notes: null, at: noon, ...values },
  });
  const itemOf = (values) => ({
    ...{ farmId: baobab, userId: awa, name: "Water pump", species: null, everyDays: null, firstDueOn: today, notes: null, at: noon },
    ...{ kind: "equipment", ...values },
  });

  test("a treatment: written, corrected, taken off and given again, on one row under its own id", async () => {
    const database = await phoneWithFarm();
    const ewe = await sheep(database, "E-1");
    const id = nextId();
    await ok(recordHealth(database, careOf(ewe, { id, cost: { amount: 1500 } })));
    assert.deepEqual(await readHealthCost(database, id), { cost: { amount: 1500 }, waits: false });
    const [row] = await rowsOf(database, "finance_entries");
    assert.deepEqual([row.id, row.health_record_id, row.kind, row.category, row.entered_on, row.updated_at], [id, id, "expense", "care", null, null]);

    const opened = await readHealthEntry(database, baobab, id);
    const save = (values) => correctHealth(database, baobab, id, { ...opened, opened, ...values }, noon);
    await ok(save({ cost: { amount: 1500 }, openedCost: { amount: 1500 } }));
    assert.equal((await rowsOf(database, "finance_entries"))[0].local_revision, 1, "left as it was, it is not written");
    await ok(save({ cost: { amount: 2000 }, openedCost: { amount: 1500 } }));
    await fails(save({ cost: { amount: 2500 }, openedCost: { amount: 1500 } }), "changed");
    await ok(save({}));
    assert.deepEqual(await linesOf(database), ["expense care 2000 on 2026-12-04 (care #E-1 Ivermectin)"]);
    await ok(save({ cost: { amount: null }, openedCost: { amount: 2000 } }));
    assert.deepEqual([await linesOf(database), (await readHealthCost(database, id)).cost], [[], null]);
    await ok(save({ cost: { amount: 0 }, openedCost: null }));
    assert.deepEqual((await readHealthCost(database, id)).cost, { amount: 0 }, "it cost nothing, and the owner is not asked again");
    assert.equal((await rowsOf(database, "finance_entries")).length, 1);
    await ok(removeHealth(database, baobab, id, noon));
    assert.deepEqual(await linesOf(database), []);
  });

  test("a tool with the day it was bought, its service, its repair, and a supply with what there is of it", async () => {
    const database = await phoneWithFarm();
    const [pump, service, repair, diesel, opening, filled] = Array.from({ length: 6 }, nextId);
    await ok(createUpkeepItem(database, itemOf({ id: pump, price: { amount: 90000, boughtOn: "2026-12-02" } })));
    const record = (id, itemId, act, values = {}) =>
      recordUpkeep(database, { id, farmId: baobab, itemId, userId: awa, act, day: today, notes: null, at: noon, ...values });
    await ok(record(service, pump, "done", { cost: { amount: 4000 } }));
    await ok(record(repair, pump, "repair", { cost: { amount: 6000 } }));
    const stock = { recordId: opening, quantity: 20, day: "2026-12-03", cost: { amount: 14000 } };
    await ok(createUpkeepItem(database, itemOf({ id: diesel, kind: "supply", name: "Diesel", unit: "L", openingStock: stock })));
    await ok(record(filled, diesel, "purchase", { quantity: 5, day: "2026-12-04", cost: { amount: 3500 } }));
    const expected = [
      "expense equipment 6000 on 2026-12-15 (upkeep Water pump)",
      "expense equipment 4000 on 2026-12-15 (upkeep Water pump)",
      "expense fuel 3500 on 2026-12-04 (supply Diesel)",
      "expense fuel 14000 on 2026-12-03 (supply Diesel)",
      "expense equipment 90000 on 2026-12-02 (tool Water pump)",
    ];
    assert.deepEqual((await linesOf(database)).sort(), expected.sort());

    const values = { name: "Water pump", species: null, everyDays: null, firstDueOn: today, notes: null };
    const price = { price: { amount: 95000, boughtOn: "2026-12-01" }, openedPrice: { amount: 90000, boughtOn: "2026-12-02" } };
    await ok(correctUpkeepItem(database, baobab, pump, { ...values, ...price }, noon));
    await fails(correctUpkeepItem(database, baobab, pump, { ...values, ...price, price: { amount: 96000, boughtOn: "2026-12-02" } }, noon), "changed");
    assert.deepEqual(await readCost(database, pump), { amount: 95000, boughtOn: "2026-12-01" });
    const otherDay = { price: { amount: 95000, boughtOn: "2026-11-30" }, openedPrice: { amount: 95000, boughtOn: "2026-12-01" } };
    await ok(correctUpkeepItem(database, baobab, pump, { ...values, ...otherDay }, noon));
    assert.deepEqual(await readCost(database, pump), { amount: 95000, boughtOn: "2026-11-30" });
    await ok(correctUpkeepItem(database, baobab, pump, { ...values, ...price, openedPrice: otherDay.price }, noon));
    await ok(
      correctUpkeepRecord(
        database,
        baobab,
        filled,
        { day: "2026-12-05", quantity: 5, notes: null, cost: { amount: 3600 }, openedCost: { amount: 3500 } },
        noon,
      ),
    );
    assert.ok((await linesOf(database)).includes("expense fuel 3600 on 2026-12-05 (supply Diesel)"), "a cost follows the day of its purchase");
    await ok(removeUpkeepRecord(database, baobab, repair, noon));
    assert.equal((await linesOf(database)).length, 4);
  });

  test("refuses what the screen checks first", async () => {
    const database = await phoneWithFarm();
    const ewe = await sheep(database, "E-1");
    for (const amount of [-1, 1.5, highestAmount + 1]) {
      await assert.rejects(recordHealth(database, careOf(ewe, { id: nextId(), cost: { amount } })), /a whole number of the farm's money/i, String(amount));
    }
    await assert.rejects(recordHealth(database, careOf(ewe, { id: nextId(), cost: { amount: 5, boughtOn: today } })), /no other cost has a day/);
    await assert.rejects(createUpkeepItem(database, itemOf({ id: nextId(), price: { amount: 5 } })), /the day it was bought/);
    const shelter = { id: nextId(), kind: "cleaning", name: "Shelter A", everyDays: 14, price: { amount: 5, boughtOn: today } };
    await assert.rejects(createUpkeepItem(database, itemOf(shelter)), /Only a tool/);
    const pump = nextId();
    await ok(createUpkeepItem(database, itemOf({ id: pump })));
    const problem = { id: nextId(), farmId: baobab, itemId: pump, userId: awa, act: "problem", day: today, notes: null, cost: { amount: 5 } };
    await assert.rejects(recordUpkeep(database, problem), /no cost/);
    assert.deepEqual([await rowsOf(database, "finance_entries"), await rowsOf(database, "sheep_health_records")], [[], []], "nothing of it is written");
  });

  test("a worker writes none, whatever the screen gives", async () => {
    const database = await phoneWithFarm();
    const ewe = await sheep(database, "E-1", { farm_id: niayes });
    await ok(recordHealth(database, careOf(ewe, { id: nextId(), farmId: niayes, cost: { amount: 1500 } })));
    await ok(createUpkeepItem(database, itemOf({ id: nextId(), farmId: niayes, price: { amount: 5, boughtOn: today } })));
    assert.deepEqual(await rowsOf(database, "finance_entries"), []);
  });

  test("a tool or a treatment that is given up, as the server never had it, leaves with its cost", async () => {
    const database = await phoneWithFarm();
    const [pump, service, dose] = [nextId(), nextId(), nextId()];
    await ok(createUpkeepItem(database, itemOf({ id: pump, price: { amount: 90000, boughtOn: "2026-12-02" } })));
    await ok(recordUpkeep(database, { id: service, farmId: baobab, itemId: pump, userId: awa, act: "done", day: today, notes: null, cost: { amount: 1 } }));
    await ok(recordHealth(database, careOf(await sheep(database, "E-1"), { id: dose, cost: { amount: 1500 } })));
    for (const [table, id] of [
      ["upkeep_items", pump],
      ["sheep_health_records", dose],
    ]) {
      await refuse(database, table, id);
    }
    assert.equal(await undoUpkeepItemChange(database, pump), true);
    assert.equal(await undoHealthChange(database, dose), true);
    assert.deepEqual(await rowsOf(database, "finance_entries"), []);
    assert.deepEqual(await countWaiting(database, awa), { waiting: 0, refused: 0 });
  });

  test("one that the server has keeps its cost when a change of it is given up", async () => {
    const database = await phoneWithFarm();
    const ewe = await sheep(database, "E-1");
    const id = nextId();
    await ok(recordHealth(database, careOf(ewe, { id, cost: { amount: 1500 } })));
    await accept(database, "sheep_health_records", id);
    const opened = await readHealthEntry(database, baobab, id);
    await ok(correctHealth(database, baobab, id, { ...opened, title: "Oxytetracycline", opened }, noon));
    await refuse(database, "sheep_health_records", id);
    assert.equal(await undoHealthChange(database, id), true);
    assert.deepEqual(await linesOf(database), ["expense care 1500 on 2026-12-04 (care #E-1 Ivermectin)"]);
  });

  test("a new animal that is given up leaves with the cost of its care and what its buyer paid; what was typed for it stays, for the farm", async () => {
    const database = await phoneWithFarm();
    const ram = nextId();
    await ok(
      createSheep(database, { id: ram, farmId: baobab, userId: awa, tag: "R-1", sex: "male", purchaseDay: "2026-12-01", purchasePrice: 35000, at: noon }),
    );
    await ok(recordHealth(database, careOf(ram, { id: nextId(), cost: { amount: 1500 } })));
    const lorry = nextId();
    const typed = { category: "transport", amount: 2500, day: "2026-12-02", sheepId: ram, species: null, notes: "By lorry" };
    await ok(createEntry(database, { id: lorry, farmId: baobab, userId: awa, kind: "expense", at: noon, ...typed }));
    // Another one that the farm has already, and that was moved to this animal.
    const moved = await entry(database, { amount: 700 });
    await ok(correctEntry(database, baobab, moved, { ...typed, amount: 700, category: "other", day: "2026-12-10", notes: null }));
    await ok(recordLeaving(database, baobab, ram, { kind: "sold", day: "2026-12-10", salePrice: 80000, terms: { received: 50000, buyer: null } }, noon));
    const [sale] = (await readSales(database, baobab)).sales;
    await ok(
      recordPayment(database, {
        farmId: baobab,
        userId: awa,
        shares: [{ id: nextId(), termsId: sale.termsId, amount: 10000 }],
        day: "2026-12-11",
        notes: null,
      }),
    );
    assert.equal((await readMoney(database, baobab, december)).length, 6);

    await refuse(database, "sheep", ram, "23505");
    assert.equal(await undoSheepChange(database, ram), true);
    assert.deepEqual(await linesOf(database), ["expense other 700 on 2026-12-10 (entry)", "expense transport 2500 on 2026-12-02 (entry)"]);
    assert.deepEqual(
      (await rowsOf(database, "finance_entries")).map((row) => [row.id, row.sheep_id, row.species]).sort(),
      [
        [moved, null, "sheep"],
        [lorry, null, "sheep"],
      ].sort(),
    );
    assert.deepEqual([await rowsOf(database, "sheep_prices"), await rowsOf(database, "sheep_health_records")], [[], []]);
  });
});

// Two phones of the owner and a worker's, on a real server. The phones have no
// connection until they sync.
describe("with the server", () => {
  let server;
  before(async () => {
    server = await newServer();
  });
  after(() => server.close());

  async function threePhones() {
    const [owner, worker] = [randomUUID(), randomUUID()];
    await server.query("insert into auth.users(id) values ($1), ($2)", [owner, worker]);
    const farmId = await createFarm(server, owner, "Baobab Farm");
    await join(server, owner, farmId, worker, "Moussa");
    const ewe = await addSheep(server, owner, farmId, { tag_number: "E-1", purchase_date: "2026-12-01" });
    const ram = await addSheep(server, owner, farmId, { tag_number: "R-1", sex: "male" });
    const dose = await addHealthRecord(server, worker, farmId, ewe, { kind: "treatment", title: "Ivermectin", recorded_on: "2026-12-04" });
    const phone = async (userId) => {
      const database = await openPhone();
      const send = changesFor(server, userId);
      const sync = (sendChange = send) => syncAccount(database, { fetchPage: pagesFor(server, userId), sendChange }, userId);
      assert.deepEqual(await sync(), { ok: true });
      return { userId, database, send, sync, waiting: () => countWaiting(database, userId) };
    };
    const [a, b, w] = [await phone(owner), await phone(owner), await phone(worker)];
    const inStep = async (...phones) => {
      for (const one of [...phones, ...phones]) assert.deepEqual(await one.sync(), { ok: true });
    };
    // Everything has arrived, nothing is left to settle, and both phones of the owner say what the server says.
    const settled = async () => {
      await inStep(a, b, w);
      for (const one of [a, b, w]) assert.deepEqual(await one.waiting(), { waiting: 0, refused: 0 });
      for (const table of ["finance_entries", "sheep_prices", "sheep"]) {
        const rows = await serverRows(server, table, `farm_id = '${farmId}'`);
        for (const one of [a, b]) assert.deepEqual(await phoneRows(one.database, table), rows, table);
      }
      for (const table of ["finance_entries", "sheep_prices", "feed_purchase_costs"]) {
        assert.deepEqual(await phoneRows(w.database, table), [], `the worker's phone holds nothing of ${table}`);
      }
      assert.deepEqual(await linesOf(a.database, december, farmId), await linesOf(b.database, december, farmId));
      return linesOf(a.database, december, farmId);
    };
    return { farmId, owner, ewe, ram, dose, a, b, w, inStep, settled };
  }
  // Sends until the server takes a change of this table, and loses the answer to it.
  const losesTheReply = async (phone, table) => {
    let lost = false;
    const send = async (request) => {
      const reply = await phone.send(request);
      if (request.table !== table || request.action === "read" || !reply.ok || reply.rows.length !== 1) return reply;
      lost = true;
      return { ok: false, error: "offline" };
    };
    for (let run = 0; run < 2 && !lost; run += 1) await phone.sync(send);
    assert.ok(lost, "the server took a change");
  };
  const offline = async () => ({ ok: false, error: "offline" });
  const saysCost = async (phone, farmId, recordId, amount) => {
    const opened = await readHealthEntry(phone.database, farmId, recordId);
    const { cost: openedCost } = await readHealthCost(phone.database, recordId);
    await ok(correctHealth(phone.database, farmId, recordId, { ...opened, opened, cost: { amount }, openedCost }));
  };
  const entersIn = (phone, farmId, values = {}) => {
    const id = randomUUID();
    const typed = { kind: "expense", category: "transport", amount: 12500, day: "2026-12-10", sheepId: null, species: null, notes: null };
    return ok(createEntry(phone.database, { id, farmId, userId: phone.userId, ...typed, ...values })).then(() => id);
  };
  const corrects = async (phone, farmId, id, change) => {
    const opened = await readEntry(phone.database, farmId, id);
    await ok(correctEntry(phone.database, farmId, id, { ...opened, ...change, opened }));
  };
  const sells = (phone, farmId, sheepId, values = {}) =>
    recordLeaving(phone.database, farmId, sheepId, { kind: "sold", day: "2026-12-10", salePrice: 80000, ...values });
  const theSale = async (phone, farmId) => (await readSales(phone.database, farmId)).sales[0];
  const pays = async (phone, farmId, amount, day = "2026-12-12") => {
    const { termsId } = await theSale(phone, farmId);
    const shares = [{ id: randomUUID(), termsId, amount }];
    return recordPayment(phone.database, { farmId, userId: phone.userId, shares, day, notes: null });
  };
  // What the owner is shown of a change that the server refused, and what each side says.
  const asked = async (phone, farmId) => {
    const conflict = await reviewConflict(phone.database, farmId, true);
    return conflict && [conflict.type, conflict.amount, conflict.serverAmount];
  };

  test("all of it entered without a connection reaches the owner's other phone, and none of it a worker's", async () => {
    const { farmId, owner, ewe, a, settled } = await threePhones();
    const hay = await addFeedItem(server, owner, farmId, { name: "Hay" });
    assert.deepEqual(await a.sync(), { ok: true });
    const [lamb, dose, pump, service, diesel] = Array.from({ length: 5 }, randomUUID);
    const by = { farmId, userId: owner };
    await ok(createSheep(a.database, { ...by, id: lamb, tag: "L-1", sex: "female", purchaseDay: "2026-12-02", purchasePrice: 30000 }));
    const care = {
      ...by,
      id: dose,
      sheepId: lamb,
      kind: "deworming",
      title: "Albendazole",
      day: "2026-12-05",
      nextDueOn: null,
      withdrawalUntil: null,
      notes: null,
    };
    await ok(recordHealth(a.database, { ...care, cost: { amount: 800 } }));
    const tool = { ...by, name: "Water pump", species: null, everyDays: 90, firstDueOn: today, notes: null };
    await ok(createUpkeepItem(a.database, { ...tool, id: pump, kind: "equipment", price: { amount: 90000, boughtOn: "2026-12-03" } }));
    await ok(recordUpkeep(a.database, { ...by, id: service, itemId: pump, act: "done", day: "2026-12-06", notes: null, cost: { amount: 4000 } }));
    const opening = { recordId: randomUUID(), quantity: 20, day: "2026-12-04", cost: { amount: 14000 } };
    await ok(createUpkeepItem(a.database, { ...tool, id: diesel, kind: "supply", name: "Diesel", unit: "L", everyDays: null, openingStock: opening }));
    await ok(
      recordMovement(a.database, {
        ...by,
        id: randomUUID(),
        itemId: hay,
        kind: "purchase",
        quantity: 100,
        day: "2026-12-07",
        species: null,
        notes: null,
        cost: 20000,
      }),
    );
    await entersIn(a, farmId, { sheepId: lamb });
    await ok(sells(a, farmId, ewe, { terms: { received: 50000, buyer: "Ousmane" } }));
    await ok(pays(a, farmId, 10000));
    assert.deepEqual(await a.sync(offline), { ok: false, error: "offline" });
    assert.deepEqual(await settled(), [
      "income animals 10000 on 2026-12-12 (payment #E-1 Ousmane)",
      "expense transport 12500 on 2026-12-10 (entry #L-1)",
      "income animals 50000 on 2026-12-10 (sold #E-1 Ousmane)",
      "expense feed 20000 on 2026-12-07 (feed Hay)",
      "expense equipment 4000 on 2026-12-06 (upkeep Water pump)",
      "expense care 800 on 2026-12-05 (care #L-1 Albendazole)",
      "expense fuel 14000 on 2026-12-04 (supply Diesel)",
      "expense equipment 90000 on 2026-12-03 (tool Water pump)",
      "expense animals 30000 on 2026-12-02 (bought #L-1)",
    ]);
  });

  test("the cost of a treatment that a worker noted, said the same on both phones of the owner, is one", async () => {
    const { farmId, dose, a, b, settled } = await threePhones();
    for (const phone of [a, b]) await saysCost(phone, farmId, dose, 1500);
    assert.deepEqual(await settled(), ["expense care 1500 on 2026-12-04 (care #E-1 Ivermectin)"]);
    assert.equal((await serverRows(server, "finance_entries", `farm_id = '${farmId}'`)).length, 1);
  });

  for (const keep of [true, false]) {
    test(`said otherwise on each, the second one is asked, and ${keep ? "keeps theirs" : "takes the farm's"}`, async () => {
      const { farmId, dose, a, b, inStep, settled } = await threePhones();
      await saysCost(a, farmId, dose, 1500);
      await saysCost(b, farmId, dose, 2000);
      await inStep(a, b);
      assert.deepEqual(
        [await a.waiting(), await b.waiting()],
        [
          { waiting: 0, refused: 0 },
          { waiting: 0, refused: 1 },
        ],
      );
      const conflict = await reviewConflict(b.database, farmId, true);
      assert.deepEqual([conflict.type, conflict.label, conflict.amount, conflict.serverAmount], ["entry", "Ivermectin", 2000, 1500]);
      assert.deepEqual(conflict.entry, { kind: "expense", category: "care", day: "2026-12-04", farmCategory: "care", farmDay: "2026-12-04" });
      assert.equal(await reviewConflict(b.database, farmId, false), null, "nobody but the owner is asked about money");
      assert.equal(await (keep ? keepAmount : restoreConflict)(b.database, farmId, conflict), true);
      assert.equal(await (keep ? keepAmount : restoreConflict)(b.database, farmId, conflict), false, "a second press changes nothing");
      assert.deepEqual(await settled(), [`expense care ${keep ? 2000 : 1500} on 2026-12-04 (care #E-1 Ivermectin)`]);
    });
  }

  for (const first of ["the correction", "the removal"]) {
    test(`an entry corrected on one phone and taken back on the other, ${first} first: the second one is asked`, async () => {
      const { farmId, a, b, inStep, settled } = await threePhones();
      const id = await entersIn(a, farmId);
      await inStep(a, b);
      await corrects(a, farmId, id, { amount: 9000 });
      await ok(removeEntry(b.database, farmId, id));
      const [early, late] = first === "the correction" ? [a, b] : [b, a];
      await inStep(early, late);
      assert.deepEqual(
        [await early.waiting(), await late.waiting()],
        [
          { waiting: 0, refused: 0 },
          { waiting: 0, refused: 1 },
        ],
      );
      assert.deepEqual(await asked(late, farmId), first === "the correction" ? ["entry", null, 9000] : ["entry", 9000, null]);
      assert.equal(await keepAmount(late.database, farmId, await reviewConflict(late.database, farmId, true)), true);
      assert.deepEqual(await settled(), first === "the correction" ? [] : ["expense transport 9000 on 2026-12-10 (entry)"]);
    });
  }

  test("taken back on both phones, it is one decision; a note from the other phone goes with a corrected amount", async () => {
    const { farmId, a, b, inStep, settled } = await threePhones();
    const [gone, kept] = [await entersIn(a, farmId), await entersIn(a, farmId)];
    await inStep(a, b);
    // Each at a moment of its own.
    for (const [phone, at] of [
      [a, "2026-12-14T08:00:00.000Z"],
      [b, "2026-12-14T09:00:00.000Z"],
    ]) {
      await ok(removeEntry(phone.database, farmId, gone, at));
    }
    await corrects(a, farmId, kept, { amount: 9000 });
    await corrects(b, farmId, kept, { notes: "By lorry" });
    assert.deepEqual(await settled(), ["expense transport 9000 on 2026-12-10 (entry)"]);
    assert.equal((await readEntry(a.database, farmId, kept)).notes, "By lorry");
  });

  test("an amount and a category from two phones are not put together: they are of one entry", async () => {
    const { farmId, a, b, inStep } = await threePhones();
    const id = await entersIn(a, farmId);
    await inStep(a, b);
    await corrects(a, farmId, id, { amount: 9000 });
    await corrects(b, farmId, id, { category: "wages" });
    await inStep(a, b);
    assert.deepEqual(await b.waiting(), { waiting: 0, refused: 1 });
    const [row] = await serverRows(server, "finance_entries", `farm_id = '${farmId}'`);
    assert.deepEqual([row.amount, row.category], [9000, "transport"]);
    const { amount, serverAmount, entry: said } = await reviewConflict(b.database, farmId, true);
    assert.deepEqual([amount, said.category, serverAmount, said.farmCategory], [12500, "wages", 9000, "transport"], "each version as a whole");
  });

  for (const corrected of [false, true]) {
    test(`a new entry whose answer was lost is there once, corrected on the other phone, and here since: ${corrected}`, async () => {
      const { farmId, a, b, inStep, settled } = await threePhones();
      const id = await entersIn(a, farmId);
      await losesTheReply(a, "finance_entries");
      await inStep(b);
      await corrects(b, farmId, id, { amount: 9000 });
      await inStep(b);
      if (corrected) {
        await corrects(a, farmId, id, { amount: 7000 });
        await inStep(a);
        assert.deepEqual(await asked(a, farmId), ["entry", 7000, 9000], "two people said something else of it: one of them looks");
        await restoreConflict(a.database, farmId, await reviewConflict(a.database, farmId, true));
      }
      assert.deepEqual(await settled(), ["expense transport 9000 on 2026-12-10 (entry)"]);
    });
  }

  test("a new cost whose answer was lost, corrected since on the same phone, is the last one said", async () => {
    const { farmId, dose, a, settled } = await threePhones();
    await saysCost(a, farmId, dose, 1500);
    await losesTheReply(a, "finance_entries");
    await saysCost(a, farmId, dose, 1700);
    await losesTheReply(a, "finance_entries");
    await saysCost(a, farmId, dose, 1800);
    assert.deepEqual(await settled(), ["expense care 1800 on 2026-12-04 (care #E-1 Ivermectin)"]);
  });

  test("a cost waits as long as the farm has not taken what was paid for, and is refused with nothing", async () => {
    const { farmId, owner, a, settled } = await threePhones();
    // The tag was taken in the meantime: the farm refuses the animal, and her treatment with her.
    await addSheep(server, owner, farmId, { tag_number: "L-1" });
    const [lamb, dose] = [randomUUID(), randomUUID()];
    const by = { farmId, userId: owner };
    await ok(createSheep(a.database, { ...by, id: lamb, tag: "l-1", sex: "female" }));
    const care = { ...by, id: dose, sheepId: lamb, kind: "treatment", title: "Care", day: "2026-12-05", nextDueOn: null, withdrawalUntil: null, notes: null };
    await ok(recordHealth(a.database, { ...care, cost: { amount: 800 } }));
    await entersIn(a, farmId, { sheepId: lamb });
    for (let run = 0; run < 2; run += 1) assert.deepEqual(await a.sync(), { ok: true });
    assert.deepEqual(await a.waiting(), { waiting: 2, refused: 2 }, "the animal and her treatment are refused, what they cost waits");
    const opened = await readSheepEntry(a.database, farmId, lamb);
    await ok(correctSheep(a.database, farmId, lamb, { ...opened, tag: "L-2", opened }));
    assert.deepEqual(await settled(), ["expense transport 12500 on 2026-12-10 (entry #L-2)", "expense care 800 on 2026-12-05 (care #L-2 Care)"]);
  });

  test("the animal given up instead: what was typed for it is the farm's, and nothing waits any more", async () => {
    const { farmId, owner, a, settled } = await threePhones();
    await addSheep(server, owner, farmId, { tag_number: "L-1" });
    const [lamb, dose] = [randomUUID(), randomUUID()];
    const by = { farmId, userId: owner };
    await ok(createSheep(a.database, { ...by, id: lamb, tag: "l-1", sex: "female" }));
    const care = { ...by, id: dose, sheepId: lamb, kind: "treatment", title: "Care", day: "2026-12-05", nextDueOn: null, withdrawalUntil: null, notes: null };
    await ok(recordHealth(a.database, { ...care, cost: { amount: 800 } }));
    await entersIn(a, farmId, { sheepId: lamb });
    assert.deepEqual(await a.sync(), { ok: true });
    assert.equal(await undoSheepChange(a.database, lamb), true);
    assert.deepEqual(await settled(), ["expense transport 12500 on 2026-12-10 (entry)"]);
  });

  test("the event of a tick has no cost before the farm has answered: another one can take its place", async () => {
    const { farmId, owner, ewe, ram, a, settled } = await threePhones();
    const task = await addTask(server, owner, farmId, {
      kind: "health",
      title: "Deworm",
      health_kind: "deworming",
      health_title: "Albendazole",
      due_on: today,
    });
    const item = await addTaskAnimal(server, owner, farmId, task, ewe);
    await addTaskAnimal(server, owner, farmId, task, ram);
    assert.deepEqual(await a.sync(), { ok: true });
    await ok(tickAnimals(a.database, { farmId, userId: owner, taskId: task, rowIds: [item], today, newId: randomUUID }));
    const { healthRecordId } = (await readTaskEntry(a.database, farmId, task)).list.find((one) => one.id === item);
    assert.deepEqual(await readHealthCost(a.database, healthRecordId), { cost: null, waits: true });
    await saysCost(a, farmId, healthRecordId, 700);
    assert.deepEqual(await readHealthCost(a.database, healthRecordId), { cost: null, waits: true }, "nothing is written that would be lost");
    assert.deepEqual(await a.sync(), { ok: true });
    assert.deepEqual(await readHealthCost(a.database, healthRecordId), { cost: null, waits: false });
    await saysCost(a, farmId, healthRecordId, 700);
    assert.deepEqual(await settled(), ["expense care 700 on 2026-12-15 (care #E-1 Albendazole)"]);
  });

  for (const first of ["the payment", "the corrected day"]) {
    test(`a payment on one phone and the day of the sale corrected on the other, ${first} first: the debt is the same everywhere`, async () => {
      const { farmId, ram, a, b, inStep, settled } = await threePhones();
      await ok(sells(a, farmId, ram, { terms: { received: 50000, buyer: "Ousmane" } }));
      await inStep(a, b);
      await ok(pays(b, farmId, 20000));
      await ok(sells(a, farmId, ram, { day: "2026-12-11" }));
      await inStep(...(first === "the payment" ? [b, a] : [a, b]));
      assert.deepEqual(await settled(), [
        "income animals 20000 on 2026-12-12 (payment #R-1 Ousmane)",
        "income animals 50000 on 2026-12-11 (sold #R-1 Ousmane)",
      ]);
      for (const phone of [a, b]) {
        const sale = await theSale(phone, farmId);
        assert.deepEqual([sale.owed, sale.payments.length], [10000, 1]);
        assert.deepEqual(await readMissing(phone.database, farmId, periodOfMonth("2026-01")), []);
      }
    });
  }

  for (const lost of ["sheep", "sheep_prices", "finance_entries"]) {
    test(`a sale and its payment, with the answer to ${lost} lost, are there once`, async () => {
      const { farmId, ram, a, b, settled } = await threePhones();
      await ok(sells(a, farmId, ram, { terms: { received: 50000, buyer: null } }));
      await ok(pays(a, farmId, 20000));
      await losesTheReply(a, lost);
      await settled();
      assert.deepEqual([(await theSale(a, farmId)).owed, (await theSale(b, farmId)).owed], [10000, 10000]);
    });
  }

  for (const keep of [true, false]) {
    test(`two phones say otherwise who paid what of one sale: the second one is asked, and ${keep ? "keeps theirs" : "takes the farm's"}`, async () => {
      const { farmId, ram, a, b, w, inStep, settled } = await threePhones();
      await ok(recordLeaving(w.database, farmId, ram, { kind: "sold", day: "2026-12-10" }));
      await inStep(w, a, b);
      await ok(sells(a, farmId, ram, { terms: { received: 50000, buyer: "Ousmane" } }));
      await ok(sells(b, farmId, ram, { terms: { received: 60000, buyer: "Ousmane" } }));
      await inStep(a, b);
      const conflict = await reviewConflict(b.database, farmId, true);
      assert.deepEqual([conflict.type, conflict.amount, conflict.serverAmount], ["price", 80000, 80000]);
      assert.deepEqual([conflict.received, conflict.serverReceived], [60000, 50000]);
      assert.equal(await (keep ? keepAmount : restoreConflict)(b.database, farmId, conflict), true);
      assert.deepEqual(await settled(), [`income animals ${keep ? 60000 : 50000} on 2026-12-10 (sold #R-1 Ousmane)`]);
      assert.equal((await theSale(a, farmId)).owed, keep ? 20000 : 30000);
    });
  }

  test("two phones say another day to pay the rest by: both days are there to compare, and the one that is chosen is on every phone", async () => {
    const { farmId, ram, a, b, w, inStep, settled } = await threePhones();
    await ok(recordLeaving(w.database, farmId, ram, { kind: "sold", day: "2026-12-10" }));
    await inStep(w, a, b);
    const terms = { received: 50000, buyer: "Ousmane" };
    await ok(sells(a, farmId, ram, { terms: { ...terms, due: "2027-01-15" } }));
    await ok(sells(b, farmId, ram, { terms }));
    await inStep(a, b);
    const conflict = await reviewConflict(b.database, farmId, true);
    assert.deepEqual([conflict.received, conflict.serverReceived, conflict.due, conflict.serverDue], [50000, 50000, null, "2027-01-15"]);
    assert.equal(await restoreConflict(b.database, farmId, conflict), true);
    await settled();
    assert.deepEqual([(await theSale(a, farmId)).due, (await theSale(b, farmId)).due], ["2027-01-15", "2027-01-15"]);
    assert.equal((await readMoney(w.database, farmId, december)).length, 0, "the worker's phone has none of it");
    assert.equal(await w.database.first("select 1 as found from sheep_prices"), null);
  });

  test("who owes for a sale that was replaced by another one is only a proposal: given up, it leaves the farm's sale and what the animal cost", async () => {
    const { farmId, ram, a, b, w, inStep, settled } = await threePhones();
    await ok(recordLeaving(w.database, farmId, ram, { kind: "sold", day: "2026-12-10" }));
    await inStep(w, a, b);
    const opened = await readSheepEntry(a.database, farmId, ram);
    await ok(correctSheep(a.database, farmId, ram, { ...opened, purchaseDay: "2026-12-02", purchasePrice: 35000, opened }));
    await ok(sells(a, farmId, ram, { terms: { received: 50000, buyer: "Ousmane" } }));
    await ok(putBackInFlock(b.database, farmId, ram, { clearSalePrice: true }));
    await ok(sells(b, farmId, ram, { day: "2026-12-11", salePrice: 70000, terms: { received: 20000, buyer: "Fatou" } }));
    await inStep(b, a);
    const conflict = await reviewConflict(a.database, farmId, true);
    assert.deepEqual([conflict.type, conflict.saleChanged, conflict.amount, conflict.serverAmount], ["price", 1, 80000, 70000]);
    assert.equal(await keepAmount(a.database, farmId, conflict), false, "an amount never goes to another sale");
    assert.deepEqual(
      (await readMoney(a.database, farmId, december)).filter((line) => line.kind === "income").map(inWords),
      ["income animals 20000 on 2026-12-11 (sold #R-1 Fatou)"],
      "meanwhile the farm's sale counts",
    );
    assert.equal(await restoreConflict(a.database, farmId, conflict), true);
    assert.equal((await theSale(a, farmId)).owed, 50000, "at once, before the next sync");
    assert.deepEqual(await settled(), ["income animals 20000 on 2026-12-11 (sold #R-1 Fatou)", "expense animals 35000 on 2026-12-02 (bought #R-1)"]);
    assert.equal((await theSale(a, farmId)).owed, 50000);
  });

  test("what an animal cost, noted after its sale was taken back, brings nothing of that sale back", async () => {
    const { farmId, ram, a, w, inStep, settled } = await threePhones();
    await ok(sells(a, farmId, ram, { terms: { received: 50000, buyer: "Ousmane" } }));
    await inStep(a, w);
    await ok(putBackInFlock(w.database, farmId, ram, { clearSalePrice: false }));
    await inStep(w, a);
    const opened = await readSheepEntry(a.database, farmId, ram);
    await ok(correctSheep(a.database, farmId, ram, { ...opened, purchaseDay: "2026-12-02", purchasePrice: 35000, opened }));
    assert.deepEqual(await settled(), ["expense animals 35000 on 2026-12-02 (bought #R-1)"]);
    const [row] = await serverRows(server, "sheep_prices", `farm_id = '${farmId}'`);
    assert.deepEqual([row.purchase_price, row.sale_price, row.sale_id, row.sale_terms, row.deleted_at], [35000, null, null, null, null]);
  });

  test("the same animal sold on two phones, on two days: the sale that is given up takes its terms with it", async () => {
    const { farmId, ram, a, b, inStep, settled } = await threePhones();
    await ok(sells(b, farmId, ram, { salePrice: 70000, terms: { received: 20000, buyer: "Fatou" } }));
    await ok(sells(a, farmId, ram, { day: "2026-12-11", terms: { received: 50000, buyer: "Ousmane" } }));
    await inStep(b, a);
    assert.ok((await a.waiting()).refused > 0);
    assert.equal(await undoSheepChange(a.database, ram), true);
    assert.deepEqual(await settled(), ["income animals 20000 on 2026-12-10 (sold #R-1 Fatou)"]);
    assert.equal((await theSale(a, farmId)).owed, 50000);
  });

  test("paid whole on one phone and a part on the other, at the same price: the owner sees both", async () => {
    const { farmId, ram, a, b, w, inStep } = await threePhones();
    await ok(recordLeaving(w.database, farmId, ram, { kind: "sold", day: "2026-12-10" }));
    await inStep(w, a, b);
    await ok(sells(a, farmId, ram, { terms: { received: 50000, buyer: null } }));
    await ok(sells(b, farmId, ram, { terms: null }));
    await inStep(a, b);
    const conflict = await reviewConflict(b.database, farmId, true);
    assert.deepEqual([conflict.amount, conflict.received, conflict.serverAmount, conflict.serverReceived], [80000, null, 80000, 50000]);
  });

  test("what an animal cost, from one phone, and who owes for it, from the other, both stand", async () => {
    const { farmId, ewe, a, b, inStep, settled } = await threePhones();
    await ok(sells(a, farmId, ewe, { terms: { received: 50000, buyer: "Ousmane" } }));
    const opened = await readSheepEntry(b.database, farmId, ewe);
    await ok(correctSheep(b.database, farmId, ewe, { ...opened, purchasePrice: 35000, opened }));
    await inStep(b, a);
    assert.deepEqual(await settled(), ["income animals 50000 on 2026-12-10 (sold #E-1 Ousmane)", "expense animals 35000 on 2026-12-01 (bought #E-1)"]);
  });

  for (const again of [false, true]) {
    test(`a price corrected on a phone that has not read who owes yet leaves that on the farm, corrected again on its way: ${again}`, async () => {
      const { farmId, ram, a, b, inStep, settled } = await threePhones();
      await ok(sells(a, farmId, ram, { terms: { received: 50000, buyer: "Ousmane" } }));
      await inStep(a, b);
      // As the version of the app before this one read the row.
      await b.database.run("update sheep_prices set sale_terms = null");
      await ok(sells(b, farmId, ram, { salePrice: 85000 }));
      await b.sync(async (request) => {
        const answer = await b.send(request);
        if (again && request.table === "sheep_prices") await ok(sells(b, farmId, ram, { salePrice: 90000 }));
        return answer;
      });
      await settled();
      for (const phone of [a, b]) {
        const sale = await theSale(phone, farmId);
        assert.deepEqual([sale.price, sale.owed, sale.buyer], again ? [90000, 40000, "Ousmane"] : [85000, 35000, "Ousmane"]);
      }
    });
  }

  test("a worker takes the sale back while the owner notes a payment: the payment waits for the owner's word", async () => {
    const { farmId, ram, a, b, w, inStep, settled } = await threePhones();
    await ok(sells(a, farmId, ram, { terms: { received: 50000, buyer: "Ousmane" } }));
    await inStep(a, b, w);
    await ok(putBackInFlock(w.database, farmId, ram, { clearSalePrice: false }));
    await ok(pays(b, farmId, 20000));
    await inStep(w, b, a);
    assert.deepEqual(await settled(), []);
    const [missing, ...others] = await readMissing(a.database, farmId, december);
    assert.deepEqual([missing.type, missing.sheep.tag, missing.payment.amount, others.length], ["payment", "R-1", 20000, 1]);
    await ok(settlePayment(a.database, farmId, missing.payment.id, { termsId: null }));
    assert.deepEqual(await settled(), ["income other 20000 on 2026-12-12 (entry #R-1)"]);
  });

  test("one payment noted on both phones counts twice, and the owner is told", async () => {
    const { farmId, ram, a, b, inStep, settled } = await threePhones();
    await ok(sells(a, farmId, ram, { terms: { received: 50000, buyer: "Ousmane" } }));
    await inStep(a, b);
    for (const phone of [a, b]) await ok(pays(phone, farmId, 30000));
    await settled();
    const missing = (await readMissing(a.database, farmId, december)).find((one) => one.type === "overpaid");
    assert.deepEqual([missing.sheep.tag, missing.amount], ["R-1", 30000]);
    const [, twice] = (await theSale(a, farmId)).payments;
    await ok(removeEntry(a.database, farmId, twice.id));
    await settled();
    assert.equal((await theSale(b, farmId)).owed, 0);
  });

  test("the owner of one farm sends no amount for another where they work", async () => {
    const { farmId, dose, w } = await threePhones();
    // A row that no screen writes, as a fault of the app would.
    const row = { id: dose, farm_id: farmId, kind: "expense", category: "care", amount: 5, health_record_id: dose, created_at: noon };
    await w.database.inOneTransaction((transaction) => addRow(transaction, "finance_entries", row));
    const requests = [];
    await w.sync((request) => {
      requests.push(request.table);
      return w.send(request);
    });
    assert.deepEqual(requests, [], "it never leaves the phone");
    assert.deepEqual(await phoneRows(w.database, "finance_entries"), [], "and does not stay there");
  });
});
