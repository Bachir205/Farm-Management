// Checks how notifications are sent: in groups, noted one by one, tried again after a
// pause when that can help, given up when it cannot, and asked about a quarter of an
// hour later. Expo is played by the test, which answers as Expo does; the database is a
// real Postgres in memory. And the function on the edge itself, with its two keys.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { channelOf, messageOf, tagOf } from "../../../supabase/functions/send-reminders/messages.ts";
import { run } from "../../../supabase/functions/send-reminders/run.ts";
import { addHealthRecord, addSheep, addUpkeep } from "../../lib/sync/testing/phone-and-server.mjs";
import { notifiedFarm, owner, worker } from "./testing/notified-farm.mjs";

const farm = "11111111-0000-4000-8000-00000000000a";
const job = (delivery, values = {}) => ({
  delivery,
  token: `ExponentPushToken[${delivery}]`,
  app_level: 2,
  platform: "android",
  language: "en",
  sound: true,
  vibration: true,
  notification: "22222222-0000-4000-8000-00000000000b",
  farm,
  person: owner,
  farm_name: "Keur Samba",
  kind: "feed",
  priority: "critical",
  item_key: "feed:1",
  stage: "empty",
  day: null,
  today: "2026-12-15",
  details: '{"id":"1","name":"Hay"}',
  money_details: false,
  owed: null,
  expires_at: "2026-12-16T10:00:00Z",
  ...values,
});
const now = Date.parse("2026-12-15T10:00:00Z");

// A database that hands over these jobs once, and notes what it is told.
function serverWith(jobs, receipts = []) {
  const noted = [];
  const heard = [];
  return {
    noted,
    heard,
    claim: async (most) => jobs.splice(0, most),
    settle: async (results) => void noted.push(...results),
    claimReceipts: async (most) => receipts.splice(0, most),
    settleReceipts: async (results) => void heard.push(...results),
  };
}
const ok = (id) => ({ status: "ok", id });
const refused = (error) => ({ status: "error", message: "no", details: { error } });
const accepts = async (messages) => ({ status: 200, body: { data: messages.map((message) => ok(`ticket of ${message.to}`)) } });
const whole = { until: now + 1000, now: () => now };

