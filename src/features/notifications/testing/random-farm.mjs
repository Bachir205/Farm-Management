// For the tests that hold the phone and the server against each other: farms made at random
// of everything the app reminds of, on a real Postgres in memory with the migrations, and
// what a phone says of such a farm that the server refuses. The same ones at each run.
import assert from "node:assert/strict";

import { asUser, userA, userB, userC } from "../../../../supabase/tests/server-database.mjs";
import { addRow, changeRow } from "../../../lib/sync/local-changes.ts";
import { syncAccount } from "../../../lib/sync/sync.ts";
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
  openPhone,
  pagesFor,
  pickForWashing,
  removeMember,
} from "../../../lib/sync/testing/phone-and-server.mjs";
import { closeWashed } from "../../farm/upkeep/washing-records.ts";

export const dayFrom = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

// The same numbers at each run.
export function numbers(seed) {
  let last = seed;
  const below = (limit) => {
    last = (last * 1103515245 + 12345) % 2147483648;
    return Math.floor((last / 2147483648) * limit);
  };
  return { below, one: (list) => list[below(list.length)], chance: (outOf) => below(outOf) === 0 };
}

// Where something belongs in its day: in the morning, at noon with others, in the evening, or nobody knows.
const momentOn = (day, { one }) => one([null, `${day}T07:00:00.000Z`, `${day}T12:00:00.000Z`, `${day}T12:00:00.001Z`, `${day}T18:30:00.000Z`]);
// What somebody saw of a stock, as the app sends it.
const countOf = (seen) => ({ kind: "purchase", quantity: seen, counted_after: 0, on_hand: seen });

