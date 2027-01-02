// Checks that a cleaning or a service that somebody plans for another day is to do once on that
// day: whatever language the phones speak, however many people plan it without knowing of each
// other, in whatever order they come back, and whatever becomes of an answer on its way. What only
// looks alike stays what it is: another entry of that name, another day, a task that somebody
// typed, what was done, and the next time that comes by itself.
// On a real Postgres in memory and on the phones' own SQLite. Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { dayAfter, dayOf } from "../../lib/calendar-date.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import { fails, farmWithPhones, nothingWaits, ok } from "../../lib/sync/testing/farm-with-phones.mjs";
import { addTask, addUpkeep, changesFor, done, newServer, pagesFor } from "../../lib/sync/testing/phone-and-server.mjs";
import { asUser } from "../../../supabase/tests/server-database.mjs";
import { readUpkeepEntry, recordUpkeep } from "../farm/upkeep/upkeep-records.ts";
import { textsIn } from "../notifications/testing/app-texts.mjs";
import { completeTask, correctTask, createTask, noPlan, readBoard, readTaskEntry, removeTask, reopenTask, tasksToDo, undoTaskChange } from "./task-records.ts";

const today = dayOf(new Date());
const extra = dayAfter(today, 2);
const later = dayAfter(today, 4);
const nextWeek = dayAfter(today, 7);

let server;
before(async () => {
  server = await newServer();
});
after(() => server.close());

const words = { cleaning: "reminders.clean", equipment: "reminders.service" };
const titleIn = (language, { kind, name }) => textsIn.getFixedT(language, "tasks")(words[kind], { name });

// A farm with a shelter that is cleaned every week, and was today; with the phones of its people.
async function aFarm({ kind = "cleaning", name = "Shelter A", phones = ["owner", "worker"] } = {}) {
  const found = await farmWithPhones(server);
  const { farm, owner } = found;
  const item = await addUpkeep(server, owner, farm, { kind, name, every_days: 7, first_due_on: today });
  const people = [];
  for (const who of phones) people.push(await found.phone(found[who]));
  const [first] = people;
  await ok(recordUpkeep(first.db, { id: randomUUID(), farmId: farm, itemId: item, userId: first.user, act: "done", day: today, notes: null }));
  await found.inStep(...people);

  // Plans it as the screen does, in the language of the phone. Gives what the screen is answered.
  const plans = (phone, { language = "en", day = extra, of = { item, kind, name }, act = "done", notes = null } = {}) =>
    createTask(phone.db, {
      ...{
        id: randomUUID(),
        farmId: farm,
        userId: phone.user,
        animals: [],
        title: titleIn(language, of),
        kind: of.kind === "cleaning" ? "cleaning" : "maintenance",
      },
      ...{ species: null, dueOn: day, health: null, notes, planned: { item: of.item, act } },
    });
  // What is to do on a phone: the tasks, and the next time that comes by itself.
  const toDo = async ({ db }) => {
    const board = await readBoard(db, farm, today);
    return tasksToDo(board)
      .map((task) => `${task.dueOn} ${task.title}${task.notes === null ? "" : ` (${task.notes})`}`)
      .sort();
  };
  const byItself = async ({ db }) => (await readUpkeepEntry(db, farm, item, today)).dueOn;
  const onServer = async () =>
    (
      await server.query(
        "select id, title, due_on::text as day, notes from public.farm_tasks where farm_id = $1 and completed_at is null and deleted_at is null order by due_on, title",
        [farm],
      )
    ).rows;
  // Both phones and the farm say the same, nothing waits, and the weekly one is where it was.
  const everywhere = async (expected, others = people) => {
    for (const phone of others) {
      assert.deepEqual(await toDo(phone), expected);
      assert.deepEqual(await phone.waiting(), nothingWaits);
      assert.equal(await byItself(phone), nextWeek, "the next time that comes by itself");
    }
    assert.deepEqual((await onServer()).map((task) => `${task.day} ${task.title}${task.notes === null ? "" : ` (${task.notes})`}`).sort(), expected);
  };
  const only = async ({ db }) => {
    const tasks = tasksToDo(await readBoard(db, farm, today));
    assert.equal(tasks.length, 1);
    return tasks[0];
  };
  return { ...found, item, people, plans, toDo, byItself, onServer, everywhere, only };
}
const cleanA = { en: "Clean: Shelter A", fr: "Nettoyer : Shelter A" };

