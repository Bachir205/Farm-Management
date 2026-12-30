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
import { syncAccount } from "../../lib/sync/sync.ts";
import { debtsOf, readSales, recordPayment } from "../farm/finance/finance-records.ts";
import { readSheepProfile, recordLeaving } from "../sheep/sheep-records.ts";
import { readBoard } from "../tasks/task-records.ts";
import { readNotices, readOwed, standingOf } from "./notification-records.ts";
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

  test("also where a purchase is taken back or corrected, a feeding is noted of what was never bought, or a stopped feed is used again", async () => {
    const back = await withHay(0);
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
    assert.deepEqual(await none.messages(at("10:01")), ["owner: Hay is out | Nothing is left"], "it was only empty until then");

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
      "Lambing: #E-3",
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
      "Payment to receive",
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
      const { farm, begins, tick, prefer, messages } = await aFarm({ quiet });
      await begins();
      await assign(farm, "Check the gate");
      await tick(at("05:30"));
      await prefer(owner, { tasks: false });
      await tick(at("06:00"));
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
        ["2026-12-13", [["2026-12-13", "late", "high"]], "Was due Dec 13"],
        ["2027-02-01", [], null],
      ]) {
        const found = await aFarm({ quiet: money });
        const { begins, tick, messages } = found;
        const { says } = await sold(found, { due: "2026-12-16" });
        await begins();
        await tick(at("07:00"));
        assert.deepEqual((await everywhere(found)).bell, [["2026-12-16", "soon", "normal"]]);
        await says({ due });
        const text = words && `owner: 1 thing to see to | Payment to receive · Ousmane still owes you · 45,000\u00a0FCFA · ${words}`;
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
        "owner: 2 things to see to | Payment to receive · Ousmane still owes you · 55,000\u00a0FCFA · Was due Dec 14 | Payment to receive · Awa still owes you · 5,000\u00a0FCFA · Due tomorrow",
      ]);
      await first.pays(25000);
      await tick(at("09:00"));
      assert.deepEqual((await everywhere(found)).bell.sort(), [
        ["2026-12-16", "soon", "normal"],
        ["2026-12-17", "soon", "normal"],
      ]);
      await tick(at("07:00", dayFrom(1)));
      assert.deepEqual(await messages(at("08:00", dayFrom(1)), owner), [
        "owner: 2 things to see to | Payment to receive · Awa still owes you · 5,000\u00a0FCFA · Due today | Payment to receive · Ousmane still owes you · 30,000\u00a0FCFA · Due tomorrow",
      ]);
    });

    test("names and amounts are for an owner who asked for them, in each language, and are written down nowhere", async () => {
      for (const [language, details, words] of [
        ["en", true, "Payment to receive · Ousmane still owes you · 1,234,500\u00a0FCFA · Due today"],
        ["fr", true, "Paiement à recevoir · Ousmane vous doit encore de l'argent · 1\u202f234\u202f500\u00a0FCFA · À faire aujourd'hui"],
        ["en", false, "Payment to receive · Open the app to see it"],
        ["fr", false, "Paiement à recevoir · Ouvrez l'appli pour le voir"],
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
        assert.equal(/1234500|1254500|owed/.test(JSON.stringify([summary.details, (await told(owner, "kind = 'payment'"))[0].details])), false);
        // By itself it says the same as in a summary.
        const line = JSON.parse(jobs[0].details).lines[0];
        const alone = say({ kind: "payment", stage: line.stage, day: line.day, details: line.details }, "", day, language, { shown: details, owed: line.owed });
        assert.equal(`${alone.title} · ${alone.text}`, words);
      }
    });

    test("the names and the amounts go the moment the owner takes that back, and with the whole subject", async () => {
      for (const [change, said] of [
        [{ money_details: false }, ["owner: 1 thing to see to | Payment to receive · Open the app to see it"]],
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
        "Payment to receive · #R-3 · 1,000\u00a0FCFA · Due today",
        "Payment to receive · Ousmane still owes you · 50,000\u00a0FCFA · Due today",
      ]);
    });
  });
});
