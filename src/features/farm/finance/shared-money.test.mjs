// Checks the money of a farm that several people write at once: two phones of its owner, a
// worker's, and an app of before. Each phone is a real SQLite, and the server a real
// Postgres in memory with the migrations. Nobody has a connection until they sync, and it can
// drop anywhere. What counts here is what is stored: amounts, debts and rows, on every side.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { createInstance } from "i18next";

import { asUser } from "../../../../supabase/tests/server-database.mjs";
import { answerId } from "../../../lib/db/shared-ids.ts";
import { en } from "../../../lib/i18n/locales/en.ts";
import { fr } from "../../../lib/i18n/locales/fr.ts";
import { keepAmount, restoreConflict, reviewConflict } from "../../../lib/sync/conflicts.ts";
import { countWaiting } from "../../../lib/sync/local-changes.ts";
import { syncAccount } from "../../../lib/sync/sync.ts";
import {
  addFeedItem,
  addFeedMovement,
  addSheep,
  changesFor,
  createFarm,
  done,
  join,
  newServer,
  openPhone,
  pagesFor,
  serverRows,
} from "../../../lib/sync/testing/phone-and-server.mjs";
import { correctSheep, putBackInFlock, readSheepEntry, readSheepProfile, recordLeaving } from "../../sheep/sheep-records.ts";
import { factsOf, inShort } from "../conflict-words.ts";
import { correctMovement } from "../feed/feed-records.ts";
import {
  allDays,
  correctEntry,
  createEntry,
  readMissing,
  readMoney,
  readSales,
  recordPayment,
  removeEntry,
  settlePayment,
  totalsOf,
} from "./finance-records.ts";

const ok = async (outcome) => assert.deepEqual(await outcome, { ok: true });
const fails = async (outcome, error) => assert.deepEqual(await outcome, { ok: false, error });
const noLine = { ok: false, error: "offline" };
const clear = { waiting: 0, refused: 0 };
const asked = { waiting: 0, refused: 1 };

let server;
before(async () => {
  server = await newServer();
});
after(() => server.close());

// A farm with a ram, its owner on two phones and a worker on one.
async function aFarm() {
  const [owner, worker] = [randomUUID(), randomUUID()];
  await server.query("insert into auth.users(id) values ($1), ($2)", [owner, worker]);
  const farm = await createFarm(server, owner, "Keur Samba");
  await join(server, owner, farm, worker, "Moussa");
  const ram = await addSheep(server, owner, farm, { tag_number: "R-1", sex: "male" });
  const phone = async (user = owner) => {
    const db = await openPhone();
    const send = changesFor(server, user);
    const pages = pagesFor(server, user);
    const sync = (calls = {}) => syncAccount(db, { sendChange: send, fetchPage: pages, ...calls }, user);
    const connect = async () => assert.deepEqual(await sync(), { ok: true });
    await connect();
    return { user, db, send, pages, sync, connect, waiting: () => countWaiting(db, user) };
  };
  const rows = (where = "deleted_at is null") => serverRows(server, "finance_entries", `farm_id = '${farm}' and ${where}`);
  return { owner, worker, farm, ram, phone, rows };
}
// Each of them twice: what one sends last is with the others then.
async function inStep(...phones) {
  for (const phone of [...phones, ...phones]) await phone.connect();
}
const sells = (phone, { farm, ram }, values = {}) =>
  ok(recordLeaving(phone.db, farm, ram, { kind: "sold", day: "2026-10-01", salePrice: 80000, terms: { received: 50000, buyer: "Ousmane" }, ...values }));
async function pays(phone, { farm, ram }, amount, day = "2026-10-10") {
  const { termsId } = (await readSales(phone.db, farm)).sales.find((sale) => sale.sheep.id === ram);
  const id = randomUUID();
  await ok(recordPayment(phone.db, { farmId: farm, userId: phone.user, shares: [{ id, termsId, amount }], day, notes: null }));
  return id;
}
const settles = (phone, { farm }, id, termsId = null) => settlePayment(phone.db, farm, id, { termsId });
const looseOn = async (phone, { farm }) => (await readSales(phone.db, farm)).loose.map(({ id, amount, isChecking = false }) => ({ id, amount, isChecking }));
// What the screens of the owner say: the income, who still owes how much, and what is to complete.
async function saysOf(phone, { farm }) {
  const { sales } = await readSales(phone.db, farm);
  return {
    income: totalsOf(await readMoney(phone.db, farm, allDays)).income,
    owed: sales.map((sale) => sale.owed),
    missing: (await readMissing(phone.db, farm, allDays)).map((one) => one.type),
  };
}
// The server takes what is sent about this table once, and its answer never arrives.
async function losesTheReply(phone, table) {
  let lost = 0;
  const outcome = await phone.sync({
    sendChange: async (request) => {
      const answer = await phone.send(request);
      if (lost > 0 || request.table !== table || request.action === "read") return answer;
      lost += 1;
      return noLine;
    },
  });
  assert.deepEqual([lost, outcome], [1, noLine]);
}

