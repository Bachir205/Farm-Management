// Checks what a checklist says of the health cards: how many of them have the care that its ticks
// wrote, by the very event of each tick, and what keeps the others from having it. On a real
// SQLite for each phone, and a real Postgres in memory with the migrations.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { describe, test } from "node:test";

import { countWaiting } from "../../lib/sync/local-changes.ts";
import { syncAccount } from "../../lib/sync/sync.ts";
import { addSheep, addTask, addTaskAnimal, changesFor, createFarm, join, newServer, openPhone, pagesFor } from "../../lib/sync/testing/phone-and-server.mjs";
import { userA as owner, userB as worker } from "../../../supabase/tests/server-database.mjs";
import { correctHealth, readHealth, readHealthEntry } from "../sheep/health-records.ts";
import { textsIn } from "../notifications/testing/app-texts.mjs";
import { putBackInFlock, recordLeaving } from "../sheep/sheep-records.ts";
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
    assert.deepEqual([await mine.says(), await mine.cards()], [{ of: "1/2", left: 0, others: 1, waits: 1 }, ["PPR", "Sheep pox"]]);
    await server.close();
  });

  // Both ticked: 014 got PPR, and 020 the Sheep pox that the task was changed to after that.
  const changedAfterOne = async (plan = { kind: "vaccination", title: "Sheep pox", nextDueOn: null, withdrawalUntil: null }) => {
    const found = await vaccination();
    const { farm, samba, awa, mine, theirs } = found;
    const replan = async (health) => {
      const { list: _list, ...task } = await mine.entry();
      assert.deepEqual(await correctTask(mine.database, farm, task.id, { ...task, health, opened: task }), { ok: true });
    };
    const inStep = async () => {
      for (const phone of [mine, theirs, mine, theirs]) await phone.sync();
    };
    await mine.tick(samba);
    await inStep();
    await replan(plan);
    await mine.tick(awa);
    await inStep();
    const flagged = async (phone) => (await phone.entry()).list.flatMap(({ tag, care, otherCare }) => (care === "other" ? [[tag, otherCare]] : []));
    return { ...found, replan, inStep, flagged };
  };

  test("an animal that was ticked and has left the flock keeps its card in the count: the other care on it is still said", async () => {
    const { server, farm, samba, mine, theirs, inStep, flagged } = await changedAfterOne();
    const expected = { of: "1/2", left: 0, recorded: 1, others: 1 };
    const isPpr = [["014", { kind: "vaccination", title: "PPR" }]];
    const everywhere = async (when) => {
      for (const phone of [mine, theirs]) {
        assert.deepEqual([await phone.says(), await phone.cards(), await flagged(phone)], [expected, ["PPR", "Sheep pox"], isPpr], when);
        assert.deepEqual(await countWaiting(phone.database, phone === mine ? owner : worker), { waiting: 0, refused: 0 });
      }
    };
    await everywhere("while both are in the flock");
    for (const kind of ["sold", "dead"]) {
      assert.deepEqual(await recordLeaving(mine.database, farm, samba, { kind, day: "2026-12-16" }), { ok: true });
      await inStep();
      await everywhere(kind);
      assert.deepEqual(await putBackInFlock(mine.database, farm, samba, { clearSalePrice: true }), { ok: true });
      await inStep();
      await everywhere("back in the flock");
    }
    await server.close();
  });

  test("compares the product as it is written on every card, and the kind of care with it", async () => {
    // Only the way of writing it changed: it is the same vaccine.
    const same = await changedAfterOne({ kind: "vaccination", title: "  ppr ", nextDueOn: null, withdrawalUntil: null });
    for (const phone of [same.mine, same.theirs]) assert.deepEqual(await phone.says(), { of: "2/2", left: 0, recorded: 2 });
    await same.server.close();
    // The same name, given as another care.
    const other = await changedAfterOne({ kind: "deworming", title: "PPR", nextDueOn: null, withdrawalUntil: null });
    for (const phone of [other.mine, other.theirs]) assert.deepEqual(await phone.says(), { of: "1/2", left: 0, recorded: 1, others: 1 });
    // Put back to what was given first, it is the other animal's card that names another care.
    await other.replan({ kind: "vaccination", title: "PPR", nextDueOn: null, withdrawalUntil: null });
    await other.inStep();
    for (const phone of [other.mine, other.theirs]) {
      assert.deepEqual(
        [await phone.says(), await other.flagged(phone)],
        [{ of: "1/2", left: 0, recorded: 1, others: 1 }, [["020", { kind: "deworming", title: "PPR" }]]],
      );
    }
    // Corrected on the card itself, by somebody who knows what was given, both have it. Nothing does that by itself.
    const { healthRecordId } = (await other.theirs.entry()).list.find(({ tag }) => tag === "020");
    const opened = await readHealthEntry(other.theirs.database, other.farm, healthRecordId);
    const { title, day: on, nextDueOn, withdrawalUntil, notes } = opened;
    assert.deepEqual(
      await correctHealth(other.theirs.database, other.farm, healthRecordId, {
        kind: "vaccination",
        title,
        day: on,
        nextDueOn,
        withdrawalUntil,
        notes,
        opened,
      }),
      { ok: true },
    );
    assert.deepEqual(await other.theirs.says(), { of: "2/2", left: 0, recorded: 1, waits: 1 });
    await other.inStep();
    assert.deepEqual(await other.mine.says(), { of: "2/2", left: 0, recorded: 2 });
    await other.server.close();
  });

  test("unticked, or taken off its card, the other care is not counted as this one either", async () => {
    const { server, samba, mine, theirs, inStep, flagged } = await changedAfterOne();
    await mine.untick(samba);
    assert.deepEqual([await mine.says(), await mine.cards(), await flagged(mine)], [{ of: "1/2", left: 1, recorded: 1 }, ["-", "Sheep pox"], []]);
    await inStep();
    assert.deepEqual(await theirs.says(), { of: "1/2", left: 1, recorded: 1 });
    await theirs.tick(samba);
    assert.deepEqual([await theirs.says(), await theirs.cards()], [{ of: "2/2", left: 0, recorded: 1, waits: 1 }, ["Sheep pox", "Sheep pox"]]);
    await server.close();
  });

  test("without a connection the phone that was sent nothing says what it knows, and the rest once it has it", async () => {
    const { server, farm, samba, awa, mine, theirs } = await vaccination();
    await theirs.tick(samba);
    const { list: _list, ...task } = await mine.entry();
    const plan = { kind: "vaccination", title: "Sheep pox", nextDueOn: null, withdrawalUntil: null };
    assert.deepEqual(await correctTask(mine.database, farm, task.id, { ...task, health: plan, opened: task }), { ok: true });
    await mine.tick(awa);
    assert.deepEqual(
      [await mine.says(), await theirs.says()],
      [
        { of: "1/2", left: 1, waits: 1 },
        { of: "1/2", left: 1, waits: 1 },
      ],
    );
    for (const phone of [mine, theirs, mine, theirs]) await phone.sync();
    // PPR was given to 014 by a plan that the farm had changed meanwhile: somebody has to say so first.
    for (const phone of [mine, theirs]) assert.deepEqual(await phone.says(), { of: "1/2", left: 0, recorded: 1, review: 1 });
    await server.close();
  });
});

