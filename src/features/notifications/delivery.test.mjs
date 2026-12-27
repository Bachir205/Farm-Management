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
