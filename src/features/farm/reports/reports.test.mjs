// Checks the reports of a farm on a real SQLite (Node's own): that they say what
// the screens say, day by day and to the franc, that the flock and the page of
// one sheep name no price on the owner's phone either, and that every file can
// be read back, in both languages. Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";

import { createInstance } from "i18next";

import { claimFor } from "../../../lib/db/account.ts";
import { dayAfter } from "../../../lib/calendar-date.ts";
import { pageOf } from "../../../lib/files/page.ts";
import { assertWellFormed, sheetsIn, tablesOf, wordsOf } from "../../../lib/files/testing/read-files.mjs";
import { workbookOf } from "../../../lib/files/workbook.ts";
import { formatCalendarDay, formatMoney } from "../../../lib/i18n/format.ts";
import { en } from "../../../lib/i18n/locales/en.ts";
import { fr } from "../../../lib/i18n/locales/fr.ts";
import { countWaiting } from "../../../lib/sync/local-changes.ts";
import { syncAccount } from "../../../lib/sync/sync.ts";
import { addSheep, changesFor, createFarm, newServer, openPhone, pagesFor } from "../../../lib/sync/testing/phone-and-server.mjs";
import { createSheep, readFlock } from "../../sheep/sheep-records.ts";
import { correctEntry, createEntry, daysOf, monthOf, readMissing, readMoney, readSales, totalsOf } from "../finance/finance-records.ts";
import { flockExcel, flockPdf, happenedIn, hasFlock } from "./flock-report.ts";
import { hasMoney, moneyExcel, moneyPdf } from "./money-report.ts";
import { daysAhead, isSameReport, readFlockReport, readMoneyReport, readSheepReport } from "./report-records.ts";
import { wordsIn } from "./report-words.ts";
import { sheepPdf } from "./sheep-report.ts";

const awa = "aaaaaaaa-0000-4000-8000-000000000001";
const moussa = "bbbbbbbb-0000-4000-8000-000000000002";
const baobab = "11111111-0000-4000-8000-00000000000a";
const niayes = "22222222-0000-4000-8000-00000000000b";
const noon = "2026-12-13T12:00:00.000Z";
const today = "2026-12-26";
const at = new Date(2026, 11, 26, 16, 47);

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
const insert = async (database, table, values) => {
  const row = { farm_id: baobab, created_at: noon, updated_at: noon, ...values };
  const columns = Object.keys(row);
  await database.run(`insert into ${table} (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`, Object.values(row));
  return row.id ?? row.sheep_id;
};
const sheep = (database, tag, values = {}) => insert(database, "sheep", { id: nextId(), tag_number: tag, sex: "female", status: "alive", ...values });
const weighed = (database, sheepId, kilograms, day) =>
  insert(database, "sheep_weight_records", { id: nextId(), sheep_id: sheepId, weight_kg: kilograms, measured_on: day });
const care = (database, sheepId, kind, title, day, values = {}) =>
  insert(database, "sheep_health_records", { id: nextId(), sheep_id: sheepId, kind, title, recorded_on: day, ...values });
const mating = (database, eweId, values) =>
  insert(database, "sheep_matings", {
    id: nextId(),
    ewe_id: eweId,
    mated_on: "2026-08-01",
    expected_lambing_on: "2026-12-29",
    status: "mated",
    stillborn_count: 0,
    ...values,
  });
const entry = (database, values) =>
  insert(database, "finance_entries", { id: nextId(), kind: "expense", category: "other", amount: 1000, entered_on: "2026-12-10", ...values });
// An animal that was sold, with its price and, when not everything was paid, what was received and who owes the rest.
const soldSheep = async (database, tag, day, price, terms = null, values = {}) => {
  const sale = nextId();
  const id = await sheep(database, tag, { sex: "male", status: "sold", sale_date: day, sale_id: sale, ...values });
  const termsId = terms ? nextId() : null;
  await insert(database, "sheep_prices", {
    sheep_id: id,
    sale_price: price,
    sale_id: sale,
    sale_terms: terms && JSON.stringify({ id: termsId, sale, ...terms }),
  });
  return { id, termsId };
};
const task = async (database, values, sheepIds = []) => {
  const id = await insert(database, "farm_tasks", { id: nextId(), title: "Care", kind: "health", species: "sheep", due_on: today, ...values });
  const rows = [];
  for (const sheepId of sheepIds) {
    rows.push(await insert(database, "farm_task_animals", { id: nextId(), task_id: id, sheep_id: sheepId }));
  }
  return { id, rows };
};

async function wordsOfLanguage(language) {
  const i18n = createInstance();
  await i18n.init({ resources: { en, fr }, lng: language, fallbackLng: "fr", defaultNS: "common", interpolation: { escapeValue: false } });
  return wordsIn(i18n);
}
const inEnglish = await wordsOfLanguage("en");
const inFrench = await wordsOfLanguage("fr");
const about = (words = inEnglish, more = {}) => ({ farm: "Baobab Farm", at, heard: null, words, ...more });
const pageFrom = ({ title, body }, { language }) => pageOf({ language, title, body, hasMargins: true });
const bodyOf = (page) => page.replace(/<head>[\s\S]*<\/head>/, "");
const spaced = (text) => text.replace(/\s+/g, " ");
const named = (animals) => animals.map((animal) => animal.tag);

