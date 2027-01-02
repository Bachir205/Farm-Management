// Checks what this phone tells its person by itself (own-notifications.ts): the reminders of
// their tasks, at the minutes and under the keys of the server, on any clock and also when
// that clock changes; the summaries of the days when no server can reach the phone, in the
// words of the server; and what no longer comes once something has changed. On a real SQLite
// for each phone, and a real Postgres in memory with the migrations.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";

import { createInstance } from "i18next";

import { messageOf } from "../../../supabase/functions/send-reminders/messages.ts";
import { say } from "../../../supabase/functions/send-reminders/words.ts";
import { asUser, userA, userB } from "../../../supabase/tests/server-database.mjs";
import { en } from "../../lib/i18n/locales/en.ts";
import { fr } from "../../lib/i18n/locales/fr.ts";
import { changeRow } from "../../lib/sync/local-changes.ts";
import { addTask, addUpkeep, createFarm, done, newServer, openPhone, removeMember } from "../../lib/sync/testing/phone-and-server.mjs";
import { careKey, careToCheck, latestOfEachCare, readHealth } from "../sheep/health-records.ts";
import { completeTask, correctTask, createTask, itemsOf, noPlan, readBoard, removeTask } from "../tasks/task-records.ts";
import { noticeWordsIn } from "./notification-words.ts";
import { afterQuiet, daysPlanned, differences, longestLate, markOf, mostOwn, plannedReminders, plannedSummaries } from "./own-notifications.ts";
import { choose, readPreferences, toPreferences, usual } from "./preference-records.ts";
import { reminderItems } from "./reminder-items.ts";
import { tappedIn } from "./tapped.ts";
import { notifiedFarm, owner, worker } from "./testing/notified-farm.mjs";
import { dayFrom, farmAtRandom, numbers, phoneOf } from "./testing/random-farm.mjs";
import { thingsToTell } from "./things-to-tell.ts";

const texts = createInstance();
await texts.init({ resources: { en, fr }, lng: "en", interpolation: { escapeValue: false } });
const words = noticeWordsIn(texts, "en");

// The clock of the computer that runs the tests, put back after each of them.
const usualZone = process.env.TZ;
const onTheClockOf = (zone) => {
  process.env.TZ = zone;
};
afterEach(() => {
  if (usualZone === undefined) delete process.env.TZ;
  else process.env.TZ = usualZone;
});

const at = (moment) => new Date(moment);
// The tasks of these farms were entered long before their day.
const before = "2026-01-02T00:00:00Z";
const written = (moment) => new Date(moment).toISOString().slice(0, 16);
const zones = ["Africa/Dakar", "Europe/Paris", "America/New_York", "Pacific/Auckland", "Pacific/Honolulu", "Asia/Kathmandu"];