describe("a payment whose sale was taken back", () => {
  // The owner notes a payment while a worker takes the sale back: both phones of the owner are asked what the money is.
  async function withALoosePayment({ next = false } = {}) {
    const found = await aFarm();
    const [a, b, w] = [await found.phone(), await found.phone(), await found.phone(found.worker)];
    await sells(a, found);
    await inStep(a, b, w);
    const payment = await pays(a, found, 20000);
    await ok(putBackInFlock(w.db, found.farm, found.ram, { clearSalePrice: false }));
    await inStep(w, a, b);
    let nextSale = null;
    if (next) {
      await sells(a, found, { day: "2026-10-05", salePrice: 70000, terms: { received: 10000, buyer: "Fatou" } });
      await inStep(a, b, w);
      nextSale = (await readSales(a.db, found.farm)).sales[0].termsId;
    }
    for (const phone of [a, b]) assert.deepEqual(await looseOn(phone, found), [{ id: payment, amount: 20000, isChecking: false }]);
    return { ...found, a, b, w, payment, nextSale };
  }
  const orders = [
    ["the first", (a, b) => [a, b]],
    ["the second", (a, b) => [b, a]],
  ];
  const decisions = {
    "another income": (phone, farm) => settles(phone, farm, farm.payment),
    "for the sale it has now": (phone, farm) => settles(phone, farm, farm.payment, farm.nextSale),
    "given back": (phone, farm) => removeEntry(phone.db, farm.farm, farm.payment),
  };
  const incomeWith = { "another income": 30000, "for the sale it has now": 30000, "given back": 10000 };
  const owedWith = { "another income": 60000, "for the sale it has now": 40000, "given back": 60000 };

  for (const [who, inOrder] of orders) {
    test(`settled alike on two phones without a connection, it is one income, ${who} phone first`, async () => {
      const found = await withALoosePayment();
      const { a, b, payment, rows } = found;
      for (const phone of [a, b]) await ok(settles(phone, found, payment));
      for (const phone of [a, b]) {
        assert.deepEqual(await saysOf(phone, found), { income: 20000, owed: [], missing: [] }, "at once, before anything is sent");
        assert.deepEqual(await phone.waiting(), { waiting: 1, refused: 0 }, "one decision is one change");
      }
      await inStep(...inOrder(a, b));
      const [answer, ...others] = await rows();
      assert.deepEqual([answer.id, answer.replaces_id, answer.amount, answer.category, others.length], [answerId(payment), payment, 20000, "other", 0]);
      const [settled] = await rows(`id = '${payment}'`);
      assert.notEqual(settled.deleted_at, null, "the payment went with its answer");
      for (const phone of [a, b]) {
        assert.deepEqual(await saysOf(phone, found), { income: 20000, owed: [], missing: [] });
        assert.deepEqual(await phone.waiting(), clear);
        assert.equal(await reviewConflict(phone.db, found.farm, true), null);
      }
      await fails(settles(a, found, payment), "notHere");
    });

    for (const [first, second] of [
      ["another income", "for the sale it has now"],
      ["for the sale it has now", "another income"],
      ["another income", "given back"],
      ["given back", "another income"],
      ["for the sale it has now", "given back"],
      ["given back", "for the sale it has now"],
    ]) {
      for (const keep of [true, false]) {
        test(`${first} on one phone and ${second} on the other, ${who} phone first: the owner is asked, and ${keep ? "keeps the later one" : "takes the farm's"}`, async () => {
          const found = await withALoosePayment({ next: true });
          const { a, b, payment, rows } = found;
          await ok(decisions[first](a, found));
          await ok(decisions[second](b, found));
          const [early, late] = inOrder(a, b);
          const [stands, waits] = who === "the first" ? [first, second] : [second, first];
          await inStep(early, late);
          assert.deepEqual([await early.waiting(), await late.waiting()], [clear, asked]);
          for (const phone of [a, b]) {
            const { income, owed } = await saysOf(phone, found);
            assert.deepEqual([income, owed], [incomeWith[stands], [owedWith[stands]]], "until then the farm's word counts, on both");
          }
          const conflict = await reviewConflict(late.db, found.farm, true);
          assert.equal(conflict.type, "entry");
          assert.equal(await (keep ? keepAmount : restoreConflict)(late.db, found.farm, conflict), true);
          await inStep(late, early);
          const end = keep ? waits : stands;
          assert.equal((await rows(`replaces_id = '${payment}'`)).length, 1, "one payment never has two answers");
          assert.equal((await rows(`replaces_id = '${payment}' and deleted_at is null`)).length, end === "given back" ? 0 : 1);
          for (const phone of [a, b]) {
            const { income, owed } = await saysOf(phone, found);
            assert.deepEqual([income, owed], [incomeWith[end], [owedWith[end]]]);
            assert.deepEqual(await phone.waiting(), clear);
          }
        });
      }
    }
  }

  for (const [what, decide] of Object.entries(decisions)) {
    test(`${what}, and the answer to that is lost: sent again, it is there once`, async () => {
      const found = await withALoosePayment({ next: true });
      const { a, b, payment, rows } = found;
      await ok(decide(a, found));
      await losesTheReply(a, "finance_entries");
      await b.connect();
      assert.deepEqual(await looseOn(b, found), [], "the other phone has the whole of it, or nothing");
      await inStep(a, b);
      assert.equal((await rows(`replaces_id = '${payment}'`)).length, 1);
      for (const phone of [a, b]) {
        const { income, owed } = await saysOf(phone, found);
        assert.deepEqual([income, owed, await phone.waiting()], [incomeWith[what], [owedWith[what]], clear]);
      }
    });
  }

  test("an answer that was lost on the way there, given again by the other phone, is one", async () => {
    const found = await withALoosePayment();
    const { a, b, payment, rows } = found;
    await ok(settles(a, found, payment));
    assert.deepEqual(await a.sync({ sendChange: async () => noLine }), noLine);
    await ok(settles(b, found, payment));
    await inStep(b, a);
    assert.equal((await rows()).length, 1);
    assert.deepEqual([await saysOf(a, found), await a.waiting()], [{ income: 20000, owed: [], missing: [] }, clear]);
  });

  test("corrected on another phone in the meantime, it is looked at again before it is settled", async () => {
    const found = await withALoosePayment();
    const { a, b, farm, payment, rows } = found;
    // The other phone had not heard yet that the sale was taken back.
    await b.db.run("update finance_entries set amount = 25000, local_state = 'pending', local_revision = 1, local_changes = ? where id = ?", [
      JSON.stringify({ amount: 20000 }),
      payment,
    ]);
    await ok(settles(a, found, payment));
    await b.connect();
    await a.connect();
    assert.deepEqual(await a.waiting(), asked);
    assert.deepEqual(await saysOf(a, found), { income: 0, owed: [], missing: ["payment"] }, "the payment is there again, as it was corrected");
    assert.deepEqual(await looseOn(a, found), [{ id: payment, amount: 25000, isChecking: false }]);
    assert.equal((await rows()).length, 1);
    // Settled again from what it is now.
    await ok(settles(a, found, payment));
    await inStep(a, b);
    for (const phone of [a, b]) assert.deepEqual([await saysOf(phone, found), await phone.waiting()], [{ income: 25000, owed: [], missing: [] }, clear]);
    assert.equal(await reviewConflict(a.db, farm, true), null);
  });

  for (const [what, left] of [
    ["another income", [20000]],
    ["given back", []],
  ]) {
    test(`corrected after it was settled as ${what}, it does not come back beside its answer`, async () => {
      const found = await withALoosePayment();
      const { a, b, farm, payment, rows } = found;
      await ok(decisions[what](a, found));
      await b.db.run("update finance_entries set amount = 25000, local_state = 'pending', local_revision = 1, local_changes = ? where id = ?", [
        JSON.stringify({ amount: 20000 }),
        payment,
      ]);
      await inStep(a, b);
      assert.deepEqual(await b.waiting(), asked);
      // The owner keeps what this phone says of the payment: the farm has settled it, and says no.
      assert.equal(await keepAmount(b.db, farm, await reviewConflict(b.db, farm, true)), true);
      await b.connect();
      assert.deepEqual(await b.waiting(), asked);
      assert.equal((await reviewConflict(b.db, farm, true)).reason, "paymentSettled", "and why");
      assert.deepEqual(
        (await rows()).map((row) => row.amount),
        left,
      );
      for (const phone of [a, b]) assert.equal((await saysOf(phone, found)).income, left[0] ?? 0);
      assert.equal(await restoreConflict(b.db, farm, await reviewConflict(b.db, farm, true)), true);
      await inStep(b, a);
      assert.deepEqual(await b.waiting(), clear);
    });
  }

  test("the answer is corrected and removed as any other entry, and the payment stays away", async () => {
    const found = await withALoosePayment();
    const { a, b, farm, payment, rows } = found;
    await ok(settles(a, found, payment));
    await inStep(a, b);
    await ok(removeEntry(b.db, farm, answerId(payment)));
    await inStep(b, a);
    assert.deepEqual(await rows(), []);
    for (const phone of [a, b]) assert.deepEqual(await saysOf(phone, found), { income: 0, owed: [], missing: [] });
  });

  // An app of before this takes the payment back and writes an income of its own, under an id that is drawn.
  const asAnOlderApp = async ({ owner, farm, ram, payment }, amount = 20000, notes = null) => {
    await done(await asUser(server, owner, () => server.query("update public.finance_entries set deleted_at = now() where id = $1", [payment])));
    return asUser(server, owner, () =>
      server.query(
        `insert into public.finance_entries (farm_id, kind, category, amount, entered_on, species, sheep_id, notes)
         values ($1, 'income', 'other', $2, '2026-10-10', 'sheep', $3, $4)`,
        [farm, amount, ram, notes],
      ),
    );
  };

  test("settled by an app of before and by this one, it is settled once, whoever is first", async () => {
    for (const older of ["first", "last"]) {
      const found = await withALoosePayment();
      const { a, b, farm, payment, rows } = found;
      await ok(settles(a, found, payment));
      if (older === "first") {
        await done(await asAnOlderApp(found));
        await inStep(a, b);
        assert.deepEqual(await a.waiting(), asked, "this phone's answer comes too late, and says so");
        assert.equal(await restoreConflict(a.db, farm, await reviewConflict(a.db, farm, true)), true);
        await inStep(a, b);
      } else {
        await a.connect();
        assert.match((await asAnOlderApp(found)).error, /the payment was settled/);
        await inStep(a, b);
      }
      assert.deepEqual(
        (await rows()).map((row) => [row.amount, row.replaces_id]),
        [[20000, payment]],
        older,
      );
      for (const phone of [a, b]) assert.deepEqual([await saysOf(phone, found), await phone.waiting()], [{ income: 20000, owed: [], missing: [] }, clear]);
    }
  });

  test("another income of the same animal and day stays what it is", async () => {
    const found = await withALoosePayment();
    const { a, b, rows } = found;
    await ok(settles(a, found, found.payment));
    await a.connect();
    // Of another amount, or with a word on what it was, from an app of before.
    for (const [amount, notes] of [
      [15000, null],
      [20000, "Mating fee"],
    ]) {
      await done(
        await asUser(server, found.owner, () =>
          server.query(
            `insert into public.finance_entries (farm_id, kind, category, amount, entered_on, species, sheep_id, notes)
             values ($1, 'income', 'other', $2, '2026-10-10', 'sheep', $3, $4)`,
            [found.farm, amount, found.ram, notes],
          ),
        ),
      );
    }
    await inStep(a, b);
    assert.equal((await rows()).length, 3);
    for (const phone of [a, b]) assert.equal((await saysOf(phone, found)).income, 55000);
  });

  test("an app that still holds two answers from before has them taken as they are", async () => {
    const found = await withALoosePayment();
    const { b, payment, rows } = found;
    // What version 0.7.0 left on the phone: the payment taken back, and an income, both to be sent.
    await b.db.run(
      "update finance_entries set deleted_at = '2026-12-28T10:00:00.000Z', local_state = 'pending', local_revision = 1, local_changes = ? where id = ?",
      [JSON.stringify({ deleted_at: null }), payment],
    );
    await b.db.run(
      `insert into finance_entries (id, farm_id, kind, category, amount, entered_on, species, sheep_id, created_at, local_state, local_revision)
       values (?, ?, 'income', 'other', 20000, '2026-10-10', 'sheep', ?, '2026-12-28T10:00:00.000Z', 'pending', 1)`,
      [randomUUID(), found.farm, found.ram],
    );
    await b.connect();
    assert.deepEqual(await b.waiting(), clear);
    assert.deepEqual(
      (await rows()).map((row) => row.amount),
      [20000],
    );
  });

  test("nobody but the owner says what it is", async () => {
    const found = await withALoosePayment();
    const { w, worker, farm, ram, payment, rows } = found;
    await fails(settles(w, found, payment), "notHere");
    for (const user of [worker, randomUUID()]) {
      const answer = await asUser(server, user, () =>
        server.query(
          `insert into public.finance_entries (id, farm_id, kind, category, amount, entered_on, species, sheep_id, replaces_id)
           values ($1, $2, 'income', 'other', 20000, '2026-10-10', 'sheep', $3, $4)`,
          [answerId(payment), farm, ram, payment],
        ),
      );
      assert.equal(answer.ok, false);
      assert.match(answer.error, /row-level security/, "and learns nothing of the payment");
    }
    assert.equal((await rows()).length, 1);
  });
});

