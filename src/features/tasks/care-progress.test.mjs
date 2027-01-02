// Checks what a checklist says of the health cards: how many of them have the care that its ticks
// wrote, by the very event of each tick, and what keeps the others from having it. On a real
// SQLite for each phone, and a real Postgres in memory with the migrations.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { countWaiting } from "../../lib/sync/local-changes.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import { addSheep, addTask, addTaskAnimal, changesFor, createFarm, join, newServer, openPhone, pagesFor } from "../../lib/sync/testing/phone-and-server.mjs";
import { userA as owner, userB as worker } from "../../../supabase/tests/server-database.mjs";
import { correctHealth, readHealth, readHealthEntry } from "../sheep/health-records.ts";
import { recordLeaving } from "../sheep/sheep-records.ts";
import { careProgressOf, correctTask, doneOf, readBoard, readTaskEntry, tickAnimals, untickAnimal } from "./task-records.ts";

const day = "2026-12-15";
const at = `${day}T12:00:00.000Z`;
let made = 0;
const newId = () => `ca4e0000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;

// A vaccination of two sheep, on the phones of the owner and of the worker.
async function vaccination(plan = { health_kind: "vaccination", health_title: "PPR", health_next_due_on: "2027-06-15" }) {
  const server = await newServer();
  const farm = await createFarm(server, owner, "Keur Samba");
  await join(server, owner, farm, worker, "Moussa");
  const samba = await addSheep(server, owner, farm, { tag_number: "014", name: "Samba", sex: "male" });
  const awa = await addSheep(server, owner, farm, { tag_number: "020", name: "Awa" });
  const task = await addTask(server, owner, farm, { title: "Vaccination: PPR", kind: "health", due_on: day, ...plan });
  for (const sheep of [samba, awa]) await addTaskAnimal(server, owner, farm, task, sheep);

  const phoneOf = async (person) => {
    const database = await openPhone();
    const calls = { fetchPage: pagesFor(server, person), sendChange: changesFor(server, person) };
    const sync = async () => assert.deepEqual(await syncAccount(database, calls, person), { ok: true });
    const entry = () => readTaskEntry(database, farm, task);
    const rowsOf = async (...sheep) => (await entry()).list.filter(({ sheepId }) => sheep.includes(sheepId)).map(({ id }) => id);
    await sync();
    await sync();
    return {
      ...{ database, sync, entry },
      tick: async (...sheep) => tickAnimals(database, { farmId: farm, taskId: task, rowIds: await rowsOf(...sheep), userId: person, today: day, newId, at }),
      untick: async (sheep) => untickAnimal(database, farm, (await rowsOf(sheep))[0], at),
      // What the list counts, beside the products that the two cards really have.
      says: async () => {
        const { total, left, onCards, others, ...states } = careProgressOf(await entry());
        const notable = Object.fromEntries(Object.entries({ others, ...states }).filter(([, count]) => count > 0));
        return { of: `${onCards}/${total}`, left, ...notable };
      },
      cards: async () => Promise.all([samba, awa].map(async (sheep) => (await readHealth(database, farm, sheep)).map(({ title }) => title).join(", ") || "-")),
    };
  };
  return { server, farm, task, samba, awa, mine: await phoneOf(owner), theirs: await phoneOf(worker) };
}

describe("a checklist that writes on the health cards", () => {
  test("counts the cards that have the care: none, either one, both, and one again after an undo", async () => {
    const { server, samba, awa, mine, theirs } = await vaccination();
    assert.deepEqual([await mine.says(), await mine.cards()], [{ of: "0/2", left: 2 }, ["-", "-"]], "a plan is no care");

    for (const [first, second] of [
      [samba, awa],
      [awa, samba],
    ]) {
      assert.deepEqual(await mine.tick(first), { ok: true });
      assert.deepEqual(await mine.says(), { of: "1/2", left: 1, waits: 1 }, "on its card, and still to be sent");
      assert.deepEqual(await mine.cards(), first === samba ? ["PPR", "-"] : ["-", "PPR"]);
      assert.deepEqual(await theirs.says(), { of: "0/2", left: 2 }, "nobody else has it yet");
      await mine.sync();
      await theirs.sync();
      for (const phone of [mine, theirs]) assert.deepEqual(await phone.says(), { of: "1/2", left: 1, recorded: 1 });

      await theirs.tick(second);
      await theirs.sync();
      await mine.sync();
      for (const phone of [mine, theirs]) {
        assert.deepEqual([await phone.says(), await phone.cards()], [{ of: "2/2", left: 0, recorded: 2 }, ["PPR", "PPR"]]);
      }
      // Undone for one, only its own card loses it.
      await mine.untick(first);
      assert.deepEqual([await mine.says(), await mine.cards()], [{ of: "1/2", left: 1, recorded: 1 }, first === samba ? ["-", "PPR"] : ["PPR", "-"]]);
      await mine.untick(second);
      await mine.sync();
      await theirs.sync();
      assert.deepEqual(await theirs.says(), { of: "0/2", left: 2 });
    }
    await server.close();
  });

  test("all at once, without a connection, and nothing at all where one of them cannot be ticked", async () => {
    const { server, farm, samba, awa, mine } = await vaccination();
    const row = (await mine.entry()).list[0].id;
    const missing = await tickAnimals(mine.database, {
      farmId: farm,
      taskId: (await mine.entry()).id,
      rowIds: [row, newId()],
      userId: owner,
      today: day,
      newId,
      at,
    });
    assert.deepEqual(missing, { ok: false, error: "notHere" });
    assert.deepEqual([await mine.says(), await mine.cards()], [{ of: "0/2", left: 2 }, ["-", "-"]]);
    assert.deepEqual(await mine.tick(samba, awa), { ok: true });
    assert.deepEqual([await mine.says(), await mine.cards()], [{ of: "2/2", left: 0, waits: 2 }, ["PPR", "PPR"]]);
    // A second press in the same moment writes nothing more.
    assert.deepEqual(await mine.tick(samba, awa), { ok: true });
    assert.deepEqual(await mine.cards(), ["PPR", "PPR"]);
    await mine.sync();
    assert.deepEqual(await mine.says(), { of: "2/2", left: 0, recorded: 2 });
    await server.close();
  });

  test("what is refused, disputed or gone is no care on a card, and each is counted by itself", async () => {
    const { server, farm, samba, awa, mine, theirs } = await vaccination();
    // Two people tick the same animal on two days: one event, and a question about its day.
    await mine.tick(samba);
    const row = (await theirs.entry()).list.find(({ sheepId }) => sheepId === samba).id;
    const before = {
      farmId: farm,
      taskId: (await theirs.entry()).id,
      rowIds: [row],
      userId: worker,
      today: "2026-12-14",
      newId,
      at: "2026-12-14T12:00:00.000Z",
    };
    await tickAnimals(theirs.database, before);
    await mine.sync();
    await theirs.sync();
    await mine.sync();
    assert.deepEqual(await mine.says(), { of: "0/2", left: 1, review: 1 });
    // Decided, it counts.
    const event = (await mine.entry()).list.find(({ sheepId }) => sheepId === samba).healthRecordId;
    const opened = await readHealthEntry(mine.database, farm, event);
    const values = { kind: "vaccination", title: "PPR", day, nextDueOn: "2027-06-15", withdrawalUntil: null, notes: null };
    assert.deepEqual(await correctHealth(mine.database, farm, event, { ...values, confirmReview: opened.review, opened }), { ok: true });
    await mine.sync();
    assert.deepEqual(await mine.says(), { of: "1/2", left: 1, recorded: 1 });

    // An animal that was sold meanwhile: the farm refuses its tick, and the care is on this phone alone.
    await theirs.sync();
    await recordLeaving(theirs.database, farm, awa, { kind: "sold", day });
    await mine.tick(awa);
    await theirs.sync();
    await mine.sync();
    assert.equal((await countWaiting(mine.database, owner)).refused > 0, true);
    assert.deepEqual(await mine.says(), { of: "1/2", left: 0, recorded: 1, review: 1 });

    // An event that is taken off the card without its tick, as an earlier version left some, and one that has not arrived.
    await mine.database.run("update sheep_health_records set deleted_at = ? where id = ?", [at, event]);
    assert.deepEqual(await mine.says(), { of: "0/2", left: 0, review: 1, missing: 1 });
    await mine.database.run("delete from sheep_health_records where id = ?", [event]);
    assert.deepEqual(await mine.says(), { of: "0/2", left: 0, review: 1, notHere: 1 });
    await server.close();
  });

  test("an undo that the farm refused is one more thing to decide, and no animal that is left", async () => {
    const { server, farm, samba, mine, theirs } = await vaccination();
    await mine.tick(samba);
    await mine.sync();
    await theirs.sync();
    // Someone corrects the care, and another person, who has not read that, takes the tick back.
    const event = (await theirs.entry()).list.find(({ sheepId }) => sheepId === samba).healthRecordId;
    const opened = await readHealthEntry(theirs.database, farm, event);
    const values = { kind: "vaccination", title: "PPR", day, nextDueOn: "2027-07-15", withdrawalUntil: null, notes: null };
    assert.deepEqual(await correctHealth(theirs.database, farm, event, { ...values, opened }), { ok: true });
    await theirs.sync();
    assert.deepEqual(await mine.untick(samba), { ok: true });
    assert.deepEqual(await mine.says(), { of: "0/2", left: 2 });
    await mine.sync();
    assert.equal((await countWaiting(mine.database, owner)).refused, 1);
    assert.deepEqual(await mine.says(), { of: "0/2", left: 1, review: 1 });
    assert.deepEqual([await theirs.says(), await theirs.cards()], [{ of: "1/2", left: 1, recorded: 1 }, ["PPR", "-"]], "the farm has it as it was corrected");
    await server.close();
  });

  test("a care that the task was changed to after a tick is not said to be on that card", async () => {
    const { server, farm, samba, awa, mine } = await vaccination();
    await mine.tick(samba);
    await mine.sync();
    const { list: _list, ...task } = await mine.entry();
    const plan = { kind: "vaccination", title: "Sheep pox", nextDueOn: null, withdrawalUntil: null };
    assert.deepEqual(await correctTask(mine.database, farm, task.id, { ...task, health: plan, opened: task }), { ok: true });
    await mine.tick(awa);
    assert.deepEqual([await mine.says(), await mine.cards()], [{ of: "2/2", left: 0, others: 1, recorded: 1, waits: 1 }, ["PPR", "Sheep pox"]]);
    await server.close();
  });
});

describe("a checklist that writes nothing on the cards", () => {
  test("never says that it did, also where it is told to write from then on", async () => {
    const { server, farm, samba, awa, mine } = await vaccination({});
    await mine.tick(samba);
    assert.equal(careProgressOf(await mine.entry()), null);
    assert.deepEqual(await mine.cards(), ["-", "-"]);
    await mine.sync();
    const { list: _list, ...task } = await mine.entry();
    const plan = { kind: "vaccination", title: "PPR", nextDueOn: null, withdrawalUntil: null };
    await correctTask(mine.database, farm, task.id, { ...task, health: plan, opened: task });
    assert.deepEqual(await mine.says(), { of: "0/2", left: 1, missing: 1 });
    await mine.tick(awa);
    assert.deepEqual([await mine.says(), await mine.cards()], [{ of: "1/2", left: 0, waits: 1, missing: 1 }, ["-", "PPR"]]);
    // Told to write nothing any more, it speaks of no card, and what is there stays.
    await mine.sync();
    const { list: _more, ...now } = await mine.entry();
    await correctTask(mine.database, farm, task.id, { ...now, health: null, opened: now });
    assert.equal(careProgressOf(await mine.entry()), null);
    assert.deepEqual(await mine.cards(), ["-", "PPR"]);
    await server.close();
  });

  test("one that no animal is left for has written nothing", async () => {
    const { server, farm, samba, awa, mine } = await vaccination();
    for (const sheep of [samba, awa]) await recordLeaving(mine.database, farm, sheep, { kind: "sold", day });
    const entry = await mine.entry();
    assert.equal(entry.noEligibleAnimals, true);
    assert.deepEqual(await mine.says(), { of: "0/0", left: 0 });
    const [done] = doneOf(await readBoard(mine.database, farm, day));
    assert.equal(done.task.noEligibleAnimals, true, "the list says of it that nobody was left, and not that it was done");
    await server.close();
  });
});
