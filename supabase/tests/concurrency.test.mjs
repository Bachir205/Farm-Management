// Two people save at the same moment, on a real server (see local-server.mjs).
// The other tests send one request after the other. Here both phones' requests
// are inside the database together, each in a transaction of its own, and wait
// for each other where it makes them wait.
//
// Every situation is played several times, each time on a new farm:
//   one after the other  in both orders. This is the measure: the rules are
//                        checked against what is expected of them;
//   held                 a third connection holds what both need until both
//                        wait for it, then lets go: as close as two people can
//                        get, in a known order;
//   at once              both phones are let go together, ROUNDS times, now
//                        one a little ahead, now the other.
// However close they were, the farm must end as if one had come after the
// other. Both phones must then show what the server holds, with nothing left
// to send, and another round of syncs must change nothing.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import {
  correctFeedItem,
  correctMovement,
  countFeed,
  createFeedItem,
  readFeedItem,
  readFeedMovement,
  correctCount,
  readFeedOverview,
  recordMovement,
  removeFeedItem,
  stopFeedItem,
} from "../../src/features/farm/feed/feed-records.ts";
import {
  correctRound,
  createRound,
  givePortions,
  readFedOn,
  readFeedRound,
  readYesterday,
  removeFeedings,
  removeRound,
} from "../../src/features/farm/feed/feed-rounds.ts";
import { readCost } from "../../src/features/farm/finance/cost-records.ts";
import {
  allDays,
  correctEntry,
  correctPayment,
  createEntry,
  readEntry,
  readMissing,
  readMoney,
  readSales,
  recordPayment,
  removeEntry,
  settlePayment,
} from "../../src/features/farm/finance/finance-records.ts";
import { makeRegular, readCleaning } from "../../src/features/farm/upkeep/cleaning-records.ts";
import {
  correctUpkeepItem,
  correctUpkeepRecord,
  countSupply,
  createUpkeepItem,
  markUpkeepDone,
  readUpkeepDone,
  readUpkeepEntry,
  readUpkeepRecord,
  recordUpkeep,
  removeUpkeepItem,
  removeUpkeepRecord,
  stopUpkeepItem,
} from "../../src/features/farm/upkeep/upkeep-records.ts";
import {
  closeWashed,
  correctWash,
  finishWashing,
  noteWash,
  readSheepWash,
  readSheepWashing,
  readWashing,
  removeWash,
  unwashSheep,
  washSheep,
} from "../../src/features/farm/upkeep/washing-records.ts";
import { dismiss, markAllRead, readNotices } from "../../src/features/notifications/notification-records.ts";
import { choose } from "../../src/features/notifications/preference-records.ts";
import { mostDaysAhead, reminderItems } from "../../src/features/notifications/reminder-items.ts";
import { correctMating, readMatingEntry, recordBirth, recordMating } from "../../src/features/sheep/breeding-records.ts";
import { correctHealth, endEmergency, readHealthCost, readHealthEntry, recordHealth, removeHealth } from "../../src/features/sheep/health-records.ts";
import {
  correctSheep,
  createSheep,
  putBackInFlock,
  readSheepEntry,
  readSheepProfile,
  recordLeaving,
  removeSheep,
} from "../../src/features/sheep/sheep-records.ts";
import { correctWeight, noteWeight, readWeights, removeWeight } from "../../src/features/sheep/weight-records.ts";
import {
  completeTask,
  correctTask,
  createTask,
  noPlan,
  readBoard,
  readTaskEntry,
  removeTask,
  reopenTask,
  tickAnimals,
  untickAnimal,
} from "../../src/features/tasks/task-records.ts";
import { dayAfter } from "../../src/lib/calendar-date.ts";
import { countId, plannedId } from "../../src/lib/db/shared-ids.ts";
import { restoreConflict, reviewConflict } from "../../src/lib/sync/conflicts.ts";
import { followingId } from "../../src/lib/sync/following.ts";
import { countWaiting } from "../../src/lib/sync/local-changes.ts";
import { syncAccount } from "../../src/lib/sync/sync.ts";
import { checkPayload } from "../../src/lib/sync/task-checks.ts";
import { openPhone } from "../../src/lib/sync/testing/phone-and-server.mjs";
import { assertInStep, heldByTheServer } from "./held-records.mjs";
import { openServer, openSession } from "./local-server.mjs";

const rounds = Number(process.env.ROUNDS ?? 3);
const day = "2026-12-15";
const fine = { ok: true };
const noLine = { ok: false, error: "offline" };

let server;
let keeper;
let watcher;
before(async () => {
  server = await openServer();
  keeper = openSession();
  watcher = openSession();
});
after(async () => {
  await keeper?.close();
  await watcher?.close();
  await server?.close();
});

// --- A farm, its two phones and what is done on them ---------------------------------
const did = async (result) => {
  const answer = await result;
  assert.equal(answer.ok, true, JSON.stringify(answer));
};
async function asked(user, request) {
  const { data, error } = await server.as(user, request);
  assert.equal(error, null, error?.message);
  return data;
}

async function openTheirPhone(farm, letter, user) {
  const db = await openPhone();
  const farmId = farm.id;
  const userId = user;
  const requests = server.requestsOf(user);
  const isOwner = user === farm.owner;
  let events = 0;
  let washes = 0;
  // The last press on this phone that can be taken back (see shared-work.ts).
  let press;
  const sync = () => syncAccount(db, requests, user);
  // What waits is sent, and the connection drops before anything is read.
  const sends = async () => assert.deepEqual(await syncAccount(db, { ...requests, fetchPage: async () => noLine }, user), noLine);
  // Who holds the phone, on that day: what it writes about a washing is called "wash 1 of A", in the order it is written.
  const hand = (today = day) => ({ farmId, userId, today, newId: () => farm.newId(`wash ${(washes += 1)} of ${letter}`) });
  return {
    letter,
    user,
    isOwner,
    db,
    sync,
    sends,
    enter: (name, tag, values) => did(createSheep(db, { farmId, userId, id: farm.newId(name), tag, sex: "female", ...values })),
    // As the form does: it opens on what the phone holds, and saves all it shows.
    async edit(sheepId, change) {
      const opened = await readSheepEntry(db, farmId, sheepId);
      const entry = { ...opened, ...change, opened };
      if (!isOwner) delete entry.purchasePrice;
      await did(correctSheep(db, farmId, sheepId, entry));
    },
    remove: (sheepId) => did(removeSheep(db, farmId, sheepId)),
    // Out of the flock, with the price when it is the owner's phone, and how it
    // was paid. On an animal already sold, the same form corrects that sale.
    async leaves(sheepId, kind, leftOn, salePrice, terms) {
      // As the form does, with the animal as it was when the form was opened.
      const opened = await readSheepProfile(db, farmId, sheepId);
      const price = isOwner && { salePrice: salePrice ?? null, terms: terms ?? null };
      await did(recordLeaving(db, farmId, sheepId, { kind, day: leftOn, expectedSaleId: opened.saleId ?? null, opened, ...price }));
    },
    async comesBack(sheepId) {
      const { saleId } = await readSheepProfile(db, farmId, sheepId);
      await did(putBackInFlock(db, farmId, sheepId, { clearSalePrice: isOwner, expectedSaleId: saleId ?? null }));
    },

    weigh: (sheepId, kilograms) => did(noteWeight(db, { farmId, userId, sheepId, day, kilograms, id: farm.newId(`weight of ${letter}`) })),
    async editWeight(sheepId, kilograms) {
      const [weight] = await readWeights(db, farmId, sheepId);
      await did(correctWeight(db, farmId, weight.id, { day: weight.day, kilograms }));
    },
    async removeWeight(sheepId) {
      const [weight] = await readWeights(db, farmId, sheepId);
      await did(removeWeight(db, farmId, weight.id));
    },

    care: (name, sheepId, values) =>
      did(
        recordHealth(db, {
          farmId,
          userId,
          sheepId,
          id: farm.newId(name),
          kind: "treatment",
          title: "Care",
          day,
          nextDueOn: null,
          withdrawalUntil: null,
          notes: null,
          ...values,
        }),
      ),
    async editCare(recordId, change) {
      const opened = await readHealthEntry(db, farmId, recordId);
      await did(correctHealth(db, farmId, recordId, { ...opened, ...change, opened }));
    },
    async answer(recordId, change) {
      const opened = await readHealthEntry(db, farmId, recordId);
      assert.ok(opened.review, "there is something to answer");
      await did(correctHealth(db, farmId, recordId, { ...opened, ...change, opened, confirmReview: opened.review }));
    },
    removeCare: (recordId) => did(removeHealth(db, farmId, recordId)),
    endsEmergency: (recordId) => did(endEmergency(db, farmId, recordId)),

    plan: (name, values, animals) => did(createTask(db, { farmId, userId, id: farm.newId(name), ...values, animals })),
    async editTask(change) {
      const opened = await readTaskEntry(db, farmId, farm.task);
      await did(correctTask(db, farmId, farm.task, { ...opened, ...change, opened }));
    },
    removeTask: () => did(removeTask(db, farmId, farm.task)),
    // Its hour, its reminder, whom it is for: what is not said stays.
    async replans(change) {
      const opened = await readTaskEntry(db, farmId, farm.task);
      const { dueAt, remindBefore, repeatDays, isImportant, assignedTo } = opened;
      await did(correctTask(db, farmId, farm.task, { ...opened, opened, plan: { dueAt, remindBefore, repeatDays, isImportant, assignedTo, ...change } }));
    },
    // A task by its name, done at noon of the day; each phone has its own minute.
    completes: (name, isDone = true, on = day) => did(completeTask(db, farmId, farm.idOf(name), isDone, `${on}T12:0${letter === "A" ? 1 : 2}:00.000Z`)),
    tick: (rowIds, today = day) =>
      did(tickAnimals(db, { farmId, userId, taskId: farm.task, rowIds, today, newId: () => farm.newId(`event ${(events += 1)} of ${letter}`) })),
    untick: (rowId) => did(untickAnimal(db, farmId, rowId)),
    lineOf: async (rowId) => (await readTaskEntry(db, farmId, farm.task)).list.find((line) => line.id === rowId),

    mates: (name, eweId, ramId) =>
      did(
        recordMating(db, { id: farm.newId(name), farmId, userId, eweId, ramId, matedOn: "2026-07-15", expectedOn: "2026-12-12", status: "mated", notes: null }),
      ),
    async editMating(matingId, change) {
      const opened = await readMatingEntry(db, farmId, matingId);
      await did(correctMating(db, farmId, matingId, { ...opened, ...change, opened }));
    },
    lambs: (eweId, matingId, tags, stillborn = 0) =>
      did(
        recordBirth(db, {
          farmId,
          userId,
          eweId,
          matingId,
          id: farm.newId(`birth of ${letter}`),
          ramId: null,
          lambedOn: day,
          stillborn,
          notes: null,
          lambs: tags.map((tag) => ({
            id: farm.newId(`lamb ${tag} of ${letter}`),
            tag,
            sex: "female",
            weight: { id: farm.newId(`weight of ${tag} of ${letter}`), kilograms: 4 },
          })),
        }),
      ),

    stocks: (name) =>
      did(createFeedItem(db, { farmId, userId, id: farm.newId(name), name: "Hay", unit: "kg", species: "sheep", lowStockDays: 7, notes: null })),
    async editStock(itemId, change) {
      const opened = await readFeedItem(db, farmId, itemId);
      await did(correctFeedItem(db, farmId, itemId, { ...opened, ...change, opened }));
    },
    stopStock: (itemId) => did(stopFeedItem(db, farmId, itemId, day)),
    removeStock: (itemId) => did(removeFeedItem(db, farmId, itemId)),
    buys: (name, itemId, quantity, cost) =>
      did(
        recordMovement(db, { farmId, userId, id: farm.newId(name), itemId, kind: "purchase", quantity, day, species: null, cost: cost ?? null, notes: null }),
      ),
    // What there is of a feed or a supply that nobody has counted or bought any of.
    countsFeed(itemId, onHand) {
      farm.names.set(countId(itemId), "the count");
      return did(countFeed(db, { farmId, userId, itemId, onHand, day }));
    },
    countsSupply(itemId, onHand) {
      farm.names.set(countId(itemId), "the count");
      return did(countSupply(db, { farmId, userId, itemId, onHand, day }));
    },
    // Counted once more, whatever is known of it.
    countsAgain: (name, itemId, onHand) => did(countFeed(db, { farmId, userId, id: farm.newId(name), itemId, onHand, day })),
    async editCount(movementId, change) {
      const opened = await readFeedMovement(db, farmId, movementId);
      await did(correctCount(db, farmId, { opened, onHand: opened.onHand, day: opened.day, ...change }));
    },
    uses: (name, itemId, quantity, on = day) =>
      did(recordMovement(db, { farmId, userId, id: farm.newId(name), itemId, kind: "usage", quantity, day: on, species: null, notes: null })),
    // What is left of a feed on that day, by what this phone shows.
    async showsLeft(itemId) {
      const { stocks } = await readFeedOverview(db, farmId, day);
      return stocks.find((stock) => stock.item.id === itemId)?.stock;
    },
    async editPurchase(movementId, change) {
      const opened = await readFeedMovement(db, farmId, movementId);
      await did(correctMovement(db, farmId, movementId, { ...opened, ...change, opened }));
    },
    // A round, with its lines as [feed, quantity], in their order.
    keepsRound: (name, lines) =>
      did(
        createRound(db, {
          farmId,
          userId,
          id: farm.newId(name),
          name: "Morning round",
          species: null,
          notes: null,
          lines: lines.map(([itemId, quantity]) => ({ itemId, quantity })),
        }),
      ),
    async editRound(roundId, change) {
      const { name, species, notes, lines } = await readFeedRound(db, farmId, roundId);
      const opened = { name, species, notes, lines: lines.map(({ itemId, quantity }) => ({ itemId, quantity })) };
      await did(correctRound(db, farmId, roundId, { ...opened, ...change(opened), opened }));
    },
    removeRound: (roundId) => did(removeRound(db, farmId, roundId)),
    // What a round gives, or what yesterday had, on that day; `change` is another quantity of a feed.
    async givesRound(roundId, change = {}, on = day) {
      const round = await readFeedRound(db, farmId, roundId);
      const portions = round.lines.map(({ id, itemId, quantity }) => ({ base: id, itemId, quantity: change[itemId] ?? quantity, species: round.species }));
      await did(givePortions(db, { farmId, userId, day: on, portions }));
    },
    givesYesterday: () => readYesterday(db, farmId, day).then((portions) => did(givePortions(db, { farmId, userId, day, portions }))),
    // The round, or a task that is done, by a press that can be taken back.
    async pressesGiven(roundId) {
      const round = await readFeedRound(db, farmId, roundId);
      const portions = round.lines.map(({ id, itemId, quantity }) => ({ base: id, itemId, quantity, species: round.species }));
      const noteId = farm.newId(`the press of ${letter}`);
      const given = await givePortions(db, { farmId, userId, day, portions, noteId });
      await did(given);
      press = () => removeFeedings(db, farmId, given.ids, { note: noteId, quantities: portions.map(({ quantity }) => quantity) });
    },
    async pressesDone(name) {
      const note = farm.newId(`the press of ${letter}`);
      const id = farm.idOf(name);
      await did(completeTask(db, farmId, id, true, `${day}T12:0${letter === "A" ? 1 : 2}:00.000Z`, note));
      press = () => completeTask(db, farmId, id, false, `${day}T12:30:00.000Z`, note);
    },
    takesThePressBack: () => did(press()),
    fed: () => readFedOn(db, farmId, day),
    takesBackWhatWasGiven: () =>
      readFedOn(db, farmId, day).then((fed) =>
        did(
          removeFeedings(
            db,
            farmId,
            fed.map(({ id }) => id),
          ),
        ),
      ),

    // The money, on a phone of the owner.
    types: (name, values) =>
      did(
        createEntry(db, {
          farmId,
          userId,
          id: farm.newId(name),
          kind: "expense",
          category: "transport",
          amount: 12500,
          day,
          sheepId: null,
          species: null,
          notes: null,
          ...values,
        }),
      ),
    async editEntry(entryId, change) {
      const opened = await readEntry(db, farmId, entryId);
      await did(correctEntry(db, farmId, entryId, { ...opened, ...change, opened }));
    },
    removeEntry: (entryId) => did(removeEntry(db, farmId, entryId)),
    // What a payment is whose sale was taken back: another income of the farm.
    saysIncome: (paymentId) => did(settlePayment(db, farmId, paymentId, { termsId: null })),
    // What the buyer of this animal gives after the day of the sale.
    async pays(name, sheepId, amount) {
      const { termsId } = (await readSales(db, farmId)).sales.find((sale) => sale.sheep.id === sheepId);
      await did(recordPayment(db, { farmId, userId, shares: [{ id: farm.newId(name), termsId, amount }], day, notes: null }));
    },
    async editPayment(paymentId, change) {
      const { sales } = await readSales(db, farmId);
      const opened = sales.flatMap((sale) => sale.payments).find((payment) => payment.id === paymentId);
      await did(correctPayment(db, farmId, paymentId, { ...opened, ...change, opened }));
    },
    // What a treatment cost, in the form of the treatment, and what a tool cost, in its own.
    async costsOfCare(recordId, amount) {
      const opened = await readHealthEntry(db, farmId, recordId);
      const { cost } = await readHealthCost(db, recordId);
      await did(correctHealth(db, farmId, recordId, { ...opened, opened, cost: { amount }, openedCost: cost }));
    },
    async priceOfTool(itemId, amount) {
      const opened = await readUpkeepEntry(db, farmId, itemId, day);
      const openedPrice = await readCost(db, itemId);
      await did(correctUpkeepItem(db, farmId, itemId, { ...opened, opened, price: { amount, boughtOn: day }, openedPrice }));
    },
    // What its screens say of the money: each line, what is owed of each sale, and what is to be completed.
    async showsMoney() {
      const { sales } = await readSales(db, farmId);
      return {
        lines: (await readMoney(db, farmId, allDays)).map((line) => `${line.source} ${line.amount}`).sort(),
        owed: sales.map((sale) => sale.owed),
        missing: (await readMissing(db, farmId, allDays)).map((one) => one.type),
      };
    },

    // A tool, something to clean, or a supply with what was counted of it.
    looksAfter(name, values, stock) {
      const id = farm.newId(name);
      if (stock) farm.names.set(countId(id), `the first of ${name}`);
      return did(
        createUpkeepItem(db, {
          ...{ farmId, userId, id, species: null, everyDays: null, firstDueOn: day, notes: null },
          ...values,
          openingStock: stock && { recordId: countId(id), quantity: stock, day },
        }),
      );
    },
    async editUpkeep(itemId, change) {
      const opened = await readUpkeepEntry(db, farmId, itemId, day);
      await did(correctUpkeepItem(db, farmId, itemId, { ...opened, ...change, opened }));
    },
    stopUpkeep: (itemId) => did(stopUpkeepItem(db, farmId, itemId, day)),
    removeUpkeep: (itemId) => did(removeUpkeepItem(db, farmId, itemId)),
    notes: (name, itemId, act, quantity = null, more = {}) =>
      did(recordUpkeep(db, { farmId, userId, id: farm.newId(name), itemId, act, day, quantity, notes: null, ...more })),
    marksDone: (name, itemId, need = "done") => did(markUpkeepDone(db, { farmId, userId, id: farm.newId(name), itemId, need, day })),
    async editNote(recordId, change) {
      const opened = await readUpkeepRecord(db, farmId, recordId);
      await did(correctUpkeepRecord(db, farmId, recordId, { ...opened, ...change, opened }));
    },
    removeNote: (recordId) => did(removeUpkeepRecord(db, farmId, recordId)),
    // What its screens say of an entry, and of what was done.
    showsUpkeep: (itemId) => readUpkeepEntry(db, farmId, itemId, day),
    // A cleaning that was done is planned for one more day: the first phone writes English, and the other one French.
    plansAgain(itemId, on, change = {}) {
      const title = `${letter === "A" ? "Clean:" : "Nettoyer :"} Shelter A`;
      for (const [time, name] of [`the plan for ${on}`, `the second plan for ${on}`].entries()) farm.names.set(plannedId(itemId, "done", on, time + 1), name);
      const values = { title, kind: "cleaning", species: null, dueOn: on, health: null, notes: null, ...change };
      return did(createTask(db, { farmId, userId, id: randomUUID(), ...values, animals: [], planned: { item: itemId, act: "done" } }));
    },
    async editPlan(name, change) {
      const opened = await readTaskEntry(db, farmId, farm.idOf(name));
      await did(correctTask(db, farmId, opened.id, { ...opened, ...change, opened }));
    },
    reopens: (name) => did(reopenTask(db, farmId, farm.idOf(name))),
    showsDone: () => readUpkeepDone(db, farmId, day),

    // The list of the farm, done regularly from now on: a washing of its sheep.
    async makesRegular(change = {}) {
      const opened = await readTaskEntry(db, farmId, farm.task);
      const picked = opened.list.map(({ sheepId }) => sheepId);
      const values = { flockGroup: "picked", name: opened.title, species: "sheep", everyDays: 14, day, picked, notes: null };
      await did(makeRegular(db, hand(), opened, { ...values, ...change }));
    },
    showsCleaning: () => readCleaning(db, farmId, day),
    washes: (itemId, sheepIds) => did(washSheep(db, hand(), itemId, sheepIds, day)),
    unwashes: (itemId, sheepId) => did(unwashSheep(db, hand(), itemId, sheepId)),
    finishes: (itemId) => did(finishWashing(db, hand(), itemId)),
    picks: (itemId, sheepIds, notAnyMore = []) =>
      readUpkeepEntry(db, farmId, itemId, day).then((opened) =>
        did(
          correctUpkeepItem(db, farmId, itemId, {
            ...opened,
            opened,
            picks: { added: sheepIds.map((sheepId) => ({ id: farm.newId(`the pick of ${letter}`), sheepId })), removed: notAnyMore },
          }),
        ),
      ),
    // A sheep washed by herself, on her own page.
    washesOne: (sheepId, on = day) => did(noteWash(db, hand(), sheepId, { day: on, notes: null })),
    async editWash(washId, change) {
      const opened = await readSheepWash(db, farmId, washId);
      await did(correctWash(db, hand(), washId, { ...opened, ...change, opened }));
    },
    removesWash: (washId) => did(removeWash(db, hand(), washId)),
    // What the app does after each sync.
    closesWashings: () => closeWashed(db, { userId, today: day, newId: () => farm.newId(`the end by ${letter}`) }),
    showsWashing: (itemId) => readWashing(db, farmId, itemId, day),
    showsWashes: (sheepId) => readSheepWashing(db, farmId, sheepId, day),

    // What its person wants to be told, and what they say of what they were told.
    async chooses(change) {
      assert.equal(await choose(db, { farmId, userId, zone: "Africa/Dakar" }, change), true);
    },
    notices: () => readNotices(db, farmId, userId, null),
    async readsAll() {
      assert.ok((await markAllRead(db, userId, await readNotices(db, farmId, userId, null))) > 0, "there is something to read");
    },
    async putsAway(noticeId) {
      assert.equal(await dismiss(db, userId, noticeId), 1);
    },
    // What it reminds of on that day (see reminder-items.ts).
    async remindsOf() {
      const items = reminderItems(await readBoard(db, farmId, day));
      return items.filter((item) => item.day === null || item.day <= dayAfter(day, mostDaysAhead)).sort(byKey);
    },
  };
}

