// Checks that a mating is never taken for a gestation: how the ewes are counted, grouped and
// reminded of, on the phones and on the server, as one of them goes from mated to carrying, to
// nothing, or to her lambing; which day of a mating a person said, and which one was worked out
// from the birth; and what is said of a lambing before its day, on it and after it.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { sayLine } from "../../../supabase/functions/send-reminders/words.ts";
import { asUser } from "../../../supabase/tests/server-database.mjs";
import { farmWithPhones, nothingWaits, ok } from "../../lib/sync/testing/farm-with-phones.mjs";
import { addMating, addSheep, done, newServer, serverRows } from "../../lib/sync/testing/phone-and-server.mjs";
import { readGroupCounts } from "../farm/feed/feed-rations.ts";
import { readFlockReport } from "../farm/reports/report-records.ts";
import { reminderItems } from "../notifications/reminder-items.ts";
import { noticeWordsIn } from "../notifications/notification-words.ts";
import { textsIn } from "../notifications/testing/app-texts.mjs";
import { readBoard } from "../tasks/task-records.ts";
import {
  breedingSummary,
  correctMating,
  estimatedMatingDay,
  gestationOf,
  readCarrying,
  readMatingEntry,
  readMatings,
  recordBirth,
  recordMating,
} from "./breeding-records.ts";
import { countFlock, readFlock } from "./sheep-records.ts";

const today = "2026-12-15";
let server;
before(async () => {
  server = await newServer();
});
after(() => server.close());

// Everything that speaks of the ewes, on one phone, with what the server would tell of them.
async function everywhere({ db }, farm) {
  const carrying = await readCarrying(db, farm);
  const flock = countFlock(await readFlock(db, farm), today, carrying);
  const herd = breedingSummary(await readMatings(db, farm), today);
  const group = await readGroupCounts(db, farm, today);
  const report = (await readFlockReport(db, farm, "2026-12", today)).counts;
  const [line] = reminderItems(await readBoard(db, farm, today)).filter((item) => item.kind === "lambing");
  const { rows } = await server.query("select details from private.reminder_items($1, $2::date) where kind = 'lambing'", [farm, today]);
  return {
    flock: [flock.pregnant, flock.mated],
    herd: [herd.confirmed, herd.unconfirmed],
    group: [group.matedOrPregnant, group.carrying.confirmed, group.carrying.unconfirmed],
    report: [report.pregnant, report.mated],
    told: line?.details ?? null,
    farmTells: rows[0]?.details ?? null,
  };
}
const counted = (confirmed, unconfirmed) => ({
  flock: [confirmed, unconfirmed],
  herd: [confirmed, unconfirmed],
  group: [confirmed + unconfirmed, confirmed, unconfirmed],
  report: [confirmed, unconfirmed],
});

