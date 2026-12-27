// Checks that the phone and the server remind of the same things: the list of what
// a farm has to see to, worked out by the phone from its SQLite and by the server from
// its Postgres, on farms made at random, also when this phone said something that the
// server refused. And the morning summary, which is counted from that list.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { asRole, asUser, userA, userB } from "../../../supabase/tests/server-database.mjs";
import { addRow, changeRow } from "../../lib/sync/local-changes.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import {
  addFeedItem,
  addFeedMovement,
  addHealthRecord,
  addMating,
  addSheep,
  addTask,
  addTaskAnimal,
  addUpkeep,
  addUpkeepRecord,
  addWash,
  addWashing,
  changesFor,
  createFarm,
  done,
  join,
  newServer,
  openPhone,
  pagesFor,
  pickForWashing,
} from "../../lib/sync/testing/phone-and-server.mjs";
import { closeWashed } from "../farm/upkeep/washing-records.ts";
import { readBoard } from "../tasks/task-records.ts";
import { itemKinds, mostDaysAhead, reminderItems } from "./reminder-items.ts";

const dayFrom = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

// The same numbers at each run.
function numbers(seed) {
  let last = seed;
  const below = (limit) => {
    last = (last * 1103515245 + 12345) % 2147483648;
    return Math.floor((last / 2147483648) * limit);
  };
  return { below, one: (list) => list[below(list.length)], chance: (outOf) => below(outOf) === 0 };
}

