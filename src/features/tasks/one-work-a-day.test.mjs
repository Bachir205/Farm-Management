// Checks that a cleaning or a service that somebody planned for a day, and the one that comes back by
// itself on that day, are one thing to do. Their days can meet long after the task was planned, as
// somebody changes how often the shelter is cleaned. Then there is one of it on every phone and one
// among what the farm is reminded of, with all that was said of the task; it is done once, whichever
// way somebody says so, and taken back the same way; and as soon as their days are two, they are two.
// On a real Postgres in memory and on the phones' own SQLite. Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { asUser } from "../../../supabase/tests/server-database.mjs";
import { dayAfter } from "../../lib/calendar-date.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import { farmWithPhones, nothingWaits, ok } from "../../lib/sync/testing/farm-with-phones.mjs";
import { addSheep, addTask, addUpkeep, changesFor, done, newServer, pagesFor, serverRows } from "../../lib/sync/testing/phone-and-server.mjs";
import { firstToClean, readCleaning } from "../farm/upkeep/cleaning-records.ts";
import {
  correctUpkeepItem,
  correctUpkeepRecord,
  markUpkeepDone,
  readUpkeepEntry,
  readUpkeepOverview,
  recordUpkeep,
  removeUpkeepRecord,
  stopUpkeepItem,
  takeBackUpkeep,
  undoUpkeepEntries,
} from "../farm/upkeep/upkeep-records.ts";
import { reminderItems } from "../notifications/reminder-items.ts";
import { textsIn } from "../notifications/testing/app-texts.mjs";
import {
  completeTask,
  correctTask,
  countToDo,
  createTask,
  doneOf,
  itemsOf,
  noPlan,
  readBoard,
  readTaskEntry,
  removeTask,
  reopenTask,
  tasksToDo,
} from "./task-records.ts";

// The shelter was cleaned on a Monday, as every week. Somebody plans it once more for the Wednesday.
const monday = "2026-12-14";
const [tuesday, wednesday, thursday, friday, saturday, , nextMonday] = [1, 2, 3, 4, 5, 6, 7].map((days) => dayAfter(monday, days));
const at = (day, hour = "10:00") => `${day}T${hour}:00.000Z`;

let server;
before(async () => {
  server = await newServer();
});
after(() => server.close());

const kinds = {
  cleaning: { name: "Shelter A", words: "reminders.clean", task: "cleaning", told: "cleaning" },
  equipment: { name: "Water pump", words: "reminders.service", task: "maintenance", told: "service" },
};
const orders = ["the owner first", "the worker first"];

async function aFarm({ kind = "cleaning", every = 7, isDone = true, phones = ["owner", "worker"] } = {}) {
  const found = await farmWithPhones(server);
  const { farm, owner } = found;
  const { name, words, task: kindOfTask } = kinds[kind];
  const item = await addUpkeep(server, owner, farm, { kind, name, every_days: every, first_due_on: monday });
  const people = [];
  for (const who of phones) people.push(await found.phone(found[who]));
  const [mine, theirs] = people;
  if (isDone) await ok(recordUpkeep(mine.db, { id: randomUUID(), farmId: farm, itemId: item, userId: mine.user, act: "done", day: monday, notes: null }));
  await found.inStep(...people);

  const plans = (phone, { language = "en", day = wednesday, notes = "Bring lime", plan = undefined } = {}) =>
    createTask(phone.db, {
      ...{ id: randomUUID(), farmId: farm, userId: phone.user, animals: [], title: textsIn.getFixedT(language, "tasks")(words, { name }) },
      ...{ kind: kindOfTask, species: null, dueOn: day, health: null, notes, plan, planned: { item, act: "done" } },
      at: at(monday),
    });
  // Changes how often it comes back, or its first day, as the form does.
  const changes = async ({ db }, values) => {
    const { name: now, species, everyDays, firstDueOn, notes } = await readUpkeepEntry(db, farm, item, monday);
    const opened = { name: now, species, everyDays, firstDueOn, notes };
    return ok(correctUpkeepItem(db, farm, item, { ...opened, ...values, opened }));
  };
  const together = (order) => found.inStep(...(order === "the worker first" ? people.toReversed() : people));

  const isOfIt = (row) => (row.source === "upkeep" ? row.itemId === item && row.need === "done" : row.source === "task" && row.task.planned?.item === item);
  const onBoard = async ({ db }, day) => itemsOf(await readBoard(db, farm, day)).filter(isOfIt);
  const inWords = (row) =>
    row.source === "task"
      ? `planned ${row.day}${row.task.notes === null ? "" : ` (${row.task.notes})`}${row.task.turn ? `, every ${row.task.turn.everyDays}` : ""}`
      : `by itself ${row.day}, every ${row.everyDays}`;
  const onServer = async (day) =>
    (
      await server.query(
        `select kind, item_key as key, day::text as day from private.reminder_items($1, $2)
         where details ->> 'id' = $3 or item_key in (select 'task:' || id || ':' || due_on from public.farm_tasks where planned_item_id = $3::uuid) order by 2`,
        [farm, day, item],
      )
    ).rows;
  const onPhone = async ({ db }, day) => {
    const board = await readBoard(db, farm, day);
    const planned = tasksToDo(board).filter((task) => task.planned?.item === item);
    return reminderItems(board)
      .filter(({ key }) => key.includes(item) || planned.some((task) => key.startsWith(`task:${task.id}`)))
      .filter((one) => one.day <= dayAfter(day, 14))
      .map(({ kind: of, key, day: on }) => ({ kind: of, key, day: on }))
      .sort((one, other) => (one.key < other.key ? -1 : 1));
  };

  // Every phone shows this on that day, nothing waits there, and the farm is reminded of the same. All that
  // one of them says of the day and of the shelter, with what was done, the others say too, in that order.
  const everywhere = async (expected, day = monday, others = people) => {
    const views = [];
    for (const phone of others) {
      assert.deepEqual((await onBoard(phone, day)).map(inWords), expected, `on ${day}`);
      assert.deepEqual(await phone.waiting(), nothingWaits);
      assert.deepEqual(await onPhone(phone, day), await onServer(day), `reminded of the same on ${day}`);
      views.push({ board: await readBoard(phone.db, farm, day), entry: await readUpkeepEntry(phone.db, farm, item, day) });
    }
    for (const view of views) assert.deepEqual(view, views[0], `all of it is the same on ${day}`);
  };
  const theTask = async ({ db }, day = monday) => tasksToDo(await readBoard(db, farm, day)).find((task) => task.planned?.item === item);
  const entryOn = ({ db }, day = monday) => readUpkeepEntry(db, farm, item, day);
  // What was done of it, as the list of what was done says it: one line for each thing.
  const doneLines = async ({ db }, day) =>
    doneOf(await readBoard(db, farm, day))
      .filter((one) => (one.source === "task" ? one.task.planned?.item === item : one.source === "upkeep" && one.itemId === item))
      .map((one) => `${one.source} ${one.day}`);
  return { ...found, kind, item, people, mine, theirs, plans, changes, together, onBoard, onServer, everywhere, theTask, entryOn, doneLines };
}

