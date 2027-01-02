// Checks that a change the farm has not accepted can be put off without anything being decided: it
// stays on this phone, not applied, the farm keeps what it has, and it is found again after a
// restart. Using this phone's version and discarding it are two other things, each with its own end.
// On a real Postgres with the migrations, and on phones that are each a real SQLite.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { after, before, describe, test } from "node:test";

import { readSales } from "../../features/farm/finance/finance-records.ts";
import { readSheepProfile, recordLeaving } from "../../features/sheep/sheep-records.ts";
import { createLocalDatabase } from "../db/local-database.ts";
import { migrate } from "../db/migrate.ts";
import { localSchema } from "../db/schema.ts";
import { openNodeDatabase } from "../db/testing/node-sqlite.mjs";
import { canPutOff, keepAmount, readReviews, restoreConflict, reviewConflict, saidBy } from "./conflicts.ts";
import { countWaiting } from "./local-changes.ts";
import { syncAccount } from "./sync.ts";
import { farmWithPhones, nothingWaits, ok } from "./testing/farm-with-phones.mjs";
import { addSheep, changesFor, newServer, pagesFor, serverRows } from "./testing/phone-and-server.mjs";

const oneAsked = { waiting: 0, refused: 1 };

let server;
before(async () => {
  server = await newServer();
});
after(() => server.close());

// A phone whose database is a file: closed and opened again, it is the same phone after a restart.
function phoneOnDisk(t, user) {
  const file = `.scratch-put-off-${randomUUID()}.db`;
  let opened;
  const phone = {
    user,
    async start() {
      opened = openNodeDatabase(file);
      phone.db = createLocalDatabase(opened.driver);
      await migrate(phone.db, localSchema);
    },
    async restart() {
      opened.connection.close();
      await phone.start();
    },
    connect: async () =>
      assert.deepEqual(await syncAccount(phone.db, { sendChange: changesFor(server, user), fetchPage: pagesFor(server, user) }, user), { ok: true }),
    waiting: () => countWaiting(phone.db, user),
  };
  t.after(() => {
    opened.connection.close();
    for (const end of ["", "-wal", "-shm", "-journal"]) rmSync(`${file}${end}`, { force: true });
  });
  return phone;
}

// Two phones of the owner that say two prices of one sale: the first one is the farm's, and the other waits for its person.
async function twoPrices(t, { mine = 45000, theirs = 50000 } = {}) {
  const found = await farmWithPhones(server);
  const { owner, farm } = found;
  const sheep = await addSheep(server, owner, farm, { tag_number: "R-1", sex: "male" });
  const [a, b] = [await found.phone(), phoneOnDisk(t, owner)];
  await b.start();
  await b.connect();
  await ok(recordLeaving(a.db, farm, sheep, { kind: "sold", day: "2026-12-10" }));
  await found.inStep(a, b);
  const says = async (phone, price) => {
    const opened = await readSheepProfile(phone.db, farm, sheep);
    await ok(recordLeaving(phone.db, farm, sheep, { kind: "sold", day: opened.leftOn, expectedSaleId: opened.saleId, opened, salePrice: price }));
  };
  await says(a, theirs);
  await says(b, mine);
  await a.connect();
  await b.connect();
  assert.deepEqual(await b.waiting(), oneAsked);
  const priceOn = async (phone) => (await readSales(phone.db, farm)).sales[0].price;
  const farms = async () => (await serverRows(server, "sheep_prices", `sheep_id = '${sheep}'`))[0].sale_price;
  return { ...found, sheep, a, b, says, priceOn, farms };
}

// What the phone keeps of what was put off, as it is written down and read again.
const written = (putOff) => JSON.parse(JSON.stringify(putOff));
const putOffNow = (conflict) => written({ [conflict.id]: saidBy(conflict) });

