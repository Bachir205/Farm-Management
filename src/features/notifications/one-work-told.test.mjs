// Checks that nobody is told twice of a cleaning or a service that somebody planned for the very day on
// which it comes back by itself: neither by the server, up to what goes out on that day, nor by the
// phone that has no connection. That nobody hears less of it either, whatever they chose to be told of.
// And what becomes of a notification that was given before the two were one.
// On a real Postgres in memory and on the phones' own SQLite. Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";

import { say } from "../../../supabase/functions/send-reminders/words.ts";
import { dayAfter } from "../../lib/calendar-date.ts";
import { ok } from "../../lib/sync/testing/farm-with-phones.mjs";
import { addUpkeep } from "../../lib/sync/testing/phone-and-server.mjs";
import { correctUpkeepItem, markUpkeepDone, readUpkeepEntry, recordUpkeep, takeBackUpkeep } from "../farm/upkeep/upkeep-records.ts";
import { completeTask, createTask, noPlan, readBoard, tasksToDo } from "../tasks/task-records.ts";
import { readOutcomes } from "./notice-outcomes.ts";
import { readNotices, standingOf } from "./notification-records.ts";
import { noticeWordsIn } from "./notification-words.ts";
import { plannedSummaries } from "./own-notifications.ts";
import { toPreferences } from "./preference-records.ts";
import { reminderItems } from "./reminder-items.ts";
import { textsIn } from "./testing/app-texts.mjs";
import { notifiedFarm, owner, worker } from "./testing/notified-farm.mjs";
import { phoneOf } from "./testing/random-farm.mjs";
import { thingsToTell } from "./things-to-tell.ts";

const monday = "2026-12-14";
const [tuesday, wednesday, thursday, friday] = [1, 2, 3, 4].map((days) => dayAfter(monday, days));
const at = (day, hour = "10:00") => `${day}T${hour}:00.000Z`;
const orders = ["the owner first", "the worker first"];

const kinds = {
  cleaning: { name: "Shelter A", words: "reminders.clean", task: "cleaning", told: "cleaning" },
  equipment: { name: "Water pump", words: "reminders.service", task: "maintenance", told: "service" },
};

// Cleaned on the Monday, as every week. Nobody has looked at the farm since.
async function aFarm({ kind = "cleaning", every = 7 } = {}) {
  const env = await notifiedFarm({ from: at(monday, "12:00") });
  const { server, farm } = env;
  const { name, words, task } = kinds[kind];
  await env.phone(owner);
  await env.phone(worker, { language: "fr" });
  const item = await addUpkeep(server, owner, farm, { kind, name, every_days: every, first_due_on: monday });
  const mine = { user: owner, ...(await phoneOf(server, owner, monday)) };
  const theirs = { user: worker, ...(await phoneOf(server, worker, monday)) };
  const inStep = async (order = orders[0]) => {
    const phones = order === orders[0] ? [mine, theirs] : [theirs, mine];
    for (const phone of [...phones, ...phones]) await phone.sync();
  };
  await mine.sync();
  await ok(recordUpkeep(mine.database, { id: randomUUID(), farmId: farm, itemId: item, userId: owner, act: "done", day: monday, notes: null, at: at(monday) }));
  await inStep();

  const plans = (phone, { language = "en", plan, day = wednesday } = {}) =>
    createTask(phone.database, {
      ...{ id: randomUUID(), farmId: farm, userId: phone.user, animals: [], title: textsIn.getFixedT(language, "tasks")(words, { name }) },
      ...{ kind: task, species: null, dueOn: day, health: null, notes: "Bring lime", plan, planned: { item, act: "done" }, at: at(monday) },
    });
  const comesEvery = async ({ database }, everyDays) => {
    const { name: now, species, everyDays: before, firstDueOn, notes } = await readUpkeepEntry(database, farm, item, monday);
    const opened = { name: now, species, everyDays: before, firstDueOn, notes };
    return ok(correctUpkeepItem(database, farm, item, { ...opened, everyDays, opened }));
  };
  const theTask = async ({ database }) => tasksToDo(await readBoard(database, farm, monday)).find((one) => one.planned?.item === item);
  return { ...env, kind, item, mine, theirs, inStep, plans, comesEvery, theTask };
}

