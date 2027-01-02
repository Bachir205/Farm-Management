// Checks that a notification that is over is only said to be done by the records of the very animals
// it was about, and of the very time that was asked for: not by the care of another animal, nor by
// a later turn of the same one, nor where nobody can tell whom it was for. On the phones of an
// owner and a worker, with a real Postgres in memory and its scheduler; the clock is the test's.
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
  addUpkeep,
  addUpkeepRecord,
  changesFor,
  done,
  newServer,
  openPhone,
  pagesFor,
} from "../../lib/sync/testing/phone-and-server.mjs";
import { dayAfter } from "../../lib/calendar-date.ts";
import { countWaiting } from "../../lib/sync/local-changes.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import { countFeed } from "../farm/feed/feed-records.ts";
import { correctHealth, readHealth, readHealthEntry, recordHealth, removeHealth } from "../sheep/health-records.ts";
import { recordLeaving, removeSheep } from "../sheep/sheep-records.ts";
import { itemsOf, readBoard } from "../tasks/task-records.ts";
import { readOutcomes } from "./notice-outcomes.ts";
import { readNotices, standingOf } from "./notification-records.ts";
import { notifiedFarm, owner, worker } from "./testing/notified-farm.mjs";

const day = "2026-12-15";
const at = (hour, on = day) => `${on}T${hour}:00Z`;
const ok = { ok: true };

let server;
before(async () => {
  server = await newServer();
});
after(() => server.close());

async function aFarm() {
  await server.query("delete from public.farms");
  await server.query("delete from private.farm_changes");
  const found = await notifiedFarm({ server });
  const { farm } = found;
  const clock = { today: day, hour: 8 };
  for (const person of [owner, worker]) await found.phone(person);
  const phoneOf = async (person) => {
    const db = await openPhone();
    const calls = { fetchPage: pagesFor(server, person), sendChange: changesFor(server, person) };
    const connect = async () => assert.deepEqual(await syncAccount(db, calls, person), ok);
    await connect();
    // What the list behind the bell has of one kind: whom it is about, its day, how far it is, and what became of it.
    const list = async (kind = "care") => {
      const standing = standingOf(await readBoard(db, farm, clock.today));
      const notices = (await readNotices(db, farm, person, standing)).filter((notice) => notice.kind === kind);
      const outcomes = await readOutcomes(db, farm, notices, standing);
      return notices.map((notice) => `${notice.day} ${notice.stage}: ${notice.isOver ? outcomes[notice.id] : "waits"}`).sort();
    };
    const gives = (sheepId, values = {}) =>
      recordHealth(db, {
        ...{
          id: randomUUID(),
          farmId: farm,
          userId: person,
          sheepId,
          kind: "vaccination",
          title: "PPR",
          day,
          nextDueOn: null,
          withdrawalUntil: null,
          notes: null,
        },
        ...values,
      });
    // Corrects an event as its form does.
    const corrects = async (id, change) => {
      const opened = await readHealthEntry(db, farm, id);
      const { kind, title, day: on, nextDueOn, withdrawalUntil, notes } = opened;
      return correctHealth(db, farm, id, { kind, title, day: on, nextDueOn, withdrawalUntil, notes, ...change, opened });
    };
    return { person, db, connect, list, gives, corrects };
  };
  const sheep = async (tag, values = {}) => addSheep(server, owner, farm, { tag_number: tag, ...values });
  // Due on that day, from a vaccination in June.
  const isDue = (sheepId, on = day, values = {}) =>
    addHealthRecord(server, owner, farm, sheepId, { title: "PPR", recorded_on: "2026-06-15", next_due_on: on, ...values });
  const begins = async () => {
    await found.startAt();
    await found.ticks("2026-12-14T08:01:00Z", at("07:00"));
  };
  // Everybody is in step, and the scheduler has looked at the farm in between, twice.
  const inStep = async (...phones) => {
    for (const phone of phones) await phone.connect();
    clock.hour += 1;
    const hour = String(clock.hour).padStart(2, "0");
    await found.ticks(at(`${hour}:00`, clock.today), at(`${hour}:20`, clock.today));
    for (const phone of [...phones, ...phones]) await phone.connect();
  };
  // The next day, with its summary of the morning.
  const nextMorning = async (...phones) => {
    clock.today = dayAfter(clock.today, 1);
    clock.hour = 7;
    await found.tick(at("07:00", clock.today));
    for (const phone of phones) await phone.connect();
  };
  const everywhere = async (phones, expected, kind = "care", note = undefined) => {
    for (const phone of phones) {
      assert.deepEqual(await phone.list(kind), expected, note);
      assert.deepEqual(await countWaiting(phone.db, phone.person), { waiting: 0, refused: 0 });
    }
  };
  return { ...found, phoneOf, sheep, isDue, begins, inStep, nextMorning, everywhere };
}
const bothPhones = async (found) => [await found.phoneOf(owner), await found.phoneOf(worker)];