// The same list as the server makes it, from what it holds.
const byKey = (one, other) => (one.key < other.key ? -1 : one.key > other.key ? 1 : 0);
async function theServerRemindsOf(farm) {
  const { rows } = await server.query(
    `select kind, item_key as key, day::text as day, state, pressing, person, details,
       case when kind in ('care', 'lambing') then (select array_agg(a.id::text order by a.id) from unnest(animals) a(id)) end as animals
     from private.reminder_items('${farm.id}', '${day}')`,
  );
  return rows.sort(byKey);
}

// A farm with five animals. `twoPhonesOfTheOwner` gives the second phone to the
// owner too; else a worker holds it.
async function newFarm({ twoPhonesOfTheOwner = false }) {
  const names = new Map();
  const newId = (name) => {
    const id = randomUUID();
    names.set(id, name);
    return id;
  };
  const [owner, worker] = [await server.newAccount(), await server.newAccount()];
  names.set(owner, "the owner").set(worker, "the worker");
  const farm = { names, newId, owner, worker, id: newId("the farm") };
  await asked(owner, (api) => api.from("farms").insert({ id: farm.id, name: "Baobab" }).select("id"));
  const [invite] = await asked(owner, (api) => api.from("farm_invites").insert({ farm_id: farm.id, member_name: "Awa" }).select("code"));
  await asked(worker, (api) => api.rpc("accept_farm_invite", { p_code: invite.code }));
  const flock = Object.entries({ ewe: "female", lamb: "female", ram: "male", ram2: "male", ram3: "male" });
  for (const [name] of flock) farm[name] = newId(name);
  await asked(owner, (api) =>
    api
      .from("sheep")
      .insert(flock.map(([name, sex], index) => ({ id: farm[name], farm_id: farm.id, tag_number: `0${index + 1}`, sex })))
      .select("id"),
  );
  farm.a = await openTheirPhone(farm, "A", owner);
  farm.b = await openTheirPhone(farm, "B", twoPhonesOfTheOwner ? owner : worker);
  farm.phones = [farm.a, farm.b];
  // What the first phone has done reaches the server, then both phones.
  farm.share = async () => {
    for (const phone of [farm.a, farm.b, farm.a]) assert.deepEqual(await phone.sync(), fine);
  };
  farm.idOf = (name) => [...names].find(([, given]) => given === name)[0];
  // A checklist of the ewe and the lamb, on both phones.
  farm.checklist = async (values) => {
    farm.items = [newId("the ewe's line"), newId("the lamb's line")];
    await farm.a.plan(
      "the task",
      values,
      [farm.ewe, farm.lamb].map((sheepId, index) => ({ id: farm.items[index], sheepId })),
    );
    farm.task = farm.idOf("the task");
    await farm.share();
  };
  await farm.share();
  return farm;
}

// --- What a farm looks like in the end ---------------------------------------------------
// The same words for two farms that went the same way: names in place of ids,
// and no moment, no order that chance decides.
const anId = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;
const aMoment = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|\+00:00)/g;
function inWords(lists, names) {
  const written = (value, nameOf) => JSON.stringify(value).replace(aMoment, "a moment").replace(anId, nameOf);
  const numbered = new Map();
  const numberOf = (id) => {
    if (!numbered.has(id)) numbered.set(id, `id ${numbered.size + 1}`);
    return numbered.get(id);
  };
  return Object.fromEntries(
    Object.entries(lists).map(([name, rows]) => [
      name,
      rows
        .map((row) => ({ row, text: written(row, (id) => names.get(id) ?? "an id") }))
        .sort((one, other) => (one.text < other.text ? -1 : 1))
        .map(({ row }) => JSON.parse(written(row, (id) => names.get(id) ?? numberOf(id)))),
    ]),
  );
}

// Syncs both phones until they have nothing more to say, and checks that they
// agree with the server. Gives the farm in words.
async function settle(farm) {
  for (const phone of [farm.a, farm.b, farm.a, farm.b]) assert.deepEqual(await phone.sync(), fine, `the sync of phone ${phone.letter} afterwards`);
  const there = await heldByTheServer(server, farm.id);
  const lists = { ...there };
  for (const phone of farm.phones) {
    const refused = await assertInStep(phone, there);
    // The person is told when something is refused. A tick and its event count as one.
    const told = (await countWaiting(phone.db, phone.user)).refused;
    assert.ok(told <= refused.length && told > 0 === refused.length > 0, `phone ${phone.letter} tells of ${told} refused changes`);
    lists[`refused${phone.letter}`] = refused;
    // Whatever was refused, it reminds of what the farm has to see to, and of nothing else.
    assert.deepEqual(await phone.remindsOf(), await theServerRemindsOf(farm), `what phone ${phone.letter} reminds of`);
  }
  for (const phone of farm.phones) assert.deepEqual(await phone.sync(), fine);
  assert.deepEqual(await heldByTheServer(server, farm.id), there, "another round of syncs changes nothing");
  return inWords(lists, farm.names);
}

// --- The ways to play a situation -----------------------------------------------------------
// Requests of the API that wait for another transaction to end.
const waitingRequests = async () =>
  (await watcher.query("select count(*) as count from pg_stat_activity where usename = 'authenticator' and cardinality(pg_blocking_pids(pid)) > 0")).rows[0]
    .count;

// Sends the first, then the second, while `held` is held, and lets go once both wait.
async function holding(held, sends) {
  const answers = [];
  await keeper.exec("begin");
  try {
    await keeper.exec(held);
    for (const send of sends) {
      let isOver = false;
      const answer = send().finally(() => {
        isOver = true;
      });
      answer.catch(() => {});
      answers.push(answer);
      const until = Date.now() + 5000;
      while ((await waitingRequests()) < answers.length) {
        assert.ok(!isOver, `request ${answers.length} did not wait for the other`);
        assert.ok(Date.now() < until, `request ${answers.length} did not arrive`);
      }
    }
    await keeper.exec("commit");
  } catch (error) {
    await keeper.exec("rollback");
    await Promise.allSettled(answers);
    throw error;
  }
  return Promise.all(answers);
}

// `a` and `b` say what each person does on a phone without a connection. They
// may give a request to send in place of the sync of that phone.
//   prepare    what both phones know before
//   held       the row that makes both wait
//   anyOrder   when those who wait for it are not served in turn
//   expected   checks the farm of the measure, told who came first
function situation(name, { farm: settings = {}, prepare, a, b, held, anyOrder = false, expected }) {
  async function ready() {
    const farm = await newFarm(settings);
    await prepare?.(farm);
    const sends = {};
    for (const [letter, act] of [
      ["a", a],
      ["b", b],
    ]) {
      const request = await act(farm[letter], farm);
      sends[letter] = typeof request === "function" ? request : farm[letter].sync;
    }
    return { farm, sends };
  }
  // The server can give up the request of one to let the other through, and a
  // phone that finds a newer row twice in one sync stops there. It says so, keeps
  // its change and sends it at the next sync. Anything else is a fault.
  function checkAnswers(answers, t) {
    for (const answer of answers) {
      if (answer.ok) continue;
      assert.deepEqual(answer, { ok: false, error: "unknown" });
      t.diagnostic("one phone sends its change again at its next sync");
    }
  }
  const orders = [
    ["a", "b"],
    ["b", "a"],
  ];

  test(name, async (t) => {
    const measure = {};
    await t.test("one after the other", async () => {
      for (const order of orders) {
        const { farm, sends } = await ready();
        for (const letter of order) assert.deepEqual(await sends[letter](), fine);
        const outcome = await settle(farm);
        measure[order[0]] = outcome;
        const refused = refusedIn(outcome);
        if (process.env.SHOW) show(name, order[0], outcome, refused);
        await expected?.({ first: order[0], farm, refused, ...outcome });
      }
    });
    if (!measure.a || !measure.b) return;
    const eitherOrder = (outcome) => {
      for (const first of ["a", "b"]) {
        try {
          assert.deepEqual(outcome, measure[first]);
          return first;
        } catch {
          // The other order may be the one.
        }
      }
      assert.deepEqual(outcome, measure.a, "it ends like neither order");
    };
    for (const order of held ? orders : []) {
      await t.test(`held, ${order[0].toUpperCase()} first`, async (t) => {
        const { farm, sends } = await ready();
        checkAnswers(
          await holding(
            held(farm),
            order.map((letter) => sends[letter]),
          ),
          t,
        );
        const outcome = await settle(farm);
        if (anyOrder) eitherOrder(outcome);
        else assert.deepEqual(outcome, measure[order[0]]);
      });
    }
    await t.test(`at once, ${rounds} times`, async (t) => {
      const came = { a: 0, b: 0 };
      for (let round = 0; round < rounds; round += 1) {
        const { farm, sends } = await ready();
        const [first, second] = orders[round % 2];
        const late = Math.floor(round / 2) % 6;
        checkAnswers(await Promise.all([sends[first](), sleep(late).then(sends[second])]), t);
        came[eitherOrder(await settle(farm))] += 1;
      }
      t.diagnostic(`as if A came first ${came.a} times, B ${came.b} times`);
    });
  });
}
const refusedIn = ({ refusedA, refusedB }) => {
  const [a, b] = [refusedA, refusedB].map((rows) => rows.map(({ table, code }) => `${table} ${code}`));
  return { a, b };
};
const theRow = (table, id) => `select 1 from public.${table} where id = '${id}' for update`;
const alive = (rows) => rows.filter((row) => row.deleted_at === null);
const named = (rows, name) => rows.find((row) => row.id === name);
// Nothing is refused to whoever came first, and this to the other.
const refusedToTheSecond = (first, ...what) => (first === "a" ? { a: [], b: what } : { a: what, b: [] });
const nothingRefused = { a: [], b: [] };
function show(name, first, outcome, refused) {
  console.log(`\n#### ${name} | first ${first} | refused ${JSON.stringify(refused)}`);
  for (const [table, rows] of Object.entries(outcome)) {
    if (["farms", "farm_members"].includes(table)) continue;
    for (const row of rows) {
      const { farm_id, created_at, updated_at, ...rest } = row;
      const told = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== null));
      if (table === "sheep" && Object.keys(told).length <= 4) continue;
      console.log(`  ${table}: ${JSON.stringify(told)}`);
    }
  }
}

// A shelter that both know, and what was planned of it: each task with its day, what it says and what is noted beside it.
const laterOn = "2026-12-20";
async function hasAShelter(farm) {
  await farm.a.looksAfter("the shelter", { kind: "cleaning", name: "Shelter A", everyDays: 30 });
  farm.shelter = farm.idOf("the shelter");
  await farm.a.marksDone("the cleaning", farm.shelter);
  await farm.share();
}
const plansOf = ({ farm_tasks }) =>
  alive(farm_tasks)
    .sort((one, other) => (one.due_on < other.due_on ? -1 : 1))
    .map(({ id, due_on, due_at, title, notes, completed_at }) =>
      [id, due_at === null ? due_on : `${due_on} ${due_at}`, title, notes, completed_at && "done"].filter(Boolean).join(", "),
    );
// What whoever plans that work for that day waits for (private.planned_once).
const theDayOf = (farm, on) =>
  `select pg_advisory_xact_lock(hashtextextended(concat_ws(' ', '${farm.id}'::uuid, '${farm.shelter}'::uuid, 'done', '${on}'::date), 0))`;

// --- A birth, and what is noted of the animal -------------------------------------------------
// Neither phone knows what the other one writes. The farm holds one against the other
// (0034_born_first.sql), and whoever comes second hears of it.
describe("a birth date", () => {
  const before = "2026-07-15";
  const bornLater = (phone, farm) => phone.edit(farm.ewe, { birthDay: "2026-08-01" });
  const theEwe = (farm) => theRow("sheep", farm.ewe);
  const oneOfTheTwo = (table) => (outcome) => {
    const { first, refused, sheep } = outcome;
    assert.deepEqual(refused, refusedToTheSecond(first, first === "a" ? `${table} 23514` : "sheep 23514"));
    assert.equal(named(sheep, "ewe").birth_date, first === "a" ? "2026-08-01" : null);
    assert.equal(alive(outcome[table]).length, first === "a" ? 0 : 1);
  };

  situation("is entered while the animal is mated on a day before it", {
    a: bornLater,
    b: (phone, farm) => phone.mates("the mating", farm.ewe, farm.ram),
    held: theEwe,
    anyOrder: true,
    expected: oneOfTheTwo("sheep_matings"),
  });

  situation("is entered while a care from before it is noted", {
    a: bornLater,
    b: (phone, farm) => phone.care("the care", farm.ewe, { day: before }),
    held: theEwe,
    anyOrder: true,
    expected: oneOfTheTwo("sheep_health_records"),
  });

  situation("is entered while a wash from before it is noted", {
    a: bornLater,
    b: (phone, farm) => phone.washesOne(farm.ewe, before),
    held: theEwe,
    anyOrder: true,
    expected: oneOfTheTwo("sheep_washes"),
  });

  situation("of a dam is entered while a lamb of hers is, that was born before it", {
    a: bornLater,
    b: (phone, farm) => phone.enter("the first lamb", "N-9", { birthDay: before, damId: farm.ewe }),
    held: (farm) => `select 1 from private.pedigree_revisions where farm_id = '${farm.id}' for update`,
    anyOrder: true,
    expected({ first, refused, sheep }) {
      assert.deepEqual(refused, refusedToTheSecond(first, "sheep 23514"));
      assert.equal(named(sheep, "ewe").birth_date, first === "a" ? "2026-08-01" : null);
      assert.equal(named(sheep, "the first lamb") !== undefined, first === "b");
    },
  });
});

// --- The family tree ---------------------------------------------------------------------------
describe("the family tree", () => {
  const theTree = (farm) => `select 1 from private.pedigree_revisions where farm_id = '${farm.id}' for update`;
  const theSecondIsRefused = ({ first, refused }) => assert.deepEqual(refused, refusedToTheSecond(first, "sheep 23514"));

  situation("two rams are made each other's father", {
    a: (phone, farm) => phone.edit(farm.ram, { sireId: farm.ram2 }),
    b: (phone, farm) => phone.edit(farm.ram2, { sireId: farm.ram }),
    held: theTree,
    expected({ first, refused, sheep }) {
      theSecondIsRefused({ first, refused });
      assert.deepEqual([named(sheep, "ram").sire_id, named(sheep, "ram2").sire_id], first === "a" ? ["ram2", null] : [null, "ram"]);
    },
  });

  situation("a circle of three is closed from two sides", {
    prepare: async (farm) => {
      await farm.a.edit(farm.ram3, { sireId: farm.ram });
      await farm.share();
    },
    a: (phone, farm) => phone.edit(farm.ram, { sireId: farm.ram2 }),
    b: (phone, farm) => phone.edit(farm.ram2, { sireId: farm.ram3 }),
    held: theTree,
    expected: theSecondIsRefused,
  });

  situation("a ram is said to be a ewe while a lamb is given it as its father", {
    a: (phone, farm) => phone.edit(farm.ram2, { sex: "female" }),
    b: (phone, farm) => phone.enter("newborn", "N-1", { sireId: farm.ram2 }),
    held: (farm) => theRow("sheep", farm.ram2),
    anyOrder: true,
    expected: theSecondIsRefused,
  });

  situation("a ram entered by mistake is deleted while a lamb is given it as its father", {
    a: (phone, farm) => phone.remove(farm.ram2),
    b: (phone, farm) => phone.enter("newborn", "N-1", { sireId: farm.ram2 }),
    held: (farm) => theRow("sheep", farm.ram2),
    anyOrder: true,
    expected: theSecondIsRefused,
  });
});

