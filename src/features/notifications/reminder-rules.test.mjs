// Checks that the phone and the server remind of the same things: the list of what
// a farm has to see to, worked out by the phone from its SQLite and by the server from
// its Postgres, on farms made at random, also when this phone said something that the
// server refused. And the morning summary, which is counted from that list.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { asRole, asUser, userA, userB } from "../../../supabase/tests/server-database.mjs";
import { addFeedItem, addFeedMovement, addUpkeep, addUpkeepRecord, createFarm, done, newServer } from "../../lib/sync/testing/phone-and-server.mjs";
import { readFeedOverview } from "../farm/feed/feed-records.ts";
import { readUpkeepOverview, supplyStateOf } from "../farm/upkeep/upkeep-records.ts";
import { readBoard } from "../tasks/task-records.ts";
import { itemKinds, mostDaysAhead, reminderItems } from "./reminder-items.ts";
import { dayFrom, farmAtRandom, numbers, phoneOf, refuseAtRandom } from "./testing/random-farm.mjs";

const byKey = (one, other) => (one.key < other.key ? -1 : one.key > other.key ? 1 : 0);

async function theServersItems(server, farmId, today) {
  const { rows } = await server.query(
    `select kind, item_key as key, day::text as day, state, pressing, person, details,
       case when kind in ('care', 'lambing') then (select array_agg(a.id::text order by a.id) from unnest(animals) a(id)) end as animals
     from private.reminder_items($1, $2::date)`,
    [farmId, today],
  );
  return rows.sort(byKey);
}

async function thePhonesItems(database, farmId, today) {
  const last = dayFrom(today, mostDaysAhead);
  return reminderItems(await readBoard(database, farmId, today))
    .filter((item) => item.day === null || item.day <= last)
    .sort(byKey);
}

// What is left of every stock, and how many entries somebody has to place beside its last count: from the phone, and from the server.
async function everyStock(server, database, farmId, today) {
  const feeds = await readFeedOverview(database, farmId, today);
  const supplies = await readUpkeepOverview(database, farmId, "supply", today);
  const mine = [
    ...[...feeds.stocks, ...feeds.stopped].map((one) => ({
      id: one.item.id,
      left: one.stock,
      unplaced: one.unplaced,
      count: one.count,
      state: one.state.status,
    })),
    ...[...supplies.inUse, ...supplies.stopped].map((one) => ({
      ...{ id: one.id, left: one.stock, unplaced: one.unplaced ?? 0, count: one.count ?? null, state: supplyStateOf(one) },
    })),
  ];
  const { rows } = await server.query(
    `select i.id, l.left_now::float8 as left, l.unplaced::int as unplaced from (
       select id from public.feed_items where farm_id = $1 union all select id from public.upkeep_items where farm_id = $1 and kind = 'supply') i
     cross join lateral private.stock_left(i.id) l`,
    [farmId],
  );
  const words = ({ id, left, unplaced }) => `${id} ${left} ${unplaced}`;
  assert.deepEqual(mine.map(words).sort(), rows.map(words).sort());
  return mine;
}

describe("what the farm has to see to", () => {
  test("is the same list on the phone and on the server, whatever the farm has", async () => {
    const server = await newServer();
    const today = "2026-12-15";
    const seen = Object.fromEntries(itemKinds.map((kind) => [kind, 0]));
    const pressing = {};
    let given = 0;
    const both = { cleaning: 0, service: 0 };
    const stocks = [];
    for (let round = 0; round < 24; round += 1) {
      const random = numbers(20261227 + round);
      const farmId = await farmAtRandom(server, today, random);
      const phone = await phoneOf(server, one(round), today);
      await phone.upToDate();
      const mine = await thePhonesItems(phone.database, farmId, today);
      assert.deepEqual(mine, await theServersItems(server, farmId, today), `farm ${round}`);
      stocks.push(...(await everyStock(server, phone.database, farmId, today)));
      for (const item of mine) {
        seen[item.kind] += 1;
        if (item.pressing) pressing[item.kind] = (pressing[item.kind] ?? 0) + 1;
        if (item.person !== null) given += 1;
        if (item.details.also) both[item.details.also] += 1;
      }

      // Another day, without anything new: some of it is late by then.
      const later = dayFrom(today, 5);
      assert.deepEqual(await thePhonesItems(phone.database, farmId, later), await theServersItems(server, farmId, later), `farm ${round}, five days later`);

      // What the server refuses of this phone changes nothing on either side.
      await refuseAtRandom(phone.database, farmId, today, random);
      assert.deepEqual(
        await thePhonesItems(phone.database, farmId, today),
        await theServersItems(server, farmId, today),
        `farm ${round}, with what was refused`,
      );
      await done(await asUser(server, userA, () => server.query("update public.farms set deleted_at = now() where id = $1", [farmId])));
    }
    for (const [kind, count] of Object.entries(seen)) assert.ok(count > 10, `${kind} came up ${count} times`);
    for (const kind of ["emergency", "feed", "supply", "repair", "task"]) assert.ok(pressing[kind] > 5, `${kind} could not wait ${pressing[kind]} times`);
    assert.ok(given > 10, `${given} tasks were for someone`);
    for (const [kind, count] of Object.entries(both)) assert.ok(count > 2, `${count} tasks stood for a ${kind} as well`);
    // Of the stocks, enough were counted, enough had something that nobody can place, and some may not be out for that reason.
    const came = {
      counted: stocks.filter((one) => one.count !== null).length,
      unplaced: stocks.filter((one) => one.unplaced > 0).length,
      toPlace: stocks.filter((one) => one.state === "toPlace").length,
      unknown: stocks.filter((one) => one.count !== null && one.left === null).length,
    };
    for (const [what, count] of Object.entries(came)) assert.ok(count > 2, `${what} came up ${count} times`);
    await server.close();
  });
});