describe("a mating and a gestation", () => {
  test("two that are confirmed and one that is not are two and one, and three in the group they are fed in", async () => {
    const found = await farmWithPhones(server);
    const { owner, farm, phone } = found;
    const ewes = [];
    for (const tag of ["011", "012", "031"]) ewes.push(await addSheep(server, owner, farm, { tag_number: tag, birth_date: "2024-01-01" }));
    for (const [index, ewe] of ewes.entries()) {
      await addMating(server, owner, farm, ewe, { mated_on: "2026-07-25", expected_lambing_on: "2026-12-22", status: index < 2 ? "pregnant" : "mated" });
    }
    const [mine, theirs] = [await phone(owner), await phone(found.worker)];
    const told = { count: 3, tags: ["011", "012", "031"], unconfirmed: 1 };
    for (const one of [mine, theirs]) assert.deepEqual(await everywhere(one, farm), { ...counted(2, 1), told, farmTells: told });
    // One of the two is known since: the group they are fed in is what it was.
    const matings = await readMatings(mine.db, farm);
    const last = matings.find((mating) => mating.ewe.tag === "031");
    await ok(correctMating(mine.db, farm, last.id, { ...entryOf(last), status: "pregnant", opened: last }));
    await found.inStep(mine, theirs);
    const known = { count: 3, tags: ["011", "012", "031"] };
    for (const one of [mine, theirs]) assert.deepEqual(await everywhere(one, farm), { ...counted(3, 0), told: known, farmTells: known });
  });

  for (const [what, status] of [
    ["is known to carry", "pregnant"],
    ["does not carry", "failed"],
    ["has lambed", "lambed"],
  ]) {
    test(`one ewe that was mated and ${what}: every number, group and reminder follows, on both phones and the server`, async () => {
      const found = await farmWithPhones(server);
      const { owner, worker, farm, phone, inStep } = found;
      const ewe = await addSheep(server, owner, farm, { tag_number: "031", name: "Nafi", birth_date: "2024-01-01" });
      const [mine, theirs] = [await phone(owner), await phone(worker)];
      const entry = { ramId: null, matedOn: "2026-07-24", expectedOn: "2026-12-21", status: "mated", notes: null };
      await ok(recordMating(theirs.db, { ...entry, id: randomUUID(), farmId: farm, eweId: ewe, userId: worker }));
      await inStep(theirs, mine);
      const possible = { count: 1, tags: ["031"], unconfirmed: 1, sheep: ewe };
      for (const one of [mine, theirs]) assert.deepEqual(await everywhere(one, farm), { ...counted(0, 1), told: possible, farmTells: possible });

      const [mating] = await readMatings(mine.db, farm);
      if (status === "lambed") {
        const lambs = [{ id: randomUUID(), tag: "101", sex: "female" }];
        const birth = {
          farmId: farm,
          eweId: ewe,
          matingId: mating.id,
          id: randomUUID(),
          ramId: null,
          userId: owner,
          lambedOn: today,
          stillborn: 0,
          notes: null,
        };
        await ok(recordBirth(mine.db, { ...birth, lambs }));
      } else {
        await ok(correctMating(mine.db, farm, mating.id, { ...entry, status, opened: mating }));
      }
      await inStep(mine, theirs);
      const sure = { count: 1, tags: ["031"], sheep: ewe };
      for (const one of [mine, theirs]) {
        const said = await everywhere(one, farm);
        assert.deepEqual(said, status === "pregnant" ? { ...counted(1, 0), told: sure, farmTells: sure } : { ...counted(0, 0), told: null, farmTells: null });
        assert.deepEqual(await one.waiting(), nothingWaits);
      }
    });
  }

  test("a notification says possible of a ewe that was only mated, in both languages, on the phone as from the server", () => {
    const line = (details, day = "2026-12-22") => ({ kind: "lambing", stage: "soon", day, details });
    const said = (language, told) => {
      const fromServer = sayLine(told, today, language);
      assert.deepEqual(noticeWordsIn(textsIn, language).say(told, today), fromServer, "word for word");
      return `${fromServer.title} · ${fromServer.text}`;
    };
    assert.deepEqual(
      ["en", "fr"].map((language) => said(language, line({ count: 1, tags: ["031"], unconfirmed: 1 }))),
      ["Possible lambing: #031 · Expected Dec 22 · Unconfirmed mating", "Agnelage possible : #031 · Prévu le 22 déc. · Saillie à confirmer"],
    );
    assert.deepEqual(
      ["en", "fr"].map((language) => said(language, line({ count: 3, tags: ["011", "012", "031"], unconfirmed: 1 }))),
      ["Lambing: 3 ewes · Expected Dec 22 · 1 unconfirmed mating", "Agnelage : 3 brebis · Prévu le 22 déc. · 1 saillie à confirmer"],
    );
    assert.deepEqual(
      ["en", "fr"].map((language) => said(language, line({ count: 2, tags: ["011", "012"], unconfirmed: 2 }))),
      ["Possible lambing: 2 ewes · Expected Dec 22 · 2 unconfirmed matings", "Agnelage possible : 2 brebis · Prévu le 22 déc. · 2 saillies à confirmer"],
    );
    // What an earlier server says has no such number: nothing more is said than it knows.
    assert.equal(said("en", line({ count: 1, tags: ["031"] })), "Lambing: #031 · Expected Dec 22");
    // Its day has passed. That she has not lambed is not said: nobody has noted it.
    assert.deepEqual(
      ["en", "fr"].map((language) => said(language, line({ count: 1, tags: ["031"] }, "2026-12-13"))),
      ["Lambing: #031 · Expected date passed (Dec 13) · No birth recorded", "Agnelage : #031 · Date prévue dépassée (13 déc.) · Aucune naissance enregistrée"],
    );
  });
});

const entryOf = ({ ramId, matedOn, expectedOn, status, notes }) => ({ ramId, matedOn, expectedOn, status, notes });