// The task for the Wednesday, and every two days from then on: each change made on another phone, without a connection.
async function met({ order = orders[0], kind, plan, language, notes = "Bring lime", ...others } = {}) {
  const found = await aFarm({ kind, ...others });
  const { mine, theirs, plans, changes, together } = found;
  await ok(plans(mine, { plan, language, notes }));
  await changes(theirs, { everyDays: 2 });
  await together(order);
  return found;
}

describe("a cleaning or a service that is planned for the day on which it comes back by itself", () => {
  for (const kind of ["cleaning", "equipment"]) {
    for (const order of orders) {
      for (const language of ["en", "fr"]) {
        test(`is one thing to do once the two days meet: ${kind}, planned in ${language}, ${order}`, async () => {
          const plan = { ...noPlan, dueAt: "15:00", remindBefore: 60, isImportant: true };
          const { mine, theirs, plans, changes, together, everywhere, theTask, onServer, item } = await aFarm({ kind });
          await ok(plans(mine, { plan, language }));
          // Until the phones meet, each shows what it knows. There are two days, and both are there.
          await together(order);
          await everywhere([`planned ${wednesday} (Bring lime)`, `by itself ${nextMonday}, every 7`]);
          assert.deepEqual(
            (await onServer(wednesday)).map(({ kind: of, day }) => [of, day]),
            [
              [kinds[kind].told, nextMonday],
              ["task", wednesday],
            ],
          );

          await changes(theirs, { everyDays: 2 });
          await together(order);
          const { id } = await theTask(mine);
          // On the day itself, before it and after it.
          for (const day of [monday, tuesday, wednesday, thursday, nextMonday]) {
            await everywhere([`planned ${wednesday} (Bring lime), every 2`], day);
            assert.deepEqual(await onServer(day), [{ kind: "task", key: `task:${id}:${wednesday}`, day: wednesday }], `what the farm is reminded of on ${day}`);
          }
          for (const phone of [mine, theirs]) {
            const { title, notes, dueAt, remindBefore, isImportant, turn } = await theTask(phone);
            const said = textsIn.getFixedT(language, "tasks")(kinds[kind].words, { name: kinds[kind].name });
            assert.deepEqual(
              { title, notes, dueAt, remindBefore, isImportant },
              { title: said, notes: "Bring lime", dueAt: "15:00", remindBefore: 60, isImportant: true },
            );
            assert.deepEqual(turn, { itemId: item, kind, name: kinds[kind].name, everyDays: 2 });
          }
        });
      }
    }
  }

  test("counts once wherever it is counted, and the page of the cleaning has it on the line of its shelter", async () => {
    const { mine, theirs, farm, item, theTask, entryOn } = await met({ plan: { ...noPlan, dueAt: "15:00" } });
    for (const { db } of [mine, theirs]) {
      assert.equal(countToDo(await readBoard(db, farm, wednesday)), 1);
      const page = await readCleaning(db, farm, wednesday);
      assert.deepEqual([page.once, page.regular.map((entry) => [entry.id, entry.dueOn])], [[], [[item, wednesday]]]);
      const { id } = await theTask({ db });
      assert.deepEqual([page.regular[0].plan.taskId, page.regular[0].plan.notes, page.regular[0].plan.dueAt], [id, "Bring lime", "15:00"]);
      assert.equal(firstToClean(page, wednesday).daysLeft, 0);
      assert.equal((await entryOn({ db }, wednesday)).plan.taskId, id);
    }
  });

  test("so is one that was never done, when its first day is put there, and one that is put off to it", async () => {
    const { mine, theirs, plans, changes, together, everywhere } = await aFarm({ isDone: false });
    await ok(plans(mine));
    await together();
    await everywhere([`by itself ${monday}, every 7`, `planned ${wednesday} (Bring lime)`]);
    await changes(theirs, { firstDueOn: wednesday });
    await together("the worker first");
    await everywhere([`planned ${wednesday} (Bring lime), every 7`]);
  });

  test("another shelter of that name, a repair, and a task that somebody typed stay what they are", async () => {
    const { mine, theirs, farm, owner, item, plans, together, changes, everywhere } = await aFarm({ kind: "equipment" });
    const twin = await addUpkeep(server, owner, farm, { kind: "equipment", name: "Water pump", every_days: 2, first_due_on: wednesday });
    const typed = {
      ...{ id: randomUUID(), farmId: farm, userId: mine.user, animals: [], title: "Service: Water pump", kind: "maintenance" },
      ...{ species: null, dueOn: wednesday, health: null, notes: "typed" },
    };
    await ok(createTask(mine.db, typed));
    await ok(createTask(mine.db, { ...typed, id: randomUUID(), notes: "repair", planned: { item, act: "repair" } }));
    await ok(plans(mine));
    await together();
    await changes(theirs, { everyDays: 2 });
    await together();
    for (const { db } of [mine, theirs]) {
      const rows = itemsOf(await readBoard(db, farm, wednesday)).filter((row) => row.day === wednesday);
      assert.deepEqual(
        rows
          .map((row) => (row.source === "task" ? [row.task.notes, row.task.turn?.itemId] : [row.itemId]))
          .sort((one, other) => String(one).localeCompare(String(other))),
        [["Bring lime", item], ["repair", undefined], ["typed", undefined], [twin]].sort((one, other) => String(one).localeCompare(String(other))),
      );
    }
    // The line of the pump alone: the repair that was planned of it is a task of its own.
    await ok(removeTask(mine.db, farm, (await readBoard(mine.db, farm, monday)).week.find((row) => row.task?.notes === "repair").task.id));
    await together();
    await everywhere([`planned ${wednesday} (Bring lime), every 2`]);
  });
});