describe("a run of the sender", () => {
  test("sends a hundred at a time, and notes each ticket at its own delivery", async () => {
    const server = serverWith(Array.from({ length: 230 }, (_, index) => job(index + 1)));
    const sizes = [];
    const expo = {
      send: async (messages) => {
        sizes.push(messages.length);
        return accepts(messages);
      },
    };
    assert.deepEqual(await run(server, expo, whole), { sent: 230, failed: 0, receipts: 0 });
    assert.deepEqual(sizes, [100, 100, 30]);
    assert.ok(server.noted.every((result) => result.ticket === `ticket of ExponentPushToken[${result.delivery}]`));
  });

  test("tries again what may go better later, and gives up what will not", async () => {
    const server = serverWith([job(1), job(2), job(3), job(4), job(5)]);
    const expo = {
      send: async () => ({
        status: 200,
        body: { data: [ok("a"), refused("DeviceNotRegistered"), refused("MessageRateExceeded"), { status: "error", message: "?" }, refused("MessageTooBig")] },
      }),
    };
    await run(server, expo, whole);
    assert.deepEqual(server.noted, [
      { delivery: 1, ticket: "a" },
      { delivery: 2, error: "DeviceNotRegistered", retry: false },
      { delivery: 3, error: "MessageRateExceeded", retry: true },
      { delivery: 4, error: "refused", retry: true },
      { delivery: 5, error: "MessageTooBig", retry: false },
    ]);
  });

  test("keeps everything for later without a connection, and when Expo is busy, down or closed to it", async () => {
    const offline = serverWith([job(1), job(2)]);
    await run(offline, { send: async () => Promise.reject(new Error("no network")) }, whole);
    assert.deepEqual(offline.noted, [
      { delivery: 1, error: "offline", retry: true },
      { delivery: 2, error: "offline", retry: true },
    ]);
    for (const [answer, expected] of [
      [
        { status: 429, body: null, retryAfter: 90 },
        { error: "expo 429", retry: true, after: 90 },
      ],
      [
        { status: 503, body: null },
        { error: "expo 503", retry: true },
      ],
      [
        { status: 401, body: { errors: [{ code: "UNAUTHORIZED" }] } },
        { error: "expo 401", retry: true },
      ],
      [
        { status: 200, body: "<html>" },
        { error: "unreadable", retry: true },
      ],
      [
        { status: 200, body: { data: [ok("only one")] } },
        { error: "unreadable", retry: true },
      ],
    ]) {
      const server = serverWith([job(1), job(2)]);
      let calls = 0;
      await run(server, { send: async () => (calls += 1) && answer }, whole);
      assert.deepEqual(server.noted, [
        { delivery: 1, ...expected },
        { delivery: 2, ...expected },
      ]);
      assert.equal(calls, 1);
    }
  });

  test("one message that has its whole group refused does not cost the others", async () => {
    const server = serverWith(Array.from({ length: 100 }, (_, index) => job(index + 1)));
    let calls = 0;
    const expo = {
      send: async (messages) => {
        calls += 1;
        return messages.some((message) => message.to.includes("[37]")) ? { status: 400, body: { errors: [{ code: "VALIDATION_ERROR" }] } } : accepts(messages);
      },
    };
    assert.deepEqual(await run(server, expo, whole), { sent: 99, failed: 1, receipts: 0 });
    assert.deepEqual(
      server.noted.filter((result) => !result.ticket),
      [{ delivery: 37, error: "VALIDATION_ERROR", retry: false }],
    );
    assert.ok(calls < 20, `${calls} requests`);
  });

  test("asks what became of the tickets, and asks again for those that are not there yet", async () => {
    const asked = ["a", "b", "c", "toString"].map((ticket, index) => ({ delivery: index + 1, ticket }));
    const server = serverWith([], asked);
    const expo = { receipts: async () => ({ status: 200, body: { data: { a: { status: "ok" }, b: refused("DeviceNotRegistered") } } }) };
    assert.deepEqual(await run(server, expo, whole), { sent: 0, failed: 0, receipts: 2 });
    assert.deepEqual(server.heard, [
      { delivery: 1, ok: true },
      { delivery: 2, error: "DeviceNotRegistered", retry: false },
    ]);
    for (const receipts of [async () => Promise.reject(new Error("no network")), async () => ({ status: 500, body: null })]) {
      const later = serverWith([], [{ delivery: 1, ticket: "a" }]);
      assert.deepEqual(await run(later, { receipts }, whole), { sent: 0, failed: 0, receipts: 0 });
      assert.deepEqual(later.heard, []);
    }
  });

  test("ends in time, and leaves the rest to the next one", async () => {
    const jobs = Array.from({ length: 1200 }, (_, index) => job(index + 1));
    const server = serverWith(jobs);
    let clock = now;
    const expo = {
      send: async (messages) => {
        clock += 100;
        return accepts(messages);
      },
    };
    const { sent } = await run(server, expo, { until: now + 700, now: () => clock });
    assert.equal(sent, 1000);
    assert.equal(jobs.length, 200, "what was handed over is always sent and noted");
  });
});