describe("a cleaning that is planned for the same day once more", () => {
  for (const [first, second] of [
    ["en", "fr"],
    ["fr", "en"],
    ["en", "en"],
  ]) {
    test(`is the one that is there, on another phone: ${first}, then ${second}`, async () => {
      const { farm, people, plans, inStep, everywhere, only } = await aFarm();
      const [mine, theirs] = people;
      await ok(plans(mine, { language: first }));
      await inStep(mine, theirs);
      const { id } = await only(theirs);
      assert.deepEqual(await plans(theirs, { language: second }), { ok: false, error: "planned", task: id }, "it says which one it is");
      await inStep(theirs, mine);
      await everywhere([`${extra} ${cleanA[first]}`]);
      assert.equal((await readTaskEntry(theirs.db, farm, id)).title, cleanA[first]);
    });
  }

  test("is the one that is there, on one phone whose language was changed", async () => {
    const { people, plans, everywhere, inStep, only } = await aFarm();
    const [mine] = people;
    await ok(plans(mine, { language: "en" }));
    const { id } = await only(mine);
    for (const language of ["fr", "en", "fr"]) assert.deepEqual(await plans(mine, { language }), { ok: false, error: "planned", task: id });
    await inStep(...people);
    await everywhere([`${extra} ${cleanA.en}`]);
  });

  test("is written once where it is pressed twice", async () => {
    const { people, plans, everywhere, inStep } = await aFarm();
    const [mine] = people;
    const answers = await Promise.all([plans(mine), plans(mine), plans(mine, { language: "fr" })]);
    assert.deepEqual(
      answers.map((answer) => answer.ok),
      [true, false, false],
    );
    await inStep(...people);
    await everywhere([`${extra} ${cleanA.en}`]);
  });
});

describe("two people who plan it without knowing of each other", () => {
  for (const [first, second] of [
    ["en", "fr"],
    ["fr", "en"],
  ]) {
    for (const order of ["the owner first", "the worker first"]) {
      test(`have one to do, in the words of whoever came first: ${first} and ${second}, ${order}`, async () => {
        const { people, plans, inStep, everywhere, only } = await aFarm();
        const [mine, theirs] = people;
        await ok(plans(mine, { language: first }));
        await ok(plans(theirs, { language: second }));
        await inStep(...(order === "the owner first" ? [mine, theirs] : [theirs, mine]));
        await everywhere([`${extra} ${cleanA[order === "the owner first" ? first : second]}`]);
        assert.equal((await only(mine)).id, (await only(theirs)).id);
        // And once more says that it is there.
        for (const phone of people) assert.equal((await plans(phone, { language: "fr" })).error, "planned");
      });
    }
  }

  test("three of them too, in any order", async () => {
    for (const [one, two, three] of [
      [0, 1, 2],
      [2, 0, 1],
      [1, 2, 0],
    ]) {
      const { people, plans, inStep, everywhere } = await aFarm({ phones: ["owner", "worker", "owner"] });
      for (const [index, phone] of people.entries()) await ok(plans(phone, { language: index % 2 ? "fr" : "en" }));
      await inStep(people[one], people[two], people[three]);
      await inStep(...people);
      await everywhere([`${extra} ${one % 2 ? cleanA.fr : cleanA.en}`]);
    }
  });

  test("lose nothing of what they wrote beside it", async () => {
    const cases = [
      ["Bring lime", "Use the new brush", "Bring lime\nUse the new brush"],
      ["Bring lime", null, "Bring lime"],
      [null, "Use the new brush", "Use the new brush"],
      ["Bring lime", "Bring lime", "Bring lime"],
    ];
    for (const [ours, others, both] of cases) {
      const { people, plans, inStep, everywhere } = await aFarm();
      const [mine, theirs] = people;
      await ok(plans(mine, { notes: ours }));
      await ok(plans(theirs, { notes: others, language: "fr" }));
      await inStep(mine, theirs);
      await inStep(mine, theirs);
      await everywhere([`${extra} ${cleanA.en} (${both})`]);
    }
  });

  test("and one of them changed theirs before they were back: that stands, and is asked of nobody", async () => {
    const { farm, people, plans, inStep, everywhere, only } = await aFarm();
    const [mine, theirs] = people;
    await ok(plans(mine));
    await ok(plans(theirs, { language: "fr" }));
    const opened = await only(theirs);
    const plan = { ...noPlan, dueAt: "15:00", assignedTo: theirs.user, isImportant: true };
    await ok(correctTask(theirs.db, farm, opened.id, { ...opened, title: "Clean with lime", plan, opened }));
    await inStep(mine, theirs);
    await inStep(mine, theirs);
    await everywhere([`${extra} Clean with lime`]);
    for (const phone of people) {
      const { dueAt, assignedTo, isImportant } = await only(phone);
      assert.deepEqual({ dueAt, assignedTo, isImportant }, { dueAt: "15:00", assignedTo: theirs.user, isImportant: true });
    }
  });

  test("and both changed the same of theirs: a person decides, and it is still one", async () => {
    const { farm, people, plans, inStep, only, onServer, everywhere } = await aFarm();
    const [mine, theirs] = people;
    await ok(plans(mine));
    await ok(plans(theirs, { language: "fr" }));
    for (const [phone, title] of [
      [mine, "Clean with lime"],
      [theirs, "Clean with soap"],
    ]) {
      const opened = await only(phone);
      await ok(correctTask(phone.db, farm, opened.id, { ...opened, title, opened }));
      if (phone === mine) {
        // The farm has it as it was planned, and then as it was corrected.
        await phone.db.run("update farm_tasks set title = ? where id = ?", [cleanA.en, opened.id]);
        await phone.connect();
        const again = await only(phone);
        await ok(correctTask(phone.db, farm, again.id, { ...again, title, opened: again }));
        await phone.connect();
      }
    }
    await theirs.connect();
    assert.deepEqual(await theirs.waiting(), { waiting: 0, refused: 1 });
    assert.deepEqual(
      (await onServer()).map((task) => task.title),
      ["Clean with lime"],
    );
    const [refused] = (await readBoard(theirs.db, farm, today)).refused;
    assert.deepEqual([refused.title, refused.accepted.title], ["Clean with soap", "Clean with lime"]);
    await undoTaskChange(theirs.db, refused.id);
    await inStep(...people);
    await everywhere([`${extra} Clean with lime`]);
  });
});