describe("as soon as their days are two", () => {
  const two = (every, next) => [`planned ${wednesday} (Bring lime)`, `by itself ${next}, every ${every}`];

  for (const order of orders) {
    test(`both are there again: every three days, every week, and every two days once more, ${order}`, async () => {
      const { mine, theirs, changes, together, everywhere, theTask } = await met({ order });
      const { id } = await theTask(mine);
      for (const [phone, every, next] of [
        [mine, 3, thursday],
        [theirs, 7, nextMonday],
      ]) {
        await changes(phone, { everyDays: every });
        await together(order);
        await everywhere(two(every, next));
        await everywhere(two(every, next), wednesday);
      }
      await changes(mine, { everyDays: 2 });
      await together(order);
      await everywhere([`planned ${wednesday} (Bring lime), every 2`]);
      assert.equal((await theTask(theirs)).id, id, "it is the same one all along");
    });
  }

  test("the task is put off: the shelter is cleaned on its day, and once more on the other", async () => {
    const { mine, theirs, farm, together, everywhere, theTask } = await met();
    const opened = await theTask(theirs);
    await ok(correctTask(theirs.db, farm, opened.id, { ...opened, dueOn: saturday, opened }));
    await together();
    await everywhere([`by itself ${wednesday}, every 2`, `planned ${saturday} (Bring lime)`]);
    // It is not put back beside what is to do on that day already.
    const again = await theTask(mine);
    assert.deepEqual(await correctTask(mine.db, farm, again.id, { ...again, dueOn: wednesday, opened: again }), { ok: false, error: "planned", task: null });
  });

  test("the task is removed: the shelter is cleaned all the same", async () => {
    const { theirs, farm, together, everywhere, theTask } = await met();
    await ok(removeTask(theirs.db, farm, (await theTask(theirs)).id));
    await together();
    await everywhere([`by itself ${wednesday}, every 2`]);
  });

  test("the farm no longer cleans it: what was planned is there on its own", async () => {
    const { theirs, farm, item, together, everywhere } = await met();
    await ok(stopUpkeepItem(theirs.db, farm, item, tuesday));
    await together();
    await everywhere([`planned ${wednesday} (Bring lime)`]);
  });
});

// The three ways of the app to say that it is done, each as its screen does, with the way to take that back.
const ways = {
  "the task": {
    does: async ({ db, user }, { farm, theTask }, day, note) => {
      const { id } = await theTask({ db });
      await ok(completeTask(db, farm, id, true, at(day), note));
      return () => completeTask(db, farm, id, false, at(day, "10:05"), note).then(({ ok: isDone, stays }) => ({ ok: isDone, stays, user }));
    },
  },
  "its page": {
    does: async ({ db, user }, { farm, item }, day, note) => {
      await ok(markUpkeepDone(db, { id: note, farmId: farm, itemId: item, userId: user, need: "done", day, at: at(day) }));
      return () => takeBackUpkeep(db, farm, { id: note, day }, at(day, "10:05"));
    },
  },
  "the form of what was done": {
    does: async ({ db, user }, { farm, item }, day, note) => {
      const noted = { id: note, farmId: farm, itemId: item, userId: user, act: "done", day, notes: "With soap", at: at(day) };
      await ok(recordUpkeep(db, noted));
      return () => removeUpkeepRecord(db, farm, note, at(day, "10:05"));
    },
  },
};