// The owner's phone, or the worker's.
const one = (round) => (round % 2 ? userB : userA);

describe("the morning summary of the server", () => {
  const registered = async (server, farmId) =>
    done(
      await asUser(server, userA, () =>
        server.query("insert into public.push_tokens (user_id, farm_id, device_id, token, platform) values ($1, $2, 'own', 'phone', 'android')", [
          userA,
          farmId,
        ]),
      ),
    );
  const summary = async (server) => {
    const answer = await done(
      await asRole(server, "service_role", null, () => server.query("select care, births, feed, cleaning, equipment from public.daily_reminders()")),
    );
    const [row] = answer.rows;
    return row ? Object.fromEntries(Object.entries(row).map(([name, count]) => [name, Number(count)])) : null;
  };

  test("counts what the To do list of the app shows, over the days it always did", async () => {
    const server = await newServer();
    const today = (await server.query("select current_date::text as day")).rows[0].day;
    for (let round = 0; round < 12; round += 1) {
      const farmId = await farmAtRandom(server, today, numbers(77 + round));
      await registered(server, farmId);
      const phone = await phoneOf(server, userA, today);
      await phone.upToDate();
      const board = await readBoard(phone.database, farmId, today);
      const toDo = [...board.urgent, ...board.late, ...board.today, ...board.week];
      const items = reminderItems({ ...board, upcoming: [] });
      const within = (item, days) => item.day <= dayFrom(today, days);
      const of = (kinds, days) => items.filter((item) => kinds.includes(item.kind) && (days === null || within(item, days)));
      // A cleaning or a service that somebody planned as a task is counted as what it is.
      const planned = (kind, days) => items.filter((item) => item.details.also === kind && within(item, days));
      const cared = toDo.filter((item) => item.source === "health" && item.daysLeft <= 3);
      assert.deepEqual(
        await summary(server),
        {
          care: new Set(cared.flatMap((item) => item.animals.map((animal) => `${item.care} ${item.title.toLowerCase()} ${animal.id}`))).size,
          births: of(["lambing"], 7).reduce((sum, item) => sum + item.details.count, 0),
          // A feed that is low shows on the day it runs out, which can be later than this week.
          feed: reminderItems(board).filter((item) => ["feed", "supply"].includes(item.kind)).length,
          cleaning: of(["cleaning", "washing"], 0).length + planned("cleaning", 0).length,
          equipment: new Set([...of(["repair"], null), ...of(["service"], 3), ...planned("service", 3)].map((item) => item.details.entry ?? item.details.id))
            .size,
        },
        `farm ${round}`,
      );
      await done(await asUser(server, userA, () => server.query("update public.farms set deleted_at = now() where id = $1", [farmId])));
    }
    await server.close();
  });

  test("a purchase dated a day ahead, and a stock of exactly one day more than its warning, are not low", async () => {
    const server = await newServer();
    const today = (await server.query("select current_date::text as day")).rows[0].day;
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await registered(server, farmId);
    const hay = await addFeedItem(server, userA, farmId, { name: "Hay", low_stock_days: 14 });
    await addFeedMovement(server, userA, farmId, hay, { quantity: 15.1, recorded_on: dayFrom(today, -29) });
    await addFeedMovement(server, userA, farmId, hay, { quantity: 15.1, recorded_on: today });
    assert.equal(await summary(server), null, "nobody has counted it nor bought any: that it is out is not known");
    const bought = await addFeedMovement(server, userA, farmId, hay, { kind: "purchase", quantity: 47.97, recorded_on: dayFrom(today, 1) });
    assert.equal(await summary(server), null, "17.77 left at 60.4 in 51 days, as the last ones count more, is 15 days");
    await done(await asUser(server, userA, () => server.query("update public.feed_movements set quantity = 47.96 where id = $1", [bought])));
    assert.equal((await summary(server)).feed, 1, "a hundredth less is a day less");
    await server.close();
  });

  test("a service that was done today is not asked for again today, however near the next one is", async () => {
    const server = await newServer();
    const today = (await server.query("select current_date::text as day")).rows[0].day;
    const farmId = await createFarm(server, userA, "Baobab Farm");
    await registered(server, farmId);
    const pump = await addUpkeep(server, userA, farmId, { kind: "equipment", name: "Water pump", every_days: 2, first_due_on: today });
    assert.equal((await summary(server)).equipment, 1);
    await addUpkeepRecord(server, userA, farmId, pump, { done_on: today });
    assert.equal(await summary(server), null);
    await server.close();
  });
});