describe("a price that was put off", () => {
  test("is not applied: every phone keeps the accepted one, over a restart and any number of syncs, and it is found again", async (t) => {
    const { farm, a, b, priceOn, farms } = await twoPrices(t);
    const { next: conflict, later: none } = await readReviews(b.db, farm, true, {});
    assert.deepEqual([conflict.amount, conflict.serverAmount, canPutOff(conflict), none], [45000, 50000, true, []]);
    const putOff = putOffNow(conflict);
    for (let round = 0; round < 3; round += 1) {
      const { next, later } = await readReviews(b.db, farm, true, putOff);
      assert.deepEqual([next, later], [null, [conflict]], "it is asked about no more, and is still there to be reviewed");
      assert.deepEqual(await b.waiting(), oneAsked, "and it is still counted as something that was not accepted");
      assert.deepEqual([await farms(), await priceOn(a), await priceOn(b)], [50000, 50000, 50000]);
      await b.restart();
      await b.connect();
      await a.connect();
    }
  });

  test("is kept beside the phone's database, which a sign-out empties, so that neither the amounts nor the buyer are in it", async (t) => {
    const { farm, sheep, b } = await twoPrices(t);
    const { next } = await readReviews(b.db, farm, true, {});
    const sameWithABuyer = { ...next, mine: { ...next.mine, buyer: "Ousmane" } };
    for (const conflict of [next, sameWithABuyer]) {
      const [[id, mark], ...others] = Object.entries(putOffNow(conflict));
      assert.deepEqual([id, others], [sheep, []]);
      assert.match(mark, /^[0-9a-f-]{36}$/);
    }
    assert.notEqual(saidBy(next), saidBy(sameWithABuyer), "and yet another word is another mark");
    assert.equal(saidBy(next), saidBy(structuredClone(next)));
  });

  test("is asked about anew once the farm says something else, and the old answer goes with it", async (t) => {
    const { farm, a, b, says } = await twoPrices(t);
    const { next: seen } = await readReviews(b.db, farm, true, {});
    const putOff = putOffNow(seen);
    await says(a, 52000);
    await a.connect();
    await b.connect();
    const { next, later } = await readReviews(b.db, farm, true, putOff);
    assert.deepEqual([next.amount, next.serverAmount, later], [45000, 52000, []]);
    // Whoever still has the old question open decides nothing with it.
    assert.deepEqual([await keepAmount(b.db, farm, seen), await restoreConflict(b.db, farm, seen)], [false, false]);
    assert.deepEqual((await readReviews(b.db, farm, true, putOffNow(next))).later, [next]);
  });

  test("becomes the farm's when its person uses it, and only then", async (t) => {
    const { farm, a, b, priceOn, farms } = await twoPrices(t);
    const { next } = await readReviews(b.db, farm, true, {});
    const [conflict] = (await readReviews(b.db, farm, true, putOffNow(next))).later;
    assert.equal(await farms(), 50000);
    assert.equal(await keepAmount(b.db, farm, conflict), true);
    await b.connect();
    await a.connect();
    assert.deepEqual([await farms(), await priceOn(a), await priceOn(b)], [45000, 45000, 45000]);
    assert.deepEqual([await a.waiting(), await b.waiting()], [nothingWaits, nothingWaits]);
    assert.deepEqual(await readReviews(b.db, farm, true, putOffNow(next)), { next: null, later: [] }, "what was put off is settled");
  });

  test("is gone when its person discards it, and the farm's stays", async (t) => {
    const { farm, a, b, priceOn, farms } = await twoPrices(t);
    const { next } = await readReviews(b.db, farm, true, {});
    const [conflict] = (await readReviews(b.db, farm, true, putOffNow(next))).later;
    assert.equal(await restoreConflict(b.db, farm, conflict), true);
    await b.connect();
    await a.connect();
    assert.deepEqual([await farms(), await priceOn(a), await priceOn(b)], [50000, 50000, 50000]);
    assert.deepEqual(await b.waiting(), nothingWaits);
    assert.deepEqual(await readReviews(b.db, farm, true, putOffNow(next)), { next: null, later: [] });
  });
});