describe("it is done once", () => {
  for (const kind of ["cleaning", "equipment"]) {
    for (const [way, { does }] of Object.entries(ways)) {
      for (const [when, day, next] of [
        ["a day early", tuesday, thursday],
        ["on its day", wednesday, friday],
        ["two days late", friday, dayAfter(friday, 2)],
      ]) {
        test(`${kind}, by ${way}, ${when}: nothing of it is left, and there is one next time`, async () => {
          for (const order of orders) {
            const found = await met({ kind, order });
            const { mine, theirs, together, everywhere, onServer, entryOn, doneLines, theTask } = found;
            const undo = await does(theirs, found, day, randomUUID());
            await together(order);
            await everywhere([`by itself ${next}, every 2`], day);
            await everywhere([`by itself ${next}, every 2`], next);
            assert.deepEqual(
              (await onServer(next)).map((row) => [row.kind, row.day]),
              [[kinds[kind].told, next]],
            );
            for (const phone of [mine, theirs]) {
              assert.equal(await theTask(phone), undefined);
              const { lastDoneOn, records } = await entryOn(phone, day);
              assert.equal(lastDoneOn, day);
              assert.deepEqual(
                records.map((record) => [record.day, record.by, record.plan?.notes]),
                [
                  [day, theirs.user, "Bring lime"],
                  [monday, mine.user, undefined],
                ],
                "what was done before is there, and this beside it, with what was planned",
              );
              assert.deepEqual(await doneLines(phone, day), [`upkeep ${day}`, `upkeep ${monday}`], "one line for it");
            }

            // Taken back, it is as it was, with all that was said of it. And it can be done again.
            assert.equal((await undo()).ok, true);
            await together(order);
            await everywhere([`planned ${wednesday} (Bring lime), every 2`], day);
            for (const phone of [mine, theirs]) assert.equal((await entryOn(phone, day)).lastDoneOn, monday);
            await does(mine, found, day, randomUUID());
            await together(order);
            await everywhere([`by itself ${next}, every 2`], day);
          }
        });
      }
    }
  }

  test("on the very day of the last one: what is next is the time after it, and not the one that was just done", async () => {
    const { mine, theirs, farm, together, everywhere, theTask, doneLines, entryOn } = await met();
    const { id } = await theTask(mine);
    const note = randomUUID();
    await ok(completeTask(mine.db, farm, id, true, at(monday, "16:00"), note));
    await together();
    await everywhere([`by itself ${friday}, every 2`]);
    for (const phone of [mine, theirs]) {
      const { records, lastDoneOn } = await entryOn(phone);
      assert.equal(lastDoneOn, monday);
      assert.deepEqual(
        records.map((record) => [record.day, record.isTask, record.plan?.notes, record.by]),
        [
          [monday, true, "Bring lime", mine.user],
          [monday, undefined, undefined, mine.user],
        ],
        "the shelter was cleaned that day already: its history says why the next time is later",
      );
      assert.deepEqual((await doneLines(phone, monday)).sort(), [`task ${monday}`, `upkeep ${monday}`]);
    }
    await ok(completeTask(mine.db, farm, id, false, at(monday, "16:01"), note));
    await together();
    await everywhere([`planned ${wednesday} (Bring lime), every 2`]);
  });

  test("what was noted of a day long before it does not end it", async () => {
    const { mine, farm, item, plans, changes, together, everywhere } = await aFarm({ every: 30 });
    const inTwoWeeks = dayAfter(monday, 14);
    await ok(plans(mine, { day: inTwoWeeks }));
    await changes(mine, { everyDays: 14 });
    await together();
    await everywhere([`planned ${inTwoWeeks} (Bring lime), every 14`]);
    // Forgotten, and noted since: it moves the day on which the shelter comes back, and the task stays where it was put.
    await ok(
      recordUpkeep(mine.db, { id: randomUUID(), farmId: farm, itemId: item, userId: mine.user, act: "done", day: wednesday, notes: null, at: at(friday) }),
    );
    await together();
    await everywhere([`planned ${inTwoWeeks} (Bring lime)`, `by itself ${dayAfter(wednesday, 14)}, every 14`]);
  });

  test("a task that is only one more cleaning leaves the next time where it is", async () => {
    const { mine, theirs, farm, plans, together, everywhere, theTask, entryOn } = await aFarm();
    await ok(plans(mine));
    await together();
    await ok(completeTask(theirs.db, farm, (await theTask(theirs)).id, true, at(wednesday), randomUUID()));
    await together();
    await everywhere([`by itself ${nextMonday}, every 7`], wednesday);
    for (const phone of [mine, theirs]) assert.equal((await entryOn(phone, wednesday)).records.length, 1);
  });

  test("and what somebody adds to the record since stays, when the task is opened again", async () => {
    const { mine, theirs, farm, together, theTask, entryOn, onBoard } = await met({ kind: "equipment" });
    const { id } = await theTask(mine);
    const note = randomUUID();
    await ok(completeTask(mine.db, farm, id, true, at(wednesday), note));
    await together();
    const opened = { day: wednesday, notes: null };
    await ok(correctUpkeepRecord(theirs.db, farm, note, { ...opened, notes: "New belt", cost: { id: randomUUID(), amount: null }, opened }));
    await together();
    await ok(reopenTask(theirs.db, farm, id, at(thursday)));
    await together();
    for (const phone of [mine, theirs]) {
      assert.deepEqual(
        (await entryOn(phone, thursday)).records.map((record) => [record.day, record.notes]),
        [
          [wednesday, "New belt"],
          [monday, null],
        ],
      );
      assert.deepEqual(
        (await onBoard(phone, thursday)).map((row) => row.day).sort(),
        [wednesday, friday],
        "the service that was noted, and the task that is to do",
      );
    }
  });
});

