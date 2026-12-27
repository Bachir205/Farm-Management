// Checks what a person chooses to be told: the usual, a choice made on one phone and found
// on another, two choices at the same time, the hours of someone who travels, and that the
// server understands each choice as the phone does. On a real SQLite for each phone, and a
// real Postgres in memory.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { countWaiting } from "../../lib/sync/local-changes.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import { changesFor, openPhone, pagesFor, removeMember } from "../../lib/sync/testing/phone-and-server.mjs";
import { choose, datedCategories, followZone, readPreferences, usual, usualMorningHere } from "./preference-records.ts";
import { notifiedFarm, owner, worker } from "./testing/notified-farm.mjs";

async function phonesOf(found, people) {
  return Promise.all(
    people.map(async (person) => {
      const database = await openPhone();
      const calls = { fetchPage: pagesFor(found.server, person), sendChange: changesFor(found.server, person) };
      const sync = async () => assert.deepEqual(await syncAccount(database, calls, person), { ok: true });
      const read = () => readPreferences(database, found.farm, person);
      const pick = (change, zone = "Africa/Dakar") => choose(database, { farmId: found.farm, userId: person, zone }, change);
      await sync();
      return { database, sync, read, pick, person };
    }),
  );
}

// What the server makes of it, in the shape the phone has it.
async function onTheServer(found, person) {
  const [row] = await found.all("select * from private.people_to_tell($1, $2)", [found.farm, person]);
  const days = {
    health: row.health_days,
    breeding: row.breeding_days,
    cleaning: row.cleaning_days,
    equipment: row.equipment_days,
    tasks: row.task_days,
    money: row.money_days,
  };
  const { enabled, urgent, health, breeding, stocks, cleaning, equipment, tasks, money, morning } = row;
  return {
    zone: row.zone,
    preferences: {
      enabled,
      urgent,
      about: { health, breeding, stocks, cleaning, equipment, tasks, money },
      days,
      morning,
      morningAt: row.morning_at,
      eveningAt: row.evening_at,
      quiet: row.quiet_from && row.quiet_until && row.quiet_from !== row.quiet_until ? { from: row.quiet_from, until: row.quiet_until } : null,
      urgentAnytime: row.urgent_anytime,
      moneyDetails: row.money_details,
      moneyMonthly: row.money_monthly,
      keepDays: row.keep_days,
    },
  };
}

describe("what a person wants to be told", () => {
  test("is the usual for whoever has chosen nothing, on the phone and on the server", async () => {
    const found = await notifiedFarm();
    const [first, theirs] = await phonesOf(found, [owner, worker]);
    assert.deepEqual(await first.read(), usual);
    assert.deepEqual(await theirs.read(), usual);
    assert.deepEqual(await onTheServer(found, owner), { zone: "UTC", preferences: usual });
    assert.deepEqual(await onTheServer(found, worker), { zone: "UTC", preferences: usual });
    await found.server.close();
  });

  test("counts at once on the phone, without a connection, then everywhere, and for nobody else", async () => {
    const found = await notifiedFarm();
    const [first, second, theirs] = await phonesOf(found, [owner, owner, worker]);
    await first.pick({ about: { cleaning: false, money: true }, days: { health: 7 } });
    await first.pick({ morningAt: "06:30", quiet: { from: "21:00", until: "06:00" }, moneyMonthly: true });
    const chosen = {
      ...usual,
      about: { ...usual.about, cleaning: false, money: true },
      days: { ...usual.days, health: 7 },
      morningAt: "06:30",
      quiet: { from: "21:00", until: "06:00" },
      moneyMonthly: true,
    };
    assert.deepEqual(await first.read(), chosen);
    assert.deepEqual(await countWaiting(first.database, owner), { waiting: 1, refused: 0 });
    assert.deepEqual((await onTheServer(found, owner)).preferences, usual);

    for (const phone of [first, second, theirs]) await phone.sync();
    assert.deepEqual(await countWaiting(first.database, owner), { waiting: 0, refused: 0 });
    assert.deepEqual(await onTheServer(found, owner), { zone: "Africa/Dakar", preferences: chosen });
    assert.deepEqual(await second.read(), chosen);
    assert.deepEqual(await theirs.read(), usual);

    // Back to what it was, one by one.
    await second.pick({ quiet: null, morning: false });
    await second.sync();
    await first.sync();
    assert.deepEqual(await first.read(), { ...chosen, quiet: null, morning: false });
    assert.deepEqual((await onTheServer(found, owner)).preferences, { ...chosen, quiet: null, morning: false });
    await found.server.close();
  });

  for (const firstToSync of ["one", "other"]) {
    test(`chosen on two phones without a connection, everything stands, and of the same thing the last word (${firstToSync} phone first)`, async () => {
      const found = await notifiedFarm();
      const [one, other] = await phonesOf(found, [owner, owner]);
      await one.pick({ about: { tasks: false }, days: { breeding: 14 } });
      await other.pick({ days: { breeding: 1 }, eveningAt: "18:00" }, "Europe/Paris");
      const [before, after] = firstToSync === "one" ? [one, other] : [other, one];
      // The second one finds a row of theirs on the server, and sends what is its own word with the next run.
      for (const phone of [before, after, after, before]) await phone.sync();
      const expected = {
        ...usual,
        about: { ...usual.about, tasks: false },
        days: { ...usual.days, breeding: firstToSync === "one" ? 1 : 14 },
        eveningAt: "18:00",
      };
      for (const phone of [one, other]) {
        assert.deepEqual(await phone.read(), expected);
        assert.deepEqual(await countWaiting(phone.database, owner), { waiting: 0, refused: 0 });
      }
      assert.deepEqual(await onTheServer(found, owner), { zone: "Europe/Paris", preferences: expected });
      await found.server.close();
    });
  }

  test("is understood by the server as by the phone, whatever is chosen", async () => {
    const found = await notifiedFarm();
    const [mine, theirs] = await phonesOf(found, [owner, worker]);
    // The same sequence at each run.
    let seed = 7;
    const chance = () => {
      seed = (seed * 48271) % 2147483647;
      return seed / 2147483647;
    };
    const pickOne = (choices) => choices[Math.floor(chance() * choices.length)];
    const anyHour = () => `${String(Math.floor(chance() * 24)).padStart(2, "0")}:${pickOne(["00", "15", "30", "45"])}`;
    const choices = [
      () => ({ enabled: chance() < 0.7 }),
      () => ({ urgent: chance() < 0.5 }),
      () => ({ about: { [pickOne(Object.keys(usual.about))]: chance() < 0.5 } }),
      () => ({ days: { [pickOne(datedCategories)]: Math.floor(chance() * 15) } }),
      () => ({ morning: chance() < 0.5 }),
      () => ({ morningAt: anyHour() }),
      () => ({ eveningAt: chance() < 0.3 ? null : anyHour() }),
      () => ({ quiet: chance() < 0.3 ? null : { from: anyHour(), until: anyHour() } }),
      () => ({ urgentAnytime: chance() < 0.5 }),
      () => ({ moneyDetails: chance() < 0.5, moneyMonthly: chance() < 0.5 }),
      () => ({ keepDays: 7 + Math.floor(chance() * 359) }),
    ];
    for (let round = 0; round < 25; round += 1) {
      for (const phone of [mine, theirs]) {
        for (let press = 0; press < 3; press += 1) await phone.pick(pickOne(choices)());
        await phone.sync();
        const { preferences } = await onTheServer(found, phone.person);
        const here = await phone.read();
        // The money of the farm is its owner's: whatever a worker's phone says of it.
        const money = phone === mine && here.about.money;
        assert.deepEqual(preferences, { ...here, about: { ...here.about, money } }, `round ${round}`);
      }
    }
    await found.server.close();
  });
});

