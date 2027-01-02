// Checks that what two people write beside one cleaning, each without seeing what the other wrote, stays
// two notes: whole, in their own words and lines, each with whoever wrote it. That a shorter note is a part of a
// longer one says nothing: "move the mats" is in "do not move the mats". A note that is sent again, or that
// both wrote alike, is there once; what somebody makes of them since stands; and where they are too long
// together nothing is cut off, and a person decides.
// On a real Postgres in memory and on the phones' own SQLite. Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";

import { asUser } from "../../../supabase/tests/server-database.mjs";
import { dayAfter, dayOf } from "../../lib/calendar-date.ts";
import { createLocalDatabase } from "../../lib/db/local-database.ts";
import { migrate } from "../../lib/db/migrate.ts";
import { localSchema } from "../../lib/db/schema.ts";
import { openNodeDatabase } from "../../lib/db/testing/node-sqlite.mjs";
import { countWaiting } from "../../lib/sync/local-changes.ts";
import { addNotes, longestNotes, notesIn, textOfNotes } from "../../lib/sync/planned.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import { farmWithPhones, nothingWaits, ok } from "../../lib/sync/testing/farm-with-phones.mjs";
import { addUpkeep, changesFor, done, newServer, pagesFor } from "../../lib/sync/testing/phone-and-server.mjs";
import { textsIn } from "../notifications/testing/app-texts.mjs";
import { completeTask, correctTask, createTask, noPlan, readBoard, readTaskEntry, removeTask, tasksToDo, undoTaskChange } from "./task-records.ts";

const today = dayOf(new Date());
const day = dayAfter(today, 2);
const later = dayAfter(today, 4);

let server;
const folder = mkdtempSync(path.resolve(".scratch-notes-"));
const open = [];
before(async () => {
  server = await newServer();
});
after(async () => {
  for (const connection of open) if (connection.isOpen) connection.close();
  rmSync(folder, { recursive: true, force: true });
  await server.close();
});

const mats = ["do not move the mats", "move the mats"];
const orders = ["the owner first", "the worker first"];

// A farm whose shelter is cleaned every week, with the phones of its people, each on a file of its own.
async function aFarm(phones = ["owner", "worker"]) {
  const { farm, owner, worker } = await farmWithPhones(server);
  const users = { owner, worker };
  const item = await addUpkeep(server, owner, farm, { name: "Shelter A", every_days: 7, first_due_on: dayAfter(today, 7) });
  const phoneOf = async (user) => {
    const file = path.join(folder, `${randomUUID()}.db`);
    const phone = { user };
    const start = async () => {
      const { driver, connection } = openNodeDatabase(file);
      // The app is closed here, and never the computer: nothing has to wait for the disk.
      connection.exec("pragma synchronous = off");
      open.push(connection);
      phone.connection = connection;
      phone.db = createLocalDatabase(driver);
      await migrate(phone.db, localSchema);
    };
    phone.restart = async () => {
      phone.connection.close();
      await start();
    };
    phone.sync = (sendChange = changesFor(server, user)) => syncAccount(phone.db, { fetchPage: pagesFor(server, user), sendChange }, user);
    phone.connect = () => ok(phone.sync());
    phone.waiting = () => countWaiting(phone.db, user);
    await start();
    await phone.connect();
    return phone;
  };
  const people = [];
  for (const who of phones) people.push(await phoneOf(users[who]));

  const plans = (phone, notes, { language = "en", on = day, plan } = {}) =>
    ok(
      createTask(phone.db, {
        ...{
          id: randomUUID(),
          farmId: farm,
          userId: phone.user,
          animals: [],
          title: textsIn.getFixedT(language, "tasks")("reminders.clean", { name: "Shelter A" }),
        },
        ...{ kind: "cleaning", species: null, dueOn: on, health: null, notes, plan, planned: { item, act: "done" } },
      }),
    );
  const inStep = async (order = orders[0], others = people) => {
    const line = order === orders[0] ? others : others.toReversed();
    for (const phone of [...line, ...line]) await phone.connect();
  };
  const only = async ({ db }, on = day) => {
    const tasks = tasksToDo(await readBoard(db, farm, today)).filter((task) => task.planned?.item === item && task.dueOn === on);
    assert.equal(tasks.length, 1, "it is to do once");
    return tasks[0];
  };
  // What is said beside it, note by note. Of one alone the app knows no more than what it says.
  const saidOn = async (phone, on) => {
    const { notes, notesBy } = await only(phone, on);
    if (!notesBy) return notes === null ? [] : [notes];
    assert.equal(notes, notesBy.map(({ text }) => text).join("\n"), "an app of before reads them one under the other");
    return notesBy.map(({ by, text }) => [by, text]);
  };
  // The same as the farm has it.
  const onServer = async () =>
    (
      await server.query(
        "select id, notes, notes_by, plan_id, updated_at from public.farm_tasks where planned_item_id = $1 and completed_at is null and deleted_at is null order by due_on",
        [item],
      )
    ).rows;
  const everywhere = async (expected, others = people) => {
    for (const phone of others) {
      assert.deepEqual(await saidOn(phone), expected);
      assert.deepEqual(await phone.waiting(), nothingWaits);
    }
    const [row, ...more] = await onServer();
    assert.deepEqual(more, []);
    // Who cleared them is known there, and is no note.
    const parts = notesIn(row).filter(({ text }) => text !== null);
    assert.deepEqual(
      parts.map(({ by, text }) => (parts.length > 1 ? [by, text] : text)),
      expected,
    );
  };
  return { farm, owner, worker, item, people, plans, inStep, only, onServer, everywhere, saidOn };
}