describe("two people who do it without knowing of each other", () => {
  for (const order of orders) {
    for (const [one, other] of [
      ["the task", "its page"],
      ["its page", "the task"],
      ["the task", "the task"],
      ["its page", "the form of what was done"],
    ]) {
      test(`by ${one} and by ${other}: there is one next time, and an Undo is of the one who presses it, ${order}`, async () => {
        const found = await met({ order });
        const { mine, theirs, together, everywhere, doneLines, entryOn } = found;
        const undoMine = await ways[one].does(mine, found, wednesday, randomUUID());
        const undoTheirs = await ways[other].does(theirs, found, wednesday, randomUUID());
        await together(order);
        await together(order);
        await everywhere([`by itself ${friday}, every 2`], wednesday);
        for (const phone of [mine, theirs]) assert.deepEqual(await doneLines(phone, wednesday), [`upkeep ${wednesday}`, `upkeep ${monday}`]);

        await undoMine();
        await together(order);
        await everywhere([`by itself ${friday}, every 2`], wednesday);
        for (const phone of [mine, theirs]) {
          assert.deepEqual(
            (await entryOn(phone, wednesday)).records.map((record) => [record.day, record.by]),
            [
              [wednesday, theirs.user],
              [monday, mine.user],
            ],
          );
        }
        await undoTheirs();
        await together(order);
        await everywhere([`planned ${wednesday} (Bring lime), every 2`], wednesday);
      });
    }

    test(`one does it while the other changes how often it comes back: it is done, ${order}`, async () => {
      const { mine, theirs, farm, plans, changes, together, everywhere, theTask } = await aFarm();
      await ok(plans(mine));
      await together(order);
      // To the one who does it, it is one more cleaning beside the weekly one.
      await ok(completeTask(mine.db, farm, (await theTask(mine)).id, true, at(wednesday), randomUUID()));
      await changes(theirs, { everyDays: 2 });
      await together(order);
      await everywhere([`by itself ${friday}, every 2`], wednesday);
      await everywhere([`by itself ${friday}, every 2`], friday);
      // And as soon as it is the weekly one again, the other was one more.
      await changes(theirs, { everyDays: 7 });
      await together(order);
      await everywhere([`by itself ${nextMonday}, every 7`], wednesday);
    });
  }

  test("one of them removes what the other one noted, and then what they noted themselves: it is to do again, at once", async () => {
    const found = await met();
    const { mine, theirs, farm, together, everywhere, onBoard } = found;
    await ways["its page"].does(theirs, found, wednesday, randomUUID());
    const own = randomUUID();
    await ways["the form of what was done"].does(mine, found, wednesday, own);
    await together();
    await together();
    const [other] = (await found.entryOn(mine, wednesday)).records.filter((record) => record.id !== own);
    await ok(removeUpkeepRecord(mine.db, farm, other.id, at(thursday)));
    await together();
    await everywhere([`by itself ${friday}, every 2`], thursday);
    await ok(removeUpkeepRecord(mine.db, farm, own, at(thursday)));
    assert.deepEqual(
      (await onBoard(mine, thursday)).map((row) => row.source),
      ["task"],
      "before the farm has heard of it",
    );
    await together();
    await everywhere([`planned ${wednesday} (Bring lime), every 2`], thursday);
  });

  test("one takes it back and says it once more without a connection: what they did is there, with their name, when the other one takes theirs back", async () => {
    for (const isHeard of [false, true]) {
      const found = await met();
      const { mine, theirs, farm, together, everywhere, theTask, entryOn } = found;
      const { id } = await theTask(mine);
      const undoTheirs = await ways["the task"].does(theirs, found, wednesday, randomUUID());
      const undoMine = await ways["the task"].does(mine, found, wednesday, randomUUID());
      await together();
      await together();
      await undoMine();
      // The farm has heard that they took it back, or it has not.
      if (isHeard) await together();
      assert.equal((await completeTask(mine.db, farm, id, true, at(wednesday, "10:10"), randomUUID())).ok, true);
      await together();
      await undoTheirs();
      await together();
      await everywhere([`by itself ${friday}, every 2`], wednesday);
      for (const phone of [mine, theirs]) {
        const noted = (await entryOn(phone, wednesday)).records.map((record) => [record.day, record.by]);
        assert.deepEqual(noted.slice(0, 1), [[wednesday, mine.user]], isHeard ? "after the farm had heard" : "before the farm had heard");
      }
    }
  });

  test("somebody else opens it again, from the list of what was done or from the page of the shelter", async () => {
    for (const from of ["the task", "the list", "the page"]) {
      const found = await met();
      const { mine, theirs, farm, item, together, everywhere, theTask, entryOn } = found;
      const { id } = await theTask(theirs);
      const note = randomUUID();
      await ok(completeTask(theirs.db, farm, id, true, at(wednesday), note));
      await together();
      if (from === "the task") {
        await ok(reopenTask(mine.db, farm, id, at(thursday)));
      } else if (from === "the page") {
        await ok(removeUpkeepRecord(mine.db, farm, note, at(thursday)));
      } else {
        const { upkeepDone } = await readBoard(mine.db, farm, thursday);
        const [line] = upkeepDone.filter((one) => one.itemId === item && one.day === wednesday);
        await ok(undoUpkeepEntries(mine.db, farm, line, at(thursday)));
      }
      await together();
      await everywhere([`planned ${wednesday} (Bring lime), every 2`], thursday);
      for (const phone of [mine, theirs]) assert.equal((await entryOn(phone, thursday)).lastDoneOn, monday, from);
    }
  });
});