describe("a payment that comes before its sale", () => {
  // The sale and a payment of it reach the server while the other phone is reading, as it asks for this table.
  const published = async (found, a, b, table, breaks = null) => {
    let isThere = false;
    let asked = 0;
    const outcome = await b.sync({
      fetchPage: async (request) => {
        if (!isThere && request.feed.table === table) {
          isThere = true;
          await inStep(a);
        }
        if (isThere) {
          asked += 1;
          if (breaks !== null && asked > breaks) return noLine;
        }
        return b.pages(request);
      },
    });
    assert.ok(isThere, table);
    return outcome;
  };
  const tables = [
    "farm_members",
    "sheep",
    "sheep_prices",
    "finance_entries",
    "sheep_weight_records",
    "sheep_health_records",
    "sheep_matings",
    "farm_tasks",
    "notifications",
  ];

  for (const table of tables) {
    test(`counts for it, when both were sent as the other phone read its ${table}`, async () => {
      const found = await aFarm();
      const [a, b] = [await found.phone(), await found.phone()];
      await sells(a, found);
      await pays(a, found, 12000);
      assert.deepEqual(await saysOf(a, found), { income: 62000, owed: [18000], missing: [] });
      assert.deepEqual(await published(found, a, b, table), { ok: true });
      const seen = await saysOf(b, found);
      // Either all of it has come, or none of it yet.
      if (seen.owed.length > 0) assert.deepEqual(seen, { income: 62000, owed: [18000], missing: [] });
      else assert.deepEqual(seen, { income: 0, owed: [], missing: [] });
      await inStep(b, a);
      for (const phone of [a, b]) assert.deepEqual(await saysOf(phone, found), { income: 62000, owed: [18000], missing: [] });
    });
  }

  test("is not there without it either, wherever the connection drops", async () => {
    for (let breaks = 0; breaks < 24; breaks += 1) {
      const found = await aFarm();
      const [a, b] = [await found.phone(), await found.phone()];
      await sells(a, found);
      await pays(a, found, 12000);
      const outcome = await published(found, a, b, "finance_entries", breaks);
      const seen = await saysOf(b, found);
      assert.deepEqual(seen, seen.owed.length > 0 ? { income: 62000, owed: [18000], missing: [] } : { income: 0, owed: [], missing: [] }, String(breaks));
      await inStep(b, a);
      for (const phone of [a, b]) assert.deepEqual(await saysOf(phone, found), { income: 62000, owed: [18000], missing: [] });
      if (outcome.ok) return;
    }
    assert.fail("the reading ends");
  });

  // What is loose here is only on its way: nobody can say what it is before it has been looked at again.
  const cannotBeSettled = async (phone, found) => {
    const loose = await looseOn(phone, found);
    for (const one of loose) {
      assert.equal(one.isChecking, true);
      await fails(settles(phone, found, one.id), "checking");
      await fails(removeEntry(phone.db, found.farm, one.id), "checking");
    }
    const asks = await readMissing(phone.db, found.farm, allDays);
    const missing = asks.filter((one) => one.type === "payment");
    assert.deepEqual(
      missing.map((one) => one.payment.isChecking),
      loose.map(() => true),
    );
    const isAsked = asks.some((one) => one.type === "sold" && missing.some(({ sheep }) => sheep.id === one.sheep.id));
    assert.equal(isAsked, false, "the price comes with the sale: nobody is asked for it");
    return loose.length;
  };

  test("waits to be checked when the app is closed in the middle of the reading, and is with its sale after the next one", async () => {
    let waited = 0;
    for (let steps = 1; steps < 80; steps += 1) {
      const found = await aFarm();
      const [a, b] = [await found.phone(), await found.phone()];
      await sells(a, found);
      await pays(a, found, 12000);
      await inStep(a);
      let written = 0;
      const closing = {
        ...b.db,
        inOneTransaction: (work) => {
          written += 1;
          if (written > steps) throw new Error("The app was closed.");
          return b.db.inOneTransaction(work);
        },
      };
      const outcome = await syncAccount(closing, { sendChange: b.send, fetchPage: b.pages }, b.user).catch(() => "closed");
      waited += await cannotBeSettled(b, found);
      const { owed } = await saysOf(b, found);
      assert.ok(
        owed.every((one) => one === 18000),
        `after ${steps} steps: ${owed}`,
      );
      await inStep(b);
      assert.deepEqual(await saysOf(b, found), { income: 62000, owed: [18000], missing: [] });
      if (outcome !== "closed") break;
    }
    assert.ok(waited > 0, "it happened");
  });

  test("waits to be checked while the other phone goes on and on, and is with its sale in the end", async () => {
    const found = await aFarm();
    const [a, b] = [await found.phone(), await found.phone()];
    const flock = [];
    for (let place = 1; place <= 6; place += 1) flock.push(await addSheep(server, found.owner, found.farm, { tag_number: `E-${place}` }));
    await inStep(a, b);
    const left = [...flock];
    assert.deepEqual(
      await b.sync({
        // One more is sold, and pays, each time that this phone asks for the payments.
        fetchPage: async (request) => {
          const next = request.feed.table === "finance_entries" ? left.shift() : undefined;
          if (next) {
            await sells(a, { ...found, ram: next });
            await pays(a, { ...found, ram: next }, 12000);
            await inStep(a);
          }
          return b.pages(request);
        },
      }),
      { ok: true },
    );
    assert.equal(await cannotBeSettled(b, found), 1);
    // The last one is sold, and its price is not there yet.
    assert.deepEqual(
      (await saysOf(b, found)).owed.sort((one, other) => other - one),
      [18000, 18000, 0],
    );
    for (const next of left.splice(0)) await sells(a, { ...found, ram: next });
    await inStep(a, b);
    assert.deepEqual(await saysOf(b, found), await saysOf(a, found));
    assert.deepEqual((await saysOf(b, found)).missing, []);
  });

  test("a sale that is known, corrected and paid as the other phone reads: its debt is never one that the farm did not have", async () => {
    for (const table of ["sheep", "sheep_prices", "finance_entries", "sheep_weight_records", "sheep_health_records"]) {
      for (let breaks = 0; breaks < 12; breaks += 1) {
        const found = await aFarm();
        const [a, b] = [await found.phone(), await found.phone()];
        await sells(a, found);
        await inStep(a, b);
        await sells(a, found, { salePrice: 90000 });
        await pays(a, found, 12000);
        const outcome = await published(found, a, b, table, breaks);
        const { owed, missing } = await saysOf(b, found);
        assert.ok([30000, 28000].includes(owed[0]) && owed.length === 1, `${table}, ${breaks}: ${owed}`);
        assert.deepEqual(missing, []);
        await inStep(b, a);
        assert.deepEqual((await saysOf(b, found)).owed, [28000]);
        if (outcome.ok) break;
      }
    }
  });

  test("the day of a sale corrected as the other phone reads takes no payment away from it", async () => {
    for (const table of ["sheep", "sheep_prices", "finance_entries", "sheep_weight_records", "sheep_matings"]) {
      for (let breaks = 0; breaks < 14; breaks += 1) {
        const found = await aFarm();
        const [a, b] = [await found.phone(), await found.phone()];
        await sells(a, found);
        const payment = await pays(a, found, 12000);
        await inStep(a, b);
        await sells(a, found, { day: "2026-10-02" });
        const outcome = await published(found, a, b, table, breaks);
        assert.deepEqual(await looseOn(b, found), [], `${table}, ${breaks}`);
        assert.equal((await saysOf(b, found)).income, 62000);
        await fails(settles(b, found, payment), "notHere");
        await inStep(b, a);
        for (const phone of [a, b]) assert.deepEqual(await saysOf(phone, found), { income: 62000, owed: [18000], missing: [] });
        if (outcome.ok) break;
      }
    }
  });

  test("the server keeps a payment with its sale, whatever a phone believes", async () => {
    const found = await aFarm();
    const [a, b] = [await found.phone(), await found.phone()];
    await sells(a, found);
    await inStep(a, b);
    const payment = await pays(a, found, 12000);
    await inStep(a, b);
    // This phone takes the sale back without a connection, and says what the money was. The farm refuses the first.
    await ok(putBackInFlock(b.db, found.farm, found.ram, { clearSalePrice: true }));
    await ok(settles(b, found, payment));
    await sells(a, found, { day: "2026-10-02" });
    await inStep(a, b);
    assert.ok((await b.waiting()).refused > 0);
    assert.deepEqual(
      (await found.rows()).map((row) => [row.id, row.amount]),
      [[payment, 12000]],
      "the payment is where it was",
    );
    assert.deepEqual(await saysOf(a, found), { income: 62000, owed: [18000], missing: [] });
    assert.deepEqual((await saysOf(b, found)).owed, [18000], "and counts so on the phone that was refused");
  });

  test("a sale taken back on this phone leaves its payment to be settled at once, without a connection", async () => {
    const found = await aFarm();
    const [a, b] = [await found.phone(), await found.phone()];
    await sells(a, found);
    const payment = await pays(a, found, 12000);
    await inStep(a, b);
    await ok(putBackInFlock(a.db, found.farm, found.ram, { clearSalePrice: true }));
    assert.deepEqual(await looseOn(a, found), [{ id: payment, amount: 12000, isChecking: false }]);
    await ok(settles(a, found, payment));
    await inStep(a, b);
    for (const phone of [a, b]) assert.deepEqual([await saysOf(phone, found), await phone.waiting()], [{ income: 12000, owed: [], missing: [] }, clear]);
  });
});

