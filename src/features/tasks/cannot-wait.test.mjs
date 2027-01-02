// Checks what cannot wait: an animal that needs help, a breakdown that stops the farm, and a
// supply the farm cannot do without. What a phone writes of it, where it shows, how it ends,
// and what two phones and the server make of it. On a real SQLite for each phone, and a real
// Postgres in memory with the migrations.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { countWaiting } from "../../lib/sync/local-changes.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import { addHealthRecord, addSheep, addUpkeep, addUpkeepRecord, changesFor, openPhone, pagesFor } from "../../lib/sync/testing/phone-and-server.mjs";
import {
  correctUpkeepItem,
  correctUpkeepRecord,
  createUpkeepItem,
  markUpkeepDone,
  readUpkeepEntry,
  readUpkeepRecord,
  recordUpkeep,
} from "../farm/upkeep/upkeep-records.ts";
import { notifiedFarm, owner, worker } from "../notifications/testing/notified-farm.mjs";
import {
  correctHealth,
  emergenciesOf,
  emergencyOf,
  endEmergency,
  healthFlagOf,
  readIncident,
  readHealth,
  readHealthEntry,
  readHealthFlags,
  recordHealth,
  removeHealth,
  undoHealthChange,
} from "../sheep/health-records.ts";
import { recordLeaving } from "../sheep/sheep-records.ts";
import { boardFor, countToDo, readBoard } from "./task-records.ts";

const day = "2026-12-15";
const at = `${day}T12:00:00.000Z`;