// Of the two, the one who comes first is there first.
const inOrder = (order, { owner, worker }, [ours, theirs]) => {
  const both = [
    [owner, ours],
    [worker, theirs],
  ];
  return order === orders[0] ? both : both.toReversed();
};

describe("what two people wrote beside one cleaning", () => {
  for (const order of orders) {
    for (const language of ["en", "fr"]) {
      for (const notes of [mats, mats.toReversed()]) {
        test(`stays two notes, each with whoever wrote it, when they say the opposite: "${notes[0]}" and "${notes[1]}", ${language} first, ${order}`, async () => {
          const found = await aFarm();
          const { people, plans, inStep, everywhere, onServer } = found;
          await plans(people[0], notes[0], { language });
          await plans(people[1], notes[1], { language: language === "en" ? "fr" : "en" });
          await inStep(order);
          await everywhere(inOrder(order, found, notes));
          // Each further sync finds everything as it is.
          const moments = await onServer();
          for (const again of [...orders, ...orders]) await inStep(again);
          assert.deepEqual(await onServer(), moments);
          await everywhere(inOrder(order, found, notes));
        });
      }
    }

    test(`so do the ones that go together, and the ones of several lines, as they were written, ${order}`, async () => {
      for (const notes of [
        ["Bring lime", "Bring brushes"],
        ["Use lime.\nDo not\nmove the mats", "move the mats"],
        ["move the mats", "Use lime.\nDo not\nmove the mats"],
        ["First the walls\nthen the floor", "then the floor\nFirst the walls"],
        ["Lime\n\nBrushes", "Brushes"],
        ["lime", "Lime"],
        ['{"plans": []}', "[]"],
      ]) {
        const found = await aFarm();
        const { people, plans, inStep, everywhere } = found;
        await plans(people[0], notes[0]);
        await plans(people[1], notes[1], { language: "fr" });
        await inStep(order);
        await everywhere(inOrder(order, found, notes));
      }
    });

    test(`what both wrote alike is there once, and where one of them wrote nothing there is one note, ${order}`, async () => {
      for (const [ours, theirs, expected] of [
        ["Bring lime", "Bring lime", ["Bring lime"]],
        ["Lime\nand brushes", "Lime\nand brushes", ["Lime\nand brushes"]],
        ["Bring lime", null, ["Bring lime"]],
        [null, "move the mats", ["move the mats"]],
        [null, null, []],
      ]) {
        const { people, plans, inStep, everywhere } = await aFarm();
        await plans(people[0], ours);
        await plans(people[1], theirs, { language: "fr" });
        await inStep(order);
        await everywhere(expected);
      }
    });
  }

  test("three of them too, in any order, and what two of the three wrote alike is there once", async () => {
    for (const [one, two, three] of [
      [0, 1, 2],
      [2, 0, 1],
      [1, 2, 0],
    ]) {
      for (const notes of [
        [...mats, "Bring lime"],
        [mats[0], mats[1], mats[1]],
      ]) {
        const { people, plans, inStep, everywhere } = await aFarm(["owner", "worker", "owner"]);
        for (const [index, phone] of people.entries()) await plans(phone, notes[index], { language: index % 2 ? "fr" : "en" });
        const line = [people[one], people[two], people[three]];
        await inStep(orders[0], line);
        await inStep(orders[1], line);
        const said = [one, two, three].map((index) => [people[index].user, notes[index]]);
        await everywhere(said.filter(([, text], index) => said.findIndex((other) => other[1] === text) === index));
      }
    }
  });
});