describe("the day of a mating", () => {
  // Two ewes that lambed on one day, 150 days after a mating: of one it was noted, of the other nobody had.
  async function twoAlike() {
    const found = await farmWithPhones(server);
    const { owner, worker, farm, phone, inStep } = found;
    const [noted, unnoted] = [await addSheep(server, owner, farm, { tag_number: "020" }), await addSheep(server, owner, farm, { tag_number: "021" })];
    const [mine, theirs] = [await phone(owner), await phone(worker)];
    const mating = {
      id: randomUUID(),
      farmId: farm,
      eweId: noted,
      userId: worker,
      ramId: null,
      matedOn: "2026-07-18",
      expectedOn: today,
      status: "mated",
      notes: null,
    };
    await ok(recordMating(theirs.db, mating));
    const birth = (eweId, matingId, tag) => ({
      ...{ farmId: farm, eweId, matingId, id: randomUUID(), ramId: null, userId: worker, lambedOn: today, stillborn: 0, notes: null },
      lambs: [{ id: randomUUID(), tag, sex: "male" }],
    });
    await ok(recordBirth(theirs.db, birth(noted, mating.id, "120")));
    await ok(recordBirth(theirs.db, birth(unnoted, null, "121")));
    await inStep(theirs, mine);
    const daysOn = async ({ db }) => Object.fromEntries((await readMatings(db, farm)).map(({ ewe, matedOn, dayIs }) => [ewe.tag, `${matedOn} ${dayIs}`]));
    const inFarm = async () =>
      Object.fromEntries(
        (await serverRows(server, "sheep_matings", `farm_id = '${farm}'`)).map((row) => [row.ewe_id === noted ? "020" : "021", row.mated_on_estimated]),
      );
    const entry = async ({ db }, tag) => {
      const { id } = (await readMatings(db, farm)).find((one) => one.ewe.tag === tag);
      return readMatingEntry(db, farm, id);
    };
    return { ...found, noted, unnoted, mine, theirs, daysOn, inFarm, entry };
  }

  test("one that was seen and one that was worked out are the same day, and are told apart on both phones", async () => {
    const { mine, theirs, daysOn, inFarm } = await twoAlike();
    assert.equal(estimatedMatingDay(today), "2026-07-18");
    for (const one of [mine, theirs]) assert.deepEqual(await daysOn(one), { "020": "2026-07-18 said", "021": "2026-07-18 estimated" });
    assert.deepEqual(await inFarm(), { "020": 0, "021": 1 });
  });

  test("a note or another ram leaves it worked out, another day makes it the person's, and so does the same day typed again", async () => {
    const { farm, mine, theirs, inStep, daysOn, inFarm, entry } = await twoAlike();
    let opened = await entry(mine, "021");
    await ok(correctMating(mine.db, farm, opened.id, { ...entryOf(opened), status: "mated", notes: "Twins", opened }));
    await inStep(mine, theirs);
    for (const one of [mine, theirs]) assert.equal((await daysOn(one))["021"], "2026-07-18 estimated");
    // The day that was worked out was the right one: the person types it, and says so by that.
    opened = await entry(theirs, "021");
    await ok(correctMating(theirs.db, farm, opened.id, { ...entryOf(opened), status: "mated", saysTheDay: true, opened }));
    assert.equal((await daysOn(theirs))["021"], "2026-07-18 said", "at once, without a connection");
    await inStep(theirs, mine);
    for (const one of [mine, theirs]) assert.equal((await daysOn(one))["021"], "2026-07-18 said");
    assert.deepEqual(await inFarm(), { "020": 0, "021": 0 });
    opened = await entry(mine, "021");
    await ok(correctMating(mine.db, farm, opened.id, { ...entryOf(opened), status: "mated", matedOn: "2026-07-20", opened }));
    await inStep(mine, theirs);
    assert.equal((await daysOn(theirs))["021"], "2026-07-20 said");
  });

  test("two phones that correct it without a connection, one the day and one the notes: both stand", async () => {
    const { farm, mine, theirs, inStep, daysOn, entry } = await twoAlike();
    const [first, second] = [await entry(mine, "021"), await entry(theirs, "021")];
    await ok(correctMating(mine.db, farm, first.id, { ...entryOf(first), status: "mated", matedOn: "2026-07-21", opened: first }));
    await ok(correctMating(theirs.db, farm, second.id, { ...entryOf(second), status: "mated", notes: "At night", opened: second }));
    await inStep(theirs, mine);
    for (const one of [mine, theirs]) {
      assert.equal((await daysOn(one))["021"], "2026-07-21 said");
      assert.equal((await entry(one, "021")).notes, "At night");
      assert.deepEqual(await one.waiting(), nothingWaits);
    }
  });

  test("of what an app of before noted nobody can tell, unless it was there before the birth, or its day is corrected", async () => {
    const found = await farmWithPhones(server);
    const { owner, farm, phone } = found;
    const [old, open, corrected] = [
      await addSheep(server, owner, farm, { tag_number: "030" }),
      await addSheep(server, owner, farm, { tag_number: "031" }),
      await addSheep(server, owner, farm, { tag_number: "032" }),
    ];
    // Exactly 150 days before the birth, which says nothing: a person can have seen it too.
    const lambed = { mated_on: "2026-07-18", expected_lambing_on: today, status: "lambed", lambed_on: today };
    await addMating(server, owner, farm, old, lambed);
    const waiting = await addMating(server, owner, farm, open, { mated_on: "2026-07-18", expected_lambing_on: today });
    const third = await addMating(server, owner, farm, corrected, lambed);
    const mine = await phone(owner);
    const daysOn = async () => Object.fromEntries((await readMatings(mine.db, farm)).map(({ ewe, dayIs }) => [ewe.tag, dayIs]));
    assert.deepEqual(await daysOn(), { "030": "unknown", "031": "said", "032": "unknown" });
    // The app of before corrects a day and records a birth: it names no column of this.
    await done(
      await asUser(server, owner, async () => {
        await server.query("update public.sheep_matings set status = 'lambed', lambed_on = $2 where id = $1", [waiting, today]);
        return server.query("update public.sheep_matings set mated_on = '2026-07-19' where id = $1", [third]);
      }),
    );
    await mine.connect();
    assert.deepEqual(await daysOn(), { "030": "unknown", "031": "said", "032": "said" });
  });
});

