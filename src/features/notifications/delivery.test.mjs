import { test } from "node:test";
import assert from "node:assert/strict";
import { deliver, message } from "../../../supabase/functions/send-reminders/delivery.ts";

test("reminders name the farm and omit empty categories in each language", () => {
  const row = { farm_name: "North", care: 2, births: 0, feed: 1, language: "fr" };
  assert.equal(message(row).body, "Soins: 2 · Stocks bas: 1");
  assert.equal(message({ ...row, language: "en" }).body, "Health checks: 2 · Low stocks: 1");
  assert.equal(message({ language: "en" }).body, "Notifications are working on this phone.");
});
test("the cleaning and the equipment that are due are in the summary, also when nothing else is", () => {
  const row = { farm_name: "North", care: 0, births: 1, feed: 0, cleaning: 2, equipment: 1, language: "en" };
  assert.equal(message(row).body, "Lambings: 1 · Cleaning: 2 · Equipment: 1");
  assert.equal(message({ ...row, births: 0, equipment: 0, language: "fr" }).body, "Nettoyage: 2");
  assert.equal(message({ ...row, births: 0, cleaning: 0, language: "fr" }).body, "Matériel: 1");
});
test("each batch matches invalid tokens to the right registration and keeps transient errors", async () => {
  const retired = [];
  const sizes = [];
  const rows = Array.from({ length: 102 }, (_, registration) => ({ registration, language: "en" }));
  const result = await deliver(
    rows,
    async (batch) => {
      sizes.push(batch.length);
      return batch.map((_, i) => (i === 0 ? { status: "error", details: { error: "DeviceNotRegistered" } } : i === 1 ? { status: "error" } : { status: "ok" }));
    },
    (row) => retired.push(row.registration),
  );
  assert.deepEqual(sizes, [100, 2]);
  assert.deepEqual(retired, [0, 100]);
  assert.deepEqual(result, { sent: 98, failed: 4 });
});

test("a batch that cannot be sent, or a registration that cannot be removed, does not keep the others from their reminder", async () => {
  const rows = Array.from({ length: 250 }, (_, registration) => ({ registration, language: "en" }));
  let batches = 0;
  const result = await deliver(
    rows,
    async (batch) => {
      batches += 1;
      if (batches === 1) {
        throw new Error("Delivery failed");
      }
      return batch.map((_, i) => (i === 0 ? { status: "error", details: { error: "DeviceNotRegistered" } } : { status: "ok" }));
    },
    async () => {
      throw new Error("Reminder request failed");
    },
  );
  assert.equal(batches, 3);
  assert.deepEqual(result, { sent: 148, failed: 102 });
});

test("notification opt-in follows the active farm and language; other accounts and phones are untouched", async () => {
  const { registerDevice, clearDevice } = await import("./registration-flow.ts");
  const stored = new Map();
  const data = [];
  const adapter = {
    preference: (user) => stored.get(user),
    save: (user, next) => (next === null ? stored.delete(user) : stored.set(user, next)),
    upsert: async (row) => {
      const previous = data.find((r) => r.device_id === row.device_id && r.farm_id === row.farm_id && r.user_id === row.user_id);
      if (previous) Object.assign(previous, row);
      else data.push({ ...row });
    },
    refreshOthers: async (row) => {
      for (const other of data)
        if (other.device_id === row.device_id && other.user_id === row.user_id && other.farm_id !== row.farm_id)
          Object.assign(other, { token: row.token, language: row.language });
    },
    remove: async (user, device) => {
      for (let i = data.length - 1; i >= 0; i--) if (data[i].user_id === user && data[i].device_id === device) data.splice(i, 1);
    },
  };
  const row = { user_id: "one", farm_id: "North", language: "en", device_id: "phone", token: "mock-1", platform: "android" };
  await registerDevice(adapter, row, () => true);
  assert.deepEqual(data, []);
  stored.set("one", "on");
  stored.set("two", "on");
  await registerDevice(adapter, row, () => false);
  assert.deepEqual(data, []);
  await registerDevice(adapter, row, () => true);
  await registerDevice(adapter, { ...row, user_id: "two" }, () => true);
  await registerDevice(adapter, { ...row, device_id: "tablet" }, () => true);
  await registerDevice(adapter, { ...row, farm_id: "West", language: "fr", token: "mock-2" }, () => true);
  assert.deepEqual(
    data.map((r) => [r.farm_id, r.language, r.token]),
    [
      ["North", "fr", "mock-2"],
      ["North", "en", "mock-1"],
      ["North", "en", "mock-1"],
      ["West", "fr", "mock-2"],
    ],
  );
  await assert.rejects(
    clearDevice(
      {
        ...adapter,
        remove: async () => {
          throw new Error("offline");
        },
      },
      "one",
      "phone",
    ),
    /offline/,
  );
  assert.equal(stored.get("one"), "removing");
  await registerDevice(adapter, row, () => true);
  assert.equal(data[0].language, "fr");
  await clearDevice(adapter, "one", "phone");
  assert.deepEqual(
    data.map((r) => [r.user_id, r.device_id]),
    [
      ["two", "phone"],
      ["one", "tablet"],
    ],
  );
  assert.equal(stored.has("one"), false);
  assert.equal(stored.get("two"), "on");
});

test("notification opt-out invalidates queued work, even while a registration is in flight", async () => {
  const { registerDevice, clearDevice } = await import("./registration-flow.ts");
  let saved = "on";
  const calls = [];
  const row = { user_id: "one", farm_id: "farm", language: "en", device_id: "phone", token: "fixture", platform: "ios" };
  const start = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const adapter = {
    preference: () => saved,
    save: (_, value) => {
      saved = value;
    },
    upsert: async () => {
      calls.push("register");
      start.resolve();
      await finish.promise;
    },
    refreshOthers: async () => calls.push("refresh"),
    remove: async () => calls.push("remove"),
  };
  const first = registerDevice(adapter, row, () => true);
  await start.promise;
  const second = registerDevice(adapter, row, () => true);
  const remove = clearDevice(adapter, "one", "phone");
  finish.resolve();
  await Promise.all([first, second, remove]);
  assert.deepEqual(calls, ["register", "remove"]);
  assert.equal(saved, null);
});