let made = 0;
const nextId = () => `ca11ed00-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;

// The farm on its server, and a phone of its owner and of its worker.
async function farmWithPhones() {
  const found = await notifiedFarm();
  const { server, farm } = found;
  const phoneOf = async (person) => {
    const database = await openPhone();
    const calls = { fetchPage: pagesFor(server, person), sendChange: changesFor(server, person) };
    const sync = async () => assert.deepEqual(await syncAccount(database, calls, person), { ok: true });
    const settle = async () => {
      for (let run = 0; run < 2; run += 1) await sync();
      assert.deepEqual(await countWaiting(database, person), { waiting: 0, refused: 0 });
    };
    const board = () => readBoard(database, farm, day);
    const urgent = async () => (await board()).urgent.map(inWords);
    await sync();
    return { database, person, sync, settle, board, urgent };
  };
  return { ...found, mine: await phoneOf(owner), theirs: await phoneOf(worker) };
}

const inWords = (item) =>
  item.source === "emergency" ? `${item.animal.tag}: ${item.title} since ${item.since}` : `${item.need} ${item.name}: ${item.problem?.notes ?? ""}`;
const refused = { local_state: "refused", local_error: '{"code":"conflict"}', local_revision: 1 };
const setRow = (database, table, id, values) =>
  database.run(
    `update ${table} set ${Object.keys(values)
      .map((column) => `${column} = ?`)
      .join(", ")} where id = ?`,
    [...Object.values(values), id],
  );

describe("an animal that needs help", () => {
  const bitten = (farm, sheepId, person, values) => ({
    id: nextId(),
    farmId: farm,
    sheepId,
    userId: person,
    kind: "treatment",
    title: "Snake bite",
    day,
    nextDueOn: null,
    withdrawalUntil: null,
    notes: null,
    isEmergency: true,
    at,
    ...values,
  });

  test("comes before all the rest on every phone, until someone says that it is over", async () => {
    const { server, farm, mine, theirs } = await farmWithPhones();
    const ewe = await addSheep(server, owner, farm, { tag_number: "0231" });
    const pump = await addUpkeep(server, owner, farm, { kind: "equipment", name: "Water pump", every_days: null });
    await addUpkeepRecord(server, owner, farm, pump, { kind: "problem", done_on: "2026-12-14", urgent: true, notes: "No water" });
    await theirs.settle();
    const event = bitten(farm, ewe, worker);
    assert.deepEqual(await recordHealth(theirs.database, event), { ok: true });
    // At once, without a connection, before what is broken since longer.
    assert.deepEqual(await theirs.urgent(), ["0231: Snake bite since 2026-12-15", "repair Water pump: No water"]);
    const board = await theirs.board();
    assert.deepEqual([board.today.length, countToDo(board)], [0, 2], "each is counted once");
    assert.equal(board.urgent[0].bucket, "urgent");
    assert.deepEqual(boardFor(board, "poultry").urgent.map(inWords), ["repair Water pump: No water"]);
    assert.deepEqual(await readHealthFlags(theirs.database, farm, day), { [ewe]: { kind: "emergency" } });

    await theirs.settle();
    await mine.settle();
    assert.deepEqual(await mine.urgent(), ["0231: Snake bite since 2026-12-15", "repair Water pump: No water"]);
    assert.deepEqual(await endEmergency(mine.database, farm, event.id), { ok: true });
    assert.deepEqual(await mine.urgent(), ["repair Water pump: No water"]);
    // A second press says nothing more, and knows it.
    const waiting = await countWaiting(mine.database, owner);
    assert.deepEqual(await endEmergency(mine.database, farm, event.id), { ok: true, already: true });
    assert.deepEqual(await countWaiting(mine.database, owner), waiting);
    await mine.settle();
    await theirs.settle();
    assert.deepEqual(await theirs.urgent(), ["repair Water pump: No water"]);
    const [onItsCard] = await readHealth(theirs.database, farm, ewe);
    assert.deepEqual([onItsCard.emergency, emergencyOf([onItsCard])], ["over", null], "that it was one stays on its card");
    await server.close();
  });

  test("is one as long as the form says so, and a form that does not ask changes nothing of it", async () => {
    const { server, farm, mine } = await farmWithPhones();
    const ewe = await addSheep(server, owner, farm, { tag_number: "0231" });
    await mine.settle();
    const event = bitten(farm, ewe, owner, { isEmergency: false });
    await recordHealth(mine.database, event);
    const said = async () => (await readHealthEntry(mine.database, farm, event.id)).emergency;
    const { id: _id, farmId: _farmId, sheepId: _sheepId, userId: _userId, at: _at, isEmergency: _isEmergency, ...entry } = event;
    assert.equal(await said(), undefined);
    await correctHealth(mine.database, farm, event.id, { ...entry, isEmergency: false });
    assert.equal(await said(), undefined, "it never was one");
    await correctHealth(mine.database, farm, event.id, { ...entry, isEmergency: true });
    assert.equal(await said(), "open");
    await correctHealth(mine.database, farm, event.id, { ...entry, title: "Snake bite, left leg" });
    assert.equal(await said(), "open");
    await correctHealth(mine.database, farm, event.id, { ...entry, isEmergency: false });
    assert.equal(await said(), "over", "it was one");
    await correctHealth(mine.database, farm, event.id, { ...entry, isEmergency: true });
    assert.equal(await said(), "open", "it is one again");
    await server.close();
  });

  test("a withdrawal period stays the first thing that the list says of an animal", () => {
    const event = { id: "a", kind: "treatment", title: "Snake bite", day, nextDueOn: null, notes: null, refused: null, emergency: "open" };
    assert.deepEqual(healthFlagOf([{ ...event, withdrawalUntil: "2026-12-30" }], day), { kind: "withdrawal", until: "2026-12-30" });
    assert.deepEqual(healthFlagOf([{ ...event, withdrawalUntil: null }], day), { kind: "emergency" });
  });

  test("ends with the event, and with an animal that leaves the flock", async () => {
    const { server, farm, mine } = await farmWithPhones();
    const ewe = await addSheep(server, owner, farm, { tag_number: "0231" });
    const ram = await addSheep(server, owner, farm, { tag_number: "0150", sex: "male" });
    await mine.settle();
    const first = bitten(farm, ewe, owner);
    await recordHealth(mine.database, first);
    await recordHealth(mine.database, bitten(farm, ram, owner, { title: "Cannot stand" }));
    assert.equal((await mine.urgent()).length, 2);
    await removeHealth(mine.database, farm, first.id, at);
    await recordLeaving(mine.database, farm, ram, { kind: "dead", day });
    assert.deepEqual(await mine.urgent(), []);
    await server.close();
  });

  for (const ownerFirst of [true, false]) {
    test(`two phones that say that it is over without a connection agree (${ownerFirst ? "owner" : "worker"} first)`, async () => {
      const { server, farm, mine, theirs } = await farmWithPhones();
      const ewe = await addSheep(server, owner, farm, { tag_number: "0231" });
      const event = await addHealthRecord(server, worker, farm, ewe, { kind: "treatment", title: "Snake bite", recorded_on: day, emergency: "open" });
      for (const phone of [mine, theirs]) {
        await phone.settle();
        await endEmergency(phone.database, farm, event);
      }
      for (const phone of ownerFirst ? [mine, theirs] : [theirs, mine]) await phone.settle();
      for (const phone of [mine, theirs]) {
        await phone.settle();
        assert.deepEqual(await phone.urgent(), []);
      }
      await server.close();
    });
  }

  test("is closed by itself: another report of the same animal stays open, on both phones", async () => {
    const { server, farm, mine, theirs } = await farmWithPhones();
    const ewe = await addSheep(server, owner, farm, { tag_number: "0231", name: "Awa" });
    const report = (values) => addHealthRecord(server, worker, farm, ewe, { kind: "treatment", recorded_on: day, emergency: "open", ...values });
    const bite = await report({ title: "Snake bite", recorded_on: "2026-12-14" });
    const bleeding = await report({ title: "Bleeding" });
    await mine.settle();
    await theirs.settle();
    const onItsPage = async (phone) => emergenciesOf(await readHealth(phone.database, farm, ewe)).map(({ title }) => title);
    assert.deepEqual(await onItsPage(mine), ["Bleeding", "Snake bite"], "a card for each");
    // What the question before it shows, of the one that was pressed.
    const asked = { recordId: bite, animal: { id: ewe, tag: "0231", name: "Awa" }, title: "Snake bite", day: "2026-12-14", state: "open" };
    assert.deepEqual(await readIncident(mine.database, farm, bite), asked);
    // Asked, and answered with no: nothing was written.
    assert.deepEqual(await countWaiting(mine.database, owner), { waiting: 0, refused: 0 });

    assert.deepEqual(await endEmergency(mine.database, farm, bite), { ok: true });
    assert.deepEqual(await mine.urgent(), ["0231: Bleeding since 2026-12-15"]);
    assert.deepEqual(await readIncident(mine.database, farm, bite), { ...asked, state: "over" });
    assert.deepEqual(await theirs.urgent(), ["0231: Bleeding since 2026-12-15", "0231: Snake bite since 2026-12-14"], "the farm does not know yet");
    await mine.settle();
    await theirs.settle();
    for (const phone of [mine, theirs]) {
      assert.deepEqual(await phone.urgent(), ["0231: Bleeding since 2026-12-15"]);
      assert.deepEqual(await onItsPage(phone), ["Bleeding"]);
    }
    assert.equal((await readIncident(theirs.database, farm, bleeding)).state, "open");
    // Both reports are on the health card, whatever became of them.
    assert.deepEqual(
      (await readHealth(theirs.database, farm, ewe)).map(({ title, emergency }) => [title, emergency]),
      [
        ["Bleeding", "open"],
        ["Snake bite", "over"],
      ],
    );
    await server.close();
  });

  test("the question knows what happened meanwhile: closed by somebody else, removed, sold, or refused", async () => {
    const { server, farm, mine, theirs } = await farmWithPhones();
    const ewe = await addSheep(server, owner, farm, { tag_number: "0231" });
    const ram = await addSheep(server, owner, farm, { tag_number: "0150", sex: "male" });
    const report = (sheepId, values) =>
      addHealthRecord(server, worker, farm, sheepId, { kind: "treatment", title: "Snake bite", recorded_on: day, emergency: "open", ...values });
    const [closed, removed, sold, refusedOne] = [await report(ewe), await report(ewe), await report(ram), await report(ewe)];
    await mine.settle();
    await theirs.settle();
    const stateOf = async (id) => (await readIncident(mine.database, farm, id))?.state;
    assert.deepEqual([await stateOf(closed), await stateOf(removed), await stateOf(sold)], ["open", "open", "open"]);

    await endEmergency(theirs.database, farm, closed);
    await removeHealth(theirs.database, farm, removed, at);
    await recordLeaving(theirs.database, farm, ram, { kind: "sold", day });
    await theirs.settle();
    await mine.settle();
    assert.deepEqual([await stateOf(closed), await stateOf(removed), await stateOf(sold)], ["over", "gone", "gone"]);
    assert.deepEqual(await endEmergency(mine.database, farm, closed), { ok: true, already: true });
    assert.deepEqual(await endEmergency(mine.database, farm, removed), { ok: false, error: "notHere" });
    assert.equal(await readIncident(mine.database, farm, "ca11ed00-ffff-4000-8000-000000000000"), null);
    assert.deepEqual(await countWaiting(mine.database, owner), { waiting: 0, refused: 0 }, "none of it wrote anything");

    // What the server refused of it is settled first: a yes would send all of that again.
    await setRow(mine.database, "sheep_health_records", refusedOne, { title: "Bite", ...refused, local_changes: '{"title":"Snake bite"}' });
    assert.deepEqual(await endEmergency(mine.database, farm, refusedOne), { ok: false, error: "review" });
    assert.deepEqual(await countWaiting(mine.database, owner), { waiting: 0, refused: 1 });
    await server.close();
  });

  test("goes by the word of the farm where this phone's was refused, on the board, on its page and in the list alike", async () => {
    const { server, farm, mine } = await farmWithPhones();
    const ewe = await addSheep(server, owner, farm, { tag_number: "0231" });
    const event = await addHealthRecord(server, worker, farm, ewe, { kind: "treatment", title: "Snake bite", recorded_on: day, emergency: "open" });
    await mine.settle();
    const everywhere = async () => {
      const records = await readHealth(mine.database, farm, ewe);
      return [(await mine.urgent()).length, emergencyOf(records)?.id ?? null, (await readHealthFlags(mine.database, farm, day))[ewe]?.kind ?? null];
    };
    const open = [1, event, "emergency"];
    const none = [0, null, null];
    assert.deepEqual(await everywhere(), open);
    const isRefused = async () => (await mine.board()).urgent[0].isRefused ?? false;
    assert.equal(await isRefused(), false);
    // Over, says this phone alone.
    await setRow(mine.database, "sheep_health_records", event, { emergency: "over", ...refused, local_changes: '{"emergency":"open"}' });
    assert.deepEqual(await everywhere(), open);
    assert.equal((await readHealthEntry(mine.database, farm, event)).accepted.emergency, "open");
    assert.equal(await isRefused(), true, "said once more in one press, it would change nothing");
    // Removed, says this phone alone.
    await setRow(mine.database, "sheep_health_records", event, { emergency: "open", deleted_at: at, local_changes: '{"deleted_at":null}' });
    assert.deepEqual(await everywhere(), open);
    // Not over yet, says this phone alone: the farm has it as over, or never as an emergency.
    for (const farms of ["over", null]) {
      await setRow(mine.database, "sheep_health_records", event, { deleted_at: null, local_changes: JSON.stringify({ emergency: farms }) });
      assert.deepEqual(await everywhere(), none);
      assert.equal((await readHealthEntry(mine.database, farm, event)).accepted.emergency, farms ?? undefined);
    }
    // Given up, it is as the farm has it.
    await undoHealthChange(mine.database, event);
    assert.equal((await readHealthEntry(mine.database, farm, event)).emergency, undefined);
    await server.close();
  });

  test("that the server would not take is on the page of the animal, where someone put it, and reminds nobody", async () => {
    const { server, farm, mine } = await farmWithPhones();
    const ewe = await addSheep(server, owner, farm, { tag_number: "0231" });
    await mine.settle();
    const event = bitten(farm, ewe, owner);
    await recordHealth(mine.database, event);
    await setRow(mine.database, "sheep_health_records", event.id, refused);
    assert.deepEqual(await mine.urgent(), []);
    assert.equal(emergencyOf(await readHealth(mine.database, farm, ewe))?.id, event.id);
    await server.close();
  });
});

describe("a breakdown that stops the farm", () => {
  test("cannot wait until the tool is repaired, whatever else is noted of it", async () => {
    const { server, farm, mine, theirs, all } = await farmWithPhones();
    const pump = await addUpkeep(server, owner, farm, { kind: "equipment", name: "Water pump", every_days: null });
    await mine.settle();
    const note = (phone, values) =>
      recordUpkeep(phone.database, { id: nextId(), farmId: farm, itemId: pump, userId: phone.person, act: "problem", day, notes: null, ...values });
    assert.deepEqual(await note(mine, { day: "2026-12-14", notes: "Loose handle", at: "2026-12-14T09:00:00.000Z" }), { ok: true });
    assert.deepEqual([await mine.urgent(), (await mine.board()).today.map(inWords)], [[], ["repair Water pump: Loose handle"]]);
    await note(mine, { notes: "No water", isUrgent: true, at: `${day}T08:00:00.000Z` });
    // Someone else notes the same breakdown, and does not say that it cannot wait.
    await note(mine, { notes: "It does not start", at: `${day}T09:00:00.000Z` });
    assert.deepEqual([await mine.urgent(), (await mine.board()).today], [["repair Water pump: No water"], []]);
    assert.equal((await readUpkeepEntry(mine.database, farm, pump, day)).problem.isUrgent, true);
    const onTheServer = async () =>
      (await all("select state, pressing, item_key from private.reminder_items($1, $2::date) where kind = 'repair'", [farm, day])).map((row) => [
        row.item_key,
        row.pressing,
      ]);
    await mine.settle();
    await theirs.settle();
    assert.deepEqual(await theirs.urgent(), ["repair Water pump: No water"]);
    const [{ problem }] = (await theirs.board()).urgent;
    assert.deepEqual(await onTheServer(), [[`repair:${problem.recordId}`, true]]);

    await markUpkeepDone(theirs.database, { id: nextId(), farmId: farm, itemId: pump, userId: worker, need: "repair", day, at: `${day}T10:00:00.000Z` });
    assert.deepEqual([await theirs.urgent(), (await theirs.board()).today], [[], []]);
    // What breaks after the repair says for itself whether it can wait.
    await note(theirs, { notes: "It leaks", at: `${day}T11:00:00.000Z` });
    assert.deepEqual([await theirs.urgent(), (await theirs.board()).today.map(inWords)], [[], ["repair Water pump: It leaks"]]);
    await theirs.settle();
    assert.deepEqual(
      (await onTheServer()).map(([, isPressing]) => isPressing),
      [false],
    );
    await server.close();
  });

  test("is said of a problem alone, in its form too, and what the farm has instead is there to compare", async () => {
    const { server, farm, mine } = await farmWithPhones();
    const pump = await addUpkeep(server, owner, farm, { kind: "equipment", name: "Water pump", every_days: null });
    const broken = await addUpkeepRecord(server, worker, farm, pump, { kind: "problem", done_on: day, notes: "No water" });
    const service = await addUpkeepRecord(server, worker, farm, pump, { kind: "done", done_on: day });
    await mine.settle();
    const urgencyOf = async (id) => (await readUpkeepRecord(mine.database, farm, id)).isUrgent ?? false;
    assert.deepEqual(await correctUpkeepRecord(mine.database, farm, broken, { day, notes: "No water", isUrgent: true }), { ok: true });
    await correctUpkeepRecord(mine.database, farm, service, { day, notes: null, isUrgent: true });
    assert.deepEqual([await urgencyOf(broken), await urgencyOf(service)], [true, false]);
    // A form that does not ask leaves it.
    await correctUpkeepRecord(mine.database, farm, broken, { day, notes: "No water at all" });
    assert.equal(await urgencyOf(broken), true);
    await mine.settle();

    await setRow(mine.database, "upkeep_records", broken, { urgent: 0, ...refused, local_changes: '{"urgent":1}' });
    const { isUrgent, accepted } = await readUpkeepRecord(mine.database, farm, broken);
    assert.deepEqual([isUrgent, accepted], [undefined, { day, quantity: null, notes: "No water at all", isUrgent: true }]);
    assert.equal((await mine.urgent()).length, 1, "the farm goes by what it has");
    await server.close();
  });
});

describe("a supply the farm cannot do without", () => {
  test("is said in its form, and presses once nothing is left of what was there", async () => {
    const { server, farm, mine, theirs } = await farmWithPhones();
    const diesel = nextId();
    const values = { name: "Diesel", species: null, everyDays: null, firstDueOn: day, unit: "L", lowStock: null, notes: null };
    await createUpkeepItem(mine.database, { id: diesel, farmId: farm, userId: owner, kind: "supply", ...values, isEssential: true, at });
    const presses = async (phone) => (await phone.board()).today.map((item) => item.isPressing ?? false);
    assert.deepEqual(await presses(mine), [false], "nothing was ever noted of it: it has not run out");
    const move = (phone, act, quantity) =>
      recordUpkeep(phone.database, { id: nextId(), farmId: farm, itemId: diesel, userId: phone.person, act, day, quantity, notes: null, at });
    await move(mine, "purchase", 20);
    assert.deepEqual(await presses(mine), []);
    await mine.settle();
    await theirs.settle();
    await move(theirs, "usage", 20);
    assert.deepEqual(await presses(theirs), [true]);

    // Two people say other things of it: both stay.
    const entry = (phone) => readUpkeepEntry(phone.database, farm, diesel, day);
    assert.deepEqual(await correctUpkeepItem(mine.database, farm, diesel, { ...values, isEssential: false, opened: { ...values, isEssential: true } }), {
      ok: true,
    });
    await correctUpkeepItem(theirs.database, farm, diesel, { ...values, name: "Fuel", opened: values });
    await mine.settle();
    await theirs.settle();
    await mine.settle();
    for (const phone of [mine, theirs]) {
      const { name, isEssential } = await entry(phone);
      assert.deepEqual([name, isEssential], ["Fuel", undefined]);
      assert.deepEqual(await presses(phone), [false]);
    }

    await setRow(mine.database, "upkeep_items", diesel, { essential: 1, ...refused, local_changes: '{"essential":0}' });
    assert.deepEqual([(await entry(mine)).isEssential, (await entry(mine)).accepted.isEssential], [true, undefined]);
    assert.deepEqual(await presses(mine), [false], "the farm goes by what it has");
    await setRow(mine.database, "upkeep_items", diesel, { essential: 0, local_changes: '{"essential":1}' });
    assert.deepEqual([(await entry(mine)).isEssential, (await entry(mine)).accepted.isEssential], [undefined, true]);
    await server.close();
  });

  test("is a supply: a tool or a cleaning is none, whatever it is given", async () => {
    const { server, farm, mine, all } = await farmWithPhones();
    const values = { species: null, everyDays: 7, firstDueOn: day, notes: null, isEssential: true };
    await createUpkeepItem(mine.database, { id: nextId(), farmId: farm, userId: owner, kind: "cleaning", name: "Shelter A", ...values, at });
    await mine.settle();
    assert.deepEqual(await all("select essential from public.upkeep_items where farm_id = $1", [farm]), [{ essential: false }]);
    await server.close();
  });
});