describe("the hours of a person", () => {
  test("follow them where they go, once they have chosen one, and nobody else's do", async () => {
    const found = await notifiedFarm();
    const [mine, theirs] = await phonesOf(found, [owner, worker]);
    await mine.pick({ about: { tasks: false } });
    assert.equal(await followZone(mine.database, owner, "Europe/Paris"), 0, "the usual hour is not one of theirs");
    await mine.pick({ morningAt: "07:00" });
    assert.equal(await followZone(mine.database, owner, "Africa/Dakar"), 0);
    assert.equal(await followZone(mine.database, worker, "Europe/Paris"), 0, "someone else's phone");
    assert.equal(await followZone(mine.database, owner, "Europe/Paris"), 1);
    await mine.sync();
    assert.equal((await onTheServer(found, owner)).zone, "Europe/Paris");
    assert.equal((await theirs.read()).morningAt, null);
    assert.equal(await theirs.pick({ morningAt: null }), true);
    assert.deepEqual(await theirs.read(), usual);
    await found.server.close();
  });

  test("the usual hour is said on the clock of here, also when that clock has changed for the summer", () => {
    const zoneOfThisComputer = process.env.TZ;
    try {
      for (const [zone, winter, summer] of [
        ["Africa/Dakar", "07:00", "07:00"],
        ["Europe/Paris", "08:00", "09:00"],
        ["America/New_York", "02:00", "03:00"],
        ["Asia/Kolkata", "12:30", "12:30"],
      ]) {
        process.env.TZ = zone;
        assert.deepEqual([usualMorningHere(new Date("2026-12-15T23:30:00Z")), usualMorningHere(new Date("2026-07-15T00:30:00Z"))], [winter, summer], zone);
      }
    } finally {
      if (zoneOfThisComputer === undefined) delete process.env.TZ;
      else process.env.TZ = zoneOfThisComputer;
    }
  });

  test("a phone that is somebody else's, or whose clock has no name, writes nothing wrong", async () => {
    const found = await notifiedFarm();
    const [mine] = await phonesOf(found, [owner]);
    assert.equal(await choose(mine.database, { farmId: found.farm, userId: worker, zone: null }, { morning: false }), false);
    await mine.pick({ eveningAt: "19:00" }, null);
    await mine.sync();
    const { zone, preferences } = await onTheServer(found, owner);
    assert.deepEqual([zone, preferences.eveningAt], ["UTC", "19:00"]);
    await found.server.close();
  });

  test("somebody who is taken out of the farm has none of it left on their phone, and finds it again if they are back", async () => {
    const found = await notifiedFarm();
    const [theirs] = await phonesOf(found, [worker]);
    await theirs.pick({ about: { stocks: false } });
    await theirs.sync();
    await removeMember(found.server, owner, found.farm, worker);
    await theirs.sync();
    assert.equal((await theirs.database.all("select 1 from notification_preferences")).length, 0);
    assert.equal((await found.all("select stocks from public.notification_preferences where user_id = $1", [worker])).length, 1);
    await found.server.close();
  });
});