describe("the reminders of tasks", () => {
  // Around the days when Paris, New York and Auckland change their clocks.
  const stretches = ["2026-03-06", "2026-03-27", "2026-04-03", "2026-10-23", "2026-10-30", "2026-12-20"];
  for (const [index, zone] of zones.entries()) {
    test(`come at the minutes of the server, under its keys, on the clock of ${zone}`, async () => {
      onTheClockOf(zone);
      const { server, farm, prefer, all, phone: register } = await notifiedFarm();
      const { below, one, chance } = numbers(4000 + index);
      const first = stretches[index];
      const now = at(`${first}T00:00:00Z`);
      await register(worker, { device: "other", time_zone: zone });
      for (let count = 0; count < 14; count += 1) {
        await addTask(server, owner, farm, {
          title: `Task ${count}`,
          kind: "general",
          due_on: dayFrom(first, 1 + below(5)),
          due_at: one([null, null, "00:15", "02:30", "03:00", "06:30", "12:00", "17:45", "23:59"]),
          remind_before: one([null, 0, 30, 60, 120, 1440, 2880]),
          important: chance(3),
          assigned_to: one([null, null, owner, worker]),
          created_at: before,
        });
      }
      for (const morning_at of [null, "05:30"]) {
        const quiet = one([{}, { quiet_from: "21:00", quiet_until: "06:00" }, { quiet_from: "12:00", quiet_until: "14:00" }]);
        await prefer(worker, { morning_at, quiet_from: null, quiet_until: null, ...quiet, time_zone: zone });
        const phone = await phoneOf(server, worker, first);
        await phone.sync();
        const planned = await plannedReminders(phone.database, { person: worker, farms: [{ id: farm, name: "Keur Samba" }], now, words });
        // The server looks each quarter of an hour, and at the minute of 23:59.
        await server.query("delete from public.notifications");
        await server.query("update private.notification_people set looked_at = $1, next_at = '2100-01-01', slot = 'morning'", [now.toISOString()]);
        for (let minutes = 0; minutes <= 8 * 24 * 60; minutes += 15) {
          const moment = new Date(now.getTime() + minutes * 60000).toISOString();
          await server.query("select private.remind_of_tasks($1::timestamptz)", [moment]);
        }
        const told = await all(
          `select n.item_key as key, d.next_at as at from public.notifications n join private.notification_deliveries d on d.notification_id = n.id
           where n.user_id = $1 and n.kind = 'reminder' and d.next_at > $2`,
          [worker, now.toISOString()],
        );
        const inWords = (list) => list.map((item) => `${written(item.at)} ${item.key}`).sort();
        const quarter = 15 * 60000;
        assert.deepEqual(inWords(planned.map((item) => ({ ...item, at: Math.ceil(item.at / quarter) * quarter }))), inWords(told), `${morning_at}`);
        assert.ok(planned.length > 3, `${planned.length} to compare`);
      }
      await server.close();
    });
  }

  test("say what the push says, under the name that it has on the phone, and lead to the task", async () => {
    onTheClockOf("Africa/Dakar");
    const { server, farm, phone: register, startAt, tick, claim } = await notifiedFarm({ from: "2026-12-15T12:00:00Z" });
    const id = await addTask(server, owner, farm, {
      title: "Fetch water",
      kind: "general",
      due_on: "2026-12-15",
      due_at: "17:30",
      remind_before: 60,
      created_at: "2026-12-14T00:00:00Z",
    });
    await register(worker, { device: "other", language: "fr" });
    await startAt();
    const phone = await phoneOf(server, worker, "2026-12-15");
    await phone.sync();
    const plannedIn = (language) =>
      plannedReminders(phone.database, {
        person: worker,
        farms: [{ id: farm, name: "Keur Samba" }],
        now: at("2026-12-15T12:00:00Z"),
        words: noticeWordsIn(texts, language),
      });
    const [english] = await plannedIn("en");
    const [french] = await plannedIn("fr");
    assert.deepEqual([english.title, english.body, written(english.at)], ["Fetch water", "Due today at 5:30 PM · Keur Samba", "2026-12-15T16:30"]);
    await tick("2026-12-15T16:30:00Z");
    const [job] = await claim("2026-12-15T16:30:00Z");
    const push = messageOf(job, Date.parse("2026-12-15T16:30:00Z"));
    assert.deepEqual([push.title, push.body, push.tag, push.collapseId], [french.title, french.body, french.tag, french.tag]);
    const pressed = tappedIn(french.data);
    assert.deepEqual([pressed.notification, pressed.farm, pressed.person, pressed.key], [null, farm, worker, job.item_key]);
    assert.deepEqual(pressed.told, { kind: "reminder", stage: "sent", day: "2026-12-15", details: { id, title: "Fetch water" } });
    await server.close();
  });

  test("are of the person, in every farm they are in, as they have chosen in each", async () => {
    onTheClockOf("Africa/Dakar");
    const { server, farm } = await notifiedFarm();
    const second = await createFarm(server, worker, "Second farm");
    const day = "2026-12-20";
    const add = (person, farmId, title, values = {}) =>
      addTask(server, person, farmId, { title, kind: "general", due_on: day, due_at: "10:00", remind_before: 30, created_at: before, ...values });
    await add(owner, farm, "For everyone");
    await add(owner, farm, "For the worker", { assigned_to: worker });
    await add(owner, farm, "For the owner", { assigned_to: owner });
    await add(owner, farm, "Without a reminder", { remind_before: null });
    await add(worker, second, "Elsewhere", { due_at: "09:00" });
    const phone = await phoneOf(server, worker, day);
    await phone.sync();
    const farms = [
      { id: farm, name: "Keur Samba" },
      { id: second, name: "Second farm" },
    ];
    const titles = async (these = farms) =>
      (await plannedReminders(phone.database, { person: worker, farms: these, now: at("2026-12-15T12:00:00Z"), words })).map((one) => one.title);
    const all = await titles();
    assert.deepEqual([all[0], all.slice(1).sort()], ["Elsewhere", ["For everyone", "For the worker"]], "the nearest first");
    // Out of a farm, nothing of it comes any more.
    assert.deepEqual(await titles([farms[1]]), ["Elsewhere"]);
    await choose(phone.database, { farmId: second, userId: worker, zone: "Africa/Dakar" }, { about: { tasks: false } });
    assert.deepEqual((await titles()).sort(), ["For everyone", "For the worker"]);
    await choose(phone.database, { farmId: farm, userId: worker, zone: "Africa/Dakar" }, { enabled: false });
    assert.deepEqual(await titles(), []);
    await server.close();
  });

  test("follow the task: put off, given to someone else, done, taken back, removed, and the one that comes after it", async () => {
    onTheClockOf("Africa/Dakar");
    const { server, farm } = await notifiedFarm();
    const phone = await phoneOf(server, worker, "2026-12-15");
    await phone.sync();
    const now = at("2026-12-15T12:00:00Z");
    const id = "0ee70000-0000-4000-8000-000000000001";
    const typed = { title: "Fetch water", kind: "general", species: null, dueOn: "2026-12-16", health: null, notes: null };
    const plan = { ...noPlan, dueAt: "17:30", remindBefore: 30, repeatDays: 7 };
    // Without a connection, and without the server knowing of it.
    await createTask(phone.database, { ...typed, id, farmId: farm, userId: worker, animals: [], plan, at: now.toISOString() });
    const comes = async () =>
      (await plannedReminders(phone.database, { person: worker, farms: [{ id: farm, name: "Keur Samba" }], now, words })).map((one) => written(one.at));
    assert.deepEqual(await comes(), ["2026-12-16T17:00"]);
    await correctTask(phone.database, farm, id, { ...typed, dueOn: "2026-12-17", plan });
    assert.deepEqual(await comes(), ["2026-12-17T17:00"]);
    await correctTask(phone.database, farm, id, { ...typed, dueOn: "2026-12-17", plan: { ...plan, assignedTo: owner } });
    assert.deepEqual(await comes(), []);
    await correctTask(phone.database, farm, id, { ...typed, dueOn: "2026-12-17", plan });
    await completeTask(phone.database, farm, id, true, now.toISOString());
    assert.deepEqual(await comes(), ["2026-12-24T17:00"], "the next one, a week later");
    await completeTask(phone.database, farm, id, false);
    assert.deepEqual(await comes(), ["2026-12-17T17:00"]);
    await removeTask(phone.database, farm, id);
    assert.deepEqual(await comes(), []);
    await server.close();
  });

  test("go by what the farm has where the server refused what this phone said", async () => {
    onTheClockOf("Africa/Dakar");
    const { server, farm } = await notifiedFarm();
    const values = { title: "Fetch water", kind: "general", due_on: "2026-12-16", due_at: "17:30", remind_before: 30, created_at: before };
    const id = await addTask(server, owner, farm, values);
    const phone = await phoneOf(server, worker, "2026-12-15");
    await phone.sync();
    const comes = async () =>
      (await plannedReminders(phone.database, { person: worker, farms: [{ id: farm, name: "Keur Samba" }], now: at("2026-12-15T12:00:00Z"), words })).map(
        (one) => `${one.title} ${written(one.at)}`,
      );
    const refuse = (task) => phone.database.run(`update farm_tasks set local_state = 'refused', local_error = '{"code":"conflict"}' where id = ?`, [task]);
    const farms = ["Fetch water 2026-12-16T17:00"];
    for (const said of [
      { due_at: "06:00" },
      { due_on: "2026-12-18" },
      { remind_before: null },
      { deleted_at: "2026-12-15T12:00:00Z" },
      { completed_at: "2026-12-15T12:00:00Z" },
      { assigned_to: owner },
    ]) {
      await changeRow(phone.database, "farm_tasks", { id }, said);
      await refuse(id);
      assert.deepEqual(await comes(), farms, JSON.stringify(said));
      await phone.database.run("update farm_tasks set local_state = 'synced', local_changes = null, local_error = null where id = ?", [id]);
      await phone.database.run(
        "update farm_tasks set due_at = '17:30', due_on = '2026-12-16', remind_before = 30, deleted_at = null, completed_at = null, assigned_to = null where id = ?",
        [id],
      );
    }
    // One that the farm never took reminds nobody.
    const mine = "0ee70000-0000-4000-8000-000000000002";
    const typed = { title: "Never taken", kind: "general", species: null, dueOn: "2026-12-16", health: null, notes: null };
    await createTask(phone.database, {
      ...typed,
      id: mine,
      farmId: farm,
      userId: worker,
      animals: [],
      plan: { ...noPlan, dueAt: "08:00", remindBefore: 0 },
      at: before,
    });
    assert.equal((await comes()).length, 2, "while it waits to be sent it counts");
    await refuse(mine);
    assert.deepEqual(await comes(), farms);
    await server.close();
  });

  test("the nearest go first, as a phone holds only so many", async () => {
    onTheClockOf("Africa/Dakar");
    const { server, farm } = await notifiedFarm();
    for (let count = 0; count < mostOwn.reminder + 7; count += 1) {
      await addTask(server, owner, farm, {
        title: `Task ${count}`,
        kind: "general",
        due_on: dayFrom("2026-12-20", 60 - count),
        due_at: "08:00",
        remind_before: 0,
        created_at: before,
      });
    }
    const phone = await phoneOf(server, worker, "2026-12-15");
    await phone.sync();
    const planned = await plannedReminders(phone.database, {
      person: worker,
      farms: [{ id: farm, name: "Keur Samba" }],
      now: at("2026-12-15T12:00:00Z"),
      words,
    });
    assert.equal(planned.length, mostOwn.reminder);
    const moments = planned.map((one) => one.at);
    assert.deepEqual(
      moments,
      [...moments].sort((one, other) => one - other),
    );
    assert.equal(planned[0].title, `Task ${mostOwn.reminder + 6}`);
    assert.ok(mostOwn.reminder + mostOwn.summary < 64, "Apple keeps 64");
    assert.ok(mostOwn.reminder <= 100, "and the server is told of 100");
    await server.close();
  });
});

