// Checks that what people are told is true at the moment it goes out: only whoever made a
// thing urgent is taken to know of it, what waits for the end of the quiet hours follows the
// farm and the choices of its person, a payment has the day and the amount it has in the
// money of the farm. On a real Postgres in memory with the migrations; the clock is the
// test's, and the messages are read where they would go to Expo.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { messageOf } from "../../../supabase/functions/send-reminders/messages.ts";
import { say } from "../../../supabase/functions/send-reminders/words.ts";
import {
  addFeedItem,
  addFeedMovement,
  addHealthRecord,
  addMating,
  addSheep,
  addTask,
  addUpkeep,
  addUpkeepRecord,
  addWash,
  addWashing,
  changesFor,
  done,
  newServer,
  openPhone,
  pagesFor,
  removeMember,
  setPrices,
} from "../../lib/sync/testing/phone-and-server.mjs";
import { countWaiting } from "../../lib/sync/local-changes.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import { debtsOf, readSales, recordPayment } from "../farm/finance/finance-records.ts";
import { readSheepProfile, recordLeaving } from "../sheep/sheep-records.ts";
import { readBoard } from "../tasks/task-records.ts";
import { readNotices, readOwed, standingOf } from "./notification-records.ts";
import { choose, readPreferences } from "./preference-records.ts";
import { notifiedFarm, owner, worker } from "./testing/notified-farm.mjs";