describe("an answer that is lost, and a phone that starts again", () => {
  // Loses the answer about the task as often as it is asked, once the farm has it or before it does.
  const loses = (phone, action, arrives) => {
    const change = changesFor(server, phone.user);
    return async (request) => {
      if (request.table !== "farm_tasks" || request.action !== action) return change(request);
      if (arrives) await change(request);
      return { ok: false, error: "offline" };
    };
  };
  const isOffline = async (phone, action, arrives) => assert.deepEqual(await phone.sync(loses(phone, action, arrives)), { ok: false, error: "offline" });

  for (const action of ["add", "change"]) {
    for (const arrives of [true, false]) {
      test(`of "${action}", which ${arrives ? "arrived" : "never arrived"}: each note is there once, whatever came in between`, async () => {
        for (const between of ["nothing", "a third one", "somebody rewrote them", "the same again"]) {
          const found = await aFarm(["owner", "worker", "owner"]);
          const { farm, people, plans, inStep, everywhere, only } = found;
          const [mine, theirs, third] = people;
          await plans(mine, mats[0]);
          await plans(theirs, mats[1], { language: "fr" });
          await mine.connect();
          // The worker's phone finds the other one there, and says what it has beside it: the answer to one of the two is lost.
          await isOffline(theirs, action, arrives);
          await theirs.restart();
          const both = [
            [mine.user, mats[0]],
            [theirs.user, mats[1]],
          ];
          // What was sent as it was planned never counts there: the farm had another one.
          const isThere = arrives && action === "change";
          let expected = both;
          if (between === "a third one") {
            await plans(third, "Bring lime");
            await third.connect();
            expected = isThere ? [...both, [third.user, "Bring lime"]] : [both[0], [third.user, "Bring lime"], both[1]];
          } else if (between === "somebody rewrote them") {
            await third.connect();
            const opened = await only(third);
            await ok(correctTask(third.db, farm, opened.id, { ...opened, notes: "The mats stay", opened }));
            await third.connect();
            // Where the worker's note was there by then, it was in view.
            expected = isThere ? ["The mats stay"] : [[third.user, "The mats stay"], both[1]];
          } else if (between === "the same again") {
            await isOffline(theirs, action, arrives);
            await theirs.restart();
          }
          await theirs.connect();
          await theirs.restart();
          await inStep();
          await inStep(orders[1]);
          await everywhere(expected);
        }
      });
    }
  }
});