describe("the notification of a care", () => {
  test("stays inactive when its day was moved and another animal got that product on the old one", async () => {
    const found = await aFarm();
    const { farm, sheep, isDue, begins, inStep, everywhere } = found;
    const [samba, awa] = [await sheep("014"), await sheep("020")];
    const asked = await isDue(samba);
    await begins();
    const phones = await bothPhones(found);
    const [mine, theirs] = phones;
    await everywhere(phones, ["2026-12-15 today: waits"]);
    assert.deepEqual(await mine.corrects(asked, { nextDueOn: "2026-12-17" }), ok);
    await inStep(...phones);
    const moved = await mine.list();
    assert.deepEqual(moved, ["2026-12-15 today: unknown"]);
    assert.deepEqual(await theirs.gives(awa), ok);
    await inStep(theirs, mine);
    await everywhere(phones, moved);
    for (const phone of phones) {
      assert.deepEqual(
        (await readHealth(phone.db, farm, samba)).map((event) => [event.day, event.nextDueOn]),
        [["2026-06-15", "2026-12-17"]],
      );
      const [due] = (await readBoard(phone.db, farm, day)).week.filter((item) => item.source === "health");
      assert.deepEqual([due.day, due.animals.map((animal) => animal.tag)], ["2026-12-17", ["014"]], "the new day stands");
    }
    // Given on the new day, it is the turn of that day, and not of the one that was given up.
    assert.deepEqual(await theirs.gives(samba, { day: "2026-12-17" }), ok);
    await inStep(theirs, mine);
    await everywhere(phones, moved);
  });

  test("is done once that animal got that product, whoever notes it, at once on the phone where it is noted", async () => {
    const found = await aFarm();
    const { sheep, isDue, begins, inStep, nextMorning, everywhere } = found;
    const samba = await sheep("014");
    await isDue(samba);
    await begins();
    const phones = await bothPhones(found);
    const [mine, theirs] = phones;
    // A product of another name, or of another kind, is none of it.
    assert.deepEqual(await theirs.gives(samba, { title: "Sheep pox" }), ok);
    assert.deepEqual(await theirs.gives(samba, { kind: "deworming" }), ok);
    await inStep(theirs, mine);
    await everywhere(phones, ["2026-12-15 today: waits"]);
    assert.deepEqual(await theirs.gives(samba, { title: " ppr ", nextDueOn: "2027-06-15" }), ok);
    assert.deepEqual(
      [await theirs.list(), await mine.list()],
      [["2026-12-15 today: done"], ["2026-12-15 today: waits"]],
      "the other phone has not heard of it",
    );
    await inStep(theirs, mine);
    await everywhere(phones, ["2026-12-15 today: done"]);
    // It stays done when the next turn is moved, and when somebody else gets that product.
    const [last] = (await readHealth(mine.db, found.farm, samba)).filter((event) => event.nextDueOn === "2027-06-15");
    assert.deepEqual(await mine.corrects(last.id, { nextDueOn: "2027-07-01" }), ok);
    await inStep(mine, theirs);
    await everywhere(phones, ["2026-12-15 today: done"]);
    // Taken back, it is to do again. The next morning tells of it anew.
    assert.deepEqual(await removeHealth(mine.db, found.farm, last.id), ok);
    await inStep(mine, theirs);
    await everywhere(phones, ["2026-12-15 today: open"]);
    await nextMorning(...phones);
    await everywhere(phones, ["2026-12-15 late: waits", "2026-12-15 today: replaced"]);
    assert.deepEqual(await theirs.gives(samba, { day: "2026-12-16" }), ok);
    await inStep(theirs, mine);
    await everywhere(phones, ["2026-12-15 late: done", "2026-12-15 today: done"]);
  });

  for (const [name, becomes, expected] of [
    ["each of them got it", null, "done"],
    ["one of them was put off", "moved", "unknown"],
    ["one of them was no longer due", "cancelled", "unknown"],
    ["one of them was sold before it", "sold", "unknown"],
    ["one of them was a mistake", "removed", "unknown"],
  ]) {
    test(`for several animals: ${name}: ${expected}`, async () => {
      const found = await aFarm();
      const { farm, sheep, isDue, begins, inStep, everywhere, told } = found;
      const animals = [await sheep("014"), await sheep("020"), await sheep("031")];
      const records = [];
      for (const animal of animals) records.push(await isDue(animal));
      await begins();
      const phones = await bothPhones(found);
      const [mine, theirs] = phones;
      await everywhere(phones, ["2026-12-15 today: waits"]);
      assert.deepEqual(await theirs.gives(animals[0]), ok);
      await inStep(theirs, mine);
      await everywhere(phones, ["2026-12-15 today: waits"], "care", "two of them are still due");
      assert.equal((await told(owner, "kind = 'care' and resolved_at is null")).at(-1).details.count, 2);
      assert.deepEqual(await mine.gives(animals[1]), ok);
      if (becomes === null) assert.deepEqual(await mine.gives(animals[2]), ok);
      if (becomes === "moved") assert.deepEqual(await mine.corrects(records[2], { nextDueOn: "2026-12-18" }), ok);
      if (becomes === "cancelled") assert.deepEqual(await mine.corrects(records[2], { nextDueOn: null }), ok);
      if (becomes === "sold") assert.deepEqual(await recordLeaving(mine.db, farm, animals[2], { kind: "sold", day }), ok);
      if (becomes === "removed") assert.deepEqual(await removeSheep(mine.db, farm, animals[2]), ok);
      await inStep(mine, theirs);
      await everywhere(phones, [`2026-12-15 today: ${expected}`]);
    });
  }

  test("for several animals: one of them was put off while it stood, and the others got it after that: unknown", async () => {
    const found = await aFarm();
    const { sheep, isDue, begins, inStep, everywhere, told } = found;
    const animals = [await sheep("014"), await sheep("020"), await sheep("031")];
    const records = [];
    for (const animal of animals) records.push(await isDue(animal));
    await begins();
    const phones = await bothPhones(found);
    const [mine, theirs] = phones;
    assert.deepEqual(await mine.corrects(records[2], { nextDueOn: "2026-12-18" }), ok);
    await inStep(mine, theirs);
    // What it says goes by those who are left. For whom it was stays with it.
    const [row] = await told(owner, "kind = 'care' and resolved_at is null");
    assert.equal(row.details.count, 2);
    const kept = (await server.query("select animals from public.notifications where kind = 'care'")).rows.map((one) => one.animals);
    assert.deepEqual([...new Set(kept)], [[...animals].sort().join(" ")]);
    for (const animal of animals.slice(0, 2)) assert.deepEqual(await theirs.gives(animal), ok);
    await inStep(theirs, mine);
    await everywhere(phones, ["2026-12-15 today: unknown"]);
  });

  test("a care that somebody still has to check says nothing of an animal that has left since", async () => {
    const found = await aFarm();
    const { farm, sheep, isDue, begins, inStep, everywhere } = found;
    const samba = await sheep("014");
    await isDue(samba);
    await begins();
    const phones = await bothPhones(found);
    const [mine, theirs] = phones;
    assert.deepEqual(await theirs.gives(samba), ok);
    await theirs.connect();
    const days = { wasDue: null, nowDue: null, wasUntil: null, nowUntil: null };
    await server.query("update public.sheep_health_records set plan_review = $2 where sheep_id = $1 and recorded_on = $3", [
      samba,
      JSON.stringify({ id: randomUUID(), ...days, wasKind: "vaccination", wasTitle: "PPR", nowKind: null, nowTitle: null }),
      day,
    ]);
    await mine.connect();
    assert.deepEqual(await recordLeaving(mine.db, farm, samba, { kind: "sold", day }), ok);
    await inStep(mine, theirs);
    await everywhere(phones, ["2026-12-15 today: unknown"]);
  });

  test("for several animals: what one of them got is only counted once somebody has said what it was", async () => {
    const found = await aFarm();
    const { farm, sheep, isDue, begins, inStep, everywhere, prefer } = found;
    const animals = [await sheep("014"), await sheep("020")];
    for (const animal of animals) await isDue(animal);
    await begins();
    const phones = await bothPhones(found);
    const [mine, theirs] = phones;
    for (const animal of animals) assert.deepEqual(await theirs.gives(animal), ok);
    await theirs.connect();
    // The plan of the second one was another one by then: its event waits for an answer.
    const days = { wasDue: null, nowDue: null, wasUntil: null, nowUntil: null };
    await server.query("update public.sheep_health_records set plan_review = $2 where sheep_id = $1 and recorded_on = $3", [
      animals[1],
      JSON.stringify({ id: randomUUID(), ...days, wasKind: "vaccination", wasTitle: "PPR", nowKind: null, nowTitle: null }),
      day,
    ]);
    await inStep(mine, theirs);
    await everywhere(phones, ["2026-12-15 today: waits"], "care", "the reminder stands until then");
    for (const person of [owner, worker]) await prefer(person, { health: false });
    await inStep(mine, theirs);
    await everywhere(phones, ["2026-12-15 today: open"], "care", "nobody is told any more, and it is still open");
    const [event] = (await readHealth(mine.db, farm, animals[1])).filter((one) => one.day === day);
    assert.deepEqual(await mine.corrects(event.id, { confirmReview: event.review }), ok);
    await inStep(mine, theirs);
    await everywhere(phones, ["2026-12-15 today: done"]);
  });

  test("of an earlier turn is not done by a later one of the same animal", async () => {
    const found = await aFarm();
    const { sheep, isDue, begins, inStep, everywhere } = found;
    const samba = await sheep("014");
    const asked = await isDue(samba);
    await begins();
    const phones = await bothPhones(found);
    const [mine, theirs] = phones;
    // Nobody wants it any more. Months later the animal gets it all the same.
    assert.deepEqual(await mine.corrects(asked, { nextDueOn: null }), ok);
    await inStep(mine, theirs);
    await everywhere(phones, ["2026-12-15 today: unknown"]);
    assert.deepEqual(await mine.gives(samba, { day: "2027-06-15" }), ok);
    await inStep(mine, theirs);
    await everywhere(phones, ["2026-12-15 today: unknown"]);
  });

  test("is not done by another animal that has its number by now, nor still to do for it", async () => {
    const found = await aFarm();
    const { farm, sheep, isDue, begins, inStep, nextMorning, everywhere, told } = found;
    const wrong = await sheep("014");
    await isDue(wrong);
    await begins();
    const phones = await bothPhones(found);
    const [mine, theirs] = phones;
    await everywhere(phones, ["2026-12-15 today: waits"]);
    assert.deepEqual(await removeSheep(mine.db, farm, wrong), ok);
    await inStep(mine, theirs);
    await everywhere(phones, ["2026-12-15 today: unknown"]);
    // Entered again under the same number, due on the same day for the same product: the same key, and another animal.
    const right = await sheep("014");
    await isDue(right);
    await inStep(mine, theirs);
    await everywhere(phones, ["2026-12-15 today: unknown"]);
    await nextMorning(...phones);
    await everywhere(phones, ["2026-12-15 late: waits", "2026-12-15 today: unknown"], "care", "nor has the new word taken its place");
    assert.deepEqual(await mine.gives(right, { day: "2026-12-16" }), ok);
    await inStep(mine, theirs);
    await everywhere(phones, ["2026-12-15 late: done", "2026-12-15 today: unknown"]);
    assert.deepEqual(
      (await told(owner, "kind = 'care'")).map((row) => row.details.tag),
      ["014", "014"],
    );
  });

  test("written down before the app knew for whom it was says nothing of what became of it", async () => {
    const found = await aFarm();
    const { sheep, isDue, begins, inStep, everywhere } = found;
    const samba = await sheep("014");
    await isDue(samba);
    await begins();
    await server.query("update public.notifications set animals = null where kind = 'care'");
    const phones = await bothPhones(found);
    const [mine, theirs] = phones;
    await everywhere(phones, ["2026-12-15 today: waits"]);
    assert.deepEqual(await mine.gives(samba), ok);
    await inStep(mine, theirs);
    await everywhere(phones, ["2026-12-15 today: unknown"], "care", "it may have been for others too, when it was told");
  });

  test("written down before the app knew for whom it was is still to do where it names the one that waits", async () => {
    const found = await aFarm();
    const { sheep, isDue, begins, inStep, everywhere, prefer } = found;
    const [samba, awa] = [await sheep("014"), await sheep("020")];
    await isDue(samba);
    for (const animal of [samba, awa]) await isDue(animal, day, { title: "Sheep pox" });
    await begins();
    await server.query("update public.notifications set animals = null where kind = 'care'");
    const phones = await bothPhones(found);
    await everywhere(phones, ["2026-12-15 today: waits", "2026-12-15 today: waits"]);
    for (const person of [owner, worker]) await prefer(person, { health: false });
    await inStep(...phones);
    await everywhere(phones, ["2026-12-15 today: open", "2026-12-15 today: unknown"], "care", "of two animals it does not say which");
  });
});