const day = "2026-12-15";
const yesterday = "2026-12-14";
const at = (hour, on = day) => `${on}T${hour}:00Z`;
const dayFrom = (days, from = day) => new Date(Date.parse(`${from}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

let server;
before(async () => {
  server = await newServer();
});
after(() => server.close());

// A farm of its own on that server, with the phones of its two people, on the day before.
async function aFarm({ quiet = null } = {}) {
  await server.query("delete from public.farms");
  await server.query("delete from private.farm_changes");
  const found = await notifiedFarm({ server });
  const { as, phone, prefer, claim, tick } = found;
  await phone(owner);
  await phone(worker);
  if (quiet) await prefer(owner, { quiet_from: "21:00", quiet_until: "08:00", time_zone: "UTC", ...quiet });
  const change = async (person, table, id, values) => {
    const columns = Object.keys(values);
    const set = columns.map((column, index) => `${column} = $${index + 2}`).join(", ");
    await done(await as(person, `update public.${table} set ${set} where id = $1`, [id, ...Object.values(values)]));
  };
  // The messages that go out at that moment, for whom, and the farm's name left out. Expo takes them all.
  const messages = async (moment, person = null) => {
    const jobs = await claim(moment);
    await found.settle(
      jobs.map((job) => ({ delivery: job.delivery, ticket: `ticket-${job.delivery}` })),
      moment,
    );
    return jobs
      .filter((job) => person === null || job.person === person)
      .map((job) => {
        const { title, body } = messageOf(job, Date.parse(moment));
        return `${job.person === owner ? "owner" : "worker"}: ${[title, ...body.split("\n")].join(" | ").replaceAll("Keur Samba: ", "").replaceAll(" · Keur Samba", "")}`;
      });
  };
  const begins = async () => {
    await found.startAt();
    await tick(at("08:01", yesterday));
  };
  return { ...found, change, messages, begins };
}

describe("who is taken to know of what is urgent", () => {
  // Hay in the store, and the morning has passed.
  async function withHay(quantity = 40) {
    const found = await aFarm();
    const { farm, begins, tick, messages } = found;
    const hay = await addFeedItem(server, owner, farm, { name: "Hay" });
    if (quantity > 0) await addFeedMovement(server, owner, farm, hay, { kind: "purchase", quantity, recorded_on: yesterday });
    await begins();
    await tick(at("07:00"));
    await messages(at("07:00"));
    const feeds = (person, kilograms, id) =>
      addFeedMovement(server, person, farm, hay, { kind: "usage", quantity: kilograms, recorded_on: day, ...(id ? { id } : {}) });
    const buys = (person, kilograms) => addFeedMovement(server, person, farm, hay, { kind: "purchase", quantity: kilograms, recorded_on: day });
    return { ...found, hay, feeds, buys };
  }

  test("whoever renamed a feed, before or after somebody else emptied it, is told of that, once", async () => {
    for (const order of ["renamed first", "emptied first", "a minute between"]) {
      const { hay, change, feeds, tick, ticks, messages, toldWords } = await withHay();
      const rename = () => change(owner, "feed_items", hay, { name: "Meadow hay" });
      if (order !== "emptied first") await rename();
      if (order === "a minute between") await tick(at("10:00"));
      await feeds(worker, 40);
      if (order === "emptied first") await rename();
      await tick(at("10:01"));
      assert.deepEqual(await messages(at("10:01")), ["owner: Meadow hay is out | Nothing is left"], order);
      assert.deepEqual(await toldWords(owner), ["critical feed empty"]);
      assert.deepEqual(await toldWords(worker), ["critical feed empty, read"], "who emptied it knows");
      // Another word on the feed, and other minutes, tell nobody again.
      await change(worker, "feed_items", hay, { notes: "From the north field" });
      await ticks(at("10:02"), at("10:20"));
      assert.deepEqual(await messages(at("10:20")), []);
    }
  });

  test("of two who fed in the same minute, the one who left enough is told, and whoever took the last does not have to be", async () => {
    for (const [first, second] of [
      [owner, worker],
      [worker, owner],
    ]) {
      const { feeds, tick, messages } = await withHay();
      await feeds(first, 10);
      await feeds(second, 30);
      await tick(at("10:00"));
      assert.deepEqual(await messages(at("10:00")), [`${first === owner ? "owner" : "worker"}: Hay is out | Nothing is left`]);
    }
  });

  test("filled up and emptied again in one minute, the last one who emptied it counts; filled up in time, nobody is told", async () => {
    const { feeds, buys, tick, messages, toldWords } = await withHay();
    await feeds(owner, 40);
    await buys(worker, 20);
    await feeds(worker, 20);
    await tick(at("10:00"));
    assert.deepEqual(await messages(at("10:00")), ["owner: Hay is out | Nothing is left"]);
    await buys(owner, 500);
    await tick(at("10:01"));
    await feeds(worker, 500);
    await buys(owner, 10);
    await tick(at("10:02"));
    assert.deepEqual(await messages(at("10:02")), []);
    assert.deepEqual(await toldWords(owner), ["critical feed empty, over"]);
  });

  test("also where a purchase is taken back or corrected, or a stopped feed is used again, and never of a feed that nobody has counted nor bought", async () => {
    const back = await withHay(5);
    const bought = await back.buys(owner, 40);
    await back.feeds(worker, 20);
    await back.tick(at("10:00"));
    assert.deepEqual(await back.messages(at("10:00")), []);
    await back.change(worker, "feed_items", back.hay, { notes: "Good" });
    await back.change(owner, "feed_movements", bought, { deleted_at: at("10:00") });
    await back.tick(at("10:01"));
    assert.deepEqual(await back.messages(at("10:01")), ["worker: Hay is out | Nothing is left"]);

    const none = await withHay(0);
    await none.change(owner, "feed_items", none.hay, { notes: "To buy" });
    await none.feeds(worker, 5);
    await none.tick(at("10:01"));
    assert.deepEqual(await none.messages(at("10:01")), [], "nobody knows how much of it there was");
    // Bought in the evening, and used up: now it has run out.
    await none.buys(owner, 20);
    await none.feeds(worker, 15);
    await none.tick(at("10:02"));
    assert.deepEqual(await none.messages(at("10:02")), ["owner: Hay is out | Nothing is left"]);

    const stopped = await withHay();
    await stopped.feeds(worker, 40);
    await stopped.change(worker, "feed_items", stopped.hay, { stopped_on: day });
    await stopped.tick(at("10:00"));
    assert.deepEqual(await stopped.messages(at("10:00")), []);
    await stopped.change(owner, "feed_items", stopped.hay, { stopped_on: null });
    await stopped.tick(at("10:01"));
    assert.deepEqual(await stopped.messages(at("10:01")), ["worker: Hay is out | Nothing is left"]);
  });

  test("a feeding that is sent again as its answer was lost, and one that was taken back, tell nobody twice", async () => {
    const { feeds, change, tick, messages, as, farm, hay } = await withHay();
    const id = randomUUID();
    await feeds(worker, 40, id);
    await tick(at("10:00"));
    assert.deepEqual(await messages(at("10:00")), ["owner: Hay is out | Nothing is left"]);
    const again =
      "insert into public.feed_movements (id, farm_id, feed_item_id, kind, quantity, recorded_on) values ($1, $2, $3, 'usage', 40, $4) on conflict (id) do nothing";
    await done(await as(worker, again, [id, farm, hay, day]));
    await tick(at("10:01"));
    assert.deepEqual(await messages(at("10:01")), []);
    await change(worker, "feed_movements", id, { deleted_at: at("10:01") });
    await tick(at("10:02"));
    assert.deepEqual(await messages(at("10:02")), []);
  });

  test("a supply that the farm cannot do without: by what was used, and by who said that it cannot", async () => {
    const { farm, begins, tick, change, messages, told } = await aFarm();
    const oil = await addUpkeep(server, owner, farm, { kind: "supply", name: "Oil", every_days: null, unit: "L", essential: true });
    const soap = await addUpkeep(server, owner, farm, { kind: "supply", name: "Soap", every_days: null, unit: "L" });
    for (const item of [oil, soap]) await addUpkeepRecord(server, owner, farm, item, { kind: "purchase", quantity: 5, done_on: yesterday });
    await addUpkeepRecord(server, worker, farm, soap, { kind: "usage", quantity: 5, done_on: yesterday });
    await begins();
    await tick(at("07:00"));
    assert.equal((await messages(at("07:00"))).length, 2, "the soap is in the summary of the morning");
    await change(owner, "upkeep_items", oil, { name: "Engine oil" });
    await addUpkeepRecord(server, worker, farm, oil, { kind: "usage", quantity: 5, done_on: day });
    await tick(at("10:00"));
    assert.deepEqual(await messages(at("10:00")), ["owner: Engine oil is out | Nothing is left"]);
    // What was one of the rest cannot wait any more: whoever says so knows.
    await change(owner, "upkeep_items", soap, { essential: true });
    await tick(at("10:01"));
    assert.deepEqual(await messages(at("10:01")), ["worker: Soap is out | Nothing is left"]);
    assert.deepEqual(
      (await told(owner, "details::jsonb ->> 'name' = 'Soap'")).map(({ words }) => words),
      ["critical supply empty, read"],
    );
    await tick(at("10:02"));
    assert.deepEqual(await messages(at("10:02")), []);
    await change(owner, "upkeep_items", soap, { essential: false });
    await tick(at("10:03"));
    assert.deepEqual(
      (await told(worker, "details::jsonb ->> 'name' = 'Soap'")).map(({ words }) => words),
      ["high supply empty"],
      "it is one of the rest again",
    );
  });

  test("a breakdown that cannot wait: by those who said so, and by who took its repair back", async () => {
    const { farm, begins, tick, change, messages } = await aFarm();
    const pump = await addUpkeep(server, owner, farm, { kind: "equipment", name: "Pump", every_days: null });
    await begins();
    await tick(at("07:00"));
    await change(owner, "upkeep_items", pump, { name: "Water pump" });
    await addUpkeepRecord(server, worker, farm, pump, { kind: "problem", urgent: true, done_on: day });
    await tick(at("10:00"));
    assert.deepEqual(await messages(at("10:00")), ["owner: Urgent repair: Water pump | Broken since Dec 15"]);
    const repair = await addUpkeepRecord(server, worker, farm, pump, { kind: "repair", done_on: day });
    await tick(at("11:00"));
    assert.deepEqual(await messages(at("11:00")), []);
    await change(owner, "upkeep_items", pump, { notes: "In the shed" });
    await change(worker, "upkeep_records", repair, { deleted_at: at("11:00") });
    await tick(at("11:01"));
    assert.deepEqual(await messages(at("11:01")), ["owner: Urgent repair: Water pump | Broken since Dec 15"]);
    // Two people who both note it both know.
    const mill = await addUpkeep(server, owner, farm, { kind: "equipment", name: "Mill", every_days: null });
    await tick(at("12:00"));
    for (const person of [owner, worker]) await addUpkeepRecord(server, person, farm, mill, { kind: "problem", urgent: true, done_on: day });
    await tick(at("12:01"));
    assert.deepEqual(await messages(at("12:01")), []);
  });

  test("an animal in danger: whoever corrects something else of that care is told of it", async () => {
    const { farm, begins, tick, change, messages, toldWords } = await aFarm();
    const ewe = await addSheep(server, owner, farm, { tag_number: "E-1" });
    await begins();
    await tick(at("07:00"));
    const sick = await addHealthRecord(server, worker, farm, ewe, { kind: "treatment", title: "Bloat", recorded_on: day, emergency: "open" });
    await change(owner, "sheep_health_records", sick, { notes: "Which paddock?" });
    await tick(at("10:00"));
    assert.deepEqual(await messages(at("10:00")), ["owner: Emergency: #E-1 | Bloat"]);
    assert.deepEqual(await toldWords(worker), ["critical emergency open, read"]);
  });
});

describe("what waits for the end of the quiet hours", () => {
  const quiet = { morning_at: "07:00" };
  const paid =
    "insert into public.finance_entries (farm_id, kind, category, amount, entered_on, species, sheep_id, sale_terms_id) values ($1, 'income', 'sale', $2, $3, 'sheep', $4, $5)";
  // A ram that was sold for 65,000, with 20,000 received and the rest to pay.
  async function sold({ farm, as }, { tag = "R-1", due = day, buyer = "Ousmane", received = 20000 } = {}) {
    const ram = await addSheep(server, owner, farm, { tag_number: tag, sex: "male" });
    await done(await as(owner, "update public.sheep set status = 'sold', sale_date = '2026-12-01' where id = $1", [ram]));
    const sale = (await server.query("select sale_id from public.sheep where id = $1", [ram])).rows[0].sale_id;
    const terms = { id: randomUUID(), sale, received, buyer, due };
    await setPrices(server, owner, farm, ram, { sale_price: 65000, sale_terms: JSON.stringify(terms) });
    // The owner corrects what was agreed.
    const says = async (change, price = 65000) =>
      done(
        await as(owner, "update public.sheep_prices set sale_price = $2, sale_terms = $3 where sheep_id = $1", [
          ram,
          price,
          JSON.stringify({ ...terms, ...change }),
        ]),
      );
    const pays = async (amount) => done(await as(owner, paid, [farm, amount, day, ram, terms.id]));
    return { ram, sale, terms, pays, says };
  }

  // Each thing that a summary speaks of: how it is due that morning, and what ends that.
  const things = {
    "a vaccination": [
      "Vaccination: PPR",
      async ({ farm }) => {
        const ewe = await addSheep(server, owner, farm, { tag_number: "E-1" });
        await addHealthRecord(server, owner, farm, ewe, { title: "PPR", recorded_on: "2026-06-15", next_due_on: day });
        return () => addHealthRecord(server, worker, farm, ewe, { title: "PPR", recorded_on: day, next_due_on: "2027-06-15" });
      },
    ],
    "a feed that runs low": [
      "Hay is running low",
      async ({ farm }) => {
        const hay = await addFeedItem(server, owner, farm, { name: "Hay", low_stock_days: 7 });
        await addFeedMovement(server, owner, farm, hay, { kind: "purchase", quantity: 30, recorded_on: "2026-12-01" });
        for (const back of [-3, -2, -1]) await addFeedMovement(server, owner, farm, hay, { quantity: 8, recorded_on: dayFrom(back) });
        return () => addFeedMovement(server, worker, farm, hay, { kind: "purchase", quantity: 900, recorded_on: day });
      },
    ],
    "a service": [
      "Service: Pump",
      async ({ farm }) => {
        const pump = await addUpkeep(server, owner, farm, { kind: "equipment", name: "Pump", every_days: 90, first_due_on: day });
        return () => addUpkeepRecord(server, worker, farm, pump, { kind: "done", done_on: day });
      },
    ],
    "a repair": [
      "Repair: Mill",
      async ({ farm }) => {
        const mill = await addUpkeep(server, owner, farm, { kind: "equipment", name: "Mill", every_days: null });
        await addUpkeepRecord(server, owner, farm, mill, { kind: "problem", done_on: yesterday });
        return () => addUpkeepRecord(server, worker, farm, mill, { kind: "repair", done_on: day });
      },
    ],
    "a cleaning": [
      "Clean: Shelter A",
      async ({ farm }) => {
        const shelter = await addUpkeep(server, owner, farm, { name: "Shelter A", every_days: 14, first_due_on: day });
        return () => addUpkeepRecord(server, worker, farm, shelter, { kind: "done", done_on: day });
      },
    ],
    "a washing": [
      "Wash all sheep",
      async ({ farm }) => {
        const ewe = await addSheep(server, owner, farm, { tag_number: "E-2" });
        const washing = await addWashing(server, owner, farm, { flock_group: "all", every_days: 14, first_due_on: day });
        return () => addWash(server, worker, farm, ewe, { item_id: washing, washed_on: day });
      },
    ],
    "a lambing": [
      "Possible lambing: #E-3",
      async ({ farm, change }) => {
        const ewe = await addSheep(server, owner, farm, { tag_number: "E-3" });
        const mating = await addMating(server, owner, farm, ewe, { expected_lambing_on: day });
        return () => change(worker, "sheep_matings", mating, { status: "lambed", lambed_on: day });
      },
    ],
    "a task": [
      "Mend the gate",
      async ({ farm, change }) => {
        const gate = await addTask(server, owner, farm, { title: "Mend the gate", kind: "general", due_on: day });
        return () => change(worker, "farm_tasks", gate, { completed_at: at("07:10") });
      },
    ],
    "a payment": [
      "Payment due today",
      async (found) => {
        await found.prefer(owner, { money: true });
        const { pays } = await sold(found);
        return () => pays(45000);
      },
    ],
  };

  for (const [name, [words, make]] of Object.entries(things)) {
    test(`${name} that is settled in the meantime is asked of nobody, whether the minute ran or not`, async () => {
      for (const minuteRan of [true, false]) {
        const found = await aFarm({ quiet });
        const { begins, tick, messages, told } = found;
        const settles = await make(found);
        await begins();
        await tick(at("07:00"));
        assert.deepEqual(await messages(at("07:00"), owner), [], "it waits");
        assert.equal((await told(owner, "kind = 'summary'")).length, 1);
        await settles();
        if (minuteRan) await tick(at("07:16"));
        await tick(at("08:00"));
        assert.deepEqual(await messages(at("08:00"), owner), [], "nothing is left to say");
        assert.deepEqual(
          (await told(owner)).map((row) => row.resolved_at !== null),
          (await told(owner)).map(() => true),
        );
        // And nothing comes later, either.
        await tick(at("12:00"));
        assert.deepEqual(await messages(at("12:00"), owner), []);
      }
    });

    test(`${name} that is settled leaves the summary, and the rest is counted anew`, async () => {
      const found = await aFarm({ quiet });
      const { farm, begins, tick, messages } = found;
      const settles = await make(found);
      await addTask(server, owner, farm, { title: "Shear", kind: "general", due_on: day });
      await begins();
      await tick(at("07:00"));
      const [waits] = await found.told(owner, "kind = 'summary'");
      assert.equal(waits.details.count, 2);
      await settles();
      await tick(at("08:00"));
      assert.deepEqual(await messages(at("08:00"), owner), ["owner: 1 thing to see to | Shear · Due today"]);
    });

    test(`${name} that is not settled is there, as it stands`, async () => {
      const found = await aFarm({ quiet });
      const { begins, tick, messages } = found;
      await make(found);
      await begins();
      await tick(at("07:00"));
      await tick(at("08:00"));
      const [message, ...others] = await messages(at("08:00"), owner);
      assert.deepEqual(others, []);
      assert.ok(message.startsWith(`owner: 1 thing to see to | ${words}`), message);
    });
  }

  test("what came up while it waited is in it, and what somebody else changed is said as it is", async () => {
    const found = await aFarm({ quiet });
    const { farm, begins, tick, change, messages } = found;
    const gate = await addTask(server, owner, farm, { title: "Mend the gate", kind: "general", due_on: day });
    await begins();
    await tick(at("07:00"));
    await change(worker, "farm_tasks", gate, { title: "Mend the north gate", due_at: "15:00" });
    await addTask(server, worker, farm, { title: "Shear", kind: "general", due_on: day, important: true });
    await tick(at("08:00"));
    assert.deepEqual(await messages(at("08:00"), owner), ["owner: 2 things to see to | Shear · Due today | Mend the north gate · Due today at 3:00 PM"]);
  });

  test("without quiet hours too, what changes between the run and the sending counts", async () => {
    const found = await aFarm();
    const [, make] = things["a vaccination"];
    const settles = await make(found);
    await found.begins();
    await found.tick(at("07:00"));
    await settles();
    assert.deepEqual(await found.messages(at("07:00")), []);
  });

  test("tried again after a failure, or as nobody answered, it says what is true by then", async () => {
    const found = await aFarm();
    const { farm, begins, tick, claim, settle, messages } = found;
    const [, make] = things["a cleaning"];
    const settles = await make(found);
    await addTask(server, owner, farm, { title: "Shear", kind: "general", due_on: day });
    await begins();
    await tick(at("07:00"));
    const jobs = await claim(at("07:00"));
    assert.deepEqual(
      jobs.map((job) => JSON.parse(job.details).count),
      [2, 2],
    );
    await settle([{ delivery: jobs[0].delivery, error: "expo 503", retry: true }], at("07:00"));
    await settles();
    await tick(at("07:05"));
    // The first one failed, the second was never answered for.
    assert.deepEqual((await messages(at("07:05"))).sort(), ["owner: 1 thing to see to | Shear · Due today", "worker: 1 thing to see to | Shear · Due today"]);
  });

  test("the summary of an evening says its morning, and goes only where no other one does", async () => {
    for (const morning of [true, false]) {
      const found = await aFarm({ quiet: { quiet_from: "20:00", quiet_until: "06:30", evening_at: "20:30", morning } });
      const { farm, begins, tick, messages } = found;
      await addTask(server, owner, farm, { title: "Shear", kind: "general", due_on: dayFrom(1) });
      const gate = await addTask(server, owner, farm, { title: "Mend the gate", kind: "general", due_on: dayFrom(1) });
      await begins();
      await tick(at("07:00"));
      await messages(at("07:00"));
      await tick(at("20:30"));
      assert.deepEqual(await messages(at("20:30"), owner), []);
      await found.change(worker, "farm_tasks", gate, { completed_at: at("21:00") });
      await tick(at("06:30", dayFrom(1)));
      const first = await messages(at("06:30", dayFrom(1)), owner);
      await tick(at("07:00", dayFrom(1)));
      const second = await messages(at("07:00", dayFrom(1)), owner);
      const said = ["owner: 1 thing to see to | Shear · Due today"];
      assert.deepEqual([first, second], morning ? [[], said] : [said, []], "for today, not for tomorrow");
    }
    // Without quiet hours an evening speaks of the day after.
    const found = await aFarm();
    await found.prefer(owner, { evening_at: "20:30", time_zone: "UTC" });
    await addTask(server, owner, found.farm, { title: "Shear", kind: "general", due_on: dayFrom(1) });
    await found.begins();
    await found.tick(at("07:00"));
    await found.tick(at("20:30"));
    assert.deepEqual(await found.messages(at("20:30"), owner), ["owner: 1 thing for tomorrow | Shear · Due tomorrow"]);
  });

  test("urgent things that were held back together say what is left of them, and one by itself goes only while it is urgent", async () => {
    for (const settled of [0, 2, 4]) {
      const found = await aFarm({ quiet: { ...quiet, urgent_anytime: false } });
      const { farm, begins, tick, change, messages } = found;
      const ewes = [];
      for (const tag of ["E-1", "E-2", "E-3", "E-4"]) ewes.push(await addSheep(server, owner, farm, { tag_number: tag }));
      await begins();
      const sick = [];
      for (const ewe of ewes)
        sick.push(await addHealthRecord(server, worker, farm, ewe, { kind: "treatment", title: "Bloat", recorded_on: yesterday, emergency: "open" }));
      await tick(at("22:00", yesterday));
      assert.deepEqual(await messages(at("22:00", yesterday), owner), []);
      for (const id of sick.slice(0, settled)) await change(worker, "sheep_health_records", id, { emergency: "over" });
      // The summary of the morning waits as well, and speaks of the same.
      const [first] = (await messages(at("08:00"), owner)).filter((message) => message.includes("urgent"));
      const left = 4 - settled;
      if (left === 0) assert.equal(first, undefined);
      else assert.ok(first.startsWith(`owner: ${left} urgent things | Emergency: #E-`), first);
    }
    const found = await aFarm({ quiet: { ...quiet, urgent_anytime: false } });
    const { farm, begins, tick, change, messages } = found;
    const oil = await addUpkeep(server, owner, farm, { kind: "supply", name: "Oil", every_days: null, unit: "L", essential: true });
    await addUpkeepRecord(server, owner, farm, oil, { kind: "purchase", quantity: 5, done_on: yesterday });
    await begins();
    await addUpkeepRecord(server, worker, farm, oil, { kind: "usage", quantity: 5, done_on: yesterday });
    await tick(at("22:00", yesterday));
    await change(worker, "upkeep_items", oil, { essential: false });
    await tick(at("07:00"));
    await tick(at("08:00"));
    assert.deepEqual(await messages(at("08:00"), owner), ["owner: 1 thing to see to | Oil is out · Nothing is left"], "it is one of the rest, once");
  });

  describe("what the person chose in the meantime", () => {
    const assign = (farm, title) => addTask(server, worker, farm, { title, kind: "general", due_on: "2026-12-17", assigned_to: owner });

    test("a subject that was turned off is heard no more, also when it is turned on again", async () => {
      for (const minuteRan of [true, false]) {
        const { farm, begins, tick, prefer, messages, toldWords } = await aFarm({ quiet });
        await begins();
        await assign(farm, "Check the gate");
        await tick(at("05:30"));
        assert.deepEqual(await toldWords(owner), ["normal assigned given"]);
        await prefer(owner, { tasks: false });
        if (minuteRan) await tick(at("06:00"));
        await assign(farm, "Check the fence");
        await tick(at("06:10"));
        assert.deepEqual(await messages(at("08:00"), owner), []);
        assert.deepEqual(await toldWords(owner), ["normal assigned given, over"]);
        await prefer(owner, { tasks: true });
        await tick(at("09:00"));
        assert.deepEqual(await messages(at("09:00"), owner), [], "what was given before is old news");
        await assign(farm, "Check the well");
        await tick(at("09:01"));
        assert.deepEqual(await messages(at("09:01"), owner), ["owner: For you: Check the well | From Moussa · Due Dec 17"]);
      }
      // Off and on again before the end of the night.
      const { farm, begins, tick, prefer, messages, deliveries } = await aFarm({ quiet });
      await begins();
      await assign(farm, "Check the gate");
      await tick(at("05:30"));
      assert.equal((await deliveries("status = 'queued'")).length, 1);
      await prefer(owner, { tasks: false });
      await tick(at("06:00"));
      assert.deepEqual(await deliveries("status = 'queued'"), [], "it leaves the queue with the choice");
      await prefer(owner, { tasks: true });
      await tick(at("06:30"));
      assert.deepEqual(await messages(at("08:00"), owner), []);
    });

    test("a reminder of a task as well, and it is left to a phone that gives it by itself since", async () => {
      for (const turnedOff of [true, false]) {
        const { farm, begins, tick, prefer, messages, toldWords } = await aFarm({ quiet });
        const values = { title: "Meet the vet", kind: "general", due_on: day, due_at: "07:30", remind_before: 60, created_at: at("05:00", yesterday) };
        const task = await addTask(server, worker, farm, { ...values, assigned_to: owner });
        await begins();
        await tick(at("06:30"));
        assert.ok((await toldWords(owner)).includes("normal reminder sent"));
        if (turnedOff) await prefer(owner, { tasks: false });
        else await server.query("update public.push_tokens set own_reminders = $2 where user_id = $1", [owner, [`reminder:${task}:${day}:07:30:60`]]);
        const said = await messages(at("08:00"), owner);
        assert.equal(
          said.some((message) => message.startsWith("owner: Meet the vet")),
          false,
          JSON.stringify(said),
        );
      }
    });

    test("the summary is without what they want to hear no more, and there is none when that was all of it", async () => {
      const { farm, begins, tick, prefer, messages } = await aFarm({ quiet });
      await addUpkeep(server, owner, farm, { name: "Shelter A", every_days: 14, first_due_on: day });
      await addTask(server, owner, farm, { title: "Shear", kind: "general", due_on: day });
      await begins();
      await tick(at("07:00"));
      await prefer(owner, { cleaning: false });
      assert.deepEqual(await messages(at("08:00"), owner), ["owner: 1 thing to see to | Shear · Due today"]);

      const other = await aFarm({ quiet });
      await addUpkeep(server, owner, other.farm, { name: "Shelter A", every_days: 14, first_due_on: day });
      await other.begins();
      await other.tick(at("07:00"));
      await other.prefer(owner, { cleaning: false });
      await other.tick(at("08:00"));
      assert.deepEqual(await other.messages(at("08:00"), owner), []);
    });

    test("everything turned off and on again: what waited is not sent any more, and the next summary comes", async () => {
      const { farm, begins, tick, prefer, messages } = await aFarm({ quiet });
      await assign(farm, "Check the gate");
      await begins();
      await tick(at("05:30"));
      await prefer(owner, { enabled: false });
      await tick(at("06:00"));
      await prefer(owner, { enabled: true });
      await tick(at("06:10"));
      assert.deepEqual(await messages(at("08:00"), owner), []);
      for (const morning of [day, dayFrom(1), dayFrom(2)]) await tick(at("07:00", morning));
      assert.deepEqual(await messages(at("08:00", "2026-12-17"), owner), ["owner: 1 thing to see to | Check the gate · Due today"]);
    });

    test("nothing at once any more: what is urgent goes with the summary, and is not told by itself", async () => {
      const { farm, begins, tick, prefer, messages } = await aFarm({ quiet: { ...quiet, urgent_anytime: false } });
      const ewe = await addSheep(server, owner, farm, { tag_number: "E-1" });
      await begins();
      await addHealthRecord(server, worker, farm, ewe, { kind: "treatment", title: "Bloat", recorded_on: yesterday, emergency: "open" });
      await tick(at("22:00", yesterday));
      await prefer(owner, { urgent: false });
      await tick(at("22:10", yesterday));
      await tick(at("07:00"));
      assert.deepEqual(await messages(at("08:00"), owner), ["owner: 1 thing to see to | Emergency: #E-1 · Bloat"]);
    });

    test("other quiet hours count at once: longer, shorter, or none", async () => {
      const waits = async (change, moments) => {
        const { farm, begins, tick, prefer, messages } = await aFarm({ quiet: { ...quiet, morning: false } });
        await begins();
        await assign(farm, "Check the gate");
        await tick(at("05:30"));
        await prefer(owner, change);
        await tick(at("05:40"));
        const went = [];
        for (const moment of moments) {
          await tick(at(moment));
          if ((await messages(at(moment), owner)).length > 0) went.push(moment);
        }
        return went;
      };
      const moments = ["05:41", "06:30", "08:00", "09:30", "12:00"];
      assert.deepEqual(await waits({ quiet_until: "09:30" }, moments), ["09:30"]);
      assert.deepEqual(await waits({ quiet_until: "06:30" }, moments), ["06:30"]);
      assert.deepEqual(await waits({ quiet_from: null, quiet_until: null }, moments), ["05:41"]);
      assert.deepEqual(await waits({ keep_days: 30 }, moments), ["08:00"], "as before");
      // Chosen in the very minute in which it would go.
      const { farm, begins, tick, prefer, messages } = await aFarm({ quiet: { ...quiet, morning: false } });
      await begins();
      await assign(farm, "Check the gate");
      await tick(at("05:30"));
      await prefer(owner, { quiet_until: "10:00" });
      assert.deepEqual(await messages(at("08:00"), owner), []);
      assert.deepEqual(await messages(at("10:00"), owner), ["owner: For you: Check the gate | From Moussa · Due Dec 17"]);
    });

    test("a try that failed is made again after the quiet hours, not in them", async () => {
      const { farm, begins, tick, claim, settle, messages } = await aFarm({ quiet: { ...quiet, morning: false } });
      await begins();
      await assign(farm, "Check the gate");
      await tick(at("20:59", yesterday));
      const [job] = await claim(at("20:59", yesterday));
      await settle([{ delivery: job.delivery, error: "expo 503", retry: true }], at("20:59", yesterday));
      assert.deepEqual(await messages(at("21:05", yesterday), owner), []);
      assert.deepEqual(await messages(at("08:00"), owner), ["owner: For you: Check the gate | From Moussa · Due Dec 17"]);
    });

    test("a task that was given to somebody else, put off or done, and somebody who left", async () => {
      for (const [what, said] of [
        ["given to somebody else", []],
        ["done", []],
        ["put off", ["owner: For you: Check the gate | From Moussa · Due Dec 20 at 3:00 PM"]],
      ]) {
        const { farm, begins, tick, change, messages, told } = await aFarm({ quiet: { ...quiet, morning: false } });
        await begins();
        const gate = await assign(farm, "Check the gate");
        await tick(at("05:30"));
        const changes = {
          "given to somebody else": { assigned_to: worker },
          done: { completed_at: at("06:00") },
          "put off": { due_on: "2026-12-20", due_at: "15:00" },
        };
        await change(worker, "farm_tasks", gate, changes[what]);
        assert.deepEqual(await messages(at("08:00"), owner), said, what);
        const days = (await told(owner, "resolved_at is null")).map((row) => row.day);
        assert.deepEqual(days, what === "put off" ? ["2026-12-20"] : [], "the bell has the same day");
      }
      const { farm, begins, tick, messages, prefer } = await aFarm();
      await prefer(worker, { quiet_from: "21:00", quiet_until: "08:00", time_zone: "UTC", morning: false });
      await begins();
      await addTask(server, owner, farm, { title: "Check the gate", kind: "general", due_on: "2026-12-17", assigned_to: worker });
      await tick(at("05:30"));
      await removeMember(server, owner, farm, worker);
      assert.deepEqual(await messages(at("08:00")), []);
    });
  });

  describe("the hours the person chose in the meantime", () => {
    // The minutes of a day that matter here, with the run of each and what goes out after it.
    const minutes = ["06:00", "07:00", "07:11", "07:21", "07:30", "07:41", "08:00", "08:01", "08:31", "09:00", "09:31", "10:00", "12:00", "12:30"];
    const eveningMinutes = ["12:00", "20:30", "20:41", "20:51", "21:00", "21:30", "22:00", "22:01", "23:00", "23:30"];

    // Plays a day and gives the minutes in which something went to the owner's phones. `changes` are what they choose,
    // each after a minute, or between its run and the sending ("just before 08:00").
    async function plays(found, changes, { on = day, moments = minutes } = {}) {
      const { tick, prefer, messages, all, deliveries } = found;
      const went = [];
      for (const minute of moments) {
        await tick(at(minute, on));
        if (changes[`just before ${minute}`]) await prefer(owner, changes[`just before ${minute}`]);
        for (const message of await messages(at(minute, on), owner)) went.push(`${minute} ${message.replace("owner: ", "")}`);
        if (changes[minute]) await prefer(owner, changes[minute]);
      }
      assert.deepEqual(await all("select step, message from private.notification_failures"), []);
      // Nothing waits any more, and nothing that is over still stands in the queue.
      const waiting = (await deliveries("status in ('queued', 'sending')")).map((row) => row.notification_id);
      assert.deepEqual(await all("select item_key from public.notifications where id = any($1) and resolved_at is not null", [waiting]), []);
      return went;
    }
    const hours = (went) => went.map((message) => message.slice(0, 5));

    // Something to do that day and the next ones, and quiet hours over the morning or the evening.
    async function withATask(preferences) {
      const found = await aFarm({ quiet: preferences });
      await addTask(server, owner, found.farm, { title: "Shear", kind: "general", due_on: day });
      await found.begins();
      return found;
    }

    const off = { morning: false };
    const on = { morning: true };
    const to = (hour) => ({ morning_at: hour });
    const mornings = [
      // What is chosen and when, and the minutes in which the summary goes that day.
      ["nothing changes", {}, ["08:00"]],
      ["turned off", { "07:00": off }, []],
      ["turned off in the minute it would go", { "just before 08:00": off }, []],
      ["turned off and on again before anybody looked", { "just before 08:00": { ...off, ...on } }, ["08:00"]],
      ["turned off, and on again later", { "07:00": off, "07:11": on }, []],
      ["turned off, and on again at an hour that has passed", { "07:00": off, "07:11": { ...on, ...to("06:30") } }, []],
      ["turned off, and on again at an hour to come", { "07:00": off, "07:11": { ...on, ...to("09:00") } }, ["09:00"]],
      ["put to a later hour", { "07:00": to("09:00") }, ["09:00"]],
      ["put to a later hour in the minute it would go", { "just before 08:00": to("09:00") }, ["09:00"]],
      ["put to a later hour that is quiet too", { "07:00": to("07:30") }, ["08:00"]],
      ["put to a later hour that has passed in the minute it goes", { "just before 08:00": to("07:30") }, ["08:00"]],
      ["put to an hour that comes in the next minute", { "07:21": to("07:30") }, ["08:00"]],
      ["put to the minute it goes anyway", { "just before 08:00": to("08:00") }, ["08:00"]],
      ["put to that minute a while before", { "07:41": to("08:00") }, ["08:00"]],
      ["put to an earlier hour", { "07:00": to("06:00") }, ["08:00"]],
      ["put to an earlier hour in the minute it goes", { "just before 08:00": to("05:00") }, ["08:00"]],
      ["put later twice", { "07:00": to("09:00"), "07:11": to("10:00") }, ["10:00"]],
      ["put later, and back again", { "07:00": to("09:00"), "07:11": to("07:00") }, ["08:00"]],
      ["put later, and to an hour before the first one", { "07:00": to("09:00"), "07:11": to("05:00") }, ["08:00"]],
      ["put later, and back again once the quiet hours are over", { "07:00": to("09:00"), "08:01": to("07:00") }, ["08:31"]],
      ["put to the afternoon, and back again hours after it would have gone", { "07:00": to("13:00"), "12:00": to("07:00") }, []],
      ["put later, heard, and back again", { "07:00": to("09:00"), "09:00": to("07:00") }, ["09:00"]],
      ["put later, turned off, and all of it taken back", { "07:00": to("09:00"), "07:11": off, "07:21": { ...on, ...to("07:00") } }, []],
      [
        "put later, everything turned off, and all of it taken back",
        { "07:00": to("09:00"), "07:11": { enabled: false }, "07:21": { enabled: true, ...to("07:00") } },
        [],
      ],
      ["put later and turned off before that hour", { "07:00": to("09:00"), "08:01": off }, []],
      ["turned off, and on again at an hour between the two", { "07:00": off, "07:21": { ...on, ...to("07:11") } }, []],
      ["turned off with a later hour, and on again at one that has passed", { "07:00": { ...off, ...to("09:00") }, "07:11": { ...on, ...to("07:05") } }, []],
      // Whoever has had it gets another one only for an hour that is to come as they choose it.
      ["heard, and put to an hour that has passed", { "08:00": to("07:30") }, ["08:00"]],
      ["heard, and put to the hour it is", { "08:00": to("08:00") }, ["08:00"]],
      ["heard, and put to an hour to come", { "08:00": to("09:00") }, ["08:00", "09:00"]],
      ["heard, and put to an hour that comes in the next minute", { "08:01": to("08:31") }, ["08:00", "09:00"]],
      ["heard, put to an hour to come, and to one that has passed", { "08:00": to("09:00"), "08:01": to("07:30") }, ["08:00"]],
    ];
    for (const [name, changes, expected] of mornings) {
      test(`a summary of the morning that waits: ${name}`, async () => {
        const found = await withATask({ morning_at: "07:00" });
        const went = await plays(found, changes);
        assert.deepEqual(hours(went), expected);
        assert.ok(went.every((message) => message.endsWith("1 thing to see to | Shear · Due today")));
        // The day after it comes as it is chosen by then, once.
        const last = Object.values(changes).reduce((all, change) => ({ ...all, ...change }), { morning: true, morning_at: "07:00" });
        const next = last.morning ? [last.morning_at < "08:00" ? "08:00" : last.morning_at] : [];
        assert.deepEqual(hours(await plays(found, {}, { on: dayFrom(1) })), next);
      });
    }

    test("the first summary of a day comes as it always did, also for an hour that has just passed", async () => {
      const found = await withATask({ morning: false, morning_at: "07:00" });
      // The run after the choice sees that its hour has come, and the one after that tells it.
      assert.deepEqual(hours(await plays(found, { "08:01": { ...on, ...to("08:00") } })), ["09:00"]);
      // The run of the minute stood still over the hour, and its person chose something else meanwhile.
      const still = await withATask({ quiet_from: null, quiet_until: null, morning_at: "07:00" });
      await still.tick(at("06:59"));
      await still.claim(at("07:10"));
      await still.prefer(owner, { cleaning: false });
      assert.deepEqual(hours(await plays(still, {}, { moments: ["07:20", "07:21"] })), ["07:21"]);
    });

    test("the hour of someone who never chose one is an hour like the others", async () => {
      for (const [changes, expected] of [
        [{}, ["08:00"]],
        [{ "07:00": off }, []],
        [{ "just before 08:00": off }, []],
        [{ "07:00": to("09:00") }, ["09:00"]],
        // The very hour it comes at anyway, but by name from then on.
        [{ "07:00": to("07:00") }, ["08:00"]],
      ]) {
        const found = await withATask({});
        assert.deepEqual(hours(await plays(found, changes)), expected, JSON.stringify(changes));
      }
    });

    test("a summary of the evening that waits: turned off, put to another hour, and as it was", async () => {
      const at2030 = { quiet_from: "20:00", quiet_until: "22:00", evening_at: "20:30", morning: false };
      const hour = (evening_at) => ({ evening_at });
      for (const [changes, expected] of [
        [{}, ["22:00"]],
        [{ "20:30": hour(null) }, []],
        [{ "just before 22:00": hour(null) }, []],
        [{ "20:30": hour(null), "20:41": hour("20:30") }, []],
        [{ "20:30": hour("23:00") }, ["23:00"]],
        [{ "just before 22:00": hour("23:00") }, ["23:00"]],
        [{ "20:30": hour("21:00") }, ["22:00"]],
        [{ "20:30": hour("18:00") }, ["22:00"]],
        [{ "20:30": hour("23:00"), "20:41": hour("20:30") }, ["22:00"]],
        [{ "20:30": hour("23:00"), "20:41": hour(null), "20:51": hour("20:30") }, []],
        [{ "22:00": hour("21:00") }, ["22:00"]],
        [{ "22:00": hour("23:00") }, ["22:00", "23:00"]],
      ]) {
        const found = await aFarm({ quiet: at2030 });
        await addTask(server, owner, found.farm, { title: "Shear", kind: "general", due_on: dayFrom(1) });
        await found.begins();
        const went = await plays(found, changes, { moments: eveningMinutes });
        assert.deepEqual(hours(went), expected, JSON.stringify(changes));
        assert.ok(went.every((message) => message.endsWith("1 thing for tomorrow | Shear · Due tomorrow")));
      }
      // In Auckland the hour that nobody chose is in the evening, half an hour before this one: nothing is told at it instead.
      const found = await aFarm({ quiet: { ...at2030, time_zone: "Pacific/Auckland" } });
      await addTask(server, owner, found.farm, { title: "Shear", kind: "general", due_on: dayFrom(1) });
      await found.begins();
      const moments = ["06:00", "07:00", "07:30", "07:41", "08:00", "09:00", "09:01", "10:00"];
      assert.deepEqual(await plays(found, { "07:30": hour("23:00"), "09:00": hour(null) }, { moments }), []);
    });

    test("an evening that waits over the night: what is chosen after midnight counts, and its day is said once", async () => {
      const night = { quiet_from: "20:00", quiet_until: "08:00", evening_at: "20:30", morning: false };
      for (const [change, expected] of [
        [null, ["08:00"]],
        [{ evening_at: null }, []],
        [{ evening_at: "21:00" }, ["08:00"]],
        // The morning says it from now on: at its hour that is still to come, and not where that has passed without it.
        [{ morning: true, morning_at: "09:00" }, ["09:00"]],
        [{ morning: true, morning_at: "05:00" }, ["08:00"]],
        [{ morning: true, evening_at: null, morning_at: "09:00" }, ["09:00"]],
      ]) {
        for (const looked of [true, false]) {
          const found = await aFarm({ quiet: night });
          await addTask(server, owner, found.farm, { title: "Shear", kind: "general", due_on: dayFrom(1) });
          await found.begins();
          assert.deepEqual(await plays(found, {}, { moments: eveningMinutes }), []);
          const changes = change ? { [looked ? "07:11" : "just before 08:00"]: change } : {};
          const went = await plays(found, changes, { on: dayFrom(1) });
          assert.deepEqual(hours(went), expected, JSON.stringify([change, looked]));
          assert.ok(went.every((message) => message.endsWith("1 thing to see to | Shear · Due today")));
        }
      }
    });

    test("an evening and the morning after it that wait for the same end of the night: the day is said once", async () => {
      const both = { quiet_from: "20:00", quiet_until: "09:30", evening_at: "20:30", morning_at: "07:00" };
      for (const [changes, expected] of [
        [{}, ["09:31"]],
        // Without the morning, the evening says what is for that day.
        [{ "07:00": off }, ["09:31"]],
        [{ "07:00": { evening_at: null } }, ["09:31"]],
        [{ "07:00": { ...off, evening_at: null } }, []],
        // The morning comes later. That it is left to it stays so.
        [{ "07:00": to("10:00") }, ["10:00"]],
      ]) {
        const found = await aFarm({ quiet: both });
        await addTask(server, owner, found.farm, { title: "Shear", kind: "general", due_on: dayFrom(1) });
        await found.begins();
        assert.deepEqual(await plays(found, {}, { moments: eveningMinutes }), []);
        const went = await plays(found, changes, { on: dayFrom(1) });
        assert.deepEqual(hours(went), expected, JSON.stringify(changes));
        assert.ok(went.every((message) => message.endsWith("1 thing to see to | Shear · Due today")));
      }
    });

    test("where the person is: hours of their clock, and a journey while it waits", async () => {
      // 07:30 in Paris is 06:30 by the universal clock, and 10:00 is 09:00.
      const paris = { morning_at: "07:30", quiet_from: "21:00", quiet_until: "09:00", time_zone: "Europe/Paris" };
      const around = ["06:00", "06:30", "07:00", "07:11", "08:00", "08:01", "09:00", "12:00", "13:00", "13:01"];
      for (const [changes, expected] of [
        [{}, ["08:00"]],
        [{ "06:30": off }, []],
        [{ "06:30": to("10:00") }, ["09:00"]],
        [{ "06:30": to("08:30") }, ["08:00"]],
        // To New York, six hours behind: there 07:30 and the end of the quiet hours are still to come.
        [{ "07:00": { time_zone: "America/New_York", quiet_until: "08:00" } }, ["13:00"]],
      ]) {
        const found = await withATask(paris);
        assert.deepEqual(hours(await plays(found, changes, { moments: around })), expected, JSON.stringify(changes));
      }
      // The usual hour is one of the universal clock: two in the morning over there, in the night until six.
      const newYork = { quiet_from: "21:00", quiet_until: "06:00", time_zone: "America/New_York" };
      for (const [changes, expected] of [
        [{}, ["11:00"]],
        [{ "07:00": off }, []],
        [{ "07:00": to("02:00") }, ["11:00"]],
        [{ "07:00": to("07:00") }, ["12:00"]],
      ]) {
        const found = await withATask(newYork);
        const moments = ["06:00", "07:00", "07:11", "10:00", "11:00", "11:01", "12:00", "13:00"];
        assert.deepEqual(hours(await plays(found, changes, { moments })), expected, JSON.stringify(changes));
      }
    });

    test("a try that failed, or that nobody answered for, is not made again for an hour that is no more", async () => {
      const moments = ["07:00", "07:03", "07:04", "07:30", "09:00", "09:03", "09:30"];
      for (const answer of ["failed", "none"]) {
        for (const [change, expected] of [
          [null, ["07:03"]],
          [off, []],
          [to("09:00"), ["09:00"]],
          [to("06:00"), ["07:03"]],
        ]) {
          const found = await withATask({ quiet_from: null, quiet_until: null });
          await found.tick(at("07:00"));
          const [job] = await found.claim(at("07:00"));
          assert.equal(job.item_key, `summary:morning:${day}:usual`);
          if (answer === "failed") await found.settle([{ delivery: job.delivery, error: "expo 503", retry: true }], at("07:00"));
          if (change) await found.prefer(owner, change);
          const went = await plays(found, {}, { moments: moments.slice(1) });
          assert.deepEqual(hours(went), expected, JSON.stringify([answer, change]));
          assert.deepEqual(await found.deliveries("status in ('queued', 'sending')"), []);
        }
      }
    });

    test("of two phones of which one has heard it, the other is not told of an hour that is no more", async () => {
      for (const [change, expected] of [
        [null, { "07:03": ["tablet"] }],
        [off, {}],
        [to("09:00"), { "09:00": ["phone", "tablet"] }],
        [to("06:00"), { "07:03": ["tablet"] }],
      ]) {
        const found = await withATask({ quiet_from: null, quiet_until: null });
        const { tick, claim, settle, prefer, deliveries } = found;
        await found.phone(owner, { device: "tablet" });
        await server.query("delete from public.push_tokens where user_id = $1", [worker]);
        await tick(at("07:00"));
        const jobs = await claim(at("07:00"));
        assert.equal(jobs.length, 2);
        const isTablet = (job) => job.token.endsWith("tablet");
        await settle(
          jobs.map((job) => (isTablet(job) ? { delivery: job.delivery, error: "expo 503", retry: true } : { delivery: job.delivery, ticket: "heard" })),
          at("07:00"),
        );
        if (change) await prefer(owner, change);
        const went = {};
        for (const minute of ["07:03", "07:30", "09:00", "09:03"]) {
          await tick(at(minute));
          const later = await claim(at(minute));
          await settle(
            later.map((job) => ({ delivery: job.delivery, ticket: `ticket-${job.delivery}` })),
            at(minute),
          );
          if (later.length > 0) went[minute] = later.map((job) => (isTablet(job) ? "tablet" : "phone")).sort();
        }
        assert.deepEqual(went, expected, JSON.stringify(change));
        assert.deepEqual(await deliveries("status in ('queued', 'sending')"), []);
      }
    });

    // The two phones of the owner, without quiet hours. `goes` runs a minute, says whom something is handed to, and how that
    // ends for each of them: it is heard, it fails and is tried again, or nobody answers for it.
    async function withTwoPhones() {
      const found = await withATask({ quiet_from: null, quiet_until: null, morning_at: "07:00" });
      const { tick, claim, settle } = found;
      await found.phone(owner, { device: "tablet" });
      await server.query("delete from public.push_tokens where user_id = $1", [worker]);
      const nameOf = (job) => (job.token.endsWith("tablet") ? "tablet" : "phone");
      const goes = async (minute, ends = {}) => {
        await tick(at(minute));
        const jobs = await claim(at(minute));
        const answered = jobs.filter((job) => ends[nameOf(job)] !== "no answer");
        const failed = { error: "expo 503", retry: true };
        await settle(
          answered.map((job) => ({ delivery: job.delivery, ...(ends[nameOf(job)] === "failed" ? failed : { ticket: `ticket-${job.delivery}` }) })),
          at(minute),
        );
        return jobs.map((job) => `${nameOf(job)} ${job.kind}`).sort();
      };
      const stands = async (kind = "summary") => (await found.told(owner, `kind = '${kind}'`)).map((row) => row.resolved_at === null);
      const goNowhere = async (...moments) => {
        for (const minute of moments) assert.deepEqual(await goes(minute), [], minute);
      };
      return { ...found, goes, goNowhere, stands };
    }

    test("what somebody has heard, or may be hearing, is not told again when the hour goes back and forth", async () => {
      for (const [ends, choices, expected] of [
        [{ phone: "heard", tablet: "failed" }, ["09:00", "07:00"], {}],
        [{ phone: "heard", tablet: "no answer" }, ["09:00", "07:00"], {}],
        [{ phone: "heard", tablet: "no answer" }, [null], {}],
        [{ phone: "failed", tablet: "no answer" }, [null], {}],
        // Nobody has heard it: it is still to be told.
        [{ phone: "no answer", tablet: "no answer" }, ["09:00", "07:00"], { "07:06": ["phone summary", "tablet summary"] }],
        [{ phone: "no answer", tablet: "no answer" }, ["09:00"], { "09:00": ["phone summary", "tablet summary"] }],
      ]) {
        const { goes, stands, prefer } = await withTwoPhones();
        assert.deepEqual(await goes("07:00", ends), ["phone summary", "tablet summary"]);
        const went = {};
        for (const [index, minute] of ["07:05", "07:06", "07:30", "09:00", "09:01"].entries()) {
          const choice = choices[index];
          if (choice !== undefined) await prefer(owner, choice === null ? off : to(choice));
          const now = await goes(minute);
          if (now.length > 0) went[minute] = now;
          // What was heard stays behind the bell as it is, and what nobody had is over.
          if (index === 0) assert.deepEqual(await stands(), [ends.phone === "heard"], JSON.stringify([ends, choices]));
        }
        assert.deepEqual(went, expected, JSON.stringify([ends, choices]));
      }

      // Handed over a moment ago, and the answer comes after two more choices.
      const { tick, claim, settle, prefer, goNowhere, stands } = await withTwoPhones();
      await tick(at("07:00"));
      const jobs = await claim(at("07:00"));
      await prefer(owner, to("09:00"));
      await tick(at("07:01"));
      await prefer(owner, to("07:00"));
      await tick(at("07:02"));
      await settle(
        jobs.map((job) => ({ delivery: job.delivery, ticket: `ticket-${job.delivery}` })),
        at("07:02"),
      );
      await goNowhere("07:03", "07:30", "09:00");
      assert.deepEqual(await stands(), [true]);
    });

    test("of two summaries of a day, the one of the hour that stands counts, where somebody has it", async () => {
      // Quiet until half past nine: that of seven waits, and so does that of nine.
      const longer = { morning_at: "07:00", quiet_until: "09:30" };
      // The first one was turned off before anybody had it. It does not hold back the second.
      const turnedOff = { "07:00": off, "07:11": { ...on, ...to("09:00") }, "09:00": to("07:00") };
      assert.deepEqual(hours(await plays(await withATask(longer), turnedOff)), ["09:31"]);
      assert.deepEqual(hours(await plays(await withATask(longer), { "07:00": to("09:00"), "09:00": to("07:00") })), ["09:31"]);
      // The first one was read behind the bell before it went, and the quiet hours of that day became longer.
      const read = await withATask({ morning_at: "07:00" });
      assert.deepEqual(await plays(read, {}, { moments: ["07:00"] }), []);
      await server.query("update public.notifications set read_at = $1 where kind = 'summary' and user_id = $2", [at("07:01"), owner]);
      const readAlready = { "08:01": { ...to("09:00"), quiet_until: "09:30" }, "09:00": to("07:00") };
      assert.deepEqual(await plays(read, readAlready, { moments: minutes.slice(2) }), []);
      // One phone has heard both, and the other one neither.
      const { goes, goNowhere, prefer } = await withTwoPhones();
      await goes("07:00", { tablet: "failed" });
      await prefer(owner, to("09:00"));
      await goNowhere("07:01");
      assert.deepEqual(await goes("09:00", { tablet: "failed" }), ["phone summary", "tablet summary"]);
      await prefer(owner, to("07:00"));
      await goNowhere("09:01", "09:30");
      // And where the first one never arrived anywhere, the second one goes.
      const lost = await withTwoPhones();
      await lost.goes("07:00", { phone: "failed", tablet: "failed" });
      await server.query("update private.notification_deliveries set status = 'failed'");
      await lost.prefer(owner, to("09:00"));
      await lost.goNowhere("07:01");
      await lost.goes("09:00", { phone: "failed", tablet: "failed" });
      await lost.prefer(owner, to("07:00"));
      assert.deepEqual(await lost.goes("09:03"), ["phone summary", "tablet summary"]);
    });

    test("what was called off is not told again, whatever asks for its moment once more", async () => {
      const found = await withATask({ morning_at: "07:00" });
      assert.deepEqual(await plays(found, { "07:00": off, "07:11": on }), []);
      // As if the run of the minute had not looked at this person since the hour before.
      await found.startFrom(at("06:00"));
      assert.deepEqual(await plays(found, {}, { moments: ["08:31", "09:00", "10:00"] }), []);
    });

    test("what is urgent and was only said in a summary that goes nowhere is said by itself", async () => {
      // A lambing that nobody noted for four days is urgent from that morning on. This person wants nothing in their quiet hours.
      const lambing = async (preferences) => {
        const found = await aFarm({ quiet: { morning_at: "07:00", urgent_anytime: false, ...preferences } });
        const ewe = await addSheep(server, owner, found.farm, { tag_number: "E-7" });
        await addMating(server, owner, found.farm, ewe, { expected_lambing_on: dayFrom(-4) });
        await found.begins();
        // That was said on the evening before, when the day was not that late.
        await server.query("delete from public.notifications");
        return found;
      };
      for (const [changes, expected] of [
        [{}, ["08:00 1 thing to see to"]],
        [{ "07:00": off }, ["08:00 Possible lambing: #E-7"]],
        [{ "just before 08:00": off }, ["08:00 Possible lambing: #E-7"]],
        [{ "07:00": to("09:00") }, ["08:00 Possible lambing: #E-7", "09:00 1 thing to see to"]],
        [{ "07:00": to("06:00") }, ["08:00 1 thing to see to"]],
      ]) {
        const went = await plays(await lambing(), changes);
        assert.deepEqual(
          went.map((message) => message.split(" | ")[0]),
          expected,
          JSON.stringify(changes),
        );
      }
      // It was told once by then, and not twice.
      await plays(await lambing(), { "07:00": off });
      const timesTold = "select a.told from private.notification_alerts a join public.notifications n on n.id = a.notification_id where n.user_id = $1";
      assert.deepEqual((await server.query(timesTold, [owner])).rows, [{ told: 1 }]);
      // Who lets urgent things through is told at once. When that failed, turning the summary off leaves the lambing to be told.
      const heard = await plays(await lambing({ urgent_anytime: true }), { "07:00": off });
      assert.deepEqual(hours(heard), ["07:00"]);

      // What was said by itself before is only a line of the summary that is turned off.
      const sick = await withATask({ morning_at: "07:00" });
      const ewe = await addSheep(server, owner, sick.farm, { tag_number: "E-9" });
      await addHealthRecord(server, worker, sick.farm, ewe, { kind: "treatment", title: "Bloat", recorded_on: day, emergency: "open" });
      assert.deepEqual(await plays(sick, { "07:00": off }), ["06:00 Emergency: #E-9 | Bloat"]);
    });

    test("what else comes with the morning follows its hour: a task without one, and the money of the month", async () => {
      const meeting = { title: "Meet the vet", kind: "general", due_on: day, remind_before: 0, created_at: at("05:00", yesterday), assigned_to: owner };
      const reminded = async (change, values = {}) => {
        const found = await aFarm({ quiet: { morning_at: "07:00" } });
        await addTask(server, worker, found.farm, { ...meeting, ...values });
        await found.begins();
        // The word that it was given to them has gone by then, and there is no summary.
        await found.prefer(owner, { task_days: 0 });
        await server.query("delete from public.notifications");
        const went = await plays(found, change ? { "07:00": change } : {});
        return went.filter((message) => message.includes("Meet the vet | ") || message.includes("Reminder")).map((message) => message.slice(0, 5));
      };
      assert.deepEqual(await reminded(null), ["08:00"]);
      assert.deepEqual(await reminded(to("09:00")), ["09:00"]);
      assert.deepEqual(await reminded(to("06:00")), ["08:00"]);
      // Turned off is the summary alone: whoever asked to be reminded of a task is.
      assert.deepEqual(await reminded(off), ["08:00"]);
      // A day before the task, at the hour of the morning.
      const dayBefore = { due_on: dayFrom(1), remind_before: 1440 };
      assert.deepEqual(await reminded(null, dayBefore), ["08:00"]);
      assert.deepEqual(await reminded(to("09:00"), dayBefore), ["09:00"]);
      assert.deepEqual(await reminded(to("06:00"), dayBefore), ["08:00"]);
      // A task with an hour of its own is not of the morning.
      assert.deepEqual(await reminded(to("09:00"), { due_at: "07:30", remind_before: 30 }), ["08:00"]);

      // One phone has it: the other one is reminded as well, whatever the hour is by then. Nobody is a second time.
      const two = await withTwoPhones();
      await addTask(server, worker, two.farm, meeting);
      await two.prefer(owner, { task_days: 0, morning: false });
      await two.goes("06:59");
      assert.deepEqual(await two.goes("07:00", { tablet: "failed" }), ["phone reminder", "tablet reminder"]);
      await two.prefer(owner, to("09:00"));
      assert.deepEqual(await two.goes("07:03"), ["tablet reminder"]);
      await two.goNowhere("07:04", "09:00", "09:01");

      // The summary was heard, and the reminder was not: only the reminder comes for the hours that are chosen then.
      const one = await withTwoPhones();
      await addTask(server, worker, one.farm, meeting);
      await one.goes("06:59");
      assert.deepEqual(await one.goes("07:00", { tablet: "no answer", phone: "no answer" }), [
        "phone reminder",
        "phone summary",
        "tablet reminder",
        "tablet summary",
      ]);
      const heard =
        "update private.notification_deliveries d set status = 'accepted' from public.notifications n where n.id = d.notification_id and n.kind = 'summary'";
      await server.query(heard);
      await one.prefer(owner, to("09:00"));
      await one.goNowhere("07:05");
      await one.prefer(owner, to("06:30"));
      assert.deepEqual([...(await one.goes("07:06")), ...(await one.goes("07:07"))], ["phone reminder", "tablet reminder"]);
      await one.goNowhere("07:08", "09:00");

      for (const [change, expected] of [
        [null, ["08:00"]],
        [to("09:00"), ["09:00"]],
        [to("06:00"), ["08:00"]],
      ]) {
        const found = await aFarm({ quiet: { morning_at: "07:00", money: true, money_monthly: true } });
        await found.startFrom(at("08:00", "2026-12-31"));
        await found.tick(at("08:01", "2026-12-31"));
        const went = await plays(found, change ? { "07:00": change } : {}, { on: "2027-01-01" });
        assert.deepEqual(hours(went), expected, JSON.stringify(change));
      }
    });

    test("with other quiet hours and other subjects chosen at the same time, all of it counts", async () => {
      const found = await withATask({ morning_at: "07:00" });
      await addUpkeep(server, owner, found.farm, { name: "Shelter A", every_days: 14, first_due_on: day });
      const change = { morning_at: "09:00", quiet_until: "09:30", cleaning: false };
      assert.deepEqual(await plays(found, { "07:00": change }), ["09:31 1 thing to see to | Shear · Due today"]);

      // No quiet hours any more: what waits for the hour that stands goes at once, and what waits for another one does not.
      const none = { quiet_from: null, quiet_until: null };
      assert.deepEqual(hours(await plays(await withATask({ morning_at: "07:00" }), { "07:00": none })), ["07:11"]);
      assert.deepEqual(hours(await plays(await withATask({ morning_at: "07:00" }), { "07:00": { ...none, ...to("09:00") } })), ["09:00"]);
    });

    // Rules instead of examples: whatever somebody chooses and whenever, whatever fails, on one phone or two.
    test("on days on which everything is chosen at random, only what is wanted goes, at its hour, and once", async () => {
      const clock = (minute) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
      for (let seed = 1; seed <= 24; seed += 1) {
        let state = seed * 40503;
        const next = () => {
          state = (Math.imul(state ^ (state >>> 15), 2246822519) + 0x6d2b79f5) | 0;
          state ^= state >>> 13;
          return ((state >>> 0) % 65536) / 65536;
        };
        const pick = (list) => list[Math.floor(next() * list.length)];
        const [from, until] = pick([
          ["21:00", "08:00"],
          ["06:30", "08:00"],
          ["20:00", "09:30"],
          [null, null],
        ]);
        let mine = { morning: next() < 0.8, morning_at: pick([null, "07:00"]), evening_at: pick([null, "18:00", "20:30"]) };
        const found = await aFarm({ quiet: { quiet_from: from, quiet_until: until, ...mine } });
        const { farm, tick, claim, settle, prefer, all } = found;
        if (next() < 0.5) await found.phone(owner, { device: "tablet" });
        for (const due of [day, dayFrom(1)]) await addTask(server, owner, farm, { title: "Shear", kind: "general", due_on: due });
        await found.begins();

        const story = [JSON.stringify([seed, from, until, mine])];
        // The hours that were still to come when they were chosen last, and what each phone has heard.
        const awaited = { morning: mine.morning ? (mine.morning_at ?? "07:00") : null, evening: mine.evening_at };
        const heard = [];
        // Whether a phone that has heard of a day can hear of it again: only at an hour that was to come as it was chosen.
        const isToCome = { morning: true, evening: true };
        const chooses = async (minute) => {
          const morning_at = pick(["05:30", "07:00", "07:30", "09:00", "10:30", "13:00"]);
          const evening_at = pick(["17:00", "18:00", "20:30", "21:30"]);
          const change = pick([{ morning: !mine.morning }, { morning_at }, { morning: true, morning_at }, { evening_at }, { evening_at: null }]);
          mine = { ...mine, ...change };
          story.push(`${clock(minute)} ${JSON.stringify(change)}`);
          await prefer(owner, change, farm, at(clock(minute)));
          for (const [slot, hour] of [
            ["morning", mine.morning ? (mine.morning_at ?? "07:00") : null],
            ["evening", mine.evening_at],
          ]) {
            awaited[slot] = hour !== null && hour > clock(minute) ? hour : null;
            isToCome[slot] = awaited[slot] !== null;
          }
        };
        for (let minute = 5 * 60; minute < 24 * 60; minute += pick([1, 2, 7, 20, 45])) {
          const now = at(clock(minute));
          if (next() < 0.12) await chooses(minute);
          if (next() < 0.9) await tick(now);
          // In the very minute in which it goes.
          if (next() < 0.06) await chooses(minute);
          for (const job of (await claim(now)).filter(({ person }) => person === owner)) {
            const failed = next() < 0.2;
            await settle([{ delivery: job.delivery, ...(failed ? { error: "expo 503", retry: true } : { ticket: "heard" }) }], now);
            story.push(`${clock(minute)} ${job.token} ${job.item_key}${failed ? ", which fails" : ""}`);
            const [, slot] = job.item_key.split(":");
            const hour = slot === "evening" ? mine.evening_at : mine.morning ? (mine.morning_at ?? "07:00") : null;
            assert.notEqual(hour, null, `nobody wants it any more\n${story.join("\n")}`);
            assert.ok(hour <= clock(minute), `its hour is still to come\n${story.join("\n")}`);
            const hadOne = heard.some((one) => one.startsWith(`${slot} ${job.token}`));
            assert.ok(!hadOne || isToCome[slot], `a second one of that day\n${story.join("\n")}`);
            if (!failed) heard.push(`${slot} ${job.token} ${job.item_key}`);
          }
        }
        assert.equal(new Set(heard).size, heard.length, `heard twice\n${story.join("\n")}`);
        const over =
          "select n.item_key from private.notification_deliveries d join public.notifications n on n.id = d.notification_id where d.status in ('queued', 'sending') and n.resolved_at is not null";
        assert.deepEqual(await all(over), [], story.join("\n"));
        assert.deepEqual(await all("select step, message from private.notification_failures"), [], story.join("\n"));
        for (const [slot, latest] of [
          ["morning", "13:00"],
          ["evening", until === null ? "21:30" : "19:00"],
        ]) {
          const isDue = awaited[slot] !== null && awaited[slot] <= latest;
          assert.ok(!isDue || heard.some((one) => one.startsWith(slot)), `the ${slot} was not heard of\n${story.join("\n")}`);
        }
      }
    });

    test("chosen on a phone and brought by the sync: the phone, the farm and what goes out say the same", async () => {
      const found = await withATask({ morning_at: "07:00" });
      const { farm, tick, messages, all } = found;
      const queued = () =>
        all(
          "select n.item_key from private.notification_deliveries d join public.notifications n on n.id = d.notification_id where d.status = 'queued' and n.user_id = $1",
          [owner],
        );
      const database = await openPhone();
      const calls = { fetchPage: pagesFor(server, owner), sendChange: changesFor(server, owner) };
      const connect = async () => {
        assert.deepEqual(await syncAccount(database, calls, owner), { ok: true });
        assert.deepEqual(await countWaiting(database, owner), { waiting: 0, refused: 0 });
      };
      await connect();
      const chooses = (change) => choose(database, { farmId: farm, userId: owner, zone: "UTC" }, change);
      const isTold = async (hour) => {
        const phone = await readPreferences(database, farm, owner);
        const [person] = await all("select morning, morning_at from private.people_to_tell($1, $2)", [farm, owner]);
        assert.deepEqual([person.morning, person.morning_at], [phone.morning, phone.morningAt]);
        assert.equal(phone.morningAt, hour);
      };
      await tick(at("07:00"));
      assert.deepEqual(await queued(), [{ item_key: `summary:morning:${day}:07:00` }]);
      await chooses({ morningAt: "09:00" });
      // Until the phone has a connection the farm does not know: that is when it would still have gone at the old hour.
      await connect();
      await isTold("09:00");
      await tick(at("07:05"));
      assert.deepEqual(await queued(), [], "it left the queue with the choice");
      assert.deepEqual(await messages(at("08:00"), owner), []);
      await tick(at("09:00"));
      assert.deepEqual(await messages(at("09:00"), owner), ["owner: 1 thing to see to | Shear · Due today"]);
      await connect();
      const told = await database.all("select item_key, resolved_at is null as stands from notifications where kind = 'summary' order by created_at");
      assert.deepEqual(
        told.map(({ item_key, stands }) => [item_key.split(":").slice(0, 5).join(":"), stands]),
        [
          [`summary:morning:${day}:07:00`, 0],
          [`summary:morning:${day}:09:00`, 1],
        ],
      );
    });
  });

  describe("what a buyer still owes", () => {
    const money = { ...quiet, money: true, money_details: true };
    // The word on it in the bell of the owner, on the server and on a phone after a sync, and the money of the farm there.
    async function everywhere({ farm }) {
      const phone = await openPhone();
      assert.deepEqual(await syncAccount(phone, { fetchPage: pagesFor(server, owner), sendChange: changesFor(server, owner) }, owner), { ok: true });
      const inTheBell = (await readNotices(phone, farm, owner, null)).filter((notice) => notice.kind === "payment" && !notice.isOver);
      const debts = debtsOf((await readSales(phone, farm)).sales).map(({ owed, sales }) => [sales.map((sale) => sale.due).sort()[0], owed]);
      return { bell: inTheBell.map(({ day: on, stage, priority }) => [on, stage, priority]), debts };
    }

    test("a deadline that is moved, later or earlier, is the same in the money, in the bell and in what goes out", async () => {
      for (const [due, bell, words] of [
        ["2026-12-18", [["2026-12-18", "soon", "normal"]], "Due Dec 18"],
        ["2026-12-15", [["2026-12-15", "today", "normal"]], "Due today"],
        ["2026-12-13", [["2026-12-13", "late", "high"]], "Overdue since Dec 13"],
        ["2027-02-01", [], null],
      ]) {
        const found = await aFarm({ quiet: money });
        const { begins, tick, messages } = found;
        const { says } = await sold(found, { due: "2026-12-16" });
        await begins();
        await tick(at("07:00"));
        assert.deepEqual((await everywhere(found)).bell, [["2026-12-16", "soon", "normal"]]);
        await says({ due });
        const text = words && `owner: 1 thing to see to | Payment to receive: Ousmane · ${words}: 45,000\u00a0FCFA`;
        assert.deepEqual(await messages(at("08:00"), owner), text ? [text] : [], due);
        await tick(at("08:01"));
        assert.deepEqual(await everywhere(found), { bell, debts: [[due, 45000]] }, due);
      }
    });

    test("without a connection the bell goes by the money on that phone, and by what the farm would not take of it never", async () => {
      const found = await aFarm({ quiet: money });
      const { farm, begins, tick } = found;
      const { ram, terms } = await sold(found, { due: "2026-12-16" });
      await sold(found, { tag: "R-2", due: "2026-12-17", buyer: null, received: 60000 });
      await begins();
      await tick(at("07:00"));
      const phone = await openPhone();
      const calls = { fetchPage: pagesFor(server, owner), sendChange: changesFor(server, owner) };
      assert.deepEqual(await syncAccount(phone, calls, owner), { ok: true });
      const bell = async () => {
        const standing = standingOf(await readBoard(phone, farm, day), await readOwed(phone, farm, owner, day));
        return (await readNotices(phone, farm, owner, standing))
          .filter((notice) => notice.kind === "payment")
          .map(({ details, day: on, stage, priority, isOver }) => [details.buyer ?? details.tag, on, stage, priority, isOver])
          .sort();
      };
      const second = ["R-2", "2026-12-17", "soon", "normal", false];
      assert.deepEqual(await bell(), [["Ousmane", "2026-12-16", "soon", "normal", false], second]);
      // The owner corrects by when, as the form of the sale does.
      const corrects = async (due) => {
        const { saleId } = await readSheepProfile(phone, farm, ram);
        const said = { salePrice: 65000, terms: { received: 20000, buyer: "Ousmane", due }, expectedSaleId: saleId };
        assert.deepEqual(await recordLeaving(phone, farm, ram, { kind: "sold", day: "2026-12-01", ...said }), { ok: true });
      };
      await corrects("2026-12-18");
      assert.deepEqual(await bell(), [["Ousmane", "2026-12-18", "soon", "normal", false], second]);
      await corrects("2026-12-13");
      assert.deepEqual(await bell(), [["Ousmane", "2026-12-13", "late", "high", false], second]);
      const pays = { farmId: farm, userId: owner, shares: [{ id: randomUUID(), termsId: terms.id, amount: 45000 }], day, notes: null };
      assert.deepEqual(await recordPayment(phone, pays), { ok: true });
      const [first, other] = await bell();
      assert.deepEqual([first[0], first.at(-1), other], ["Ousmane", true, second], "paid: nothing is left to see to");
      // The farm refuses both: it is owed as before.
      for (const table of ["sheep_prices", "finance_entries"]) {
        await phone.run(`update ${table} set local_state = 'refused', local_error = '{"code":"conflict"}' where local_state = 'pending'`);
      }
      assert.deepEqual(await bell(), [["Ousmane", "2026-12-16", "soon", "normal", false], second]);
    });

    test("a part that is paid can change which day comes first", async () => {
      const found = await aFarm({ quiet: money });
      const { begins, tick, messages } = found;
      const first = await sold(found, { tag: "R-1", due: "2026-12-14" });
      await sold(found, { tag: "R-2", due: "2026-12-17", received: 35000 });
      await sold(found, { tag: "R-3", due: "2026-12-16", buyer: "Awa", received: 60000 });
      await begins();
      await tick(at("07:00"));
      assert.deepEqual((await everywhere(found)).bell.sort(), [
        ["2026-12-14", "late", "high"],
        ["2026-12-16", "soon", "normal"],
      ]);
      await first.pays(20000);
      assert.deepEqual(await messages(at("08:00"), owner), [
        "owner: 2 things to see to | Payment to receive: Ousmane · Overdue since Dec 14: 25,000\u00a0FCFA · Total outstanding: 55,000\u00a0FCFA | Payment to receive: Awa · Due tomorrow: 5,000\u00a0FCFA",
      ]);
      await first.pays(25000);
      await tick(at("09:00"));
      assert.deepEqual((await everywhere(found)).bell.sort(), [
        ["2026-12-16", "soon", "normal"],
        ["2026-12-17", "soon", "normal"],
      ]);
      await tick(at("07:00", dayFrom(1)));
      assert.deepEqual(await messages(at("08:00", dayFrom(1)), owner), [
        "owner: 2 things to see to | Payment to receive: Awa · Due today: 5,000\u00a0FCFA | Payment to receive: Ousmane · Due tomorrow: 30,000\u00a0FCFA",
      ]);
    });

    test("names and amounts are for an owner who asked for them, in each language, and are written down nowhere", async () => {
      for (const [language, details, words] of [
        ["en", true, "Payment to receive: Ousmane · Due today: 1,234,500\u00a0FCFA"],
        ["fr", true, "Paiement à recevoir : Ousmane · Paiement dû aujourd'hui : 1\u202f234\u202f500\u00a0FCFA"],
        ["en", false, "Payment due today · Open the app to see it"],
        ["fr", false, "Paiement dû aujourd'hui · Ouvrez l'appli pour le voir"],
      ]) {
        const found = await aFarm();
        const { begins, tick, claim, prefer, told } = found;
        await server.query("update public.push_tokens set language = $1", [language]);
        const { says } = await sold(found);
        await says({}, 1254500);
        // A worker who asks for the money hears nothing of it.
        for (const person of [owner, worker]) await prefer(person, { money: true, ...(details ? { money_details: true } : {}) });
        await begins();
        await tick(at("07:00"));
        const jobs = await claim(at("07:00"));
        assert.deepEqual(
          jobs.map((job) => job.person),
          [owner],
        );
        const message = messageOf(jobs[0], Date.parse(at("07:00")));
        assert.equal(message.body, words);
        // What the phone is given beside the words has neither.
        assert.equal(/Ousmane|1234500/.test(JSON.stringify(message.data)), false);
        if (!details) assert.equal(/1234500/.test(JSON.stringify(jobs)), false, "nor is it handed over where nobody asked");
        const [summary] = await told(owner, "kind = 'summary'");
        assert.equal(/1234500|1254500|owed|amounts/.test(JSON.stringify([summary.details, (await told(owner, "kind = 'payment'"))[0].details])), false);
        // By itself it says the same as in a summary.
        const line = JSON.parse(jobs[0].details).lines[0];
        const alone = say({ kind: "payment", stage: line.stage, day: line.day, details: line.details }, "", day, language, { shown: details, owed: line.owed });
        assert.equal(`${alone.title} · ${alone.text}`, words);
      }
    });

    test("the names and the amounts go the moment the owner takes that back, and with the whole subject", async () => {
      for (const [change, said] of [
        [{ money_details: false }, ["owner: 1 thing to see to | Payment due today · Open the app to see it"]],
        [{ money: false }, []],
      ]) {
        const found = await aFarm({ quiet: money });
        await sold(found);
        await found.begins();
        await found.tick(at("07:00"));
        await found.prefer(owner, change);
        assert.deepEqual(await found.messages(at("08:00"), owner), said);
      }
    });

    test("two debts of one buyer are one line, and a sale without a buyer is named by its animal", async () => {
      const found = await aFarm({ quiet: money });
      await sold(found, { tag: "R-1", buyer: "Ousmane" });
      await sold(found, { tag: "R-2", buyer: " ousmane ", received: 60000 });
      await sold(found, { tag: "R-3", buyer: null, received: 64000 });
      await found.begins();
      await found.tick(at("07:00"));
      const [message] = await found.messages(at("08:00"), owner);
      assert.ok(message.startsWith("owner: 2 things to see to | "), message);
      assert.deepEqual(message.split(" | ").slice(1).sort(), [
        "Payment to receive: #R-3 · Due today: 1,000\u00a0FCFA",
        "Payment to receive: Ousmane · Due today: 50,000\u00a0FCFA",
      ]);
    });
  });
});
