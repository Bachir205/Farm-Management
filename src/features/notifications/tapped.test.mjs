// Checks where a press on a notification leads. What is pressed is what the server really
// sends: each kind of thing is made on a farm in a real Postgres, written down, made into
// a push, and followed on the phone's own SQLite. The phone and the screens are played by
// the test. Run with: npm run test:local
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { describe, test } from "node:test";

import { messageOf } from "../../../supabase/functions/send-reminders/messages.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import {
  addFeedItem,
  addFeedMovement,
  addHealthRecord,
  addMating,
  addSheep,
  addTask,
  addTaskAnimal,
  addUpkeep,
  addUpkeepRecord,
  addWashing,
  changesFor,
  createFarm,
  done,
  openPhone,
  pagesFor,
  removeMember,
  setPrices,
} from "../../lib/sync/testing/phone-and-server.mjs";
import { readMyFarms } from "../farm/farm-records.ts";
import { pathOf } from "./notice-paths.ts";
import { markOpened, readNotices } from "./notification-records.ts";
import { tappedIn, whereTo } from "./tapped.ts";
import { notifiedFarm, owner, worker } from "./testing/notified-farm.mjs";

const day = "2027-01-01";
const morning = `${day}T07:00:00Z`;

// A phone of a person, with the steps of a press on it.
async function phoneOf(server, person) {
  const database = await openPhone();
  const calls = { fetchPage: pagesFor(server, person), sendChange: changesFor(server, person) };
  const phone = { database, person, online: true, syncs: 0, waited: 0 };
  phone.sync = async () => {
    phone.syncs += 1;
    return phone.online && (await syncAccount(database, calls, person)).ok;
  };
  const membership = async (farm) => (await readMyFarms(database, person)).farms.find((one) => one.id === farm);
  phone.press = (tapped, signedIn = person) =>
    whereTo(tapped, {
      person: () => signedIn,
      isInFarm: async (farm) => (await membership(farm)) !== undefined,
      find: async ({ farm, told }) => pathOf(database, { farmId: farm, isOwner: (await membership(farm))?.role === "owner", today: day }, told),
      sync: phone.sync,
      onWait: () => {
        phone.waited += 1;
      },
    });
  return phone;
}

const inWords = (answer) => {
  if ("word" in answer) return answer.word;
  if (typeof answer.href === "string") return answer.href;
  return `${answer.href.pathname}?${new URLSearchParams(answer.href.params)}`;
};

// The page of an address, as Expo Router finds it in src/app.
const pageOf = (href) => {
  const address = typeof href === "string" ? href : href.pathname;
  return ["src/app/(tabs)", "src/app"].flatMap((folder) => [`${folder}${address}.tsx`, `${folder}${address}/index.tsx`]).some((file) => existsSync(file));
};