// Which entry of the card asked. An event of September asked for the 15th of December. That day was moved,
// and somebody entered an old event since that had named the 15th as well: it is no answer to anything.
describe("what was asked for by one entry of the card", () => {
  const sept = "2026-09-15";
  const newDay = "2026-12-17";
  const cardOf = async (phone, farm, animal) => (await readHealth(phone.db, farm, animal)).map((event) => [event.day, event.nextDueOn]);
  const dueDays = async (phone, farm) =>
    itemsOf(await readBoard(phone.db, farm, day))
      .filter((item) => item.source === "health")
      .map((item) => [item.day, item.animals.map((animal) => animal.tag)]);

  for (const who of ["owner", "worker"]) {
    test(`is not done by an older one that is entered since, whoever enters it and takes it back (${who})`, async () => {
      const found = await aFarm();
      const { farm, sheep, isDue, begins, inStep, everywhere } = found;
      const samba = await sheep("014");
      const asked = await isDue(samba, day, { recorded_on: sept });
      await begins();
      const phones = await bothPhones(found);
      const [mine, theirs] = phones;
      await everywhere(phones, ["2026-12-15 today: waits"]);
      assert.deepEqual(await mine.corrects(asked, { nextDueOn: newDay }), ok);
      assert.deepEqual(await mine.list(), ["2026-12-15 today: unknown"], "at once on the phone that moved it");
      await inStep(...phones);
      await everywhere(phones, ["2026-12-15 today: unknown"]);

      const enters = who === "owner" ? mine : theirs;
      const old = randomUUID();
      assert.deepEqual(await enters.gives(samba, { id: old, day: "2026-06-15", nextDueOn: day }), ok);
      assert.deepEqual(await enters.list(), ["2026-12-15 today: unknown"], "nor before it is sent");
      await inStep(enters, ...phones);
      await everywhere(phones, ["2026-12-15 today: unknown"]);
      for (const phone of phones) {
        assert.deepEqual(await dueDays(phone, farm), [[newDay, ["014"]]], "what is to do is to do on the new day");
        assert.deepEqual(
          await cardOf(phone, farm, samba),
          [
            [sept, newDay],
            ["2026-06-15", day],
          ],
          "the card has what was entered, and nothing else",
        );
      }
      // Sent again and looked at again, it is the same.
      await inStep(...phones);
      await everywhere(phones, ["2026-12-15 today: unknown"]);
      assert.deepEqual(await removeHealth(enters.db, farm, old), ok);
      assert.deepEqual(await enters.list(), ["2026-12-15 today: unknown"]);
      await inStep(enters, ...phones);
      await everywhere(phones, ["2026-12-15 today: unknown"]);
      for (const phone of phones) assert.deepEqual(await cardOf(phone, farm, samba), [[sept, newDay]]);
    });

    test(`is not done by it either when the day is moved in the same moment on the other phone (${who} syncs first)`, async () => {
      const found = await aFarm();
      const { farm, sheep, isDue, begins, inStep, nextMorning, everywhere } = found;
      const samba = await sheep("014");
      const asked = await isDue(samba, day, { recorded_on: sept });
      await begins();
      const phones = await bothPhones(found);
      const [mine, theirs] = phones;
      assert.deepEqual(await mine.corrects(asked, { nextDueOn: newDay }), ok);
      assert.deepEqual(await theirs.gives(samba, { day: "2026-06-15", nextDueOn: day }), ok);
      await inStep(...(who === "owner" ? phones : [theirs, mine]));
      await everywhere(phones, ["2026-12-15 today: unknown"]);

      // The day it was moved to has a notification of its own, and that one is done by the care of that day.
      await nextMorning(...phones);
      await nextMorning(...phones);
      const waits = (await mine.list()).filter((line) => line.startsWith(newDay));
      assert.ok(waits.includes("2026-12-17 today: waits"), waits.join(", "));
      assert.deepEqual(await theirs.gives(samba, { day: newDay }), ok);
      await inStep(theirs, mine);
      for (const phone of phones) {
        const list = await phone.list();
        assert.ok(list.includes("2026-12-17 today: done") && list.includes("2026-12-15 today: unknown"), list.join(", "));
        assert.deepEqual(await dueDays(phone, farm), []);
      }
    });
  }

  // From September to December: the middle is the end of October. What was given nearer to the day is for
  // that day, however late this phone or the farm hears of it. What is nearer to the care before, or to the
  // turn after that, may have been something else: nobody says so.
  for (const [givenOn, expected, why] of [
    ["2026-12-15", "done", "on its day"],
    ["2026-12-09", "done", "some days before it, noted without a connection"],
    ["2026-11-20", "done", "weeks before it, and the farm hears of it now"],
    ["2026-10-02", "unknown", "two weeks after the one that asked"],
    ["2027-01-10", "done", "weeks late"],
    ["2027-03-12", "unknown", "when the next one would have been due"],
  ]) {
    test(`is ${expected} by what was given ${why}`, async () => {
      const found = await aFarm();
      const { sheep, isDue, begins, inStep, everywhere } = found;
      const samba = await sheep("014");
      await isDue(samba, day, { recorded_on: sept });
      await begins();
      const phones = await bothPhones(found);
      const [mine, theirs] = phones;
      assert.deepEqual(await theirs.gives(samba, { day: givenOn, nextDueOn: "2027-06-15" }), ok);
      assert.deepEqual(await theirs.list(), [`2026-12-15 today: ${expected}`]);
      await inStep(theirs, mine);
      await everywhere(phones, [`2026-12-15 today: ${expected}`]);
    });
  }

  test("stays done when somebody enters since what was given in between", async () => {
    const found = await aFarm();
    const { sheep, isDue, begins, inStep, everywhere } = found;
    const samba = await sheep("014");
    await isDue(samba, day, { recorded_on: sept });
    await begins();
    const phones = await bothPhones(found);
    const [mine, theirs] = phones;
    assert.deepEqual(await theirs.gives(samba, { nextDueOn: "2027-06-15" }), ok);
    await inStep(theirs, mine);
    await everywhere(phones, ["2026-12-15 today: done"]);
    assert.deepEqual(await mine.gives(samba, { day: "2026-10-02" }), ok);
    await inStep(mine, theirs);
    await everywhere(phones, ["2026-12-15 today: done"], "care", "it was given on the day that was asked for");
  });

  test("is not done by the same care, noted once more by somebody else", async () => {
    const found = await aFarm();
    const { sheep, isDue, begins, inStep, everywhere } = found;
    const samba = await sheep("014");
    await isDue(samba, day, { recorded_on: sept });
    await begins();
    const phones = await bothPhones(found);
    const [mine, theirs] = phones;
    // Two people noted the vaccination of September. The word of the second one comes months later, and plans nothing.
    assert.deepEqual(await theirs.gives(samba, { day: sept }), ok);
    await inStep(theirs, mine);
    await everywhere(phones, ["2026-12-15 today: unknown"]);
  });

  test("goes by the entry that asks now, where a later one asks for the same day, until that one is moved too", async () => {
    for (const isLookedAt of [true, false]) {
      const found = await aFarm();
      const { sheep, isDue, begins, inStep, everywhere, all } = found;
      const samba = await sheep("014");
      const first = await isDue(samba, day, { recorded_on: sept });
      await begins();
      const phones = await bothPhones(found);
      const [mine, theirs] = phones;
      const askedBy = async () => [...new Set((await all("select asked_by from public.notifications where kind = 'care'")).map((row) => row.asked_by))];
      assert.deepEqual(await askedBy(), [`${samba}/${first}`]);
      const second = randomUUID();
      assert.deepEqual(await theirs.gives(samba, { id: second, day: "2026-11-20", nextDueOn: day }), ok);
      if (isLookedAt) {
        await inStep(theirs, mine);
        await everywhere(phones, ["2026-12-15 today: waits"]);
        assert.deepEqual(await askedBy(), [`${samba}/${second}`]);
      }
      assert.deepEqual(await theirs.corrects(second, { nextDueOn: newDay }), ok);
      await inStep(theirs, mine);
      // Nobody was vaccinated since. Where the farm never knew that the second one asked for that day, it is
      // the care that the first one asked for, some weeks early.
      await everywhere(phones, [`2026-12-15 today: ${isLookedAt ? "unknown" : "done"}`]);
    }
  });

  for (const [name, change, expected] of [
    ["each of them got it", null, "done"],
    ["one of them was put off, and has an older entry of that day", "historical", "unknown"],
    ["the entry of one of them was taken back", "takenBack", "unknown"],
    ["the entry of one of them says another product by now", "another", "unknown"],
  ]) {
    test(`of several animals: ${name}: ${expected}`, async () => {
      const found = await aFarm();
      const { farm, sheep, isDue, begins, inStep, everywhere } = found;
      const animals = [await sheep("014"), await sheep("020"), await sheep("031")];
      const entries = [];
      for (const animal of animals) entries.push(await isDue(animal, day, { recorded_on: sept }));
      await begins();
      const phones = await bothPhones(found);
      const [mine, theirs] = phones;
      for (const animal of animals.slice(0, 2)) assert.deepEqual(await theirs.gives(animal), ok);
      await inStep(theirs, mine);
      await everywhere(phones, ["2026-12-15 today: waits"], "care", "one of them is still due");
      if (change === null) assert.deepEqual(await theirs.gives(animals[2]), ok);
      if (change === "historical") {
        assert.deepEqual(await mine.corrects(entries[2], { nextDueOn: newDay }), ok);
        assert.deepEqual(await theirs.gives(animals[2], { day: "2026-06-15", nextDueOn: day }), ok);
      }
      if (change === "takenBack") assert.deepEqual(await removeHealth(mine.db, farm, entries[2]), ok);
      if (change === "another") assert.deepEqual(await mine.corrects(entries[2], { title: "Sheep pox" }), ok);
      await inStep(mine, theirs);
      await everywhere(phones, [`2026-12-15 today: ${expected}`]);
      if (change === null) {
        // Taken back for one of them, it is to do for that one again.
        const [event] = (await readHealth(mine.db, farm, animals[1])).filter((one) => one.day === day);
        assert.deepEqual(await removeHealth(mine.db, farm, event.id), ok);
        await inStep(mine, theirs);
        await everywhere(phones, ["2026-12-15 today: open"]);
      }
    });
  }

  test("is of one animal where two of its entries ask for one day, and goes by the one that nobody has to check", async () => {
    const found = await aFarm();
    const { farm, sheep, isDue, begins, everywhere, all, told } = found;
    const samba = await sheep("014");
    const settled = await isDue(samba, day, { recorded_on: sept });
    const days = { wasDue: null, nowDue: null, wasUntil: null, nowUntil: null };
    const review = JSON.stringify({ id: randomUUID(), ...days, wasKind: "vaccination", wasTitle: "PPR", nowKind: null, nowTitle: null });
    await server.query("update public.sheep_health_records set plan_review = $2 where id = $1", [
      await isDue(samba, day, { recorded_on: "2026-11-20" }),
      review,
    ]);
    await begins();
    const phones = await bothPhones(found);
    await everywhere(phones, ["2026-12-15 today: waits"]);
    const rows = await all("select animals, asked_by from public.notifications where kind = 'care'");
    for (const row of rows) assert.deepEqual(row, { animals: samba, asked_by: `${samba}/${settled}` });
    assert.equal((await told(owner, "kind = 'care'"))[0].details.count, 1);
    for (const phone of phones) assert.deepEqual(await dueDays(phone, farm), [[day, ["014"]]], "the phone counts it once as well");
  });

  test("is unknown where it was written down before the app knew what had asked, whatever was given since", async () => {
    const found = await aFarm();
    const { sheep, isDue, begins, inStep, everywhere } = found;
    const samba = await sheep("014");
    await isDue(samba, day, { recorded_on: sept });
    await begins();
    await server.query("update public.notifications set asked_by = null where kind = 'care'");
    const phones = await bothPhones(found);
    const [mine, theirs] = phones;
    await everywhere(phones, ["2026-12-15 today: waits"]);
    assert.deepEqual(await theirs.gives(samba), ok);
    await inStep(theirs, mine);
    await everywhere(phones, ["2026-12-15 today: unknown"]);
  });

  test("is settled for a ewe by the mating that it was expected of, and not by an older one that is entered since", async () => {
    const found = await aFarm();
    const { farm, sheep, begins, inStep } = found;
    const nogaye = await sheep("E-1");
    const mating = await addMating(server, owner, farm, nogaye, { mated_on: "2026-07-18", expected_lambing_on: day });
    await begins();
    const phones = await bothPhones(found);
    const change = (id, set, values) => server.query(`update public.sheep_matings set ${set} where id = $1`, [id, ...values]);
    await change(mating, "expected_lambing_on = $2", ["2026-12-20"]);
    await inStep(...phones);
    const ofThatDay = async (phone) => (await phone.list("lambing")).filter((line) => line.startsWith(day));
    for (const phone of phones) assert.deepEqual(await ofThatDay(phone), ["2026-12-15 today: unknown"]);
    // Somebody enters what was in the notebook: a mating of before, whose lambs came long ago.
    const old = await addMating(server, worker, farm, nogaye, {
      ...{ mated_on: "2026-07-01", expected_lambing_on: day, status: "lambed", lambed_on: "2026-12-01" },
    });
    await inStep(...phones);
    for (const phone of phones) assert.deepEqual(await ofThatDay(phone), ["2026-12-15 today: unknown"]);
    await change(old, "deleted_at = $2", [at("10:30")]);
    await inStep(...phones);
    for (const phone of phones) assert.deepEqual(await ofThatDay(phone), ["2026-12-15 today: unknown"]);
  });
});