describe("both sides together", () => {
  test("a phone that gives a reminder by itself is sent no push of it, and another phone of the same person is", async () => {
    onTheClockOf("Africa/Dakar");
    const { server, farm, phone: register, startAt, tick, claim, toldWords } = await notifiedFarm({ from: "2026-12-15T12:00:00Z" });
    await addTask(server, owner, farm, {
      title: "Fetch water",
      kind: "general",
      due_on: "2026-12-15",
      due_at: "17:30",
      remind_before: 60,
      created_at: "2026-12-14T00:00:00Z",
    });
    const phone = await phoneOf(server, worker, "2026-12-15");
    await phone.sync();
    const planned = await plannedReminders(phone.database, {
      person: worker,
      farms: [{ id: farm, name: "Keur Samba" }],
      now: at("2026-12-15T12:00:00Z"),
      words,
    });
    await register(worker, { device: "this one", token: "this one", own_reminders: planned.map((one) => one.key) });
    await register(worker, { device: "another", token: "another" });
    await startAt();
    await tick("2026-12-15T16:30:00Z");
    assert.deepEqual(
      (await claim("2026-12-15T16:30:00Z")).map((job) => job.token),
      ["another"],
    );
    assert.deepEqual(await toldWords(worker, "kind = 'reminder'"), ["normal reminder sent"], "it is behind the bell all the same");
    await server.close();
  });

  test("someone who has left the farm is given nothing of it", async () => {
    onTheClockOf("Africa/Dakar");
    const { server, farm } = await notifiedFarm();
    await addTask(server, owner, farm, { title: "Fetch water", kind: "general", due_on: "2026-12-16", due_at: "17:30", remind_before: 60 });
    const phone = await phoneOf(server, worker, "2026-12-15");
    await phone.sync();
    await removeMember(server, owner, farm, worker);
    await phone.sync();
    // Their phone has forgotten the farm: whatever it is asked for, there is nothing there.
    const planned = await plannedReminders(phone.database, {
      person: worker,
      farms: [{ id: farm, name: "Keur Samba" }],
      now: at("2026-12-15T12:00:00Z"),
      words,
    });
    assert.deepEqual(planned, []);
    await server.close();
  });
});

