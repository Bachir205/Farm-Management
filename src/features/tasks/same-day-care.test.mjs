// Checks the reminder of a care whose day two people corrected, each without knowing of the
// other: it is on every phone and on the server, in the tasks, on the flock and in the
// reports, whoever was first and whatever was refused. And the last day before a feed is low.
// Each phone is a real SQLite, and the server a real Postgres in memory with the migrations.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { countWaiting } from "../../lib/sync/local-changes.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import {
  addFeedItem,
  addFeedMovement,
  addSheep,
  changesFor,
  createFarm,
  join,
  newServer,
  openPhone,
  pagesFor,
} from "../../lib/sync/testing/phone-and-server.mjs";
import { readFeedOverview } from "../farm/feed/feed-records.ts";
import { readFlockReport, readSheepReport } from "../farm/reports/report-records.ts";
import { reminderItems } from "../notifications/reminder-items.ts";
import { correctHealth, readHealthEntry, readHealthFlags, recordHealth, undoHealthChange } from "../sheep/health-records.ts";
import { readBoard } from "./task-records.ts";

const today = "2026-12-14";
const due = "2026-12-15";
const ok = async (writing) => assert.equal((await writing).ok, true);

let server;
before(async () => {
  server = await newServer();
});
after(() => server.close());

async function twoPhones() {
  const [owner, worker] = [randomUUID(), randomUUID()];
  await server.query("insert into auth.users (id) values ($1), ($2)", [owner, worker]);
  const farm = await createFarm(server, owner, "Baobab");
  await join(server, owner, farm, worker, "Moussa");
  const ewe = await addSheep(server, owner, farm, { tag_number: "0101" });
  const phone = async (user) => {
    const db = await openPhone();
    const sync = async () =>
      assert.deepEqual(await syncAccount(db, { sendChange: changesFor(server, user), fetchPage: pagesFor(server, user) }, user), { ok: true });
    await sync();
    return { user, db, sync };
  };
  return { farm, ewe, owner: await phone(owner), worker: await phone(worker) };
}
async function inStep(...phones) {
  for (let round = 0; round < 3; round += 1) {
    for (const phone of phones) await phone.sync();
  }
}

describe("a care with a next day, and another one of the same day without", () => {
  // Of one day the care that was noted last counts. The first one was noted before the other:
  // on the 10th with it, it leaves the reminder. On the 11th it is the last, and ends it.
  for (const [first, days, refused] of [
    ["owner", { owner: "2026-12-10", worker: "2026-12-11" }, "worker"],
    ["worker", { owner: "2026-12-11", worker: "2026-12-10" }, "owner"],
  ]) {
    test(`the ${first} corrects the day first: the reminder is everywhere, also where the other correction was refused`, async () => {
      const found = await twoPhones();
      const { farm, ewe, owner, worker } = found;
      const event = randomUUID();
      const note = (id, day, nextDueOn, at) =>
        ok(
          recordHealth(owner.db, {
            ...{ id, farmId: farm, sheepId: ewe, userId: owner.user, day, kind: "vaccination", title: "PPR", nextDueOn },
            ...{ withdrawalUntil: null, notes: null, at: `2026-12-12T${at}:00.000Z` },
          }),
        );
      await note(event, "2026-12-09", null, "09:00");
      await note(randomUUID(), "2026-12-10", due, "10:00");
      await inStep(owner, worker);
      for (const [name, phone] of Object.entries({ owner, worker })) {
        const opened = await readHealthEntry(phone.db, farm, event);
        await ok(correctHealth(phone.db, farm, event, { ...opened, opened, day: days[name] }));
      }
      await inStep(found[first], found[refused]);

      const said = async ({ db }) => ({
        tasks: (await readBoard(db, farm, today)).week.filter((item) => item.source === "health").map((item) => item.day),
        reminders: reminderItems(await readBoard(db, farm, today))
          .filter((item) => item.kind === "care")
          .map((item) => item.day),
        flock: (await readFlockReport(db, farm, "2026-12", today)).toCome.map((item) => item.day),
        animal: (await readSheepReport(db, farm, ewe, today)).care.map((item) => item.next).filter(Boolean),
        flag: (await readHealthFlags(db, farm, today))[ewe] !== undefined,
      });
      const everywhere = { tasks: [due], reminders: [due], flock: [due], animal: [due], flag: true };
      const onTheServer = async () =>
        (await server.query("select day::text as day from private.reminder_items($1, $2) where kind = 'care'", [farm, today])).rows.map((row) => row.day);
      assert.deepEqual(await onTheServer(), [due]);
      assert.deepEqual(await said(found[first]), everywhere);
      assert.deepEqual(await said(found[refused]), everywhere, "by what the farm has, and not by what was refused");
      assert.deepEqual(await countWaiting(found[refused].db, found[refused].user), { waiting: 0, refused: 1 });

      // Given up, everything is as before.
      assert.equal(await undoHealthChange(found[refused].db, event), true);
      await inStep(owner, worker);
      for (const phone of [owner, worker]) assert.deepEqual(await said(phone), everywhere);
      assert.deepEqual(await onTheServer(), [due]);
    });
  }
});

describe("the last day before a feed runs low", () => {
  test("whole days are counted the same on the phone and on the server, up to the last hundredth", async () => {
    const { farm, owner } = await twoPhones();
    const warning = 14;
    const lowOnTheServer = async (feed) =>
      (await server.query("select state, details ->> 'days' as days from private.reminder_items($1, $2) where item_key = $3", [farm, today, `feed:${feed}`]))
        .rows[0] ?? null;
    // What is left, what goes in a day, and how many whole days that is.
    for (const [left, daily, days] of [
      [16.5, 1.1, 15],
      [16.49, 1.1, 14],
      [15.4, 1.1, 14],
      [15.39, 1.1, 13],
      [4.5, 0.3, 15],
      [4.2, 0.3, 14],
      [1.05, 0.07, 15],
      [150, 10, 15],
      [149.99, 10, 14],
    ]) {
      const feed = await addFeedItem(server, owner.user, farm, { name: `Hay ${left}`, low_stock_days: warning });
      const kilograms = Math.round((left + daily) * 100) / 100;
      await addFeedMovement(server, owner.user, farm, feed, { kind: "purchase", quantity: kilograms, recorded_on: today });
      await addFeedMovement(server, owner.user, farm, feed, { kind: "usage", quantity: daily, recorded_on: today });
      await owner.sync();
      const { stock, state } = (await readFeedOverview(owner.db, farm, today)).stocks.find(({ item }) => item.id === feed);
      const isLow = days <= warning;
      assert.deepEqual([stock, state.daysLeft, state.status], [left, days, isLow ? "low" : "ok"], `${left} at ${daily} a day`);
      const there = await lowOnTheServer(feed);
      assert.deepEqual(there && [there.state, Number(there.days)], isLow ? ["low", days] : null, `${left} at ${daily} a day, on the server`);
    }
  });
});