describe("the message for one phone", () => {
  test("rings as the phone asked for, and what is urgent as urgent", () => {
    const phone = { app_level: 2, priority: "normal", sound: true, vibration: true };
    assert.equal(channelOf(phone), "reminders");
    assert.equal(channelOf({ ...phone, vibration: false }), "reminders-sound");
    assert.equal(channelOf({ ...phone, sound: false }), "reminders-vibration");
    assert.equal(channelOf({ ...phone, sound: false, vibration: false }), "reminders-silent");
    assert.equal(channelOf({ ...phone, sound: false, priority: "critical" }), "urgent");
    assert.equal(channelOf({ ...phone, app_level: 1, priority: "critical" }), "reminders", "an app of before has that one alone");
    assert.equal(messageOf(job(1, { sound: false, priority: "high" }), now).sound, null);
    assert.equal(messageOf(job(1, { sound: false }), now).sound, "default");
  });

  test("passes the focus modes of an iPhone when it is urgent, and only then", () => {
    const levelOf = (values) => messageOf(job(1, values), now).interruptionLevel;
    assert.equal(levelOf({ platform: "ios" }), "time-sensitive");
    for (const priority of ["high", "normal"]) assert.equal(levelOf({ platform: "ios", priority }), undefined, priority);
    assert.equal("interruptionLevel" in messageOf(job(1), now), false, "Android has its channels for that");
    const { ios } = JSON.parse(readFileSync("app.json", "utf8")).expo;
    assert.equal(ios.entitlements["com.apple.developer.usernotifications.time-sensitive"], true, "without it an iPhone takes it for any other");
  });

  test("lasts as long as it is worth something, and the same thing has the same name on a phone", () => {
    const message = messageOf(job(1), now);
    assert.equal(message.ttl, 86400);
    assert.equal(messageOf(job(1, { expires_at: "2026-12-15T10:00:01Z" }), now).ttl, 60);
    assert.equal(message.tag, tagOf(farm, "feed:1"));
    assert.equal(message.collapseId, message.tag);
    const names = new Set();
    for (let index = 0; index < 5000; index += 1) names.add(tagOf(farm, `feed:${index}`)).add(tagOf("22222222-0000-4000-8000-00000000000a", `feed:${index}`));
    assert.equal(names.size, 10000);
    assert.ok([...names].every((name) => /^[0-9a-f]{8}-[0-9a-f]{16}$/.test(name)));
  });

  test("says which row it is, for whom and of what, and nothing of the money", () => {
    const { data } = messageOf(job(1), now);
    assert.deepEqual(data, {
      notification: "22222222-0000-4000-8000-00000000000b",
      farm,
      person: owner,
      kind: "feed",
      stage: "empty",
      day: null,
      details: { id: "1", sheep: undefined, count: undefined, care: undefined, title: undefined, month: undefined },
    });
    assert.deepEqual(JSON.parse(JSON.stringify(data)).details, { id: "1" });
    const payment = { kind: "payment", priority: "high", stage: "late", day: "2026-12-10", details: '{"count":2,"buyer":"Ousmane"}' };
    const hidden = messageOf(job(1, payment), now);
    assert.deepEqual([hidden.title, hidden.body], ["Overdue payment", "Open the app to see it · Keur Samba"]);
    assert.equal(JSON.stringify(hidden).includes("Ousmane"), false);
    // A server of before says how much in all: nothing is said of how much of it that day is for.
    const shown = messageOf(job(1, { ...payment, money_details: true, owed: 45000, language: "fr" }), now);
    assert.deepEqual(
      [shown.title, shown.body],
      ["Paiement à recevoir : Ousmane", "Paiement en retard depuis le 10 déc. · Solde total : 45\u202f000\u00a0FCFA · Keur Samba"],
    );
  });

  test("a summary says the first four things, and how many more", () => {
    const line = (kind, stage, day, details) => ({ kind, stage, priority: "high", day, details });
    const lines = [
      line("feed", "empty", null, { name: "Hay" }),
      line("care", "today", "2026-12-15", { care: "vaccination", title: "PPR", count: 12 }),
      line("lambing", "soon", "2026-12-18", { count: 1, tags: ["SN-014"] }),
      line("payment", "late", "2026-12-10", { count: 1, buyer: "Ousmane" }),
    ];
    const summary = { kind: "summary", stage: "sent", priority: "high", day: "2026-12-15", details: JSON.stringify({ slot: "morning", count: 6, lines }) };
    const english = messageOf(job(1, summary), now);
    assert.deepEqual(
      [english.title, ...english.body.split("\n")],
      [
        "Keur Samba: 6 things to see to",
        "Hay is out · Nothing is left",
        "Vaccination: PPR · 12 animals · Due today",
        "Lambing: #SN-014 · Expected Dec 18",
        "Overdue payment · Open the app to see it",
        "and 2 more",
      ],
    );
    assert.deepEqual(JSON.parse(JSON.stringify(english.data.details)), { count: 6 }, "the phone opens the whole list");
    const french = messageOf(job(1, { ...summary, language: "fr", details: JSON.stringify({ slot: "evening", count: 1, lines: lines.slice(1, 2) }) }), now);
    assert.deepEqual([french.title, french.body], ["Keur Samba : 1 chose pour demain", "Vaccination : PPR · 12 animaux · À faire aujourd'hui"]);
  });
});