// By the card of each animal on the phone: the last event of that product that names that day, or, where
// somebody has to check it, the one before it that does as well. And the matings that a lambing is expected of.
async function entriesThatAsk(database, farmId, board, item) {
  if (item.kind === "lambing") {
    const lambings = itemsOf(board).filter((one) => one.source === "lambing" && one.day === item.day);
    return lambings.map(({ ewe, matingId }) => `${ewe.id}/${matingId}`);
  }
  const product = careKey({ kind: item.details.care, title: item.details.title });
  return Promise.all(
    item.animals.map(async (animal) => {
      const events = latestOfEachCare(await readHealth(database, farmId, animal)).filter((event) => careKey(event) === product && event.nextDueOn === item.day);
      return `${animal}/${(events.find((event) => !careToCheck(event)) ?? events[0]).id}`;
    }),
  );
}

describe("what a person is to be told of", () => {
  test("is the same list on the phone and on the server, whatever the farm has and whatever they chose", async () => {
    const server = await newServer();
    const today = "2026-12-15";
    let compared = 0;
    const seen = new Set();
    for (let round = 0; round < 12; round += 1) {
      const random = numbers(9100 + round);
      const { one, below, chance } = random;
      const farmId = await farmAtRandom(server, today, random);
      const person = round % 2 ? userB : userA;
      const phone = await phoneOf(server, person, today);
      await phone.upToDate();
      for (let choice = 0; choice < 4; choice += 1) {
        const yesOrNo = () => one([null, true, true, false]);
        const row = {
          urgent: yesOrNo(),
          ...Object.fromEntries(["health", "breeding", "stocks", "cleaning", "equipment", "tasks"].map((name) => [name, yesOrNo()])),
          ...Object.fromEntries(
            ["health_days", "breeding_days", "cleaning_days", "equipment_days", "task_days"].map((name) => [name, chance(2) ? null : below(15)]),
          ),
        };
        const columns = Object.keys(row);
        await server.query(
          `insert into public.notification_preferences (farm_id, user_id, ${columns.join(", ")}) values ($1, $2, ${columns.map((_, index) => `$${index + 3}`).join(", ")})
           on conflict (farm_id, user_id) do update set ${columns.map((column) => `${column} = excluded.${column}`).join(", ")}`,
          [farmId, person, ...Object.values(row)],
        );
        const preferences = toPreferences(
          Object.fromEntries(Object.entries(row).map(([name, value]) => [name, typeof value === "boolean" ? Number(value) : value])),
        );
        for (const [day, ahead] of [
          [today, true],
          [dayFrom(today, 1), false],
          [dayFrom(today, 6), true],
        ]) {
          const board = await readBoard(phone.database, farmId, day);
          const items = reminderItems(board);
          const mine = thingsToTell(items, preferences, person, day, ahead);
          const { rows } = await server.query("select private.things_to_tell($1, $2, $3::date, $4) as things", [farmId, person, day, ahead]);
          // The server says beside a care and the lambings of a day which animals they are for, and which entry of each asks.
          const forWhom = new Map();
          for (const item of items.filter(({ animals }) => animals !== null)) {
            const asked = await entriesThatAsk(phone.database, farmId, board, item);
            forWhom.set(item.key, { animals: item.animals.join(" "), asked_by: asked.sort().join(" ") });
          }
          assert.deepEqual(
            mine.map((thing) => ({ ...thing, ...forWhom.get(thing.key) })),
            rows[0].things,
            `farm ${round}, choice ${choice}, ${day}`,
          );
          compared += mine.length;
          for (const { kind, stage, priority } of mine) seen.add(`${kind} ${stage} ${priority}`);
        }
      }
      await done(await asUser(server, userA, () => server.query("update public.farms set deleted_at = now() where id = $1", [farmId])));
    }
    assert.ok(compared > 500, `${compared} things`);
    assert.ok(seen.size > 25, `${seen.size} kinds: ${[...seen].join(", ")}`);
    await server.close();
  });
});

