// Checks what the server is told of a phone: who it rings for, in which farms and how, and
// that it stops when it should. The server and the phone's own memory are played by the test.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import * as sent from "../../../supabase/functions/send-reminders/messages.ts";
import { channelOf, tagOf } from "./notification-names.ts";
import { bringInStep, forgetToken, leavePhone, registerPhone, tellAgainAfter, turnOff } from "./registration-flow.ts";

const always = () => true;

// A server, and as many phones as the test needs. Each phone has a memory of its own.
function playedServer() {
  const server = {
    rows: [],
    requests: 0,
    online: true,
    // The farms that take nobody: the person has left them, or they are not on the server yet.
    closed: new Set(),
  };
  const ask = () => {
    if (!server.online) throw new Error("offline");
    server.requests += 1;
  };
  const phone = (device) => {
    const decisions = new Map();
    let holder = null;
    let told = null;
    const store = {
      decision: (user) => decisions.get(user) ?? null,
      decide: (user, decision) => (decision === null ? decisions.delete(user) : decisions.set(user, decision)),
      holder: () => holder,
      hold: (user) => {
        holder = user;
      },
      told: () => told,
      noteTold: (next) => {
        told = next;
      },
      register: async (row) => {
        ask();
        if (server.closed.has(row.farm_id)) return "refused";
        const known = server.rows.find((one) => one.device_id === row.device_id && one.farm_id === row.farm_id && one.user_id === row.user_id);
        if (known) Object.assign(known, row);
        else server.rows.push({ ...row });
        return "taken";
      },
      remove: async (user, name) => {
        ask();
        server.rows = server.rows.filter((row) => row.user_id !== user || row.device_id !== name);
      },
      release: async (name) => {
        ask();
        server.rows = server.rows.filter((row) => row.device_id !== name || row.user_id === store.signedIn);
      },
      signedIn: null,
    };
    const row = (user, farm, values = {}) => ({
      user_id: user,
      farm_id: farm,
      device_id: device,
      token: `token-${device}`,
      platform: "android",
      language: "en",
      app_level: 2,
      time_zone: "Africa/Dakar",
      sound: true,
      vibration: true,
      own_reminders: [],
      ...values,
    });
    return { store, device, row };
  };
  const registered = () => server.rows.map((row) => `${row.user_id} ${row.farm_id} ${row.device_id}`).sort();
  return { server, phone, registered };
}

describe("the names that the server and the phone share", () => {
  test("are the same for a notification, and no two are alike", () => {
    const farms = ["11111111-0000-4000-8000-00000000000a", "11111111-0000-4000-8000-00000000000b"];
    const keys = ["cleaning:1", "cleaning:2", "care:vaccination:2026-12-15:ppr", "reminder:1:2026-12-15:15:00:60", "Médaille d'été 🐑"];
    const names = farms.flatMap((farm) => keys.map((key) => tagOf(farm, key)));
    assert.deepEqual(
      names,
      farms.flatMap((farm) => keys.map((key) => sent.tagOf(farm, key))),
    );
    assert.equal(new Set(names).size, names.length);
    assert.ok(names.every((name) => name.length <= 64));
  });

  test("are the same for the way it rings", () => {
    for (const sound of [true, false]) {
      for (const vibration of [true, false]) {
        for (const priority of ["normal", "high", "critical"]) {
          assert.equal(channelOf({ sound, vibration }, priority === "critical"), sent.channelOf({ app_level: 2, priority, sound, vibration }));
        }
      }
    }
  });
});