describe("what becomes of a notification", () => {
  const day = "2026-12-15";
  const at = (hour) => `${day}T${hour}:00Z`;

  // A farm with something urgent on its way to the owner's phone, and a sender whose Expo is played.
  async function onItsWay(phones = [{}]) {
    const found = await notifiedFarm();
    const registrations = [];
    for (const [index, values] of phones.entries()) registrations.push(await found.phone(owner, { device: `phone-${index}`, ...values }));
    await found.startAt();
    await found.tick("2026-12-14T08:01:00Z");
    await found.tick(at("07:00"));
    const ewe = await addSheep(found.server, owner, found.farm, { tag_number: "SN-014" });
    await addHealthRecord(found.server, worker, found.farm, ewe, { kind: "treatment", title: "Fever", recorded_on: day, emergency: "open" });
    await found.tick(at("10:00"));
    const sendAt = (moment, expo) =>
      run(
        {
          claim: (most) => found.claim(moment, most),
          settle: (results) => found.settle(results, moment),
          claimReceipts: async (most) => found.sender("select * from public.claim_notification_receipts($1, $2)", [most, moment]),
          settleReceipts: (results) => found.sender("select public.settle_notification_receipts($1::jsonb, $2)", [JSON.stringify(results), moment]),
        },
        expo,
        { until: Date.now() + 60000 },
      );
    const states = async () => (await found.deliveries()).map((delivery) => delivery.status);
    return { ...found, registrations, sendAt, states };
  }
  const silent = { send: accepts, receipts: async () => ({ status: 200, body: { data: {} } }) };

  test("written down, taken by Expo, passed on by it: three things, and none of them says that the phone showed it", async () => {
    const { server, sendAt, states, all } = await onItsWay();
    assert.deepEqual(await states(), ["queued"]);
    await sendAt(at("10:00"), silent);
    assert.deepEqual(await states(), ["accepted"]);
    await sendAt(at("10:14"), { ...silent, receipts: () => assert.fail("too early") });
    await sendAt(at("10:15"), silent);
    assert.deepEqual(await states(), ["accepted"], "the receipt is not there yet");
    const passed = { ...silent, receipts: async (ids) => ({ status: 200, body: { data: Object.fromEntries(ids.map((id) => [id, { status: "ok" }])) } }) };
    await sendAt(at("10:30"), passed);
    assert.deepEqual(await states(), ["passed_on"]);
    assert.equal((await all("select opened_at from public.notifications where user_id = $1", [owner]))[0].opened_at, null);
    await server.close();
  });

  test("a receipt that never comes ends as unknown", async () => {
    const { server, sendAt, states } = await onItsWay();
    await sendAt(at("10:00"), silent);
    await sendAt("2026-12-16T08:59:00Z", silent);
    assert.deepEqual(await states(), ["accepted"]);
    await sendAt("2026-12-16T09:20:00Z", silent);
    assert.deepEqual(await states(), ["unknown"]);
    await server.close();
  });

  test("a failure that passes is tried again after a pause that grows, eight times in all, and never after its time", async () => {
    const { server, sendAt, deliveries, states } = await onItsWay();
    const down = { ...silent, send: async () => ({ status: 503, body: null }) };
    const pauses = [];
    let moment = Date.parse(at("10:00"));
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await sendAt(new Date(moment).toISOString(), down);
      const [delivery] = await deliveries();
      pauses.push((delivery.next_at.getTime() - moment) / 60000);
      // A second before nothing is tried.
      await sendAt(new Date(delivery.next_at.getTime() - 1000).toISOString(), { ...silent, send: () => assert.fail("too early") });
      // The database counts thousandths of these thousandths.
      moment = delivery.next_at.getTime() + 1;
    }
    for (const [index, pause] of pauses.entries()) {
      const least = Math.min(2 ** index, 60);
      assert.ok(pause >= least && pause <= least * 1.26, `pause ${index}: ${pause}`);
    }
    assert.deepEqual(await states(), ["failed"]);
    await server.close();

    const late = await onItsWay();
    await late.sendAt(at("10:00"), down);
    await late.sendAt("2026-12-16T10:00:00Z", { ...silent, send: () => assert.fail("its day has passed") });
    assert.deepEqual(await late.states(), ["expired"]);
    await late.server.close();
  });

  test("Expo's own pause is respected when it is longer", async () => {
    const { server, sendAt, deliveries } = await onItsWay();
    await sendAt(at("10:00"), { ...silent, send: async () => ({ status: 429, body: null, retryAfter: 600 }) });
    const [delivery] = await deliveries();
    assert.equal(delivery.next_at.toISOString(), "2026-12-15T10:10:00.000Z");
    await server.close();
  });

  test("a phone that is no longer registered is forgotten, by the ticket or by the receipt, and the others are written to", async () => {
    const { server, sendAt, states, all, registrations } = await onItsWay([{}, {}, {}]);
    const first = {
      ...silent,
      send: async (messages) => ({ status: 200, body: { data: messages.map(({ to }) => (to.endsWith("0") ? refused("DeviceNotRegistered") : ok(to))) } }),
    };
    await sendAt(at("10:00"), first);
    assert.deepEqual(await states(), ["failed", "accepted", "accepted"]);
    const receipts = async () => ({ status: 200, body: { data: { "token-a-phone-1": refused("DeviceNotRegistered"), "token-a-phone-2": { status: "ok" } } } });
    await sendAt(at("10:15"), { ...silent, receipts });
    assert.deepEqual(await states(), ["failed", "failed", "passed_on"]);
    assert.deepEqual(
      (await all("select id from public.push_tokens")).map((row) => row.id),
      [registrations[2]],
    );
    await server.close();
  });

  test("a phone that registered again in the meantime keeps its new registration", async () => {
    const { server, sendAt, all, as, registrations } = await onItsWay();
    const expo = {
      ...silent,
      send: async () => {
        await as(owner, "update public.push_tokens set token = 'a newer one' where id = $1", [registrations[0]]);
        return { status: 200, body: { data: [refused("DeviceNotRegistered")] } };
      },
    };
    await sendAt(at("10:00"), expo);
    assert.deepEqual(
      (await all("select token from public.push_tokens")).map((row) => row.token),
      ["a newer one"],
    );
    await server.close();
  });

  test("handed over and never answered for, it goes again after three minutes under the same name; two runs at once take it once", async () => {
    const { server, claim, sendAt, states } = await onItsWay();
    const [lost] = await claim(at("10:00"));
    assert.deepEqual(await claim(at("10:02")), []);
    const names = [];
    const expo = {
      ...silent,
      send: async (messages) => {
        names.push(...messages.map((message) => message.tag));
        return accepts(messages);
      },
    };
    await sendAt(at("10:03"), expo);
    assert.deepEqual(names, [messageOf(lost, now).tag]);
    assert.deepEqual(await states(), ["accepted"]);
    await server.close();
  });

  test("read on the phone, or settled, before it goes: it does not go", async () => {
    const { server, as, claim, states } = await onItsWay();
    await as(owner, "update public.notifications set read_at = now()");
    assert.deepEqual(await claim(at("10:00")), []);
    assert.deepEqual(await states(), ["cancelled"]);
    await server.close();
  });
});