// A farm with one of everything that people can be told of, and what is sent of it.
async function farmWithEverything() {
  const found = await notifiedFarm({ from: "2026-12-31T08:00:00Z" });
  const { server, farm, as, all, prefer, phone, startAt, tick } = found;
  const ewes = [];
  for (const tag of ["SN-001", "SN-002", "SN-003", "SN-004"]) ewes.push(await addSheep(server, owner, farm, { tag_number: tag }));
  const ram = await addSheep(server, owner, farm, { tag_number: "SN-090", sex: "male" });
  const care = (sheep, title, due) => addHealthRecord(server, owner, farm, sheep, { title, recorded_on: "2026-06-15", next_due_on: due });
  await care(ewes[0], "PPR", day);
  for (const ewe of ewes.slice(1, 3)) await care(ewe, "Pasteurellosis", "2027-01-02");
  await addHealthRecord(server, owner, farm, ewes[3], { kind: "treatment", title: "Bloated belly", recorded_on: "2026-12-31", emergency: "open" });
  await addMating(server, owner, farm, ewes[0], { mated_on: "2026-08-08", expected_lambing_on: "2027-01-05" });
  for (const ewe of ewes.slice(1, 3)) await addMating(server, owner, farm, ewe, { mated_on: "2026-08-10", expected_lambing_on: "2027-01-07" });
  const hay = await addFeedItem(server, owner, farm, { name: "Hay" });
  await addFeedMovement(server, owner, farm, hay, { kind: "purchase", quantity: 5, recorded_on: "2026-12-31" });
  await addFeedMovement(server, owner, farm, hay, { quantity: 5, recorded_on: "2026-12-31" });
  const diesel = await addUpkeep(server, owner, farm, { kind: "supply", name: "Diesel", unit: "L", low_stock: 10, every_days: null });
  await addUpkeepRecord(server, owner, farm, diesel, { kind: "purchase", quantity: 5, done_on: "2026-12-31" });
  const pump = await addUpkeep(server, owner, farm, { kind: "equipment", name: "Water pump", first_due_on: day });
  const tractor = await addUpkeep(server, owner, farm, { kind: "equipment", name: "Tractor", every_days: null });
  await addUpkeepRecord(server, owner, farm, tractor, { kind: "problem", done_on: "2026-12-31", notes: "Flat tyre" });
  const shelter = await addUpkeep(server, owner, farm, { name: "Shelter A", first_due_on: day });
  const washing = await addWashing(server, owner, farm, { first_due_on: day });
  const gate = await addTask(server, owner, farm, { title: "Fix the gate", due_on: day });
  const feet = await addTask(server, owner, farm, { title: "Check the feet", due_on: day });
  await addTaskAnimal(server, owner, farm, feet, ewes[0]);
  // Entered the day before, whatever day it is as this runs: nobody is reminded of what was entered after its moment.
  const entered = { created_at: "2026-12-31T08:00:00Z" };
  const milk = await addTask(server, owner, farm, { title: "Milk the goats", due_on: day, due_at: "09:00", remind_before: 60, ...entered });
  const letter = await addTask(server, owner, farm, { title: "Post the letter", due_on: "2027-01-09" });
  await done(await as(owner, "update public.sheep set status = 'sold', sale_date = '2026-12-10' where id = $1", [ram]));
  const sale = (await server.query("select sale_id from public.sheep where id = $1", [ram])).rows[0].sale_id;
  const terms = { id: "11111111-0000-4000-8000-000000000009", sale, received: 20000, buyer: "Ousmane", due: day };
  await setPrices(server, owner, farm, ram, { sale_price: 65000, sale_terms: JSON.stringify(terms) });

  await prefer(owner, { money: true, money_monthly: true });
  await phone(owner);
  await phone(worker);
  await startAt();
  await tick("2026-12-31T08:01:00Z");
  await tick(morning);
  await done(await as(owner, "update public.farm_tasks set assigned_to = $1 where id = $2", [worker, letter]));
  // Four urgent things at once, which are one notification.
  for (const title of ["Snake bite", "Broken leg", "Choking", "Bleeding"]) {
    await addHealthRecord(server, worker, farm, ewes[3], { kind: "treatment", title, recorded_on: day, emergency: "open" });
  }
  await tick(`${day}T08:00:00Z`);
  // What a push carries, for each row that was written down, sent by itself: also what a
  // summary says, and what is over by now. An old notification stays on a phone until somebody
  // presses on it. The columns are those of claim_notification_deliveries.
  await server.query("delete from private.notification_deliveries");
  await server.query("update public.notifications set read_at = null, resolved_at = null");
  const [{ jobs }] = await all(
    `select json_agg(job) as jobs from (
       select row_number() over () as delivery, t.token, t.app_level, t.platform, t.language, t.sound, t.vibration, n.id as notification, n.farm_id as farm,
         n.user_id as person, f.name as farm_name, n.kind, n.priority, n.item_key, n.stage, n.day, $1::date as today, n.details, false as money_details,
         null::numeric as owed, $2::timestamptz as expires_at
       from public.notifications n join public.farms f on f.id = n.farm_id
         join public.push_tokens t on t.farm_id = n.farm_id and t.user_id = n.user_id) job`,
    [day, `${day}T12:00:00Z`],
  );
  const pushes = jobs.map((job) => ({ person: job.person, data: messageOf(job, Date.parse(`${day}T08:00:00Z`)).data }));
  // Across the network it is a text.
  const sent = (person) => pushes.filter((push) => push.person === person).map((push) => JSON.parse(JSON.stringify(push.data)));
  const ids = { ewes, ram, hay, diesel, pump, tractor, shelter, washing, gate, feet, milk, letter };
  return { ...found, sent, ids };
}