describe("the words over a checklist", () => {
  // The function of the screen, with the texts of the app.
  const wordsOf = async (language) => {
    const screen = readFileSync("src/features/tasks/task-batch-screen.tsx", "utf8");
    const from = screen.indexOf("function useCareProgressWords()");
    const hook = stripTypeScriptTypes(screen.slice(from, screen.indexOf("\n}", from) + 2));
    const { build } = await import(
      `data:text/javascript,${encodeURIComponent(`export const build = (useTranslation) => { ${hook} return useCareProgressWords(); };`)}`
    );
    return build((name) => ({ t: textsIn.getFixedT(language, name) }));
  };
  const animal = (care) => (care === null ? { doneAt: null } : { doneAt: at, care });
  const progressOf = (...cares) => careProgressOf({ health: { kind: "vaccination", title: "PPR" }, list: cares.map(animal) });
  const said = async (language, ...cares) => {
    const { progress, lines } = (await wordsOf(language))(progressOf(...cares));
    return [progress, ...lines];
  };

  test("say how many cards have the care, and beside it what the others have: never that all of them do", async () => {
    assert.deepEqual(await said("en", "other", "recorded"), ["Care recorded for 1 of 2 animals", "1 card names another care than the task"]);
    assert.deepEqual(await said("fr", "other", "recorded"), ["Soin noté pour 1 animal sur 2", "1 carnet indique un autre soin que la tâche"]);
    assert.deepEqual(await said("en", "recorded", "recorded"), ["Care recorded for 2 of 2 animals", "Every health card has this care."]);
    assert.deepEqual(await said("fr", "recorded", "recorded"), ["Soin noté pour 2 animaux sur 2", "Les 2 carnets de santé contiennent ce soin."]);
    // What the farm has not taken yet is on this phone alone: that it is on every card is said once it is.
    assert.deepEqual(await said("en", "recorded", "waits"), ["Care recorded for 2 of 2 animals", "1 care record waiting to be sent"]);
    assert.deepEqual(await said("fr", "recorded", "waits"), ["Soin noté pour 2 animaux sur 2", "1 soin en attente d'envoi"]);
    for (const [state, en, fr] of [
      ["review", "1 care record to review", "1 soin à vérifier"],
      ["missing", "1 ticked without care on its card", "1 coché sans soin dans son carnet"],
      ["notHere", "1 care record not on this phone yet", "1 soin pas encore reçu sur ce téléphone"],
    ]) {
      assert.deepEqual(await said("en", state, "recorded"), ["Care recorded for 1 of 2 animals", en]);
      assert.deepEqual(await said("fr", state, "recorded"), ["Soin noté pour 1 animal sur 2", fr]);
    }
    assert.deepEqual(await said("en", null, null), ["Care recorded for 0 of 2 animals", "Tick an animal to log care."]);
    assert.deepEqual(await said("fr", null, "recorded"), ["Soin noté pour 1 animal sur 2", "Il reste 1 animal à cocher."]);
    // A list of one, and none at all.
    assert.deepEqual(await said("en", "other"), ["Care not recorded yet", "1 card names another care than the task"]);
    assert.deepEqual(await said("en", "recorded"), ["Care recorded for this animal", "Its health card has this care."]);
    assert.equal(
      (await said("en")).some((line) => /every|this care/i.test(line)),
      false,
      "a list of nobody has no card",
    );
    // None of it asks for the care to be given again.
    for (const language of ["en", "fr"]) {
      const all = (await said(language, "other", "missing", "review", "notHere", "waits")).join(" ");
      assert.doesNotMatch(all, /again|repeat|treat|encore une|refaire|traite/i);
    }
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