describe("an answer that is lost on its way", () => {
  for (const [name, arrives] of [
    ["the farm has it already", true],
    ["the farm never had it", false],
  ]) {
    test(`${name}: once, also after a restart and when somebody else planned it meanwhile`, async () => {
      for (const isAlone of [true, false]) {
        const { people, plans, inStep, everywhere } = await aFarm();
        const [mine, theirs] = people;
        await ok(plans(mine, { notes: "Bring lime" }));
        const change = changesFor(server, mine.user);
        const calls = {
          fetchPage: pagesFor(server, mine.user),
          sendChange: async (request) => {
            if (request.table === "farm_tasks" && request.action === "add") {
              if (arrives) await change(request);
              return { ok: false, error: "offline" };
            }
            return change(request);
          },
        };
        assert.deepEqual(await syncAccount(mine.db, calls, mine.user), { ok: false, error: "offline" });
        if (!isAlone) {
          const answer = await plans(theirs, { language: "fr", notes: "Use the new brush" });
          assert.equal(answer.ok, true, "their phone has not heard of it");
          await theirs.connect();
        }
        await inStep(mine, theirs);
        await inStep(theirs, mine);
        const notes = isAlone ? "Bring lime" : arrives ? "Bring lime\nUse the new brush" : "Use the new brush\nBring lime";
        await everywhere([`${extra} ${isAlone || arrives ? cleanA.en : cleanA.fr} (${notes})`]);
      }
    });
  }

  // The phone has sent it, never heard of that, and finds another version there. Whose it is says the plan itself.
  const neverArrives = (phone) => {
    const change = changesFor(server, phone.user);
    return async (request) => (request.table === "farm_tasks" && request.action === "add" ? { ok: false, error: "offline" } : change(request));
  };
  const isNotHeard = async (phone, sendChange) => {
    assert.deepEqual(await syncAccount(phone.db, { fetchPage: pagesFor(server, phone.user), sendChange }, phone.user), { ok: false, error: "offline" });
  };
  const changes = async ({ db }, farm, opened, change) => ok(correctTask(db, farm, opened.id, { ...opened, ...change, opened }));

  test("the farm has somebody else's, who has worked on it since: what this one noted goes beside it", async () => {
    const { farm, people, plans, inStep, everywhere, only } = await aFarm();
    const [mine, theirs] = people;
    await ok(plans(theirs, { language: "fr", notes: "Use the new brush" }));
    await theirs.connect();
    await changes(theirs, farm, await only(theirs), { plan: { ...noPlan, dueAt: "15:00" } });
    await theirs.connect();
    await ok(plans(mine));
    await changes(mine, farm, await only(mine), { notes: "Bring lime" });
    await isNotHeard(mine, neverArrives(mine));
    await inStep(mine, theirs);
    await everywhere([`${extra} ${cleanA.fr} (Use the new brush\nBring lime)`]);
    for (const phone of people) assert.equal((await only(phone)).dueAt, "15:00");
  });

  test("the farm has somebody else's, who has put it off since: this day has one again, and so has the other", async () => {
    const { farm, people, plans, inStep, everywhere, only } = await aFarm();
    const [mine, theirs] = people;
    await ok(plans(theirs, { language: "fr" }));
    await theirs.connect();
    await changes(theirs, farm, await only(theirs), { dueOn: later });
    await theirs.connect();
    await ok(plans(mine));
    await isNotHeard(mine, neverArrives(mine));
    await inStep(mine, theirs);
    await everywhere([`${extra} ${cleanA.en}`, `${later} ${cleanA.fr}`]);
  });

  test("the farm has this very one, and somebody has corrected it, put it off or removed it since: that stands", async () => {
    const cases = [
      [(phone, farm, opened) => changes(phone, farm, opened, { notes: "Bring soap" }), [`${extra} ${cleanA.en} (Bring soap)`]],
      [(phone, farm, opened) => changes(phone, farm, opened, { dueOn: later }), [`${later} ${cleanA.en} (Bring lime)`]],
      [(phone, farm, opened) => ok(removeTask(phone.db, farm, opened.id)), []],
    ];
    for (const [change, expected] of cases) {
      const { farm, people, plans, inStep, everywhere, only } = await aFarm();
      const [mine, theirs] = people;
      await ok(plans(mine, { notes: "Bring lime" }));
      const send = changesFor(server, mine.user);
      await isNotHeard(mine, async (request) => {
        const answer = await send(request);
        return request.table === "farm_tasks" ? { ok: false, error: "offline" } : answer;
      });
      await theirs.connect();
      await change(theirs, farm, await only(theirs));
      await theirs.connect();
      await inStep(mine, theirs);
      await everywhere(expected);
    }
  });

  test("and what was changed since goes on", async () => {
    const { farm, people, plans, inStep, everywhere, only } = await aFarm();
    const [mine] = people;
    await ok(plans(mine));
    const change = changesFor(server, mine.user);
    const calls = {
      fetchPage: pagesFor(server, mine.user),
      sendChange: async (request) => {
        const answer = await change(request);
        return request.table === "farm_tasks" ? { ok: false, error: "offline" } : answer;
      },
    };
    await syncAccount(mine.db, calls, mine.user);
    const opened = await only(mine);
    await ok(correctTask(mine.db, farm, opened.id, { ...opened, dueOn: later, notes: "Bring lime", opened }));
    await inStep(...people);
    await everywhere([`${later} ${cleanA.en} (Bring lime)`]);
  });
});