describe("the summaries while the server cannot reach the phone", () => {
  for (const [index, zone] of ["Africa/Dakar", "Europe/Paris", "Pacific/Auckland", "Pacific/Honolulu"].entries()) {
    test(`are those of the server, at its hours and in its words, on the clock of ${zone}`, async () => {
      onTheClockOf(zone);
      const { below, one, chance } = numbers(700 + index);
      const server = await newServer();
      // The days before the clocks of Paris and of Auckland change.
      const today = ["2026-12-15", "2026-03-26", "2026-04-02", "2026-12-15"][index];
      const farmId = await farmAtRandom(server, today, numbers(300 + index));
      const { prefer, phone: register } = await notifiedFarm({ server });
      await register(worker, { device: "other", farmId, time_zone: zone, language: "fr" });
      const phone = await phoneOf(server, worker, today);
      const hours = { morning_at: one([null, "06:45"]), evening_at: "19:30", quiet_from: null, quiet_until: null };
      for (const chosen of [{ morning_at: null, evening_at: null }, hours, { ...hours, morning_at: "05:15", quiet_from: "20:00", quiet_until: "06:30" }]) {
        await prefer(worker, { ...chosen, urgent: false, health_days: below(9), cleaning: !chance(3), time_zone: zone }, farmId);
        await phone.upToDate();
        const now = new Date(`${today}T03:00:00Z`);
        const planned = await plannedSummaries(phone.database, {
          person: worker,
          farms: [{ id: farmId, name: "Baobab Farm" }],
          now,
          words: noticeWordsIn(texts, "fr"),
        });
        await server.query("delete from public.notifications");
        await server.query("update private.notification_people set looked_at = $1, next_at = $1, slot = null", [now.toISOString()]);
        const last = Math.max(...planned.map((summary) => summary.at));
        for (let moment = now.getTime(); moment <= last; moment += 15 * 60000) {
          await server.query("select private.notifications_tick($1::timestamptz, '1 hour')", [new Date(moment).toISOString()]);
        }
        const { rows } = await server.query(
          `select n.item_key as key, n.details, d.next_at, (d.next_at at time zone $3)::date::text as today
           from public.notifications n join private.notification_deliveries d on d.notification_id = n.id
           where n.user_id = $1 and n.farm_id = $2 and n.kind = 'summary' order by d.next_at`,
          [worker, farmId, zone],
        );
        const line = (title, text, key, moment) => `${written(moment)} ${key}\n${title}\n${text}`;
        const theirs = rows.map(({ key, details, next_at: moment, today: day }) => {
          const said = say({ kind: "summary", stage: "sent", day, details: JSON.parse(details) }, "Baobab Farm", day, "fr");
          return line(said.title, said.text, key, moment);
        });
        const mine = planned.map(({ title, body, key, at: moment }) => line(title, body, key, moment));
        assert.deepEqual(mine, theirs.slice(0, mine.length), JSON.stringify(chosen));
        assert.ok(mine.length >= 4, `${mine.length} to compare`);
      }
      await server.close();
    });
  }

  test("one that waits for the end of the night says what is true in the morning, like that of the server", async () => {
    onTheClockOf("Africa/Dakar");
    const today = "2026-12-15";
    const server = await newServer();
    const farmId = await farmAtRandom(server, today, numbers(411));
    const { prefer, phone: register } = await notifiedFarm({ server });
    await register(worker, { device: "other", farmId, time_zone: "Africa/Dakar", language: "fr" });
    const phone = await phoneOf(server, worker, today);
    const night = { quiet_from: "20:00", quiet_until: "06:30", time_zone: "Africa/Dakar", urgent: false };
    // The evening alone, a morning alone that is late at night, and both: then the morning says it once.
    for (const [chosen, slots] of [
      [{ ...night, morning: false, morning_at: null, evening_at: "20:30" }, ["evening"]],
      [{ ...night, morning: true, morning_at: "23:15", evening_at: null }, ["morning"]],
      [{ ...night, morning: true, morning_at: "06:00", evening_at: "20:30" }, ["morning"]],
    ]) {
      await prefer(worker, chosen, farmId);
      await phone.upToDate();
      const now = new Date(`${today}T10:00:00Z`);
      const planned = await plannedSummaries(phone.database, {
        ...{ person: worker, farms: [{ id: farmId, name: "Baobab Farm" }], now },
        words: noticeWordsIn(texts, "fr"),
      });
      assert.deepEqual([...new Set(planned.map(({ key }) => key.split(":")[1]))], slots);
      assert.ok(planned.length >= 5);
      await server.query("delete from public.notifications");
      await server.query("update private.notification_people set looked_at = $1, next_at = $1, slot = null", [now.toISOString()]);
      const theirs = [];
      for (let moment = now.getTime(); moment <= planned.at(-1).at; moment += 15 * 60000) {
        const time = new Date(moment).toISOString();
        await server.query("select private.notifications_tick($1::timestamptz, '1 hour')", [time]);
        const { rows } = await server.query("select kind, item_key as key, details, today::text as today from public.claim_notification_deliveries(500, $1)", [
          time,
        ]);
        for (const { key, details, today: day } of rows.filter(({ kind }) => kind === "summary")) {
          const said = say({ kind: "summary", stage: "sent", day, details: JSON.parse(details) }, "Baobab Farm", day, "fr");
          theirs.push(`${written(moment)} ${key}\n${said.title}\n${said.text}`);
        }
        await server.query("update private.notification_deliveries set status = 'passed_on' where status = 'sending'");
      }
      assert.deepEqual(
        planned.map(({ title, body, key, at: moment }) => `${written(moment)} ${key}\n${title}\n${body}`),
        theirs,
      );
      assert.equal(
        planned.some(({ title }) => title.includes("demain")),
        false,
        "nothing is for tomorrow once it is there",
      );
    }
    await server.close();
  });

  test("there are none for someone who wants none, and nothing is said of a day with nothing to see to", async () => {
    onTheClockOf("Africa/Dakar");
    const { server, farm } = await notifiedFarm();
    const phone = await phoneOf(server, worker, "2026-12-15");
    await phone.sync();
    const planned = async () =>
      (await plannedSummaries(phone.database, { person: worker, farms: [{ id: farm, name: "Keur Samba" }], now: at("2026-12-15T12:00:00Z"), words })).map(
        (one) => one.data.day,
      );
    assert.deepEqual(await planned(), []);
    await addUpkeep(server, owner, farm, { name: "Shelter A", every_days: 30, first_due_on: "2026-12-18" });
    await phone.sync();
    assert.deepEqual(await planned(), ["2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21"], "from its day to the last that is planned");
    assert.equal(daysPlanned, 7);
    await choose(phone.database, { farmId: farm, userId: worker, zone: "Africa/Dakar" }, { morning: false });
    assert.deepEqual(await planned(), []);
    await choose(phone.database, { farmId: farm, userId: worker, zone: "Africa/Dakar" }, { eveningAt: "18:00" });
    assert.deepEqual(await planned(), ["2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21"], "the evening before");
    await choose(phone.database, { farmId: farm, userId: worker, zone: "Africa/Dakar" }, { enabled: false });
    assert.deepEqual(await planned(), []);
    await server.close();
  });
});