describe("a phone that rings", () => {
  test("does so for whoever asked for it, in all their farms, in the language and the sound they want; other accounts and phones are untouched", async () => {
    const { server, phone, registered } = playedServer();
    const pocket = phone("pocket");
    const tablet = phone("tablet");
    const [north, west] = [pocket.row("one", "North"), pocket.row("one", "West")];

    await registerPhone(pocket.store, [north], always);
    assert.deepEqual(registered(), [], "nobody has asked for it");
    pocket.store.decide("one", "on");
    await registerPhone(pocket.store, [north], () => false);
    assert.deepEqual(registered(), [], "they have signed out in the meantime");
    await registerPhone(pocket.store, [], always);
    await registerPhone(pocket.store, [north], always);
    tablet.store.decide("one", "on");
    tablet.store.decide("two", "on");
    await registerPhone(tablet.store, [tablet.row("one", "North")], always);
    assert.deepEqual(registered(), ["one North pocket", "one North tablet"]);

    const french = { language: "fr", sound: false, token: "token-new" };
    await registerPhone(
      pocket.store,
      [
        { ...west, ...french },
        { ...north, ...french },
      ],
      always,
    );
    assert.deepEqual(registered(), ["one North pocket", "one North tablet", "one West pocket"]);
    assert.deepEqual(
      server.rows.map((row) => [row.device_id, row.language, row.sound, row.token]),
      [
        ["pocket", "fr", false, "token-new"],
        ["tablet", "en", true, "token-tablet"],
        ["pocket", "fr", false, "token-new"],
      ],
    );
  });

  test("asks nothing of the server as long as nothing has changed, and says it again after half a day", async () => {
    const { server, phone, registered } = playedServer();
    const { store, row } = phone("pocket");
    store.decide("one", "on");
    const rows = [row("one", "North"), row("one", "West")];
    const morning = Date.parse("2026-12-15T07:00:00Z");
    await registerPhone(store, rows, always, morning);
    assert.equal(server.requests, 2);
    await registerPhone(store, rows, always, morning + 60000);
    assert.equal(server.requests, 2);
    await registerPhone(store, [{ ...rows[0], own_reminders: ["reminder:1"] }, rows[1]], always, morning + 120000);
    assert.equal(server.requests, 4, "a reminder that the phone now gives by itself is said at once");

    server.rows = [];
    await registerPhone(store, [{ ...rows[0], own_reminders: ["reminder:1"] }, rows[1]], always, morning + 120000 + tellAgainAfter);
    assert.deepEqual(registered(), ["one North pocket", "one West pocket"], "the server had let go of it");
    await registerPhone(store, [{ ...rows[0], own_reminders: ["reminder:1"] }, rows[1]], always, morning);
    assert.equal(server.requests, 8, "a clock that was put back is not believed");
  });

  test("is asked again for a farm that did not take it, and rings for the others", async () => {
    const { server, phone, registered } = playedServer();
    const { store, row } = phone("pocket");
    store.decide("one", "on");
    server.closed.add("Just made");
    const rows = [row("one", "Just made"), row("one", "North")];
    await registerPhone(store, rows, always);
    assert.deepEqual(registered(), ["one North pocket"]);
    server.closed.clear();
    await registerPhone(store, rows, always);
    assert.deepEqual(registered(), ["one Just made pocket", "one North pocket"]);
  });

  test("is told to the server when the connection is back", async () => {
    const { server, phone, registered } = playedServer();
    const { store, row } = phone("pocket");
    store.decide("one", "on");
    server.online = false;
    await assert.rejects(registerPhone(store, [row("one", "North")], always), /offline/);
    server.online = true;
    await registerPhone(store, [row("one", "North")], always);
    assert.deepEqual(registered(), ["one North pocket"]);
  });
});