describe("a sale that two phones of the owner correct", () => {
  const terms = { received: 50000, buyer: "Ousmane", due: "2026-12-16" };
  // What the form of the status sends: all that it holds, with what it showed when it was opened.
  const opens = (phone, { farm, ram }) => readSheepProfile(phone.db, farm, ram);
  const saves = (phone, { farm, ram }, opened, change = {}, { says = true } = {}) =>
    recordLeaving(phone.db, farm, ram, {
      expectedSaleId: opened.saleId ?? null,
      ...(says ? { opened } : {}),
      kind: "sold",
      day: opened.leftOn,
      salePrice: change.price ?? opened.salePrice,
      terms: change.whole ? null : { received: opened.saleTerms.received, buyer: opened.saleTerms.buyer, due: opened.saleTerms.due ?? null, ...change.terms },
    });
  const changes = {
    price: { price: 95000 },
    received: { terms: { received: 60000 } },
    buyer: { terms: { buyer: "Corrected name" } },
    due: { terms: { due: "2026-12-18" } },
  };
  const others = {
    price: { price: 90000 },
    received: { terms: { received: 40000 } },
    buyer: { terms: { buyer: "Fatou" } },
    due: { terms: { due: "2026-12-20" } },
  };
  const usual = { price: 80000, received: 50000, buyer: "Ousmane", due: "2026-12-16" };
  const withThe = (...changed) => changed.reduce((sale, { price, terms: said = {} }) => ({ ...sale, ...(price ? { price } : {}), ...said }), usual);
  const saleOn = async (phone, { farm }) => {
    const [{ price, received, buyer, due, owed }] = (await readSales(phone.db, farm)).sales;
    return { sale: { price, received, buyer, due }, owed };
  };
  // The price and what was received of it are one fact, as the debt is worked out from both.
  const isOne = (one, other) => one === other || [one, other].every((name) => ["price", "received"].includes(name));

  async function aSale() {
    const found = await aFarm();
    const [a, b] = [await found.phone(), await found.phone()];
    await sells(a, found, { terms });
    await inStep(a, b);
    return { ...found, a, b };
  }

  for (const theirs of Object.keys(others)) {
    for (const mine of Object.keys(changes)) {
      const both = !isOne(theirs, mine);
      test(`the ${mine} in a form that was open while the ${theirs} changed elsewhere: ${both ? "both stand" : "nothing is written over it"}`, async () => {
        const found = await aSale();
        const { a, b } = found;
        const opened = await opens(b, found);
        await ok(saves(a, found, await opens(a, found), others[theirs]));
        await inStep(a, b);
        const outcome = await saves(b, found, opened, changes[mine]);
        assert.deepEqual(outcome, both ? { ok: true } : { ok: false, error: "changed" });
        await inStep(b, a);
        const expected = withThe(others[theirs], ...(both ? [changes[mine]] : []));
        for (const phone of [a, b]) {
          assert.deepEqual(await saleOn(phone, found), { sale: expected, owed: expected.price - expected.received });
          assert.deepEqual(await phone.waiting(), clear);
        }
        const [price] = await serverRows(server, "sheep_prices", `sheep_id = '${found.ram}'`);
        assert.equal(price.sale_price, expected.price);
      });

      for (const first of ["theirs", "mine"]) {
        test(`the ${mine} on one phone and the ${theirs} on the other, without a connection, ${first === "mine" ? "that one" : "this one"} last: ${both ? "both stand" : "the owner is asked"}`, async () => {
          const found = await aSale();
          const { a, b, farm } = found;
          await ok(saves(a, found, await opens(a, found), others[theirs]));
          await ok(saves(b, found, await opens(b, found), changes[mine]));
          const [early, late, said] = first === "theirs" ? [a, b, others[theirs]] : [b, a, changes[mine]];
          await inStep(early, late);
          if (both) {
            assert.deepEqual([await early.waiting(), await late.waiting()], [clear, clear]);
            await inStep(early);
          } else {
            assert.deepEqual([await early.waiting(), await late.waiting()], [clear, asked]);
            for (const phone of [a, b]) assert.deepEqual((await saleOn(phone, found)).sale, withThe(said), "the farm's version counts meanwhile");
            assert.equal(await restoreConflict(late.db, farm, await reviewConflict(late.db, farm, true)), true);
          }
          for (const phone of [a, b]) assert.deepEqual((await saleOn(phone, found)).sale, both ? withThe(others[theirs], changes[mine]) : withThe(said));
        });
      }
    }
  }

  test("a form that does not say what it showed writes one fact at most, and nothing over a newer price", async () => {
    const found = await aSale();
    const { a, b } = found;
    const opened = await opens(b, found);
    await ok(saves(a, found, await opens(a, found), changes.price));
    await inStep(a, b);
    await fails(saves(b, found, opened, changes.buyer, { says: false }), "changed");
    assert.deepEqual((await saleOn(b, found)).sale, withThe(changes.price));
    await ok(saves(b, found, await opens(b, found), changes.buyer, { says: false }));
    await inStep(b, a);
    assert.deepEqual((await saleOn(a, found)).sale, withThe(changes.price, changes.buyer));
  });

  test("the same said on both is no question, and what was paid since stays", async () => {
    const found = await aSale();
    const { a, b } = found;
    const opened = await opens(b, found);
    await pays(a, found, 12000);
    await ok(saves(a, found, await opens(a, found), changes.price));
    await inStep(a, b);
    await ok(saves(b, found, opened, { ...changes.price, terms: changes.buyer.terms }));
    await inStep(b, a);
    for (const phone of [a, b]) assert.deepEqual(await saleOn(phone, found), { sale: withThe(changes.price, changes.buyer), owed: 33000 });
  });

  test("that it was paid whole is not said over another price, nor over a payment", async () => {
    for (const change of ["price", "payment"]) {
      const found = await aSale();
      const { a, b } = found;
      const opened = await opens(b, found);
      if (change === "price") await ok(saves(a, found, await opens(a, found), changes.price));
      else await pays(a, found, 12000);
      await inStep(a, b);
      await fails(saves(b, found, opened, { whole: true }), change === "price" ? "changed" : "paidSince");
    }
  });

  test("an animal that died or came back elsewhere is not sold again by a form that was open", async () => {
    const found = await aFarm();
    const [a, b] = [await found.phone(), await found.phone()];
    const { farm, ram } = found;
    const opened = await opens(b, found);
    await ok(recordLeaving(a.db, farm, ram, { kind: "dead", day: "2026-10-02" }));
    await inStep(a, b);
    await fails(recordLeaving(b.db, farm, ram, { expectedSaleId: null, opened, kind: "sold", day: "2026-10-03", salePrice: 80000, terms: null }), "changed");
    // Another day of its death, corrected elsewhere: saved as it was opened, it stays.
    const dead = await opens(b, found);
    await ok(recordLeaving(a.db, farm, ram, { kind: "dead", day: "2026-10-01", opened: await opens(a, found) }));
    await inStep(a, b);
    await ok(recordLeaving(b.db, farm, ram, { expectedSaleId: null, opened: dead, kind: "dead", day: dead.leftOn, salePrice: null, terms: null }));
    await inStep(b, a);
    assert.equal((await opens(a, found)).leftOn, "2026-10-01");
    await ok(putBackInFlock(a.db, farm, ram, { clearSalePrice: true }));
    await inStep(a, b);
    await fails(
      recordLeaving(b.db, farm, ram, { expectedSaleId: null, opened: dead, kind: "dead", day: dead.leftOn, salePrice: null, terms: null }),
      "changed",
    );
  });

  test("the answer to a corrected buyer is lost, and the price is corrected after it: both are there, and nothing is asked", async () => {
    const found = await aSale();
    const { a, b } = found;
    await ok(saves(b, found, await opens(b, found), changes.buyer));
    await losesTheReply(b, "sheep_prices");
    await inStep(a);
    await ok(saves(a, found, await opens(a, found), changes.price));
    await inStep(a, b);
    for (const phone of [a, b]) assert.deepEqual([(await saleOn(phone, found)).sale, await phone.waiting()], [withThe(changes.price, changes.buyer), clear]);
  });

  test("a buyer that was put back after such a request is not corrected a second time by itself", async () => {
    const found = await aSale();
    const { a, b } = found;
    await ok(saves(b, found, await opens(b, found), changes.buyer));
    await losesTheReply(b, "sheep_prices");
    await inStep(a);
    await ok(saves(a, found, await opens(a, found), { price: 95000, terms: { buyer: "Ousmane" } }));
    await inStep(a, b);
    assert.deepEqual((await saleOn(a, found)).sale, withThe(changes.price));
    assert.deepEqual(await b.waiting(), asked, "a person says which it is");
  });

  test("a worker's form writes neither a price nor a name", async () => {
    const found = await aSale();
    const w = await found.phone(found.worker);
    const { a, farm, ram } = found;
    const opened = await opens(w, found);
    assert.deepEqual([opened.salePrice, opened.saleTerms], [null, undefined]);
    await ok(recordLeaving(w.db, farm, ram, { kind: "sold", day: opened.leftOn, expectedSaleId: opened.saleId, opened }));
    assert.deepEqual(await w.waiting(), clear);
    await inStep(a);
    assert.deepEqual((await saleOn(a, found)).sale, usual);
  });
});