let made = 0;
const newId = () => `4e3d0000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;

// The phone of one of the people of the farm.
export async function phoneOf(server, userId, today) {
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

// A farm of everything the app reminds of, on days around `today`.
export async function farmAtRandom(server, today, random) {
  const { below, one, chance } = random;
  const farmId = await createFarm(server, userA, "Baobab Farm");
  await join(server, userA, farmId, userB, "Moussa");
  await join(server, userA, farmId, userC, "Fatou");
  const near = (before, after) => dayFrom(today, below(before + after + 1) - before);
  const herd = [];
  for (let index = 0; index < 6; index += 1) {
    const sex = one(["female", "female", "male"]);
    // Some are about to be a year old, or have just been.
    const birth = one([null, dayFrom(today, -365 + below(4) - 2), dayFrom(today, -700), dayFrom(today, -90)]);
    const id = await addSheep(server, userA, farmId, { tag_number: `S${index}`, sex, birth_date: birth });
    herd.push({ id, sex, birth });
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
    // An animal that needs help, or that needed it.
    if (chance(3)) {
      await addHealthRecord(server, userB, farmId, animal.id, {
        kind: one(["treatment", "vet_visit"]),
        title: one(["Snake bite", " Cannot stand "]),
        recorded_on: near(6, 0),
        emergency: one(["open", "open", "over"]),
      });
    }
    if (animal.sex === "female" && chance(2)) {
      const expected = near(10, 20);
      const values = { mated_on: dayFrom(expected, -150), expected_lambing_on: expected, status: one(["mated", "pregnant", "failed"]) };
      // The farm takes no mating of a ewe that was not born yet (0034).
      if (animal.birth === null || animal.birth <= values.mated_on) await addMating(server, userA, farmId, animal.id, values);
    }
  }
  for (let index = 0; index < 4; index += 1) {
    const item = await addFeedItem(server, userA, farmId, { name: `Feed ${index}`, low_stock_days: one([7, 14]) });
    if (chance(5)) continue;
    const since = one([1, 3, 7, 30, 40]);
    let [used, usedToday] = [0, 0];
    const given = [];
    for (let step = 0; step < 1 + below(4); step += 1) {
      const quantity = (1 + below(400)) / 100;
      const recorded = step === 0 ? dayFrom(today, 1 - since) : dayFrom(today, -below(since));
      // The days that count more (see usagesOf in feed-records.ts).
      used += quantity * [-29, -13, -6].filter((day) => recorded >= dayFrom(today, day)).length;
      usedToday += recorded === today ? quantity : 0;
      const moment = momentOn(recorded, random);
      given.push({ quantity, recorded, moment });
      await addFeedMovement(server, userB, farmId, item, { quantity, recorded_on: recorded, happened_at: moment });
    }
    // What is left lasts exactly so many days, or a hundredth less or more.
    const total = (await server.query("select sum(quantity)::float8 as used from public.feed_movements where feed_item_id = $1", [item])).rows[0].used;
    const days = [30, 14, 7].reduce((sum, length) => sum + Math.min(length, since), 0);
    const lasts = Math.max(used / days, days > 3 ? (used - 3 * usedToday) / (days - 3) : 0) * one([7, 8, 14, 15]);
    const bought = Math.max(0.01, Math.round((total + lasts + one([0, 0, 0.01, -0.01, -5])) * 100) / 100);
    // Of some that were given nobody knows what there was. Of others somebody counted it, and of these some found nothing.
    if (chance(6)) continue;
    const counted = chance(3) ? { counted_after: 0, ...(chance(3) ? { quantity: 0 } : {}) } : {};
    // Bought by a phone that is a day ahead, too.
    await addFeedMovement(server, userA, farmId, item, {
      ...{ kind: "purchase", quantity: bought, recorded_on: dayFrom(today, one([-50, 0, 1])), happened_at: null },
      ...counted,
    });
    // Counted once more, or twice, by people who say what they saw: often so much that it lasts exactly so long.
    for (let times = one([0, 0, 1, 2]); times > 0; times -= 1) {
      const day = dayFrom(today, -below(Math.min(since, 5)));
      const moment = momentOn(day, random);
      const isAfter = (one) => one.recorded > day || (one.recorded === day && moment !== null && one.moment !== null && one.moment > moment);
      const after = given.filter(isAfter).reduce((sum, one) => sum + one.quantity, 0);
      const seen = one([0, Math.max(0, Math.round((after + lasts + one([0, 0.01, -0.01])) * 100) / 100)]);
      await addFeedMovement(server, userA, farmId, item, { ...countOf(seen), recorded_on: day, happened_at: moment });
      if (seen === 0 || chance(2)) {
        const bags = { kind: "purchase", quantity: 2, recorded_on: day, happened_at: one([null, momentOn(day, random)]) };
        await addFeedMovement(server, userB, farmId, item, bags);
      }
    }
  }
  for (let index = 0; index < 6; index += 1) {
    const kind = one(["equipment", "cleaning", "supply"]);
    const own =
      kind === "supply"
        ? { every_days: null, unit: "L", low_stock: one([null, 5]), essential: chance(2) }
        : { every_days: kind === "equipment" ? one([null, 1, 7]) : one([1, 7]) };
    const item = await addUpkeep(server, userA, farmId, { kind, name: `Thing ${index}`, first_due_on: near(6, 20), ...own });
    for (let step = below(4); step > 0; step -= 1) {
      const act = { equipment: ["done", "problem", "repair"], cleaning: ["done"], supply: ["purchase", "purchase", "usage"] }[kind];
      const what = one(act);
      const recorded = near(4, 0);
      const quantity =
        kind === "supply"
          ? {
              quantity: (1 + below(600)) / 100,
              happened_at: momentOn(recorded, random),
              // Some of them were counted: by an app of before, which knew one count, or by people who say what they saw.
              ...(what === "purchase" ? one([{}, {}, { counted_after: 0, quantity: 0 }, countOf(one([0, 3, 5.5, 9]))]) : {}),
            }
          : {};
      await addUpkeepRecord(server, userB, farmId, item, {
        kind: what,
        done_on: recorded,
        // Of some the farm heard long after.
        created_at: `${chance(4) ? dayFrom(today, 1) : recorded}T09:00:00.${one(["1", "12", "123456"])}+00:00`,
        ...(what === "problem" ? { urgent: !chance(3) } : {}),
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
    const task = await addTask(server, userA, farmId, {
      title: `Task ${index}`,
      kind: "general",
      due_on: near(8, 18),
      due_at: one([null, "06:30", "17:00"]),
      important: chance(3),
      assigned_to: one([null, userA, userB, userC]),
    });
    if (chance(2)) {
      for (const animal of herd.slice(0, 2)) {
        const line = await addTaskAnimal(server, userA, farmId, task, animal.id);
        if (chance(2)) await done(await asUser(server, userB, () => server.query("update public.farm_task_animals set done_at = now() where id = $1", [line])));
      }
    } else if (chance(4)) {
      await done(await asUser(server, userB, () => server.query("update public.farm_tasks set completed_at = now() where id = $1", [task])));
    }
  }
  await planAtRandom(server, farmId, random);
  // Someone who leaves the farm: what they had to do is everyone's.
  if (chance(2)) await removeMember(server, userA, farmId, userC);
  // Two animals that leave the flock.
  await done(await asUser(server, userA, () => server.query("update public.sheep set status = 'sold', sale_date = $2 where id = $1", [herd[4].id, today])));
  if (chance(2)) await done(await asUser(server, userA, () => server.query("update public.sheep set deleted_at = now() where id = $1", [herd[5].id])));
  return farmId;
}

// What somebody planned of a cleaning or of a service: for the day on which it comes back by itself, as often as
// not, or for one beside it. Some of it is done, early or late, by the app, which notes it of the entry as well, or
// by an app of before, which does not.
async function planAtRandom(server, farmId, { below, one, chance }) {
  const { rows } = await server.query(
    `select i.id, i.kind, i.every_days as every, i.first_due_on::text as first, max(r.done_on)::text as last
     from public.upkeep_items i left join public.upkeep_records r on r.item_id = i.id and r.kind = 'done' and r.deleted_at is null
     where i.farm_id = $1 and i.kind in ('equipment', 'cleaning') and i.every_days is not null group by i.id order by i.name`,
    [farmId],
  );
  for (const { id: entry, kind, every, first, last } of rows) {
    let due = last === null ? first : dayFrom(last, every);
    const planned = new Set();
    for (let times = below(4); times > 0; times -= 1) {
      const day = dayFrom(due, one([0, 0, 0, 1, -1]));
      // One of a work and a day is to do at a time (0044).
      const act = chance(5) ? "repair" : "done";
      if (planned.has(`${act} ${day}`)) continue;
      planned.add(`${act} ${day}`);
      const task = await addTask(server, userA, farmId, {
        ...{ title: `Planned ${planned.size}`, kind: kind === "cleaning" ? "cleaning" : "maintenance", due_on: day },
        ...{ planned_item_id: entry, planned_act: act, plan_id: newId() },
        ...{ due_at: one([null, null, "15:00"]), important: chance(4), assigned_to: one([null, null, userB, userC]) },
      });
      if (chance(2)) continue;
      const doneOn = dayFrom(day, one([-every, -1, 0, 0, 1, 3]));
      const note = newId();
      await done(
        await asUser(server, userB, () =>
          server.query("update public.farm_tasks set completed_at = $2, note_id = $3 where id = $1", [task, `${doneOn}T12:00:00Z`, chance(2) ? note : null]),
        ),
      );
      if (act === "done" && chance(3)) await addUpkeepRecord(server, userB, farmId, entry, { id: note, done_on: doneOn });
      due = dayFrom(due, every);
    }
  }
}

// Things that this phone says and that the server refuses: corrections, removals and new rows.
export async function refuseAtRandom(database, farmId, today, random) {
  const { below, one, chance } = random;
  const near = (before, after) => dayFrom(today, below(before + after + 1) - before);
  const removal = { deleted_at: `${today}T08:00:00.000Z` };
  const corrections = {
    sheep: () => one([removal, { status: "dead", death_date: today }, { birth_date: dayFrom(today, -200) }, { sex: "male" }, { tag_number: "Z9" }]),
    sheep_health_records: () =>
      one([
        removal,
        { next_due_on: near(5, 20) },
        { recorded_on: dayFrom(today, -one([1, 2, 30])) },
        { title: "PPR" },
        { kind: "treatment" },
        { emergency: "open" },
        { emergency: "over" },
      ]),
    sheep_matings: () => one([removal, { status: "failed" }, { expected_lambing_on: near(9, 9) }]),
    feed_items: () => one([removal, { low_stock_days: one([1, 60]) }, { name: "Straw" }, { stopped_on: today }]),
    feed_movements: () => one([removal, { quantity: 1 + below(50) }, { recorded_on: near(30, 0) }]),
    upkeep_items: () => one([removal, { every_days: 3 }, { first_due_on: near(9, 9) }, { name: "Other" }, { stopped_on: today }, { essential: 1 }]),
    upkeep_records: () => one([removal, { done_on: near(5, 0) }, { urgent: 1 }]),
    upkeep_item_animals: () => removal,
    sheep_washes: () => one([removal, { washed_on: near(9, 0) }]),
    farm_tasks: () =>
      one([
        removal,
        { due_on: near(9, 9) },
        { title: "Something else" },
        { completed_at: `${today}T08:00:00.000Z` },
        { due_at: "05:15" },
        { important: 1 },
        { assigned_to: userB },
        { assigned_to: null },
      ]),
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
  const [tool] = await database.all("select id from upkeep_items where farm_id = ? and kind = 'equipment' order by id limit 1", [farmId]);
  const at = `${today}T08:00:00.000Z`;
  const additions = [
    ["sheep_health_records", { sheep_id: animal?.id, kind: "vaccination", title: "PPR", recorded_on: today, next_due_on: near(0, 9) }],
    ["sheep_health_records", { sheep_id: animal?.id, kind: "treatment", title: "Never taken", recorded_on: today, emergency: "open" }],
    ["upkeep_records", { item_id: tool?.id, kind: "problem", done_on: today, urgent: 1 }],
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