let made = 0;
const newId = () => `4e3d0000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;

async function phoneOf(server, userId, today) {
  const database = await openPhone();
  const calls = { fetchPage: pagesFor(server, userId), sendChange: changesFor(server, userId) };
  const sync = async () => assert.deepEqual(await syncAccount(database, calls, userId), { ok: true });
  // As the app does: what is over is written down after a sync, and sent by the next one.
  const upToDate = async () => {
    await sync();
    if (await closeWashed(database, { userId, today, newId })) await sync();
  };
  return { database, sync, upToDate };
}

const byKey = (one, other) => (one.key < other.key ? -1 : one.key > other.key ? 1 : 0);

async function theServersItems(server, farmId, today) {
  const { rows } = await server.query("select kind, item_key as key, day::text as day, state, details from private.reminder_items($1, $2::date)", [
    farmId,
    today,
  ]);
  return rows.sort(byKey);
}

async function thePhonesItems(database, farmId, today) {
  const last = dayFrom(today, mostDaysAhead);
  return reminderItems(await readBoard(database, farmId, today))
    .filter((item) => item.day === null || item.day <= last)
    .sort(byKey);
}

// A farm of everything the app reminds of, on days around `today`.
async function farmAtRandom(server, today, random) {
  const { below, one, chance } = random;
  const farmId = await createFarm(server, userA, "Baobab Farm");
  await join(server, userA, farmId, userB, "Moussa");
  const near = (before, after) => dayFrom(today, below(before + after + 1) - before);
  const herd = [];
  for (let index = 0; index < 6; index += 1) {
    const sex = one(["female", "female", "male"]);
    // Some are about to be a year old, or have just been.
    const birth = one([null, dayFrom(today, -365 + below(4) - 2), dayFrom(today, -700), dayFrom(today, -90)]);
    const id = await addSheep(server, userA, farmId, { tag_number: `S${index}`, sex, birth_date: birth });
    herd.push({ id, sex });
  }
  for (const animal of herd) {
    // Several of one product on one day, too: the one noted last counts.
    for (let event = below(6); event > 0; event -= 1) {
      const recorded = dayFrom(today, -one([1, 1, 2, 30]));
      const noted = chance(2) ? {} : { created_at: `${recorded}T10:00:0${below(3)}.${one(["12", "123456", "5"])}+00:00` };
      const next = chance(4) ? null : dayFrom(recorded, below(60));
      const id = await addHealthRecord(server, one([userA, userB]), farmId, animal.id, {
        kind: one(["vaccination", "vaccination", "deworming", "treatment"]),
        title: one(["PPR", "PPR", "ppr ", "Éclair", "éclair"]),
        recorded_on: recorded,
        next_due_on: next,
        ...noted,
      });
      if (chance(6)) {
        // Someone still has to say what was given.
        const review = {
          id,
          wasDue: null,
          nowDue: null,
          wasUntil: null,
          nowUntil: null,
          wasKind: "vaccination",
          wasTitle: "PPR",
          nowKind: null,
          nowTitle: null,
        };
        await server.query("update public.sheep_health_records set plan_review = $2 where id = $1", [id, JSON.stringify(review)]);
      }
    }
    if (animal.sex === "female" && chance(2)) {
      const expected = near(10, 20);
      const values = { mated_on: dayFrom(expected, -150), expected_lambing_on: expected, status: one(["mated", "pregnant", "failed"]) };
      await addMating(server, userA, farmId, animal.id, values);
    }
  }
  for (let index = 0; index < 4; index += 1) {
    const item = await addFeedItem(server, userA, farmId, { name: `Feed ${index}`, low_stock_days: one([7, 14]) });
    if (chance(5)) continue;
    const since = one([1, 3, 7, 30, 40]);
    const amounts = [];
    for (let step = 0; step < 1 + below(4); step += 1) {
      const quantity = (1 + below(400)) / 100;
      const recorded = step === 0 ? dayFrom(today, 1 - since) : dayFrom(today, -below(since));
      amounts.push(recorded >= dayFrom(today, -29) ? quantity : 0);
      await addFeedMovement(server, userB, farmId, item, { quantity, recorded_on: recorded });
    }
    // What is left lasts exactly so many days, or a hundredth less or more.
    const total = (await server.query("select sum(quantity)::float8 as used from public.feed_movements where feed_item_id = $1", [item])).rows[0].used;
    const lasts = (amounts.reduce((sum, amount) => sum + amount, 0) * one([7, 8, 14, 15])) / Math.min(30, since);
    const bought = Math.max(0.01, Math.round((total + lasts + one([0, 0, 0.01, -0.01, -5])) * 100) / 100);
    // Bought by a phone that is a day ahead, too.
    await addFeedMovement(server, userA, farmId, item, { kind: "purchase", quantity: bought, recorded_on: dayFrom(today, one([-50, 0, 1])) });
  }
  for (let index = 0; index < 6; index += 1) {
    const kind = one(["equipment", "cleaning", "supply"]);
    const own =
      kind === "supply" ? { every_days: null, unit: "L", low_stock: one([null, 5]) } : { every_days: kind === "equipment" ? one([null, 1, 7]) : one([1, 7]) };
    const item = await addUpkeep(server, userA, farmId, { kind, name: `Thing ${index}`, first_due_on: near(6, 20), ...own });
    for (let step = below(4); step > 0; step -= 1) {
      const act = { equipment: ["done", "problem", "repair"], cleaning: ["done"], supply: ["purchase", "purchase", "usage"] }[kind];
      const what = one(act);
      const quantity = kind === "supply" ? { quantity: (1 + below(600)) / 100 } : {};
      const recorded = near(4, 0);
      await addUpkeepRecord(server, userB, farmId, item, {
        kind: what,
        done_on: recorded,
        created_at: `${recorded}T09:00:00.${one(["1", "12", "123456"])}+00:00`,
        ...quantity,
      });
    }
  }
  for (let index = 0; index < 2; index += 1) {
    const group = one(["all", "ewes", "rams", "lambs", "picked"]);
    const every = one([null, 3, 14]);
    const washing = await addWashing(server, userA, farmId, {
      flock_group: group,
      every_days: every,
      first_due_on: near(8, 12),
      ...(chance(2) ? { name: "Before the feast" } : {}),
    });
    for (const animal of herd) {
      if (group === "picked" && !chance(3)) await pickForWashing(server, userA, farmId, washing, animal.id);
      if (chance(2)) await addWash(server, userB, farmId, animal.id, { item_id: washing, washed_on: near(6, 0) });
    }
    if (chance(3)) await addUpkeepRecord(server, userA, farmId, washing, { done_on: near(20, 0) });
  }
  for (let index = 0; index < 4; index += 1) {
    const task = await addTask(server, userA, farmId, { title: `Task ${index}`, kind: "general", due_on: near(8, 18) });
    if (chance(2)) {
      for (const animal of herd.slice(0, 2)) {
        const line = await addTaskAnimal(server, userA, farmId, task, animal.id);
        if (chance(2)) await done(await asUser(server, userB, () => server.query("update public.farm_task_animals set done_at = now() where id = $1", [line])));
      }
    } else if (chance(4)) {
      await done(await asUser(server, userB, () => server.query("update public.farm_tasks set completed_at = now() where id = $1", [task])));
    }
  }
  // Two animals that leave the flock.
  await done(await asUser(server, userA, () => server.query("update public.sheep set status = 'sold', sale_date = $2 where id = $1", [herd[4].id, today])));
  if (chance(2)) await done(await asUser(server, userA, () => server.query("update public.sheep set deleted_at = now() where id = $1", [herd[5].id])));
  return farmId;
}

// Things that this phone says and that the server refuses: corrections, removals and new rows.
async function refuseAtRandom(database, farmId, today, random) {
  const { below, one, chance } = random;
  const near = (before, after) => dayFrom(today, below(before + after + 1) - before);
  const removal = { deleted_at: `${today}T08:00:00.000Z` };
  const corrections = {
    sheep: () => one([removal, { status: "dead", death_date: today }, { birth_date: dayFrom(today, -200) }, { sex: "male" }, { tag_number: "Z9" }]),
    sheep_health_records: () =>
      one([removal, { next_due_on: near(5, 20) }, { recorded_on: dayFrom(today, -one([1, 2, 30])) }, { title: "PPR" }, { kind: "treatment" }]),
    sheep_matings: () => one([removal, { status: "failed" }, { expected_lambing_on: near(9, 9) }]),
    feed_items: () => one([removal, { low_stock_days: one([1, 60]) }, { name: "Straw" }, { stopped_on: today }]),
    feed_movements: () => one([removal, { quantity: 1 + below(50) }, { recorded_on: near(30, 0) }]),
    upkeep_items: () => one([removal, { every_days: 3 }, { first_due_on: near(9, 9) }, { name: "Other" }, { stopped_on: today }]),
    upkeep_records: () => one([removal, { done_on: near(5, 0) }]),
    upkeep_item_animals: () => removal,
    sheep_washes: () => one([removal, { washed_on: near(9, 0) }]),
    farm_tasks: () => one([removal, { due_on: near(9, 9) }, { title: "Something else" }, { completed_at: `${today}T08:00:00.000Z` }]),
    farm_task_animals: () => one([removal, { done_at: `${today}T08:00:00.000Z` }]),
  };
  const refuse = (table, id) =>
    database.run(`update ${table} set local_state = 'refused', local_error = '{"code":"conflict"}' where id = ? and local_state = 'pending'`, [id]);
  for (const [table, correction] of Object.entries(corrections)) {
    const rows = await database.all(`select id from ${table} where farm_id = ? and deleted_at is null order by id`, [farmId]);
    for (const { id } of rows.filter(() => chance(5))) {
      await changeRow(database, table, { id }, correction());
      await refuse(table, id);
    }
  }
  const [animal] = await database.all("select id from sheep where farm_id = ? and status = 'alive' order by id limit 1", [farmId]);
  const [item] = await database.all("select id from upkeep_items where farm_id = ? and kind = 'cleaning' order by id limit 1", [farmId]);
  const [feed] = await database.all("select id from feed_items where farm_id = ? order by id limit 1", [farmId]);
  const at = `${today}T08:00:00.000Z`;
  const additions = [
    ["sheep_health_records", { sheep_id: animal?.id, kind: "vaccination", title: "PPR", recorded_on: today, next_due_on: near(0, 9) }],
    ["feed_movements", { feed_item_id: feed?.id, kind: "usage", quantity: 100, recorded_on: today }],
    ["upkeep_records", { item_id: item?.id, kind: "done", done_on: today }],
    ["farm_tasks", { title: "Never taken", kind: "general", due_on: today }],
    ["feed_items", { name: "Never taken", unit: "kg", low_stock_days: 14 }],
    ["upkeep_items", { kind: "cleaning", name: "Never taken", every_days: 7, first_due_on: today }],
  ];
  for (const [table, values] of additions) {
    if (Object.values(values).includes(undefined) || !chance(2)) continue;
    const id = newId();
    await database.inOneTransaction((transaction) => addRow(transaction, table, { id, farm_id: farmId, ...values, created_at: at, deleted_at: null }));
    await refuse(table, id);
  }
}

describe("what the farm has to see to", () => {
  test("is the same list on the phone and on the server, whatever the farm has", async () => {
    const server = await newServer();
    const today = "2026-12-15";
    const seen = Object.fromEntries(itemKinds.map((kind) => [kind, 0]));
    for (let round = 0; round < 24; round += 1) {
      const random = numbers(20261227 + round);
      const farmId = await farmAtRandom(server, today, random);
      const phone = await phoneOf(server, one(round), today);
      await phone.upToDate();
      const mine = await thePhonesItems(phone.database, farmId, today);
      assert.deepEqual(mine, await theServersItems(server, farmId, today), `farm ${round}`);
      for (const item of mine) seen[item.kind] += 1;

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
      const toDo = [...board.late, ...board.today, ...board.week];
      const items = reminderItems({ ...board, upcoming: [] });
      const within = (item, days) => item.day <= dayFrom(today, days);
      const of = (kinds, days) => items.filter((item) => kinds.includes(item.kind) && (days === null || within(item, days)));
      const cared = toDo.filter((item) => item.source === "health" && item.daysLeft <= 3);
      assert.deepEqual(
        await summary(server),
        {
          care: new Set(cared.flatMap((item) => item.animals.map((animal) => `${item.care} ${item.title.toLowerCase()} ${animal.id}`))).size,
          births: of(["lambing"], 7).reduce((sum, item) => sum + item.details.count, 0),
          // A feed that is low shows on the day it runs out, which can be later than this week.
          feed: reminderItems(board).filter((item) => ["feed", "supply"].includes(item.kind)).length,
          cleaning: of(["cleaning", "washing"], 0).length,
          equipment: new Set([...of(["repair"], null), ...of(["service"], 3)].map((item) => item.details.id)).size,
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
    assert.equal((await summary(server)).feed, 1, "nothing was bought yet");
    const bought = await addFeedMovement(server, userA, farmId, hay, { kind: "purchase", quantity: 45.3, recorded_on: dayFrom(today, 1) });
    assert.equal(await summary(server), null, "15.1 left at 30.2 in 30 days is 15 days");
    await done(await asUser(server, userA, () => server.query("update public.feed_movements set quantity = 45.29 where id = $1", [bought])));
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