describe("the money report", () => {
  test("a month has its lines from the first day on, its totals, its debts and what is missing", async () => {
    const database = await phoneWithFarm();
    await entry(database, { category: "wages", amount: 60000, entered_on: "2026-12-05", notes: "Moussa" });
    await entry(database, { kind: "income", category: "milk", amount: 18000, entered_on: "2026-12-01", species: "sheep" });
    await entry(database, { category: "rent", amount: 45000, entered_on: "2026-12-31" });
    await entry(database, { category: "rent", amount: 777, entered_on: "2027-01-01" });
    await entry(database, { category: "rent", amount: 888, entered_on: "2026-11-30" });
    const { id, termsId } = await soldSheep(database, "0144", "2026-12-14", 95000, { received: 40000, buyer: "Fatou Ndiaye" });
    await entry(database, {
      kind: "income",
      category: "animals",
      amount: 15000,
      entered_on: "2026-12-20",
      species: "sheep",
      sheep_id: id,
      sale_terms_id: termsId,
    });
    await soldSheep(database, "0145", "2026-12-15", null);
    const report = await readMoneyReport(database, baobab, "2026-12", today);
    assert.deepEqual(
      report.lines.map((line) => [line.day, line.kind, line.category, line.amount]),
      [
        ["2026-12-01", "income", "milk", 18000],
        ["2026-12-05", "expense", "wages", 60000],
        ["2026-12-14", "income", "animals", 40000],
        ["2026-12-20", "income", "animals", 15000],
        ["2026-12-31", "expense", "rent", 45000],
      ],
    );
    assert.deepEqual(report.totals, { income: 73000, expenses: 105000, result: -32000 });
    assert.deepEqual(report.months, []);
    assert.deepEqual(
      report.debts.map((debt) => [debt.buyer, debt.owed]),
      [["Fatou Ndiaye", 40000]],
    );
    assert.deepEqual(
      report.missing.map((one) => [one.type, one.sheep.tag]),
      [["sold", "0145"]],
    );
    assert.equal(report.first, "2026-11");
    assert.equal(hasMoney(report), true);
  });

  test("a year has its months from the first one with money, and they add up to it", async () => {
    const database = await phoneWithFarm();
    await entry(database, { amount: 500, entered_on: "2026-03-31" });
    await entry(database, { kind: "income", category: "milk", amount: 9000, entered_on: "2026-05-01" });
    await entry(database, { amount: 700, entered_on: "2026-12-26" });
    await entry(database, { amount: 100, entered_on: "2027-01-02" });
    const report = await readMoneyReport(database, baobab, "2026", today);
    assert.deepEqual(
      report.months.map((month) => month.month),
      ["2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"],
    );
    assert.deepEqual([report.totals.income, report.totals.expenses], [9000, 1200]);
    assert.equal(
      report.months.reduce((sum, month) => sum + month.result, 0),
      report.totals.result,
    );
    // The year before has nothing, and no month to show.
    const before = await readMoneyReport(database, baobab, "2025", today);
    assert.deepEqual([before.months, before.lines, hasMoney(before)], [[], [], false]);
    // A later year counts from January, also before anything was noted in it.
    await entry(database, { amount: 5, entered_on: "2025-06-01" });
    assert.equal((await readMoneyReport(database, baobab, "2026", today)).months.length, 12);
  });

  test("reaches back to a price that nobody has said, although no money is there: its month and its year name it", async () => {
    const database = await phoneWithFarm();
    await sheep(database, "E-1", { purchase_date: "2025-03-14" });
    for (const period of ["2025-03", "2025"]) {
      const report = await readMoneyReport(database, baobab, period, today);
      assert.deepEqual([report.first, report.lines, hasMoney(report)], ["2025-03", [], true]);
      const words = spaced(wordsOf(pageFrom(moneyPdf(report, about()), inEnglish)));
      assert.ok(words.includes("#E-1 · Bought on Mar 14, 2025. At what price?"), words);
    }
    assert.equal((await readMoneyReport(database, baobab, "2026-12", today)).first, "2025-03", "the arrows of this month lead there");
    // The months of the year begin with it.
    assert.equal((await readMoneyReport(database, baobab, "2025", today)).months[0].month, "2025-03");
  });

  test("what a phone with a wrong clock noted for a month to come is in the year, and in its month", async () => {
    const database = await phoneWithFarm();
    await entry(database, { amount: 500, entered_on: "2026-02-10" });
    await entry(database, { amount: 900, entered_on: "2026-08-10" });
    const report = await readMoneyReport(database, baobab, "2026", "2026-03-05");
    assert.equal(report.totals.expenses, 1400);
    assert.deepEqual([report.months[0].month, report.months.at(-1).month], ["2026-02", "2026-08"]);
    assert.equal(
      report.months.reduce((sum, month) => sum + month.expenses, 0),
      1400,
    );
  });

  test("is of one farm, and a phone without its money has none", async () => {
    const database = await phoneWithFarm();
    await entry(database, { amount: 4321 });
    const other = await readMoneyReport(database, niayes, "2026-12", today);
    assert.deepEqual([other.lines, other.debts, other.missing, hasMoney(other)], [[], [], [], false]);
  });

  test("on paper: the result, the categories, the debts, what is to complete, and every line", async () => {
    const database = await phoneWithFarm();
    await entry(database, { category: "wages", amount: 60000, entered_on: "2026-12-05", notes: 'Moussa <b>& "fils"</b>' });
    await entry(database, { kind: "income", category: "milk", amount: 1500000, entered_on: "2026-12-06", species: "sheep" });
    await soldSheep(database, "0144", "2026-12-14", 95000, { received: 40000, buyer: "Fatou & Cie" }, { name: "Samba" });
    await soldSheep(database, "0145", "2026-12-15", null);
    const report = await readMoneyReport(database, baobab, "2026-12", today);
    const { name, ...content } = moneyPdf(report, about());
    assert.equal(name, "Baobab Farm - Money report - December 2026.pdf");
    const page = pageFrom(content, inEnglish);
    const words = spaced(wordsOf(page));
    for (const said of [
      "Money report December 2026, so far · Whole farm",
      "Made on Dec 26, 2026 at 4:47 PM",
      // What came in less what went out: neither a profit nor a loss, as long as buyers owe and prices are missing.
      "Net cash flow +1,480,000 FCFA",
      "Income 1,540,000 FCFA",
      "Expenses 60,000 FCFA",
      "1 thing is still to complete",
      "As of Dec 26, 2026 · Still owed by buyers All outstanding sales, whatever their date.",
      "Every entry · December 2026",
      "#0145 · Sold on Dec 15. At what price?",
    ]) {
      assert.ok(words.includes(said), `${said}: ${words}`);
    }
    const tables = tablesOf(page);
    assert.deepEqual(tables[0], [
      ["Milk", formatMoney(1500000, "en").replace(/\s/g, " ")],
      ["Sheep sold", formatMoney(40000, "en").replace(/\s/g, " ")],
    ]);
    assert.deepEqual(tables[2], [
      ["Buyer", "Sheep", "Sold on", "Due", "Price (FCFA)", "Received (FCFA)", "Still owed (FCFA)"],
      ["Fatou & Cie", "#0144 · Samba", "Dec 14, 2026", "No due date agreed", "95,000", "40,000", "55,000"],
      ["Total", "55,000"],
    ]);
    assert.deepEqual(tables[3], [
      ["Day", "What", "Details", "Income (FCFA)", "Expenses (FCFA)"],
      ["Dec 5", "Wages", 'Moussa <b>& "fils"</b>', "", "60,000"],
      ["Dec 6", "Milk", "", "1,500,000", ""],
      ["Dec 14", "Sheep sold", "#0144 · Samba · Fatou & Cie", "40,000", ""],
      ["Total", "1,540,000", "60,000"],
    ]);
    assert.equal(/<b>& /.test(bodyOf(page)), false, "what was typed is no part of the page");
  });

  test("on paper, a year has each line under its month", async () => {
    const database = await phoneWithFarm();
    await entry(database, { category: "rent", amount: 45000, entered_on: "2026-10-02" });
    await entry(database, { kind: "income", category: "manure", amount: 25000, entered_on: "2026-12-04" });
    const report = await readMoneyReport(database, baobab, "2026", today);
    const page = pageFrom(moneyPdf(report, about(inFrench)), inFrench);
    assert.match(
      page,
      /<div class="figure danger">\s*<span>Solde de trésorerie<\/span>\s*<strong>\u221220\s000\sFCFA<\/strong>/,
      "more that went out than came in has its sign and its colour",
    );
    const [, , months, lines] = tablesOf(page).map((table) => table.map((row) => row.map(spaced)));
    assert.deepEqual(months, [
      ["Mois", "Recettes (FCFA)", "Dépenses (FCFA)", "Solde de trésorerie (FCFA)"],
      ["Octobre", "0", "45 000", "−45 000"],
      ["Novembre", "0", "0", "0"],
      ["Décembre", "25 000", "0", "+25 000"],
      ["Total", "25 000", "45 000", "−20 000"],
    ]);
    assert.deepEqual(lines, [
      ["Jour", "Quoi", "Détails", "Recettes (FCFA)", "Dépenses (FCFA)"],
      // What a month did not bring in is left blank, and gives its room to the name.
      ["Octobre 2026", "45 000"],
      ["2 oct.", "Loyer et eau", "", "", "45 000"],
      ["Décembre 2026", "25 000", ""],
      ["4 déc.", "Fumier", "", "25 000", ""],
      ["Total", "25 000", "45 000"],
    ]);
  });

  test("as a workbook: a line each, with its category, whom it is for, its buyer and its notes", async () => {
    const database = await phoneWithFarm();
    const ewe = await sheep(database, "0231", { name: "Awa" });
    await entry(database, { category: "transport", amount: 12500, entered_on: "2026-12-05", species: "sheep", sheep_id: ewe, notes: "=SUM(A1)" });
    await entry(database, { category: "wages", amount: 60000, entered_on: "2026-12-06" });
    await entry(database, { kind: "income", category: "milk", amount: 18000, entered_on: "2026-12-07", species: "sheep" });
    await soldSheep(database, "0144", "2026-12-14", 95000, { received: 40000, buyer: "Fatou" });
    const report = await readMoneyReport(database, baobab, "2026-12", today);
    const { name, ...workbook } = moneyExcel(report, about());
    assert.equal(name, "Baobab Farm - Money report - December 2026.xlsx");
    const [summary, entries, debts, ...others] = sheetsIn(workbookOf(workbook));
    assert.deepEqual([summary.name, entries.name, debts.name, others], ["Summary", "Entries", "Still owed as of Dec 26, 2026", []]);
    assert.deepEqual(summary.rows.slice(5, 8), [
      ["Income", 58000],
      ["Expenses", 72500],
      ["Net cash flow", -14500],
    ]);
    const day = (value) => 46357 + Number(value.slice(8)) - 1;
    assert.deepEqual(entries.rows, [
      ["Day", "Income or expense", "Category", "What", "For", "Buyer", "Notes", "Income (FCFA)", "Expenses (FCFA)"],
      [day("2026-12-05"), "Expense", "Transport", "Transport", "#0231 · Awa", null, "=SUM(A1)", null, 12500],
      [day("2026-12-06"), "Expense", "Wages", "Wages", "Whole farm", null, null, null, 60000],
      [day("2026-12-07"), "Income", "Milk", "Milk", "Sheep", null, null, 18000],
      [day("2026-12-14"), "Income", "Sheep sold", "Sheep sold", "#0144", "Fatou", null, 40000],
      ["Total", null, null, null, null, null, null, 58000, 72500],
    ]);
    assert.deepEqual([entries.filter, entries.formulas], ["A1:I5", { H6: "SUBTOTAL(109,H2:H5)", I6: "SUBTOTAL(109,I2:I5)" }]);
    assert.deepEqual(debts.rows, [
      ["Buyer", "Sheep", "Sold on", "Due", "Price (FCFA)", "Received (FCFA)", "Still owed (FCFA)"],
      ["Fatou", "#0144", day("2026-12-14"), "No due date agreed", 95000, 40000, 55000],
      ["Total", null, null, null, null, null, 55000],
    ]);
  });

  test("a sale that is not paid whole: what came in is one thing, what is still owed another, and the later payment is of its own month", async () => {
    const database = await phoneWithFarm();
    const { id, termsId } = await soldSheep(database, "R-1", "2026-12-08", 80000, { received: 20000, buyer: "Ousmane" }, { purchase_date: "2026-12-01" });
    await database.run("update sheep_prices set purchase_price = 35000 where sheep_id = ?", [id]);
    const words = async (period, now = about()) => spaced(wordsOf(pageFrom(moneyPdf(await readMoneyReport(database, baobab, period, today), now), inEnglish)));
    const december = await words("2026-12");
    assert.ok(december.includes("Net cash flow −15,000 FCFA Income 20,000 FCFA Expenses 35,000 FCFA"), december);
    assert.ok(december.includes("As of Dec 26, 2026 · Still owed by buyers"), december);
    assert.ok(december.endsWith("Total 20,000 35,000"), december);
    assert.equal(/profit|loss/i.test(december), false, "neither word is said of money that is not whole");
    // Paid in January: December stays what it was, and nothing is owed any more.
    await entry(database, {
      ...{ kind: "income", category: "animals", amount: 60000, entered_on: "2027-01-10", species: "sheep", sheep_id: id, sale_terms_id: termsId },
    });
    const later = { at: new Date(2027, 0, 12, 9, 0) };
    const [after, january] = [await words("2026-12", about(inEnglish, later)), await words("2027-01", about(inEnglish, later))];
    assert.ok(after.includes("Net cash flow −15,000 FCFA Income 20,000 FCFA Expenses 35,000 FCFA"), after);
    assert.ok(january.includes("Net cash flow +60,000 FCFA Income 60,000 FCFA Expenses 0 FCFA"), january);
    for (const page of [after, january]) {
      assert.equal(page.includes("Still owed by buyers"), false, page);
    }
  });

  test("is of the whole farm, and says so on paper and in the workbook, for a month and for a year", async () => {
    const database = await phoneWithFarm();
    // Of the farm, and of the sheep: under one species alone the first would be missing.
    await entry(database, { kind: "income", category: "other", amount: 100000, entered_on: "2026-12-03" });
    await entry(database, { category: "care", amount: 73000, entered_on: "2026-12-04", species: "sheep" });
    for (const [words, scope, cash] of [
      [inEnglish, "Whole farm", "Net cash flow +27,000 FCFA"],
      [inFrench, "Toute la ferme", "Solde de trésorerie +27 000 FCFA"],
    ]) {
      for (const period of ["2026-12", "2026"]) {
        const report = await readMoneyReport(database, baobab, period, today);
        assert.equal(report.totals.result, 27000);
        const page = spaced(wordsOf(pageFrom(moneyPdf(report, about(words)), words)));
        assert.match(page, new RegExp(`^Baobab Farm .{0,60}(so far|à ce jour) · ${scope} `));
        assert.ok(page.includes(cash), page);
        const [summary] = sheetsIn(workbookOf(moneyExcel(report, about(words))));
        assert.ok(
          summary.rows.slice(0, 4).some(([cell]) => cell && spaced(cell).endsWith(`· ${scope}`)),
          JSON.stringify(summary.rows.slice(0, 4)),
        );
      }
    }
  });

  test("a month before a sale, and one with nothing: what came later is none of theirs, and what is owed today says its day", async () => {
    const database = await phoneWithFarm();
    await entry(database, { category: "rent", amount: 45000, entered_on: "2026-09-10" });
    await soldSheep(database, "R-1", "2026-12-08", 80000, { received: 20000, buyer: "Ousmane" });
    for (const [period, spent] of [
      ["2026-09", 45000],
      ["2026-10", 0],
    ]) {
      const report = await readMoneyReport(database, baobab, period, today);
      assert.deepEqual(report.totals, { income: 0, expenses: spent, result: 0 - spent }, period);
      assert.deepEqual(
        report.debts.map((debt) => debt.owed),
        [60000],
      );
      const page = spaced(wordsOf(pageFrom(moneyPdf(report, about()), inEnglish)));
      const [ofThePeriod, ofToday] = page.split("As of Dec 26, 2026 · Still owed by buyers All outstanding sales, whatever their date.");
      assert.equal(/Ousmane|80,000|20,000|60,000/.test(ofThePeriod), false, ofThePeriod);
      assert.match(ofToday, /Ousmane #R-1 Dec 8, 2026 No due date agreed 80,000 20,000 60,000 Total 60,000/);
      const [summary, entries, debts] = sheetsIn(workbookOf(moneyExcel(report, about())));
      const heading = summary.rows.findIndex(([cell]) => cell && spaced(cell) === "As of Dec 26, 2026");
      assert.deepEqual(
        summary.rows.slice(heading).map((row) => row.slice(0, 2)),
        [["As of Dec 26, 2026", "Amount (FCFA)"], ["Still owed to you", 60000], ["All outstanding sales, whatever their date."]],
      );
      assert.equal(summary.rows.slice(0, heading).flat().includes(60000), false, "nothing of today stands among the amounts of the period");
      assert.equal(entries.rows.length, spent > 0 ? 3 : 1);
      assert.deepEqual([spaced(debts.name), debts.rows[1][0]], ["Still owed as of Dec 26, 2026", "Ousmane"]);
    }
  });

  test("says what the page of the money says, whatever the farm noted", async () => {
    let seed = 11;
    const random = (most) => {
      seed = (seed * 48271) % 2147483647;
      return seed % most;
    };
    for (let round = 0; round < 12; round += 1) {
      const database = await phoneWithFarm();
      const day = () => dayAfter("2026-12-26", -random(420));
      for (let index = 0; index < 60; index += 1) {
        const kind = random(3) === 0 ? "income" : "expense";
        await entry(database, {
          kind,
          category: kind === "income" ? "milk" : "feed",
          amount: 1 + random(90000),
          entered_on: day(),
          ...(random(9) === 0 ? { deleted_at: noon } : {}),
        });
      }
      for (let index = 0; index < 10; index += 1) {
        const price = random(4) === 0 ? null : 50000 + random(90000);
        await soldSheep(
          database,
          `S-${index}`,
          day(),
          price,
          price !== null && random(2) ? { received: random(price), buyer: ["Awa", "awa ", null][random(3)] } : null,
          { purchase_date: random(2) ? day() : null },
        );
      }
      for (const period of ["2026-12", "2026-07", "2026", "2025"]) {
        const report = await readMoneyReport(database, baobab, period, today);
        const lines = await readMoney(database, baobab, daysOf(period));
        assert.deepEqual([...report.lines].reverse(), lines);
        assert.deepEqual(report.totals, totalsOf(lines));
        assert.deepEqual(report.missing, await readMissing(database, baobab, daysOf(period)));
        const { sales } = await readSales(database, baobab);
        const owed = sales.reduce((sum, sale) => sum + Math.max(sale.owed, 0), 0);
        const { name: _name, ...workbook } = moneyExcel(report, about(round % 2 ? inFrench : inEnglish));
        const sheets = sheetsIn(workbookOf(workbook));
        if (lines.length > 0) {
          assert.deepEqual(sheets[1].rows.at(-1).slice(7), [report.totals.income, report.totals.expenses]);
          const sums = [7, 8].map((column) => sheets[1].rows.slice(1, -1).reduce((sum, row) => sum + (row[column] ?? 0), 0));
          assert.deepEqual(sums, [report.totals.income, report.totals.expenses]);
        }
        if (owed > 0) {
          assert.equal(sheets[2].rows.at(-1).at(-1), owed);
        }
        assertWellFormed(bodyOf(pageFrom(moneyPdf(report, about()), inEnglish)).replace(/<(col|br)( [^>]*)? ?\/>/g, ""));
      }
    }
  });
});

describe("the flock report", () => {
  test("has every animal that is alive as it is today, by its tag number", async () => {
    const database = await phoneWithFarm();
    const ten = await sheep(database, "10", { name: "Awa", breed: "Ladoum", birth_date: "2024-09-12" });
    const nine = await sheep(database, "9", { sex: "male", birth_date: "2026-10-01" });
    const lambing = await sheep(database, "2", {});
    await soldSheep(database, "1", "2026-12-01", 50000);
    await sheep(database, "3", { status: "dead", death_date: "2026-01-01" });
    await sheep(database, "4", { deleted_at: noon });
    await sheep(database, "5", { farm_id: niayes });
    await weighed(database, ten, 50, "2026-11-01");
    await weighed(database, ten, 54.5, "2026-12-09");
    await weighed(database, ten, 40, "2026-02-01");
    await weighed(database, nine, 12, "2026-12-01");
    await mating(database, lambing, { expected_lambing_on: "2027-01-12", status: "pregnant" });
    await mating(database, ten, { status: "failed" });
    await care(database, nine, "treatment", "Oxytetracycline", "2026-12-20", { withdrawal_until: "2027-01-05" });
    await care(database, ten, "treatment", "Oxytetracycline", "2026-12-01", { withdrawal_until: "2026-12-25" });
    const report = await readFlockReport(database, baobab, "2026-12", today);
    assert.deepEqual(report.flock, [
      { id: lambing, tag: "2", name: null, sex: "female", birthDay: null, breed: null, weight: null, lambing: "2027-01-12", carrying: "confirmed", hold: null },
      {
        id: nine,
        tag: "9",
        name: null,
        sex: "male",
        birthDay: "2026-10-01",
        breed: null,
        weight: { kilograms: 12, day: "2026-12-01" },
        lambing: null,
        carrying: null,
        hold: { until: "2027-01-05", toCheck: false },
      },
      {
        id: ten,
        tag: "10",
        name: "Awa",
        sex: "female",
        birthDay: "2024-09-12",
        breed: "Ladoum",
        weight: { kilograms: 54.5, day: "2026-12-09" },
        lambing: null,
        carrying: null,
        hold: null,
      },
    ]);
    assert.deepEqual(
      ["all", "ewes", "rams", "lambs", "pregnant", "mated"].map((group) => report.counts[group]),
      [3, 2, 0, 1, 1, 0],
    );
    // The last weight is the one the list of the animals shows.
    const listed = new Map((await readFlock(database, baobab)).map((animal) => [animal.id, animal.lastWeightKg]));
    assert.deepEqual(
      report.flock.map((animal) => animal.weight?.kilograms ?? null),
      report.flock.map((animal) => listed.get(animal.id)),
    );
  });

  test("the last day until which an animal is held back still holds it back", async () => {
    const database = await phoneWithFarm();
    const ewe = await sheep(database, "1");
    await care(database, ewe, "treatment", "Oxytetracycline", "2026-12-20", { withdrawal_until: today });
    assert.deepEqual((await readFlockReport(database, baobab, "2026-12", today)).flock[0].hold, { until: today, toCheck: false });
    assert.equal((await readFlockReport(database, baobab, "2026-12", dayAfter(today, 1))).flock[0].hold, null);
  });

  test("an animal whose dates are disputed is held back, also once both days are over", async () => {
    const database = await phoneWithFarm();
    const ewe = await sheep(database, "1", { name: "Awa" });
    const review = JSON.stringify({ id: nextId(), wasDue: null, nowDue: null, wasUntil: "2026-12-10", nowUntil: "2026-12-12" });
    await care(database, ewe, "treatment", "Oxytetracycline", "2026-12-02", { withdrawal_until: "2026-12-12", plan_review: review });
    // The same was given to others on that day, and nobody disputes theirs.
    for (const tag of ["2", "3"]) {
      await care(database, await sheep(database, tag), "treatment", "Oxytetracycline", "2026-12-02", { withdrawal_until: "2026-12-12" });
    }
    const report = await readFlockReport(database, baobab, "2026-12", today);
    assert.deepEqual(
      report.flock.map((animal) => animal.hold),
      [{ until: null, toCheck: true }, null, null],
    );
    assert.deepEqual(
      report.care.map((line) => line.toCheck),
      [true, false, false],
    );
    const page = pageFrom(flockPdf(report, about()), inEnglish);
    assert.ok(tablesOf(page).at(-1)[1].includes("to check"), JSON.stringify(tablesOf(page).at(-1)));
    assert.deepEqual(tablesOf(page)[0].slice(1), [
      ["Dec 2", "Treatment · Oxytetracycline (to check)", "#1 · Awa"],
      ["Dec 2", "Treatment · Oxytetracycline", "2 sheep: #2, #3"],
    ]);
    const [, flock] = sheetsIn(workbookOf(flockExcel(report, about())));
    assert.equal(flock.rows[1][11], "Yes");
  });

  test("what happened in a month, from its first day to its last", async () => {
    const database = await phoneWithFarm();
    const sire = await sheep(database, "R", { sex: "male", name: "Samba", birth_date: "2023-01-01" });
    const dam = await sheep(database, "E", { birth_date: "2022-12-31" });
    await sheep(database, "first", { birth_date: "2026-12-01", dam_id: dam, sire_id: sire });
    await sheep(database, "last", { sex: "male", birth_date: "2026-12-31", dam_id: dam });
    await sheep(database, "before", { birth_date: "2026-11-30", dam_id: dam });
    await sheep(database, "after", { birth_date: "2027-01-01", dam_id: dam });
    await sheep(database, "bought", { birth_date: "2026-12-02", purchase_date: "2026-12-16" });
    await sheep(database, "dead lamb", { status: "dead", birth_date: "2026-12-03", death_date: "2026-12-04" });
    // A month older by today: its age is the one it had when it was sold.
    await soldSheep(database, "sold", "2026-12-12", 50000, null, { birth_date: "2025-01-20" });
    await sheep(database, "mistake", { birth_date: "2026-12-05", deleted_at: noon });
    await sheep(database, "elsewhere", { birth_date: "2026-12-05", farm_id: niayes });
    await mating(database, dam, { status: "lambed", lambed_on: "2026-12-01", stillborn_count: 1 });
    await mating(database, dam, { status: "lambed", lambed_on: "2026-11-30", stillborn_count: 4 });
    await mating(database, dam, { status: "lambed", lambed_on: "2026-12-31", stillborn_count: 2 });
    await mating(database, dam, { status: "lambed", lambed_on: "2026-12-10", stillborn_count: 7, deleted_at: noon });
    // Taken back on this phone, which the server refused: it waits for someone, and is no birth meanwhile.
    await mating(database, dam, { status: "lambed", lambed_on: "2026-12-10", stillborn_count: 9, deleted_at: noon, local_state: "refused" });
    const report = await readFlockReport(database, baobab, "2026-12", today);
    assert.deepEqual(
      report.events.map((event) => [event.day, event.what, event.sheep.tag, event.dam?.tag ?? null, event.sire?.tag ?? null]),
      [
        ["2026-12-01", "born", "first", "E", "R"],
        ["2026-12-03", "born", "dead lamb", null, null],
        ["2026-12-04", "dead", "dead lamb", null, null],
        ["2026-12-12", "sold", "sold", null, null],
        ["2026-12-16", "bought", "bought", null, null],
        ["2026-12-31", "born", "last", "E", null],
      ],
    );
    assert.equal(report.stillborn, 3);
    assert.deepEqual(
      happenedIn(report, inEnglish).map(({ label, count }) => `${label} ${count}`),
      ["Births 3", "Born dead 3", "Purchases 1", "Sales 1", "Deaths 1", "Care given 0"],
    );
    assert.equal(report.first, "2022-12");
    const table = tablesOf(pageFrom(flockPdf(report, about()), inEnglish))[0];
    assert.deepEqual(table[1], ["Dec 1", "Birth", "#first", "Ewe lamb · Dam #E · Sire #R · Samba"]);
    assert.deepEqual(table[4], ["Dec 12", "Sale", "#sold", "Ram · 1 y 10 m"]);
  });

  test("a month before a birth and a sale, and one with nothing: the flock is that of today and says so, and nothing later is theirs", async () => {
    const database = await phoneWithFarm();
    const ewe = await sheep(database, "E", { birth_date: "2022-05-01" });
    await sheep(database, "N", { birth_date: "2026-12-02", dam_id: ewe });
    await soldSheep(database, "S", "2026-12-12", 50000, null, { birth_date: "2025-01-20" });
    await care(database, ewe, "vaccination", "Sheep pox", "2026-01-15", { next_due_on: "2027-01-15" });
    for (const [month, happened, title] of [
      ["2025-01", ["Births 1", "Purchases 0", "Sales 0", "Deaths 0", "Care given 0"], "January 2025"],
      ["2026-10", ["Births 0", "Purchases 0", "Sales 0", "Deaths 0", "Care given 0"], "October 2026"],
    ]) {
      const report = await readFlockReport(database, baobab, month, today);
      assert.deepEqual(
        happenedIn(report, inEnglish).map(({ label, count }) => `${label} ${count}`),
        happened,
      );
      const page = spaced(wordsOf(pageFrom(flockPdf(report, about()), inEnglish)));
      // The page: what stands as of today, then what happened in the month, and what is due from today on.
      const parts = ["As of Dec 26, 2026 In the flock 2", `What happened · ${title} ${happened.join(" ")}`, `Care given · ${title} No care noted.`];
      let from = 0;
      for (const part of [...parts, "As of Dec 26, 2026 · Care due until Mar 26, 2027", "Every sheep on Dec 26, 2026"]) {
        const place = page.indexOf(part, from);
        assert.ok(place >= 0, `${part}: ${page}`);
        from = place + part.length;
      }
      const ofTheMonth = page.slice(page.indexOf(`What happened · ${title}`), page.indexOf("As of Dec 26, 2026 · Care due"));
      assert.equal(/#N|Dec 2|Dec 12|Sheep pox/.test(ofTheMonth), false, ofTheMonth);
      const sheets = sheetsIn(workbookOf(flockExcel(report, about())));
      assert.deepEqual(
        sheets.map((sheet) => spaced(sheet.name)),
        ["Summary", "Flock as of Dec 26, 2026", "What happened", "Care given", "Care due as of Dec 26, 2026"],
      );
      const summary = sheets[0].rows.map((row) => (row[0] ? spaced(row[0]) : row[0]));
      assert.ok(summary.indexOf("As of Dec 26, 2026") > 0);
      assert.equal(summary[summary.indexOf("As of Dec 26, 2026") + 1], "In the flock");
      assert.ok(summary.indexOf(`What happened · ${title}`) > summary.indexOf("Care due next"), "each count stands under its own heading");
    }
  });

  test("the care of the month, also of the animals that left since, with what waits for someone", async () => {
    const database = await phoneWithFarm();
    const ewe = await sheep(database, "2", { name: "Awa" });
    const other = await sheep(database, "10");
    const { id: gone } = await soldSheep(database, "1", "2026-12-20", 90000);
    await care(database, ewe, "vaccination", "Sheep pox ", "2026-12-05", { next_due_on: "2027-12-05" });
    await care(database, other, "vaccination", "sheep pox", "2026-12-05");
    await care(database, gone, "treatment", "Oxytetracycline", "2026-12-02", { withdrawal_until: "2026-12-12", notes: "Lame" });
    await care(database, ewe, "vaccination", "Sheep pox", "2025-12-05", { next_due_on: "2026-12-05" });
    await care(database, ewe, "deworming", "Ivermectin", "2026-12-06", { deleted_at: noon });
    // This phone corrected an event that the farm had taken back: it was not given.
    await care(database, ewe, "treatment", "Given by nobody", "2026-12-07", {
      local_state: "refused",
      local_error: JSON.stringify({ code: "conflict" }),
      local_changes: JSON.stringify({ deleted_at: noon, title: "Given by nobody" }),
    });
    const report = await readFlockReport(database, baobab, "2026-12", today);
    assert.deepEqual(
      report.care.map((line) => [line.day, line.kind, line.title, line.sheep.tag, line.next, line.until]),
      [
        ["2026-12-02", "treatment", "Oxytetracycline", "1", null, "2026-12-12"],
        ["2026-12-05", "vaccination", "Sheep pox", "2", "2027-12-05", null],
        ["2026-12-05", "vaccination", "sheep pox", "10", null, null],
      ],
    );
    // On paper, one vaccine given to several animals on one day is one line.
    const table = tablesOf(pageFrom(flockPdf(report, about()), inEnglish))[1];
    assert.deepEqual(table.slice(1), [
      ["Dec 2", "Treatment · Oxytetracycline", "#1"],
      ["Dec 5", "Vaccination · Sheep pox", "2 sheep: #2, #10"],
    ]);
  });

  test("the care that is due: what is late, what comes, and what the farm has planned as a task", async () => {
    const database = await phoneWithFarm();
    const ewe = await sheep(database, "2", { name: "Awa" });
    const other = await sheep(database, "10");
    const { id: gone } = await soldSheep(database, "1", "2026-12-20", 90000);
    const last = dayAfter(today, daysAhead);
    await care(database, ewe, "vaccination", "Sheep pox", "2025-12-20", { next_due_on: "2026-12-20" });
    await care(database, other, "vaccination", "sheep pox", "2025-12-20", { next_due_on: "2026-12-20" });
    await care(database, gone, "vaccination", "Sheep pox", "2025-12-20", { next_due_on: "2026-12-20" });
    // Given again since: the first day says nothing any more.
    await care(database, ewe, "deworming", "Ivermectin", "2026-03-01", { next_due_on: "2026-09-01" });
    await care(database, ewe, "deworming", "Ivermectin", "2026-10-01", { next_due_on: last });
    await care(database, other, "treatment", "Second dose", "2026-12-24", { next_due_on: "2026-12-31" });
    await care(database, other, "vet_visit", "Hooves", "2026-12-12", { next_due_on: today });
    await care(database, other, "vaccination", "Too far", "2026-12-24", { next_due_on: dayAfter(last, 1) });
    const { rows } = await task(database, { title: "Vaccinate", due_on: "2027-01-10", health_kind: "vaccination", health_title: "PPR" }, [ewe, other, gone]);
    await database.run("update farm_task_animals set done_at = ? where id = ?", [noon, rows[0]]);
    // The same care on the same day as a card asks for: one line.
    await task(database, { title: "Again", due_on: "2026-12-20", health_kind: "vaccination", health_title: "SHEEP POX" }, [other]);
    await task(database, { title: "Visit of the vet", due_on: "2026-12-29", species: null });
    await task(database, { title: "Clean the pen", kind: "cleaning", due_on: "2026-12-29" });
    await task(database, { title: "Done", due_on: "2026-12-29", completed_at: noon });
    await task(database, { title: "Refused", due_on: "2026-12-29", local_state: "refused" });
    await task(database, { title: "Hens", species: "poultry", due_on: "2026-12-29" });
    await task(database, { title: "Nobody left", due_on: "2026-12-29", health_kind: "vaccination", health_title: "PPR" }, [gone]);
    await task(database, { title: "Later", due_on: dayAfter(last, 1) });
    const report = await readFlockReport(database, baobab, "2026-12", today);
    assert.deepEqual(
      report.toCome.map((one) => [one.day, one.kind, one.title, named(one.sheep)]),
      [
        ["2026-12-20", "vaccination", "Sheep pox", ["2", "10"]],
        [today, "vet_visit", "Hooves", ["10"]],
        ["2026-12-29", null, "Visit of the vet", []],
        ["2026-12-31", "treatment", "Second dose", ["10"]],
        ["2027-01-10", "vaccination", "PPR", ["10"]],
        [last, "deworming", "Ivermectin", ["2"]],
      ],
    );
    const page = pageFrom(flockPdf(report, about()), inEnglish);
    assert.ok(wordsOf(page).includes(`Care due until ${formatCalendarDay(last, "en")}`));
    const table = tablesOf(page).find((rows) => rows.some((row) => row[1] === "Visit of the vet"));
    assert.deepEqual(table[1], ["Dec 20, 2026 Late", "Vaccination · Sheep pox", "2 sheep: #2, #10"]);
    assert.deepEqual(table[2], ["Dec 26, 2026", "Vet visit · Hooves", "#10"], "what is due today is not late");
    assert.deepEqual(table[3], ["Dec 29, 2026", "Visit of the vet", ""]);
    assert.deepEqual(table[5], ["Jan 10, 2027", "Vaccination · PPR", "#10"]);
    const toCome = sheetsIn(workbookOf(flockExcel(report, about()))).at(-1);
    assert.deepEqual(toCome.rows.slice(1, 5), [
      [46376, "Vaccination", "Sheep pox", "2", "Awa", "Yes"],
      [46376, "Vaccination", "Sheep pox", "10", null, "Yes"],
      [46382, "Vet visit", "Hooves", "10"],
      [46385, null, "Visit of the vet"],
    ]);
  });

  test("a column that nobody fills is left out on paper", async () => {
    const database = await phoneWithFarm();
    const ewe = await sheep(database, "1", { birth_date: "2025-12-26" });
    const headsOf = async () => tablesOf(pageFrom(flockPdf(await readFlockReport(database, baobab, "2026-12", today), about()), inEnglish)).at(-1);
    assert.deepEqual(await headsOf(), [
      ["Tag number", "Age", "Last weight"],
      ["1", "Ewe · 1 y", ""],
    ]);
    await database.run("update sheep set name = 'Awa', breed = 'Ladoum' where id = ?", [ewe]);
    await mating(database, ewe, { expected_lambing_on: "2027-01-12" });
    await care(database, ewe, "treatment", "Oxytetracycline", "2026-12-20", { withdrawal_until: "2027-01-05" });
    await weighed(database, ewe, 54.5, "2025-12-31");
    assert.deepEqual(await headsOf(), [
      ["Tag number", "Name", "Age", "Breed", "Last weight", "Lambing expected", "Do not sell through (inclusive)"],
      // She was only mated: nobody has said that she carries.
      ["1", "Awa", "Ewe · 1 y", "Ladoum", "54.5 kg Dec 31, 2025", "Jan 12, 2027 possible", "Jan 5, 2027"],
    ]);
  });

  test("a farm with nothing has none, and one that has sold everything keeps its months", async () => {
    const database = await phoneWithFarm();
    const empty = await readFlockReport(database, baobab, "2026-12", today);
    assert.deepEqual([hasFlock(empty), empty.first, empty.events, empty.care, empty.toCome], [false, "2026-12", [], [], []]);
    await soldSheep(database, "1", "2026-10-01", 90000, null, { birth_date: "2026-02-01" });
    const later = await readFlockReport(database, baobab, "2026-12", today);
    assert.deepEqual([later.counts.all, later.first, hasFlock(later)], [0, "2026-02", false]);
    assert.equal(hasFlock(await readFlockReport(database, baobab, "2026-10", today)), true);
  });

  test("counts what happened as the rows do, month after month", async () => {
    let seed = 23;
    const random = (most) => {
      seed = (seed * 48271) % 2147483647;
      return seed % most;
    };
    const database = await phoneWithFarm();
    const animals = [];
    for (let index = 0; index < 160; index += 1) {
      const born = random(6) === 0 ? null : dayAfter(today, -random(700));
      const bought = random(4) === 0 ? dayAfter(born ?? today, random(20)) : null;
      const status = ["alive", "alive", "alive", "sold", "dead"][random(5)];
      const left = dayAfter(today, -random(300));
      const animal = {
        tag_number: `T${index}`,
        sex: random(2) ? "male" : "female",
        birth_date: born,
        purchase_date: bought,
        status,
        sale_date: status === "sold" ? left : null,
        sale_id: status === "sold" ? nextId() : null,
        death_date: status === "dead" ? left : null,
        deleted_at: random(12) === 0 ? noon : null,
      };
      animals.push({ ...animal, id: await sheep(database, animal.tag_number, animal) });
    }
    const kept = animals.filter((animal) => animal.deleted_at === null);
    for (let back = 0; back < 14; back += 1) {
      const month = monthOf(dayAfter("2026-12-15", -30 * back));
      const count = (days) => kept.filter((animal) => days(animal)?.startsWith(month)).length;
      const report = await readFlockReport(database, baobab, month, today);
      assert.deepEqual(
        ["born", "bought", "sold", "dead"].map((what) => report.events.filter((event) => event.what === what).length),
        [
          count((animal) => (animal.purchase_date === null ? animal.birth_date : null)),
          count((animal) => animal.purchase_date),
          count((animal) => animal.sale_date),
          count((animal) => animal.death_date),
        ],
        month,
      );
      assert.equal(report.flock.length, kept.filter((animal) => animal.status === "alive").length);
      const sheets = sheetsIn(workbookOf(flockExcel(report, about())));
      assert.equal(sheets[1].rows.length, report.flock.length + 1);
      assert.equal(sheets[2].rows.length, report.events.length + 1);
    }
  });
});

describe("the page of one sheep", () => {
  const story = async (database, values = {}) => {
    const grandsire = await sheep(database, "0017", { sex: "male" });
    const sire = await sheep(database, "0108", { sex: "male", name: "Samba", sire_id: grandsire });
    const dam = await sheep(database, "0094");
    const id = await sheep(database, "0231", {
      name: "Awa <3",
      breed: "Ladoum",
      birth_date: "2024-09-12",
      sire_id: sire,
      dam_id: dam,
      colors: "White",
      height_cm: 92.5,
      notes: "Belly SECRET-NOTE",
      photo_path: `${baobab}/x.jpg`,
      ...values,
    });
    await weighed(database, id, 21.5, "2025-01-10");
    await weighed(database, id, 54.5, "2026-12-09");
    await care(database, id, "vaccination", "Sheep pox", "2025-12-05", { next_due_on: "2026-12-05" });
    await care(database, id, "vaccination", "Sheep pox", "2026-12-05", { next_due_on: "2027-12-05", notes: "VET-NOTE" });
    await care(database, id, "treatment", "Oxytetracycline", "2026-12-20", { withdrawal_until: "2027-01-05" });
    await care(database, id, "vet_visit", "Lameness", "2026-11-20");
    await mating(database, id, { expected_lambing_on: "2027-01-12", status: "pregnant" });
    return id;
  };
  const pageFor = (report, reader, words = inEnglish, photo = null) => pageFrom(sheepPdf(report, { ...about(words), reader, photo }), words);

  test("a buyer sees who it is, its parents, its weights and its vaccines", async () => {
    const database = await phoneWithFarm();
    const report = await readSheepReport(database, baobab, await story(database), today);
    const page = pageFor(report, "buyer", inEnglish, "data:image/jpeg;base64,AAAA");
    const words = spaced(wordsOf(page));
    for (const said of [
      "Baobab Farm #0231 · Awa <3 Buyer report · Ewe · 2 y 3 m",
      "Page made by Baobab Farm on Dec 26, 2026",
      "Sale restricted through Jan 5, 2027, inclusive",
      "Breed Ladoum",
      "Born Sep 12, 2024",
      "Last weight 54.5 kg on Dec 9, 2026",
      "Lambing expected Jan 12, 2027",
      "Colours White",
      "Height 92.5 cm",
      "Sire #0108 · Samba",
      "Sire's sire #0017",
      "Dam #0094",
    ]) {
      assert.ok(words.includes(said), `${said}: ${words}`);
    }
    const [, vaccines] = tablesOf(page);
    assert.deepEqual(vaccines, [
      ["Day", "Product or reason", "Next due"],
      ["Dec 5, 2026", "Sheep pox", "Dec 5, 2027"],
      // Given again since: nothing is due from it.
      ["Dec 5, 2025", "Sheep pox", ""],
    ]);
    for (const hidden of ["Oxytetracycline", "Lameness", "VET-NOTE", "SECRET-NOTE"]) {
      assert.equal(page.includes(hidden), false, hidden);
    }
    assert.match(page, /<img src="data:image\/jpeg;base64,AAAA" alt="" \/>/);
    assert.match(page, /<path d="M8 /);
  });

  test("the vet sees every care with its notes, and what is due next", async () => {
    const database = await phoneWithFarm();
    const report = await readSheepReport(database, baobab, await story(database), today);
    const page = pageFor(report, "vet");
    const [, next, vaccines, treatments, visits] = tablesOf(page);
    assert.deepEqual(next, [
      ["Day", "Care", "Product or reason"],
      ["Dec 5, 2027", "Vaccination", "Sheep pox"],
    ]);
    assert.deepEqual(vaccines[1], ["Dec 5, 2026", "Sheep pox VET-NOTE", "Dec 5, 2027"]);
    assert.deepEqual(treatments, [
      ["Day", "Care", "Product or reason", "Do not sell through (inclusive)"],
      ["Dec 20, 2026", "Treatment", "Oxytetracycline", "Jan 5, 2027"],
    ]);
    assert.deepEqual(visits[1], ["Nov 20, 2026", "Lameness"]);
    // The notes the farm keeps of the animal are its own, for the vet too.
    assert.equal(page.includes("SECRET-NOTE"), false);
  });

  test("the version for a buyer and the one for the vet name themselves, on the page and as files, and neither has what is of the other alone", async () => {
    const database = await phoneWithFarm();
    const report = await readSheepReport(database, baobab, await story(database), today);
    const made = (words, reader) => sheepPdf(report, { ...about(words), reader, photo: null });
    for (const [words, versions] of [
      [inEnglish, { buyer: "Buyer report", vet: "Vet report" }],
      [inFrench, { buyer: "Fiche acheteur", vet: "Fiche vétérinaire" }],
    ]) {
      // From the vet back to a buyer, as somebody who changes their mind does.
      for (const reader of ["buyer", "vet", "buyer"]) {
        const { name, title, ...content } = made(words, reader);
        const other = reader === "buyer" ? "vet" : "buyer";
        const page = bodyOf(pageFrom({ title, ...content }, words));
        assert.ok(name.endsWith(`${versions[reader]}.pdf`) && name.includes("0231"), name);
        assert.ok(title.includes(versions[reader]) && !title.includes(versions[other]), title);
        assert.ok(spaced(wordsOf(page)).includes(`${versions[reader]} · `), "it is said at the top of the page");
        assert.equal(page.includes(versions[other]), false);
        assert.equal(page.includes("VET-NOTE"), reader === "vet", `the note of the care, for ${reader}`);
        assert.equal(page.includes("Lameness"), reader === "vet");
        assert.equal(page.includes("SECRET-NOTE"), false);
      }
    }
  });

  test("says so little of an animal nobody knows much of, without an empty place", async () => {
    const database = await phoneWithFarm();
    const report = await readSheepReport(database, baobab, await sheep(database, "7", { sex: "male" }), today);
    const page = pageFor(report, "buyer");
    assert.equal(/<img|<svg|class="note/.test(bodyOf(page)), false);
    assert.equal(
      spaced(wordsOf(page)),
      "Baobab Farm #7 Buyer report · Ram Page made by Baobab Farm on Dec 26, 2026 Parents Sire Unknown Dam Unknown Vaccines No vaccine noted.",
    );
    assert.ok(wordsOf(pageFor(report, "vet")).endsWith("Health No care noted."));
  });

  test("an animal that was sold keeps its page, and nothing comes next for one that died", async () => {
    const database = await phoneWithFarm();
    const sold = await readSheepReport(database, baobab, await story(database, { status: "sold", sale_date: "2026-12-24", sale_id: nextId() }), today);
    assert.ok(spaced(wordsOf(pageFor(sold, "buyer"))).includes("Ewe · 2 y 3 m · Sold Dec 24, 2026"));
    assert.equal(sold.care.find((line) => line.day === "2026-12-05").next, "2027-12-05");
    assert.equal(sold.lambing, null, "a mating says nothing of an animal that has left");
    const dead = await phoneWithFarm();
    const report = await readSheepReport(dead, baobab, await story(dead, { status: "dead", death_date: "2025-09-12" }), today);
    assert.ok(spaced(wordsOf(pageFor(report, "vet"))).includes("Ewe · 1 y · Died Sep 12, 2025"), "the age is the one it had");
    assert.deepEqual(
      report.care.map((line) => line.next),
      [null, null, null, null],
    );
    assert.equal(wordsOf(pageFor(report, "vet")).includes("Due next"), false);
  });

  test("lists the last weighings beside the curve of them all", async () => {
    const database = await phoneWithFarm();
    const id = await sheep(database, "7");
    for (let index = 0; index < 11; index += 1) {
      await weighed(database, id, 20 + index, dayAfter("2026-01-10", index * 20));
    }
    const page = pageFor(await readSheepReport(database, baobab, id, today), "buyer", inFrench);
    const [table] = tablesOf(page);
    assert.equal(table.length, 9);
    assert.deepEqual([table[1][1], table[8][1]], ["30 kg", "23 kg"]);
    assert.ok(wordsOf(page).includes("Les 8 dernières, sur 11"));
  });

  test("there is none for an animal of another farm, or one that was a mistake", async () => {
    const database = await phoneWithFarm();
    const other = await sheep(database, "1", { farm_id: niayes });
    const mistake = await sheep(database, "2", { deleted_at: noon });
    for (const id of [other, mistake, nextId()]) {
      assert.equal(await readSheepReport(database, baobab, id, today), null);
    }
  });
});

describe("what the farm did not take, and what no other phone has yet", () => {
  // A row that this phone made, or that it says something else of than the farm.
  const waiting = { local_state: "pending" };
  const refused = { local_state: "refused", local_error: JSON.stringify({ code: "conflict" }) };
  const isNew = { updated_at: null };
  const farmHas = (values) => ({ local_changes: JSON.stringify(values) });
  const kept = { waiting: 0, refused: 0 };
  // What a report says at the top of the page, and in the first rows of the workbook.
  const headOf = (words, content) => spaced(wordsOf(pageFrom(content, words)));

  test("the money: a refused entry counts nowhere, a refused change leaves what the farm has, and what waits counts and is said", async () => {
    const database = await phoneWithFarm();
    await entry(database, { kind: "income", category: "milk", amount: 7000, entered_on: "2026-12-05", ...refused, ...farmHas({ amount: 5000 }) });
    await entry(database, { kind: "income", category: "milk", amount: 99000, entered_on: "2026-12-06", ...refused, ...isNew });
    await entry(database, { category: "rent", amount: 1000, entered_on: "2026-12-07" });
    await entry(database, { category: "wages", amount: 1200, entered_on: "2026-12-08", ...waiting, ...isNew });
    // Moved to another month on this phone, which the farm did not take.
    await entry(database, { category: "fuel", amount: 300, entered_on: "2026-11-09", ...refused, ...farmHas({ entered_on: "2026-12-09" }) });
    // Removed on this phone, which the farm did not take either.
    await entry(database, { category: "transport", amount: 40, entered_on: "2026-12-10", deleted_at: noon, ...refused, ...farmHas({ deleted_at: null }) });
    const report = await readMoneyReport(database, baobab, "2026-12", today);
    assert.deepEqual(
      report.lines.map((line) => [line.day, line.category, line.amount]),
      [
        ["2026-12-05", "milk", 5000],
        ["2026-12-07", "rent", 1000],
        ["2026-12-08", "wages", 1200],
        ["2026-12-09", "fuel", 300],
        ["2026-12-10", "transport", 40],
      ],
    );
    assert.deepEqual(report.totals, { income: 5000, expenses: 2540, result: 2460 });
    assert.deepEqual(report.unsettled, { waiting: 1, refused: 4 });
    assert.equal(report.first, "2026-12", "the month that only a refused change names is none of the farm's");

    for (const [words, said] of [
      [
        inEnglish,
        [
          "1 change noted on this phone is not sent yet: the other phones do not have it.",
          "4 changes noted on this phone were refused. They are not in this report, which shows what the farm has.",
        ],
      ],
      [
        inFrench,
        [
          "1 modification notée sur ce téléphone n'est pas encore envoyée : les autres téléphones ne l'ont pas.",
          "4 modifications notées sur ce téléphone ont été refusées. Elles ne sont pas dans ce rapport, qui montre ce que la ferme a.",
        ],
      ],
    ]) {
      const page = headOf(words, moneyPdf(report, about(words)));
      const [summary, entries] = sheetsIn(workbookOf(moneyExcel(report, about(words))));
      for (const line of said) {
        assert.ok(page.includes(line), `${line}: ${page}`);
        assert.ok(
          summary.rows.slice(0, 6).some(([cell]) => cell === line),
          `${line}: ${JSON.stringify(summary.rows.slice(0, 7))}`,
        );
      }
      for (const amount of ["99,000", "99 000", "7,000", "7 000"]) {
        assert.equal(page.includes(amount), false, `${amount} is on the page`);
      }
      assert.equal(entries.rows.length, 5 + 2, "a head, a line each, and the total");
      assert.deepEqual(entries.rows.at(-1).slice(-2), [5000, 2540]);
    }
  });

  test("the money: a sale, a payment and a price that the farm did not take are no income, and nobody owes them", async () => {
    const database = await phoneWithFarm();
    // Said to be sold on this phone, and refused: for the farm the animal is there, without a price.
    const { id: ram } = await soldSheep(database, "0144", "2026-12-14", 95000, { received: 40000, buyer: "Fatou" });
    await database.run("update sheep set local_state = 'refused', local_error = ?, local_changes = ? where id = ?", [
      refused.local_error,
      JSON.stringify({ status: "alive", sale_date: null, sale_id: null }),
      ram,
    ]);
    await database.run("update sheep_prices set local_state = 'refused', local_error = ?, updated_at = null where sheep_id = ?", [refused.local_error, ram]);
    // Another one was sold for all, and a payment of it was refused.
    const { id: ewe, termsId } = await soldSheep(database, "0145", "2026-12-15", 60000, { received: 10000, buyer: "Awa" });
    const payment = { kind: "income", category: "animals", species: "sheep", sheep_id: ewe, sale_terms_id: termsId, entered_on: "2026-12-20" };
    await entry(database, { ...payment, amount: 20000 });
    await entry(database, { ...payment, amount: 30000, ...refused, ...isNew });
    const report = await readMoneyReport(database, baobab, "2026-12", today);
    assert.deepEqual(report.totals, { income: 30000, expenses: 0, result: 30000 });
    assert.deepEqual(
      report.debts.map((debt) => [debt.buyer, debt.owed]),
      [["Awa", 30000]],
    );
    assert.deepEqual(report.unsettled, { waiting: 0, refused: 3 });
    const [, , debts] = sheetsIn(workbookOf(moneyExcel(report, about())));
    assert.deepEqual(debts.rows.at(-1), ["Total", null, null, null, null, null, 30000]);
  });

  test("the money does not speak of what was refused elsewhere: a feeding, a weight, a treatment without a cost", async () => {
    const database = await phoneWithFarm();
    const ewe = await sheep(database, "2");
    const hay = await insert(database, "feed_items", { id: nextId(), name: "Hay", unit: "kg", low_stock_days: 14 });
    const movement = (kind) => insert(database, "feed_movements", { id: nextId(), feed_item_id: hay, kind, quantity: 5, recorded_on: today, ...waiting });
    await movement("usage");
    await insert(database, "sheep_weight_records", { id: nextId(), sheep_id: ewe, weight_kg: 40, measured_on: today, ...refused, ...isNew });
    await care(database, ewe, "treatment", "Oxytetracycline", today, { ...refused, ...isNew });
    assert.deepEqual((await readMoneyReport(database, baobab, "2026-12", today)).unsettled, kept);
    await movement("purchase");
    assert.deepEqual((await readMoneyReport(database, baobab, "2026-12", today)).unsettled, { waiting: 1, refused: 0 });
  });

  test("the flock is the one the farm has, with its events, its matings and its care", async () => {
    const database = await phoneWithFarm();
    const ram = await sheep(database, "R", { sex: "male" });
    const ewe = await sheep(database, "2", { name: "Awa", birth_date: "2024-01-01" });
    // Entered on two phones under one number: the farm has the other one.
    await sheep(database, "2", { birth_date: "2026-12-02", ...refused, ...isNew });
    // Said to be sold, renumbered and removed on this phone: the farm took none of it.
    await sheep(database, "3", {
      status: "sold",
      sale_date: "2026-12-03",
      sale_id: nextId(),
      ...refused,
      ...farmHas({ status: "alive", sale_date: null, sale_id: null }),
    });
    await sheep(database, "44", { ...refused, ...farmHas({ tag_number: "4" }) });
    await sheep(database, "5", { deleted_at: noon, ...refused, ...farmHas({ deleted_at: null }) });
    // The farm removed one that this phone was still correcting.
    await sheep(database, "6", { ...refused, ...farmHas({ deleted_at: noon, name: null }) });
    const lamb = await sheep(database, "7", { birth_date: "2026-12-04", dam_id: ewe, ...waiting, ...isNew });
    await care(database, ewe, "vaccination", "PPR", "2026-12-05", { ...refused, ...isNew, next_due_on: "2027-01-05" });
    await care(database, ewe, "deworming", "Ivermectin", "2026-12-09", { ...refused, ...farmHas({ recorded_on: "2026-12-06", title: "Albendazole" }) });
    await mating(database, ewe, { ram_id: ram, status: "pregnant", ...refused, ...farmHas({ status: "failed" }) });
    await mating(database, ewe, { status: "lambed", lambed_on: "2026-12-04", stillborn_count: 2, ...refused, ...farmHas({ stillborn_count: 1 }) });
    await task(database, { title: "Visit", due_on: "2027-02-01", ...refused, ...farmHas({ due_on: "2026-12-30" }) });
    await task(database, { title: "Not taken", due_on: "2026-12-30", ...refused, ...isNew });
    const report = await readFlockReport(database, baobab, "2026-12", today);
    assert.deepEqual(named(report.flock), ["2", "3", "4", "5", "7", "R"]);
    assert.deepEqual([report.counts.all, report.counts.pregnant, report.stillborn], [6, 0, 1]);
    assert.deepEqual(
      report.events.map((event) => [event.day, event.what, event.sheep.id, event.dam?.tag ?? null]),
      [["2026-12-04", "born", lamb, "2"]],
    );
    assert.deepEqual(
      report.care.map((line) => [line.day, line.title, line.toCheck]),
      [["2026-12-06", "Albendazole", true]],
    );
    assert.deepEqual(
      report.toCome.map((one) => [one.day, one.title]),
      [["2026-12-30", "Visit"]],
    );
    assert.deepEqual(report.unsettled, { waiting: 1, refused: 11 });
    for (const words of [inEnglish, inFrench]) {
      const said = words.t("page.refused", { count: 11 });
      assert.ok(headOf(words, flockPdf(report, about(words))).includes(said));
      const [summary, all] = sheetsIn(workbookOf(flockExcel(report, about(words))));
      assert.ok(summary.rows.some(([cell]) => cell === said));
      assert.deepEqual(
        all.rows.slice(1).map(([tag]) => tag),
        ["2", "3", "4", "5", "7", "R"],
      );
    }
  });

  test("a treatment that the farm refused is no care it gave, and the animal is held back all the same", async () => {
    const database = await phoneWithFarm();
    const ewe = await sheep(database, "2");
    await care(database, ewe, "treatment", "Oxytetracycline", "2026-12-20", { withdrawal_until: "2027-01-05", ...refused, ...isNew });
    const flock = await readFlockReport(database, baobab, "2026-12", today);
    assert.deepEqual([flock.care, flock.flock[0].hold], [[], { until: "2027-01-05", toCheck: false }]);
    const report = await readSheepReport(database, baobab, ewe, today);
    assert.deepEqual([report.care, report.hold, report.unsettled], [[], { until: "2027-01-05", toCheck: false }, { waiting: 0, refused: 1 }]);
    const page = headOf(inEnglish, sheepPdf(report, { ...about(), reader: "buyer", photo: null }));
    assert.ok(page.includes("Sale restricted through Jan 5, 2027, inclusive"), page);
    assert.ok(page.includes("1 change noted on this phone was refused. It is not in this report"), page);
  });

  test("the page of one sheep says what the farm has of it and of its parents", async () => {
    const database = await phoneWithFarm();
    const [first, second] = [await sheep(database, "0108", { sex: "male" }), await sheep(database, "0109", { sex: "male" })];
    const ewe = await sheep(database, "9999", {
      name: "Fatou",
      breed: "Touabire",
      sire_id: second,
      ...refused,
      ...farmHas({ tag_number: "0231", breed: "Ladoum", sire_id: first }),
    });
    await weighed(database, ewe, 40, "2026-12-01");
    await insert(database, "sheep_weight_records", { id: nextId(), sheep_id: ewe, weight_kg: 90, measured_on: "2026-12-02", ...refused, ...isNew });
    // Something of another animal is none of its business.
    await weighed(database, second, 70, "2026-12-01");
    await database.run("update sheep_weight_records set local_state = 'pending' where sheep_id = ?", [second]);
    const report = await readSheepReport(database, baobab, ewe, today);
    assert.deepEqual([report.tag, report.name, report.breed, report.ancestors.S?.tag, report.isRefused], ["0231", "Fatou", "Ladoum", "0108", false]);
    assert.deepEqual(report.weights, [{ day: "2026-12-01", kilograms: 40 }]);
    assert.deepEqual(report.unsettled, { waiting: 0, refused: 2 });
  });

  test("the page of a sheep that the farm did not take says so, whoever it is for", async () => {
    const database = await phoneWithFarm();
    await sheep(database, "0231");
    const twin = await sheep(database, "0231", { name: "Awa", ...refused, ...isNew });
    await weighed(database, twin, 40, "2026-12-01");
    await database.run("update sheep_weight_records set local_state = 'pending', updated_at = null where sheep_id = ?", [twin]);
    const report = await readSheepReport(database, baobab, twin, today);
    assert.deepEqual([report.isRefused, report.weights.length], [true, 1]);
    for (const words of [inEnglish, inFrench]) {
      for (const reader of ["buyer", "vet"]) {
        const page = headOf(words, sheepPdf(report, { ...about(words), reader, photo: null }));
        assert.ok(page.includes(words.t("sheep.refused")), page);
      }
    }
    assert.match(inEnglish.t("sheep.refused"), /Nothing said here is confirmed/);
  });

  test("a file is no longer the report once an amount, an animal or a day of it has changed, and only then", async () => {
    const database = await phoneWithFarm();
    const milk = await entry(database, { kind: "income", category: "milk", amount: 5000, entered_on: "2026-12-05", ...waiting, ...isNew });
    const money = () => readMoneyReport(database, baobab, "2026-12", today);
    const flock = () => readFlockReport(database, baobab, "2026-12", today);
    const [made, madeFlock] = [await money(), await flock()];
    assert.equal(isSameReport(made, await money()), true);
    // It has been sent since: the file says the same as before.
    await database.run("update finance_entries set local_state = 'synced', updated_at = ? where id = ?", [noon, milk]);
    assert.deepEqual([(await money()).unsettled, isSameReport(made, await money())], [kept, true]);
    // Another phone corrected it.
    await database.run("update finance_entries set amount = 6000 where id = ?", [milk]);
    assert.equal(isSameReport(made, await money()), false);
    assert.equal(isSameReport(madeFlock, await flock()), true, "the flock says nothing of the money");
    await sheep(database, "1");
    assert.equal(isSameReport(madeFlock, await flock()), false);
  });

  test("two phones that enter the same animal and correct the same income differently: both report what the farm has", async () => {
    const server = await newServer();
    const owner = randomUUID();
    await server.query("insert into auth.users(id) values ($1)", [owner]);
    const farm = await createFarm(server, owner, "Keur Samba");
    await addSheep(server, owner, farm, { tag_number: "E-1" });
    const phones = [];
    for (const name of ["Awa", "Binta"]) {
      const db = await openPhone();
      const connect = async () =>
        assert.deepEqual(await syncAccount(db, { sendChange: changesFor(server, owner), fetchPage: pagesFor(server, owner) }, owner), { ok: true });
      await connect();
      phones.push({ db, name, connect });
    }
    const [first, second] = phones;
    const income = randomUUID();
    const milk = { category: "milk", amount: 5000, day: "2026-12-05", sheepId: null, species: null, notes: null };
    assert.deepEqual(await createEntry(first.db, { ...milk, id: income, farmId: farm, userId: owner, kind: "income" }), { ok: true });
    for (const { connect } of [first, second]) await connect();
    for (const [index, { db, name }] of phones.entries()) {
      assert.deepEqual(await createSheep(db, { id: randomUUID(), farmId: farm, userId: owner, tag: "E-2", sex: "female", name }), { ok: true });
      assert.deepEqual(await correctEntry(db, farm, income, { ...milk, amount: 6000 + index * 1000, opened: milk }), { ok: true });
    }
    // Before anyone has a connection each phone reports its own work, and says that it is not sent.
    const alone = await readMoneyReport(second.db, farm, "2026-12", today);
    assert.deepEqual([alone.totals.income, alone.unsettled], [7000, { waiting: 1, refused: 0 }]);
    for (const { connect } of [first, second, first, second]) await connect();
    assert.deepEqual(await countWaiting(second.db, owner), { waiting: 0, refused: 2 });
    for (const { db } of phones) {
      const money = await readMoneyReport(db, farm, "2026-12", today);
      assert.equal(money.totals.income, 6000);
      const [, entries] = sheetsIn(workbookOf(moneyExcel(money, about())));
      assert.deepEqual(entries.rows.at(-1).slice(-2), [6000, 0]);
      const flock = await readFlockReport(db, farm, "2026-12", today);
      assert.deepEqual([named(flock.flock), flock.flock.map((animal) => animal.name), flock.counts.all], [["E-1", "E-2"], [null, "Awa"], 2]);
      assert.equal(sheetsIn(workbookOf(flockExcel(flock, about())))[1].rows.length, 1 + 2);
      const isSecond = db === second.db;
      assert.deepEqual([money.unsettled, flock.unsettled], Array(2).fill({ waiting: 0, refused: isSecond ? 1 : 0 }));
      assert.equal(headOf(inEnglish, moneyPdf(money, about())).includes("was refused. It is not in this report"), isSecond);
      assert.equal(headOf(inEnglish, flockPdf(flock, about())).includes("was refused. It is not in this report"), isSecond);
    }
    await server.close();
  });
});

describe("what every report keeps to", () => {
  // A farm whose owner noted an amount, a buyer and a note wherever one can be.
  const amounts = [85123, 210456, 41789, 7613, 9341, 3217];
  async function farmWithMoney() {
    const database = await phoneWithFarm();
    const ewe = await sheep(database, "0231", { name: "Awa", purchase_date: "2026-12-02", notes: "Paid 85123 to BUYER-NAME" });
    await insert(database, "sheep_prices", { sheep_id: ewe, purchase_price: amounts[0] });
    const { id: sold } = await soldSheep(database, "0144", "2026-12-14", amounts[1], { received: amounts[2], buyer: "BUYER-NAME" }, { name: "Samba" });
    const dose = await care(database, ewe, "vaccination", "Sheep pox", "2026-12-05", { next_due_on: "2027-01-05" });
    await entry(database, { id: dose, health_record_id: dose, category: "care", amount: amounts[3], entered_on: null });
    await entry(database, { category: "transport", amount: amounts[4], species: "sheep", sheep_id: ewe, notes: "ENTRY-NOTE" });
    await task(database, { title: "Vaccinate", due_on: "2027-01-10", health_kind: "vaccination", health_title: "PPR", notes: "TASK-NOTE" }, [ewe]);
    return { database, ewe, sold };
  }
  const amountsIn = (text) => {
    const digits = text.replace(/(?<=\d)[\s,.\u202f\u00a0](?=\d{3}(?!\d))/g, "");
    return amounts.filter((amount) => digits.includes(String(amount)));
  };

  test("the flock and the page of one sheep name no price, no buyer and no note of the farm, on the owner's phone too", async () => {
    const { database, ewe, sold } = await farmWithMoney();
    const money = await readMoneyReport(database, baobab, "2026-12", today);
    // The amounts are there to be found: the report of the money has them.
    assert.deepEqual(amountsIn(wordsOf(pageFrom(moneyPdf(money, about()), inEnglish))), [amounts[0], amounts[1], amounts[2], amounts[3], amounts[4]]);
    const flock = await readFlockReport(database, baobab, "2026-12", today);
    const pages = [JSON.stringify(flock)];
    for (const words of [inEnglish, inFrench]) {
      pages.push(bodyOf(pageFrom(flockPdf(flock, about(words)), words)));
      pages.push(JSON.stringify(sheetsIn(workbookOf(flockExcel(flock, about(words))))));
      for (const id of [ewe, sold]) {
        const report = await readSheepReport(database, baobab, id, today);
        pages.push(JSON.stringify(report));
        for (const reader of ["buyer", "vet"]) {
          pages.push(bodyOf(pageFrom(sheepPdf(report, { ...about(words), reader, photo: null }), words)));
        }
      }
    }
    for (const page of pages) {
      assert.deepEqual(amountsIn(page), []);
      assert.equal(/FCFA|BUYER-NAME|ENTRY-NOTE|TASK-NOTE/.test(page), false, page.slice(0, 300));
    }
  });

  test("every word is there in both languages, and every file can be read", async () => {
    const { database, ewe } = await farmWithMoney();
    const forgotten = (text) => /\{\{|\b(reports|finance|sheep|page|flock|money|health|species)\.[a-z]+[A-Za-z.]*\b/.exec(text)?.[0] ?? null;
    for (const words of [inEnglish, inFrench]) {
      const now = about(words, { heard: "2026-12-24T09:12:00.000Z" });
      for (const period of ["2026-12", "2026"]) {
        const report = await readMoneyReport(database, baobab, period, today);
        const page = pageFrom(moneyPdf(report, now), words);
        assert.equal(forgotten(wordsOf(page)), null);
        assert.equal(forgotten(JSON.stringify(sheetsIn(workbookOf(moneyExcel(report, now))))), null);
      }
      const flock = await readFlockReport(database, baobab, "2026-12", today);
      assert.equal(forgotten(wordsOf(pageFrom(flockPdf(flock, now), words))), null);
      assert.equal(forgotten(JSON.stringify(sheetsIn(workbookOf(flockExcel(flock, now))))), null);
      const sheepReport = await readSheepReport(database, baobab, ewe, today);
      for (const reader of ["buyer", "vet"]) {
        assert.equal(forgotten(wordsOf(pageFrom(sheepPdf(sheepReport, { ...now, reader, photo: null }), words))), null);
      }
    }
  });

  test("the names of the sheets are ones that every program takes", async () => {
    const { database } = await farmWithMoney();
    const flock = await readFlockReport(database, baobab, "2026-12", today);
    await soldSheep(database, "0145", "2026-12-15", null);
    const money = await readMoneyReport(database, baobab, "2026-12", today);
    for (const words of [inEnglish, inFrench]) {
      for (const { sheets } of [moneyExcel(money, about(words)), flockExcel(flock, about(words))]) {
        const names = sheets.map((sheet) => sheet.name);
        assert.ok(names.length > 3);
        assert.equal(new Set(names.map((name) => name.toLowerCase())).size, names.length);
        for (const name of names) {
          assert.ok(name.length <= 31 && !/[[\]:*?/\\]/.test(name) && !/^'|'$/.test(name), name);
        }
      }
      // Three of them have the day in their name, which is longer in some months than in others.
      for (let month = 0; month < 12; month += 1) {
        const on = about(words, { at: new Date(2026, month, 28, 9, 0) });
        const days = [...moneyExcel(money, on).sheets, ...flockExcel(flock, on).sheets].filter((sheet) => sheet.name.includes("2026"));
        assert.equal(days.length, 3);
        for (const { name } of days) {
          assert.ok(name.length <= 31, `${name}: ${name.length}`);
        }
      }
    }
  });

  test("says until when the other phones were heard, to whoever keeps the farm and not to a buyer", async () => {
    const { database, ewe } = await farmWithMoney();
    const sheepReport = await readSheepReport(database, baobab, ewe, today);
    const flock = await readFlockReport(database, baobab, "2026-12", today);
    const heard = new Date(2026, 11, 24, 9, 12).toISOString();
    const said = "What the other phones noted after Dec 24, 2026 at 9:12 AM is not in it.";
    const now = about(inEnglish, { heard });
    assert.ok(spaced(wordsOf(pageFrom(flockPdf(flock, now), inEnglish))).includes(said));
    assert.ok(sheetsIn(workbookOf(flockExcel(flock, now)))[0].rows.some(([cell]) => cell && spaced(cell) === said));
    assert.ok(spaced(wordsOf(pageFrom(sheepPdf(sheepReport, { ...now, reader: "vet", photo: null }), inEnglish))).includes(said));
    assert.equal(wordsOf(pageFrom(sheepPdf(sheepReport, { ...now, reader: "buyer", photo: null }), inEnglish)).includes("other phones"), false);
    assert.equal(wordsOf(pageFrom(flockPdf(flock, about()), inEnglish)).includes("other phones"), false);
  });

  test("a month or a year that is over is not said to go on", async () => {
    const { database } = await farmWithMoney();
    const titleOf = async (period, words) => spaced(wordsOf(pageFrom(moneyPdf(await readMoneyReport(database, baobab, period, today), about(words)), words)));
    assert.ok((await titleOf("2026-12", inFrench)).includes("Décembre 2026, à ce jour"));
    assert.ok((await titleOf("2026", inFrench)).includes("2026, à ce jour"));
    assert.equal((await titleOf("2026-11", inFrench)).includes("à ce jour"), false);
    assert.equal((await titleOf("2025", inEnglish)).includes("so far"), false);
  });
});