describe("an app of before, which knows nothing of this", () => {
  const as = async (person, sql, values) => done(await asUser(server, person, () => server.query(sql, values)));

  test("ends the task alone: it is done for the new ones, and there is one next time", async () => {
    for (const [moment, next] of [
      [at(tuesday), thursday],
      [at(wednesday), friday],
      [at(saturday), dayAfter(saturday, 2)],
      [at(monday, "18:00"), friday],
    ]) {
      const { worker, together, everywhere, theTask, mine, entryOn } = await met();
      const { id } = await theTask(mine);
      await as(worker, "update public.farm_tasks set completed_at = $2 where id = $1", [id, moment]);
      await together();
      await everywhere([`by itself ${next}, every 2`], moment.slice(0, 10));
      const { lastDoneOn, records } = await entryOn(mine, next);
      assert.equal(lastDoneOn, moment.slice(0, 10));
      assert.deepEqual([records[0].id, records[0].day, records[0].by, records[0].isTask, records.length], [id, lastDoneOn, worker, true, 2]);
      // Taken back there, it is to do again here.
      await as(worker, "update public.farm_tasks set completed_at = null where id = $1", [id]);
      await together();
      await everywhere([`planned ${wednesday} (Bring lime), every 2`], tuesday);
    }
  });

  test("ends two of one day: the history has both, what was done last first, whichever came to a phone first", async () => {
    for (const isCorrected of [false, true]) {
      const { worker, plans, together, everywhere, theTask, mine, theirs, entryOn } = await met();
      const { id: first } = await theTask(mine);
      await as(worker, "update public.farm_tasks set completed_at = $2 where id = $1", [first, at(wednesday, "08:00")]);
      await together();
      await ok(plans(mine, { notes: "After the vet" }));
      await mine.connect();
      const { id: second } = await theTask(mine);
      assert.notEqual(second, first);
      await as(worker, "update public.farm_tasks set completed_at = $2 where id = $1", [second, at(wednesday, "16:00")]);
      // The first one is corrected before the other phone has read the second one: it comes there after it, or before it.
      if (isCorrected) await as(worker, "update public.farm_tasks set important = true where id = $1", [first]);
      await together();
      await everywhere([`by itself ${friday}, every 2`], wednesday);
      for (const phone of [mine, theirs]) {
        assert.deepEqual(
          (await entryOn(phone, wednesday)).records.map(({ id, day, plan }) => [day, id, plan?.notes]),
          [
            [wednesday, second, "After the vet"],
            [wednesday, first, "Bring lime"],
            [monday, (await entryOn(mine, wednesday)).records[2].id, undefined],
          ],
        );
      }
    }
  });

  test("notes the cleaning alone: what somebody planned of it is done with it, and to do again when it is taken back", async () => {
    const { worker, farm, item, together, everywhere, doneLines, entryOn, mine, theirs } = await met();
    const note = randomUUID();
    await as(worker, "insert into public.upkeep_records (id, farm_id, item_id, kind, done_on, created_at) values ($1, $2, $3, 'done', $4, $5)", [
      ...[note, farm, item, wednesday, at(wednesday)],
    ]);
    await together();
    await everywhere([`by itself ${friday}, every 2`], wednesday);
    for (const phone of [mine, theirs]) {
      assert.deepEqual(await doneLines(phone, wednesday), [`upkeep ${wednesday}`, `upkeep ${monday}`]);
      assert.equal((await entryOn(phone, wednesday)).records[0].plan.notes, "Bring lime");
    }
    await as(worker, "update public.upkeep_records set deleted_at = now() where id = $1", [note]);
    await together();
    await everywhere([`planned ${wednesday} (Bring lime), every 2`], wednesday);
  });
});