// --- What is said of an animal ---------------------------------------------------------------------
describe("an animal", () => {
  situation("two new animals get the same tag", {
    a: (phone) => phone.enter("animal of A", " SN-55 "),
    b: (phone) => phone.enter("animal of B", "sn-55"),
    held: (farm) => theRow("farms", farm.id),
    anyOrder: true,
    expected({ first, sheep }) {
      assert.deepEqual(
        sheep.filter((animal) => animal.tag_number.toLowerCase() === "sn-55").map((animal) => animal.id),
        [first === "a" ? "animal of A" : "animal of B"],
      );
    },
  });

  situation("two animals are given the same new tag", {
    a: (phone, farm) => phone.edit(farm.ewe, { tag: "SN-7" }),
    b: (phone, farm) => phone.edit(farm.lamb, { tag: "sn-7" }),
    expected({ first, sheep }) {
      assert.deepEqual([named(sheep, "ewe").tag_number, named(sheep, "lamb").tag_number], first === "a" ? ["SN-7", "02"] : ["01", "sn-7"]);
    },
  });

  situation("two of its details are corrected", {
    a: (phone, farm) => phone.edit(farm.ewe, { name: "Awa" }),
    b: (phone, farm) => phone.edit(farm.ewe, { breed: "Ladoum" }),
    held: (farm) => theRow("sheep", farm.ewe),
    expected({ refused, sheep }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual([named(sheep, "ewe").name, named(sheep, "ewe").breed], ["Awa", "Ladoum"]);
    },
  });

  situation("one of its details is corrected in two ways", {
    a: (phone, farm) => phone.edit(farm.ewe, { name: "Awa" }),
    b: (phone, farm) => phone.edit(farm.ewe, { name: "Bineta" }),
    held: (farm) => theRow("sheep", farm.ewe),
    expected({ first, refused, sheep }) {
      assert.deepEqual(refused, refusedToTheSecond(first, "sheep conflict"));
      assert.equal(named(sheep, "ewe").name, first === "a" ? "Awa" : "Bineta");
    },
  });

  situation("it is weighed twice on one day", {
    a: (phone, farm) => phone.weigh(farm.ewe, 42),
    b: (phone, farm) => phone.weigh(farm.ewe, 43),
    held: (farm) => theRow("sheep", farm.ewe),
    anyOrder: true,
    expected({ first, sheep_weight_records }) {
      assert.deepEqual(
        alive(sheep_weight_records).map((weight) => weight.weight_kg),
        [first === "a" ? 42 : 43],
      );
    },
  });

  const weighed = async (farm) => {
    await farm.a.weigh(farm.ewe, 42);
    await farm.share();
  };
  const theWeight = (farm) => theRow("sheep_weight_records", farm.idOf("weight of A"));
  situation("its weight is corrected in two ways", {
    prepare: weighed,
    a: (phone, farm) => phone.editWeight(farm.ewe, 44),
    b: (phone, farm) => phone.editWeight(farm.ewe, 45),
    held: theWeight,
    expected({ first, refused, sheep_weight_records }) {
      assert.deepEqual(refused, refusedToTheSecond(first, "sheep_weight_records conflict"));
      assert.equal(sheep_weight_records[0].weight_kg, first === "a" ? 44 : 45);
    },
  });

  situation("its weight is corrected and removed", {
    prepare: weighed,
    a: (phone, farm) => phone.editWeight(farm.ewe, 44),
    b: (phone, farm) => phone.removeWeight(farm.ewe),
    held: theWeight,
    expected({ refused, sheep_weight_records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(alive(sheep_weight_records), []);
    },
  });
});

// --- A mating and a birth ----------------------------------------------------------------------------
describe("breeding", () => {
  const isMated = async (farm) => {
    await farm.a.mates("the mating", farm.ewe, farm.ram);
    await farm.share();
    farm.mating = farm.idOf("the mating");
  };
  const theMating = (farm) => theRow("sheep_matings", farm.mating);
  // A mating is weighed against its animals as they are when it arrives. One that
  // arrived first stays, whatever is said of the animal afterwards.
  const theMatingStays = ({ first, refused, sheep_matings }) => {
    assert.deepEqual(refused, first === "a" ? nothingRefused : { a: ["sheep_matings 23514"], b: [] });
    assert.deepEqual(
      alive(sheep_matings).map((mating) => mating.id),
      first === "a" ? ["the mating"] : [],
    );
  };

  situation("a ewe is said to be a ram while she is mated", {
    a: (phone, farm) => phone.mates("the mating", farm.ewe, farm.ram),
    b: (phone, farm) => phone.edit(farm.ewe, { sex: "male" }),
    held: (farm) => theRow("sheep", farm.ewe),
    anyOrder: true,
    expected({ sheep, ...outcome }) {
      theMatingStays(outcome);
      assert.equal(named(sheep, "ewe").sex, "male");
    },
  });

  situation("a ram is said to be a ewe while a ewe is mated with him", {
    a: (phone, farm) => phone.mates("the mating", farm.ewe, farm.ram),
    b: (phone, farm) => phone.edit(farm.ram, { sex: "female" }),
    held: (farm) => theRow("sheep", farm.ram),
    anyOrder: true,
    expected({ sheep, ...outcome }) {
      theMatingStays(outcome);
      assert.equal(named(sheep, "ram").sex, "female");
    },
  });

  situation("a ewe entered by mistake is deleted while she is mated", {
    a: (phone, farm) => phone.mates("the mating", farm.ewe, farm.ram),
    b: (phone, farm) => phone.remove(farm.ewe),
    held: (farm) => theRow("sheep", farm.ewe),
    anyOrder: true,
    expected({ sheep, ...outcome }) {
      theMatingStays(outcome);
      assert.deepEqual(named(alive(sheep), "ewe"), undefined);
    },
  });

  // The lambs of a birth, each with its mother, its father and its first weight.
  const lambsOf = ({ sheep, sheep_weight_records }) =>
    alive(sheep)
      .filter((animal) => animal.dam_id !== null)
      .map(({ id, dam_id, sire_id, birth_date }) => ({
        id,
        dam: dam_id,
        sire: sire_id,
        bornOn: birth_date,
        weights: sheep_weight_records.filter((weight) => weight.sheep_id === id).map((weight) => weight.weight_kg),
      }));
  const aLamb = (id) => ({ id, dam: "ewe", sire: "ram", bornOn: day, weights: [4] });
  const theOutcome = ({ sheep_matings: [{ status, lambed_on, expected_lambing_on, stillborn_count }] }) => ({
    status,
    lambedOn: lambed_on,
    expectedOn: expected_lambing_on,
    stillborn: stillborn_count,
  });
  const hasLambed = { status: "lambed", lambedOn: day, expectedOn: "2026-12-12", stillborn: 0 };

  situation("the day she should lamb is corrected while her birth is recorded", {
    prepare: isMated,
    a: (phone, farm) => phone.lambs(farm.ewe, farm.mating, ["N-1"]),
    b: (phone, farm) => phone.editMating(farm.mating, { expectedOn: "2026-12-20" }),
    held: theMating,
    expected({ refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(theOutcome(records), { ...hasLambed, expectedOn: "2026-12-20" });
      assert.deepEqual(lambsOf(records), [aLamb("lamb N-1 of A")]);
    },
  });

  situation("her birth is recorded while the mating is said to have failed", {
    prepare: isMated,
    a: (phone, farm) => phone.lambs(farm.ewe, farm.mating, ["N-1"]),
    b: (phone, farm) => phone.editMating(farm.mating, { status: "failed" }),
    held: theMating,
    // The lamb is there whatever is said of the mating. The two are put to the farmer.
    expected({ first, refused, ...records }) {
      assert.deepEqual(refused, refusedToTheSecond(first, "sheep_matings conflict"));
      assert.deepEqual(theOutcome(records), first === "a" ? hasLambed : { ...hasLambed, status: "failed", lambedOn: null });
      assert.deepEqual(lambsOf(records), [aLamb("lamb N-1 of A")]);
    },
  });

  // The tag is taken, and the weight waits for its lamb.
  const theSecondLambIsRefused = ({ first, refused }) => assert.deepEqual(refused, refusedToTheSecond(first, "sheep 23505", "sheep_weight_records 23503"));

  situation("both record her birth, with the same tag", {
    prepare: isMated,
    a: (phone, farm) => phone.lambs(farm.ewe, farm.mating, ["N-1"]),
    b: (phone, farm) => phone.lambs(farm.ewe, farm.mating, ["n-1"]),
    held: theMating,
    expected({ first, refused, ...records }) {
      theSecondLambIsRefused({ first, refused });
      assert.deepEqual(theOutcome(records), hasLambed);
      assert.deepEqual(lambsOf(records), [aLamb(first === "a" ? "lamb N-1 of A" : "lamb n-1 of B")]);
    },
  });

  situation("both record her birth, one with a lamb born dead", {
    prepare: isMated,
    a: (phone, farm) => phone.lambs(farm.ewe, farm.mating, ["N-1"]),
    b: (phone, farm) => phone.lambs(farm.ewe, farm.mating, ["N-1"], 1),
    held: theMating,
    // The count of the one who knew of it stays, whoever came first.
    expected({ first, refused, ...records }) {
      theSecondLambIsRefused({ first, refused });
      assert.deepEqual(theOutcome(records), { ...hasLambed, stillborn: 1 });
      assert.deepEqual(lambsOf(records), [aLamb(`lamb N-1 of ${letterOf[first]}`)]);
    },
  });
});

// --- A sale and its price -------------------------------------------------------------------------------------
// Only the owner sees a price, so both phones are the owner's here.
describe("a sale and its price", () => {
  const farm = { twoPhonesOfTheOwner: true };
  const saleDay = "2026-12-12";
  const sold = (price) => async (farm) => {
    await farm.a.leaves(farm.ewe, "sold", saleDay, price);
    await farm.share();
  };
  const theEwe = (farm) => theRow("sheep", farm.ewe);
  const isSoldAgain = (on) => async (phone, farm) => {
    await phone.comesBack(farm.ewe);
    await phone.leaves(farm.ewe, "sold", on);
  };
  // How the animal stands, with the price that counts.
  const saleOf = ({ sheep, sheep_prices }) => {
    const { status, sale_date, sale_id } = named(sheep, "ewe");
    const price = alive(sheep_prices).find((row) => row.sale_price !== null);
    if (price) assert.equal(price.sale_id, sale_id, "the price belongs to this sale");
    return { status, on: sale_date, price: price?.sale_price ?? null };
  };
  // A price belongs to the sale it was typed for. When that sale is over its
  // owner is told, and no other sale gets it.
  const forThatSaleOnly =
    (status, on = null) =>
    ({ first, refused, ...records }) => {
      assert.deepEqual(refused, first === "a" ? { a: [], b: ["sheep_prices saleChanged"] } : nothingRefused);
      assert.deepEqual(saleOf(records), { status, on, price: null });
    };

  situation("the price is typed while the animal comes back", {
    farm,
    prepare: sold(),
    a: (phone, farm) => phone.comesBack(farm.ewe),
    b: (phone, farm) => phone.leaves(farm.ewe, "sold", saleDay, 45000),
    held: theEwe,
    anyOrder: true,
    expected: forThatSaleOnly("alive"),
  });

  situation("the price is typed while the animal comes back and is sold on another day", {
    farm,
    prepare: sold(),
    a: isSoldAgain("2026-12-14"),
    b: (phone, farm) => phone.leaves(farm.ewe, "sold", saleDay, 45000),
    held: theEwe,
    anyOrder: true,
    expected: forThatSaleOnly("sold", "2026-12-14"),
  });

  situation("the price is typed while the animal comes back and is sold again on the same day", {
    farm,
    prepare: sold(),
    a: isSoldAgain(saleDay),
    b: (phone, farm) => phone.leaves(farm.ewe, "sold", saleDay, 45000),
    held: theEwe,
    anyOrder: true,
    expected: forThatSaleOnly("sold", saleDay),
  });

  situation("the price is corrected while the animal comes back", {
    farm,
    prepare: sold(40000),
    a: (phone, farm) => phone.comesBack(farm.ewe),
    b: (phone, farm) => phone.leaves(farm.ewe, "sold", saleDay, 45000),
    held: theEwe,
    anyOrder: true,
    expected: forThatSaleOnly("alive"),
  });

  situation("the price is corrected while the animal comes back and is sold again on the same day", {
    farm,
    prepare: sold(40000),
    a: isSoldAgain(saleDay),
    b: (phone, farm) => phone.leaves(farm.ewe, "sold", saleDay, 45000),
    held: theEwe,
    anyOrder: true,
    expected: forThatSaleOnly("sold", saleDay),
  });

  situation("the price is cleared while the animal comes back and is sold again on the same day", {
    farm,
    prepare: sold(40000),
    a: isSoldAgain(saleDay),
    b: (phone, farm) => phone.leaves(farm.ewe, "sold", saleDay),
    held: theEwe,
    anyOrder: true,
    expected: forThatSaleOnly("sold", saleDay),
  });

  situation("who owes for the animal is typed while it comes back and is sold again on the same day", {
    farm,
    prepare: sold(40000),
    a: isSoldAgain(saleDay),
    b: (phone, farm) => phone.leaves(farm.ewe, "sold", saleDay, 45000, { received: 20000, buyer: "Ousmane" }),
    held: theEwe,
    anyOrder: true,
    expected: forThatSaleOnly("sold", saleDay),
  });

  situation("sold on one phone, dead on the other", {
    farm,
    a: (phone, farm) => phone.leaves(farm.ewe, "sold", saleDay, 45000),
    b: (phone, farm) => phone.leaves(farm.ewe, "dead", saleDay),
    held: theEwe,
    expected({ first, refused, ...records }) {
      assert.deepEqual(refused, first === "a" ? { a: [], b: ["sheep conflict"] } : { a: ["sheep conflict", "sheep_prices conflict"], b: [] });
      assert.deepEqual(saleOf(records), first === "a" ? { status: "sold", on: saleDay, price: 45000 } : { status: "dead", on: null, price: null });
    },
  });

  situation("sold on both phones, for two prices", {
    farm,
    a: (phone, farm) => phone.leaves(farm.ewe, "sold", saleDay, 45000),
    b: (phone, farm) => phone.leaves(farm.ewe, "sold", saleDay, 60000),
    held: theEwe,
    expected({ first, refused, ...records }) {
      assert.deepEqual(refused, refusedToTheSecond(first, "sheep conflict", "sheep_prices saleChanged"));
      assert.deepEqual(saleOf(records), { status: "sold", on: saleDay, price: first === "a" ? 45000 : 60000 });
    },
  });

  // The app of before (0.5.0) knows nothing of the day by which the rest is to be paid: it
  // writes the terms without it, and the server keeps the day that stands when that write
  // comes, never one that the other phone has just taken away.
  const owedBy = (due) => ({ received: 50000, buyer: "Ousmane", due });
  const correctsWithTheAppOfBefore = (received) => async (phone, farm) => {
    const [row] = await asked(farm.owner, (api) => api.from("sheep_prices").select("sale_price, sale_id, sale_terms").eq("sheep_id", farm.ewe));
    const { due: _due, ...known } = JSON.parse(row.sale_terms);
    const values = { sale_price: row.sale_price, sale_id: row.sale_id, sale_terms: JSON.stringify({ ...known, received }) };
    return async () => {
      for (;;) {
        const { error } = await server.as(farm.owner, (api) => api.from("sheep_prices").update(values).eq("sheep_id", farm.ewe).select("sheep_id"));
        if (error?.code === "40P01") continue;
        assert.equal(error, null, error?.message);
        return fine;
      }
    };
  };
  const termsOf = ({ sheep_prices }) => {
    const { received, due } = JSON.parse(alive(sheep_prices)[0].sale_terms);
    return { received, due: due ?? null };
  };

  situation("the day the rest is to be paid by is taken away while the app of before corrects what was received", {
    farm,
    prepare: async (farm) => {
      await farm.a.leaves(farm.ewe, "sold", saleDay, 80000, owedBy("2027-01-15"));
      await farm.share();
    },
    a: (phone, farm) => phone.leaves(farm.ewe, "sold", saleDay, 80000, owedBy(null)),
    b: correctsWithTheAppOfBefore(60000),
    held: (farm) => `select 1 from public.sheep_prices where sheep_id = '${farm.ewe}' for update`,
    anyOrder: true,
    // Each of them corrected another fact of the sale: both stand, whoever was first (see sale-facts.ts).
    expected({ refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(termsOf(records), { received: 60000, due: null });
    },
  });

  situation("what was received is corrected by the app of before while the day is changed on the other phone", {
    farm,
    prepare: async (farm) => {
      await farm.a.leaves(farm.ewe, "sold", saleDay, 80000, owedBy("2027-01-15"));
      await farm.share();
    },
    a: (phone, farm) => phone.leaves(farm.ewe, "sold", saleDay, 80000, owedBy("2027-02-01")),
    b: correctsWithTheAppOfBefore(60000),
    held: (farm) => `select 1 from public.sheep_prices where sheep_id = '${farm.ewe}' for update`,
    anyOrder: true,
    expected({ refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(termsOf(records), { received: 60000, due: "2027-02-01" });
    },
  });

  situation("what it was bought for on one phone, what it was sold for on the other", {
    farm,
    a: (phone, farm) => phone.edit(farm.ewe, { purchasePrice: 35000 }),
    b: (phone, farm) => phone.leaves(farm.ewe, "sold", saleDay, 60000),
    held: theEwe,
    expected({ refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(saleOf(records), { status: "sold", on: saleDay, price: 60000 });
      assert.equal(records.sheep_prices[0].purchase_price, 35000);
    },
  });
});

// --- Feed ---------------------------------------------------------------------------------------------------------
describe("feed", () => {
  const farm = { twoPhonesOfTheOwner: true };
  const bought = (cost) => async (farm) => {
    await farm.a.stocks("the hay");
    farm.hay = farm.idOf("the hay");
    await farm.a.buys("the purchase", farm.hay, 100, cost);
    farm.purchase = farm.idOf("the purchase");
    await farm.share();
  };
  const theCost = (farm) => `select 1 from public.feed_purchase_costs where movement_id = '${farm.purchase}' for update`;
  const theHay = (farm) => theRow("feed_items", farm.hay);
  const theFirstCostCounts = ({ first, refused, feed_purchase_costs }) => {
    assert.deepEqual(refused, refusedToTheSecond(first, "feed_purchase_costs conflict"));
    assert.deepEqual(
      feed_purchase_costs.map((cost) => cost.total_cost),
      [first === "a" ? 10000 : 12000],
    );
  };
  // Whatever happens to the feed, what was bought and paid stays in the books.
  const bothPurchasesAreKept = ({ feed_movements, feed_purchase_costs }) => {
    const costOf = (id) => alive(feed_purchase_costs).find((cost) => cost.movement_id === id)?.total_cost;
    assert.deepEqual(
      alive(feed_movements).map(({ id, quantity }) => ({ id, quantity, cost: costOf(id) })),
      [
        { id: "another purchase", quantity: 50, cost: 4500 },
        { id: "the purchase", quantity: 100, cost: 9000 },
      ],
    );
  };

  situation("a purchase gets two costs", {
    farm,
    prepare: bought(),
    a: (phone, farm) => phone.editPurchase(farm.purchase, { cost: 10000 }),
    b: (phone, farm) => phone.editPurchase(farm.purchase, { cost: 12000 }),
    held: (farm) => theRow("feed_movements", farm.purchase),
    anyOrder: true,
    expected: theFirstCostCounts,
  });

  situation("the cost of a purchase is corrected in two ways", {
    farm,
    prepare: bought(9000),
    a: (phone, farm) => phone.editPurchase(farm.purchase, { cost: 10000 }),
    b: (phone, farm) => phone.editPurchase(farm.purchase, { cost: 12000 }),
    held: theCost,
    expected: theFirstCostCounts,
  });

  situation("the cost of a purchase is corrected, and its quantity", {
    farm,
    prepare: bought(9000),
    a: (phone, farm) => phone.editPurchase(farm.purchase, { cost: 10000 }),
    b: (phone, farm) => phone.editPurchase(farm.purchase, { quantity: 80 }),
    expected({ refused, feed_movements, feed_purchase_costs }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual([feed_movements[0].quantity, feed_purchase_costs[0].total_cost], [80, 10000]);
    },
  });

  // One count of one stock, whoever says it: its row has an id that follows from the feed.
  const nobodyKnows = async (farm) => {
    await farm.a.stocks("the hay");
    farm.hay = farm.idOf("the hay");
    await farm.share();
  };
  const inShort = (rows) => alive(rows).map(({ id, quantity, counted_after: after }) => `${id}: ${quantity}${after === null ? "" : " counted"}`);
  // Here two phones can note something in the same millisecond, and nobody could say which was first.
  const aMomentLater = () => sleep(5);
  const bothHaveLeft = async (farm, quantity) => {
    for (const phone of farm.phones) assert.equal(await phone.showsLeft(farm.hay), quantity, `what is left on phone ${phone.letter}`);
  };
  situation("both count the same feed, and find the same", {
    farm,
    prepare: nobodyKnows,
    a: (phone, farm) => phone.countsFeed(farm.hay, 40),
    b: (phone, farm) => phone.countsFeed(farm.hay, 40),
    held: theHay,
    expected({ refused, feed_movements }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(inShort(feed_movements), ["the count: 40 counted"]);
    },
  });
  situation("both count the same feed, and find something else", {
    farm,
    prepare: nobodyKnows,
    a: (phone, farm) => phone.countsFeed(farm.hay, 40),
    b: (phone, farm) => phone.countsFeed(farm.hay, 0),
    held: theHay,
    expected({ first, refused, feed_movements }) {
      assert.deepEqual(refused, refusedToTheSecond(first, "feed_movements conflict"));
      assert.deepEqual(inShort(feed_movements), [`the count: ${first === "a" ? 40 : 0} counted`]);
    },
  });
  situation("a feed is counted while some of it is bought", {
    farm,
    prepare: nobodyKnows,
    a: (phone, farm) => phone.countsFeed(farm.hay, 40),
    async b(phone, farm) {
      await aMomentLater();
      await phone.buys("the purchase", farm.hay, 100, 9000);
    },
    held: theHay,
    async expected({ farm, refused, feed_movements, feed_purchase_costs }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(inShort(feed_movements).sort(), ["the count: 40 counted", "the purchase: 100"]);
      assert.deepEqual(
        feed_purchase_costs.map((cost) => cost.total_cost),
        [9000],
        "what was counted cost nothing",
      );
      await bothHaveLeft(farm, 140);
    },
  });

  // What was counted stays what was seen, whatever else of the stock arrives, and when it does.
  const isCounted = async (farm) => {
    await nobodyKnows(farm);
    await farm.a.countsFeed(farm.hay, 40);
    farm.count = farm.idOf("the count");
    await farm.share();
  };
  const seenIn = ({ feed_movements }) => alive(feed_movements).flatMap(({ id, on_hand: seen }) => (seen === null ? [] : [`${id}: ${seen}`]));
  situation("a feed is counted while somebody notes what was used the day before", {
    farm,
    prepare: nobodyKnows,
    a: (phone, farm) => phone.countsFeed(farm.hay, 40),
    b: (phone, farm) => phone.uses("the usage", farm.hay, 40, "2026-12-14"),
    held: theHay,
    anyOrder: true,
    async expected({ farm, refused, ...records }) {
      assert.deepEqual([refused, seenIn(records)], [nothingRefused, ["the count: 40"]]);
      await bothHaveLeft(farm, 40);
    },
  });
  situation("a feed is counted, and some of it is used right after that on another phone", {
    farm,
    prepare: nobodyKnows,
    a: (phone, farm) => phone.countsFeed(farm.hay, 40),
    async b(phone, farm) {
      await aMomentLater();
      await phone.uses("the usage", farm.hay, 5.5);
    },
    held: theHay,
    anyOrder: true,
    async expected({ farm, refused, ...records }) {
      assert.deepEqual([refused, seenIn(records)], [nothingRefused, ["the count: 40"]]);
      await bothHaveLeft(farm, 34.5);
    },
  });
  situation("a feed is counted once more by both, one after the other", {
    farm,
    prepare: isCounted,
    a: (phone, farm) => phone.countsAgain("the count of A", farm.hay, 30),
    async b(phone, farm) {
      await aMomentLater();
      await phone.countsAgain("the count of B", farm.hay, 28.5);
    },
    held: theHay,
    anyOrder: true,
    async expected({ farm, refused, ...records }) {
      assert.deepEqual([refused, seenIn(records).sort()], [nothingRefused, ["the count of A: 30", "the count of B: 28.5", "the count: 40"]]);
      // B counted last, whoever was heard first.
      await bothHaveLeft(farm, 28.5);
    },
  });
  situation("what was counted is corrected while more of it is used", {
    farm,
    prepare: isCounted,
    a: (phone, farm) => phone.editCount(farm.count, { onHand: 50 }),
    b: (phone, farm) => phone.uses("the usage", farm.hay, 5),
    async expected({ farm, refused, ...records }) {
      assert.deepEqual([refused, seenIn(records)], [nothingRefused, ["the count: 50"]]);
      await bothHaveLeft(farm, 45);
    },
  });
  situation("what was counted is corrected in two ways", {
    farm,
    prepare: isCounted,
    a: (phone, farm) => phone.editCount(farm.count, { onHand: 50 }),
    b: (phone, farm) => phone.editCount(farm.count, { onHand: 45 }),
    held: (farm) => theRow("feed_movements", farm.count),
    expected({ first, refused, ...records }) {
      assert.deepEqual(refused, refusedToTheSecond(first, "feed_movements conflict"));
      assert.deepEqual(seenIn(records), [`the count: ${first === "a" ? 50 : 45}`]);
    },
  });

  situation("a feed is stopped while more of it is bought", {
    farm,
    prepare: bought(9000),
    a: (phone, farm) => phone.stopStock(farm.hay),
    b: (phone, farm) => phone.buys("another purchase", farm.hay, 50, 4500),
    held: theHay,
    expected({ refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.equal(records.feed_items[0].stopped_on, day);
      bothPurchasesAreKept(records);
    },
  });

  situation("a feed is removed while more of it is bought", {
    farm,
    prepare: bought(9000),
    a: (phone, farm) => phone.removeStock(farm.hay),
    b: (phone, farm) => phone.buys("another purchase", farm.hay, 50, 4500),
    held: theHay,
    expected({ refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(alive(records.feed_items), []);
      bothPurchasesAreKept(records);
    },
  });
});

// --- The rounds and the packs of the feed --------------------------------------------------------------------------
// What a round gives on a day has ids that follow from it, so two people who give the
// same round of a morning have given it once (see feed-rounds.ts).
describe("a round of feedings", () => {
  const withRound =
    (...given) =>
    async (farm) => {
      for (const name of ["the hay", "the grain", "the bran"]) {
        await farm.a.stocks(name);
        farm[name.slice(4)] = farm.idOf(name);
      }
      await farm.a.buys("the purchase", farm.hay, 1000);
      await farm.a.keepsRound("the round", [[farm.hay, 23]]);
      farm.round = farm.idOf("the round");
      await farm.share();
      for (const on of given) await farm.a.givesRound(farm.round, {}, on);
      await farm.share();
    };
  const theHay = (farm) => theRow("feed_items", farm.hay);
  const theRound = (farm) => theRow("feed_rounds", farm.round);
  const theFeeding = (farm) => `select 1 from public.feed_movements where farm_id = '${farm.id}' and kind = 'usage' for update`;
  const feedings = (rows) => alive(rows).filter(({ kind, recorded_on: on }) => kind === "usage" && on === day);
  const whoCame = (first) => (first === "a" ? "the owner" : "the worker");
  const linesOf = (rows) =>
    alive(rows)
      .map(({ feed_item_id: item, quantity }) => `${item} ${quantity}`)
      .sort();

  situation("two people give the same round of a morning", {
    prepare: withRound(),
    a: (phone, farm) => phone.givesRound(farm.round),
    b: (phone, farm) => phone.givesRound(farm.round),
    held: theHay,
    async expected({ first, farm, refused, feed_movements }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(
        feedings(feed_movements).map(({ quantity, done_by: by }) => [quantity, by]),
        [[23, whoCame(first)]],
      );
      for (const phone of farm.phones) assert.equal((await phone.fed()).length, 1);
    },
  });

  situation("one gives the round, the other the same as yesterday", {
    prepare: withRound(dayAfter(day, -1)),
    a: (phone, farm) => phone.givesRound(farm.round),
    b: (phone) => phone.givesYesterday(),
    held: theHay,
    expected({ first, refused, feed_movements }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(
        feedings(feed_movements).map(({ quantity, done_by: by }) => [quantity, by]),
        [[23, whoCame(first)]],
      );
    },
  });

  situation("two people give the same round, each with another quantity", {
    prepare: withRound(),
    a: (phone, farm) => phone.givesRound(farm.round),
    b: (phone, farm) => phone.givesRound(farm.round, { [farm.hay]: 20 }),
    held: theHay,
    async expected({ first, farm, refused, feed_movements }) {
      assert.deepEqual(refused, refusedToTheSecond(first, "feed_movements conflict"));
      const quantity = first === "a" ? 23 : 20;
      assert.deepEqual(
        feedings(feed_movements).map((row) => [row.quantity, row.done_by]),
        [[quantity, whoCame(first)]],
      );
      // Until it is settled, both phones count what the farm has.
      for (const phone of farm.phones) {
        assert.deepEqual(
          (await phone.fed()).map((one) => one.quantity),
          [quantity],
        );
      }
    },
  });

  // The farm keeps it once, for everyone who noted it (0033_work_noted_twice.sql).
  situation("one gives a round while the other, who gave it too, takes theirs back", {
    async prepare(farm) {
      await withRound()(farm);
      await farm.b.pressesGiven(farm.round);
      // The other phone has not heard of it.
      assert.deepEqual(await farm.b.sync(), fine);
    },
    a: (phone, farm) => phone.pressesGiven(farm.round),
    b: (phone) => phone.takesThePressBack(),
    held: theFeeding,
    anyOrder: true,
    async expected({ farm, refused, feed_movements }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(
        feedings(feed_movements).map(({ quantity, done_by: by, note_id: note, also_noted: others }) => [quantity, by, note, others]),
        [[23, "the owner", "the press of A", null]],
      );
      for (const phone of farm.phones) assert.equal((await phone.fed()).length, 1);
    },
  });

  situation("both take back what both gave, each by their own press", {
    async prepare(farm) {
      await withRound()(farm);
      for (const phone of farm.phones) await phone.pressesGiven(farm.round);
      await farm.share();
    },
    a: (phone) => phone.takesThePressBack(),
    b: (phone) => phone.takesThePressBack(),
    held: theFeeding,
    anyOrder: true,
    async expected({ farm, refused, feed_movements }) {
      assert.deepEqual([refused, feedings(feed_movements)], [nothingRefused, []]);
      for (const phone of farm.phones) assert.deepEqual(await phone.fed(), []);
    },
  });

  // The farm counts them on one row, under an id that the other phone has not read (see sign_feeding in 0033).
  situation("both take back what both gave, and one of them has not heard where the farm counts it", {
    async prepare(farm) {
      await withRound()(farm);
      await farm.a.pressesGiven(farm.round);
      await farm.a.takesThePressBack();
      await farm.a.pressesGiven(farm.round);
      assert.deepEqual(await farm.a.sync(), fine);
      await farm.b.pressesGiven(farm.round);
      await farm.b.sends();
      const { rows } = await server.query(
        `select also_noted is not null as both from public.feed_movements where farm_id = '${farm.id}' and kind = 'usage' and deleted_at is null`,
      );
      assert.deepEqual(rows, [{ both: true }]);
    },
    a: (phone) => phone.takesThePressBack(),
    b: (phone) => phone.takesThePressBack(),
    held: theFeeding,
    anyOrder: true,
    async expected({ farm, refused, feed_movements }) {
      assert.deepEqual([refused, feedings(feed_movements)], [nothingRefused, []]);
      for (const phone of farm.phones) assert.deepEqual(await phone.fed(), []);
    },
  });

  situation("a round that was given is taken back by both", {
    prepare: withRound(day),
    a: (phone) => phone.takesBackWhatWasGiven(),
    b: (phone) => phone.takesBackWhatWasGiven(),
    expected({ refused, feed_movements }) {
      assert.deepEqual([refused, feedings(feed_movements)], [nothingRefused, []]);
    },
  });

  situation("each adds another feed to a round", {
    prepare: withRound(),
    a: (phone, farm) => phone.editRound(farm.round, ({ lines }) => ({ lines: [...lines, { itemId: farm.grain, quantity: 6 }] })),
    b: (phone, farm) => phone.editRound(farm.round, ({ lines }) => ({ lines: [...lines, { itemId: farm.bran, quantity: 2 }] })),
    held: theRound,
    expected({ refused, feed_round_items }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(linesOf(feed_round_items), ["the bran 2", "the grain 6", "the hay 23"]);
    },
  });

  situation("both add the same feed to a round, each with another quantity", {
    prepare: withRound(),
    a: (phone, farm) => phone.editRound(farm.round, ({ lines }) => ({ lines: [...lines, { itemId: farm.grain, quantity: 6 }] })),
    b: (phone, farm) => phone.editRound(farm.round, ({ lines }) => ({ lines: [...lines, { itemId: farm.grain, quantity: 8 }] })),
    held: theRound,
    expected({ first, refused, feed_round_items }) {
      assert.deepEqual(refused, refusedToTheSecond(first, "feed_round_items conflict"));
      assert.deepEqual(linesOf(feed_round_items), [`the grain ${first === "a" ? 6 : 8}`, "the hay 23"]);
    },
  });

  situation("a round is deleted while a quantity in it is corrected", {
    prepare: withRound(),
    a: (phone, farm) => phone.removeRound(farm.round),
    b: (phone, farm) => phone.editRound(farm.round, () => ({ lines: [{ itemId: farm.hay, quantity: 25 }] })),
    expected({ refused, feed_rounds }) {
      assert.deepEqual([refused, alive(feed_rounds)], [nothingRefused, []]);
    },
  });

  situation("a round is deleted while it is given", {
    prepare: withRound(),
    a: (phone, farm) => phone.removeRound(farm.round),
    b: (phone, farm) => phone.givesRound(farm.round),
    expected({ refused, feed_rounds, feed_movements }) {
      assert.deepEqual([refused, alive(feed_rounds), feedings(feed_movements).map(({ quantity }) => quantity)], [nothingRefused, [], [23]]);
    },
  });

  situation("a feed is said to come in bags, and in bales", {
    prepare: withRound(),
    a: (phone, farm) => phone.editStock(farm.hay, { pack: { unit: "bag", size: 50 } }),
    b: (phone, farm) => phone.editStock(farm.hay, { pack: { unit: "bale", size: 12.5 } }),
    held: theHay,
    expected({ first, refused, feed_items }) {
      assert.deepEqual(refused, refusedToTheSecond(first, "feed_items conflict"));
      const { pack_unit: unit, pack_size: size } = named(feed_items, "the hay");
      assert.deepEqual([unit, size], first === "a" ? ["bag", 50] : ["bale", 12.5], "a word never stands beside the weight of the other");
    },
  });

  situation("a feed is said to come in bags, while its warning is corrected", {
    prepare: withRound(),
    a: (phone, farm) => phone.editStock(farm.hay, { pack: { unit: "bag", size: 50 } }),
    b: (phone, farm) => phone.editStock(farm.hay, { lowStockDays: 21 }),
    held: theHay,
    expected({ refused, feed_items }) {
      assert.deepEqual(refused, nothingRefused);
      const { pack_unit: unit, pack_size: size, low_stock_days: days } = named(feed_items, "the hay");
      assert.deepEqual([unit, size, days], ["bag", 50, 21]);
    },
  });
});

// --- The money ---------------------------------------------------------------------------------------------------
// What the owner types, on two phones, and what something cost, which is under
// the id of that very thing: one row, whoever writes it first.
describe("the money", () => {
  const farm = { twoPhonesOfTheOwner: true };
  // Both phones of the owner say the same.
  const theOwnerSees = async (farm, expected) => {
    for (const phone of farm.phones.filter((one) => one.isOwner)) assert.deepEqual(await phone.showsMoney(), expected, `phone ${phone.letter}`);
  };
  const lines = (...said) => ({ lines: said.sort(), owed: [], missing: [] });
  const theFirstAmountCounts =
    (source) =>
    async ({ first, farm, refused, finance_entries }) => {
      assert.deepEqual(refused, refusedToTheSecond(first, "finance_entries conflict"));
      assert.deepEqual(
        alive(finance_entries).map((entry) => entry.amount),
        [first === "a" ? 1500 : 2000],
      );
      const [early] = first === "a" ? [farm.a] : [farm.b];
      assert.deepEqual(await early.showsMoney(), lines(`${source} ${first === "a" ? 1500 : 2000}`));
    };

  const isTreated = (cost) => async (farm) => {
    await farm.a.care("the care", farm.ewe, cost && { cost: { amount: cost } });
    farm.care = farm.idOf("the care");
    await farm.share();
  };
  const theCare = (farm) => theRow("sheep_health_records", farm.care);
  const theEntry = (name) => (farm) => theRow("finance_entries", farm.idOf(name));

  situation("the cost of a treatment is typed on both phones, two amounts", {
    farm,
    prepare: isTreated(),
    a: (phone, farm) => phone.costsOfCare(farm.care, 1500),
    b: (phone, farm) => phone.costsOfCare(farm.care, 2000),
    held: theCare,
    anyOrder: true,
    expected: theFirstAmountCounts("care"),
  });

  situation("the cost of a treatment is typed on both phones, the same amount", {
    farm,
    prepare: isTreated(),
    a: (phone, farm) => phone.costsOfCare(farm.care, 1500),
    b: (phone, farm) => phone.costsOfCare(farm.care, 1500),
    held: theCare,
    anyOrder: true,
    async expected({ farm, refused, finance_entries }) {
      assert.deepEqual([refused, finance_entries.length], [nothingRefused, 1]);
      await theOwnerSees(farm, lines("care 1500"));
    },
  });

  situation("the cost of a treatment is corrected in two ways", {
    farm,
    prepare: isTreated(1000),
    a: (phone, farm) => phone.costsOfCare(farm.care, 1500),
    b: (phone, farm) => phone.costsOfCare(farm.care, 2000),
    held: theEntry("the care"),
    expected: theFirstAmountCounts("care"),
  });

  // The farm keeps what was paid, and counts it nowhere: the treatment was a mistake.
  situation("the cost of a treatment is typed while the treatment is removed", {
    farm,
    prepare: isTreated(),
    a: (phone, farm) => phone.removeCare(farm.care),
    b: (phone, farm) => phone.costsOfCare(farm.care, 1500),
    held: theCare,
    anyOrder: true,
    async expected({ farm, refused, finance_entries }) {
      assert.deepEqual([refused, finance_entries.length], [nothingRefused, 1]);
      await theOwnerSees(farm, lines());
    },
  });

  situation("the price of a tool is typed on both phones, two amounts", {
    farm,
    async prepare(farm) {
      await farm.a.looksAfter("the pump", { kind: "equipment", name: "Pump" });
      await farm.share();
    },
    a: (phone, farm) => phone.priceOfTool(farm.idOf("the pump"), 1500),
    b: (phone, farm) => phone.priceOfTool(farm.idOf("the pump"), 2000),
    held: (farm) => theRow("upkeep_items", farm.idOf("the pump")),
    anyOrder: true,
    expected: theFirstAmountCounts("tool"),
  });

  const isTyped = async (farm) => {
    await farm.a.types("the entry");
    farm.entry = farm.idOf("the entry");
    await farm.share();
  };

  situation("an entry gets two amounts", {
    farm,
    prepare: isTyped,
    a: (phone, farm) => phone.editEntry(farm.entry, { amount: 1500 }),
    b: (phone, farm) => phone.editEntry(farm.entry, { amount: 2000 }),
    held: theEntry("the entry"),
    expected: theFirstAmountCounts("entry"),
  });

  situation("an entry gets an amount on one phone, and a note on the other", {
    farm,
    prepare: isTyped,
    a: (phone, farm) => phone.editEntry(farm.entry, { amount: 1500 }),
    b: (phone, farm) => phone.editEntry(farm.entry, { notes: "By lorry" }),
    held: theEntry("the entry"),
    async expected({ farm, refused, finance_entries }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(
        finance_entries.map((entry) => [entry.amount, entry.notes]),
        [[1500, "By lorry"]],
      );
      await theOwnerSees(farm, lines("entry 1500"));
    },
  });

  situation("an entry is corrected while it is taken back", {
    farm,
    prepare: isTyped,
    a: (phone, farm) => phone.editEntry(farm.entry, { amount: 1500 }),
    b: (phone, farm) => phone.removeEntry(farm.entry),
    held: theEntry("the entry"),
    expected({ first, refused, finance_entries }) {
      assert.deepEqual(refused, refusedToTheSecond(first, "finance_entries conflict"));
      assert.deepEqual(
        alive(finance_entries).map((entry) => entry.amount),
        first === "a" ? [1500] : [],
      );
    },
  });

  situation("an entry is taken back on both phones", {
    farm,
    prepare: isTyped,
    a: (phone, farm) => phone.removeEntry(farm.entry),
    b: (phone, farm) => phone.removeEntry(farm.entry),
    held: theEntry("the entry"),
    async expected({ farm, refused, finance_entries }) {
      assert.deepEqual([refused, alive(finance_entries)], [nothingRefused, []]);
      await theOwnerSees(farm, lines());
    },
  });

  // A sale of 80,000 of which 50,000 was received.
  const saleDay = "2026-12-12";
  const terms = { received: 50000, buyer: "Ousmane" };
  const isSoldInPart = async (farm) => {
    await farm.a.leaves(farm.ewe, "sold", saleDay, 80000, terms);
    await farm.share();
  };
  const theEwe = (farm) => theRow("sheep", farm.ewe);

  // Nobody can tell one payment noted twice from two: both count, and the owner is told that it is too much.
  situation("all that a buyer owes is noted on both phones", {
    farm,
    prepare: isSoldInPart,
    a: (phone, farm) => phone.pays("payment of A", farm.ewe, 30000),
    b: (phone, farm) => phone.pays("payment of B", farm.ewe, 30000),
    held: theEwe,
    anyOrder: true,
    async expected({ farm, refused }) {
      assert.deepEqual(refused, nothingRefused);
      await theOwnerSees(farm, { lines: ["payment 30000", "payment 30000", "sold 50000"], owed: [-30000], missing: ["overpaid"] });
    },
  });

  situation("a buyer pays while the day of the sale is corrected", {
    farm,
    prepare: isSoldInPart,
    a: (phone, farm) => phone.leaves(farm.ewe, "sold", "2026-12-11", 80000, terms),
    b: (phone, farm) => phone.pays("the payment", farm.ewe, 10000),
    held: theEwe,
    anyOrder: true,
    async expected({ farm, refused, sheep }) {
      assert.deepEqual([refused, named(sheep, "ewe").sale_date], [nothingRefused, "2026-12-11"]);
      await theOwnerSees(farm, { lines: ["payment 10000", "sold 50000"], owed: [20000], missing: [] });
    },
  });

  // The money was received all the same: the owner says what it is now.
  situation("a buyer pays while a worker takes the sale back", {
    prepare: isSoldInPart,
    a: (phone, farm) => phone.pays("the payment", farm.ewe, 10000),
    b: (phone, farm) => phone.comesBack(farm.ewe),
    held: theEwe,
    anyOrder: true,
    async expected({ farm, refused, finance_entries, sheep }) {
      assert.deepEqual([refused, named(sheep, "ewe").status, alive(finance_entries).length], [nothingRefused, "alive", 1]);
      await theOwnerSees(farm, { lines: [], owed: [], missing: ["payment"] });
    },
  });

  // One payment is one thing, however many phones say what it was (0032_payments_settled_once.sql).
  const isLeftBehind = async (farm) => {
    await isSoldInPart(farm);
    await farm.a.pays("the payment", farm.ewe, 10000);
    await farm.share();
    await farm.b.comesBack(farm.ewe);
    await farm.share();
    farm.payment = farm.idOf("the payment");
  };
  const thePayment = (farm) => theRow("finance_entries", farm.payment);

  situation("both phones say that a payment whose sale is gone was another income", {
    farm,
    prepare: isLeftBehind,
    a: (phone, farm) => phone.saysIncome(farm.payment),
    b: (phone, farm) => phone.saysIncome(farm.payment),
    held: thePayment,
    async expected({ farm, refused, finance_entries }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(
        alive(finance_entries).map((entry) => [entry.amount, entry.category, entry.replaces_id]),
        [[10000, "other", "the payment"]],
      );
      await theOwnerSees(farm, lines("entry 10000"));
    },
  });

  situation("one says that such a payment was another income, the other that it was given back", {
    farm,
    prepare: isLeftBehind,
    a: (phone, farm) => phone.saysIncome(farm.payment),
    b: (phone, farm) => phone.removeEntry(farm.payment),
    held: thePayment,
    async expected({ first, farm, refused, finance_entries }) {
      assert.deepEqual(refused, refusedToTheSecond(first, "finance_entries conflict"));
      assert.deepEqual(
        alive(finance_entries).map((entry) => entry.amount),
        first === "a" ? [10000] : [],
      );
      const early = first === "a" ? farm.a : farm.b;
      assert.deepEqual(await early.showsMoney(), lines(...(first === "a" ? ["entry 10000"] : [])));
    },
  });

  situation("two phones say otherwise what was received of a sale", {
    farm,
    prepare: isSoldInPart,
    a: (phone, farm) => phone.leaves(farm.ewe, "sold", saleDay, 80000, { ...terms, received: 40000 }),
    b: (phone, farm) => phone.leaves(farm.ewe, "sold", saleDay, 80000, { ...terms, received: 60000 }),
    held: (farm) => `select 1 from public.sheep_prices where sheep_id = '${farm.ewe}' for update`,
    async expected({ first, farm, refused }) {
      assert.deepEqual(refused, refusedToTheSecond(first, "sheep_prices conflict"));
      const early = first === "a" ? farm.a : farm.b;
      const received = first === "a" ? 40000 : 60000;
      assert.deepEqual(await early.showsMoney(), { lines: [`sold ${received}`], owed: [80000 - received], missing: [] });
    },
  });

  situation("what the animal cost on one phone, who owes for it on the other", {
    farm,
    prepare: async (farm) => {
      await farm.a.leaves(farm.ewe, "sold", saleDay, 80000);
      await farm.share();
    },
    a: (phone, farm) => phone.edit(farm.ewe, { purchaseDay: "2026-12-01", purchasePrice: 35000 }),
    b: (phone, farm) => phone.leaves(farm.ewe, "sold", saleDay, 80000, terms),
    held: (farm) => `select 1 from public.sheep_prices where sheep_id = '${farm.ewe}' for update`,
    anyOrder: true,
    async expected({ farm, refused }) {
      assert.deepEqual(refused, nothingRefused);
      await theOwnerSees(farm, { lines: ["bought 35000", "sold 50000"], owed: [30000], missing: [] });
    },
  });
});

// --- Equipment, cleaning and supplies -------------------------------------------------------------------------------
// What is left of a supply, what is due and what is to repair are worked out
// from what was noted. What two people note adds up, whoever comes first.
describe("the upkeep", () => {
  const diesel = { kind: "supply", name: "Diesel", unit: "L", lowStock: 20 };
  const hasFuel = async (farm) => {
    await farm.a.looksAfter("the fuel", diesel);
    farm.fuel = farm.idOf("the fuel");
    await farm.a.notes("the first of the fuel", farm.fuel, "purchase", 100);
    farm.purchase = farm.idOf("the first of the fuel");
    await farm.share();
  };
  const hasATool = async (farm) => {
    await farm.a.looksAfter("the pump", { kind: "equipment", name: "Pump", everyDays: 30 });
    farm.pump = farm.idOf("the pump");
    await farm.a.notes("the problem", farm.pump, "problem");
    await farm.share();
  };
  const theFuel = (farm) => theRow("upkeep_items", farm.fuel);
  const thePump = (farm) => theRow("upkeep_items", farm.pump);
  const thePurchase = (farm) => theRow("upkeep_records", farm.purchase);
  // Both phones work it out for themselves, from the same rows.
  const bothShow = async (farm, itemId, what) => {
    for (const phone of farm.phones) assert.ok(what(await phone.showsUpkeep(itemId)), `what phone ${phone.letter} shows`);
  };
  const isLeft = (quantity) => (entry) => entry.stock === quantity;
  const theNotes = ({ upkeep_records }) =>
    alive(upkeep_records)
      .map(({ id, kind, quantity }) => `${id}: ${quantity === null ? kind : `${kind} ${quantity}`}`)
      .sort();

  situation("both use some of the fuel", {
    prepare: hasFuel,
    a: (phone, farm) => phone.notes("the usage of A", farm.fuel, "usage", 30),
    b: (phone, farm) => phone.notes("the usage of B", farm.fuel, "usage", 25.5),
    held: theFuel,
    async expected({ farm, refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(theNotes(records), ["the first of the fuel: purchase 100", "the usage of A: usage 30", "the usage of B: usage 25.5"]);
      await bothShow(farm, farm.fuel, isLeft(44.5));
    },
  });

  situation("both count the same supply, and find something else", {
    async prepare(farm) {
      await farm.a.looksAfter("the fuel", diesel);
      farm.fuel = farm.idOf("the fuel");
      await farm.share();
    },
    a: (phone, farm) => phone.countsSupply(farm.fuel, 60),
    b: (phone, farm) => phone.countsSupply(farm.fuel, 55.5),
    held: theFuel,
    async expected({ first, refused, ...records }) {
      assert.deepEqual(refused, refusedToTheSecond(first, "upkeep_records conflict"));
      assert.deepEqual(theNotes(records), [`the count: purchase ${first === "a" ? 60 : 55.5}`]);
      assert.equal(Number(records.upkeep_records[0].counted_after), 0);
    },
  });

  situation("a supply is counted while some of it is used", {
    prepare: hasFuel,
    a: (phone, farm) => phone.notes("the usage", farm.fuel, "usage", 30, { day: "2026-12-14" }),
    b: (phone, farm) => did(countSupply(phone.db, { farmId: farm.id, userId: phone.user, id: farm.newId("the count"), itemId: farm.fuel, onHand: 62, day })),
    held: theFuel,
    anyOrder: true,
    async expected({ farm, refused, upkeep_records }) {
      assert.deepEqual([refused, named(upkeep_records, "the count").on_hand], [nothingRefused, 62]);
      await bothShow(farm, farm.fuel, isLeft(62));
    },
  });

  situation("a purchase of fuel is corrected in two ways", {
    prepare: hasFuel,
    a: (phone, farm) => phone.editNote(farm.purchase, { quantity: 110 }),
    b: (phone, farm) => phone.editNote(farm.purchase, { quantity: 120 }),
    held: thePurchase,
    async expected({ first, refused, ...records }) {
      assert.deepEqual(refused, refusedToTheSecond(first, "upkeep_records conflict"));
      assert.deepEqual(theNotes(records), [`the first of the fuel: purchase ${first === "a" ? 110 : 120}`]);
    },
  });

  situation("the quantity of a purchase of fuel is corrected, and its day", {
    prepare: hasFuel,
    a: (phone, farm) => phone.editNote(farm.purchase, { quantity: 110 }),
    b: (phone, farm) => phone.editNote(farm.purchase, { day: "2026-12-12" }),
    held: thePurchase,
    async expected({ farm, refused, upkeep_records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual([upkeep_records[0].quantity, upkeep_records[0].done_on], [110, "2026-12-12"]);
      await bothShow(farm, farm.fuel, isLeft(110));
    },
  });

  situation("a usage of fuel is corrected and removed", {
    async prepare(farm) {
      await hasFuel(farm);
      await farm.a.notes("the usage", farm.fuel, "usage", 30);
      farm.usage = farm.idOf("the usage");
      await farm.share();
    },
    a: (phone, farm) => phone.editNote(farm.usage, { quantity: 40 }),
    b: (phone, farm) => phone.removeNote(farm.usage),
    held: (farm) => theRow("upkeep_records", farm.usage),
    async expected({ farm, refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(theNotes(records), ["the first of the fuel: purchase 100"]);
      await bothShow(farm, farm.fuel, isLeft(100));
    },
  });

  situation("the unit of a supply is corrected, and its warning", {
    prepare: hasFuel,
    a: (phone, farm) => phone.editUpkeep(farm.fuel, { unit: "can" }),
    b: (phone, farm) => phone.editUpkeep(farm.fuel, { lowStock: 30 }),
    held: theFuel,
    expected({ refused, upkeep_items }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual([upkeep_items[0].unit, upkeep_items[0].low_stock], ["can", 30]);
    },
  });

  situation("the warning of a supply is changed in two ways", {
    prepare: hasFuel,
    a: (phone, farm) => phone.editUpkeep(farm.fuel, { lowStock: 30 }),
    b: (phone, farm) => phone.editUpkeep(farm.fuel, { lowStock: null }),
    held: theFuel,
    expected({ first, refused, upkeep_items }) {
      assert.deepEqual(refused, refusedToTheSecond(first, "upkeep_items conflict"));
      assert.equal(upkeep_items[0].low_stock, first === "a" ? 30 : null);
    },
  });

  // Whatever happens to the supply, what was bought and used stays in the books.
  const bothNotesAreKept = (records) => assert.deepEqual(theNotes(records), ["the first of the fuel: purchase 100", "the purchase of B: purchase 40"]);

  situation("a supply is stopped while more of it is bought", {
    prepare: hasFuel,
    a: (phone, farm) => phone.stopUpkeep(farm.fuel),
    b: (phone, farm) => phone.notes("the purchase of B", farm.fuel, "purchase", 40),
    held: theFuel,
    async expected({ farm, refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.equal(records.upkeep_items[0].stopped_on, day);
      bothNotesAreKept(records);
      await bothShow(farm, farm.fuel, isLeft(140));
    },
  });

  situation("a supply is removed while more of it is bought", {
    prepare: hasFuel,
    a: (phone, farm) => phone.removeUpkeep(farm.fuel),
    b: (phone, farm) => phone.notes("the purchase of B", farm.fuel, "purchase", 40),
    held: theFuel,
    expected({ refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(alive(records.upkeep_items), []);
      bothNotesAreKept(records);
    },
  });

  situation("both stop the same supply", {
    prepare: hasFuel,
    a: (phone, farm) => phone.stopUpkeep(farm.fuel),
    b: (phone, farm) => phone.stopUpkeep(farm.fuel),
    held: theFuel,
    expected({ refused, upkeep_items }) {
      assert.deepEqual(refused, nothingRefused);
      assert.equal(upkeep_items[0].stopped_on, day);
    },
  });

  // Each has written it down, and the farm was cleaned once that day.
  situation("both say that the shelter was cleaned", {
    async prepare(farm) {
      await farm.a.looksAfter("the shelter", { kind: "cleaning", name: "Shelter A", everyDays: 7 });
      farm.shelter = farm.idOf("the shelter");
      await farm.share();
    },
    a: (phone, farm) => phone.marksDone("the cleaning of A", farm.shelter),
    b: (phone, farm) => phone.marksDone("the cleaning of B", farm.shelter),
    held: (farm) => theRow("upkeep_items", farm.shelter),
    async expected({ farm, refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(theNotes(records), ["the cleaning of A: done", "the cleaning of B: done"]);
      await bothShow(farm, farm.shelter, (entry) => entry.dueOn === "2026-12-22" && entry.lastDoneOn === day);
      for (const phone of farm.phones) assert.equal((await phone.showsDone()).length, 1);
    },
  });

  situation("both say that a tool was repaired", {
    prepare: hasATool,
    a: (phone, farm) => phone.marksDone("the repair of A", farm.pump, "repair"),
    b: (phone, farm) => phone.marksDone("the repair of B", farm.pump, "repair"),
    held: thePump,
    async expected({ farm, refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(theNotes(records), ["the problem: problem", "the repair of A: repair", "the repair of B: repair"]);
      await bothShow(farm, farm.pump, (entry) => entry.problem === null);
    },
  });

  // The second problem was noted after the repair: it counts, whichever phone syncs first.
  situation("a tool that was repaired breaks again", {
    prepare: hasATool,
    a: (phone, farm) => phone.marksDone("the repair of A", farm.pump, "repair"),
    b: (phone, farm) => sleep(5).then(() => phone.notes("the second problem", farm.pump, "problem")),
    held: thePump,
    async expected({ farm, refused }) {
      assert.deepEqual(refused, nothingRefused);
      await bothShow(farm, farm.pump, (entry) => entry.problem?.recordId === farm.idOf("the second problem"));
    },
  });
});

// --- The washing of the sheep ---------------------------------------------------------------------------------
describe("a list that is made a washing that comes back", () => {
  const washTwo = { title: "Wash two", kind: "cleaning", species: "sheep", dueOn: day, health: null, notes: null, plan: noPlan };
  situation("while one of its sheep is ticked", {
    prepare: (farm) => farm.checklist(washTwo),
    a: (phone) => phone.makesRegular(),
    b: (phone, farm) => phone.tick([farm.items[0]]),
    held: (farm) => theRow("farm_tasks", farm.task),
    anyOrder: true,
    async expected({ first, farm, refused, farm_tasks, farm_task_animals, sheep_washes }) {
      const isTicked = alive(farm_task_animals).filter((line) => line.done_at !== null);
      assert.deepEqual(
        isTicked.map(({ id, done_by: by }) => [id, by]),
        [["the ewe's line", "the worker"]],
      );
      const washes = alive(sheep_washes).map(({ sheep_id: sheep, item_id: of, done_by: by }) => [sheep, of !== null, by]);
      if (first === "a") {
        // The list is gone, and the wash counts for what it has become.
        assert.deepEqual([refused, alive(farm_tasks), washes], [nothingRefused, [], [["ewe", true, "the worker"]]]);
      } else {
        // What was begun stays a list, and the one who made it regular is asked.
        assert.deepEqual([refused, alive(farm_tasks).length, washes], [{ a: ["farm_tasks 23514"], b: [] }, 1, []]);
      }
    },
  });

  // Somebody else does the same in that moment (0037_made_regular_once.sql).
  const isOne = ({ farm_tasks, upkeep_items, upkeep_item_animals }, every, sheep) => {
    assert.deepEqual(alive(farm_tasks), []);
    assert.deepEqual(
      alive(upkeep_items).map((entry) => [entry.name, entry.every_days, entry.first_due_on]),
      [["Wash two", every, day]],
    );
    assert.deepEqual(
      alive(upkeep_item_animals)
        .map((pick) => pick.sheep_id)
        .sort(),
      sheep,
    );
  };
  situation("by both, in the same way", {
    prepare: (farm) => farm.checklist(washTwo),
    a: (phone) => phone.makesRegular(),
    b: (phone) => phone.makesRegular(),
    held: (farm) => theRow("farm_tasks", farm.task),
    anyOrder: true,
    async expected({ farm, refused, ...outcome }) {
      assert.deepEqual(refused, nothingRefused);
      isOne(outcome, 14, ["ewe", "lamb"]);
      const lines = (await theServerRemindsOf(farm)).filter(({ kind }) => kind === "washing" || kind === "task");
      assert.deepEqual(
        lines.map(({ kind, details }) => [kind, details.name]),
        [["washing", "Wash two"]],
        "one line, for everybody",
      );
    },
  });

  situation("by both, after other days", {
    prepare: (farm) => farm.checklist(washTwo),
    a: (phone) => phone.makesRegular(),
    b: (phone) => phone.makesRegular({ everyDays: 30 }),
    held: (farm) => theRow("farm_tasks", farm.task),
    anyOrder: true,
    expected({ first, refused, ...outcome }) {
      assert.deepEqual(refused, refusedToTheSecond(first, "upkeep_items madeTwice"));
      isOne(outcome, first === "a" ? 14 : 30, ["ewe", "lamb"]);
    },
  });

  // Here the phones do not work out one id: only the server keeps to one.
  situation("by both, for other sheep", {
    prepare: (farm) => farm.checklist(washTwo),
    a: (phone, farm) => phone.makesRegular({ picked: [farm.ewe] }),
    b: (phone, farm) => phone.makesRegular({ picked: [farm.lamb] }),
    held: (farm) => theRow("farm_tasks", farm.task),
    anyOrder: true,
    expected({ first, refused, ...outcome }) {
      // With the washing that was not taken, its sheep are not either.
      assert.deepEqual(refused, refusedToTheSecond(first, "upkeep_item_animals 23503", "upkeep_items madeTwice"));
      isOne(outcome, 14, [first === "a" ? "ewe" : "lamb"]);
    },
  });

  // Both have let the task go by then, and what they made of it is on its way: it needs the farm, which is held.
  situation("by both, for other sheep, once the task is gone for both", {
    prepare: (farm) => farm.checklist(washTwo),
    a: (phone, farm) => phone.makesRegular({ picked: [farm.ewe] }),
    b: (phone, farm) => phone.makesRegular({ picked: [farm.lamb] }),
    held: (farm) => theRow("farms", farm.id),
    anyOrder: true,
    expected({ first, refused, ...outcome }) {
      assert.deepEqual(refused, refusedToTheSecond(first, "upkeep_item_animals 23503", "upkeep_items madeTwice"));
      isOne(outcome, 14, [first === "a" ? "ewe" : "lamb"]);
    },
  });

  situation("by both, when each has washed one of them already", {
    prepare: (farm) => farm.checklist(washTwo),
    a: async (phone, farm) => {
      await phone.makesRegular();
      await phone.washes((await phone.showsCleaning()).regular[0].id, [farm.ewe]);
    },
    b: async (phone, farm) => {
      await phone.makesRegular();
      await phone.washes((await phone.showsCleaning()).regular[0].id, [farm.lamb]);
    },
    held: (farm) => theRow("farm_tasks", farm.task),
    anyOrder: true,
    async expected({ farm, refused, sheep_washes, ...outcome }) {
      assert.deepEqual(refused, nothingRefused);
      isOne(outcome, 14, ["ewe", "lamb"]);
      assert.deepEqual(
        alive(sheep_washes)
          .map((wash) => `${wash.sheep_id}: ${wash.done_by}`)
          .sort(),
        ["ewe: the owner", "lamb: the worker"],
      );
      for (const phone of farm.phones) {
        const [washing] = (await phone.showsCleaning()).regular;
        assert.deepEqual([washing.washed, washing.total, washing.time], [2, 2, day]);
      }
    },
  });
});

describe("a washing", () => {
  const everyTwoWeeks = { kind: "washing", name: "", species: "sheep", flockGroup: "all", everyDays: 14 };
  const flockOf = (farm) => [farm.ewe, farm.lamb, farm.ram, farm.ram2, farm.ram3];
  const hasAWashing = async (farm, values) => {
    await farm.a.looksAfter("the washing", { ...everyTwoWeeks, ...values });
    farm.washing = farm.idOf("the washing");
    await farm.share();
  };
  const theWashing = (farm) => theRow("upkeep_items", farm.washing);
  // What each phone says of it: "5 of 5, over", with the names of those who are washed.
  const bothSay = async (farm, expected) => {
    for (const phone of farm.phones) {
      const washing = await phone.showsWashing(farm.washing);
      const washed = washing.list.filter((animal) => animal.wash !== null).map((animal) => farm.names.get(animal.sheepId));
      assert.deepEqual({ time: washing.time, dueOn: washing.dueOn, washed, of: washing.total }, expected, `what phone ${phone.letter} shows`);
    }
  };
  const everyone = ["ewe", "lamb", "ram", "ram2", "ram3"];
  const isOver = { time: day, dueOn: "2026-12-29", washed: everyone, of: 5 };
  // Who the server says did it: each their own work, whatever came first.
  const signedBy = (rows) => rows.map(({ sheep_id, done_by }) => `${sheep_id}: ${done_by}`).sort();

  situation("each washes a part of the flock", {
    prepare: hasAWashing,
    a: (phone, farm) => phone.washes(farm.washing, [farm.ewe, farm.lamb]),
    b: (phone, farm) => phone.washes(farm.washing, [farm.ram, farm.ram2, farm.ram3]),
    held: theWashing,
    async expected({ farm, refused, sheep_washes, upkeep_records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(signedBy(alive(sheep_washes)), ["ewe: the owner", "lamb: the owner", "ram2: the worker", "ram3: the worker", "ram: the worker"]);
      assert.deepEqual(upkeep_records, [], "neither of them saw it end");
      await bothSay(farm, isOver);
      // Both write that down after a sync, on the same day: it was over once.
      for (const phone of farm.phones) assert.equal(await phone.closesWashings(), true);
      const after = await settle(farm);
      assert.deepEqual(
        alive(after.upkeep_records).map(({ kind, done_on, done_by }) => `${kind} ${done_on} ${done_by}`),
        [`done ${day} the owner`, `done ${day} the worker`],
      );
      await bothSay(farm, isOver);
      for (const phone of farm.phones) {
        assert.equal((await phone.showsWashing(farm.washing)).times.length, 1);
        assert.equal(await phone.closesWashings(), false, "nothing more to write");
      }
    },
  });

  situation("both wash the whole flock", {
    prepare: hasAWashing,
    a: (phone, farm) => phone.washes(farm.washing, flockOf(farm)),
    b: (phone, farm) => phone.washes(farm.washing, flockOf(farm)),
    held: theWashing,
    async expected({ farm, refused, sheep_washes }) {
      assert.deepEqual(refused, nothingRefused);
      assert.equal(alive(sheep_washes).length, 10, "what each of them noted is kept");
      await bothSay(farm, isOver);
      for (const phone of farm.phones) {
        assert.equal((await phone.showsWashing(farm.washing)).times.length, 1);
        assert.equal((await phone.showsWashes(farm.ewe)).washes.length, 1, "she was washed once that day");
      }
    },
  });

  situation("one ends it without a sheep that the other washes", {
    async prepare(farm) {
      await hasAWashing(farm);
      await farm.a.washes(farm.washing, [farm.ewe, farm.ram, farm.ram2, farm.ram3]);
      await farm.share();
    },
    a: (phone, farm) => phone.finishes(farm.washing),
    b: (phone, farm) => phone.washes(farm.washing, [farm.lamb]),
    held: theWashing,
    async expected({ farm, refused }) {
      assert.deepEqual(refused, nothingRefused);
      await bothSay(farm, isOver);
    },
  });

  situation("a tick is taken back while the last sheep is washed", {
    async prepare(farm) {
      await hasAWashing(farm);
      await farm.a.washes(farm.washing, [farm.ewe, farm.ram, farm.ram2, farm.ram3]);
      await farm.share();
    },
    // No row makes both wait: they have none in common.
    a: (phone, farm) => phone.unwashes(farm.washing, farm.ewe),
    b: (phone, farm) => phone.washes(farm.washing, [farm.lamb]),
    async expected({ farm, refused, sheep_washes }) {
      assert.deepEqual(refused, nothingRefused);
      assert.equal(alive(sheep_washes).length, 4);
      // The other one saw it end, with the ewe: it is over, and she is left out.
      await bothSay(farm, { time: day, dueOn: "2026-12-29", washed: ["lamb", "ram", "ram2", "ram3"], of: 5 });
    },
  });

  situation("a washing is given other days while a sheep is washed", {
    prepare: hasAWashing,
    a: (phone, farm) => phone.editUpkeep(farm.washing, { name: "Before the feast", everyDays: 30 }),
    b: (phone, farm) => phone.washes(farm.washing, [farm.ewe]),
    held: theWashing,
    async expected({ farm, refused, upkeep_items }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual([upkeep_items[0].name, upkeep_items[0].every_days, upkeep_items[0].flock_group], ["Before the feast", 30, "all"]);
      await bothSay(farm, { time: null, dueOn: day, washed: ["ewe"], of: 5 });
    },
  });

  // What was washed stays washed, whatever becomes of the washing.
  situation("a washing is removed while a sheep is washed", {
    prepare: hasAWashing,
    a: (phone, farm) => phone.removeUpkeep(farm.washing),
    b: (phone, farm) => phone.washes(farm.washing, [farm.ewe]),
    held: theWashing,
    async expected({ farm, refused, upkeep_items, sheep_washes }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(alive(upkeep_items), []);
      assert.equal(alive(sheep_washes).length, 1);
      for (const phone of farm.phones) assert.equal((await phone.showsWashes(farm.ewe)).last?.day, day);
    },
  });

  situation("a sheep is sold while she is washed", {
    prepare: hasAWashing,
    a: (phone, farm) => phone.leaves(farm.ewe, "sold", day),
    b: (phone, farm) => phone.washes(farm.washing, flockOf(farm)),
    held: (farm) => theRow("sheep", farm.ewe),
    async expected({ farm, refused, sheep }) {
      assert.deepEqual(refused, nothingRefused);
      assert.equal(named(sheep, "ewe").status, "sold");
      await bothSay(farm, isOver);
    },
  });

  situation("both pick a sheep for a washing, one of them the same", {
    async prepare(farm) {
      await farm.a.looksAfter("the washing", {
        ...everyTwoWeeks,
        flockGroup: "picked",
        picks: [{ id: farm.newId("the first pick"), sheepId: farm.ewe }],
      });
      farm.washing = farm.idOf("the washing");
      await farm.share();
    },
    a: (phone, farm) => phone.picks(farm.washing, [farm.ram]),
    b: (phone, farm) => phone.picks(farm.washing, [farm.ram, farm.lamb], [farm.ewe]),
    held: theWashing,
    async expected({ farm, refused }) {
      assert.deepEqual(refused, nothingRefused);
      await bothSay(farm, { time: null, dueOn: day, washed: [], of: 2 });
      for (const phone of farm.phones) {
        assert.deepEqual(
          (await phone.showsWashing(farm.washing)).list.map((animal) => farm.names.get(animal.sheepId)),
          ["lamb", "ram"],
        );
      }
    },
  });

  const hasAWash = async (farm) => {
    await farm.a.washesOne(farm.ewe);
    farm.wash = farm.idOf("wash 1 of A");
    await farm.share();
  };

  situation("the day of a wash is corrected in two ways", {
    prepare: hasAWash,
    a: (phone, farm) => phone.editWash(farm.wash, { day: "2026-12-13" }),
    b: (phone, farm) => phone.editWash(farm.wash, { day: "2026-12-12" }),
    held: (farm) => theRow("sheep_washes", farm.wash),
    expected({ first, refused, sheep_washes }) {
      assert.deepEqual(refused, refusedToTheSecond(first, "sheep_washes conflict"));
      assert.deepEqual([sheep_washes[0].washed_on, sheep_washes[0].done_by], [first === "a" ? "2026-12-13" : "2026-12-12", "the owner"]);
    },
  });

  situation("a wash is corrected and removed", {
    prepare: hasAWash,
    a: (phone, farm) => phone.editWash(farm.wash, { notes: "With soap" }),
    b: (phone, farm) => phone.removesWash(farm.wash),
    held: (farm) => theRow("sheep_washes", farm.wash),
    async expected({ farm, refused, sheep_washes }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(alive(sheep_washes), []);
      for (const phone of farm.phones) assert.equal((await phone.showsWashes(farm.ewe)).last, null);
    },
  });
});

// --- Who did it --------------------------------------------------------------------------------------------
describe("who did it", () => {
  situation("both tick the same animal of a list, and one line has one name", {
    prepare: (farm) => farm.checklist({ title: "Wash the sick ones", dueOn: day, species: "sheep", notes: null, kind: "cleaning", health: null }),
    a: (phone, farm) => phone.tick([farm.items[0]]),
    b: (phone, farm) => phone.tick(farm.items),
    held: (farm) => theRow("farm_task_animals", farm.items[0]),
    anyOrder: true,
    expected({ first, refused, farm_task_animals, farm_tasks }) {
      assert.deepEqual(refused, nothingRefused);
      assert.equal(named(farm_task_animals, "the ewe's line").done_by, first === "a" ? "the owner" : "the worker");
      assert.equal(named(farm_task_animals, "the lamb's line").done_by, "the worker");
      assert.notEqual(named(farm_tasks, "the task").completed_at, null);
    },
  });
});

// --- Checklists and care ---------------------------------------------------------------------------------
// A treatment planned for the animals of a checklist.
const treatment = (withdrawalUntil, nextDueOn = null, title = "Care", kind = "treatment") => ({
  title: "Care",
  dueOn: day,
  species: "sheep",
  notes: null,
  kind: "health",
  health: { kind, title, withdrawalUntil, nextDueOn },
});
const short = "2026-12-22";
const long = "2027-01-05";
// The care that counts, with what is still asked about it.
const caresOf = ({ sheep_health_records }) =>
  alive(sheep_health_records).map(({ id, sheep_id, kind, title, recorded_on, next_due_on, withdrawal_until, plan_review }) => {
    const { id: theQuestion, ...question } = JSON.parse(plan_review ?? "{}");
    return {
      id,
      of: sheep_id,
      care: `${kind} ${title}`,
      on: recorded_on,
      due: next_due_on,
      until: withdrawal_until,
      question: theQuestion ? question : null,
    };
  });
// The care that each line of the checklist holds, and whether all is done.
const listOfTask = ({ farm_task_animals, farm_tasks }) => {
  const careOf = (name) => {
    const line = named(farm_task_animals, name);
    assert.equal(line.done_at !== null, line.health_record_id !== null, "a line is done with its care");
    return line.health_record_id;
  };
  return { ewe: careOf("the ewe's line"), lamb: careOf("the lamb's line"), isDone: named(farm_tasks, "the task").completed_at !== null };
};
const aCare = (id, change) => ({ id, of: "ewe", care: "treatment Care", on: day, due: null, until: long, question: null, ...change });
const letterOf = { a: "A", b: "B" };
// What is asked when the care was reported for a task that plans none.
const noCareIsPlanned = {
  wasKind: "treatment",
  nowKind: null,
  wasTitle: "Care",
  nowTitle: null,
  wasDue: null,
  nowDue: null,
  wasUntil: long,
  nowUntil: null,
};

describe("a checklist", () => {
  // The first phone changes the plan, the second ticks under the plan of before.
  // Who ticked first followed the plan as it was. After the change the care is
  // kept as it was given, and the difference is put to the farmer.
  const changedWhileTicked =
    (given, change) =>
    ({ first, refused, ...records }) => {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(caresOf(records), [first === "a" ? { ...given, ...change } : given]);
      assert.equal(listOfTask(records).ewe, given.id);
    };

  situation("both tick the same animal", {
    prepare: (farm) => farm.checklist(treatment(long)),
    a: (phone, farm) => phone.tick([farm.items[0]]),
    b: (phone, farm) => phone.tick([farm.items[0]]),
    held: (farm) => theRow("sheep", farm.ewe),
    expected({ first, refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      const event = `event 1 of ${letterOf[first]}`;
      assert.deepEqual(caresOf(records), [aCare(event)]);
      assert.deepEqual(listOfTask(records), { ewe: event, lamb: null, isDone: false });
    },
  });

  situation("each ticks another animal, and that was all of them", {
    prepare: (farm) => farm.checklist(treatment(long)),
    a: (phone, farm) => phone.tick([farm.items[0]]),
    b: (phone, farm) => phone.tick([farm.items[1]]),
    held: (farm) => theRow("farm_tasks", farm.task),
    expected({ refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(caresOf(records), [aCare("event 1 of A"), aCare("event 1 of B", { of: "lamb" })]);
      assert.deepEqual(listOfTask(records), { ewe: "event 1 of A", lamb: "event 1 of B", isDone: true });
    },
  });

  situation("both tick every animal, from the two ends", {
    prepare: (farm) => farm.checklist(treatment(long)),
    a: (phone, farm) => phone.tick([farm.items[0], farm.items[1]]),
    b: (phone, farm) => phone.tick([farm.items[1], farm.items[0]]),
    held: (farm) => theRow("farm_tasks", farm.task),
    expected({ first, refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      const [ofTheEwe, ofTheLamb] = first === "a" ? ["event 1 of A", "event 2 of A"] : ["event 2 of B", "event 1 of B"];
      assert.deepEqual(
        caresOf(records).sort((one) => (one.of === "ewe" ? -1 : 1)),
        [aCare(ofTheEwe), aCare(ofTheLamb, { of: "lamb" })],
      );
      assert.deepEqual(listOfTask(records), { ewe: ofTheEwe, lamb: ofTheLamb, isDone: true });
    },
  });

  situation("an animal is ticked and sold", {
    prepare: (farm) => farm.checklist(treatment(long)),
    a: (phone, farm) => phone.leaves(farm.ewe, "sold", day, 60000),
    b: (phone, farm) => phone.tick([farm.items[0]]),
    held: (farm) => theRow("sheep", farm.ewe),
    expected({ first, refused, sheep, sheep_prices, ...records }) {
      // An animal that has left the flock gets no care any more; one that got it before keeps it.
      assert.deepEqual(refused, first === "a" ? { a: [], b: ["farm_task_animals 23514", "sheep_health_records 23514"] } : nothingRefused);
      assert.equal(named(sheep, "ewe").status, "sold");
      assert.deepEqual(
        sheep_prices.map((price) => price.sale_price),
        [60000],
      );
      assert.deepEqual(caresOf(records), first === "a" ? [] : [aCare("event 1 of B")]);
      assert.equal(listOfTask(records).ewe, first === "a" ? null : "event 1 of B");
    },
  });

  situation("one of the last two animals is ticked, the other dies", {
    prepare: (farm) => farm.checklist(treatment(long)),
    a: (phone, farm) => phone.leaves(farm.lamb, "dead", day),
    b: (phone, farm) => phone.tick([farm.items[0]]),
    held: (farm) => theRow("farm_tasks", farm.task),
    expected({ refused, sheep, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.equal(named(sheep, "lamb").status, "dead");
      assert.deepEqual(caresOf(records), [aCare("event 1 of B")]);
      assert.deepEqual(listOfTask(records), { ewe: "event 1 of B", lamb: null, isDone: true });
    },
  });

  situation("a new checklist names an animal that is being sold", {
    a: (phone, farm) =>
      phone.plan("the new task", { title: "Hooves", kind: "general", species: "sheep", dueOn: day, health: null, notes: null }, [
        { id: farm.newId("the line"), sheepId: farm.ewe },
      ]),
    b: (phone, farm) => phone.leaves(farm.ewe, "sold", day),
    held: (farm) => theRow("sheep", farm.ewe),
    anyOrder: true,
    // Nothing is left to do on it, and nothing was done.
    expected({ refused, sheep, farm_tasks, farm_task_animals }) {
      assert.deepEqual(refused, nothingRefused);
      assert.equal(named(sheep, "ewe").status, "sold");
      assert.equal(named(farm_task_animals, "the line").done_at, null);
      assert.notEqual(named(farm_tasks, "the new task").completed_at, null);
    },
  });

  situation("the withdrawal of the plan is made longer while an animal is ticked", {
    prepare: (farm) => farm.checklist(treatment(short)),
    a: (phone) => phone.editTask(treatment(long)),
    b: (phone, farm) => phone.tick([farm.items[0]]),
    held: (farm) => theRow("farm_tasks", farm.task),
    expected: changedWhileTicked(aCare("event 1 of B", { until: short }), {
      until: long,
      question: { wasDue: null, nowDue: null, wasUntil: short, nowUntil: long },
    }),
  });

  situation("the product of the plan is changed while an animal is ticked", {
    prepare: (farm) => farm.checklist(treatment(short)),
    a: (phone) => phone.editTask(treatment(short, null, "Other product")),
    b: (phone, farm) => phone.tick([farm.items[0]]),
    held: (farm) => theRow("farm_tasks", farm.task),
    expected: changedWhileTicked(aCare("event 1 of B", { until: short }), {
      question: {
        wasKind: "treatment",
        nowKind: "treatment",
        wasTitle: "Care",
        nowTitle: "Other product",
        wasDue: null,
        nowDue: null,
        wasUntil: short,
        nowUntil: short,
      },
    }),
  });

  situation("the care is taken off the task while an animal is ticked", {
    prepare: (farm) => farm.checklist(treatment(long)),
    a: (phone) => phone.editTask({ kind: "general", health: null }),
    b: (phone, farm) => phone.tick([farm.items[0]]),
    held: (farm) => theRow("farm_tasks", farm.task),
    expected: changedWhileTicked(aCare("event 1 of B"), { question: noCareIsPlanned }),
  });

  situation("the task is removed while an animal is ticked", {
    prepare: (farm) => farm.checklist(treatment(long)),
    a: (phone) => phone.removeTask(),
    b: (phone, farm) => phone.tick([farm.items[0]]),
    held: (farm) => theRow("farm_tasks", farm.task),
    expected: changedWhileTicked(aCare("event 1 of B"), { question: noCareIsPlanned }),
  });
});

describe("two reports of the same care", () => {
  // The second phone still has the plan of before when both tick.
  const under = (before, now) => async (farm) => {
    await farm.checklist(before);
    await farm.a.editTask(now);
    assert.deepEqual(await farm.a.sync(), fine);
  };
  const both = {
    a: (phone, farm) => phone.tick([farm.items[0]]),
    b: (phone, farm) => phone.tick([farm.items[0]]),
    held: (farm) => theRow("sheep", farm.ewe),
  };
  // One care for the animal, and what the two said of it put to the farmer.
  const oneCare =
    (whatIsKept) =>
    ({ first, refused, ...records }) => {
      assert.deepEqual(refused, nothingRefused);
      const care = whatIsKept(first);
      assert.deepEqual(caresOf(records), [care]);
      assert.equal(listOfTask(records).ewe, care.id);
    };

  situation("under other dates", {
    prepare: under(treatment(long, "2027-01-12"), treatment(short, "2026-12-28")),
    ...both,
    expected: oneCare((first) =>
      aCare(`event 1 of ${letterOf[first]}`, {
        due: "2026-12-28",
        until: long,
        question: { wasDue: "2027-01-12", nowDue: "2026-12-28", wasUntil: long, nowUntil: short },
      }),
    ),
  });

  situation("of another product", {
    prepare: under(treatment(long), treatment(long, null, "Other product")),
    ...both,
    expected: oneCare((first) =>
      aCare(`event 1 of ${letterOf[first]}`, {
        care: first === "a" ? "treatment Other product" : "treatment Care",
        question: { ...noCareIsPlanned, nowKind: "treatment", nowTitle: "Other product", nowUntil: long },
      }),
    ),
  });

  situation("one of them under a task that plans no care any more", {
    prepare: under(treatment(long), { kind: "general", health: null }),
    ...both,
    expected: oneCare(() => aCare("event 1 of B", { question: noCareIsPlanned })),
  });

  situation("on two days", {
    prepare: (farm) => farm.checklist(treatment(long)),
    ...both,
    a: (phone, farm) => phone.tick([farm.items[0]], "2026-12-18"),
    b: (phone, farm) => phone.tick([farm.items[0]], "2026-12-19"),
    expected: oneCare((first) => {
      const [kept, other] = first === "a" ? ["2026-12-18", "2026-12-19"] : ["2026-12-19", "2026-12-18"];
      return aCare(`event 1 of ${letterOf[first]}`, {
        on: kept,
        question: { wasDay: other, nowDay: kept, wasDue: null, nowDue: null, wasUntil: long, nowUntil: long },
      });
    }),
  });

  // The second person was told another date and typed it on the animal's card
  // before the tick was ever sent.
  situation("one of them with a date of its own", {
    prepare: (farm) => farm.checklist(treatment(short)),
    ...both,
    async b(phone, farm) {
      await phone.tick([farm.items[0]]);
      await phone.editCare(farm.idOf("event 1 of B"), { withdrawalUntil: long });
    },
    expected: oneCare((first) =>
      aCare(`event 1 of ${letterOf[first]}`, {
        until: long,
        question: {
          wasDue: null,
          nowDue: null,
          wasUntil: first === "a" ? long : short,
          nowUntil: first === "a" ? short : long,
        },
      }),
    ),
  });
});

describe("the answer to a question about a care", () => {
  // Two reports under other dates: both phones show the question.
  const asked = async (farm) => {
    await farm.checklist(treatment(long, "2027-01-12"));
    await farm.a.editTask(treatment(short, "2026-12-28"));
    assert.deepEqual(await farm.a.sync(), fine);
    await farm.a.tick([farm.items[0]]);
    await farm.b.tick([farm.items[0]]);
    await farm.share();
    farm.event = farm.idOf("event 1 of A");
  };
  const theEvent = (farm) => theRow("sheep_health_records", farm.event);

  // Neither pair is made of halves of the two, and neither is lost.
  const [oneAnswer, otherAnswer] = [
    { nextDueOn: "2026-12-28", withdrawalUntil: short },
    { nextDueOn: "2027-01-12", withdrawalUntil: long },
  ];
  situation("two answers", {
    prepare: asked,
    a: (phone, farm) => phone.answer(farm.event, oneAnswer),
    b: (phone, farm) => phone.answer(farm.event, otherAnswer),
    held: theEvent,
    expected({ first, refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      const [before, now] = first === "a" ? [oneAnswer, otherAnswer] : [otherAnswer, oneAnswer];
      const question = {
        choices: true,
        wasDue: before.nextDueOn,
        nowDue: now.nextDueOn,
        wasUntil: before.withdrawalUntil,
        nowUntil: now.withdrawalUntil,
      };
      assert.deepEqual(caresOf(records), [aCare("event 1 of A", { due: "2026-12-28", until: long, question })]);
    },
  });

  situation("twice the same answer", {
    prepare: asked,
    a: (phone, farm) => phone.answer(farm.event, otherAnswer),
    b: (phone, farm) => phone.answer(farm.event, otherAnswer),
    held: theEvent,
    expected({ refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(caresOf(records), [aCare("event 1 of A", { due: "2027-01-12", until: long })]);
    },
  });

  // The one who writes the note has heard of the care, not yet of the second
  // report: a third phone, of the worker too, still had the plan of before.
  situation("an answer and a note", {
    farm: { twoPhonesOfTheOwner: true },
    async prepare(farm) {
      await farm.checklist(treatment(long, "2027-01-12"));
      const third = await openTheirPhone(farm, "C", farm.worker);
      assert.deepEqual(await third.sync(), fine);
      await farm.a.editTask(treatment(short, "2026-12-28"));
      await farm.a.tick([farm.items[0]]);
      await farm.share();
      await third.tick([farm.items[0]]);
      assert.deepEqual(await third.sync(), fine);
      assert.deepEqual(await farm.a.sync(), fine);
      farm.event = farm.idOf("event 1 of A");
    },
    a: (phone, farm) => phone.answer(farm.event, otherAnswer),
    b: (phone, farm) => phone.editCare(farm.event, { notes: "Left leg" }),
    held: theEvent,
    expected({ refused, sheep_health_records, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(caresOf({ sheep_health_records, ...records }), [aCare("event 1 of A", { due: "2027-01-12", until: long })]);
      assert.equal(named(sheep_health_records, "event 1 of A").notes, "Left leg");
    },
  });
});

describe("a care taken away", () => {
  const recorded = async (farm) => {
    await farm.a.care("the event", farm.ewe, { withdrawalUntil: short });
    await farm.share();
    farm.event = farm.idOf("the event");
  };
  situation("while its withdrawal is made longer", {
    prepare: recorded,
    a: (phone, farm) => phone.removeCare(farm.event),
    b: (phone, farm) => phone.editCare(farm.event, { withdrawalUntil: long }),
    held: (farm) => theRow("sheep_health_records", farm.event),
    expected({ first, refused, ...records }) {
      assert.deepEqual(refused, refusedToTheSecond(first, "sheep_health_records conflict"));
      assert.deepEqual(caresOf(records), first === "a" ? [] : [aCare("the event")]);
    },
  });

  situation("with its tick undone, while its withdrawal is made longer", {
    prepare: async (farm) => {
      await farm.checklist(treatment(short));
      await farm.a.tick([farm.items[0]]);
      await farm.share();
      farm.event = farm.idOf("event 1 of A");
    },
    a: (phone, farm) => phone.untick(farm.items[0]),
    b: (phone, farm) => phone.editCare(farm.event, { withdrawalUntil: long }),
    held: (farm) => theRow("sheep_health_records", farm.event),
    expected({ first, refused, ...records }) {
      assert.deepEqual(
        refused,
        first === "a" ? { a: [], b: ["sheep_health_records conflict"] } : { a: ["farm_task_animals careReported", "sheep_health_records careReported"], b: [] },
      );
      assert.deepEqual(caresOf(records), first === "a" ? [] : [aCare("event 1 of A")]);
      assert.equal(listOfTask(records).ewe, first === "a" ? null : "event 1 of A");
    },
  });

  // The second person has not heard of the first tick, and gave the same care.
  // Whoever undoes a tick undoes what that phone showed, not a report heard since.
  situation("with its tick undone, while someone else reports the same care", {
    prepare: async (farm) => {
      await farm.checklist(treatment(long));
      await farm.a.tick([farm.items[0]]);
      assert.deepEqual(await farm.a.sync(), fine);
    },
    a: (phone, farm) => phone.untick(farm.items[0]),
    b: (phone, farm) => phone.tick([farm.items[0]]),
    held: (farm) => theRow("sheep", farm.ewe),
    expected({ first, refused, ...records }) {
      assert.deepEqual(
        refused,
        first === "a"
          ? { a: [], b: ["farm_task_animals 23514", "sheep_health_records 23514"] }
          : { a: ["farm_task_animals careReported", "sheep_health_records careReported"], b: [] },
      );
      assert.deepEqual(caresOf(records), first === "a" ? [] : [aCare("event 1 of A")]);
      assert.equal(listOfTask(records).ewe, first === "a" ? null : "event 1 of A");
    },
  });

  // A row carries the moment its request began. The second report began before
  // the first tick and was written after it: the line is then older than the
  // version it replaced, and the undo still knows nothing of the report.
  test("with its tick undone, after a report that had begun before that tick", async () => {
    const farm = await newFarm({});
    await farm.checklist(treatment(long));
    await farm.b.tick([farm.items[0]]);
    const offline = { ok: false, error: "offline" };
    let report;
    const sendChange = async ({ check }) => {
      report = JSON.stringify(checkPayload(check));
      return offline;
    };
    await syncAccount(farm.b.db, { sendChange, fetchPage: async () => offline }, farm.worker);
    const slowRequest = openSession();
    try {
      await slowRequest.exec("begin");
      await slowRequest.exec("set local role authenticated");
      await slowRequest.exec(`set local request.jwt.claims = '${JSON.stringify({ sub: farm.worker, role: "authenticated" })}'`);
      await farm.a.tick([farm.items[0]]);
      assert.deepEqual(await farm.a.sync(), fine);
      const versionOfTheLine = async () =>
        (await server.query(`select updated_at from public.farm_task_animals where id = '${farm.items[0]}'`)).rows[0].updated_at;
      const ofTheTick = await versionOfTheLine();
      await slowRequest.exec(`select public.apply_task_check('${report}')`);
      await slowRequest.exec("commit");
      assert.ok(Date.parse(await versionOfTheLine()) < Date.parse(ofTheTick), "the line has an older version than before");
    } finally {
      await slowRequest.close();
    }
    await farm.a.untick(farm.items[0]);
    const outcome = await settle(farm);
    assert.deepEqual(refusedIn(outcome), { a: ["farm_task_animals careReported", "sheep_health_records careReported"], b: [] });
    assert.deepEqual(caresOf(outcome), [aCare("event 1 of A")]);
    assert.equal(listOfTask(outcome).ewe, "event 1 of A");
  });

  // The task is gone, so its event is an ordinary one and can be removed on
  // the animal's card. The second phone does not know, and reports the same care.
  situation("while someone else reports the same care for a task that is gone", {
    prepare: async (farm) => {
      await farm.checklist(treatment(long));
      await farm.a.tick([farm.items[0]]);
      assert.deepEqual(await farm.a.sync(), fine);
      await farm.a.removeTask();
      assert.deepEqual(await farm.a.sync(), fine);
      farm.event = farm.idOf("event 1 of A");
    },
    a: (phone, farm) => phone.removeCare(farm.event),
    b: (phone, farm) => phone.tick([farm.items[0]]),
    held: (farm) => theRow("sheep_health_records", farm.event),
    // What the second person reported counts, whichever came first.
    expected({ first, refused, ...records }) {
      assert.deepEqual(refused, first === "a" ? nothingRefused : { a: ["sheep_health_records careReported"], b: [] });
      assert.deepEqual(caresOf(records), [first === "a" ? aCare("event 1 of B", { question: noCareIsPlanned }) : aCare("event 1 of A")]);
    },
  });
});

// --- An older version of the app ----------------------------------------------------------------------------
// It sends a tick as two rows, the care first and the line of the checklist
// after it, and nothing says that they belong together.
describe("an older version of the app", () => {
  const sentTheCare = async (farm) => {
    await farm.checklist(treatment(long));
    farm.event = farm.newId("event of the old app");
    const care = { id: farm.event, farm_id: farm.id, sheep_id: farm.ewe, kind: "treatment", title: "Care", recorded_on: day, withdrawal_until: long };
    await asked(farm.worker, (api) => api.from("sheep_health_records").insert(care).select("id"));
    [farm.line] = await asked(farm.worker, (api) => api.from("farm_task_animals").select("updated_at").eq("id", farm.items[0]));
  };
  // It sends the line again when the server gave its request up, and leaves it
  // when it is refused or when the line has changed since.
  const sendsTheLine = (farm) => async () => {
    for (;;) {
      const { error } = await server.as(farm.worker, (api) =>
        api
          .from("farm_task_animals")
          .update({ done_at: new Date().toISOString(), health_record_id: farm.event })
          .match({ id: farm.items[0], updated_at: farm.line.updated_at })
          .select("id"),
      );
      if (error?.code === "40P01") continue;
      if (error) assert.equal(error.code, "23514", error.message);
      return fine;
    }
  };

  situation("ticks an animal while its care is removed", {
    prepare: async (farm) => {
      await sentTheCare(farm);
      await farm.share();
    },
    a: (phone, farm) => phone.removeCare(farm.event),
    b: (phone, farm) => sendsTheLine(farm),
    held: (farm) => theRow("sheep_health_records", farm.event),
    anyOrder: true,
    // A line is never done with a care that is gone.
    expected({ first, refused, ...records }) {
      assert.deepEqual(refused, first === "a" ? nothingRefused : { a: ["sheep_health_records 23514"], b: [] });
      assert.deepEqual(caresOf(records), first === "a" ? [] : [aCare("event of the old app")]);
      assert.equal(listOfTask(records).ewe, first === "a" ? null : "event of the old app");
    },
  });

  situation("ticks an animal while someone else ticks it", {
    prepare: sentTheCare,
    a: (phone, farm) => phone.tick([farm.items[0]]),
    b: (phone, farm) => sendsTheLine(farm),
    held: (farm) => theRow("sheep", farm.ewe),
    anyOrder: true,
    // The line holds the care of whoever came first. When that is the new app,
    // the care the old one sent ahead stays on the animal's card as one of its
    // own: nobody can tell that it is the same.
    expected({ first, refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      const ofTheOldApp = aCare("event of the old app");
      assert.deepEqual(caresOf(records), first === "a" ? [aCare("event 1 of A"), ofTheOldApp] : [ofTheOldApp]);
      assert.equal(listOfTask(records).ewe, first === "a" ? "event 1 of A" : "event of the old app");
    },
  });
});

// --- A bad connection -------------------------------------------------------------------------------------------
// A phone waits a while for an answer, then gives up. Its request can still be
// at work on the server when the phone comes back with the next one.
describe("a bad connection", () => {
  const offline = { ok: false, error: "offline" };
  // Sends the first change that waits on this phone, which hears nothing of it.
  // Gives what the server answered, once it has.
  async function sendsUnheard(phone) {
    const { sendChange } = server.requestsOf(phone.user);
    let answer;
    const requests = {
      async sendChange(change) {
        answer = sendChange(change);
        return offline;
      },
      fetchPage: async () => offline,
    };
    assert.deepEqual(await syncAccount(phone.db, requests, phone.user), offline);
    return answer;
  }

  // `act` is sent and not heard. While that request is at work the phone sends
  // the same again, or what the person made of it in the meantime (`then`). It
  // must end as if the first had been heard, with nothing asked and nothing
  // refused: with the same rows, or at least (`sameRows`) with the same meaning.
  function requestsMeet(name, { farm: settings = {}, prepare, act, then, held, sameRows = true, expected }) {
    test(name, async () => {
      const played = async (send) => {
        const farm = await newFarm(settings);
        await prepare?.(farm);
        await act(farm.a, farm);
        await send(farm);
        const outcome = await settle(farm);
        if (process.env.SHOW) show(name, "a", outcome, refusedIn(outcome));
        assert.deepEqual(refusedIn(outcome), nothingRefused);
        return outcome;
      };
      const heard = await played(async (farm) => {
        assert.deepEqual(await farm.a.sync(), fine);
        await then?.(farm.a, farm);
      });
      expected(heard);
      const unheard = await played(async (farm) => {
        const [first, second] = await holding(held(farm), [
          () => sendsUnheard(farm.a),
          async () => {
            await then?.(farm.a, farm);
            return farm.a.sync();
          },
        ]);
        assert.equal(first.ok, true, "the first request did its work");
        assert.deepEqual(second, fine);
      });
      if (sameRows) assert.deepEqual(unheard, heard);
      else expected(unheard);
    });
  }

  const theFarm = (farm) => theRow("farms", farm.id);
  const theEwe = (farm) => theRow("sheep", farm.ewe);
  const twoPhonesOfTheOwner = { twoPhonesOfTheOwner: true };
  const taggedNew = ({ sheep }) => sheep.filter((animal) => animal.tag_number === "SN-55").map(({ id, name }) => ({ id, name }));

  requestsMeet("a new animal", {
    act: (phone) => phone.enter("animal of A", "SN-55"),
    held: theFarm,
    expected: (records) => assert.deepEqual(taggedNew(records), [{ id: "animal of A", name: null }]),
  });
  requestsMeet("a new animal that is given a name in the meantime", {
    act: (phone) => phone.enter("animal of A", "SN-55"),
    then: (phone, farm) => phone.edit(farm.idOf("animal of A"), { name: "Awa" }),
    held: theFarm,
    expected: (records) => assert.deepEqual(taggedNew(records), [{ id: "animal of A", name: "Awa" }]),
  });

  const theWeightIs = (kilograms) => (records) =>
    assert.deepEqual(
      records.sheep_weight_records.map((weight) => weight.weight_kg),
      [kilograms],
    );
  requestsMeet("a weight", { act: (phone, farm) => phone.weigh(farm.ewe, 42), held: theEwe, expected: theWeightIs(42) });
  requestsMeet("a weight that is corrected in the meantime", {
    act: (phone, farm) => phone.weigh(farm.ewe, 42),
    then: (phone, farm) => phone.editWeight(farm.ewe, 43),
    held: theEwe,
    expected: theWeightIs(43),
  });

  const theSaleIs = (status, price) => (records) => {
    assert.equal(named(records.sheep, "ewe").status, status);
    assert.equal(alive(records.sheep_prices).find((row) => row.sale_price !== null)?.sale_price ?? null, price);
  };
  const sells = (price) => (phone, farm) => phone.leaves(farm.ewe, "sold", day, price);
  const isSold = async (farm) => {
    await sells()(farm.a, farm);
    await farm.share();
  };
  requestsMeet("a sale", { farm: twoPhonesOfTheOwner, act: sells(45000), held: theEwe, expected: theSaleIs("sold", 45000) });
  // The price had not been sent yet. A row without a price stands for it, where
  // the other farm keeps the price of a sale that is over.
  requestsMeet("a sale that is taken back in the meantime", {
    farm: twoPhonesOfTheOwner,
    act: sells(45000),
    then: (phone, farm) => phone.comesBack(farm.ewe),
    held: theEwe,
    sameRows: false,
    expected: theSaleIs("alive", null),
  });
  requestsMeet("the price of a sale", {
    farm: twoPhonesOfTheOwner,
    prepare: isSold,
    act: sells(45000),
    held: theEwe,
    expected: theSaleIs("sold", 45000),
  });
  requestsMeet("the price of a sale that is corrected in the meantime", {
    farm: twoPhonesOfTheOwner,
    prepare: isSold,
    act: sells(45000),
    then: sells(50000),
    held: theEwe,
    expected: theSaleIs("sold", 50000),
  });

  requestsMeet("a purchase of feed", {
    farm: twoPhonesOfTheOwner,
    async prepare(farm) {
      await farm.a.stocks("the hay");
      await farm.share();
    },
    act: (phone, farm) => phone.buys("the purchase", farm.idOf("the hay"), 100, 9000),
    held: (farm) => theRow("feed_items", farm.idOf("the hay")),
    expected({ feed_movements, feed_purchase_costs }) {
      assert.deepEqual([feed_movements.map((movement) => movement.quantity), feed_purchase_costs.map((cost) => cost.total_cost)], [[100], [9000]]);
    },
  });

  // The money: spent once, and received once.
  const theMoneyIs =
    (...amounts) =>
    ({ finance_entries }) =>
      assert.deepEqual(
        finance_entries.map((entry) => entry.amount),
        amounts,
      );
  const types = (phone) => phone.types("the entry");
  requestsMeet("an expense", { farm: twoPhonesOfTheOwner, act: types, held: theFarm, expected: theMoneyIs(12500) });
  requestsMeet("an expense that is corrected in the meantime", {
    farm: twoPhonesOfTheOwner,
    act: types,
    then: (phone, farm) => phone.editEntry(farm.idOf("the entry"), { amount: 9000 }),
    held: theFarm,
    expected: theMoneyIs(9000),
  });
  requestsMeet("a treatment with what it cost", {
    farm: twoPhonesOfTheOwner,
    act: (phone, farm) => phone.care("the care", farm.ewe, { cost: { amount: 1500 } }),
    held: theEwe,
    expected(records) {
      assert.equal(records.sheep_health_records.length, 1);
      theMoneyIs(1500)(records);
    },
  });
  requestsMeet("a sale in part, of which more is paid in the meantime", {
    farm: twoPhonesOfTheOwner,
    act: (phone, farm) => phone.leaves(farm.ewe, "sold", day, 80000, { received: 50000, buyer: "Ousmane" }),
    then: (phone, farm) => phone.pays("the payment", farm.ewe, 10000),
    held: theEwe,
    expected(records) {
      theSaleIs("sold", 80000)(records);
      theMoneyIs(10000)(records);
    },
  });
  requestsMeet("a payment that is corrected in the meantime", {
    farm: twoPhonesOfTheOwner,
    async prepare(farm) {
      await farm.a.leaves(farm.ewe, "sold", day, 80000, { received: 50000, buyer: "Ousmane" });
      await farm.share();
    },
    act: (phone, farm) => phone.pays("the payment", farm.ewe, 10000),
    then: (phone, farm) => phone.editPayment(farm.idOf("the payment"), { amount: 20000 }),
    held: theEwe,
    expected: theMoneyIs(20000),
  });

  // Bought once, whatever the phone has to send again.
  const diesel = { kind: "supply", name: "Diesel", unit: "L", lowStock: 20 };
  const hasFuel = async (farm) => {
    await farm.a.looksAfter("the fuel", diesel);
    await farm.share();
  };
  const theFuel = (farm) => theRow("upkeep_items", farm.idOf("the fuel"));
  const buysFuel = (phone, farm) => phone.notes("the purchase", farm.idOf("the fuel"), "purchase", 100);
  const isBoughtOnce =
    (quantity) =>
    ({ upkeep_items, upkeep_records }) => {
      assert.deepEqual([upkeep_items.map((item) => item.name), upkeep_records.map((record) => record.quantity)], [["Diesel"], [quantity]]);
    };
  requestsMeet("a new supply with its first purchase", {
    act: (phone) => phone.looksAfter("the fuel", diesel, 100),
    held: theFarm,
    expected: isBoughtOnce(100),
  });
  requestsMeet("a purchase of fuel", { prepare: hasFuel, act: buysFuel, held: theFuel, expected: isBoughtOnce(100) });
  requestsMeet("a first count of fuel", {
    prepare: hasFuel,
    act: (phone, farm) => phone.countsSupply(farm.idOf("the fuel"), 100),
    held: theFuel,
    expected: isBoughtOnce(100),
  });
  const countsHay = (phone, farm) => phone.countsAgain("the count", farm.idOf("the hay"), 40);
  const seenOnce = (onHand) => (records) =>
    assert.deepEqual(
      records.feed_movements.map((movement) => movement.on_hand),
      [onHand],
    );
  const isCounted = {
    async prepare(farm) {
      await farm.a.stocks("the hay");
      await farm.share();
    },
    act: countsHay,
    held: (farm) => theRow("feed_items", farm.idOf("the hay")),
  };
  requestsMeet("a count of feed", { ...isCounted, expected: seenOnce(40) });
  requestsMeet("a count of feed that is corrected in the meantime", {
    ...isCounted,
    then: (phone, farm) => phone.editCount(farm.idOf("the count"), { onHand: 42.5 }),
    expected: seenOnce(42.5),
  });

  // Planned once, and it stays one when somebody says more of it before the phone has heard that it arrived.
  const isPlannedAgain = {
    prepare: hasAShelter,
    act: (phone, farm) => phone.plansAgain(farm.shelter, laterOn, { notes: "Bring lime" }),
    held: (farm) => theDayOf(farm, laterOn),
  };
  const theTaskSays =
    (...lines) =>
    (records) =>
      assert.deepEqual(plansOf(records), lines);
  requestsMeet("a cleaning that is planned for one more day", {
    ...isPlannedAgain,
    expected: theTaskSays(`the plan for ${laterOn}, ${laterOn}, Clean: Shelter A, Bring lime`),
  });
  requestsMeet("a cleaning that is planned for one more day, and gets another note in the meantime", {
    ...isPlannedAgain,
    then: (phone) => phone.editPlan(`the plan for ${laterOn}`, { notes: "Bring lime and gloves" }),
    expected: theTaskSays(`the plan for ${laterOn}, ${laterOn}, Clean: Shelter A, Bring lime and gloves`),
  });
  requestsMeet("a cleaning that is planned for one more day, and put off in the meantime", {
    ...isPlannedAgain,
    then: (phone) => phone.editPlan(`the plan for ${laterOn}`, { dueOn: "2026-12-22" }),
    held: theFarm,
    expected: theTaskSays(`the plan for ${laterOn}, 2026-12-22, Clean: Shelter A, Bring lime`),
  });

  requestsMeet("a purchase of fuel that is corrected in the meantime", {
    prepare: hasFuel,
    act: buysFuel,
    then: (phone, farm) => phone.editNote(farm.idOf("the purchase"), { quantity: 90 }),
    held: theFuel,
    expected: isBoughtOnce(90),
  });

  requestsMeet("a birth", {
    act: (phone, farm) => phone.lambs(farm.ewe, null, ["N-1"]),
    held: theEwe,
    expected({ sheep, sheep_weight_records, sheep_matings }) {
      assert.deepEqual(
        sheep.filter((animal) => animal.dam_id === "ewe").map((animal) => animal.id),
        ["lamb N-1 of A"],
      );
      assert.deepEqual([sheep_weight_records.length, sheep_matings.length], [1, 1]);
    },
  });

  const hasAPlan = (farm) => farm.checklist(treatment(long));
  const isTicked = async (farm) => {
    await hasAPlan(farm);
    await farm.a.tick([farm.items[0]]);
    await farm.share();
  };
  const theTickIs = (event) => (records) => {
    assert.deepEqual(caresOf(records), event === null ? [] : [aCare(event)]);
    assert.equal(listOfTask(records).ewe, event);
  };
  requestsMeet("a tick", {
    prepare: hasAPlan,
    act: (phone, farm) => phone.tick([farm.items[0]]),
    held: theEwe,
    expected: theTickIs("event 1 of A"),
  });
  requestsMeet("a tick taken back", {
    prepare: isTicked,
    act: (phone, farm) => phone.untick(farm.items[0]),
    held: theEwe,
    expected: theTickIs(null),
  });

  // The limit: before a phone says anything more of a tick it was not answered,
  // it reads what became of it. Read too early the line is not done yet, and the
  // care that arrives after all is not the one the phone takes back. The server
  // refuses then, and the person is asked: the care keeps its warning until they decide.
  test("a tick that is taken back before it arrives is asked about", async () => {
    const farm = await newFarm({});
    await hasAPlan(farm);
    await farm.a.tick([farm.items[0]]);
    const takesItBack = async () => {
      await farm.a.untick(farm.items[0]);
      return farm.a.sync();
    };
    const [first, second] = await holding(theEwe(farm), [() => sendsUnheard(farm.a), takesItBack]);
    assert.deepEqual([first.ok, second], [true, fine]);
    const isAsked = await settle(farm);
    assert.deepEqual(refusedIn(isAsked), { a: ["farm_task_animals careReported"], b: [] });
    theTickIs("event 1 of A")(isAsked);

    assert.ok(await restoreConflict(farm.a.db, farm.id, await reviewConflict(farm.a.db, farm.id, true)));
    assert.deepEqual(await takesItBack(), fine);
    const isDecided = await settle(farm);
    assert.deepEqual(refusedIn(isDecided), nothingRefused);
    theTickIs(null)(isDecided);
  });

  // The server ends a request that has waited for eight seconds, and says so.
  // Nothing of it was written, so nobody is asked about it when someone else
  // changes the same animal before it goes again.
  test("requests that wait too long go through at the next sync", async () => {
    const farm = await newFarm({});
    await hasAPlan(farm);
    await farm.a.edit(farm.ewe, { name: "Awa" });
    await farm.b.tick([farm.items[0]]);
    await keeper.exec("begin");
    try {
      await keeper.exec(theEwe(farm));
      const givenUp = { ok: false, error: "unknown" };
      assert.deepEqual(await Promise.all([farm.a.sync(), farm.b.sync()]), [givenUp, givenUp]);
      for (const phone of farm.phones) assert.deepEqual(await countWaiting(phone.db, phone.user), { waiting: 1, refused: 0 });
    } finally {
      await keeper.exec("commit");
    }
    await farm.b.edit(farm.ewe, { breed: "Ladoum" });
    assert.deepEqual(await farm.b.sync(), fine);
    const outcome = await settle(farm);
    assert.deepEqual(refusedIn(outcome), nothingRefused);
    const { name, breed } = named(outcome.sheep, "ewe");
    assert.deepEqual([name, breed], ["Awa", "Ladoum"]);
    theTickIs("event 1 of B")(outcome);
  });

  // A row carries the moment its request began. One that began first and is
  // written last is older than what the other phone has read by then.
  test("a change that is written late is read all the same", async () => {
    const farm = await newFarm({});
    const slowRequest = openSession();
    try {
      await slowRequest.exec("begin");
      await slowRequest.exec("set local role authenticated");
      await slowRequest.exec(`set local request.jwt.claims = '${JSON.stringify({ sub: farm.worker, role: "authenticated" })}'`);
      await slowRequest.exec(`update public.sheep set name = 'Awa' where id = '${farm.lamb}'`);
      await farm.b.edit(farm.ewe, { breed: "Ladoum" });
      for (const phone of [farm.b, farm.a]) assert.deepEqual(await phone.sync(), fine);
      const read = await farm.a.db.first("select updated_at from sheep where breed = 'Ladoum'");
      await slowRequest.exec("commit");
      const { rows } = await server.query(`select updated_at from public.sheep where id = '${farm.lamb}'`);
      assert.ok(Date.parse(rows[0].updated_at) < Date.parse(read.updated_at), "it is older than what was read before it");
    } finally {
      await slowRequest.close();
    }
    const outcome = await settle(farm);
    assert.deepEqual([named(outcome.sheep, "ewe").breed, named(outcome.sheep, "lamb").name], ["Ladoum", "Awa"]);
  });
});

// --- Work that comes back --------------------------------------------------------------------------------------
// The server makes the next task when one is done, under an id that follows from it (see
// following.ts): whoever comes first, there is one.
const milking = { title: "Milk", kind: "general", species: null, dueOn: day, health: null, notes: null, plan: { ...noPlan, repeatDays: 7 } };
describe("a task that comes back", () => {
  const nextWeek = "2026-12-22";
  const isPlanned = async (farm) => {
    await farm.a.plan("the task", milking, []);
    farm.task = farm.idOf("the task");
    farm.names.set(followingId(farm.task), "the next one").set(followingId(followingId(farm.task)), "the one after it");
    await farm.share();
  };
  const isDone = async (farm) => {
    await isPlanned(farm);
    await farm.a.completes("the task");
    await farm.share();
  };
  const theTask = (farm) => theRow("farm_tasks", farm.task);
  const tasksOf = ({ farm_tasks }) =>
    alive(farm_tasks)
      .sort((one, other) => (one.due_on < other.due_on ? -1 : 1))
      .map(({ id, due_on, title, completed_at }) => `${id}, ${due_on}, ${title}${completed_at ? ", done" : ""}`);

  situation("both say that it is done", {
    prepare: isPlanned,
    a: (phone) => phone.completes("the task"),
    b: (phone) => phone.completes("the task"),
    held: theTask,
    expected({ refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(tasksOf(records), [`the task, ${day}, Milk, done`, `the next one, ${nextWeek}, Milk`]);
    },
  });

  situation("one says that it is done while the other calls it something else", {
    prepare: isPlanned,
    a: (phone) => phone.completes("the task"),
    b: (phone) => phone.editTask({ title: "Milk both sheds" }),
    held: theTask,
    expected({ first, refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(tasksOf(records), [
        `the task, ${day}, Milk both sheds, done`,
        `the next one, ${nextWeek}, ${first === "a" ? "Milk" : "Milk both sheds"}`,
      ]);
    },
  });

  situation("one says that it is done while the other, who said so too, takes that back", {
    async prepare(farm) {
      await isPlanned(farm);
      await farm.b.pressesDone("the task");
      assert.deepEqual(await farm.b.sync(), fine);
    },
    a: (phone) => phone.pressesDone("the task"),
    b: (phone) => phone.takesThePressBack(),
    held: theTask,
    anyOrder: true,
    expected({ refused, farm_tasks }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(tasksOf({ farm_tasks }), [`the task, ${day}, Milk, done`, `the next one, ${nextWeek}, Milk`]);
      const { completed_by: by, note_id: note, also_noted: others } = named(farm_tasks, "the task");
      assert.deepEqual([by, note, others], ["the owner", "the press of A", null]);
    },
  });

  situation("both take back that it is done, each by their own press", {
    async prepare(farm) {
      await isPlanned(farm);
      for (const phone of farm.phones) await phone.pressesDone("the task");
      await farm.share();
    },
    a: (phone) => phone.takesThePressBack(),
    b: (phone) => phone.takesThePressBack(),
    held: theTask,
    anyOrder: true,
    expected({ refused, ...records }) {
      assert.deepEqual([refused, tasksOf(records)], [nothingRefused, [`the task, ${day}, Milk`]]);
    },
  });

  situation("one takes it back while the other does the next one", {
    prepare: isDone,
    a: (phone) => phone.completes("the task", false),
    b: (phone) => phone.completes("the next one"),
    held: (farm) => theRow("farm_tasks", followingId(farm.task)),
    anyOrder: true,
    expected({ first, refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      const taskIsBack = `the task, ${day}, Milk`;
      assert.deepEqual(
        tasksOf(records),
        first === "a" ? [taskIsBack] : [taskIsBack, `the next one, ${nextWeek}, Milk, done`, "the one after it, 2026-12-29, Milk"],
      );
    },
  });

  situation("one removes it while the other says that it is done", {
    prepare: isPlanned,
    a: (phone) => phone.removeTask(),
    b: (phone) => phone.completes("the task"),
    held: theTask,
    expected({ first, refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(tasksOf(records), first === "a" ? [] : [`the next one, ${nextWeek}, Milk`]);
    },
  });

  situation("each does one of its two animals", {
    prepare: async (farm) => {
      await farm.checklist(milking);
      farm.names.set(followingId(farm.task), "the next one");
      farm.names.set(followingId(farm.items[0]), "the ewe's next line").set(followingId(farm.items[1]), "the lamb's next line");
    },
    a: (phone, farm) => phone.tick([farm.items[0]]),
    b: (phone, farm) => phone.tick([farm.items[1]]),
    held: theTask,
    expected({ refused, farm_tasks, farm_task_animals }) {
      assert.deepEqual(refused, nothingRefused);
      const isOver = (moment) => (moment === null ? "to do" : "done");
      assert.deepEqual(
        alive(farm_tasks)
          .map(({ id, completed_at }) => `${id}: ${isOver(completed_at)}`)
          .sort(),
        ["the next one: to do", "the task: done"],
      );
      assert.deepEqual(
        alive(farm_task_animals)
          .map(({ id, task_id, sheep_id, done_at }) => `${id}, ${sheep_id}, of ${task_id}: ${isOver(done_at)}`)
          .sort(),
        [
          "the ewe's line, ewe, of the task: done",
          "the ewe's next line, ewe, of the next one: to do",
          "the lamb's line, lamb, of the task: done",
          "the lamb's next line, lamb, of the next one: to do",
        ],
      );
    },
  });
});

// --- What is planned for one more day ------------------------------------------------------------------------------
// A cleaning that was done is planned from its entry for another day. On that day it is to do once, whoever planned it,
// in whatever language, and also when something that was planned for another day comes to be of that one
// (0044_planned_once.sql).
describe("a cleaning that is planned for one more day", () => {
  const isPlannedFor = (on, change) => async (farm) => {
    await hasAShelter(farm);
    await farm.a.plansAgain(farm.shelter, on, change);
    await farm.share();
  };
  const theDay = (farm) => theDayOf(farm, laterOn);
  const plan = (on) => `the plan for ${on}`;
  const titles = { a: "Clean: Shelter A", b: "Nettoyer : Shelter A" };

  situation("both plan it for the same day, each in their own language", {
    prepare: hasAShelter,
    a: (phone, farm) => phone.plansAgain(farm.shelter, laterOn, { notes: "Bring lime" }),
    b: (phone, farm) => phone.plansAgain(farm.shelter, laterOn, { notes: "Demander à Awa" }),
    held: theDay,
    expected({ first, refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      const notes = first === "a" ? "Bring lime\nDemander à Awa" : "Demander à Awa\nBring lime";
      assert.deepEqual(plansOf(records), [`${plan(laterOn)}, ${laterOn}, ${titles[first]}, ${notes}`]);
    },
  });

  situation("one writes that the mats stay, and the other one that they are to move", {
    prepare: hasAShelter,
    a: (phone, farm) => phone.plansAgain(farm.shelter, laterOn, { notes: "do not move the mats" }),
    b: (phone, farm) => phone.plansAgain(farm.shelter, laterOn, { notes: "move the mats" }),
    held: theDay,
    expected({ first, refused, farm_tasks }) {
      assert.deepEqual(refused, nothingRefused);
      const [task, ...others] = alive(farm_tasks);
      assert.deepEqual(others, []);
      const said = ["the owner: do not move the mats", "the worker: move the mats"];
      const each = JSON.parse(task.notes_by).map(({ by, text }) => `${by}: ${text}`);
      assert.deepEqual(each, first === "a" ? said : said.toReversed());
    },
  });

  // Neither has heard of the other (0046_one_work_a_day.sql). On the phone of the second one it comes back on that very day.
  const cleanedThen = "the cleaning of the 20th";
  const doesItThen = async (phone, farm) => {
    await phone.editUpkeep(farm.shelter, { everyDays: 5 });
    await phone.notes(cleanedThen, farm.shelter, "done", null, { day: laterOn });
  };
  const whoDid = ({ farm_tasks }) => alive(farm_tasks).map((task) => [task.completed_by, task.note_id, task.also_noted]);

  situation("one plans it, and the other one has done it on that day", {
    prepare: hasAShelter,
    a: (phone, farm) => phone.plansAgain(farm.shelter, laterOn, { notes: "Bring lime" }),
    b: doesItThen,
    held: theDay,
    anyOrder: true,
    expected({ refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(plansOf(records), [`${plan(laterOn)}, ${laterOn}, ${titles.a}, Bring lime, done`]);
      assert.deepEqual(whoDid(records), [["the worker", cleanedThen, null]]);
    },
  });

  situation("one does the task, and the other one, who has not heard of it, notes the work", {
    async prepare(farm) {
      await hasAShelter(farm);
      await farm.a.plansAgain(farm.shelter, laterOn, { notes: "Bring lime" });
      assert.deepEqual(await farm.a.sync(), fine);
    },
    a: (phone) => phone.completes(plan(laterOn), true, laterOn),
    b: doesItThen,
    held: (farm) => theRow("farm_tasks", farm.idOf(plan(laterOn))),
    expected({ first, refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(plansOf(records), [`${plan(laterOn)}, ${laterOn}, ${titles.a}, Bring lime, done`]);
      const both = first === "a" ? ["the owner", null, `the worker/${cleanedThen}`] : ["the worker", cleanedThen, "the owner/-"];
      assert.deepEqual(whoDid(records), [both], "it is done by both");
    },
  });

  situation("one takes back what they had noted of that day, while the other one plans it", {
    async prepare(farm) {
      await hasAShelter(farm);
      await doesItThen(farm.b, farm);
      assert.deepEqual(await farm.b.sync(), fine);
    },
    a: (phone, farm) => phone.plansAgain(farm.shelter, laterOn, { notes: "Bring lime" }),
    b: (phone, farm) => phone.removeNote(farm.idOf(cleanedThen)),
    held: theDay,
    anyOrder: true,
    expected({ refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(plansOf(records), [`${plan(laterOn)}, ${laterOn}, ${titles.a}, Bring lime`], "it is to do");
    },
  });

  situation("one does it, while the other one makes it come back on that day", {
    prepare: isPlannedFor(laterOn, { notes: "Bring lime" }),
    a: (phone, farm) => phone.editUpkeep(farm.shelter, { everyDays: 5 }),
    b: (phone) => phone.completes(plan(laterOn), true, laterOn),
    async expected({ farm, refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(plansOf(records), [`${plan(laterOn)}, ${laterOn}, ${titles.a}, Bring lime, done`]);
      for (const phone of farm.phones) assert.equal((await phone.showsUpkeep(farm.shelter)).dueOn, "2026-12-25", "and the time after it is next");
    },
  });

  situation("both plan it, each for a day of their own", {
    prepare: hasAShelter,
    a: (phone, farm) => phone.plansAgain(farm.shelter, laterOn),
    b: (phone, farm) => phone.plansAgain(farm.shelter, "2026-12-21"),
    expected({ refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(plansOf(records), [`${plan(laterOn)}, ${laterOn}, ${titles.a}`, `${plan("2026-12-21")}, 2026-12-21, ${titles.b}`]);
    },
  });

  situation("one was planned for another day, and is put off to the day that the other one plans", {
    prepare: isPlannedFor("2026-12-18", { notes: "Bring lime" }),
    a: (phone) => phone.editPlan(plan("2026-12-18"), { dueOn: laterOn }),
    b: (phone, farm) => phone.plansAgain(farm.shelter, laterOn, { notes: "Demander à Awa" }),
    held: theDay,
    expected({ first, refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(
        plansOf(records),
        first === "a"
          ? [`${plan("2026-12-18")}, ${laterOn}, ${titles.a}, Bring lime\nDemander à Awa`]
          : [`${plan(laterOn)}, ${laterOn}, ${titles.b}, Demander à Awa\nBring lime`],
      );
    },
  });

  // What says more than the one that is there is not taken, and whoever planned it decides.
  situation("one is put off to the day that the other one plans, with an hour of its own", {
    prepare: isPlannedFor("2026-12-18"),
    a: (phone) => phone.editPlan(plan("2026-12-18"), { dueOn: laterOn, plan: { ...noPlan, dueAt: "06:30" } }),
    b: (phone, farm) => phone.plansAgain(farm.shelter, laterOn),
    held: theDay,
    expected({ first, refused, ...records }) {
      assert.deepEqual(refused, first === "a" ? nothingRefused : { a: ["farm_tasks 23514"], b: [] });
      const moved = `${plan("2026-12-18")}, ${laterOn} 06:30, ${titles.a}`;
      const both = [`${plan("2026-12-18")}, 2026-12-18, ${titles.a}`, `${plan(laterOn)}, ${laterOn}, ${titles.b}`];
      assert.deepEqual(plansOf(records), first === "a" ? [moved] : both);
    },
  });

  situation("one that was done is to do again, while the other one plans it for that day", {
    async prepare(farm) {
      await isPlannedFor(laterOn, { notes: "Bring lime" })(farm);
      await farm.a.completes(plan(laterOn));
      await farm.share();
    },
    a: (phone) => phone.reopens(plan(laterOn)),
    b: (phone, farm) => phone.plansAgain(farm.shelter, laterOn),
    held: theDay,
    expected({ first, refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      const which = first === "a" ? [plan(laterOn), titles.a] : [`the second plan for ${laterOn}`, titles.b];
      assert.deepEqual(plansOf(records), [`${which[0]}, ${laterOn}, ${which[1]}, Bring lime`]);
    },
  });

  situation("one plans it and has done it, while the other one plans it", {
    prepare: hasAShelter,
    async a(phone, farm) {
      await phone.plansAgain(farm.shelter, laterOn);
      await phone.completes(plan(laterOn));
    },
    b: (phone, farm) => phone.plansAgain(farm.shelter, laterOn, { notes: "Demander à Awa" }),
    held: (farm) => theRow("farms", farm.id),
    anyOrder: true,
    expected({ first, refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(plansOf(records), [`${plan(laterOn)}, ${laterOn}, ${titles[first]}, Demander à Awa, done`]);
    },
  });

  situation("two of them are put off to one day", {
    async prepare(farm) {
      await isPlannedFor("2026-12-18", { notes: "Bring lime" })(farm);
      await farm.a.plansAgain(farm.shelter, laterOn);
      await farm.share();
    },
    a: (phone) => phone.editPlan(plan("2026-12-18"), { dueOn: "2026-12-21" }),
    b: (phone) => phone.editPlan(plan(laterOn), { dueOn: "2026-12-21", notes: "Demander à Awa" }),
    held: (farm) => theDayOf(farm, "2026-12-21"),
    expected({ first, refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      const which = first === "a" ? plan("2026-12-18") : plan(laterOn);
      const notes = first === "a" ? "Bring lime\nDemander à Awa" : "Demander à Awa\nBring lime";
      assert.deepEqual(plansOf(records), [`${which}, 2026-12-21, ${titles.a}, ${notes}`]);
    },
  });

  // Each of the two moves waits for the task that the other one has in its hands. The server gives up one of them, which
  // goes again at the next sync.
  test(`two that change places at the same moment are neither lost nor to do twice, ${rounds} times`, async (t) => {
    let givenUp = 0;
    const early = "2026-12-18";
    for (let round = 0; round < rounds; round += 1) {
      const farm = await newFarm({});
      await isPlannedFor(early, { notes: "Bring lime" })(farm);
      await farm.a.plansAgain(farm.shelter, laterOn, { notes: "Demander à Awa" });
      await farm.share();
      // A phone puts none of them off to a day that has one: each has the other one out of the way first.
      await farm.a.editPlan(plan(laterOn), { dueOn: "2026-12-28" });
      await farm.a.editPlan(plan(early), { dueOn: laterOn });
      await farm.b.editPlan(plan(early), { dueOn: "2026-12-29" });
      await farm.b.editPlan(plan(laterOn), { dueOn: early });
      const answers = await Promise.all([farm.a.sync(), sleep(round).then(farm.b.sync)]);
      for (const answer of answers.filter(({ ok }) => !ok)) {
        assert.deepEqual(answer, { ok: false, error: "unknown" });
        givenUp += 1;
      }
      const outcome = await settle(farm);
      const open = alive(outcome.farm_tasks).map((task) => task.due_on);
      assert.equal(new Set(open).size, open.length, "it is to do once on each day");
      const isTold = outcome.refusedA.length + outcome.refusedB.length > 0;
      const isNoted = alive(outcome.farm_tasks).some((task) => ["Bring lime", "Demander à Awa"].every((note) => task.notes?.includes(note)));
      assert.ok(open.length === 2 || isTold || isNoted, "and nothing went without a word");
    }
    t.diagnostic(`${givenUp} syncs were given up and went again`);
  });
});

// --- Who does it, and when ---------------------------------------------------------------------------------------
describe("the plan of a task", () => {
  const isPlanned = async (farm) => {
    await farm.a.plan("the task", { ...milking, plan: noPlan }, []);
    farm.task = farm.idOf("the task");
    await farm.share();
  };
  const theTask = (farm) => theRow("farm_tasks", farm.task);

  situation("it is given to two people", {
    prepare: isPlanned,
    a: (phone, farm) => phone.replans({ assignedTo: farm.worker }),
    b: (phone, farm) => phone.replans({ assignedTo: farm.owner }),
    held: theTask,
    expected({ first, refused, farm_tasks: [{ assigned_to, assigned_by }] }) {
      assert.deepEqual(refused, refusedToTheSecond(first, "farm_tasks conflict"));
      assert.deepEqual([assigned_to, assigned_by], first === "a" ? ["the worker", "the owner"] : ["the owner", "the worker"]);
    },
  });

  situation("one gives it to somebody while the other says at what hour", {
    prepare: isPlanned,
    a: (phone, farm) => phone.replans({ assignedTo: farm.worker }),
    b: (phone) => phone.replans({ dueAt: "15:00", remindBefore: 30 }),
    held: theTask,
    expected({ refused, farm_tasks: [task] }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual([task.assigned_to, task.due_at, task.remind_before], ["the worker", "15:00", 30]);
    },
  });
});

// --- What cannot wait --------------------------------------------------------------------------------------------
describe("an emergency", () => {
  const isInDanger = async (farm) => {
    await farm.a.care("the emergency", farm.ewe, { title: "Bleeding", isEmergency: true });
    farm.emergency = farm.idOf("the emergency");
    await farm.share();
    assert.deepEqual(
      (await farm.b.remindsOf()).map(({ kind }) => kind),
      ["emergency"],
    );
  };
  const theEmergency = (farm) => theRow("sheep_health_records", farm.emergency);
  const isOver = ({ sheep_health_records: [record] }) => assert.equal(record.emergency, "over");

  situation("both say that it is over", {
    prepare: isInDanger,
    a: (phone, farm) => phone.endsEmergency(farm.emergency),
    b: (phone, farm) => phone.endsEmergency(farm.emergency),
    held: theEmergency,
    expected({ refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      isOver(records);
    },
  });

  situation("one says that it is over while the other writes a note", {
    prepare: isInDanger,
    a: (phone, farm) => phone.endsEmergency(farm.emergency),
    b: (phone, farm) => phone.editCare(farm.emergency, { notes: "The vet was called" }),
    held: theEmergency,
    expected({ refused, ...records }) {
      assert.deepEqual(refused, nothingRefused);
      isOver(records);
      assert.equal(records.sheep_health_records[0].notes, "The vet was called");
    },
  });

  situation("a tool breaks down on one phone, and cannot wait on the other", {
    prepare: async (farm) => {
      await farm.a.looksAfter("the pump", { kind: "equipment", name: "Pump" });
      farm.pump = farm.idOf("the pump");
      await farm.share();
    },
    a: (phone, farm) => phone.notes("the word of A", farm.pump, "problem", null, { isUrgent: true }),
    b: (phone, farm) => phone.notes("the word of B", farm.pump, "problem"),
    held: (farm) => theRow("upkeep_items", farm.pump),
    anyOrder: true,
    async expected({ farm, refused, upkeep_records }) {
      assert.deepEqual(refused, nothingRefused);
      assert.equal(alive(upkeep_records).length, 2);
      const [repair] = (await theServerRemindsOf(farm)).filter(({ kind }) => kind === "repair");
      assert.deepEqual(
        [farm.names.get(repair.key.slice("repair:".length)), repair.pressing],
        ["the word of A", true],
        "what cannot wait stays the one that counts",
      );
    },
  });
});

// --- What a person is told ------------------------------------------------------------------------------------------
describe("what a person wants to be told, and was told", () => {
  const farm = { twoPhonesOfTheOwner: true };
  // The farms of the situations before this one were never looked at: all of them at once would take the whole minute.
  before(async () => {
    await server.exec("delete from private.farm_changes");
    await server.exec("update private.notification_people set next_at = now() + interval '1 day'");
  });

  situation("two things are chosen for the first time", {
    farm,
    a: (phone) => phone.chooses({ urgent: false }),
    b: (phone) => phone.chooses({ about: { health: false }, days: { breeding: 10 } }),
    held: (farm) => `select 1 from public.farm_members where farm_id = '${farm.id}' and user_id = '${farm.owner}' for update`,
    anyOrder: true,
    expected({ refused, notification_preferences }) {
      assert.deepEqual(refused, nothingRefused);
      assert.deepEqual(
        notification_preferences.map(({ urgent, health, breeding_days, breeding }) => [urgent, health, breeding_days, breeding]),
        [[false, false, 10, null]],
      );
    },
  });

  situation("one thing is chosen in two ways", {
    farm,
    prepare: async (farm) => {
      await farm.a.chooses({ keepDays: 60 });
      await farm.share();
    },
    a: (phone) => phone.chooses({ keepDays: 30 }),
    b: (phone) => phone.chooses({ keepDays: 365 }),
    held: (farm) => `select 1 from public.notification_preferences where farm_id = '${farm.id}' for update`,
    expected({ first, refused, notification_preferences: [{ keep_days }] }) {
      assert.deepEqual(refused, nothingRefused);
      assert.equal(keep_days, first === "a" ? 365 : 30, "the last word");
    },
  });

  // The worker writes it, the server tells the owner.
  const isTold = async (farm) => {
    const record = {
      id: farm.newId("the emergency"),
      farm_id: farm.id,
      sheep_id: farm.ewe,
      kind: "treatment",
      title: "Bleeding",
      recorded_on: day,
      emergency: "open",
    };
    await asked(farm.worker, (api) => api.from("sheep_health_records").insert(record).select("id"));
    await server.exec("select private.notifications_tick()");
    await farm.share();
    const [notice, ...others] = await farm.a.notices();
    assert.deepEqual([notice.kind, notice.priority, notice.isRead, others.length], ["emergency", "critical", false, 0]);
    farm.notice = notice.id;
    farm.names.set(notice.id, "the word on it");
  };
  const theNotice = (farm) => theRow("notifications", farm.notice);

  situation("it is read on one phone and put away on the other", {
    farm,
    prepare: isTold,
    a: (phone) => phone.readsAll(),
    b: (phone, farm) => phone.putsAway(farm.notice),
    held: theNotice,
    expected({ refused, notifications }) {
      assert.deepEqual(refused, nothingRefused);
      const { read_at, dismissed_at } = named(notifications, "the word on it");
      assert.ok(read_at && dismissed_at);
    },
  });

  situation("it is read on both phones", {
    farm,
    prepare: isTold,
    a: (phone) => phone.readsAll(),
    b: (phone) => phone.readsAll(),
    held: theNotice,
    expected({ refused, notifications }) {
      assert.deepEqual(refused, nothingRefused);
      assert.ok(named(notifications, "the word on it").read_at);
    },
  });

  // While people write, the server looks at the farm twice at once, then two senders ask for what is to go.
  test("the run of each minute misses nothing and tells nothing twice", async () => {
    const farm = await newFarm({});
    const sessions = [openSession(), openSession()];
    try {
      for (const [person, device] of [
        [farm.owner, "first"],
        [farm.owner, "second"],
        [farm.worker, "third"],
      ]) {
        const phone = {
          farm_id: farm.id,
          user_id: person,
          device_id: `${device} ${farm.id}`,
          token: `token ${randomUUID()}`,
          platform: "android",
          language: "en",
          app_level: 2,
        };
        await asked(person, (api) => api.from("push_tokens").insert(phone).select("id"));
      }
      const looks = (session) => session.exec("select private.notifications_tick()");
      const times = rounds * 4;
      for (let round = 0; round < times; round += 1) {
        await farm.a.care(`emergency ${round} of the owner`, farm.ewe, { title: `Bleeding ${round}`, isEmergency: true });
        await farm.b.care(`emergency ${round} of the worker`, farm.lamb, { title: `Choking ${round}`, isEmergency: true });
        const [first, , second] = await Promise.all([farm.a.sync(), looks(sessions[0]), farm.b.sync(), looks(sessions[1])]);
        assert.deepEqual([first, second], [fine, fine]);
      }
      await looks(sessions[0]);

      const { rows: told } = await server.query(`
        select n.details::jsonb ->> 'title' as title, n.user_id as person, n.read_at is not null as is_known, a.told
        from public.notifications n left join private.notification_alerts a on a.notification_id = n.id
        where n.farm_id = '${farm.id}' and n.kind = 'emergency' order by n.details::jsonb ->> 'title', n.user_id = '${farm.worker}'`);
      const expected = Array.from({ length: times }, (_, round) => round)
        .flatMap((round) => [
          // Whoever wrote it knows: only the other one is told, once.
          { title: `Bleeding ${round}`, person: farm.owner, is_known: true, told: null },
          { title: `Bleeding ${round}`, person: farm.worker, is_known: false, told: 1 },
          { title: `Choking ${round}`, person: farm.owner, is_known: false, told: 1 },
          { title: `Choking ${round}`, person: farm.worker, is_known: true, told: null },
        ])
        .sort((one, other) => (one.title < other.title ? -1 : one.title > other.title ? 1 : 0));
      assert.deepEqual(told, expected);
      const countOf = async (sql) => (await server.query(`select count(*) as count from ${sql}`)).rows[0].count;
      assert.equal(await countOf(`private.farm_changes where farm_id = '${farm.id}'`), 0);
      assert.equal(await countOf(`private.notification_failures where farm_id = '${farm.id}' or farm_id is null`), 0);

      const ofThisFarm = `private.notification_deliveries d join public.notifications n on n.id = d.notification_id where n.farm_id = '${farm.id}'`;
      const waiting = await countOf(`${ofThisFarm} and d.status = 'queued'`);
      assert.ok(waiting >= times, `${waiting} deliveries`);
      const handed = await Promise.all(
        sessions.map((session) => session.query(`select delivery from public.claim_notification_deliveries(500) where farm = '${farm.id}'`)),
      );
      const deliveries = handed.flatMap(({ rows }) => rows.map(({ delivery }) => delivery));
      assert.deepEqual([deliveries.length, new Set(deliveries).size], [waiting, waiting], "each is handed to one sender");
      const answersOf = ({ rows }) => JSON.stringify(rows.map(({ delivery }) => ({ delivery, ticket: `ticket ${delivery}` })));
      await Promise.all(sessions.map((session, index) => session.exec(`select public.settle_notification_deliveries('${answersOf(handed[index])}')`)));
      assert.equal(await countOf(`${ofThisFarm} and d.status = 'accepted'`), waiting);
    } finally {
      for (const session of sessions) await session.close();
    }
    await settle(farm);
  });

  // Everybody writes, runs and sends at the same moment: what goes out was true when it was handed over (0035_told_as_it_is_now.sql).
  test("what is over goes to nobody, however close the writing, the run and two senders are", async (t) => {
    const farm = await newFarm({});
    const sessions = [openSession(), openSession(), openSession()];
    try {
      const phone = { farm_id: farm.id, user_id: farm.worker, device_id: `first ${farm.id}`, token: `token ${randomUUID()}`, platform: "android" };
      await asked(farm.worker, (api) =>
        api
          .from("push_tokens")
          .insert({ ...phone, language: "en", app_level: 2 })
          .select("id"),
      );
      const looks = () => sessions[0].exec("select private.notifications_tick()");
      const sends = async (session) =>
        (await session.query(`select details from public.claim_notification_deliveries(500) where farm = '${farm.id}'`)).rows.map(
          ({ details }) => JSON.parse(details).title,
        );
      let gone = 0;
      const times = rounds * 4;
      for (let round = 0; round < times; round += 1) {
        const title = `Bloat ${round}`;
        await farm.a.care(title, farm.ewe, { title, isEmergency: true });
        assert.deepEqual(await farm.a.sync(), fine);
        await looks();
        await farm.a.endsEmergency(farm.idOf(title));
        const [synced, , first, second] = await Promise.all([farm.a.sync(), looks(), sends(sessions[1]), sends(sessions[2])]);
        assert.deepEqual(synced, fine);
        const handed = [...first, ...second];
        assert.ok(handed.length <= 1 && handed.every((one) => one === title), `handed over once at most: ${handed}`);
        gone += handed.length;
        await looks();
        assert.deepEqual(await sends(sessions[1]), [], "from here on it is over");
      }
      t.diagnostic(`${gone} of ${times} went before they were over`);
      const { rows } = await server.query(
        `select d.status, count(*) as count from private.notification_deliveries d join public.notifications n on n.id = d.notification_id
         where n.farm_id = '${farm.id}' and d.status not in ('sending', 'cancelled') group by d.status`,
      );
      assert.deepEqual(rows, [], "nothing is left that waits");
      const failures = await server.query(`select step, message from private.notification_failures where farm_id = '${farm.id}' or farm_id is null`);
      assert.deepEqual(failures.rows, []);
    } finally {
      for (const session of sessions) await session.close();
    }
    await settle(farm);
  });

  // The owner turns the summary off, or puts it to a later hour, while the one that waited is handed over: by days to
  // come, as the clock of the server is no part of it (0036_told_at_their_hour.sql).
  test("a summary goes once at most at each hour that was chosen, however close the choice, the run and two senders are", async (t) => {
    const farm = await newFarm({});
    const sessions = [openSession(), openSession(), openSession()];
    try {
      await server.exec(`update private.notification_people set next_at = 'infinity' where farm_id <> '${farm.id}'`);
      const phone = { farm_id: farm.id, user_id: farm.owner, device_id: `first ${farm.id}`, token: `token ${randomUUID()}`, platform: "android" };
      await asked(farm.owner, (api) =>
        api
          .from("push_tokens")
          .insert({ ...phone, language: "en", app_level: 2 })
          .select("id"),
      );
      await farm.a.plan("the shearing", { title: "Shear", kind: "general", species: null, dueOn: day, health: null, notes: null, plan: noPlan }, []);
      const quiet = { from: "21:00", until: "08:00" };
      await farm.a.chooses({ morning: true, morningAt: "07:00", quiet });
      assert.deepEqual(await farm.a.sync(), fine);
      const looks = (moment) => sessions[0].exec(`select private.notifications_tick('${moment}'::timestamptz)`);
      const sends = async (session, moment) => {
        const { rows } = await session.query(`select delivery, item_key from public.claim_notification_deliveries(500, '${moment}') where farm = '${farm.id}'`);
        const answers = JSON.stringify(rows.map(({ delivery }) => ({ delivery, ticket: `ticket ${delivery}` })));
        await session.exec(`select public.settle_notification_deliveries('${answers}', '${moment}')`);
        return rows.map((row) => row.item_key);
      };
      await looks("2027-03-01T06:00:00Z");
      const times = rounds * 4;
      let before = 0;
      for (let round = 0; round < times; round += 1) {
        const on = new Date(Date.UTC(2027, 2, 2 + round)).toISOString().slice(0, 10);
        const at = (hour) => `${on}T${hour}:00Z`;
        const key = (hour) => `summary:morning:${on}:${hour}`;
        for (const hour of ["06:00", "07:00"]) await looks(at(hour));
        assert.deepEqual(await sends(sessions[1], at("07:00")), [], "it waits");
        const isOff = round % 2 === 0;
        await farm.a.chooses(isOff ? { morning: false } : { morningAt: "09:00" });
        const [synced, , first, second] = await Promise.all([
          farm.a.sync(),
          looks(at("08:00")),
          sends(sessions[1], at("08:00")),
          sleep(round % 5).then(() => sends(sessions[2], at("08:00"))),
        ]);
        assert.deepEqual(synced, fine);
        const went = [...first, ...second];
        assert.ok(went.length <= 1 && went.every((one) => one === key("07:00")), `${on}: ${went}`);
        before += went.length;
        // The choice is there: from now on nothing goes but what was chosen.
        await looks(at("08:01"));
        assert.deepEqual(await sends(sessions[1], at("08:01")), [], `${on}: what is wanted no more`);
        const later = [];
        for (const hour of ["08:30", "09:00", "09:01", "10:00"]) {
          await looks(at(hour));
          later.push(...(await sends(sessions[1], at(hour))));
        }
        assert.deepEqual(later, isOff ? [] : [key("09:00")], `${on}: after ${went}`);
        await farm.a.chooses({ morning: true, morningAt: "07:00" });
        assert.deepEqual(await farm.a.sync(), fine);
        await looks(at("20:00"));
        assert.deepEqual(await sends(sessions[1], at("20:00")), [], `${on}: chosen anew, that day is over`);
      }
      t.diagnostic(`${before} of ${times} went before the choice was there`);
      const failures = await server.query(`select step, message from private.notification_failures where farm_id = '${farm.id}' or farm_id is null`);
      assert.deepEqual(failures.rows, []);
    } finally {
      for (const session of sessions) await session.close();
      await server.exec("update private.notification_people set next_at = now() + interval '1 day' where next_at = 'infinity'");
    }
    await settle(farm);
  });
});

// --- An invitation --------------------------------------------------------------------------------------------
// The server decides who joins, so no phone is needed here. The code is typed
// twice at the same moment, as the screen for it sends it.
describe("an invitation", () => {
  const typedTwice = async (one, other) => {
    const { joinFarm } = await import("../../src/features/farm/farm-requests.ts");
    const farm = await newFarm({});
    const [invite] = await asked(farm.owner, (api) => api.from("farm_invites").insert({ farm_id: farm.id, member_name: "Moussa" }).select("id, code"));
    const answers = await holding(
      theRow("farm_invites", invite.id),
      [one, other].map((user) => () => server.as(user, () => joinFarm(user, invite.code))),
    );
    const { rows } = await server.query(`select user_id, role, deleted_at from public.farm_members where farm_id = '${farm.id}' and name = 'Moussa'`);
    return { answers, members: rows, joined: { ok: true, farm: { id: farm.id, name: "Baobab", role: "worker" } } };
  };

  test("lets one person in when two type its code", async () => {
    const [one, other] = [await server.newAccount(), await server.newAccount()];
    const { answers, members, joined } = await typedTwice(one, other);
    assert.deepEqual(answers, [joined, { ok: false, error: "invalidCode" }]);
    assert.deepEqual(members, [{ user_id: one, role: "worker", deleted_at: null }]);
  });

  test("lets one person in once when the code is sent twice", async () => {
    const one = await server.newAccount();
    const { answers, members, joined } = await typedTwice(one, one);
    assert.deepEqual(answers, [joined, joined]);
    assert.deepEqual(members, [{ user_id: one, role: "worker", deleted_at: null }]);
  });
});
