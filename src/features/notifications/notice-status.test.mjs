// Checks what the app says of the notifications themselves, against what the server does: what a
// subject comes to with the urgent alerts beside it, what the quiet hours hold back, what became
// of a notification that is over, and that reading some of them leaves the others, and the work,
// as they are. On a real Postgres in memory and a phone's own SQLite; the clock is the test's.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import {
  addFeedItem,
  addFeedMovement,
  addHealthRecord,
  addMating,
  addSheep,
  addTask,
  addUpkeep,
  addUpkeepRecord,
  changesFor,
  done,
  newServer,
  openPhone,
  pagesFor,
  setPrices,
} from "../../lib/sync/testing/phone-and-server.mjs";
import { syncAccount } from "../../lib/sync/sync.ts";
import { readBoard } from "../tasks/task-records.ts";
import { readOutcomes } from "./notice-outcomes.ts";
import { dismiss, isUnread, markAllRead, noticesFor, readNotices, readOwed, standingOf } from "./notification-records.ts";
import { effectOf, quietRuleOf, readPreferences, usual, withoutSummaryOf } from "./preference-records.ts";
import { notifiedFarm, owner, worker } from "./testing/notified-farm.mjs";

const day = "2026-12-15";
const at = (hour, on = day) => `${on}T${hour}:00Z`;
const dayFrom = (days, from = day) => new Date(Date.parse(`${from}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

let server;
before(async () => {
  server = await newServer();
});
after(() => server.close());

async function aFarm() {
  await server.query("delete from public.farms");
  await server.query("delete from private.farm_changes");
  const found = await notifiedFarm({ server });
  for (const person of [owner, worker]) await found.phone(person);
  const begins = async () => {
    await found.startAt();
    await found.tick(at("08:01", dayFrom(-1)));
  };
  const change = async (person, table, id, values) => {
    const columns = Object.keys(values);
    const set = columns.map((column, index) => `${column} = $${index + 2}`).join(", ");
    await done(await found.as(person, `update public.${table} set ${set} where id = $1`, [id, ...Object.values(values)]));
  };
  // A phone of this person, in step with the farm.
  const phoneOf = async (person) => {
    const database = await openPhone();
    const calls = { fetchPage: pagesFor(server, person), sendChange: changesFor(server, person) };
    const connect = async () => assert.deepEqual(await syncAccount(database, calls, person), { ok: true });
    await connect();
    return { database, connect };
  };
  // Its notifications, as the list behind the bell has them, with what became of those that are over.
  const listOf = async (database, person, today = day) => {
    const standing = standingOf(await readBoard(database, found.farm, today), await readOwed(database, found.farm, person, today));
    const notices = await readNotices(database, found.farm, person, standing);
    const outcomes = await readOutcomes(database, found.farm, notices, standing);
    return notices.map((notice) => ({ ...notice, outcome: notice.isOver ? outcomes[notice.id] : "waits" }));
  };
  return { ...found, begins, change, phoneOf, listOf };
}

describe("what a subject comes to, as its switch says it", () => {
  const combinations = [
    [{ stocks: true, urgent: true }, "all"],
    [{ stocks: true, urgent: false }, "reminders"],
    [{ stocks: false, urgent: true }, "urgentOnly"],
    [{ stocks: false, urgent: false }, "nothing"],
    [{ stocks: true, urgent: true, enabled: false }, "nothing"],
  ];
  for (const [chosen, effect] of combinations) {
    test(`stocks ${JSON.stringify(chosen)}: ${effect}, and that is what goes out`, async () => {
      const { farm, begins, prefer, tick, claim, goesOut, told, phoneOf } = await aFarm();
      const hay = await addFeedItem(server, owner, farm, { name: "Hay" });
      const straw = await addFeedItem(server, owner, farm, { name: "Straw", low_stock_days: 14 });
      // Nobody has counted this one, nor bought any: nobody is told of it, whatever was chosen.
      const oats = await addFeedItem(server, owner, farm, { name: "Oats" });
      await addFeedMovement(server, owner, farm, oats, { kind: "usage", quantity: 3, recorded_on: dayFrom(-2) });
      for (const item of [hay, straw]) await addFeedMovement(server, owner, farm, item, { kind: "purchase", quantity: 40, recorded_on: dayFrom(-9) });
      for (const back of [-3, -2, -1]) await addFeedMovement(server, owner, farm, straw, { quantity: 10, recorded_on: dayFrom(back) });
      await prefer(owner, chosen);
      await begins();
      await tick(at("07:00"));
      await goesOut(at("07:00"));

      const { database } = await phoneOf(owner);
      const preferences = await readPreferences(database, farm, owner);
      assert.equal(effectOf(preferences, "stocks"), effect);

      await addFeedMovement(server, worker, farm, hay, { quantity: 40, recorded_on: day });
      await tick(at("10:00"));
      const atOnce = (await goesOut(at("10:00"))).filter((words) => words.startsWith("owner"));
      assert.deepEqual(atOnce, effect === "all" || effect === "urgentOnly" ? ["owner critical feed empty"] : []);
      await tick(at("07:00", dayFrom(1)));
      const summaries = (await claim(at("07:00", dayFrom(1)))).filter((job) => job.person === owner && job.kind === "summary");
      const lines = summaries.flatMap((job) => JSON.parse(job.details).lines.map((line) => `${line.details.name} ${line.stage}`)).sort();
      assert.deepEqual(lines, { all: ["Hay empty", "Straw low"], reminders: ["Hay empty", "Straw low"], urgentOnly: ["Hay empty"], nothing: [] }[effect]);
      assert.equal(JSON.stringify(await told(owner)).includes("Oats"), false);
    });
  }

  test("the other subjects that have something urgent are told the same way, and the rest is simply on or off", () => {
    const off = { ...usual, about: Object.fromEntries(Object.keys(usual.about).map((subject) => [subject, false])) };
    for (const subject of ["health", "breeding", "stocks", "equipment"]) {
      assert.deepEqual(
        [effectOf(usual, subject), effectOf(off, subject), effectOf({ ...off, urgent: false }, subject)],
        ["all", "urgentOnly", "nothing"],
        subject,
      );
    }
    for (const subject of ["cleaning", "tasks", "money"]) {
      const on = { ...usual, about: { ...usual.about, [subject]: true } };
      assert.deepEqual([effectOf(on, subject), effectOf(off, subject)], ["reminders", "nothing"], subject);
    }
  });

  test("an emergency, a late lambing and an urgent breakdown are told at once with their subjects turned off, and a vaccination is not", async () => {
    const { farm, begins, prefer, tick, goesOut, claim } = await aFarm();
    const ewe = await addSheep(server, owner, farm, { tag_number: "E-1" });
    await addHealthRecord(server, owner, farm, ewe, { title: "PPR", recorded_on: "2026-06-15", next_due_on: day });
    await addMating(server, owner, farm, ewe, { expected_lambing_on: dayFrom(-4) });
    const mill = await addUpkeep(server, owner, farm, { kind: "equipment", name: "Mill", every_days: null });
    await prefer(owner, { health: false, breeding: false, equipment: false });
    await begins();
    await tick(at("07:00"));
    await goesOut(at("07:00"));
    await addHealthRecord(server, worker, farm, ewe, { kind: "treatment", title: "Fever", recorded_on: day, emergency: "open" });
    await addUpkeepRecord(server, worker, farm, mill, { kind: "problem", done_on: day, urgent: true });
    await tick(at("10:00"));
    assert.deepEqual((await goesOut(at("10:00"))).filter((words) => words.startsWith("owner")).sort(), [
      "owner critical emergency open",
      "owner critical repair urgent",
    ]);
    await tick(at("07:00", dayFrom(1)));
    const summary = (await claim(at("07:00", dayFrom(1)))).filter((job) => job.person === owner);
    assert.deepEqual(
      summary.map((job) => job.kind),
      ["summary"],
    );
    const kinds = JSON.parse(summary[0].details).lines.map((line) => line.kind);
    assert.deepEqual(kinds.sort(), ["emergency", "lambing", "repair"], "the vaccination is of a subject that is off");
  });
});

describe("what the quiet hours hold back, as the settings say it", () => {
  const night = { quiet_from: "21:00", quiet_until: "06:00", time_zone: "UTC" };
  for (const [chosen, rule, atNight, inTheMorning] of [
    [{}, "off", 1, 0],
    [night, "exceptUrgent", 1, 0],
    [{ ...night, urgent_anytime: false }, "withUrgent", 0, 1],
    [{ ...night, urgent: false }, "noUrgent", 0, 0],
  ]) {
    test(`${rule}: something urgent at 22:00`, async () => {
      const { farm, begins, prefer, tick, goesOut, phoneOf } = await aFarm();
      const hay = await addFeedItem(server, owner, farm, { name: "Hay" });
      await addFeedMovement(server, owner, farm, hay, { kind: "purchase", quantity: 40, recorded_on: dayFrom(-9) });
      await prefer(owner, chosen);
      const { database } = await phoneOf(owner);
      assert.equal(quietRuleOf(await readPreferences(database, farm, owner)), rule);
      await begins();
      await tick(at("07:00"));
      await goesOut(at("07:00"));
      await addFeedMovement(server, worker, farm, hay, { quantity: 40, recorded_on: day });
      const alerts = async (moment) => (await goesOut(moment)).filter((words) => words === "owner critical feed empty").length;
      await tick(at("22:00"));
      assert.equal(await alerts(at("22:00")), atNight, "in the night");
      await tick(at("06:00", dayFrom(1)));
      assert.equal(await alerts(at("06:00", dayFrom(1))), inTheMorning, "once they are over");
    });
  }

  test("without a summary the settings say what still goes to the phone", () => {
    const none = { ...usual, morning: false };
    const noTasks = { ...usual.about, tasks: false };
    assert.deepEqual(
      [usual, { ...none, eveningAt: "18:00" }, none, { ...none, about: noTasks }, { ...none, urgent: false }, { ...none, urgent: false, about: noTasks }].map(
        withoutSummaryOf,
      ),
      [null, null, "urgentAndTasks", "urgent", "tasks", "nothing"],
    );
  });
});

describe("what became of a notification that is over", () => {
  test("a task that the person is no longer told of is still open, and one that was done is done", async () => {
    const { farm, begins, change, prefer, tick, phoneOf, listOf } = await aFarm();
    const give = (title) => addTask(server, owner, farm, { title, kind: "general", due_on: dayFrom(2), assigned_to: worker, assigned_by: owner });
    await begins();
    const [fence, feet, gate] = [await give("Check the fence"), await give("Check the feet"), await give("Mend the gate")];
    await tick(at("09:00"));
    const { database, connect } = await phoneOf(worker);
    const seen = async () => Object.fromEntries((await listOf(database, worker)).map((notice) => [notice.details.title, notice.outcome]));
    assert.deepEqual(await seen(), { "Check the fence": "waits", "Check the feet": "waits", "Mend the gate": "waits" });
    // They want nothing of tasks any more, somebody does one of them, and another one was a mistake.
    await prefer(worker, { tasks: false });
    await change(owner, "farm_tasks", feet, { completed_at: at("09:30") });
    await change(owner, "farm_tasks", gate, { deleted_at: at("09:30") });
    await tick(at("10:00"));
    await connect();
    assert.deepEqual(await seen(), { "Check the fence": "open", "Check the feet": "done", "Mend the gate": "unknown" });
    const task = await database.first("select completed_at from farm_tasks where id = ?", [fence]);
    assert.equal(task.completed_at, null, "the task itself is as it was");
  });

  test("each kind by its own records: what was done or settled, what only changed, and what took its place", async () => {
    const { farm, begins, change, prefer, tick, phoneOf, listOf, as } = await aFarm();
    await prefer(owner, { money: true, cleaning_days: 0 });
    const shelter = (name) => addUpkeep(server, owner, farm, { name, every_days: 14, first_due_on: day });
    const [cleaned, moved] = [await shelter("Cleaned"), await shelter("Moved")];
    const mill = await addUpkeep(server, owner, farm, { kind: "equipment", name: "Mill", every_days: null });
    await addUpkeepRecord(server, owner, farm, mill, { kind: "problem", done_on: dayFrom(-1) });
    const stock = async (name) => {
      const id = await addFeedItem(server, owner, farm, { name, low_stock_days: 14 });
      await addFeedMovement(server, owner, farm, id, { kind: "purchase", quantity: 60, recorded_on: dayFrom(-9) });
      for (const back of [-3, -2, -1]) await addFeedMovement(server, owner, farm, id, { quantity: 10, recorded_on: dayFrom(back) });
      return id;
    };
    const [bought, warned, emptied] = [await stock("Bought"), await stock("Warned"), await stock("Emptied")];
    const ewe = await addSheep(server, owner, farm, { tag_number: "E-1" });
    await addHealthRecord(server, owner, farm, ewe, { title: "PPR", recorded_on: "2026-06-15", next_due_on: day });
    const fever = await addHealthRecord(server, worker, farm, ewe, { kind: "treatment", title: "Fever", recorded_on: dayFrom(-1), emergency: "open" });
    const lambing = await addMating(server, owner, farm, ewe, { expected_lambing_on: day });
    const sells = async (buyer) => {
      const ram = await addSheep(server, owner, farm, { tag_number: buyer, sex: "male" });
      await done(await as(owner, "update public.sheep set status = 'sold', sale_date = $2 where id = $1", [ram, dayFrom(-9)]));
      const [{ sale_id: sale }] = (await server.query("select sale_id from public.sheep where id = $1", [ram])).rows;
      const terms = { id: randomUUID(), sale, received: 0, buyer, due: day };
      await setPrices(server, owner, farm, ram, { sale_price: 20000, sale_terms: JSON.stringify(terms) });
      return { ram, terms };
    };
    const [paid, later] = [await sells("Awa"), await sells("Ousmane")];
    await begins();
    await tick(at("07:00"));
    const { database, connect } = await phoneOf(owner);
    const seen = async () =>
      Object.fromEntries(
        (await listOf(database, owner)).map((notice) => [
          `${notice.details.name ?? notice.details.buyer ?? notice.details.title ?? notice.kind}${notice.kind === "feed" ? ` ${notice.stage}` : ""}`,
          notice.outcome,
        ]),
      );
    assert.deepEqual([...new Set(Object.values(await seen()))], ["waits"]);

    await addUpkeepRecord(server, worker, farm, cleaned, { kind: "done", done_on: day });
    await change(owner, "upkeep_items", moved, { first_due_on: dayFrom(20) });
    await addUpkeepRecord(server, worker, farm, mill, { kind: "repair", done_on: day });
    await addFeedMovement(server, worker, farm, bought, { kind: "purchase", quantity: 900, recorded_on: day });
    await change(owner, "feed_items", warned, { low_stock_days: 1 });
    await addFeedMovement(server, worker, farm, emptied, { quantity: 30, recorded_on: day });
    await addHealthRecord(server, worker, farm, ewe, { title: "ppr ", recorded_on: day });
    await change(worker, "sheep_health_records", fever, { emergency: "over" });
    await change(worker, "sheep_matings", lambing, { status: "lambed", lambed_on: day });
    await done(
      await as(
        owner,
        "insert into public.finance_entries (farm_id, kind, category, amount, entered_on, species, sheep_id, sale_terms_id) values ($1, 'income', 'sale', 20000, $2, 'sheep', $3, $4)",
        [farm, day, paid.ram, paid.terms.id],
      ),
    );
    await done(
      await as(owner, "update public.sheep_prices set sale_terms = $2 where sheep_id = $1", [later.ram, JSON.stringify({ ...later.terms, due: "2027-03-01" })]),
    );
    await tick(at("11:00"));
    await connect();
    assert.deepEqual(await seen(), {
      Cleaned: "done",
      Moved: "unknown",
      Mill: "done",
      "Bought low": "settled",
      "Warned low": "unknown",
      "Emptied low": "replaced",
      "Emptied empty": "waits",
      PPR: "done",
      Fever: "settled",
      lambing: "settled",
      Awa: "settled",
      Ousmane: "open",
    });
    // Before the board was read nothing is said of any.
    assert.deepEqual(await readOutcomes(database, farm, await readNotices(database, farm, owner, null), null), {});
  });
});

describe("reading and hiding", () => {
  test("those in view are read and no other, hiding one hides it alone, and the work stays as it is", async () => {
    const { farm, begins, tick, phoneOf, listOf } = await aFarm();
    const fence = await addTask(server, owner, farm, { title: "Check the fence", kind: "general", due_on: day });
    await addTask(server, owner, farm, { title: "Call the vet", kind: "general", due_on: day, important: true });
    const hay = await addFeedItem(server, owner, farm, { name: "Hay", low_stock_days: 14 });
    await addFeedMovement(server, owner, farm, hay, { kind: "purchase", quantity: 60, recorded_on: dayFrom(-9) });
    for (const back of [-3, -2, -1]) await addFeedMovement(server, owner, farm, hay, { quantity: 10, recorded_on: dayFrom(back) });
    await begins();
    await tick(at("07:00"));
    const { database } = await phoneOf(owner);
    const unread = async () =>
      (await listOf(database, owner))
        .filter(isUnread)
        .map((notice) => notice.details.title ?? notice.details.name)
        .sort();
    assert.deepEqual(await unread(), ["Call the vet", "Check the fence", "Hay"]);
    const before = await database.all("select * from farm_tasks order by id");

    const inView = async (filter) => noticesFor(await listOf(database, owner), filter);
    assert.equal(await markAllRead(database, owner, await inView({ about: "money", only: "all" })), 0, "nothing is there to read");
    assert.equal(await markAllRead(database, owner, await inView({ about: "tasks", only: "urgent" })), 1);
    assert.deepEqual(await unread(), ["Check the fence", "Hay"]);
    assert.equal(await markAllRead(database, owner, await inView({ about: "tasks", only: "all" })), 1);
    assert.deepEqual(await unread(), ["Hay"], "what is of the stocks still waits");
    const [notice] = (await listOf(database, owner)).filter((one) => one.details.id === fence);
    assert.equal(await dismiss(database, owner, notice.id), 1);
    assert.deepEqual((await listOf(database, owner)).map((one) => one.details.title ?? one.details.name).sort(), ["Call the vet", "Hay"]);
    assert.deepEqual(await database.all("select * from farm_tasks order by id"), before, "no task was done by that");
    assert.equal(await markAllRead(database, owner, await inView({ about: "all", only: "all" })), 1);
    assert.deepEqual(await unread(), []);
  });
});