// Planned on one phone and made to come back every two days on the other, without a connection. Then the server looks at
// the farm for the first time, with what its people have chosen.
async function met({ kind, order, plan, chosen = {} } = {}) {
  const found = await aFarm({ kind });
  await ok(found.plans(found.mine, { plan }));
  await found.comesEvery(found.theirs, 2);
  await found.inStep(order);
  await found.startAt();
  for (const person of [owner, worker]) await found.prefer(person, chosen);
  await found.tick(at(monday, "12:01"));
  return found;
}

// What goes out at a moment: to whom, and the lines of it.
const sent = async (env, moment) => {
  const jobs = await env.claim(moment);
  await env.settle(
    jobs.map((job) => ({ delivery: job.delivery, ticket: `ticket-${job.delivery}` })),
    moment,
  );
  return jobs.map(({ person, kind, details }) => {
    const { lines = [], count } = JSON.parse(details);
    return { person: person === owner ? "owner" : "worker", kind, lines, count };
  });
};
const saysOf = (lines) => lines.map((line) => `${line.kind} ${line.stage}`);

describe("a cleaning or a service that somebody planned for its own day", () => {
  for (const kind of ["cleaning", "equipment"]) {
    for (const order of orders) {
      test(`is told once on that day, to each of them, with and without a connection: ${kind}, ${order}`, async () => {
        const env = await met({ kind, order });
        const { server, farm, item, mine, theTask, tick, told } = env;
        const { id, title } = await theTask(mine);
        // A service is spoken of from three days before, also when somebody planned it.
        const before = kind === "equipment" ? ["task soon"] : [];
        for (const [day, expected] of [
          [tuesday, before],
          [wednesday, ["task today"]],
        ]) {
          await tick(at(day, "07:00"));
          const jobs = await sent(env, at(day, "07:00"));
          assert.deepEqual(
            jobs.map((job) => [job.person, job.kind, job.count, saysOf(job.lines)]).sort(),
            expected.length === 0
              ? []
              : [
                  ["owner", "summary", 1, expected],
                  ["worker", "summary", 1, expected],
                ],
            day,
          );
          for (const { lines } of jobs) assert.deepEqual([lines[0].details.id, lines[0].day], [id, wednesday]);
        }
        for (const person of [owner, worker]) {
          const rows = (await told(person)).filter((row) => row.kind !== "summary");
          assert.deepEqual(
            rows.map((row) => [row.kind, row.day, row.details.also, row.details.entry]),
            [...before, "task today"].map(() => ["task", wednesday, kinds[kind].told, item]),
          );
          // On the day of it, a service goes before what can wait.
          assert.equal(rows.at(-1).priority, kind === "equipment" ? "high" : "normal");
        }

        // The phone that nobody can reach says the same by itself, in the words of the server.
        const words = noticeWordsIn(textsIn, "en");
        const whom = { person: owner, farms: [{ id: farm, name: "Keur Samba" }], now: new Date(at(tuesday, "08:00")), words };
        const [summary] = (await plannedSummaries(mine.database, whom)).filter((one) => one.key.includes(wednesday));
        const details = { slot: "morning", count: 1, lines: [{ kind: "task", stage: "today", day: wednesday, details: { id, title } }] };
        assert.equal(summary.body, say({ kind: "summary", stage: "sent", day: wednesday, details }, "Keur Samba", wednesday, "en").text);
        await server.close();
      });
    }
  }

  test("is told to whoever wants to hear of tasks or of cleanings, as many days before as they chose, by both alike", async () => {
    const env = await met({ kind: "cleaning" });
    const { server, farm, theirs, prefer } = env;
    const named = ["cleaning", "tasks", "cleaning_days", "task_days"];
    for (const [values, from] of [
      [[true, true, 0, 0], wednesday],
      [[true, false, 0, 0], wednesday],
      [[false, true, 0, 0], wednesday],
      [[false, false, 9, 9], null],
      [[true, false, 1, 9], tuesday],
      [[true, true, 1, 2], monday],
      [[false, true, 9, 1], tuesday],
    ]) {
      const row = Object.fromEntries(named.map((name, index) => [name, values[index]]));
      await prefer(worker, row);
      const preferences = toPreferences(Object.fromEntries(Object.entries(row).map(([name, value]) => [name, Number(value)])));
      for (const day of [monday, tuesday, wednesday, thursday]) {
        const { rows } = await server.query("select private.things_to_tell($1, $2, $3::date) as things", [farm, worker, day]);
        const mine = thingsToTell(reminderItems(await readBoard(theirs.database, farm, day)), preferences, worker, day);
        assert.deepEqual(mine, rows[0].things, `${JSON.stringify(row)} on ${day}`);
        assert.equal(mine.length, from !== null && day >= from ? 1 : 0, `${JSON.stringify(row)} on ${day}`);
      }
    }
    await server.close();
  });

  test("is told to the one it was given to, and to nobody else", async () => {
    const env = await met({ kind: "cleaning", plan: { ...noPlan, assignedTo: worker } });
    assert.deepEqual(
      (await sent(env, at(monday, "12:01"))).map((job) => [job.person, job.kind]),
      [["worker", "assigned"]],
    );
    await env.ticks(at(tuesday, "07:00"), at(wednesday, "07:00"));
    assert.deepEqual(
      (await sent(env, at(wednesday, "07:00"))).map((job) => [job.person, job.kind, saysOf(job.lines)]),
      [["worker", "summary", ["task today"]]],
    );
    await env.server.close();
  });

  test("and nobody is told of it any more once it is done, whichever way, in the last minutes of the night too", async () => {
    for (const way of ["the task", "its page"]) {
      const env = await met({ kind: "cleaning", chosen: { quiet_from: "20:00", quiet_until: "08:00" } });
      const { server, farm, item, theirs, inStep, theTask, tick, ticks } = env;
      await ticks(at(tuesday, "07:00"), at(wednesday, "07:00"));
      assert.deepEqual(await sent(env, at(wednesday, "07:00")), [], "it waits for the end of the night");
      const note = randomUUID();
      if (way === "the task") {
        await ok(completeTask(theirs.database, farm, (await theTask(theirs)).id, true, at(wednesday, "07:30"), note));
      } else {
        await ok(
          markUpkeepDone(theirs.database, { id: note, farmId: farm, itemId: item, userId: worker, need: "done", day: wednesday, at: at(wednesday, "07:30") }),
        );
      }
      await inStep();
      assert.deepEqual(await sent(env, at(wednesday, "08:00")), [], way);
      // The next time is told on its own day, once, as what it is again.
      for (const day of [thursday, friday]) {
        await tick(at(day, "08:00"));
        assert.deepEqual(
          (await sent(env, at(day, "08:00"))).map((job) => saysOf(job.lines)),
          day === friday ? [["cleaning today"], ["cleaning today"]] : [],
        );
      }
      await server.close();
    }
  });

  test("nor where whoever did it had not heard that it was planned: what waits goes nowhere, and what was given says that it is done", async () => {
    for (const isPlanFirst of [true, false]) {
      for (const quiet of [{ quiet_from: "20:00", quiet_until: "08:00" }, {}]) {
        const env = await aFarm();
        const { server, farm, item, mine, theirs, inStep, plans, comesEvery, theTask, startAt, prefer, tick, ticks } = env;
        // Without a connection: planned on one phone, and done on the other one, where it comes back every two days by then.
        await ok(plans(mine));
        const { id } = await theTask(mine);
        await comesEvery(theirs, 2);
        if (isPlanFirst) await mine.sync();
        await startAt();
        for (const person of [owner, worker]) await prefer(person, quiet);
        await ticks(at(monday, "12:01"), at(tuesday, "07:00"), at(wednesday, "07:00"));
        const given = (await sent(env, at(wednesday, "07:00"))).map((job) => saysOf(job.lines));
        assert.deepEqual(given, isPlanFirst && !quiet.quiet_from ? [["task today"], ["task today"]] : []);

        const noted = { id: randomUUID(), farmId: farm, itemId: item, userId: worker, need: "done", day: wednesday, at: at(wednesday, "07:30") };
        await ok(markUpkeepDone(theirs.database, noted));
        await theirs.sync();
        await inStep();
        await tick(at(wednesday, "07:45"));
        for (const moment of [at(wednesday, "08:00"), at(wednesday, "12:00"), at(thursday, "08:00")]) {
          await tick(moment);
          assert.deepEqual(await sent(env, moment), [], `${isPlanFirst ? "planned" : "done"} first, at ${moment}`);
        }
        for (const { database, user } of [mine, theirs]) {
          const standing = standingOf(await readBoard(database, farm, wednesday));
          const notices = (await readNotices(database, farm, user, standing)).filter((notice) => notice.key.startsWith(`task:${id}`));
          const outcomes = await readOutcomes(database, farm, notices, standing);
          assert.deepEqual(
            notices.map((notice) => outcomes[notice.id]),
            isPlanFirst ? ["done"] : [],
          );
        }
        await server.close();
      }
    }
  });
});