describe("a press on a notification", () => {
  test("leads to what it is about, for everything that the server tells", async () => {
    const { server, farm, sent, ids } = await farmWithEverything();
    const { ewes } = ids;
    const phone = await phoneOf(server, owner);
    await phone.sync();
    const answers = {};
    for (const data of sent(owner)) {
      const tapped = tappedIn(data);
      assert.ok(tapped, JSON.stringify(data));
      assert.deepEqual([tapped.farm, tapped.person], [farm, owner]);
      const answer = await phone.press(tapped);
      assert.ok("href" in answer && pageOf(answer.href), `${data.kind}: ${JSON.stringify(answer)}`);
      const words = inWords(answer);
      answers[data.kind] = [...new Set([...(answers[data.kind] ?? []), words])].sort();
      assert.equal(await markOpened(phone.database, owner, tapped), true);
    }
    assert.deepEqual(answers, {
      emergency: [`/animals/sheep/profile?id=${ewes[3]}&tab=health`],
      care: [`/animals/sheep/profile?id=${ewes[0]}&tab=health`, "/tasks/new?care=vaccination&title=Pasteurellosis&day=2027-01-02"],
      lambing: [`/animals/sheep/profile?id=${ewes[0]}&tab=breeding`, "/animals?section=breeding"].sort(),
      feed: [`/farm/feed?item=${ids.hay}`],
      supply: [`/farm/supplies/item?id=${ids.diesel}`],
      service: [`/farm/equipment/item?id=${ids.pump}`],
      repair: [`/farm/equipment/item?id=${ids.tractor}`],
      cleaning: [`/farm/cleaning/item?id=${ids.shelter}`],
      washing: [`/tasks/washing?id=${ids.washing}`],
      task: [`/tasks/edit?id=${ids.gate}`, `/tasks/batch?id=${ids.feet}`, `/tasks/edit?id=${ids.milk}`].sort(),
      reminder: [`/tasks/edit?id=${ids.milk}`],
      payment: [`/farm/finance/sale?id=${ids.ram}`],
      month: ["/farm/finance?month=2026-12"],
      summary: ["/notifications", "/tasks"],
    });
    assert.deepEqual([phone.syncs, phone.waited], [1, 0], "nobody waits for the server when everything is on the phone");
    // Opened is read, on the server too.
    await phone.sync();
    assert.deepEqual(
      (await readNotices(phone.database, farm, owner, null)).filter((notice) => !notice.isRead),
      [],
    );
    const [{ opened }] = (await server.query("select count(*)::int as opened from public.notifications where user_id = $1 and opened_at is not null", [owner]))
      .rows;
    assert.equal(opened, sent(owner).length);

    // The worker: what was given to them, and nothing of the money.
    const theirs = await phoneOf(server, worker);
    await theirs.sync();
    const kinds = sent(worker).map((data) => data.kind);
    assert.ok(kinds.includes("assigned") && !kinds.includes("payment") && !kinds.includes("month"), kinds.join(" "));
    const given = tappedIn(sent(worker).find((data) => data.kind === "assigned"));
    assert.equal(inWords(await theirs.press(given)), `/tasks/edit?id=${ids.letter}`);
    const money = tappedIn({ ...sent(owner).find((data) => data.kind === "payment"), person: worker });
    assert.equal(inWords(await theirs.press(money)), "gone", "whatever a push may say");
    await server.close();
  });

  test("looks for it on the server when the phone does not have it yet, once, and says so when it cannot", async () => {
    const { server, sent, ids } = await farmWithEverything();
    const phone = await phoneOf(server, worker);
    phone.online = false;
    const repair = tappedIn(sent(worker).find((data) => data.kind === "repair"));
    assert.deepEqual(await phone.press(repair), { word: "offline" });
    assert.deepEqual([phone.syncs, phone.waited], [1, 1]);
    phone.online = true;
    assert.equal(inWords(await phone.press(repair)), `/farm/equipment/item?id=${ids.tractor}`);
    assert.deepEqual([phone.syncs, phone.waited], [2, 2]);
    assert.equal(inWords(await phone.press(repair)), `/farm/equipment/item?id=${ids.tractor}`);
    assert.equal(phone.syncs, 2);
    await server.close();
  });

  test("says that it is gone when it was removed, on this phone or by someone else", async () => {
    const { server, farm, as, sent, ids } = await farmWithEverything();
    const phone = await phoneOf(server, owner);
    await phone.sync();
    const find = (kind) => tappedIn(sent(owner).find((data) => data.kind === kind));
    await done(await as(worker, "update public.farm_tasks set deleted_at = now() where id = any($1)", [[ids.gate, ids.feet, ids.milk]]));
    await done(await as(worker, "update public.feed_items set deleted_at = now() where id = $1", [ids.hay]));
    // Without having heard of it, the phone still leads there.
    assert.equal(inWords(await phone.press(find("feed"))), `/farm/feed?item=${ids.hay}`);
    await phone.sync();
    const before = phone.syncs;
    for (const kind of ["feed", "task", "reminder"]) assert.equal(inWords(await phone.press(find(kind))), "gone", kind);
    assert.equal(phone.syncs, before + 3, "the server was asked each time");
    // A care for several animals that they were given since: what is left to do is on the board.
    for (const ewe of ids.ewes.slice(1, 3)) await addHealthRecord(server, owner, farm, ewe, { title: "Pasteurellosis", recorded_on: day });
    await phone.sync();
    const several = tappedIn(sent(owner).find((data) => data.kind === "care" && data.details.count === 2));
    assert.equal(inWords(await phone.press(several)), "/tasks");
    await server.close();
  });

  test("is followed in the farm it is of, and nowhere for someone who left it or for another account", async () => {
    const { server, sent, farm } = await farmWithEverything();
    const phone = await phoneOf(server, worker);
    await phone.sync();
    const cleaning = tappedIn(sent(worker).find((data) => data.kind === "cleaning"));
    assert.deepEqual(await phone.press(cleaning, owner), { word: "otherAccount" });
    assert.deepEqual(await phone.press(cleaning, null), { word: "otherAccount" });
    assert.equal(phone.syncs, 1, "nothing is asked for somebody else");

    // A farm that they joined since, on another phone.
    const other = await createFarm(server, worker, "Another farm");
    const task = await addTask(server, worker, other, { title: "Buy seeds", due_on: day });
    const there = { notification: null, key: "x", farm: other, person: worker, told: { kind: "task", stage: "today", day, details: { id: task } } };
    assert.equal(inWords(await phone.press(there)), `/tasks/edit?id=${task}`);
    assert.equal(phone.syncs, 2);

    await removeMember(server, owner, farm, worker);
    await phone.sync();
    assert.deepEqual(await phone.press(cleaning), { word: "leftFarm" });
    phone.online = false;
    assert.deepEqual(await phone.press(cleaning), { word: "offline" });
    await server.close();
  });

  test("a sign-out while the server is asked leads nowhere", async () => {
    const { server, sent } = await farmWithEverything();
    const phone = await phoneOf(server, worker);
    let signedIn = worker;
    const cleaning = tappedIn(sent(worker).find((data) => data.kind === "cleaning"));
    const answer = await whereTo(cleaning, {
      person: () => signedIn,
      isInFarm: async () => true,
      find: async () => null,
      sync: async () => {
        signedIn = null;
        return true;
      },
      onWait: () => undefined,
    });
    assert.deepEqual(answer, { word: "otherAccount" });
    await phone.sync();
    await server.close();
  });

  test("what says nothing of itself, or something this app does not know, breaks nothing", async () => {
    for (const data of [undefined, null, {}, "text", { kind: "test" }, { farm: "f", person: "p" }, { farm: 1, person: "p", kind: "care" }]) {
      assert.equal(tappedIn(data), null, JSON.stringify(data));
    }
    const odd = tappedIn({ farm: "f", person: "p", kind: "weather", details: { id: { deep: true }, name: "Rain", count: 2 } });
    assert.deepEqual(odd, {
      notification: null,
      key: null,
      farm: "f",
      person: "p",
      told: { kind: "weather", stage: "", day: null, details: { name: "Rain", count: 2 } },
    });
    assert.equal(inWords({ href: await pathOf(null, { farmId: "f", isOwner: false, today: day }, odd.told) }), "/notifications");
  });
});
