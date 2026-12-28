// Checks the list behind the bell: what a person was told, in the words that the push
// had, in the order and the parts of the list, and what they say of it on one phone
// and find on another. On a real SQLite for each phone, and a real Postgres in memory.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createInstance } from "i18next";

import { sayLine } from "../../../supabase/functions/send-reminders/words.ts";
import { claimFor } from "../../lib/db/account.ts";
import { en } from "../../lib/i18n/locales/en.ts";
import { fr } from "../../lib/i18n/locales/fr.ts";
import { allSent, countWaiting } from "../../lib/sync/local-changes.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import {
  addFeedItem,
  addFeedMovement,
  addHealthRecord,
  addSheep,
  addTask,
  addUpkeep,
  changesFor,
  openPhone,
  pagesFor,
  removeMember,
} from "../../lib/sync/testing/phone-and-server.mjs";
import { markUpkeepDone } from "../farm/upkeep/upkeep-records.ts";
import { completeTask, readBoard } from "../tasks/task-records.ts";
import { tagOf } from "./notification-names.ts";
import {
  categories,
  dismiss,
  forgetOldNotices,
  groupNotices,
  markAllRead,
  markOpened,
  markRead,
  noticesFor,
  readNotices,
  settledAmong,
  standingOf,
  unreadIn,
} from "./notification-records.ts";
import { noticeWordsIn } from "./notification-words.ts";
import { notifiedFarm, owner, worker } from "./testing/notified-farm.mjs";

const texts = createInstance();
await texts.init({ resources: { en, fr }, lng: "en", fallbackLng: "fr", defaultNS: "common", interpolation: { escapeValue: false } });