describe("the day a lambing is expected", () => {
  test("is the one that was chosen, before it, on it and after it, and when it is moved", async () => {
    const found = await farmWithPhones(server);
    const { owner, farm, phone } = found;
    const ewe = await addSheep(server, owner, farm, { tag_number: "020" });
    const mine = await phone(owner);
    const entry = { ramId: null, matedOn: "2026-11-01", expectedOn: "2027-04-10", status: "pregnant", notes: null };
    await ok(recordMating(mine.db, { ...entry, id: randomUUID(), farmId: farm, eweId: ewe, userId: owner }));
    const stands = async (day) => {
      const [mating] = await readMatings(mine.db, farm);
      const { daysLeft, state, progress } = gestationOf(mating, day);
      return [daysLeft, state, progress === 1];
    };
    assert.deepEqual(
      [await stands("2027-03-31"), await stands("2027-04-10"), await stands("2027-04-12")],
      [
        [10, "soon", false],
        [0, "dueToday", true],
        [-2, "overdue", true],
      ],
    );
    // In the lists of the days it is on that day, and then among what is late, for someone to look at.
    const place = async (day) => {
      const board = await readBoard(mine.db, farm, day);
      return Object.entries(board).find(([, items]) => items.some?.((item) => item.source === "lambing"))?.[0];
    };
    assert.deepEqual([await place("2027-04-03"), await place("2027-04-10"), await place("2027-04-12")], ["week", "today", "late"]);
    for (const [expectedOn, onThe31st] of [
      ["2027-04-02", [2, "soon", false]],
      ["2027-04-20", [20, "later", false]],
    ]) {
      const [opened] = await readMatings(mine.db, farm);
      await ok(correctMating(mine.db, farm, opened.id, { ...entry, expectedOn, opened }));
      assert.deepEqual(await stands("2027-03-31"), onThe31st);
    }
    // Once the birth is noted nothing is awaited any more, on that day or after it.
    const [mating] = await readMatings(mine.db, farm);
    const birth = {
      farmId: farm,
      eweId: ewe,
      matingId: mating.id,
      id: randomUUID(),
      ramId: null,
      userId: owner,
      lambedOn: "2027-04-11",
      stillborn: 1,
      notes: null,
    };
    await ok(recordBirth(mine.db, { ...birth, lambs: [] }));
    assert.equal(await place("2027-04-12"), undefined);
  });
});