describe("what somebody makes of them", () => {
  const both = async () => {
    const found = await aFarm();
    const { people, plans, inStep } = found;
    await plans(people[0], mats[0]);
    await plans(people[1], mats[1], { language: "fr" });
    await inStep();
    return found;
  };

  test("once they have agreed on it, that is what there is, on both phones, and the rest of the task is corrected without that", async () => {
    const { farm, people, inStep, everywhere, only } = await both();
    const [mine, theirs] = people;
    const opened = await only(theirs);
    await ok(correctTask(theirs.db, farm, opened.id, { ...opened, plan: { ...noPlan, dueAt: "15:00" }, opened }));
    await inStep();
    await everywhere([
      [mine.user, mats[0]],
      [theirs.user, mats[1]],
    ]);
    const again = await only(mine);
    assert.equal(again.dueAt, "15:00");
    await ok(correctTask(mine.db, farm, again.id, { ...again, notes: "The mats stay", opened: again }));
    assert.equal((await only(mine)).notesBy, undefined);
    await inStep();
    await everywhere(["The mats stay"]);
    await ok(correctTask(theirs.db, farm, again.id, { ...(await only(theirs)), notes: null }));
    await inStep();
    await everywhere([]);
  });

  test("before its own note was ever sent, whoever writes anew has both in view, and that stands", async () => {
    const { farm, people, plans, inStep, everywhere, only } = await aFarm();
    const [mine, theirs] = people;
    await plans(mine, mats[0]);
    await plans(theirs, mats[1], { language: "fr" });
    await mine.connect();
    // It has read the other one's, and could not say its own.
    const change = changesFor(server, theirs.user);
    const noChange = async (request) => (request.table === "farm_tasks" && request.action === "change" ? { ok: false, error: "offline" } : change(request));
    assert.deepEqual(await theirs.sync(noChange), { ok: false, error: "offline" });
    const opened = await only(theirs);
    assert.deepEqual(
      opened.notesBy.map(({ by, text }) => [by, text]),
      [
        [mine.user, mats[0]],
        [theirs.user, mats[1]],
      ],
      "it shows both before the farm has heard of the second",
    );
    await ok(correctTask(theirs.db, farm, opened.id, { ...opened, notes: "The mats stay", opened }));
    await inStep();
    await everywhere(["The mats stay"]);
  });

  test("an app of before rewrites them, and a note that comes after that stands beside it", async () => {
    const { owner, people, plans, inStep, onServer, everywhere } = await aFarm(["owner", "worker", "worker"]);
    const [mine, theirs, late] = people;
    await plans(late, "Bring lime");
    await plans(mine, mats[0]);
    await plans(theirs, mats[1], { language: "fr" });
    await inStep(orders[0], [mine, theirs]);
    const [{ id }] = await onServer();
    await done(await asUser(server, owner, () => server.query("update public.farm_tasks set notes = 'The mats stay' where id = $1", [id])));
    await inStep(orders[0], [mine, theirs]);
    await everywhere(["The mats stay"], [mine, theirs]);
    await inStep(orders[1]);
    await everywhere([
      [owner, "The mats stay"],
      [late.user, "Bring lime"],
    ]);
  });

  test("done by one of them, both notes are there with what was done", async () => {
    const { farm, people, inStep, only } = await both();
    const [mine, theirs] = people;
    await ok(completeTask(theirs.db, farm, (await only(theirs)).id, true, undefined, randomUUID()));
    await inStep();
    for (const { db } of people) {
      const [task] = (await readBoard(db, farm, today)).done;
      assert.deepEqual(
        task.notesBy.map(({ by, text }) => [by, text]),
        [
          [mine.user, mats[0]],
          [theirs.user, mats[1]],
        ],
      );
    }
  });
});

describe("notes that are too long to stand together", () => {
  test("are refused as they are, whole, with the farm's beside them, and a person shortens them", async () => {
    const { farm, people, plans, inStep, everywhere, only } = await aFarm();
    const [mine, theirs] = people;
    const [long, other] = [`do not ${"a".repeat(600)}`, "a".repeat(600)];
    await plans(mine, long);
    await plans(theirs, other, { language: "fr" });
    await inStep();
    assert.deepEqual(await mine.waiting(), nothingWaits);
    assert.deepEqual(await theirs.waiting(), { waiting: 0, refused: 1 });
    assert.equal((await only(mine)).notes, long);
    const [refused] = (await readBoard(theirs.db, farm, today)).refused;
    assert.deepEqual([refused.notes, refused.farms.notes], [other, long], "both are there, whole");
    assert.deepEqual(refused.refused, { isNew: false, removal: false, notes: true }, "and the app knows why");
    const opened = await readTaskEntry(theirs.db, farm, refused.id);
    await ok(correctTask(theirs.db, farm, refused.id, { ...opened, notes: "The mats stay", opened }));
    await inStep();
    await everywhere(["The mats stay"]);
  });

  test("or given up, and the farm's stand", async () => {
    const { farm, people, plans, inStep, everywhere } = await aFarm();
    const long = ["a".repeat(600), "b".repeat(600)];
    await plans(people[0], long[0]);
    await plans(people[1], long[1]);
    await inStep();
    const [refused] = (await readBoard(people[1].db, farm, today)).refused;
    assert.equal(await undoTaskChange(people[1].db, refused.id), true);
    await inStep();
    await everywhere([long[0]]);
  });

  test("and as long as the two can stand together they do, to the last letter", async () => {
    const found = await aFarm();
    const { people, plans, inStep, everywhere } = found;
    const notes = ["a".repeat(500), "b".repeat(longestNotes - 501)];
    await plans(people[0], notes[0]);
    await plans(people[1], notes[1]);
    await inStep();
    await everywhere(inOrder(orders[0], found, notes));
  });
});