describe("the words of a notification", () => {
  const lines = [
    ["emergency", "open", { tag: "SN-014", title: "Bloated belly" }],
    ["care", "today", { care: "vaccination", title: "PPR", count: 1, tag: "SN-014" }],
    ["care", "late", { care: "deworming", title: "Ivermectin", count: 12 }],
    ["lambing", "soon", { count: 1, tags: ["SN-014"] }],
    ["lambing", "overdue", { count: 3, tags: ["SN-014", "SN-020", "SN-021"] }],
    ["feed", "empty", { name: "Hay" }],
    ["feed", "low", { name: "Hay", days: 1 }],
    ["feed", "low", { name: "Hay", days: 12 }],
    ["supply", "empty", { name: "Diesel", left: 0, unit: "L" }],
    ["supply", "low", { name: "Diesel", left: 1234.5, unit: "L" }],
    ["cleaning", "today", { name: "Shelter A" }],
    ["washing", "today", { group: "all", count: 40 }],
    ["washing", "today", { group: "ewes", count: 1 }],
    ["washing", "late", { group: "picked", count: 1 }],
    ["washing", "late", { group: "picked", count: 3 }],
    ["washing", "soon", { group: "rams", count: 3, name: "Before the feast" }],
    ["service", "soon", { name: "Water pump" }],
    ["repair", "broken", { name: "Water pump" }],
    ["repair", "urgent", { name: "Water pump" }],
    ["task", "today", { title: "Fix the gate" }],
    ["task", "late", { title: "Fix the gate", at: "15:00" }],
    ["reminder", "sent", { title: "Fix the gate", at: "07:05" }],
    ["assigned", "given", { title: "Fix the gate", by: "Moussa", at: "15:00" }],
    ["assigned", "given", { title: "Fix the gate" }],
    ["payment", "late", { count: 2, buyer: "Ousmane" }],
    ["payment", "soon", { count: 1, tag: "SN-090" }],
    ["month", "sent", { month: "2026-12" }],
    ["something new", "sent", { name: "A later server" }],
  ];

  for (const language of ["en", "fr"]) {
    test(`are those of the push, in ${language}, whatever the day it is read`, () => {
      const words = noticeWordsIn(texts, language);
      for (const [kind, stage, details] of lines) {
        for (const day of ["2026-12-15", "2026-12-16", "2026-12-21", "2026-12-14", "2026-11-30", "2027-01-04", null]) {
          const said = words.say({ kind, stage, day, details }, "2026-12-15");
          assert.deepEqual(said, sayLine({ kind, stage, day, details }, "2026-12-15", language, { shown: true }), `${kind} ${stage} ${day}`);
          assert.ok(said.title.length > 0 && !/undefined|null|\{\{|notifications\./.test(`${said.title} ${said.text}`), JSON.stringify(said));
        }
      }
    });
  }

  test("of something that is settled do not ask for it any more", () => {
    const over = (kind, stage, details) => ({ kind, stage, day: "2026-12-10", details, isOver: true });
    const textsOf = (language) =>
      [
        over("cleaning", "today", { name: "Shelter A" }),
        over("lambing", "soon", { count: 1, tags: ["SN-014"] }),
        over("repair", "broken", { name: "Pump" }),
      ].map((told) => noticeWordsIn(texts, language).say(told, "2026-12-15").text);
    assert.deepEqual(textsOf("en"), ["Was due Dec 10", "Was expected Dec 10", "Broken on Dec 10"]);
    assert.deepEqual(textsOf("fr"), ["Prévu le 10 déc.", "Prévu le 10 déc.", "En panne le 10 déc."]);
  });

  test("in a few of them", () => {
    const told = { kind: "care", stage: "late", day: "2026-12-14", details: { care: "vaccination", title: "PPR", count: 12 } };
    assert.deepEqual(noticeWordsIn(texts, "en").say(told, "2026-12-15"), { title: "Vaccination: PPR", text: "12 animals · Was due Dec 14" });
    assert.deepEqual(noticeWordsIn(texts, "fr").say(told, "2026-12-14"), { title: "Vaccination : PPR", text: "12 animaux · À faire aujourd'hui" });
  });
});

describe("what the phone still shows in its own list", () => {
  const farm = "11111111-0000-4000-8000-00000000000a";
  const notice = (key, isRead, isOver) => ({ key, isRead, isOver });
  const push = (kind, key, id, more = {}) => ({ tag: tagOf(farm, key), data: { farm, kind, details: { id }, ...more } });
  const standing = { items: new Set(["repair:1"]), tasks: new Set(["still to do"]) };
  const goes = (shown, notices) => settledAmong(shown, farm, notices, standing).map((tag) => shown.findIndex((one) => one.tag === tag));

  test("goes once it was read or settled, here or elsewhere", () => {
    const shown = [push("repair", "repair:1"), push("feed", "feed:1"), push("care", "care:1")];
    assert.deepEqual(goes(shown, [notice("repair:1", false, false), notice("feed:1", false, true), notice("care:1", true, false)]), [1, 2]);
    // It has come further since it was first told: the later word still waits.
    assert.deepEqual(goes(shown, [notice("feed:1", false, true), notice("feed:1", false, false)]), []);
  });

  test("stays while the phone knows nothing of it, and when it is of another farm or a test", () => {
    const shown = [
      push("emergency", "emergency:1"),
      { ...push("feed", "feed:1"), data: { farm: "another", kind: "feed" } },
      { tag: "test", data: { kind: "test" } },
    ];
    assert.deepEqual(goes(shown, [notice("feed:1", true, true)]), []);
    assert.deepEqual(goes([{ tag: "older", data: undefined }], []), []);
  });

  test("a reminder that the phone gave by itself goes with its task, without the server", () => {
    const own = { mark: "[1000]" };
    const shown = [
      push("reminder", "reminder:1", "done", own),
      push("reminder", "reminder:2", "still to do", own),
      push("reminder", "reminder:3", "not here yet"),
    ];
    assert.deepEqual(goes(shown, []), [0], "the last one is a push of the server");
  });
});

describe("the list", () => {
  const baobab = "11111111-0000-4000-8000-00000000000a";
  const other = "22222222-0000-4000-8000-00000000000b";
  let made = 0;
  const written = async (database, values) => {
    const row = {
      id: `90710000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`,
      farm_id: baobab,
      user_id: owner,
      kind: "cleaning",
      category: "cleaning",
      priority: "normal",
      item_key: `cleaning:${made}`,
      stage: "today",
      day: "2026-12-15",
      details: '{"id":"x","name":"Shelter"}',
      created_at: "2026-12-15T07:00:00.123456+00:00",
      updated_at: "2026-12-15T07:00:00.123456+00:00",
      ...values,
    };
    const columns = Object.keys(row);
    await database.run(`insert into notifications (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`, Object.values(row));
    return row.id;
  };

  test("has what this person was told in this farm, the last and the most pressing first, without what they put away", async () => {
    const database = await openPhone();
    await claimFor(database, owner);
    const cleaning = await written(database, {});
    const care = await written(database, { kind: "care", category: "health", priority: "high", item_key: "care:1" });
    const urgent = await written(database, { kind: "feed", category: "stocks", priority: "critical", day: null, created_at: "2026-12-15T14:00:00+00:00" });
    const old = await written(database, { created_at: "2026-12-14T07:00:00+00:00", resolved_at: "2026-12-14T12:00:00+00:00" });
    await written(database, { dismissed_at: "2026-12-15T08:00:00.000Z" });
    await written(database, { kind: "summary", category: "summary" });
    await written(database, { farm_id: other });
    await written(database, { user_id: worker });
    await written(database, { kind: "cloud", category: "weather", priority: "?", details: "[]", created_at: "2026-12-01T07:00:00+00:00" });

    const notices = await readNotices(database, baobab, owner, null);
    assert.deepEqual(
      notices.slice(0, 4).map((notice) => notice.id),
      [urgent, care, cleaning, old],
    );
    assert.deepEqual([notices[4].kind, notices[4].category, notices[4].priority], ["cloud", "tasks", "normal"], "of a later server: it shows, as a plain line");
    assert.equal(unreadIn(notices), 4, "what is settled is not counted");
    assert.deepEqual(
      noticesFor(notices, { about: "all", only: "urgent" }).map((notice) => notice.id),
      [urgent, care],
    );
    assert.deepEqual(
      noticesFor(notices, { about: "cleaning", only: "all" }).map((notice) => notice.id),
      [cleaning, old],
    );
    assert.deepEqual(
      noticesFor(notices, { about: "cleaning", only: "unread" }).map((notice) => notice.id),
      [cleaning],
    );
    assert.ok(categories.includes(notices[0].category));

    assert.equal(await markRead(database, owner, cleaning), 1);
    assert.equal(await markRead(database, owner, cleaning), 0, "a second press says nothing new");
    const waiting = await readNotices(database, baobab, owner, null);
    assert.equal(unreadIn(waiting), 3);
    assert.equal(await markAllRead(database, owner, noticesFor(waiting, { about: "health", only: "all" })), 1, "of those that are shown");
    assert.equal(await markAllRead(database, owner, await readNotices(database, baobab, owner, null)), 2);
    const read = await readNotices(database, baobab, owner, null);
    assert.equal(unreadIn(read), 0);
    assert.equal(read.find((notice) => notice.id === old).isRead, false, "nobody waited for what was settled: nothing is sent of it");
    assert.equal(await dismiss(database, owner, urgent), 1);
    assert.equal((await readNotices(database, baobab, owner, null)).length, 4);
    assert.equal(await markRead(database, worker, care), 0, "nobody writes on the phone of someone else");
  });

  test("is in three parts, by the day where the person is", () => {
    const notice = (id, at) => ({ id, at });
    const noonOf = (day) => new Date(`${day}T12:00:00`).toISOString();
    const lateOn = (day) => new Date(`${day}T23:59:00`).toISOString();
    const notices = [
      notice("tomorrow by another clock", noonOf("2026-12-16")),
      notice("now", noonOf("2026-12-15")),
      notice("last night", lateOn("2026-12-14")),
      notice("before", lateOn("2026-12-13")),
      notice("long ago", noonOf("2026-01-01")),
    ];
    assert.deepEqual(
      groupNotices(notices, "2026-12-15").map((group) => [group.when, group.notices.map((one) => one.id)]),
      [
        ["today", ["tomorrow by another clock", "now"]],
        ["yesterday", ["last night"]],
        ["earlier", ["before", "long ago"]],
      ],
    );
    assert.deepEqual(
      groupNotices(notices.slice(4), "2026-12-15").map((group) => group.when),
      ["earlier"],
    );
    assert.deepEqual(groupNotices([], "2026-12-15"), []);
  });

  test("lets go of what is older than the person keeps it, but for what still waits for them", async () => {
    const database = await openPhone();
    await claimFor(database, owner);
    await written(database, { created_at: "2026-09-01T07:00:00+00:00", resolved_at: "2026-09-02T07:00:00+00:00" });
    const waits = await written(database, { created_at: "2026-09-01T07:00:00+00:00" });
    await written(database, { created_at: "2026-09-01T07:00:00+00:00", kind: "summary" });
    const recent = await written(database, { created_at: "2026-12-01T07:00:00+00:00", resolved_at: "2026-12-02T07:00:00+00:00" });
    assert.equal(await forgetOldNotices(database, owner, "2026-12-15"), 2);
    assert.deepEqual(
      (await database.all("select id from notifications order by id")).map((row) => row.id),
      [waits, recent],
    );
    await database.run("insert into notification_preferences (farm_id, user_id, keep_days, created_at) values (?, ?, 7, ?)", [baobab, owner, "2026-12-01"]);
    assert.equal(await forgetOldNotices(database, owner, "2026-12-15"), 1);
    assert.equal(await forgetOldNotices(database, worker, "2026-12-15"), 0);
  });
});

describe("on the phones of the farm", () => {
  const day = "2026-12-15";
  const at = (hour, on = day) => `${on}T${hour}:00Z`;

  async function phonesOf(found, people) {
    return Promise.all(
      people.map(async (person) => {
        const database = await openPhone();
        const calls = { fetchPage: pagesFor(found.server, person), sendChange: changesFor(found.server, person) };
        const sync = async () => assert.deepEqual(await syncAccount(database, calls, person), { ok: true });
        const list = async () => readNotices(database, found.farm, person, standingOf(await readBoard(database, found.farm, day)));
        await sync();
        return { database, calls, sync, list, person };
      }),
    );
  }

  async function toldThisMorning() {
    const found = await notifiedFarm();
    const { server, farm, startAt, tick } = found;
    const ewe = await addSheep(server, owner, farm, { tag_number: "SN-014" });
    await addHealthRecord(server, owner, farm, ewe, { title: "PPR", recorded_on: "2026-06-15", next_due_on: day });
    const shelter = await addUpkeep(server, owner, farm, { name: "Shelter A", first_due_on: "2026-12-14" });
    const task = await addTask(server, owner, farm, { title: "Fix the gate", due_on: day });
    await startAt();
    await tick("2026-12-14T08:01:00Z");
    await tick(at("07:00"));
    return { ...found, ewe, shelter, task };
  }

  test("each person has their own list; read or put away on one phone, it is so on their other one", async () => {
    const found = await toldThisMorning();
    const [first, second, theirs] = await phonesOf(found, [owner, owner, worker]);
    assert.deepEqual(
      (await first.list()).map((notice) => notice.kind),
      ["care", "cleaning", "task"],
    );
    assert.equal(unreadIn(await first.list()), 3);

    const [care, one, two] = await first.list();
    assert.equal(await markOpened(first.database, owner, { notification: care.id, farm: found.farm, key: null }), true);
    await dismiss(first.database, owner, one.id);
    assert.deepEqual(await countWaiting(first.database, owner), { waiting: 0, refused: 0 }, "nobody is told that this waits");
    assert.equal(await allSent(first.database), true, "nor asked about it when they sign out");
    // On the other phone, at the same time, without a connection.
    await markRead(second.database, owner, care.id, "2026-12-15T06:00:00.000Z");
    await markRead(second.database, owner, two.id);
    for (const phone of [first, second, first, second]) await phone.sync();
    for (const phone of [first, second]) {
      const list = await phone.list();
      assert.deepEqual([list.map((notice) => notice.id), unreadIn(list)], [[care.id, two.id], 0]);
      assert.deepEqual(await countWaiting(phone.database, owner), { waiting: 0, refused: 0 });
      assert.equal((await phone.database.all("select 1 from notifications where local_state <> 'synced'")).length, 0);
    }
    await theirs.sync();
    assert.equal(unreadIn(await theirs.list()), 3, "the worker has read none of theirs");
    await found.server.close();
  });

  test("what was just done is not to read any more, before the server says so and without a connection", async () => {
    const found = await toldThisMorning();
    const [phone] = await phonesOf(found, [worker]);
    await markUpkeepDone(phone.database, {
      id: "0b5e0000-0000-4000-8000-000000000001",
      farmId: found.farm,
      itemId: found.shelter,
      userId: worker,
      need: "done",
      day,
    });
    await completeTask(phone.database, found.farm, found.task, true);
    const list = await phone.list();
    assert.deepEqual(
      list
        .filter((notice) => notice.isOver)
        .map((notice) => notice.kind)
        .sort(),
      ["cleaning", "task"],
    );
    assert.equal(unreadIn(list), 1);
    // The server comes to the same, for the owner too.
    await phone.sync();
    await found.tick(at("09:00"));
    const [ownersPhone] = await phonesOf(found, [owner]);
    assert.equal(unreadIn(await ownersPhone.list()), 1);
    assert.equal(unreadIn(await readNotices(ownersPhone.database, found.farm, owner, null)), 1, "by the server's own word");
    await found.server.close();
  });

  test("a mark on something that the server has cleared away goes with it, and nobody is asked", async () => {
    const found = await toldThisMorning();
    const [phone] = await phonesOf(found, [owner]);
    const [care] = await phone.list();
    await markRead(phone.database, owner, care.id);
    await found.server.query("delete from public.notifications where id = $1", [care.id]);
    await phone.sync();
    assert.deepEqual(await countWaiting(phone.database, owner), { waiting: 0, refused: 0 });
    assert.equal((await phone.database.all("select 1 from notifications where id = ?", [care.id])).length, 0);
    await found.server.close();
  });

  test("something urgent comes with the next sync, and someone who leaves the farm has nothing of it left", async () => {
    const found = await toldThisMorning();
    const [ownersPhone, workersPhone] = await phonesOf(found, [owner, worker]);
    const hay = await addFeedItem(found.server, owner, found.farm, { name: "Hay" });
    await addFeedMovement(found.server, owner, found.farm, hay, { kind: "purchase", quantity: 5, recorded_on: day });
    await addFeedMovement(found.server, owner, found.farm, hay, { quantity: 5, recorded_on: day });
    await found.tick(at("10:00"));
    await workersPhone.sync();
    const [urgent] = await workersPhone.list();
    assert.deepEqual([urgent.kind, urgent.priority, urgent.details.name, urgent.isRead], ["feed", "critical", "Hay", false]);
    await ownersPhone.sync();
    assert.equal((await ownersPhone.list()).find((notice) => notice.kind === "feed").isRead, true, "the owner wrote it down: they know");
    await removeMember(found.server, owner, found.farm, worker);
    await workersPhone.sync();
    assert.equal((await workersPhone.database.all("select 1 from notifications")).length, 0);
    await found.server.close();
  });
});