describe("what the owner compares before choosing", () => {
  const terms = { received: 50000, buyer: "Ousmane", due: "2026-12-16" };
  const wordsIn = async (language) => {
    const i18n = createInstance();
    await i18n.init({ resources: { en, fr }, lng: language, fallbackLng: "fr", defaultNS: "common", interpolation: { escapeValue: false } });
    const t = (name) => i18n.getFixedT(language, name);
    return { language, t: t("sync"), tFinance: t("finance"), tSpecies: t("species") };
  };
  const plain = (text) => text.replace(/\s/g, " ");
  // Each fact on a line of its own, "Buyer: Fatou / Awa", with a star where the two are not the same.
  const inLines = (facts) => facts.map(({ label, mine, farm, differs }) => plain(`${label}: ${mine || "-"} / ${farm || "-"}${differs ? " *" : ""}`));
  const questionOn = (phone, { farm }) => reviewConflict(phone.db, farm, true);
  const comparedOn = async (phone, found, language = "en") => inLines(factsOf(await questionOn(phone, found), await wordsIn(language)));
  const buyerOn = async (phone, { farm }) => (await readSales(phone.db, farm)).sales[0].buyer;
  const says = async (phone, { farm, ram }, values) => {
    const opened = await readSheepProfile(phone.db, farm, ram);
    const { received, buyer, due = null } = opened.saleTerms;
    await ok(
      recordLeaving(phone.db, farm, ram, {
        ...{ expectedSaleId: opened.saleId, opened, kind: "sold", day: opened.leftOn },
        salePrice: values.price ?? opened.salePrice,
        terms: { received, buyer, due, ...values.terms },
      }),
    );
  };
  async function aSale() {
    const found = await aFarm();
    const [a, b] = [await found.phone(), await found.phone()];
    await sells(a, found, { terms });
    await inStep(a, b);
    return { ...found, a, b };
  }

  for (const [mine, theirs] of [
    ["Buyer South", "Buyer North"],
    ["Buyer South", null],
    [null, "Buyer North"],
  ]) {
    for (const keep of [true, false]) {
      test(`${mine ?? "no buyer"} on this phone and ${theirs ?? "no buyer"} in the farm: both names are there, and ${keep ? "this phone's" : "the farm's"} is on every phone`, async () => {
        const found = await aSale();
        const { a, b, farm, ram } = found;
        await says(a, found, { terms: { buyer: theirs } });
        await says(b, found, { terms: { buyer: mine } });
        await inStep(a, b);
        assert.deepEqual([await a.waiting(), await b.waiting()], [clear, asked]);
        const conflict = await questionOn(b, found);
        assert.deepEqual(
          [conflict.mine, conflict.farm],
          [
            { amount: 80000, received: 50000, buyer: mine, due: "2026-12-16" },
            { amount: 80000, received: 50000, buyer: theirs, due: "2026-12-16" },
          ],
        );
        const name = (buyer, nobody) => buyer ?? nobody;
        assert.deepEqual(await comparedOn(b, found), [
          `Buyer: ${name(mine, "Buyer not named")} / ${name(theirs, "Buyer not named")} *`,
          "Sale price: 80,000 FCFA / 80,000 FCFA",
          "Received on the day of the sale: 50,000 FCFA / 50,000 FCFA",
          "Rest to be paid by: Dec 16, 2026 / Dec 16, 2026",
        ]);
        assert.deepEqual(await comparedOn(b, found, "fr"), [
          `Acheteur: ${name(mine, "Acheteur non nommé")} / ${name(theirs, "Acheteur non nommé")} *`,
          "Prix de vente: 80 000 FCFA / 80 000 FCFA",
          "Reçu le jour de la vente: 50 000 FCFA / 50 000 FCFA",
          "Reste à payer au plus tard le: 16 déc. 2026 / 16 déc. 2026",
        ]);
        // The banner, before it is opened, says what is not the same and nothing else.
        assert.deepEqual(inShort(factsOf(conflict, await wordsIn("en"))), {
          phone: name(mine, "Buyer not named"),
          farm: name(theirs, "Buyer not named"),
        });
        assert.equal(await (keep ? keepAmount : restoreConflict)(b.db, farm, conflict), true);
        await inStep(b, a);
        const chosen = keep ? mine : theirs;
        for (const phone of [a, b]) assert.deepEqual([await buyerOn(phone, found), await phone.waiting()], [chosen, clear]);
        const [price] = await serverRows(server, "sheep_prices", `sheep_id = '${ram}'`);
        assert.deepEqual([price.sale_price, JSON.parse(price.sale_terms).buyer], [80000, chosen]);
      });
    }
  }

  // Only the name is in question: what else the farm says by then is on both sides, and stays whoever is right.
  for (const [what, change, line] of [
    ["another name", { terms: { buyer: "Buyer East" } }, "Buyer: Buyer South / Buyer East *"],
    ["another price", { price: 90000 }, "Sale price: 90,000 FCFA / 90,000 FCFA"],
    ["another day to pay by", { terms: { due: "2026-12-18" } }, "Rest to be paid by: Dec 18, 2026 / Dec 18, 2026"],
  ]) {
    for (const keep of [true, false]) {
      test(`${what} reaches the phone while the owner compares: ${keep ? "keeping theirs" : "taking the farm's"} does nothing before they have seen it`, async () => {
        const found = await aSale();
        const { a, b, farm } = found;
        await says(a, found, { terms: { buyer: "Buyer North" } });
        await says(b, found, { terms: { buyer: "Buyer South" } });
        await inStep(a, b);
        const seen = await questionOn(b, found);
        await says(a, found, change);
        await a.connect();
        await b.connect();
        const choose = keep ? keepAmount : restoreConflict;
        assert.equal(await choose(b.db, farm, seen), false, "the versions that were looked at are not the ones there are");
        assert.deepEqual(await b.waiting(), asked);
        const now = await questionOn(b, found);
        assert.notDeepEqual(now, seen, "the card says that the farm has changed");
        assert.ok((await comparedOn(b, found)).includes(line), (await comparedOn(b, found)).join("; "));
        const [farms] = (await readSales(a.db, farm)).sales;
        assert.equal(await choose(b.db, farm, now), true);
        await inStep(b, a);
        for (const phone of [a, b]) {
          const [sale] = (await readSales(phone.db, farm)).sales;
          const facts = ({ price, received, buyer, due, owed }) => ({ price, received, buyer, due, owed });
          assert.deepEqual([facts(sale), await phone.waiting()], [{ ...facts(farms), ...(keep ? { buyer: "Buyer South" } : {}) }, clear]);
        }
      });
    }
  }

  // The same when the farm says it in one go with the other name: what this phone's person left as it was is not in question.
  for (const [what, change, lines] of [
    ["another price", { price: 90000 }, ["Sale price: 90,000 FCFA / 90,000 FCFA"]],
    ["more that was received", { terms: { received: 60000 } }, ["Received on the day of the sale: 60,000 FCFA / 60,000 FCFA"]],
    ["another day to pay by", { terms: { due: "2026-12-18" } }, ["Rest to be paid by: Dec 18, 2026 / Dec 18, 2026"]],
    [
      "all three",
      { price: 90000, terms: { received: 60000, due: null } },
      [
        "Sale price: 90,000 FCFA / 90,000 FCFA",
        "Received on the day of the sale: 60,000 FCFA / 60,000 FCFA",
        "Rest to be paid by: no day to pay by / no day to pay by",
      ],
    ],
  ]) {
    for (const keep of [true, false]) {
      test(`another name and ${what}, corrected together on the other phone: only the name is asked about, and ${keep ? "this phone's name" : "the farm's"} brings nothing back`, async () => {
        const found = await aSale();
        const { a, b, farm, ram } = found;
        await says(a, found, { ...change, terms: { ...change.terms, buyer: "Buyer North" } });
        await says(b, found, { terms: { buyer: "Buyer South" } });
        await inStep(a, b);
        assert.deepEqual([await a.waiting(), await b.waiting()], [clear, asked]);
        const conflict = await questionOn(b, found);
        const compared = await comparedOn(b, found);
        assert.deepEqual(
          compared.filter((line) => line.endsWith(" *")),
          ["Buyer: Buyer South / Buyer North *"],
          compared.join("; "),
        );
        for (const line of lines) assert.ok(compared.includes(line), compared.join("; "));
        assert.deepEqual(inShort(factsOf(conflict, await wordsIn("en"))), { phone: "Buyer South", farm: "Buyer North" });
        assert.equal(await (keep ? keepAmount : restoreConflict)(b.db, farm, conflict), true);
        await inStep(b, a);
        const [price] = await serverRows(server, "sheep_prices", `sheep_id = '${ram}'`);
        const { received, buyer, due } = JSON.parse(price.sale_terms);
        const expected = { price: 80000, received: 50000, due: "2026-12-16", ...change.terms, ...(change.price ? { price: change.price } : {}) };
        assert.deepEqual({ price: price.sale_price, received, due, buyer }, { ...expected, buyer: keep ? "Buyer South" : "Buyer North" });
        for (const phone of [a, b]) {
          const [sale] = (await readSales(phone.db, farm)).sales;
          assert.deepEqual(
            [sale.price, sale.received, sale.due ?? null, sale.buyer, await phone.waiting()],
            [expected.price, expected.received, expected.due, buyer, clear],
          );
        }
      });
    }
  }

  test("what a payment is: each side in words, also when the money was given back", async () => {
    const found = await aFarm();
    const [a, b, w] = [await found.phone(), await found.phone(), await found.phone(found.worker)];
    await sells(a, found);
    await inStep(a, b, w);
    const payment = await pays(a, found, 20000);
    await ok(putBackInFlock(w.db, found.farm, found.ram, { clearSalePrice: false }));
    await inStep(w, a, b);
    await ok(settles(a, found, payment));
    await ok(removeEntry(b.db, found.farm, payment));
    await inStep(a, b);
    assert.deepEqual(await comparedOn(b, found), [
      "What this payment is: The money was given back / Another income of the farm *",
      "Amount: 20,000 FCFA / 20,000 FCFA",
      "Day: Oct 10, 2026 / Oct 10, 2026",
      "For: #R-1 / #R-1",
    ]);
    assert.equal((await comparedOn(b, found, "fr"))[0], "Ce qu'est ce paiement: L'argent a été rendu / Une autre recette de la ferme *");
  });

  test("an entry: what it is for, for whom, on which day and its notes, and one that was removed says nothing more", async () => {
    const found = await aFarm();
    const { farm, ram, owner } = found;
    const [a, b] = [await found.phone(), await found.phone()];
    const milk = { category: "milk", amount: 5000, day: "2026-12-05", sheepId: null, species: null, notes: null };
    const id = randomUUID();
    await ok(createEntry(a.db, { ...milk, id, farmId: farm, userId: owner, kind: "income" }));
    await inStep(a, b);
    const first = { ...milk, category: "manure", day: "2026-12-06", species: "poultry", notes: "By lorry" };
    await ok(correctEntry(a.db, farm, id, { ...first, opened: milk }));
    await ok(correctEntry(b.db, farm, id, { ...milk, amount: 7000, sheepId: ram, opened: milk }));
    await inStep(a, b);
    assert.deepEqual(await comparedOn(b, found), [
      "Amount: 7,000 FCFA / 5,000 FCFA *",
      "Category: Milk / Manure *",
      "Day: Dec 5, 2026 / Dec 6, 2026 *",
      "For: #R-1 / Poultry *",
    ]);
    assert.equal(await restoreConflict(b.db, farm, await questionOn(b, found)), true);
    await inStep(b, a);
    await ok(removeEntry(a.db, farm, id));
    await ok(correctEntry(b.db, farm, id, { ...first, amount: 9000, opened: first }));
    await inStep(a, b);
    const facts = factsOf(await questionOn(b, found), await wordsIn("en"));
    assert.deepEqual(inLines(facts).slice(0, 2), ["Amount: 9,000 FCFA / Removed *", "Category: Manure / - *"]);
    assert.equal(plain(inShort(facts).farm), "Removed");
  });

  test("what an animal was bought for, and what a feed cost", async () => {
    const found = await aFarm();
    const { farm, ram, owner } = found;
    const [a, b] = [await found.phone(), await found.phone()];
    for (const [phone, purchasePrice] of [
      [a, 35000],
      [b, 40000],
    ]) {
      const opened = await readSheepEntry(phone.db, farm, ram);
      await ok(correctSheep(phone.db, farm, ram, { ...opened, purchaseDay: "2026-12-02", purchasePrice, opened }));
    }
    await inStep(a, b);
    assert.deepEqual(await comparedOn(b, found), ["Purchase price: 40,000 FCFA / 35,000 FCFA *"]);
    assert.equal(await restoreConflict(b.db, farm, await questionOn(b, found)), true);
    const hay = await addFeedItem(server, owner, farm, { name: "Hay" });
    const purchase = await addFeedMovement(server, owner, farm, hay, { kind: "purchase", quantity: 100, recorded_on: "2026-12-03" });
    await inStep(b, a);
    for (const [phone, cost] of [
      [a, 20000],
      [b, 25000],
    ]) {
      await ok(correctMovement(phone.db, farm, purchase, { quantity: 100, day: "2026-12-03", species: null, notes: null, cost }));
    }
    await inStep(a, b);
    assert.deepEqual(await comparedOn(b, found), ["Cost: 25,000 FCFA / 20,000 FCFA *"]);
  });

  test("a price for a sale that another one has replaced: whose sale each amount is of", async () => {
    const found = await aFarm();
    const { farm, ram } = found;
    const [a, b, w] = [await found.phone(), await found.phone(), await found.phone(found.worker)];
    await ok(recordLeaving(w.db, farm, ram, { kind: "sold", day: "2026-10-01" }));
    await inStep(w, a, b);
    await sells(a, found);
    await ok(putBackInFlock(b.db, farm, ram, { clearSalePrice: true }));
    await ok(recordLeaving(b.db, farm, ram, { kind: "sold", day: "2026-10-05", salePrice: 70000, terms: null }));
    await inStep(b, a);
    const conflict = await questionOn(a, found);
    assert.equal(conflict.saleChanged, 1);
    assert.deepEqual(await comparedOn(a, found), [
      "Buyer: Ousmane / Buyer not named *",
      "Sale price: 80,000 FCFA / 70,000 FCFA *",
      "Received on the day of the sale: 50,000 FCFA / All of it *",
      "Rest to be paid by: no day to pay by / None",
      "Sold on: Another sale / Oct 5, 2026 *",
    ]);
  });
});