describe("the same work under two ids", () => {
  for (const order of orders) {
    test(`put off by one to the day that the other plans: both notes are there, ${order}`, async () => {
      const found = await aFarm();
      const { farm, people, plans, inStep, everywhere, only } = found;
      const [mine, theirs] = people;
      await plans(mine, mats[0], { on: later });
      await inStep();
      const opened = await only(mine, later);
      await ok(correctTask(mine.db, farm, opened.id, { ...opened, dueOn: day, opened }));
      await plans(theirs, mats[1], { language: "fr" });
      await inStep(order);
      await inStep();
      await everywhere(inOrder(order, found, mats));
    });

    test(`removed and planned anew by one, while the other plans it for the first time: both notes are there, ${order}`, async () => {
      const found = await aFarm();
      const { farm, people, plans, inStep, everywhere, only } = found;
      const [mine, theirs] = people;
      await plans(mine, "No longer");
      await ok(removeTask(mine.db, farm, (await only(mine)).id));
      await plans(mine, mats[0]);
      await plans(theirs, mats[1], { language: "fr" });
      await inStep(order);
      await inStep();
      await everywhere(inOrder(order, found, mats));
    });
  }
});

describe("the farm itself, whatever a phone says", () => {
  const insert = (person, farm, item, values) => {
    const row = {
      id: randomUUID(),
      farm_id: farm,
      kind: "cleaning",
      title: "Clean",
      due_on: day,
      planned_item_id: item,
      planned_act: "done",
      plan_id: randomUUID(),
      ...values,
    };
    const columns = Object.keys(row);
    return asUser(server, person, () =>
      server.query(
        `insert into public.farm_tasks (${columns.join(", ")}) values (${columns.map((_, index) => `$${index + 1}`).join(", ")}) on conflict (id) do nothing returning id, deleted_at`,
        Object.values(row),
      ),
    );
  };
  const change = (person, id, sql, values = []) =>
    asUser(server, person, () => server.query(`update public.farm_tasks set ${sql} where id = $1`, [id, ...values]));
  const said = (rows) => rows.map((row) => notesIn(row).map(({ by, text }) => [by, text]));

  test("puts two under different ids together with both notes, signed, and a second sending adds nothing", async () => {
    const { farm, owner, worker, item, onServer } = await aFarm();
    await done(await insert(owner, farm, item, { notes: mats[0] }));
    const second = { id: randomUUID(), plan_id: randomUUID(), notes: mats[1] };
    for (let times = 0; times < 3; times += 1) await done(await insert(worker, farm, item, second));
    const both = [
      [owner, mats[0]],
      [worker, mats[1]],
    ];
    assert.deepEqual(said(await onServer()), [both]);
    await done(await insert(worker, farm, item, { notes: "Use lime.\ndo not move the mats" }));
    assert.deepEqual(said(await onServer()), [[...both, [worker, "Use lime.\ndo not move the mats"]]]);
    // What is there already, as one of them wrote it, is not there twice.
    await done(await insert(owner, farm, item, { notes: mats[1] }));
    assert.equal(said(await onServer())[0].length, 3);
    const long = await insert(worker, farm, item, { notes: "x".repeat(990) });
    assert.deepEqual([long.code, long.error], ["23514", "the work is planned for that day"]);
    assert.equal(said(await onServer())[0].length, 3, "nothing of it is cut off");
  });

  test("signs what it is told with whoever says it, and takes nothing away that somebody else wrote", async () => {
    const { farm, owner, worker, item, onServer } = await aFarm();
    const forged = JSON.stringify([{ plans: [randomUUID()], by: owner, text: "As the owner says" }]);
    await done(await insert(worker, farm, item, { notes: mats[1], notes_by: forged }));
    const [{ id }] = await onServer();
    assert.deepEqual(said(await onServer()), [[[worker, mats[1]]]], "a new one has the note that it has");
    const [first] = notesIn((await onServer())[0]);
    const added = { plans: [randomUUID()], by: worker, text: mats[0] };
    // A list without what is there, signed for somebody else.
    await done(await change(owner, id, "notes = $2, notes_by = $3", [mats[0], JSON.stringify([added])]));
    assert.deepEqual(said(await onServer()), [
      [
        [worker, mats[1]],
        [owner, mats[0]],
      ],
    ]);
    // The same once more, and one that writes the first one otherwise.
    const other = [{ ...first, text: "Otherwise" }, added];
    await done(await change(worker, id, "notes = $2, notes_by = $3", [`Otherwise\n${mats[0]}`, JSON.stringify(other)]));
    assert.deepEqual(said(await onServer())[0].length, 2);
    // Nothing else of the task touches them. Rewritten, they are of whoever rewrote them.
    await done(await change(worker, id, "due_at = '15:00'"));
    assert.deepEqual(said(await onServer())[0].length, 2);
    await done(await change(worker, id, "notes = 'The mats stay'"));
    const [now] = await onServer();
    assert.deepEqual(said([now]), [[[worker, "The mats stay"]]]);
    assert.ok(
      [first.plans[0], added.plans[0]].every((plan) => notesIn(now)[0].plans.includes(plan)),
      "it is known which ones it stands for",
    );
    await done(await change(owner, id, "notes = $2, notes_by = $3", [`The mats stay\n${mats[0]}`, JSON.stringify([...notesIn(now), added])]));
    assert.deepEqual(said(await onServer()), [[[worker, "The mats stay"]]], "so that none of them comes back");
  });

  test("says of no other task who wrote what, and takes no list that is none", async () => {
    const { farm, owner, item, onServer } = await aFarm();
    const list = JSON.stringify([{ plans: [randomUUID()], by: owner, text: "Hello" }]);
    const plain = await asUser(server, owner, () =>
      server.query("insert into public.farm_tasks (farm_id, title, kind, due_on, notes, notes_by) values ($1, 'Clean', 'cleaning', $2, 'Hello', $3)", [
        farm,
        day,
        list,
      ]),
    );
    assert.equal(plain.code, "23514");
    await done(await insert(owner, farm, item, { notes: mats[0] }));
    const [{ id }] = await onServer();
    for (const nonsense of ["mats", "{}", "[1]", '[{"plans": "mats"}]', '[{"plans": ["mats"], "text": "Hello"}]']) {
      const answer = await change(owner, id, "notes = 'Hello', notes_by = $2", [nonsense]);
      assert.ok(!answer.ok || said(await onServer())[0].length === 1, nonsense);
    }
  });

  test("puts notes together as the phone does, whatever they are", async () => {
    const texts = [...mats, "mats", "Bring lime", "Bring\nlime", "lime", 'a "quoted" one', "é\u00a0è", "\\", null];
    const plans = Array.from({ length: 6 }, () => randomUUID());
    const people = [randomUUID(), randomUUID(), null];
    let seed = 20270101;
    const below = (limit) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * limit);
    };
    const one = (list) => list[below(list.length)];
    const note = () => ({ plans: [...new Set([one(plans), ...(below(4) === 0 ? [one(plans)] : [])])], by: one(people), text: one(texts) });
    let merged = 0;
    for (let round = 0; round < 300; round += 1) {
      const [there, more] = [Array.from({ length: below(4) }, note), Array.from({ length: below(3) }, note)];
      const mine = addNotes(there, more);
      const { rows } = await server.query(
        "select private.add_notes($1::jsonb, $2::jsonb) as notes, private.notes_text(private.add_notes($1::jsonb, $2::jsonb)) as text",
        [JSON.stringify(there), JSON.stringify(more)],
      );
      assert.deepEqual(rows[0].notes, mine, JSON.stringify([there, more]));
      assert.equal(rows[0].text, textOfNotes(mine));
      if (mine.length > there.length) merged += 1;
    }
    assert.ok(merged > 50, `${merged} had something to add`);
  });
});