describe("the function on the edge", () => {
  // The function as Deno runs it, with a server and an Expo played by the test.
  async function edge(answers) {
    const calls = [];
    let handler;
    const values = { SUPABASE_URL: "https://project.test", SUPABASE_SERVICE_ROLE_KEY: "service", SUPABASE_ANON_KEY: "anon", CRON_SECRET: "the key" };
    globalThis.Deno = { env: { get: (name) => values[name] }, serve: (callback) => (handler = callback) };
    const before = globalThis.fetch;
    globalThis.fetch = async (address, options = {}) => {
      const call = { address: String(address), headers: options.headers, body: options.body ? JSON.parse(options.body) : null };
      calls.push(call);
      const answer = answers(call) ?? { status: 404, body: {} };
      return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), { status: answer.status ?? 200 });
    };
    await import(`../../../supabase/functions/send-reminders/index.ts?edge=${Math.random()}`);
    const ask = async (body, headers = {}) => {
      const response = await handler(new Request("https://project.test/functions/v1/send-reminders", { method: "POST", headers, body: JSON.stringify(body) }));
      return { status: response.status, body: await response.json() };
    };
    const end = () => {
      globalThis.fetch = before;
      delete globalThis.Deno;
    };
    return { calls, ask, end, handler };
  }

  test("runs only for the database, which has the key, and sends what it is handed", async () => {
    const { calls, ask, end, handler } = await edge(({ address, body }) => {
      if (address.endsWith("/rpc/claim_notification_deliveries")) return { body: calls.length > 1 ? [] : [job(7)] };
      if (address.endsWith("/rpc/claim_notification_receipts")) return { body: [] };
      if (address.endsWith("/rpc/settle_notification_deliveries")) return { status: 204 };
      if (address.endsWith("/push/send")) return { body: { data: body.map(() => ok("ticket")) } };
      return null;
    });
    assert.equal((await ask({ mode: "run" })).status, 401);
    assert.equal((await ask({ mode: "run" }, { "x-cron-secret": "a guess" })).status, 401);
    assert.equal((await ask({ mode: "anything" }, { "x-cron-secret": "the key" })).status, 401);
    assert.equal((await handler(new Request("https://project.test", { method: "GET" }))).status, 405);
    assert.equal(calls.length, 0);
    assert.deepEqual(await ask({ mode: "run" }, { "x-cron-secret": "the key" }), { status: 200, body: { sent: 1, failed: 0, receipts: 0 } });
    assert.deepEqual(
      calls.map((call) => call.address.split("/").at(-1)),
      ["claim_notification_deliveries", "send", "settle_notification_deliveries", "claim_notification_receipts"],
    );
    assert.deepEqual(calls[2].body, { results: [{ delivery: 7, ticket: "ticket" }] });
    end();
  });

  test("a test message goes to the phone of whoever asks, with their own rights, as that phone wants it, before and after the new columns", async () => {
    for (const isNew of [true, false]) {
      const { calls, ask, end } = await edge(({ address, body }) => {
        if (address.endsWith("/auth/v1/user")) return { body: { id: owner } };
        if (address.includes("/push_tokens?")) {
          const isAsked = address.includes("app_level");
          if (isAsked && !isNew) return { status: 400, body: {} };
          return { body: [{ registration: "r", token: "t", language: "fr", ...(isAsked ? { sound: false, vibration: true, app_level: 2 } : {}) }] };
        }
        if (address.endsWith("/push/send")) return { body: { data: body.map(() => ok("ticket")) } };
        return null;
      });
      assert.equal((await ask({ mode: "test", farmId: farm })).status, 401);
      const answer = await ask({ mode: "test", farmId: farm, deviceId: "phone" }, { Authorization: "Bearer of the owner" });
      assert.deepEqual(answer, { status: 200, body: { sent: 1, failed: 0 } });
      const [message] = calls.at(-1).body;
      assert.deepEqual(
        [message.channelId, message.sound, message.title, message.body],
        [isNew ? "reminders-vibration" : "reminders", isNew ? null : "default", "Farm Management", "Les notifications fonctionnent sur ce téléphone."],
      );
      assert.deepEqual(message.data, { kind: "test" }, "by which the app sees that it has come through");
      const reading = calls.find((call) => call.address.includes("/push_tokens?"));
      assert.equal(reading.headers.Authorization, "Bearer of the owner", "never the key of the server");
      assert.ok(reading.address.includes(`user_id=eq.${owner}`) && reading.address.includes("device_id=eq.phone"));
      assert.equal((await ask({ mode: "test", farmId: "not a farm" }, { Authorization: "Bearer of the owner" })).status, 400);
      end();
    }
  });

  test("the summary of before still answers, as the way back", async () => {
    const { ask, end } = await edge(({ address, body }) => {
      if (address.includes("/rpc/daily_reminders"))
        return { body: address.endsWith("offset=0") ? [{ registration: "r", token: "t", language: "en", farm_name: "North", care: 2 }] : [] };
      if (address.endsWith("/push/send")) return { body: { data: body.map(() => ok("ticket")) } };
      return null;
    });
    assert.equal((await ask({ mode: "daily" })).status, 401);
    assert.deepEqual(await ask({ mode: "daily" }, { "x-cron-secret": "the key" }), { status: 200, body: { sent: 1, failed: 0 } });
    end();
  });
});

test("the sender and the database agree on what is handed over", async () => {
  const { server, farm: here, phone, startAt, tick, claim } = await notifiedFarm();
  await phone(owner, { language: "fr", sound: false });
  await addUpkeep(server, owner, here, { name: "Shelter A", first_due_on: "2026-12-14" });
  await startAt();
  await tick("2026-12-14T08:00:00Z");
  await tick("2026-12-15T07:00:00Z");
  const [handed] = await claim("2026-12-15T07:00:00Z");
  assert.deepEqual(Object.keys(handed).sort(), Object.keys(job(1)).sort());
  const message = messageOf(handed, Date.parse("2026-12-15T07:00:00Z"));
  assert.deepEqual(
    [message.title, message.body, message.channelId, message.ttl],
    ["Keur Samba : 1 chose à voir", "Nettoyer : Shelter A · Prévu le 14 déc., pas encore fait", "reminders-vibration", 43200],
  );
  await server.close();
});
