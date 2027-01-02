// Checks what a phone says of an alert that somebody asks for: that nothing is asked for before
// the farm has the record, what became of the request then, and whom the server tells. A real
// SQLite for each phone, a real Postgres in memory with the migrations, a clock of the test's
// own, and nothing is ever sent.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { countWaiting } from "../../lib/sync/local-changes.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import { addSheep, addUpkeep, addUpkeepRecord, changesFor, openPhone, pagesFor } from "../../lib/sync/testing/phone-and-server.mjs";
import { correctUpkeepRecord, emptiesEssential, readUpkeepEntry, readUpkeepRecord, recordUpkeep } from "../farm/upkeep/upkeep-records.ts";
import { correctHealth, endEmergency, readHealth, readHealthEntry, recordHealth } from "../sheep/health-records.ts";
import { readBoard } from "../tasks/task-records.ts";
import { alertOutcomeOf, alertStateOf } from "./alert-state.ts";
import { notifiedFarm, owner, worker } from "./testing/notified-farm.mjs";

const day = "2026-12-15";
const at = (hour) => `${day}T${hour}:00Z`;

let made = 0;
const nextId = () => `a1e27500-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;

// The farm on its server with a registered phone of each, and the worker's phone, which can lose its connection.
async function farmWithAlerts() {
  // The summary of that morning has gone.
  const found = await notifiedFarm({ from: at("08:00") });
  const { server, farm, phone, startAt, tick } = found;
  await phone(owner);
  await phone(worker, { language: "fr" });
  await startAt();
  await tick(at("08:01"));
  const database = await openPhone();
  const link = { isDown: false };
  const over = (call) => (request) => (link.isDown ? Promise.resolve({ ok: false, error: "offline" }) : call(request));
  const calls = { fetchPage: over(pagesFor(server, worker)), sendChange: over(changesFor(server, worker)) };
  const sync = () => syncAccount(database, calls, worker);
  assert.deepEqual(await sync(), { ok: true });
  // What goes out in this minute, once the server has looked at what changed.
  const ringsAt = async (hour) => {
    await tick(at(hour));
    return found.goesOut(at(hour));
  };
  const urgent = async () => (await readBoard(database, farm, day)).urgent;
  return { ...found, database, link, sync, ringsAt, urgent };
}

test("what a form says: off, on, without a connection, and with nobody else in the farm", () => {
  const all = [false, true].flatMap((asks) => [false, true].flatMap((isAlone) => [false, true].map((isOffline) => ({ asks, isAlone, isOffline }))));
  assert.deepEqual(all.map(alertStateOf), ["off", "off", "off", "off", "on", "offline", "alone", "alone"]);
});

describe("an animal in danger", () => {
  const report = (farm, sheepId, values = {}) => ({
    ...{ id: nextId(), farmId: farm, sheepId, userId: worker, kind: "treatment", title: "Snake bite", day },
    ...{ nextDueOn: null, withdrawalUntil: null, notes: null, isEmergency: true, at: `${day}T09:00:00.000Z` },
    ...values,
  });

  test("no alert is asked for before the farm has the report, and then one goes to everybody else, once", async () => {
    const { server, farm, database, link, sync, ringsAt, urgent, toldWords, told } = await farmWithAlerts();
    const ewe = await addSheep(server, owner, farm, { tag_number: "SN-014" });
    await sync();
    link.isDown = true;
    const event = report(farm, ewe);
    assert.deepEqual(await recordHealth(database, event), { ok: true });
    assert.deepEqual(await sync(), { ok: false, error: "offline" });

    // Saved on this phone, shown there as open and as not sent, and nowhere else.
    assert.equal(await alertOutcomeOf(database, "sheep_health_records", event.id), "waits");
    assert.equal((await urgent())[0].notSent, true);
    assert.equal((await readHealth(database, farm, ewe))[0].notSent, true);
    assert.deepEqual(await ringsAt("09:05"), []);
    assert.deepEqual(await told(owner), []);

    link.isDown = false;
    assert.deepEqual(await sync(), { ok: true });
    assert.equal(await alertOutcomeOf(database, "sheep_health_records", event.id), "asked");
    assert.equal((await urgent())[0].notSent, undefined);
    assert.deepEqual(await ringsAt("09:20"), ["owner critical emergency open"], "never whoever reported it");
    assert.deepEqual(await toldWords(worker), ["critical emergency open, read"]);
    assert.deepEqual(await toldWords(owner), ["critical emergency open"], "asked for and handed over, and nobody says that it was read");

    // Another word on the same report asks nobody again.
    const opened = await readHealthEntry(database, farm, event.id);
    const { id: _id, farmId: _farm, sheepId: _sheep, userId: _user, at: _at, ...entry } = event;
    assert.deepEqual(await correctHealth(database, farm, event.id, { ...entry, notes: "The vet is on his way", opened }), { ok: true });
    assert.equal((await readHealthEntry(database, farm, event.id)).notSent, undefined, "the farm knows of the emergency");
    await sync();
    assert.deepEqual(await ringsAt("09:30"), []);

    assert.deepEqual(await endEmergency(database, farm, event.id), { ok: true });
    await sync();
    await ringsAt("09:40");
    assert.deepEqual(await toldWords(owner), ["critical emergency open, over"]);
    await server.close();
  });

  test("a care that is no emergency asks for nothing, and one that becomes one later does", async () => {
    const { server, farm, database, sync, ringsAt, urgent } = await farmWithAlerts();
    const ewe = await addSheep(server, owner, farm, { tag_number: "SN-014" });
    await sync();
    const event = report(farm, ewe, { isEmergency: false });
    await recordHealth(database, event);
    assert.equal((await readHealth(database, farm, ewe))[0].notSent, undefined);
    await sync();
    assert.deepEqual([await ringsAt("09:05"), await urgent()], [[], []]);
    const { id: _id, farmId: _farm, sheepId: _sheep, userId: _user, at: _at, ...entry } = event;
    await correctHealth(database, farm, event.id, { ...entry, isEmergency: true, opened: await readHealthEntry(database, farm, event.id) });
    assert.equal((await readHealth(database, farm, ewe))[0].notSent, true, "this is what the farm does not know yet");
    await sync();
    assert.deepEqual(await ringsAt("09:10"), ["owner critical emergency open"]);
    await server.close();
  });

  test("whoever wants no urgent alert gets none, and the report stands all the same", async () => {
    const { server, farm, database, sync, ringsAt, urgent, prefer, deliveries } = await farmWithAlerts();
    const ewe = await addSheep(server, owner, farm, { tag_number: "SN-014" });
    await prefer(owner, { urgent: false });
    await sync();
    const event = report(farm, ewe);
    await recordHealth(database, event);
    await sync();
    // Asked for, which is all that this phone knows.
    assert.equal(await alertOutcomeOf(database, "sheep_health_records", event.id), "asked");
    assert.deepEqual(await ringsAt("09:05"), []);
    assert.equal((await deliveries()).length, 0);
    assert.equal((await urgent()).length, 1);
    await server.close();
  });

  test("a report that the farm refused sent no alert", async () => {
    const { server, farm, database, sync, ringsAt } = await farmWithAlerts();
    const ewe = await addSheep(server, owner, farm, { tag_number: "SN-014" });
    await sync();
    const event = report(farm, ewe);
    await recordHealth(database, event);
    // The farm learns that the animal was born after that day.
    await server.query("update public.sheep set birth_date = '2026-12-16' where id = $1", [ewe]);
    await sync();
    assert.equal(await alertOutcomeOf(database, "sheep_health_records", event.id), "refused");
    assert.equal((await countWaiting(database, worker)).refused, 1);
    // It does not wait for the sync any more: somebody has to put it right.
    const [refused] = await readHealth(database, farm, ewe);
    assert.deepEqual([refused.refused !== null, refused.notSent], [true, undefined]);
    assert.deepEqual(await ringsAt("09:05"), []);
    await server.close();
  });
});

describe("a breakdown, and what the farm cannot do without", () => {
  test("a breakdown that cannot wait is asked for with the sync, and corrected it asks nobody again", async () => {
    const { server, farm, database, link, sync, ringsAt, urgent } = await farmWithAlerts();
    const pump = await addUpkeep(server, owner, farm, { kind: "equipment", name: "Water pump", every_days: null });
    await sync();
    const note = { id: nextId(), farmId: farm, itemId: pump, userId: worker, act: "problem", day, notes: "No water", at: `${day}T09:00:00.000Z` };
    link.isDown = true;
    await recordUpkeep(database, { ...note, isUrgent: true });
    await sync();
    assert.equal(await alertOutcomeOf(database, "upkeep_records", note.id), "waits");
    assert.equal((await urgent())[0].problem.notSent, true);
    link.isDown = false;
    await sync();
    assert.deepEqual(
      [await alertOutcomeOf(database, "upkeep_records", note.id), (await urgent())[0].problem.notSent, await ringsAt("09:05")],
      ["asked", undefined, ["owner critical repair urgent"]],
    );
    const { item: _item, ...opened } = await readUpkeepRecord(database, farm, note.id);
    await correctUpkeepRecord(database, farm, note.id, { day, notes: "No water at all", isUrgent: true, opened: { ...opened, isUrgent: true } });
    assert.equal((await readUpkeepEntry(database, farm, pump, day)).problem.notSent, undefined);
    await sync();
    assert.deepEqual(await ringsAt("09:10"), []);
    await server.close();
  });

  test("a supply asks for one with the record that leaves nothing of it, and with no other", async () => {
    const { server, farm, database, sync, ringsAt } = await farmWithAlerts();
    const diesel = await addUpkeep(server, owner, farm, { kind: "supply", name: "Diesel", every_days: null, unit: "L", low_stock: 5, essential: true });
    await addUpkeepRecord(server, owner, farm, diesel, { kind: "purchase", done_on: day, quantity: 20 });
    await sync();
    await ringsAt("09:01");
    const use = async (quantity) => {
      const supply = await readUpkeepEntry(database, farm, diesel, day);
      const says = emptiesEssential(supply, quantity);
      const record = { id: nextId(), farmId: farm, itemId: diesel, userId: worker, act: "usage", day, quantity, notes: null };
      await recordUpkeep(database, record);
      await sync();
      return says;
    };
    assert.equal(await use(12), false);
    assert.deepEqual(await ringsAt("09:05"), [], "running low is no shortage");
    assert.equal(await use(8), true);
    assert.deepEqual(await ringsAt("09:10"), ["owner critical supply empty"]);
    assert.equal(await use(1), false, "it was out already");
    assert.deepEqual(await ringsAt("09:15"), []);
    // One that the farm can do without never asks for any, whatever is left.
    assert.equal(emptiesEssential({ stock: 3 }, 3), false);
    assert.equal(emptiesEssential({ stock: 3, isEssential: true }, null), false, "nothing typed yet");
    assert.equal(emptiesEssential({ stock: 0.3, isEssential: true }, 0.3), true);
    await server.close();
  });
});
