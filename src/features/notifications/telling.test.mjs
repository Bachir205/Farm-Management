// Checks what the server tells the people of a farm, and when: the summary at the hour
// of each, what is urgent at once, the reminders of tasks, who is told of what, and that
// nothing is told twice. On a real Postgres in memory with the migrations; the clock is
// the test's, and nothing is sent.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { asRole, userC } from "../../../supabase/tests/server-database.mjs";
import {
  addFeedItem,
  addFeedMovement,
  addHealthRecord,
  addMating,
  addSheep,
  addTask,
  addUpkeep,
  addUpkeepRecord,
  createFarm,
  done,
  join,
  newServer,
  removeMember,
  setPrices,
} from "../../lib/sync/testing/phone-and-server.mjs";
import { notifiedFarm, owner, worker } from "./testing/notified-farm.mjs";

const day = "2026-12-15";
const at = (hour, on = day) => `${on}T${hour}:00Z`;
const dayFrom = (days, from = day) => new Date(Date.parse(`${from}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

// A farm with a care due today and a cleaning that is late, and the phones of its two people.
async function farmWithWork(options) {
  const found = await notifiedFarm(options);
  const { server, farm, phone, startAt } = found;
  const ewe = await addSheep(server, owner, farm, { tag_number: "SN-014" });
  await addHealthRecord(server, owner, farm, ewe, { title: "PPR", recorded_on: "2026-06-15", next_due_on: day });
  const shelter = await addUpkeep(server, owner, farm, { name: "Shelter A", first_due_on: "2026-12-12" });
  const phones = { owner: await phone(owner), worker: await phone(worker, { language: "fr" }) };
  await startAt();
  await found.tick(at("08:01", "2026-12-14"));
  // The summary of that day has come, and all it spoke of is forgotten here.
  const morningPassed = async () => {
    await found.tick(at("07:00"));
    await found.goesOut(at("07:00"));
    await server.query("delete from public.notifications");
  };
  return { ...found, ewe, shelter, phones, morningPassed };
}

describe("the summary of the morning", () => {
  test("comes at 07:00 universal time to everyone who has chosen nothing, once a day, however often the clock runs", async () => {
    const { server, tick, ticks, goesOut, told, toldWords } = await farmWithWork();
    await tick(at("06:59"));
    assert.deepEqual(await goesOut(at("06:59")), []);
    await tick(at("07:00"));
    assert.deepEqual(await goesOut(at("07:00")), ["owner high summary sent", "worker high summary sent"]);
    await ticks(at("07:00"), at("07:01"), at("12:00"), at("23:59"));
    assert.deepEqual(await goesOut(at("23:59")), []);
    assert.deepEqual(await toldWords(owner), ["high care today", "normal cleaning late", "high summary sent"]);
    const [, , summary] = await told(owner);
    assert.deepEqual([summary.details.slot, summary.details.count, summary.details.lines.map((line) => line.kind)], ["morning", 2, ["care", "cleaning"]]);

    // The next day: what was for today is late, and says so once; what was late says nothing new.
    await tick(at("07:00", dayFrom(1)));
    assert.deepEqual(await goesOut(at("07:00", dayFrom(1))), ["owner high summary sent", "worker high summary sent"]);
    assert.deepEqual(await toldWords(owner), ["high care today, over", "normal cleaning late", "high summary sent", "high care late", "high summary sent"]);
    await tick(at("07:00", dayFrom(2)));
    assert.equal((await told(owner, "kind <> 'summary'")).length, 3, "nothing new to write down");
    await server.close();
  });

  test("is not sent when there is nothing to see to, and what is done leaves it", async () => {
    const { server, farm, as, tick, goesOut, toldWords, shelter, ewe } = await farmWithWork();
    await addUpkeepRecord(server, worker, farm, shelter, { done_on: day });
    await addHealthRecord(server, worker, farm, ewe, { title: "ppr", recorded_on: day, next_due_on: "2027-06-15" });
    await tick(at("07:00"));
    assert.deepEqual(await goesOut(at("07:00")), []);
    assert.deepEqual(await toldWords(owner), []);
    // The first day there is something again, it comes.
    await done(await as(owner, "update public.upkeep_items set every_days = 1 where id = $1", [shelter]));
    await tick(at("07:00", dayFrom(1)));
    assert.deepEqual(await goesOut(at("07:00", dayFrom(1))), ["owner normal summary sent", "worker normal summary sent"]);
    await server.close();
  });

  test("tells of a care three days before, a lambing seven, a service three, and of a cleaning and a task on their day", async () => {
    const found = await notifiedFarm();
    const { server, farm, phone, startAt, tick, told } = found;
    await phone(owner);
    const ewe = await addSheep(server, owner, farm, { tag_number: "SN-014" });
    const other = await addSheep(server, owner, farm, { tag_number: "SN-020" });
    await addHealthRecord(server, owner, farm, ewe, { title: "PPR", recorded_on: "2026-06-15", next_due_on: dayFrom(3) });
    await addHealthRecord(server, owner, farm, ewe, { title: "Pox", recorded_on: "2026-06-15", next_due_on: dayFrom(4) });
    await addMating(server, owner, farm, ewe, { expected_lambing_on: dayFrom(7) });
    await addMating(server, owner, farm, other, { expected_lambing_on: dayFrom(8) });
    await addUpkeep(server, owner, farm, { kind: "equipment", name: "Pump", first_due_on: dayFrom(3) });
    await addUpkeep(server, owner, farm, { kind: "equipment", name: "Mill", first_due_on: dayFrom(4) });
    await addUpkeep(server, owner, farm, { name: "Shelter A", first_due_on: day });
    await addUpkeep(server, owner, farm, { name: "Shelter B", first_due_on: dayFrom(1) });
    await addTask(server, owner, farm, { title: "Fix the gate", due_on: day });
    await addTask(server, owner, farm, { title: "Pay the vet", due_on: dayFrom(1) });
    await startAt();
    await tick(at("08:01", "2026-12-14"));
    await tick(at("07:00"));
    assert.deepEqual(
      (await told(owner, "kind <> 'summary'")).map((row) => [row.kind, row.stage, row.details.title ?? row.details.name ?? row.details.tags?.[0]]).sort(),
      [
        ["care", "soon", "PPR"],
        ["cleaning", "today", "Shelter A"],
        ["lambing", "soon", "SN-014"],
        ["service", "soon", "Pump"],
        ["task", "today", "Fix the gate"],
      ],
    );
    await server.close();
  });

  test("comes at the hour the person chose where they are, one a day, also on the days the clocks change", async () => {
    const { server, tick, prefer, startFrom, told, farm } = await farmWithWork();
    await addUpkeep(server, owner, farm, { name: "Coop", first_due_on: "2026-01-01" });
    await prefer(owner, { morning_at: "06:30", time_zone: "Europe/Paris" });
    // In France the clocks went forward on 29 March 2026 and back on 25 October 2026.
    for (const [from, moments] of [
      ["2026-03-27T12:00:00Z", ["2026-03-28T05:30:00Z", "2026-03-29T04:30:00Z", "2026-03-30T04:30:00Z"]],
      ["2026-10-23T12:00:00Z", ["2026-10-24T04:30:00Z", "2026-10-25T05:30:00Z", "2026-10-26T05:30:00Z"]],
    ]) {
      await server.query("delete from public.notifications");
      await startFrom(from);
      await tick(from);
      for (const [index, moment] of moments.entries()) {
        const { next_at, on_day } = (
          await server.query("select next_at, on_day::text as on_day from private.notification_people where farm_id = $1 and user_id = $2", [farm, owner])
        ).rows[0];
        assert.deepEqual([next_at.toISOString().replace(".000", ""), on_day], [moment, moment.slice(0, 10)]);
        await tick(new Date(Date.parse(moment) - 60000).toISOString());
        await tick(moment);
        assert.equal((await told(owner, "kind = 'summary'")).length, index + 1, moment);
      }
    }
    await server.close();
  });

  test("an hour that the clocks skip comes all the same, and one that they show twice comes once", async () => {
    const { server, farm, tick, prefer, startFrom, told } = await farmWithWork();
    await addUpkeep(server, owner, farm, { name: "Coop", first_due_on: "2026-01-01" });
    await prefer(owner, { morning_at: "02:30", time_zone: "Europe/Paris" });
    for (const [from, until] of [
      ["2026-03-28T12:00:00Z", "2026-03-29T12:00:00Z"],
      ["2026-10-24T12:00:00Z", "2026-10-25T12:00:00Z"],
    ]) {
      await server.query("delete from public.notifications");
      await startFrom(from);
      for (let moment = Date.parse(from); moment <= Date.parse(until); moment += 1800000) await tick(new Date(moment).toISOString());
      assert.equal((await told(owner, "kind = 'summary'")).length, 1);
    }
    await server.close();
  });

  test("another hour chosen for later on the same day is heard then, and a clock that nobody knows is the universal one", async () => {
    const { server, tick, prefer, told } = await farmWithWork();
    await tick(at("07:00"));
    await prefer(owner, { morning_at: "09:00", time_zone: "Africa/Dakar" });
    await tick(at("08:00"));
    await tick(at("09:00"));
    assert.equal((await told(owner, "kind = 'summary'")).length, 2);
    await prefer(owner, { morning_at: "10:00", time_zone: "Mars/Olympus" });
    await tick(at("09:30"));
    await tick(at("10:00"));
    assert.equal((await told(owner, "kind = 'summary'")).length, 3);
    await server.close();
  });

  test("after the server was away for hours, that morning is not made up for, and the next one comes", async () => {
    const { server, tick, goesOut, told } = await farmWithWork();
    await tick(at("15:00"));
    assert.deepEqual(await goesOut(at("15:00")), []);
    assert.equal((await told(owner, "kind = 'summary'")).length, 0);
    await tick(at("07:00", dayFrom(1)));
    assert.equal((await goesOut(at("07:00", dayFrom(1)))).length, 2);
    // Late by an hour it is still worth something.
    await tick(at("08:00", dayFrom(2)));
    assert.equal((await goesOut(at("08:00", dayFrom(2)))).length, 2);
    await server.close();
  });
});

describe("the summary of the evening", () => {
  test("is for those who ask for it, and speaks of the day after, with what was left today", async () => {
    const { server, farm, prefer, tick, goesOut, told } = await farmWithWork();
    await addTask(server, owner, farm, { title: "Sell two rams", due_on: dayFrom(1) });
    await addTask(server, owner, farm, { title: "Shear", due_on: dayFrom(2) });
    await prefer(owner, { evening_at: "19:00", time_zone: "Africa/Dakar", morning: false });
    await tick(at("18:59"));
    await goesOut(at("18:59"));
    await tick(at("19:00"));
    assert.deepEqual(await goesOut(at("19:00")), ["owner high summary sent"]);
    const [summary] = await told(owner, "kind = 'summary'");
    assert.deepEqual([summary.details.slot, summary.day], ["evening", day]);
    assert.deepEqual(
      summary.details.lines.map((line) => line.details.title ?? line.details.name),
      ["PPR", "Shelter A", "Sell two rams"],
    );
    await server.close();
  });
});

describe("what is urgent", () => {
  test("goes out within the minute to everyone but whoever wrote it down, and once", async () => {
    const { server, farm, as, ewe, tick, goesOut, toldWords, morningPassed } = await farmWithWork();
    await morningPassed();
    const sick = await addHealthRecord(server, worker, farm, ewe, { kind: "treatment", title: "Bloated belly", recorded_on: day, emergency: "open" });
    await tick(at("14:03"));
    assert.deepEqual(await goesOut(at("14:03")), ["owner critical emergency open"]);
    assert.deepEqual(await toldWords(worker), ["critical emergency open, read"]);
    // Another word on the same event, and other minutes, ring nobody again.
    await done(await as(worker, "update public.sheep_health_records set notes = 'The vet is on his way' where id = $1", [sick]));
    await tick(at("14:04"));
    await tick(at("14:05"));
    assert.deepEqual(await goesOut(at("14:05")), []);
    await done(await as(worker, "update public.sheep_health_records set emergency = 'over' where id = $1", [sick]));
    await tick(at("16:00"));
    assert.deepEqual(await toldWords(owner), ["critical emergency open, over"]);
    await server.close();
  });

  test("a feed that runs out, also by a purchase that was corrected; one that was never there has not run out", async () => {
    const { server, farm, as, tick, goesOut, toldWords, morningPassed } = await farmWithWork();
    await morningPassed();
    const hay = await addFeedItem(server, owner, farm, { name: "Hay" });
    await tick(at("10:00"));
    assert.deepEqual(await goesOut(at("10:00")), [], "a feed that was just entered");
    const bought = await addFeedMovement(server, owner, farm, hay, { kind: "purchase", quantity: 40, recorded_on: day });
    await addFeedMovement(server, worker, farm, hay, { quantity: 30, recorded_on: day });
    await tick(at("10:01"));
    assert.deepEqual(await goesOut(at("10:01")), [], "a feed that is low waits for the summary");
    await done(await as(owner, "update public.feed_movements set quantity = 30 where id = $1", [bought]));
    await tick(at("10:02"));
    assert.deepEqual(await goesOut(at("10:02")), ["worker critical feed empty"]);
    await addFeedMovement(server, worker, farm, hay, { kind: "purchase", quantity: 500, recorded_on: day });
    await tick(at("11:00"));
    assert.deepEqual(await toldWords(worker), ["critical feed empty, over"]);
    // Out again, later: that is told again.
    await addFeedMovement(server, worker, farm, hay, { quantity: 500, recorded_on: day });
    await tick(at("18:00"));
    assert.deepEqual(await goesOut(at("18:00")), ["owner critical feed empty"]);
    await server.close();
  });

  test("a supply only when the farm cannot do without it, a breakdown only when it cannot wait", async () => {
    const { server, farm, as, tick, goesOut, told, morningPassed } = await farmWithWork();
    await morningPassed();
    const supply = { kind: "supply", every_days: null, unit: "L" };
    const diesel = await addUpkeep(server, owner, farm, { ...supply, name: "Diesel", essential: true });
    const soap = await addUpkeep(server, owner, farm, { ...supply, name: "Soap" });
    const pump = await addUpkeep(server, owner, farm, { kind: "equipment", name: "Water pump", every_days: null });
    for (const item of [diesel, soap]) {
      await addUpkeepRecord(server, owner, farm, item, { kind: "purchase", quantity: 5, done_on: day });
      await addUpkeepRecord(server, worker, farm, item, { kind: "usage", quantity: 5, done_on: day });
    }
    const broken = await addUpkeepRecord(server, worker, farm, pump, { kind: "problem", done_on: day });
    await tick(at("10:00"));
    assert.deepEqual(await goesOut(at("10:00")), ["owner critical supply empty"], "the worker used the last of it, and the pump can wait");
    assert.deepEqual(
      (await told(owner)).map((row) => [row.words, row.details.name]),
      [["critical supply empty", "Diesel"]],
    );
    assert.deepEqual(
      (await told(worker)).map((row) => [row.words, row.details.name]),
      [["critical supply empty, read", "Diesel"]],
    );
    await done(await as(worker, "update public.upkeep_records set urgent = true where id = $1", [broken]));
    await tick(at("10:01"));
    assert.deepEqual(await goesOut(at("10:01")), ["owner critical repair urgent"]);
    await addUpkeepRecord(server, worker, farm, pump, { kind: "repair", done_on: day });
    await tick(at("12:00"));
    assert.equal((await told(owner, "kind = 'repair' and resolved_at is null")).length, 0);
    await server.close();
  });

  test("a lambing that nobody has noted for more than three days, in the first summary after them", async () => {
    const { server, farm, tick, goesOut, told } = await farmWithWork();
    const ewe = await addSheep(server, owner, farm, { tag_number: "SN-020" });
    const forgotten = await addSheep(server, owner, farm, { tag_number: "SN-021" });
    await addMating(server, owner, farm, ewe, { expected_lambing_on: dayFrom(-3) });
    await addMating(server, owner, farm, forgotten, { expected_lambing_on: dayFrom(-60) });
    await tick(at("06:00"));
    await tick(at("07:00"));
    assert.deepEqual(await goesOut(at("07:00")), ["owner high summary sent", "worker high summary sent"]);
    assert.deepEqual(
      (await told(owner, "kind = 'lambing'")).map((row) => [row.words, row.details.tags[0]]),
      [
        ["high lambing overdue", "SN-021"],
        ["high lambing late", "SN-020"],
      ],
      "months later it is a matter of the farm's notes",
    );
    await tick(at("07:00", dayFrom(1)));
    assert.deepEqual(await goesOut(at("07:00", dayFrom(1))), ["owner critical summary sent", "worker critical summary sent"], "one word, and an urgent one");
    const [summary] = (await told(owner, "kind = 'summary'")).slice(-1);
    assert.deepEqual([summary.details.lines[0].stage, summary.details.lines[0].details.tags], ["overdue", ["SN-020"]]);
    // The day after it is no news.
    await tick(at("07:00", dayFrom(2)));
    assert.deepEqual(await goesOut(at("07:00", dayFrom(2))), ["owner high summary sent", "worker high summary sent"]);
    await server.close();
  });

  test("comes back once a day to someone without a summary, three times at most, until it is read or settled", async () => {
    const { server, farm, as, ewe, prefer, tick, goesOut } = await farmWithWork();
    await prefer(owner, { morning: false });
    await tick(at("07:00"));
    assert.deepEqual(await goesOut(at("07:00")), ["worker high summary sent"]);
    await addHealthRecord(server, worker, farm, ewe, { kind: "treatment", title: "Bloated belly", recorded_on: day, emergency: "open" });
    await tick(at("09:00"));
    assert.deepEqual(await goesOut(at("09:00")), ["owner critical emergency open"]);
    const heard = [];
    for (let days = 1; days <= 5; days += 1) {
      await tick(at("07:00", dayFrom(days)));
      heard.push((await goesOut(at("07:00", dayFrom(days)))).filter((words) => words.startsWith("owner")).length);
    }
    assert.deepEqual(heard, [1, 1, 0, 0, 0]);

    // One that is read is not told again.
    const second = await addHealthRecord(server, worker, farm, ewe, { kind: "treatment", title: "Fever", recorded_on: day, emergency: "open" });
    await tick(at("09:00", dayFrom(5)));
    assert.deepEqual(await goesOut(at("09:00", dayFrom(5))), ["owner critical emergency open"]);
    await done(await as(owner, "update public.notifications set read_at = now() where item_key = $1", [`emergency:${second}`]));
    await tick(at("07:00", dayFrom(6)));
    assert.deepEqual(
      (await goesOut(at("07:00", dayFrom(6)))).filter((words) => words.startsWith("owner")),
      [],
    );
    await server.close();
  });

  test("more than three things at once are one notification", async () => {
    const { server, farm, tick, goesOut, told, morningPassed } = await farmWithWork();
    await morningPassed();
    const feeds = [];
    for (const name of ["Hay", "Bran", "Straw", "Maize", "Salt"]) {
      const feed = await addFeedItem(server, owner, farm, { name });
      await addFeedMovement(server, owner, farm, feed, { kind: "purchase", quantity: 5, recorded_on: day });
      feeds.push(feed);
    }
    await tick(at("10:00"));
    for (const feed of feeds) await addFeedMovement(server, worker, farm, feed, { quantity: 5, recorded_on: day });
    await tick(at("10:01"));
    assert.deepEqual(await goesOut(at("10:01")), ["owner critical summary urgent"]);
    const [summary] = await told(owner, "kind = 'summary'");
    assert.deepEqual([summary.details.slot, summary.details.count, summary.details.lines.length], ["urgent", 5, 4]);
    assert.equal((await told(owner, "kind = 'feed'")).length, 5, "each has its own line in the app");
    await server.close();
  });
});

describe("what each person chose", () => {
  test("quiet hours hold everything back until they end, and let through what is urgent unless the person says no", async () => {
    const { server, farm, ewe, prefer, tick, goesOut, deliveries } = await farmWithWork();
    const quiet = { quiet_from: "21:00", quiet_until: "07:30", time_zone: "Europe/Paris" };
    await prefer(owner, quiet);
    await prefer(worker, { ...quiet, urgent_anytime: false });
    await tick(at("06:00"));
    // 07:00 universal time is 08:00 in Paris: nothing is quiet any more.
    await tick(at("07:00"));
    assert.equal((await goesOut(at("07:00"))).length, 2);
    await prefer(owner, { ...quiet, morning_at: "06:00" });
    await tick(at("08:00"));

    await addHealthRecord(server, owner, farm, ewe, { kind: "treatment", title: "Fever", recorded_on: day, emergency: "open" });
    await addHealthRecord(server, worker, farm, ewe, { kind: "treatment", title: "Bleeding", recorded_on: day, emergency: "open" });
    await tick(at("22:00"));
    assert.deepEqual(await goesOut(at("22:00")), ["owner critical emergency open"], "the worker sleeps");
    // The summary of 06:00 in Paris waits for 07:30 there.
    await tick(at("05:00", dayFrom(1)));
    assert.deepEqual(await goesOut(at("06:29", dayFrom(1))), []);
    assert.deepEqual(await goesOut(at("06:30", dayFrom(1))), ["worker critical emergency open", "owner high summary sent"]);
    assert.ok((await deliveries("status = 'accepted'")).length > 0);
    await server.close();
  });

  test("quiet hours by their clock: inside one day, over midnight, none at all, and on the day the clocks change", async () => {
    const server = await newServer();
    const after = async (moment, from, until, zone = "UTC") =>
      (await server.query("select private.after_quiet($1, $2, $3, $4) as moment", [moment, from, until, zone])).rows[0].moment
        .toISOString()
        .replace(".000", "");
    assert.equal(await after(at("13:00"), "12:00", "14:00"), at("14:00"));
    assert.equal(await after(at("14:00"), "12:00", "14:00"), at("14:00"));
    assert.equal(await after(at("11:59"), "12:00", "14:00"), at("11:59"));
    assert.equal(await after(at("23:00"), "21:00", "06:00"), at("06:00", dayFrom(1)));
    assert.equal(await after(at("05:59"), "21:00", "06:00"), at("06:00"));
    assert.equal(await after(at("20:59"), "21:00", "06:00"), at("20:59"));
    assert.equal(await after(at("23:00"), "21:00", null), at("23:00"));
    assert.equal(await after(at("23:00"), "21:00", "21:00"), at("23:00"));
    // The night of 28 March 2026 in Paris is an hour shorter.
    assert.equal(await after("2026-03-28T22:00:00Z", "21:00", "06:00", "Europe/Paris"), "2026-03-29T04:00:00Z");
    await server.close();
  });

  test("what they turned off is neither told nor counted, and what was told of it is over", async () => {
    const { server, farm, ewe, prefer, tick, goesOut, told, toldWords } = await farmWithWork();
    await tick(at("07:00"));
    await goesOut(at("07:00"));
    await prefer(owner, { cleaning: false, health_days: 0 });
    await tick(at("08:00"));
    assert.deepEqual(await toldWords(owner, "kind <> 'summary'"), ["high care today", "normal cleaning late, over"]);
    await prefer(owner, { cleaning: false, urgent: false });
    await addHealthRecord(server, worker, farm, ewe, { kind: "treatment", title: "Fever", recorded_on: day, emergency: "open" });
    await tick(at("09:00"));
    assert.deepEqual(await goesOut(at("09:00")), [], "nothing at once for them");
    await tick(at("07:00", dayFrom(1)));
    const [summary] = (await told(owner, "kind = 'summary'")).slice(-1);
    assert.deepEqual(
      summary.details.lines.map((line) => line.kind),
      ["emergency", "care"],
      "but it is about the health of an animal, which they want to hear of",
    );
    await prefer(owner, { enabled: false });
    await tick(at("07:00", dayFrom(2)));
    assert.deepEqual(await goesOut(at("07:00", dayFrom(2))), ["worker high summary sent"]);
    await server.close();
  });

  test("goes for all their phones and for that farm alone, and each phone has its own language", async () => {
    const { server, phone, prefer, tick, claim, settle, startFrom } = await farmWithWork();
    const other = await createFarm(server, owner, "Thiès");
    await addUpkeep(server, owner, other, { name: "Coop", first_due_on: day });
    await phone(owner, { device: "tablet", language: "fr" });
    await phone(owner, { farmId: other });
    await prefer(owner, { morning_at: "05:00", time_zone: "UTC" });
    await startFrom("2026-12-14T08:00:00Z");
    await tick(at("04:00"));
    await tick(at("05:00"));
    const early = await claim(at("05:00"));
    await settle(
      early.map((job) => ({ delivery: job.delivery, ticket: `t${job.delivery}` })),
      at("05:00"),
    );
    assert.deepEqual(early.map((job) => [job.farm_name, job.language]).sort(), [
      ["Keur Samba", "en"],
      ["Keur Samba", "fr"],
    ]);
    await tick(at("07:00"));
    assert.deepEqual((await claim(at("07:00"))).map((job) => job.farm_name).sort(), ["Keur Samba", "Thiès"], "the worker's, and the other farm");
    await server.close();
  });
});

describe("the tasks", () => {
  const entered = async (found, values) => {
    const task = await addTask(found.server, values.by ?? owner, found.farm, { title: "Fix the gate", kind: "general", due_on: day, ...values.task });
    // As if it had been entered days before.
    await found.server.query("update public.farm_tasks set created_at = '2026-12-01T08:00:00Z' where id = $1", [task]);
    return task;
  };

  test("a reminder comes so long before the hour of the task, by the clock of each person, and once", async () => {
    const found = await notifiedFarm();
    const { server, phone, prefer, ticks, tick, goesOut, told } = found;
    await phone(owner, { time_zone: "Africa/Dakar" });
    await phone(worker, { time_zone: "Europe/Paris" });
    await prefer(owner, { morning: false });
    await prefer(worker, { morning: false });
    await entered(found, { task: { due_at: "15:00", remind_before: 60, important: true } });
    await tick(at("12:59"));
    assert.deepEqual(await goesOut(at("12:59")), []);
    await tick(at("13:00"));
    assert.deepEqual(await goesOut(at("13:00")), ["worker high reminder sent"], "15:00 in Paris is 14:00 universal time");
    await tick(at("14:00"));
    assert.deepEqual(await goesOut(at("14:00")), ["owner high reminder sent"]);
    await ticks(at("14:01"), at("15:00"), at("20:00"));
    assert.deepEqual(await goesOut(at("20:00")), []);
    const [reminder] = await told(owner, "kind = 'reminder'");
    assert.deepEqual([reminder.details.title, reminder.details.at, reminder.day], ["Fix the gate", "15:00", day]);
    await server.close();
  });

  test("a task without an hour is spoken of at the hour of the morning, that day or days before", async () => {
    const found = await notifiedFarm();
    const { server, phone, prefer, tick, goesOut } = found;
    await phone(owner);
    await phone(worker);
    await prefer(worker, { morning: false, morning_at: "06:00", time_zone: "UTC" });
    await prefer(owner, { morning: false });
    await entered(found, { task: { due_on: dayFrom(2), remind_before: 2 * 1440 } });
    await tick(at("06:00"));
    assert.deepEqual(await goesOut(at("06:00")), ["worker normal reminder sent"]);
    await tick(at("07:00"));
    assert.deepEqual(await goesOut(at("07:00")), ["owner normal reminder sent"]);
    await server.close();
  });

  test("one that is put on another hour has another reminder; one that is done, removed or late by hours has none", async () => {
    const found = await notifiedFarm();
    const { server, farm, as, phone, prefer, tick, goesOut, deliveries } = found;
    await phone(owner);
    for (const person of [owner, worker]) await prefer(person, { morning: false });
    const moved = await entered(found, { task: { due_at: "10:00", remind_before: 0 } });
    const finished = await entered(found, { task: { due_at: "11:00", remind_before: 0 } });
    const removed = await entered(found, { task: { due_at: "11:00", remind_before: 0 } });
    await done(await as(owner, "update public.farm_tasks set due_at = '12:00' where id = $1", [moved]));
    await done(await as(worker, "update public.farm_tasks set completed_at = now() where id = $1", [finished]));
    await done(await as(worker, "update public.farm_tasks set deleted_at = now() where id = $1", [removed]));
    await tick(at("10:00"));
    await tick(at("11:00"));
    assert.deepEqual(await goesOut(at("11:00")), []);
    await tick(at("12:00"));
    assert.deepEqual(await goesOut(at("12:00")), ["owner normal reminder sent"]);
    await entered(found, { task: { due_at: "12:00", remind_before: 0 } });
    await tick(at("15:30"));
    assert.deepEqual(await goesOut(at("15:30")), [], "hours later it is of no use");

    // Done between the moment it was written down and the moment it goes.
    const last = await entered(found, { task: { due_at: "17:00", remind_before: 0 } });
    await tick(at("17:00"));
    await done(await as(worker, "update public.farm_tasks set completed_at = now() where id = $1", [last]));
    await tick(at("17:01"));
    assert.deepEqual(await goesOut(at("17:01")), []);
    assert.equal((await deliveries("status = 'cancelled'")).length, 1);
    assert.equal(
      (await server.query("select count(*)::int as open from public.notifications where farm_id = $1 and kind = 'reminder' and resolved_at is null", [farm]))
        .rows[0].open,
      2,
    );
    await server.close();
  });

  test("a phone that gives a reminder by itself is not sent it, another phone of the same person is", async () => {
    const found = await notifiedFarm();
    const { server, phone, prefer, tick, claim, told } = found;
    await prefer(owner, { morning: false });
    const task = await entered(found, { task: { due_at: "15:00", remind_before: 60 } });
    await phone(owner, { own_reminders: [`reminder:${task}:${day}:15:00:60`] });
    await phone(owner, { device: "tablet" });
    await tick(at("14:00"));
    assert.deepEqual(
      (await claim(at("14:00"))).map((job) => job.token),
      ["token-a-tablet"],
    );
    assert.equal((await told(owner, "kind = 'reminder'")).length, 1, "the app lists it all the same");
    await server.close();
  });

  test("a task given to someone is told to them alone, by whom, and its reminder and its summary are theirs", async () => {
    const found = await notifiedFarm();
    const { server, farm, as, phone, prefer, tick, goesOut, told, toldWords } = found;
    await phone(owner);
    await phone(worker);
    await prefer(owner, { morning: false });
    const task = await entered(found, { by: worker, task: { assigned_to: owner, due_at: "15:00", remind_before: 0 } });
    await tick(at("09:00"));
    assert.deepEqual(await goesOut(at("09:00")), ["owner normal assigned given"]);
    assert.equal((await told(owner))[0].details.by, "Moussa");
    // Given to the other one: the first has nothing to do with it any more.
    await done(await as(owner, "update public.farm_tasks set assigned_to = $2 where id = $1", [task, worker]));
    await tick(at("09:01"));
    assert.deepEqual(await goesOut(at("09:01")), ["worker normal assigned given"]);
    assert.deepEqual(await toldWords(owner), ["normal assigned given, over"]);
    await tick(at("15:00"));
    assert.deepEqual(await goesOut(at("15:00")), ["worker normal reminder sent"]);
    // Taken by oneself, nobody is told.
    await done(
      await as(worker, "insert into public.farm_tasks (farm_id, title, kind, due_on, assigned_to) values ($1, 'Mine', 'general', $2, $3)", [farm, day, worker]),
    );
    await tick(at("16:00"));
    assert.deepEqual(await goesOut(at("16:00")), []);
    // Whose task it is no longer matters once they have left.
    await removeMember(server, owner, farm, worker);
    await prefer(owner, { morning: true });
    await tick(at("20:00"));
    await tick(at("07:00", dayFrom(1)));
    const [summary] = (await told(owner, "kind = 'summary'")).slice(-1);
    assert.deepEqual(summary.details.lines.map((line) => line.details.title).sort(), ["Fix the gate", "Mine"]);
    await server.close();
  });
});

describe("who is told", () => {
  test("someone removed from the farm hears nothing more, not even what was on its way", async () => {
    const { server, farm, ewe, tick, goesOut, deliveries, prefer } = await farmWithWork();
    await prefer(worker, { quiet_from: "00:00", quiet_until: "12:00", time_zone: "UTC", urgent_anytime: false });
    await addHealthRecord(server, owner, farm, ewe, { kind: "treatment", title: "Fever", recorded_on: day, emergency: "open" });
    await tick(at("06:00"));
    assert.equal((await deliveries("status = 'queued'")).length, 1);
    await removeMember(server, owner, farm, worker);
    await tick(at("07:00"));
    assert.deepEqual(await goesOut(at("12:00")), ["owner high summary sent"]);
    assert.deepEqual((await deliveries()).map((delivery) => delivery.status).sort(), ["accepted", "cancelled"]);
    // Invited again, they are told again from then on.
    await join(server, owner, farm, worker, "Moussa");
    await tick(at("12:01"));
    await tick(at("07:00", dayFrom(1)));
    assert.deepEqual(await goesOut(at("12:00", dayFrom(1))), ["owner high summary sent", "worker high summary sent"]);
    await server.close();
  });

  test("a farm that was deleted tells nobody anything", async () => {
    const { server, farm, tick, goesOut } = await farmWithWork();
    await server.query("update public.farms set deleted_at = now() where id = $1", [farm]);
    await tick(at("07:00"));
    assert.deepEqual(await goesOut(at("07:00")), []);
    await server.close();
  });

  test("money is told to the owner alone, only when they ask, without a name or an amount unless they ask for those too", async () => {
    const found = await farmWithWork();
    const { server, farm, as, prefer, tick, claim, told, toldWords } = found;
    const ram = await addSheep(server, owner, farm, { tag_number: "SN-090", sex: "male" });
    await done(await as(owner, "update public.sheep set status = 'sold', sale_date = '2026-12-10' where id = $1", [ram]));
    const sale = (await server.query("select sale_id from public.sheep where id = $1", [ram])).rows[0].sale_id;
    const terms = { id: "11111111-0000-4000-8000-000000000009", sale, received: 20000, buyer: "Ousmane", due: day };
    await setPrices(server, owner, farm, ram, { sale_price: 65000, sale_terms: JSON.stringify(terms) });
    await tick(at("07:00"));
    assert.deepEqual(
      (await toldWords(owner)).filter((words) => words.includes("payment")),
      [],
    );
    await claim(at("07:00"));

    await prefer(owner, { money: true });
    await prefer(worker, { money: true });
    await tick(at("20:00"));
    await tick(at("07:00", dayFrom(1)));
    const [payment] = await told(owner, "kind = 'payment'");
    assert.deepEqual([payment.words, payment.day], ["high payment late", day]);
    assert.equal(JSON.stringify(payment.details).includes("45000"), false, "no amount is ever written down");
    assert.deepEqual(await toldWords(worker, "category = 'money'"), []);
    assert.equal(
      (await told(worker, "kind = 'summary'")).some((row) => JSON.stringify(row.details).includes("Ousmane")),
      false,
    );

    // Paid: it is over.
    const paid =
      "insert into public.finance_entries (farm_id, kind, category, amount, entered_on, species, sheep_id, sale_terms_id) values ($1, 'income', 'sale', $2, $3, 'sheep', $4, $5)";
    await done(await as(owner, paid, [farm, 15000, dayFrom(1), ram, terms.id]));
    await tick(at("08:00", dayFrom(1)));
    assert.equal((await told(owner, "kind = 'payment' and resolved_at is null")).length, 1, "a part of it");
    assert.equal(Number((await server.query("select owed from private.money_owed($1, $2)", [farm, day])).rows[0].owed), 30000);
    await done(await as(owner, paid, [farm, 30000, dayFrom(1), ram, terms.id]));
    await tick(at("09:00", dayFrom(1)));
    assert.equal((await told(owner, "kind = 'payment' and resolved_at is null")).length, 0);
    await server.close();
  });

  test("the word on the money of a month comes on the first of the next one, for those who ask", async () => {
    const { server, prefer, tick, goesOut, startFrom, told } = await farmWithWork();
    await prefer(owner, { money: true, money_monthly: true });
    await prefer(worker, { money: true, money_monthly: true });
    await startFrom("2026-12-31T08:00:00Z");
    await tick("2026-12-31T08:01:00Z");
    await tick("2027-01-01T07:00:00Z");
    assert.deepEqual(await goesOut("2027-01-01T07:00:00Z"), ["owner high summary sent", "worker high summary sent", "owner normal month sent"]);
    assert.deepEqual((await told(owner, "kind = 'month'"))[0].details, { month: "2026-12" });
    await tick("2027-01-02T07:00:00Z");
    assert.equal((await told(owner, "kind = 'month'")).length, 1);
    await server.close();
  });
});

describe("the run of each minute", () => {
  test("a farm that fails is noted and holds nobody back", async () => {
    const { server, all, as, tick, goesOut, farm } = await farmWithWork();
    const poor = await createFarm(server, userC, "Broken");
    await server.query("update private.notification_people set looked_at = $1, next_at = $1 where farm_id = $2", [at("08:00", "2026-12-14"), poor]);
    await server.query("alter function private.reminder_items(uuid, date, integer) rename to true_items");
    await server.query(`create function private.reminder_items(for_farm uuid, on_day date, ahead integer default 14)
      returns table (kind text, item_key text, day date, state text, pressing boolean, person uuid, animals uuid[], asked_by text, details jsonb)
      language plpgsql stable as $$ begin
        if for_farm = '${poor}' then raise exception 'something is wrong with this farm'; end if;
        return query select * from private.true_items(for_farm, on_day, ahead);
      end $$`);
    await done(await as(userC, "insert into public.farm_tasks (farm_id, title, kind, due_on) values ($1, 'Any', 'general', $2)", [poor, day]));
    await tick(at("06:59"));
    await tick(at("07:00"));
    await tick(at("07:01"));
    assert.deepEqual(await goesOut(at("07:01")), ["owner high summary sent", "worker high summary sent"]);
    const failures = await all("select step, farm_id, message from private.notification_failures order by id");
    assert.deepEqual([...new Set(failures.map((failure) => failure.step))].sort(), ["change", "summary"]);
    assert.ok(failures.every((failure) => failure.farm_id === poor && failure.message === "something is wrong with this farm"));
    assert.equal(failures.filter((failure) => failure.step === "summary").length, 2, "once when it was planned and once at its hour, not every minute");
    assert.equal((await all("select 1 from private.farm_changes")).length, 0);
    assert.ok(farm);
    await server.close();
  });

  test("what a farm writes is written, whatever becomes of the notifications", async () => {
    const { server, farm, as } = await farmWithWork();
    await server.query("drop table private.farm_changes");
    await server.query("drop table private.notification_people");
    await done(await as(worker, "insert into public.farm_tasks (farm_id, title, kind, due_on) values ($1, 'Any', 'general', $2)", [farm, day]));
    await join(server, owner, farm, userC, "Awa");
    assert.equal((await server.query("select 1 from public.farm_members where farm_id = $1", [farm])).rows.length, 3);
    await server.close();
  });

  test("the sender is called only when something waits, with the key of the vault", async () => {
    const { server, tick, claim, settle, all } = await farmWithWork();
    await server.exec(`
      create schema vault; create table vault.decrypted_secrets (name text, decrypted_secret text);
      insert into vault.decrypted_secrets values ('reminders_url', 'https://example.test/send'), ('reminders_cron_secret', 'the key');
      create schema net; create table net.calls (url text, headers jsonb, body jsonb);
      create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer) returns bigint language sql as $$
        insert into net.calls values (url, headers, body); select 1::bigint $$;`);
    const calls = async () => (await all("select * from net.calls")).length;
    await tick(at("06:59"));
    assert.equal(await calls(), 0);
    await tick(at("07:00"));
    assert.equal(await calls(), 1);
    const [call] = await all("select * from net.calls");
    assert.deepEqual([call.url, call.headers["x-cron-secret"], call.body], ["https://example.test/send", "the key", { mode: "run" }]);
    const jobs = await claim(at("07:00"));
    await settle(
      jobs.map((job) => ({ delivery: job.delivery, ticket: `t${job.delivery}` })),
      at("07:00"),
    );
    await tick(at("07:01"));
    assert.equal(await calls(), 1, "nothing waits");
    await tick(at("07:15"));
    assert.equal(await calls(), 2, "the receipts are there to be asked for");
    await server.close();
  });

  test("a sender that cannot be called costs nobody what was written down, and is noted once in an hour", async () => {
    const { server, tick, all, toldWords } = await farmWithWork();
    await server.exec(`
      create schema vault; create table vault.decrypted_secrets (name text, decrypted_secret text);
      insert into vault.decrypted_secrets values ('reminders_url', 'https://example.test/send'), ('reminders_cron_secret', 'the key');
      create schema net;
      create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer) returns bigint language plpgsql as $$
        begin raise exception 'no way out'; end $$;`);
    for (const minute of ["06:59", "07:00", "07:01"]) await tick(at(minute));
    assert.deepEqual(await toldWords(worker), ["high care today", "normal cleaning late", "high summary sent"]);
    assert.deepEqual(await all("select step, farm_id, message from private.notification_failures"), [{ step: "sender", farm_id: null, message: "no way out" }]);
    await server.close();
  });

  test("a minute with too many changes still leaves time for the people whose hour it is", async () => {
    const { server, farm, tick, as, told, all } = await farmWithWork();
    const others = [farm, await createFarm(server, userC, "Second"), await createFarm(server, userC, "Third")];
    await tick(at("06:58"));
    await server.query("alter function private.look_again(uuid, jsonb, timestamptz) rename to true_look_again");
    await server.query(`create function private.look_again(for_farm uuid, changes jsonb, at timestamptz) returns void language plpgsql as $$ begin
      perform pg_sleep(1.5);
      perform private.true_look_again(for_farm, changes, at);
    end $$`);
    for (const one of others) {
      await done(
        await as(one === farm ? owner : userC, "insert into public.farm_tasks (farm_id, title, kind, due_on) values ($1, 'Any', 'general', $2)", [one, day]),
      );
    }
    await server.query("select private.notifications_tick($1::timestamptz, '4 seconds')", [at("07:00")]);
    assert.ok((await all("select 1 from private.farm_changes")).length > 0, "the last farm waits for the next minute");
    const summaries = [...(await told(owner, "kind = 'summary'")), ...(await told(worker, "kind = 'summary'"))];
    assert.ok(summaries.length > 0, "and the summaries have begun");
    await tick(at("07:01"));
    assert.equal((await all("select 1 from private.farm_changes")).length, 0);
    assert.deepEqual([(await told(owner, "kind = 'summary'")).length, (await told(worker, "kind = 'summary'")).length], [1, 1]);
    await server.close();
  });

  test("what somebody was told who is no longer in the farm is not kept for ever", async () => {
    const { server, farm, tick, toldWords, all } = await farmWithWork();
    await tick(at("07:00"));
    assert.deepEqual(await toldWords(worker), ["high care today", "normal cleaning late", "high summary sent"]);
    await removeMember(server, owner, farm, worker);
    await tick(at("07:05"));
    await server.query("select private.notifications_clean($1)", [at("07:00", dayFrom(91))]);
    assert.deepEqual(await toldWords(worker), []);
    assert.deepEqual(await toldWords(owner), ["high care today", "normal cleaning late"], "what still waits for somebody stays");
    await server.query("update public.farms set deleted_at = now() where id = $1", [farm]);
    await server.query("select private.notifications_clean($1)", [at("07:00", dayFrom(91))]);
    assert.equal((await all("select 1 from public.notifications")).length, 0);
    await server.close();
  });

  test("with the run of each minute turned off, the changes that wait for it do not pile up; the scheduler's own notes cost the cleaning nothing", async () => {
    const { server, farm, as, tick, all } = await farmWithWork();
    const enter = (title) => as(worker, "insert into public.farm_tasks (farm_id, title, kind, due_on) values ($1, $2, 'general', $3)", [farm, title, day]);
    await tick(at("08:02", "2026-12-14"));
    await done(await enter("Old"));
    await server.query("update private.farm_changes set at = $1", [at("08:00", "2026-12-14")]);
    await done(await enter("New"));
    await server.query("update private.farm_changes set at = $1 where at <> $2", [at("20:00"), at("08:00", "2026-12-14")]);
    // Notes that nobody may take away, as a view is.
    await server.exec(`create schema cron; create table cron.job (jobid bigint, jobname text);
      create view cron.job_run_details as select 1::bigint as jobid, now() as start_time group by 1;`);
    await server.query("select private.notifications_clean($1)", [at("02:40", dayFrom(1))]);
    const titles = await all("select t.title from private.farm_changes c join public.farm_tasks t on t.id = c.subject");
    assert.deepEqual(titles, [{ title: "New" }]);
    assert.deepEqual(
      (await all("select step from private.notification_failures")).map(({ step }) => step),
      ["clean"],
    );
    await server.close();
  });

  test("what is old is cleaned away by what the person chose, and what still waits for them stays", async () => {
    const { server, farm, tick, goesOut, prefer, toldWords, all } = await farmWithWork();
    await tick(at("07:00"));
    await goesOut(at("07:00"));
    await addUpkeepRecord(server, worker, farm, (await all("select id from public.upkeep_items"))[0].id, { done_on: day });
    await tick(at("08:00"));
    await prefer(worker, { keep_days: 30 });
    await server.query("select private.notifications_clean($1)", [at("07:00", dayFrom(31))]);
    assert.deepEqual(await toldWords(worker), ["high care today"]);
    assert.deepEqual(await toldWords(owner), ["high care today", "normal cleaning late, over", "high summary sent"]);
    await server.query("select private.notifications_clean($1)", [at("07:00", dayFrom(91))]);
    assert.deepEqual(await toldWords(owner), ["high care today"]);
    await server.close();
  });

  test("the state of the sending is there for whoever looks after the server, and for nobody else", async () => {
    const { server, tick, goesOut, sender, as } = await farmWithWork();
    await tick(at("07:00"));
    await goesOut(at("07:00"));
    const [{ health }] = await sender("select public.notification_health() as health");
    assert.deepEqual([health.waiting, health.last_day], [0, { accepted: 2 }]);
    assert.equal(health.last_run_at.slice(0, 16), "2026-12-15T07:00");
    assert.equal((await as(owner, "select public.notification_health()")).ok, false);
    assert.equal((await asRole(server, "anon", null, () => server.query("select public.notification_health()"))).ok, false);
    await server.close();
  });
});