test("the readings of the farm for the summaries stop as soon as they are no longer wanted", async () => {
  onTheClockOf("Africa/Dakar");
  const { server, farm } = await notifiedFarm();
  await addUpkeep(server, owner, farm, { name: "Shelter A", every_days: 30, first_due_on: "2026-12-15" });
  const phone = await phoneOf(server, worker, "2026-12-15");
  await phone.sync();
  const whom = { person: worker, farms: [{ id: farm, name: "Keur Samba" }], now: at("2026-12-15T12:00:00Z"), words };
  let readings = 0;
  const counting = (most) => async () => {
    readings += 1;
    return readings <= most;
  };
  assert.equal((await plannedSummaries(phone.database, whom, counting(100))).length, 6);
  assert.equal(readings, 6, "one for each day");
  readings = 0;
  assert.equal(await plannedSummaries(phone.database, whom, counting(2)), null);
  assert.equal(readings, 3);
  await server.close();
});

describe("the quiet hours on this phone", () => {
  test("end where the person said, over midnight and when the clock changes", () => {
    onTheClockOf("Europe/Paris");
    const night = { from: "21:00", until: "06:00" };
    const after = (moment, quiet = night) => written(afterQuiet(Date.parse(moment), quiet));
    assert.equal(after("2026-12-15T12:00:00Z"), "2026-12-15T12:00");
    assert.equal(after("2026-12-15T20:00:00Z"), "2026-12-16T05:00", "21:00 there");
    assert.equal(after("2026-12-15T19:59:00Z"), "2026-12-15T19:59");
    assert.equal(after("2026-12-16T04:59:00Z"), "2026-12-16T05:00");
    assert.equal(after("2026-12-16T05:00:00Z"), "2026-12-16T05:00");
    assert.equal(after("2026-03-28T23:00:00Z"), "2026-03-29T04:00", "the night when an hour is lost");
    assert.equal(after("2026-10-24T22:00:00Z"), "2026-10-25T05:00", "the night when one is won");
    assert.equal(after("2026-12-15T12:30:00Z", { from: "12:00", until: "14:00" }), "2026-12-15T13:00");
    assert.equal(after("2026-12-15T20:00:00Z", null), "2026-12-15T20:00");
  });
});