// The plan is on one phone and the work is noted on another one, and neither has heard of the other.
describe("somebody notes the work, and has not heard that it was planned", () => {
  // Planned on the first phone. On the second one it comes back every two days by then, and is done on the Wednesday.
  const unheard = async (way, { kind, plan } = {}) => {
    const found = await aFarm({ kind });
    await ok(found.plans(found.mine, { plan }));
    await found.changes(found.theirs, { everyDays: 2 });
    return { ...found, undo: await ways[way].does(found.theirs, found, wednesday, randomUUID()) };
  };

  for (const kind of ["cleaning", "equipment"]) {
    for (const way of ["its page", "the form of what was done"]) {
      for (const order of orders) {
        test(`${kind}, by ${way}: it is done once, with what was written on the task, and can be taken back, ${order}`, async () => {
          const found = await unheard(way, { kind, plan: { ...noPlan, dueAt: "15:00", remindBefore: 60, isImportant: true } });
          const { mine, theirs, undo, together, everywhere, doneLines, entryOn, onServer } = found;
          await together(order);
          await everywhere([`by itself ${friday}, every 2`], wednesday);
          await everywhere([`by itself ${friday}, every 2`], friday);
          assert.deepEqual(
            (await onServer(friday)).map((row) => [row.kind, row.day]),
            [[kinds[kind].told, friday]],
            "nobody is reminded of what is done",
          );
          for (const phone of [mine, theirs]) {
            assert.deepEqual(await doneLines(phone, wednesday), [`upkeep ${wednesday}`, `upkeep ${monday}`], "one line for it");
            const [last] = (await entryOn(phone, wednesday)).records;
            assert.deepEqual([last.day, last.by, last.plan.notes], [wednesday, theirs.user, "Bring lime"]);
          }

          assert.equal((await undo()).ok, true);
          await together(order);
          await everywhere([`planned ${wednesday} (Bring lime), every 2`], wednesday);
          await ways["the task"].does(mine, found, thursday, randomUUID());
          await together(order);
          await everywhere([`by itself ${saturday}, every 2`], thursday);
        });
      }
    }
  }

  for (const order of orders) {
    test(`while the other one does the task: both did it, and an Undo is of the one who presses it, ${order}`, async () => {
      // To the one who does the task it is one more cleaning beside the weekly one, or its turn as well.
      for (const isItsTurn of [false, true]) {
        for (const goesFirst of ["mine", "theirs"]) {
          const found = await aFarm();
          const { mine, theirs, farm, plans, changes, together, everywhere, theTask, doneLines } = found;
          await ok(plans(mine));
          if (isItsTurn) await changes(mine, { everyDays: 2 });
          await changes(theirs, { everyDays: 2 });
          const { id } = await theTask(mine);
          const undo = {
            mine: await ways["the task"].does(mine, found, wednesday, randomUUID()),
            theirs: await ways["its page"].does(theirs, found, wednesday, randomUUID()),
          };
          await together(order);
          await together(order);
          // Everybody who says that it is done, as the farm has it. The phones name the first of them.
          const says = async () => {
            const [row] = await serverRows(server, "farm_tasks", `id = '${id}'`);
            return [row.completed_by, ...(row.also_noted?.split(" ").map((one) => one.split("/")[0]) ?? [])];
          };
          const people = async ({ db }) => (await readTaskEntry(db, farm, id)).people;
          await everywhere([`by itself ${friday}, every 2`], wednesday);
          const both = await says();
          assert.deepEqual([...both].sort(), [mine.user, theirs.user].sort());
          for (const phone of [mine, theirs]) {
            assert.deepEqual(await people(phone), both.slice(0, 1));
            assert.deepEqual(await doneLines(phone, wednesday), [`upkeep ${wednesday}`, `upkeep ${monday}`], "one line for it");
          }

          const goesLast = goesFirst === "mine" ? "theirs" : "mine";
          assert.equal((await undo[goesFirst]()).ok, true);
          await together(order);
          await everywhere([`by itself ${friday}, every 2`], wednesday);
          for (const phone of [mine, theirs]) assert.deepEqual(await people(phone), [found[goesLast].user], "it is theirs who stands for it still");
          assert.equal((await undo[goesLast]()).ok, true);
          await together(order);
          await everywhere([`planned ${wednesday} (Bring lime), every 2`], wednesday);
        }
      }
    });
  }

  test("and takes it back before they have heard of the task: it is to do, as it was planned", async () => {
    for (const [way, steps] of [
      // The plan comes to the farm between the two, before both, or after both.
      ["its page", ["theirs", "mine", "undo", "theirs"]],
      ["its page", ["mine", "theirs", "undo", "theirs"]],
      ["the form of what was done", ["theirs", "undo", "theirs", "mine"]],
    ]) {
      const { undo, together, everywhere, ...found } = await unheard(way);
      for (const step of steps) {
        if (step === "undo") assert.equal((await undo()).ok, true);
        else await found[step].connect();
      }
      await together();
      await everywhere([`planned ${wednesday} (Bring lime), every 2`], wednesday);
    }
  });

  for (const order of orders) {
    test(`both notes of two who planned it are there, and nothing of it is left to do, ${order}`, async () => {
      const found = await aFarm({ phones: ["owner", "worker", "owner"] });
      const { people, item, farm, plans, changes, together, everywhere, entryOn } = found;
      const [mine, theirs, other] = people;
      await ok(plans(mine, { notes: "Bring lime" }));
      await ok(plans(other, { notes: "Bring brushes", language: "fr" }));
      await changes(theirs, { everyDays: 2 });
      await ways["its page"].does(theirs, found, wednesday, randomUUID());
      await together(order);
      await together(order);
      await everywhere([`by itself ${friday}, every 2`], wednesday);
      for (const phone of people) {
        const [last] = (await entryOn(phone, wednesday)).records;
        assert.deepEqual(last.plan.notesBy.map(({ text }) => text).sort(), ["Bring brushes", "Bring lime"]);
        const lines = doneOf(await readBoard(phone.db, farm, wednesday)).filter((one) => one.source === "upkeep" && one.itemId === item);
        assert.deepEqual(lines[0].plans.length, 1, "two people planned one thing");
      }
    });

    test(`planned once more by somebody who knew that it was done, it is to do, ${order}`, async () => {
      // On the phone that noted the work, before the farm has heard of either. And on another one, which has read it.
      for (const isKnownBySync of [false, true]) {
        const found = await aFarm({ every: 2 });
        const { mine, theirs, plans, together, everywhere } = found;
        await ways["its page"].does(isKnownBySync ? theirs : mine, found, wednesday, randomUUID());
        if (isKnownBySync) await together(order);
        await ok(plans(mine, { notes: "After the vet" }));
        await together(order);
        await everywhere([`planned ${wednesday} (After the vet)`, `by itself ${friday}, every 2`], wednesday);
      }
    });
  }

  test("where the farm has two tasks of that day, both are done by that record, and its history has what was written on each", async () => {
    const found = await aFarm({ every: 2 });
    const { mine, theirs, farm, item, together, everywhere, entryOn } = found;
    await ways["its page"].does(theirs, found, wednesday, randomUUID());
    await together();
    const both = [];
    for (const [{ user }, notes] of [
      [mine, "Bring lime"],
      [theirs, "Bring brushes"],
    ]) {
      const plan = { title: "Clean: Shelter A", kind: "cleaning", due_on: wednesday, notes, planned_item_id: item, planned_act: "done", plan_id: randomUUID() };
      both.push(await addTask(server, user, farm, { ...plan, planned_after: monday }));
      await mine.connect();
    }
    // The first one is corrected since: it comes to the other phone after the second one.
    await asUser(server, mine.user, () => server.query("update public.farm_tasks set important = true where id = $1", [both[0]]));
    await together();
    await everywhere([`by itself ${friday}, every 2`], wednesday);
    // What was planned first is first, on each of them.
    for (const phone of [mine, theirs]) {
      const [{ plan }] = (await entryOn(phone, wednesday)).records;
      assert.equal(plan.taskId, both[0]);
      assert.deepEqual(
        plan.notesBy.map(({ by, text }) => [by, text]),
        [
          [mine.user, "Bring lime"],
          [theirs.user, "Bring brushes"],
        ],
      );
    }
  });

  test("and the farm has done the first one by then: the second one is another one", async () => {
    const found = await aFarm({ phones: ["owner", "worker", "owner"] });
    const { people, plans, changes, together, everywhere } = found;
    const [mine, theirs, other] = people;
    await ok(plans(mine, { notes: "Bring lime" }));
    await changes(theirs, { everyDays: 2 });
    await ways["its page"].does(theirs, found, wednesday, randomUUID());
    await theirs.connect();
    // The third phone has read that it was done, and nothing of what the first one had planned.
    await other.connect();
    await ok(plans(other, { notes: "After the vet" }));
    await mine.connect();
    await together();
    await together();
    await everywhere([`planned ${wednesday} (After the vet)`, `by itself ${friday}, every 2`], wednesday);
  });

  test("what is of another turn stays to do: one more cleaning in the week, and a day long ago that was forgotten", async () => {
    const week = await aFarm();
    await ok(week.plans(week.mine));
    await ways["its page"].does(week.theirs, week, wednesday, randomUUID());
    await week.together();
    await week.everywhere([`planned ${wednesday} (Bring lime)`, `by itself ${dayAfter(wednesday, 7)}, every 7`], wednesday);

    const month = await aFarm({ every: 30 });
    const inTwoWeeks = dayAfter(monday, 14);
    await ok(month.plans(month.mine, { day: inTwoWeeks }));
    await month.changes(month.theirs, { everyDays: 14 });
    await ways["the form of what was done"].does(month.theirs, month, tuesday, randomUUID());
    await month.together();
    await month.everywhere([`planned ${inTwoWeeks} (Bring lime)`, `by itself ${dayAfter(tuesday, 14)}, every 14`]);
  });

  test("a service that somebody planned to come back has its next one, once", async () => {
    for (const order of orders) {
      const found = await aFarm({ kind: "equipment" });
      const { mine, theirs, farm, plans, changes, together } = found;
      await ok(plans(mine, { plan: { ...noPlan, repeatDays: 10 } }));
      await changes(theirs, { everyDays: 2 });
      await ways["its page"].does(theirs, found, wednesday, randomUUID());
      await together(order);
      for (const { db } of [mine, theirs]) {
        const open = tasksToDo(await readBoard(db, farm, wednesday)).map((task) => [task.title, task.dueOn, task.repeatDays]);
        assert.deepEqual(open, [["Service: Water pump", dayAfter(wednesday, 10), 10]]);
      }
    }
  });

  test("one for several animals is done with the last of them, whatever is noted of the entry", async () => {
    const { mine, theirs, farm, owner, item, changes, together, theTask, onBoard } = await aFarm();
    const ewes = [];
    for (const tag of ["E-1", "E-2"]) ewes.push(await addSheep(server, owner, farm, { tag_number: tag }));
    await together();
    const list = { id: randomUUID(), farmId: farm, userId: mine.user, title: "Clean: Shelter A", kind: "cleaning", species: null };
    const animals = ewes.map((sheepId) => ({ id: randomUUID(), sheepId }));
    await ok(createTask(mine.db, { ...list, dueOn: wednesday, health: null, notes: null, animals, planned: { item, act: "done" }, at: at(monday) }));
    await changes(theirs, { everyDays: 2 });
    await together();
    const noted = { id: randomUUID(), farmId: farm, itemId: item, userId: theirs.user, need: "done", day: wednesday, at: at(wednesday) };
    await ok(markUpkeepDone(theirs.db, noted));
    assert.deepEqual(await theirs.waiting(), { waiting: 1, refused: 0 }, "of the task nothing is said");
    for (const isSent of [false, true]) {
      if (isSent) await together();
      const found = await theTask(theirs, wednesday);
      assert.deepEqual([found?.completedAt, found?.animals.done, found?.animals.total], [null, 0, 2], isSent ? "sent" : "on the phone");
    }
    assert.deepEqual((await onBoard(mine, wednesday)).map((row) => row.day).sort(), [wednesday, friday]);
  });
});