describe("the notifications of the other kinds", () => {
  test("a lambing is settled by the ewes that it was about, and not by others of that day", async () => {
    const found = await aFarm();
    const { farm, sheep, begins, inStep, everywhere } = found;
    const [nogaye, awa] = [await sheep("E-1"), await sheep("E-2")];
    const mating = await addMating(server, owner, farm, nogaye, { expected_lambing_on: day });
    await begins();
    const phones = await bothPhones(found);
    await everywhere(phones, ["2026-12-15 today: waits"], "lambing");
    const change = (id, set, values) => server.query(`update public.sheep_matings set ${set} where id = $1`, [id, ...values]);
    await change(mating, "expected_lambing_on = $2", ["2026-12-20"]);
    await addMating(server, owner, farm, awa, { expected_lambing_on: day, status: "lambed", lambed_on: day });
    await inStep(...phones);
    for (const phone of phones) assert.equal((await phone.list("lambing")).includes("2026-12-15 today: unknown"), true);
    // Put back to that day, she lambs.
    await change(mating, "expected_lambing_on = $2", [day]);
    await inStep(...phones);
    await change(mating, "status = 'lambed', lambed_on = $2", [day]);
    await inStep(...phones);
    for (const phone of phones) {
      assert.equal(
        (await phone.list("lambing")).filter((line) => line.startsWith(day)).every((line) => line.endsWith("settled")),
        true,
        (await phone.list("lambing")).join(", "),
      );
    }
  });

  test("a stock that was counted again was not bought", async () => {
    const found = await aFarm();
    const { farm, begins, inStep, everywhere } = found;
    const hay = await addFeedItem(server, owner, farm, { name: "Hay" });
    await addFeedMovement(server, owner, farm, hay, { kind: "purchase", quantity: 40, recorded_on: "2026-12-05" });
    await addFeedMovement(server, owner, farm, hay, { quantity: 40, recorded_on: "2026-12-10" });
    await begins();
    const phones = await bothPhones(found);
    const [mine] = phones;
    const empty = (await mine.list("feed")).map((line) => line.replace("waits", "unknown"));
    assert.equal(empty.length, 1);
    const count = { farmId: farm, itemId: hay, userId: owner, onHand: 600, day, id: randomUUID() };
    assert.deepEqual(await countFeed(mine.db, count), ok);
    await inStep(...phones);
    await everywhere(phones, empty, "feed");
    await addFeedMovement(server, worker, farm, hay, { kind: "purchase", quantity: 10, recorded_on: "2026-12-16" });
    await inStep(...phones);
    await everywhere(
      phones,
      empty.map((line) => line.replace("unknown", "settled")),
      "feed",
    );
  });

  test("a cleaning that was put off is not done on its old day, and one that was done stays so when its days change", async () => {
    const found = await aFarm();
    const { farm, begins, inStep, everywhere } = found;
    const [putOff, cleaned] = [
      await addUpkeep(server, owner, farm, { name: "Shelter A", every_days: 14, first_due_on: day }),
      await addUpkeep(server, owner, farm, { name: "Shelter B", every_days: 14, first_due_on: day }),
    ];
    await begins();
    const phones = await bothPhones(found);
    await everywhere(phones, ["2026-12-15 today: waits", "2026-12-15 today: waits"], "cleaning");
    await server.query("update public.upkeep_items set first_due_on = '2026-12-19' where id = $1", [putOff]);
    await addUpkeepRecord(server, worker, farm, cleaned, { done_on: day });
    await inStep(...phones);
    await everywhere(phones, ["2026-12-15 today: done", "2026-12-15 today: unknown"], "cleaning");
    await addUpkeepRecord(server, worker, farm, putOff, { done_on: "2026-12-19" });
    await server.query("update public.upkeep_items set every_days = 10 where id = $1", [cleaned]);
    await inStep(...phones);
    await everywhere(phones, ["2026-12-15 today: done", "2026-12-15 today: unknown"], "cleaning");
  });

  test("a breakdown that was a mistake is not repaired by the repair of a later one", async () => {
    const found = await aFarm();
    const { farm, begins, inStep, nextMorning, everywhere, as } = found;
    const mill = await addUpkeep(server, owner, farm, { kind: "equipment", name: "Mill", every_days: null });
    const mistake = await addUpkeepRecord(server, owner, farm, mill, { kind: "problem", done_on: day, created_at: at("06:00") });
    await begins();
    const phones = await bothPhones(found);
    await everywhere(phones, ["2026-12-15 broken: waits"], "repair");
    await done(await as(owner, "update public.upkeep_records set deleted_at = $2 where id = $1", [mistake, at("08:00")]));
    await inStep(...phones);
    await everywhere(phones, ["2026-12-15 broken: unknown"], "repair");
    await addUpkeepRecord(server, owner, farm, mill, { kind: "problem", done_on: "2026-12-16", created_at: at("05:00", "2026-12-16") });
    await nextMorning(...phones);
    await everywhere(phones, ["2026-12-15 broken: unknown", "2026-12-16 broken: waits"], "repair");
    await addUpkeepRecord(server, owner, farm, mill, { kind: "repair", done_on: "2026-12-16", created_at: at("08:00", "2026-12-16") });
    await inStep(...phones);
    await everywhere(phones, ["2026-12-15 broken: unknown", "2026-12-16 broken: done"], "repair");
  });
});