describe("a phone that stops", () => {
  const ringing = async () => {
    const played = playedServer();
    const pocket = played.phone("pocket");
    pocket.store.decide("one", "on");
    pocket.store.signedIn = "one";
    await registerPhone(pocket.store, [pocket.row("one", "North"), pocket.row("one", "West")], always);
    return { ...played, ...pocket };
  };

  test("turned off without a connection, it is off here at once and on the server at the next chance", async () => {
    const { server, store, row, registered } = await ringing();
    server.online = false;
    await assert.rejects(turnOff(store, "one", "pocket"), /offline/);
    assert.equal(store.decision("one"), "removing");
    server.online = true;
    await registerPhone(store, [row("one", "North", { language: "fr" })], always);
    assert.equal(server.rows[0].language, "en", "it is not registered again on the way");
    await bringInStep(store, "one", "pocket", true, always);
    assert.deepEqual([registered(), store.decision("one"), store.holder()], [[], null, null]);
  });

  test("turned off while it is being registered, it is off in the end", async () => {
    const calls = [];
    const start = Promise.withResolvers();
    const finish = Promise.withResolvers();
    const { store, row } = playedServer().phone("pocket");
    store.decide("one", "on");
    store.register = async ({ farm_id: farm }) => {
      calls.push(`register ${farm}`);
      start.resolve();
      await finish.promise;
      return "taken";
    };
    store.remove = async () => calls.push("remove");
    const first = registerPhone(store, [row("one", "North"), row("one", "West")], always);
    await start.promise;
    const second = registerPhone(store, [row("one", "North", { language: "fr" })], always);
    const off = turnOff(store, "one", "pocket");
    finish.resolve();
    await Promise.all([first, second, off]);
    assert.deepEqual(calls, ["register North", "remove"]);
    assert.equal(store.decision("one"), null);
  });

  test("turned off and on again in a hurry, it is on in the end", async () => {
    const { store, row, registered } = await ringing();
    const off = turnOff(store, "one", "pocket");
    store.decide("one", "on");
    const on = registerPhone(store, [row("one", "North")], always);
    await Promise.all([off, on]);
    assert.deepEqual([registered(), store.decision("one")], [["one North pocket"], "on"]);
  });

  test("forbidden in the settings of the phone, the server is told to stop; allowed again, it rings again by itself", async () => {
    const { server, store, row, registered } = await ringing();
    server.online = false;
    await assert.rejects(bringInStep(store, "one", "pocket", false, always), /offline/);
    assert.equal(store.decision("one"), "on", "asked again the next time");
    server.online = true;
    await bringInStep(store, "one", "pocket", false, always);
    await registerPhone(store, [row("one", "North")], always);
    assert.deepEqual([registered(), store.decision("one")], [[], "blocked"]);
    const asked = server.requests;
    await bringInStep(store, "one", "pocket", false, always);
    assert.equal(server.requests, asked, "the server is told once");

    await bringInStep(store, "one", "pocket", true, always);
    await registerPhone(store, [row("one", "North")], always);
    assert.deepEqual([registered(), store.decision("one")], [["one North pocket"], "on"]);
  });

  test("signed out, nothing comes any more; signed in again, it rings as before", async () => {
    const { store, row, registered } = await ringing();
    await leavePhone(store, "one", "pocket");
    assert.deepEqual([registered(), store.holder()], [[], null]);
    // The app comes in front while the person is leaving.
    await registerPhone(store, [row("one", "North")], () => false);
    assert.deepEqual(registered(), []);
    await bringInStep(store, "one", "pocket", true, always);
    await registerPhone(store, [row("one", "North")], always);
    assert.deepEqual(registered(), ["one North pocket"]);
  });

  test("signed out without a connection, it is not rung for the one who left once someone else is there", async () => {
    const { server, store, row, registered } = await ringing();
    server.online = false;
    await assert.rejects(leavePhone(store, "one", "pocket"), /offline/);
    server.online = true;
    assert.equal(registered().length, 2);

    // The next person never asks for notifications: the other's stop all the same.
    store.signedIn = "two";
    await bringInStep(store, "two", "pocket", true, always);
    assert.deepEqual([registered(), store.holder(), store.decision("two")], [[], null, null]);
    await registerPhone(store, [row("two", "South")], always);
    assert.deepEqual(registered(), []);

    // The first one comes back, and finds their phone as they left it.
    store.signedIn = "one";
    await bringInStep(store, "one", "pocket", true, always);
    await registerPhone(store, [row("one", "North")], always);
    assert.deepEqual(registered(), ["one North pocket"]);
  });

  test("with nobody signed in any more, it stops listening by itself, once", async () => {
    const { server, store, row, registered } = await ringing();
    let forgotten = 0;
    const forget = async () => {
      if (!server.online) throw new Error("offline");
      forgotten += 1;
    };
    await forgetToken(store, () => false, forget);
    assert.equal(forgotten, 0, "someone is there");
    server.online = false;
    await assert.rejects(forgetToken(store, always, forget), /offline/);
    server.online = true;
    await forgetToken(store, always, forget);
    await forgetToken(store, always, forget);
    assert.equal(forgotten, 1);
    assert.equal(store.decision("one"), "on");
    await registerPhone(store, [row("one", "North", { token: "another" })], always);
    assert.ok(registered().includes("one North pocket"));
  });

  test("a phone that nobody registered asks nothing of anybody", async () => {
    const { server, phone } = playedServer();
    const { store } = phone("pocket");
    await bringInStep(store, "one", "pocket", false, always);
    await forgetToken(store, always, async () => assert.fail("nothing to forget"));
    await bringInStep(store, "one", null, true, () => false);
    assert.equal(server.requests, 0);
  });
});