describe("the other days, and what becomes of it", () => {
  test("the day on which it comes by itself is taken, and any other one is free", async () => {
    const { people, plans, inStep, everywhere } = await aFarm();
    const [mine, theirs] = people;
    assert.deepEqual(await plans(mine, { day: nextWeek }), { ok: false, error: "planned", task: null });
    await ok(plans(mine));
    await ok(plans(theirs, { day: later, language: "fr" }));
    await inStep(...people);
    await everywhere([`${extra} ${cleanA.en}`, `${later} ${cleanA.fr}`]);
    assert.equal((await plans(mine, { day: later })).error, "planned");
  });

  test("put off to another day, its first one is free again, and the other one is taken", async () => {
    const { farm, people, plans, inStep, everywhere, only, toDo } = await aFarm();
    const [mine, theirs] = people;
    await ok(plans(mine));
    const opened = await only(mine);
    for (const day of [nextWeek])
      assert.deepEqual(await correctTask(mine.db, farm, opened.id, { ...opened, dueOn: day, opened }), { ok: false, error: "planned", task: null });
    await ok(correctTask(mine.db, farm, opened.id, { ...opened, dueOn: later, opened }));
    assert.deepEqual(await plans(mine, { day: later, language: "fr" }), { ok: false, error: "planned", task: opened.id });
    await ok(plans(mine, { language: "fr" }));
    const second = tasksToDo(await readBoard(mine.db, farm, today)).find((task) => task.dueOn === extra);
    assert.deepEqual(await correctTask(mine.db, farm, second.id, { ...second, dueOn: later, opened: second }), {
      ok: false,
      error: "planned",
      task: opened.id,
    });
    assert.deepEqual(await toDo(mine), [`${extra} ${cleanA.fr}`, `${later} ${cleanA.en}`]);
    await inStep(mine, theirs);
    await everywhere([`${extra} ${cleanA.fr}`, `${later} ${cleanA.en}`]);
  });

  for (const order of ["the owner first", "the worker first"]) {
    test(`put off by one while the other plans the first day: both days are there, ${order}`, async () => {
      const { farm, people, plans, inStep, everywhere, only } = await aFarm();
      const [mine, theirs] = people;
      await ok(plans(mine));
      const opened = await only(mine);
      await ok(correctTask(mine.db, farm, opened.id, { ...opened, dueOn: later, opened }));
      await ok(plans(theirs, { language: "fr" }));
      await inStep(...(order === "the owner first" ? [mine, theirs] : [theirs, mine]));
      await inStep(...people);
      await everywhere([`${extra} ${cleanA.fr}`, `${later} ${cleanA.en}`]);
    });

    test(`put off by one to the day that the other plans: one is to do, ${order}`, async () => {
      const { farm, people, plans, inStep, everywhere, only, onServer } = await aFarm();
      const [mine, theirs] = people;
      await ok(plans(mine, { day: later, notes: "Bring lime" }));
      await inStep(mine, theirs);
      const opened = await only(mine);
      await ok(correctTask(mine.db, farm, opened.id, { ...opened, dueOn: extra, opened }));
      await ok(plans(theirs, { language: "fr", notes: "Use the new brush" }));
      await inStep(...(order === "the owner first" ? [mine, theirs] : [theirs, mine]));
      await inStep(...people);
      const [task, ...others] = await onServer();
      assert.deepEqual([others, task.day], [[], extra]);
      assert.deepEqual(task.notes.split("\n").sort(), ["Bring lime", "Use the new brush"]);
      await everywhere([`${extra} ${task.title} (${task.notes})`]);
    });
  }

  test("put off with an hour of its own to a day that is taken: whoever did that decides, and nothing is lost", async () => {
    for (const choice of ["another day", "the farm's version"]) {
      const { farm, people, plans, inStep, everywhere, only } = await aFarm();
      const [mine, theirs] = people;
      await ok(plans(mine, { day: later }));
      const planned = await only(mine);
      await ok(correctTask(mine.db, farm, planned.id, { ...planned, plan: { ...noPlan, dueAt: "15:00" }, opened: planned }));
      await mine.connect();
      await ok(plans(theirs, { language: "fr" }));
      await theirs.connect();
      const opened = await only(mine);
      await ok(correctTask(mine.db, farm, opened.id, { ...opened, dueOn: extra, opened }));
      await mine.connect();
      assert.deepEqual(await mine.waiting(), { waiting: 0, refused: 1 });
      const [refused] = (await readBoard(mine.db, farm, today)).refused;
      assert.deepEqual([refused.refused, refused.accepted.dueOn], [{ isNew: false, removal: false, planned: true }, later]);
      if (choice === "another day") {
        const again = await readTaskEntry(mine.db, farm, refused.id);
        await ok(correctTask(mine.db, farm, again.id, { ...again, dueOn: dayAfter(later, 1), opened: again }));
      } else {
        assert.equal(await undoTaskChange(mine.db, refused.id), true);
      }
      await inStep(...people);
      await everywhere([`${extra} ${cleanA.fr}`, `${choice === "another day" ? dayAfter(later, 1) : later} ${cleanA.en}`]);
      const hours = tasksToDo(await readBoard(theirs.db, farm, today)).map((task) => task.dueAt);
      assert.deepEqual(hours, [null, "15:00"]);
    }
  });

  test("with notes that are too long to stand together: a person shortens them, and nothing is cut off", async () => {
    const { farm, people, plans, inStep, everywhere, only } = await aFarm();
    const [mine, theirs] = people;
    const [long, other] = ["a".repeat(700), "b".repeat(700)];
    await ok(plans(mine, { notes: long }));
    await ok(plans(theirs, { notes: other }));
    await inStep(mine, theirs);
    assert.deepEqual(await theirs.waiting(), { waiting: 0, refused: 1 });
    assert.equal((await only(mine)).notes, long);
    const [refused] = (await readBoard(theirs.db, farm, today)).refused;
    assert.equal(refused.notes, other);
    const opened = await readTaskEntry(theirs.db, farm, refused.id);
    await ok(correctTask(theirs.db, farm, refused.id, { ...opened, notes: "both, in short", opened }));
    await inStep(theirs, mine);
    await everywhere([`${extra} ${cleanA.en} (both, in short)`]);
  });

  test("done, it can be planned for that day once more, and the first one is not opened again beside it", async () => {
    const { farm, people, plans, inStep, everywhere, only } = await aFarm();
    const [mine, theirs] = people;
    await ok(plans(mine));
    const first = await only(mine);
    await ok(completeTask(mine.db, farm, first.id, true));
    await inStep(mine, theirs);
    await ok(plans(theirs, { language: "fr" }));
    const second = await only(theirs);
    assert.notEqual(second.id, first.id);
    assert.deepEqual(await reopenTask(theirs.db, farm, first.id), { ok: false, error: "planned", task: second.id });
    await inStep(theirs, mine);
    await everywhere([`${extra} ${cleanA.fr}`]);
    for (const { db } of people)
      assert.deepEqual(
        (await readBoard(db, farm, today)).done.map((task) => task.id),
        [first.id],
        "what was done stays",
      );
  });

  for (const order of ["the owner first", "the worker first"]) {
    test(`opened again by one while the other plans it anew: one is to do, ${order}`, async () => {
      const { farm, people, plans, inStep, everywhere, onServer, only } = await aFarm();
      const [mine, theirs] = people;
      await ok(plans(mine));
      const first = await only(mine);
      await ok(completeTask(mine.db, farm, first.id, true));
      await inStep(mine, theirs);
      await ok(reopenTask(mine.db, farm, first.id));
      await ok(plans(theirs, { language: "fr" }));
      await inStep(...(order === "the owner first" ? [mine, theirs] : [theirs, mine]));
      await inStep(...people);
      const [task, ...others] = await onServer();
      assert.deepEqual(others, []);
      await everywhere([`${extra} ${task.title}`]);
      for (const { db } of people) assert.deepEqual((await readBoard(db, farm, today)).done, [], "nobody has done it");
    });
  }

  test("what one of them did of it is done for both, and only they take that back", async () => {
    const { farm, people, plans, inStep, everywhere, only } = await aFarm();
    const [mine, theirs] = people;
    await ok(plans(mine));
    await ok(plans(theirs, { language: "fr" }));
    const { id } = await only(theirs);
    const note = randomUUID();
    await ok(completeTask(theirs.db, farm, id, true, undefined, note));
    await inStep(mine, theirs);
    await inStep(mine, theirs);
    await everywhere([]);
    for (const { db } of people) {
      const { done: finished } = await readBoard(db, farm, today);
      assert.deepEqual(
        finished.map((task) => [task.id, task.people]),
        [[id, [theirs.user]]],
      );
    }
    await ok(completeTask(theirs.db, farm, id, false, undefined, note));
    await inStep(theirs, mine);
    await everywhere([`${extra} ${cleanA.en}`]);
  });

  test("done by both of them, each on their own phone, it is done once, and one Undo leaves the other's word", async () => {
    const { farm, people, plans, inStep, everywhere, only } = await aFarm();
    const [mine, theirs] = people;
    const notes = [randomUUID(), randomUUID()];
    for (const [index, phone] of people.entries()) {
      await ok(plans(phone, { language: index ? "fr" : "en" }));
      await ok(completeTask(phone.db, farm, (await only(phone)).id, true, undefined, notes[index]));
    }
    await inStep(...people);
    await inStep(...people);
    await everywhere([]);
    const doneOn = async ({ db }) => (await readBoard(db, farm, today)).done.map((task) => task.people);
    for (const phone of people) assert.deepEqual(await doneOn(phone), [[mine.user]], "the farm credits the first one");
    const [{ id }] = (await readBoard(mine.db, farm, today)).done;
    await completeTask(mine.db, farm, id, false, undefined, notes[0]);
    await inStep(mine, theirs);
    await everywhere([]);
    for (const phone of people) assert.deepEqual(await doneOn(phone), [[theirs.user]]);
  });

  test("removed by one, it is there again where the other had planned it too, or plans it anew", async () => {
    for (const isAnew of [false, true]) {
      const { farm, people, plans, inStep, everywhere, only } = await aFarm();
      const [mine, theirs] = people;
      await ok(plans(mine));
      await ok(removeTask(mine.db, farm, (await only(mine)).id));
      if (isAnew) await inStep(mine, theirs);
      await ok(plans(theirs, { language: "fr" }));
      await inStep(mine, theirs);
      await inStep(mine, theirs);
      await everywhere([`${extra} ${cleanA.fr}`]);
    }
  });

  test("removed and planned anew by one, while the other plans it for the first time: one is to do", async () => {
    for (const mineFirst of [true, false]) {
      const { farm, people, plans, inStep, everywhere, only, onServer } = await aFarm();
      const [mine, theirs] = people;
      await ok(plans(mine));
      await ok(removeTask(mine.db, farm, (await only(mine)).id));
      await ok(plans(mine, { notes: "Bring lime" }));
      await ok(plans(theirs, { language: "fr", notes: "Use the new brush" }));
      await inStep(...(mineFirst ? [mine, theirs] : [theirs, mine]));
      await inStep(...people);
      const [task, ...others] = await onServer();
      assert.deepEqual(others, []);
      assert.deepEqual(task.notes.split("\n").sort(), ["Bring lime", "Use the new brush"]);
      await everywhere([`${extra} ${task.title} (${task.notes})`]);
    }
  });
});