describe("a phone that was off at the moment of one", () => {
  // Until when Android may still show it, and what it says then (plugins/missed-reminders/ReminderReceiver.kt).
  const stretches = (planned) => planned.late.map(({ from, to, body }) => `${written(from)} ${written(to)} ${body}`);
  const farmWith = async (tasks, chosen = {}) => {
    const { server, farm, prefer } = await notifiedFarm();
    for (const task of tasks) await addTask(server, owner, farm, { kind: "general", created_at: before, ...task });
    await prefer(worker, { time_zone: "Africa/Dakar", ...chosen });
    const phone = await phoneOf(server, worker, "2026-12-15");
    await phone.sync();
    await server.close();
    return { person: worker, farms: [{ id: farm, name: "Keur Samba" }], now: at("2026-12-15T00:00:00Z"), words, database: phone.database };
  };
  const lateOf = async (task, chosen) => {
    const { database, ...whom } = await farmWith([{ title: "Fetch water", due_on: "2026-12-15", remind_before: 0, ...task }], chosen);
    const [planned] = await plannedReminders(database, whom);
    return stretches(planned);
  };

  test("shows a reminder for half a day, in the words of that time", async () => {
    onTheClockOf("Africa/Dakar");
    assert.deepEqual(await lateOf({ due_at: "08:00" }), ["2026-12-15T08:00 2026-12-15T20:00 Due today at 8:00 AM · Keur Samba"]);
    assert.deepEqual(await lateOf({ due_at: "17:30", remind_before: 60 }), [
      "2026-12-15T16:30 2026-12-16T00:00 Due today at 5:30 PM · Keur Samba",
      "2026-12-16T00:00 2026-12-16T04:30 Was due Dec 15 at 5:30 PM · Keur Samba",
    ]);
    assert.deepEqual(await lateOf({ due_on: "2026-12-16", due_at: "01:00", remind_before: 120 }), [
      "2026-12-15T23:00 2026-12-16T00:00 Due tomorrow at 1:00 AM · Keur Samba",
      "2026-12-16T00:00 2026-12-16T11:00 Due today at 1:00 AM · Keur Samba",
    ]);
  });

  test("shows nothing in the quiet hours", async () => {
    onTheClockOf("Africa/Dakar");
    const night = { quiet_from: "21:00", quiet_until: "06:00" };
    assert.deepEqual(await lateOf({ due_at: "20:00" }, night), [
      "2026-12-15T20:00 2026-12-15T21:00 Due today at 8:00 PM · Keur Samba",
      "2026-12-16T06:00 2026-12-16T08:00 Was due Dec 15 at 8:00 PM · Keur Samba",
    ]);
    assert.deepEqual(await lateOf({ due_at: "16:30" }, night), ["2026-12-15T16:30 2026-12-15T21:00 Due today at 4:30 PM · Keur Samba"]);
    // One that waited for the end of the night has half a day from there.
    assert.deepEqual(await lateOf({ due_at: "05:00" }, night), ["2026-12-15T06:00 2026-12-15T18:00 Due today at 5:00 AM · Keur Samba"]);
    assert.deepEqual(await lateOf({ due_at: "11:00" }, { quiet_from: "12:00", quiet_until: "14:00" }), [
      "2026-12-15T11:00 2026-12-15T12:00 Due today at 11:00 AM · Keur Samba",
      "2026-12-15T14:00 2026-12-15T23:00 Due today at 11:00 AM · Keur Samba",
    ]);
  });

  for (const [index, zone] of zones.entries()) {
    test(`leaves out no other minute, on the clock of ${zone}, also when that clock changes`, async () => {
      onTheClockOf(zone);
      const { server, farm, prefer } = await notifiedFarm();
      const { below, one } = numbers(5000 + index);
      const first = ["2026-03-06", "2026-03-27", "2026-10-30", "2026-04-03", "2026-12-20", "2026-10-23"][index];
      for (let count = 0; count < 12; count += 1) {
        await addTask(server, owner, farm, {
          title: `Task ${count}`,
          kind: "general",
          due_on: dayFrom(first, 1 + below(4)),
          due_at: one([null, "00:15", "02:30", "05:59", "12:00", "17:45", "20:59", "23:59"]),
          remind_before: one([0, 30, 120, 1440]),
          created_at: before,
        });
      }
      const phone = await phoneOf(server, worker, first);
      const whom = { person: worker, farms: [{ id: farm, name: "Keur Samba" }], now: at(`${first}T00:00:00Z`), words };
      for (const [quiet_from, quiet_until] of [
        [null, null],
        ["21:00", "06:00"],
        ["01:30", "04:00"],
        ["12:00", "14:15"],
      ]) {
        await prefer(worker, { quiet_from, quiet_until, time_zone: zone });
        await phone.sync();
        const quiet = quiet_from && { from: quiet_from, until: quiet_until };
        const planned = await plannedReminders(phone.database, whom);
        assert.ok(planned.length > 5, `${planned.length}`);
        for (const reminder of planned) {
          assert.equal(reminder.late[0].from, reminder.at);
          assert.equal(reminder.late[0].body, reminder.body);
          for (let moment = reminder.at; moment < reminder.at + longestLate; moment += 5 * 60000) {
            const now = reminder.late.filter((late) => moment >= late.from && moment < late.to);
            const isQuiet = afterQuiet(moment, quiet) !== moment;
            assert.equal(now.length, isQuiet ? 0 : 1, `${reminder.key} at ${written(moment)}`);
            if (isQuiet) continue;
            const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone, dateStyle: "short" }).format(moment);
            const [{ due_at: hour }] = await phone.database.all("select due_at from farm_tasks where id = ?", [reminder.data.details.id]);
            const details = { title: reminder.title, ...(hour ? { at: hour } : {}) };
            assert.equal(now[0].body, words.sayOf("Keur Samba", { kind: "reminder", stage: "sent", day: reminder.data.day, details }, day).text);
          }
          assert.ok(reminder.late.at(-1).to <= reminder.at + longestLate);
        }
      }
      await server.close();
    });
  }

  test("shows a summary on its day alone, until the next one is there", async () => {
    onTheClockOf("Africa/Dakar");
    const lateSummaries = async (chosen) => {
      const { database, ...whom } = await farmWith([{ title: "Fetch water", due_on: "2026-12-16" }], chosen);
      return (await plannedSummaries(database, whom)).slice(0, 3).map((summary) => {
        assert.ok(summary.late.every((late) => late.body === summary.body));
        return summary.late.map(({ from, to }) => `${written(from)} ${written(to)}`);
      });
    };
    assert.deepEqual(await lateSummaries({ morning_at: "06:30" }), [
      ["2026-12-16T06:30 2026-12-16T18:30"],
      ["2026-12-17T06:30 2026-12-17T18:30"],
      ["2026-12-18T06:30 2026-12-18T18:30"],
    ]);
    assert.deepEqual(await lateSummaries({ morning_at: "06:30", evening_at: "18:00" }), [
      ["2026-12-15T18:00 2026-12-16T00:00"],
      ["2026-12-16T06:30 2026-12-16T18:00"],
      ["2026-12-16T18:00 2026-12-17T00:00"],
    ]);
    assert.deepEqual(await lateSummaries({ morning_at: "11:00", evening_at: "20:00", quiet_from: "21:00", quiet_until: "06:00" }), [
      ["2026-12-15T20:00 2026-12-15T21:00"],
      ["2026-12-16T11:00 2026-12-16T20:00"],
      ["2026-12-16T20:00 2026-12-16T21:00"],
    ]);
  });
});