describe("what was told of the cleaning before somebody's plan for that day arrived", () => {
  test("is still to do as long as the task is, and done once that is, on both phones", async () => {
    for (const way of ["the task", "its page"]) {
      const env = await aFarm({ every: 2 });
      const { server, farm, item, mine, theirs, inStep, plans, comesEvery, startAt, tick, ticks, theTask } = env;
      // This phone has not heard yet of how often it is cleaned.
      await comesEvery(mine, 7);
      await inStep();
      await comesEvery(mine, 2);
      await mine.sync();
      await ok(plans(theirs, { language: "fr" }));
      await startAt();
      await ticks(at(monday, "12:01"), at(tuesday, "07:00"), at(wednesday, "07:00"));
      assert.deepEqual(
        (await sent(env, at(wednesday, "07:00"))).map((job) => saysOf(job.lines)),
        [["cleaning today"], ["cleaning today"]],
      );

      await inStep("the worker first");
      await tick(at(wednesday, "09:00"));
      assert.deepEqual(await sent(env, at(wednesday, "09:00")), [], "nobody is told of it once more that day");
      await inStep();
      const became = async ({ database, user }, day) => {
        const board = await readBoard(database, farm, day);
        const standing = standingOf(board);
        const notices = (await readNotices(database, farm, user, standing)).filter((notice) => notice.kind === "cleaning");
        const outcomes = await readOutcomes(database, farm, notices, standing);
        return notices.map((notice) => [notice.key, notice.isOver, outcomes[notice.id]]);
      };
      const key = `cleaning:${item}:${wednesday}`;
      for (const phone of [mine, theirs]) assert.deepEqual(await became(phone, wednesday), [[key, true, "open"]]);

      const note = randomUUID();
      const { id } = await theTask(mine);
      const does = (isDone, moment) =>
        way === "the task"
          ? completeTask(mine.database, farm, id, isDone, moment, note)
          : isDone
            ? markUpkeepDone(mine.database, { id: note, farmId: farm, itemId: item, userId: owner, need: "done", day: wednesday, at: moment })
            : takeBackUpkeep(mine.database, farm, { id: note, day: wednesday }, moment);
      await ok(does(true, at(wednesday, "11:00")));
      await inStep();
      for (const phone of [mine, theirs]) assert.deepEqual(await became(phone, wednesday), [[key, true, "done"]], way);
      await ok(does(false, at(wednesday, "11:01")));
      await inStep();
      for (const phone of [mine, theirs]) assert.deepEqual(await became(phone, wednesday), [[key, true, "open"]], way);
      await server.close();
    }
  });
});