describe("what only looks like it", () => {
  test("a task that somebody typed, another shelter of that name, and a tool that is repaired and served", async () => {
    const { farm, owner, people, plans, inStep, everywhere, item } = await aFarm();
    const [mine, theirs] = people;
    const typed = {
      ...{ id: randomUUID(), farmId: farm, userId: mine.user, animals: [], title: cleanA.en, kind: "cleaning" },
      species: null,
      dueOn: extra,
      health: null,
      notes: "typed",
    };
    await ok(createTask(mine.db, typed));
    const other = await addUpkeep(server, owner, farm, { kind: "cleaning", name: "Shelter A", every_days: 7, first_due_on: nextWeek });
    const pump = await addUpkeep(server, owner, farm, { kind: "equipment", name: "Pump", every_days: 90, first_due_on: later });
    await inStep(...people);
    const twin = { item: other, kind: "cleaning", name: "Shelter A" };
    const tool = { item: pump, kind: "equipment", name: "Pump" };
    for (const phone of people) {
      const language = phone === mine ? "en" : "fr";
      await ok(plans(phone, { language, notes: "its own" }));
      await ok(plans(phone, { language, of: twin, notes: "the other one" }));
      await ok(plans(phone, { language, of: tool, notes: "served" }));
      await ok(plans(phone, { language, of: tool, act: "repair", notes: "repaired" }));
    }
    await inStep(mine, theirs);
    await inStep(mine, theirs);
    await everywhere(
      [
        `${extra} ${cleanA.en} (its own)`,
        `${extra} ${cleanA.en} (the other one)`,
        `${extra} ${cleanA.en} (typed)`,
        `${extra} Service: Pump (repaired)`,
        `${extra} Service: Pump (served)`,
      ].sort(),
    );
    assert.notEqual(item, other);
  });

  test("what was planned before the app knew of what: nobody takes it for the same by its name", async () => {
    const { farm, owner, people, plans, inStep, everywhere } = await aFarm();
    await addTask(server, owner, farm, { title: cleanA.en, kind: "cleaning", due_on: extra });
    await inStep(...people);
    await ok(plans(people[0], { language: "en", notes: "planned" }));
    await inStep(...people);
    await everywhere([`${extra} ${cleanA.en}`, `${extra} ${cleanA.en} (planned)`]);
  });

  test("the weekly one, whatever becomes of the other", async () => {
    const { farm, item, people, plans, inStep, everywhere, only, byItself } = await aFarm();
    const [mine, theirs] = people;
    await ok(plans(mine));
    await inStep(...people);
    await ok(completeTask(theirs.db, farm, (await only(theirs)).id, true));
    await inStep(theirs, mine);
    await everywhere([]);
    // Cleaned again two days later, the next time moves with that, as it always did.
    await ok(recordUpkeep(mine.db, { id: randomUUID(), farmId: farm, itemId: item, userId: mine.user, act: "done", day: today, notes: null }));
    assert.equal(await byItself(mine), nextWeek);
  });

  test("an entry that is not of this farm, or no longer there, is planned for nobody", async () => {
    const { people, plans } = await aFarm();
    const other = await aFarm();
    const [mine] = people;
    const foreign = { item: other.item, kind: "cleaning", name: "Shelter A" };
    await fails(plans(mine, { of: foreign }), "notHere");
    await fails(plans(mine, { of: { ...foreign, item: randomUUID() } }), "notHere");
  });
});