test("one that was put off does not hide the next one, each is decided by itself, and a worker is asked about no money", async () => {
  const found = await farmWithPhones(server);
  const { owner, farm } = found;
  const rams = [];
  for (const tag of ["R-1", "R-2"]) rams.push(await addSheep(server, owner, farm, { tag_number: tag, sex: "male" }));
  const [a, b] = [await found.phone(), await found.phone()];
  for (const ram of rams) await ok(recordLeaving(a.db, farm, ram, { kind: "sold", day: "2026-12-10" }));
  await found.inStep(a, b);
  for (const [phone, price] of [
    [a, 50000],
    [b, 45000],
  ]) {
    for (const ram of rams) {
      const opened = await readSheepProfile(phone.db, farm, ram);
      await ok(recordLeaving(phone.db, farm, ram, { kind: "sold", day: opened.leftOn, expectedSaleId: opened.saleId, opened, salePrice: price }));
    }
  }
  await a.connect();
  await b.connect();
  assert.deepEqual(await b.waiting(), { waiting: 0, refused: 2 });

  const { next: first } = await readReviews(b.db, farm, true, {});
  const one = putOffNow(first);
  const { next: second, later } = await readReviews(b.db, farm, true, one);
  assert.notEqual(second.id, first.id);
  assert.deepEqual(later, [first]);
  const both = written({ ...one, ...putOffNow(second) });
  const reviews = await readReviews(b.db, farm, true, both);
  assert.equal(reviews.next, null);
  assert.deepEqual(new Set(reviews.later.map(({ id }) => id)), new Set(rams));
  assert.deepEqual(await readReviews(b.db, farm, false, both), { next: null, later: [] }, "none of it is even read for a worker");

  // The first is discarded and the second used: neither takes the other with it.
  assert.equal(await restoreConflict(b.db, farm, first), true);
  assert.deepEqual((await readReviews(b.db, farm, true, both)).later, [second]);
  assert.equal(await keepAmount(b.db, farm, second), true);
  await found.inStep(b, a);
  const prices = Object.fromEntries((await serverRows(server, "sheep_prices", `farm_id = '${farm}'`)).map((row) => [row.sheep_id, row.sale_price]));
  assert.deepEqual(prices, { [first.id]: 50000, [second.id]: 45000 });
  assert.deepEqual(await b.waiting(), nothingWaits);
});

test("only what is compared where it is shown can be put off: the rest leads to its page, whatever the phone has kept", async () => {
  const kinds = { check: true, price: true, feed: true, entry: true, weight: false, health: false, mating: false, wash: false, task: false };
  for (const [type, expected] of Object.entries(kinds)) assert.equal(canPutOff({ type }), expected, type);

  const found = await farmWithPhones(server);
  const { owner, worker, farm } = found;
  const ewe = await addSheep(server, owner, farm, { tag_number: "E-1" });
  const [a, b] = [await found.phone(), await found.phone(worker)];
  await found.inStep(a, b);
  const id = randomUUID();
  await b.db.run(
    `insert into sheep_weight_records (id, farm_id, sheep_id, weight_kg, measured_on, created_at, local_state, local_error)
     values (?, ?, ?, 40, '2026-12-10', '2026-12-10T08:00:00.000Z', 'refused', '{"code":"conflict"}')`,
    [id, farm, ewe],
  );
  const conflict = await reviewConflict(b.db, farm, false);
  assert.deepEqual([conflict.type, conflict.id], ["weight", id]);
  assert.deepEqual(await readReviews(b.db, farm, false, putOffNow(conflict)), { next: conflict, later: [] });
  // Nor does anything unreadable that a phone could hold hide what is there.
  assert.deepEqual(await readReviews(b.db, farm, false, { [id]: "", nobody: "{}" }), { next: conflict, later: [] });
});