describe("what the phone is asked to change", () => {
  const one = (tag, title = "Fetch water", moment = 1000, late = []) => ({
    ...{ kind: "reminder", tag, farm: "f", key: tag, at: moment, title, body: "Due today", late, data: {} },
  });
  const holding = (list, how = "loud") => list.map((planned) => ({ tag: planned.tag, mark: markOf(planned, how) }));

  test("is only what is not there yet, what is no longer to come, and what is said otherwise", () => {
    const [first, second, third] = [one("a"), one("b"), one("c")];
    assert.deepEqual(differences(holding([first, second]), [first, second], "loud"), { away: [], anew: [] });
    assert.deepEqual(differences(holding([first, second]), [second, third], "loud"), { away: ["a"], anew: [third] });
    const later = one("a", "Fetch water", 2000);
    assert.deepEqual(differences(holding([first]), [later], "loud"), { away: [], anew: [later] });
    assert.deepEqual(differences(holding([first]), [one("a", "Water")], "loud").anew.length, 1);
    const shorter = one("a", "Fetch water", 1000, [{ from: 1000, to: 1500, body: "Due today" }]);
    assert.deepEqual(differences(holding([first]), [shorter], "loud").anew, [shorter], "other quiet hours");
    assert.deepEqual(differences(holding([first]), [first], "silent"), { away: [], anew: [first] }, "it is to ring otherwise");
    assert.deepEqual(differences([{ tag: "a", mark: null }], [first], "loud").anew, [first], "one of an app of before");
    assert.deepEqual(differences(holding([first, second]), [first, second], "loud", { afresh: true }), { away: [], anew: [first, second] });
    assert.deepEqual(differences(holding([first]), [], "loud"), { away: ["a"], anew: [] });
  });
});

test("a phone that has never been chosen on goes by what everybody gets", async () => {
  const database = await openPhone();
  assert.deepEqual(await readPreferences(database, "no farm", "nobody"), usual);
});