describe("the farm itself, whatever a phone says", () => {
  const insert = (person, farm, values) => {
    const row = { id: randomUUID(), farm_id: farm, kind: "cleaning", due_on: extra, ...(values.planned_item_id && { plan_id: randomUUID() }), ...values };
    const columns = Object.keys(row);
    return asUser(server, person, () =>
      server.query(
        `insert into public.farm_tasks (${columns.join(", ")}) values (${columns.map((_, index) => `$${index + 1}`).join(", ")}) returning id, deleted_at`,
        Object.values(row),
      ),
    );
  };

  test("keeps one of two under different ids, with what both wrote, and does not lose a plan that says more", async () => {
    const { farm, owner, worker, item, onServer } = await aFarm();
    const same = { planned_item_id: item, planned_act: "done" };
    const first = await done(await insert(owner, farm, { ...same, title: cleanA.en, notes: "Bring lime" }));
    assert.equal(first.rows[0].deleted_at, null);
    const second = await done(await insert(worker, farm, { ...same, title: cleanA.fr, notes: "Use the new brush" }));
    assert.notEqual(second.rows[0].deleted_at, null, "it is put away");
    await done(await insert(worker, farm, { ...same, title: cleanA.fr, notes: "Use the new brush" }));
    assert.deepEqual(
      (await onServer()).map((task) => [task.id, task.title, task.notes]),
      [[first.rows[0].id, cleanA.en, "Bring lime\nUse the new brush"]],
    );
    const said = await insert(worker, farm, { ...same, title: cleanA.fr, due_at: "15:00" });
    assert.deepEqual([said.code, said.error], ["23514", "the work is planned for that day"]);
    const long = await insert(worker, farm, { ...same, title: cleanA.fr, notes: "x".repeat(990) });
    assert.equal(long.code, "23514", "nothing of it is cut off");
    assert.equal((await onServer()).length, 1);
    // Whoever is not of the farm writes nothing there, nor beside the notes of the first one.
    const stranger = randomUUID();
    await server.query("insert into auth.users(id) values ($1)", [stranger]);
    assert.equal((await insert(stranger, farm, { ...same, title: cleanA.fr, notes: "Hello" })).ok, false);
    // Nor are they told that something is planned there.
    assert.match((await insert(stranger, farm, { ...same, title: cleanA.fr, due_at: "15:00" })).error, /row-level security/);
    assert.equal((await onServer())[0].notes, "Bring lime\nUse the new brush");
  });

  test("knows an entry, its work and the plan together, or none of the three", async () => {
    const { farm, owner, item } = await aFarm();
    const same = { planned_item_id: item, planned_act: "done" };
    for (const values of [
      { planned_item_id: item },
      { planned_act: "done" },
      { plan_id: randomUUID() },
      { ...same, plan_id: null },
      { ...same, planned_act: "paint" },
    ]) {
      assert.equal((await insert(owner, farm, { title: "Clean", ...values })).code, "23514", JSON.stringify(values));
    }
  });
});