describe("an answer that is lost, and a phone that starts again", () => {
  // Loses the answer about the rows of one table, once: after the farm has taken them, or before.
  const loses = (phone, table, arrives) => {
    const change = changesFor(server, phone.user);
    let isLost = false;
    return async (request) => {
      if (isLost || request.table !== table) return change(request);
      isLost = true;
      if (arrives) await change(request);
      return { ok: false, error: "offline" };
    };
  };

  for (const table of ["farm_tasks", "upkeep_records"]) {
    for (const arrives of [true, false]) {
      test(`of ${table}, which ${arrives ? "arrived" : "never arrived"}: done once, and taken back once`, async () => {
        for (const way of ["the task", "its page"]) {
          const found = await met();
          const { mine, theirs, together, everywhere, doneLines, farm } = found;
          const isOffline = { ok: false, error: "offline" };
          const sends = async (sendChange) =>
            assert.deepEqual(await syncAccount(mine.db, { fetchPage: pagesFor(server, mine.user), sendChange }, mine.user), isOffline);
          const undo = await ways[way].does(mine, found, wednesday, randomUUID());
          await sends(loses(mine, table, arrives));
          // The app was closed meanwhile: all it knows is in its database.
          assert.equal((await readBoard(mine.db, farm, wednesday)).done.length, 1);
          await together("the worker first");
          await everywhere([`by itself ${friday}, every 2`], wednesday);
          for (const phone of [mine, theirs]) assert.deepEqual(await doneLines(phone, wednesday), [`upkeep ${wednesday}`, `upkeep ${monday}`]);

          assert.equal((await undo()).ok, true);
          await sends(loses(mine, table, arrives));
          await together("the worker first");
          await together();
          await everywhere([`planned ${wednesday} (Bring lime), every 2`], wednesday);
        }
      });
    }
  }

  test("and after that, each sync finds everything as it is", async () => {
    const { together, everywhere, theTask, mine, theirs, farm } = await met();
    const moments = async () =>
      (
        await server.query(
          "select id, updated_at from public.farm_tasks where farm_id = $1 union all select id, updated_at from public.upkeep_records where farm_id = $1 order by 1",
          [farm],
        )
      ).rows;
    const first = await moments();
    for (let times = 0; times < 3; times += 1) await together(orders[times % 2]);
    assert.deepEqual(await moments(), first);
    await everywhere([`planned ${wednesday} (Bring lime), every 2`]);
    assert.equal((await readTaskEntry(mine.db, farm, (await theTask(mine)).id)).notes, "Bring lime");
    for (const { db } of [mine, theirs]) {
      const { inUse } = await readUpkeepOverview(db, farm, "cleaning", monday);
      assert.deepEqual(
        inUse.map((entry) => [entry.dueOn, entry.plan?.notes]),
        [[wednesday, "Bring lime"]],
      );
    }
  });
});
