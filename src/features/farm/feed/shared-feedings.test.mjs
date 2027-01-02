// Checks what several people note of one feeding: a round that two of them give, an Undo that
// is pressed before, while and after the phones hear of each other, yesterday given again
// after a part of it was noted anew, and a round of which only a part has arrived. Each phone
// is a real SQLite, and the server a real Postgres in memory with the migrations. What
// counts is what is stored: the feedings on every side, and what is left of the feed.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { countWaiting } from "../../../lib/sync/local-changes.ts";
import { syncAccount } from "../../../lib/sync/sync.ts";
import {
  addFeedItem,
  addFeedMovement,
  addFeedRound,
  changesFor,
  createFarm,
  join,
  newServer,
  openPhone,
  pagesFor,
  serverRows,
} from "../../../lib/sync/testing/phone-and-server.mjs";
import { correctMovement, readFeedMovements, readFeedOverview, recordMovement, removeMovement, undoMovementChange } from "./feed-records.ts";
import { givePortions, readFedOn, readFeedRound, readYesterday, removeFeedings, timesGiven, turnIn } from "./feed-rounds.ts";

const today = "2026-12-15";
const yesterday = "2026-12-14";
const ok = { ok: true };
const clear = { waiting: 0, refused: 0 };
const noLine = { ok: false, error: "offline" };

let server;
before(async () => {
  server = await newServer();
});
after(() => server.close());

// 100 kg of hay and 50 of grain, a round of 23 kg of hay, and another one with 6 kg of grain as well.
async function aFarm() {
  const [owner, worker] = [randomUUID(), randomUUID()];
  await server.query("insert into auth.users (id) values ($1), ($2)", [owner, worker]);
  const farm = await createFarm(server, owner, "Baobab");
  await join(server, owner, farm, worker, "Moussa");
  const [hay, grain] = [await addFeedItem(server, owner, farm, { name: "Hay" }), await addFeedItem(server, owner, farm, { name: "Grain" })];
  for (const [feed, quantity] of [
    [hay, 100],
    [grain, 50],
  ]) {
    await addFeedMovement(server, owner, farm, feed, { kind: "purchase", quantity, recorded_on: "2026-12-01" });
  }
  const rounds = {
    1: await addFeedRound(server, owner, farm, { name: "Hay only" }, [[hay, 23]]),
    2: await addFeedRound(server, owner, farm, { name: "Morning" }, [
      [hay, 23],
      [grain, 6],
    ]),
  };
  const phone = async (user) => {
    const db = await openPhone();
    const send = changesFor(server, user);
    const sync = (sendChange = send) => syncAccount(db, { sendChange, fetchPage: pagesFor(server, user) }, user);
    const connect = async () => assert.deepEqual(await sync(), ok);
    await connect();
    const gives = async (portions, { day = today, at } = {}) => {
      const note = randomUUID();
      const result = await givePortions(db, { farmId: farm, userId: user, day, portions, noteId: note, ...(at ? { at } : {}) });
      assert.equal(result.ok, true);
      return { ids: result.ids, note, quantities: portions.map(({ quantity }) => quantity), day };
    };
    const portionsOf = async (lines) => {
      const round = await readFeedRound(db, farm, rounds[lines]);
      return round.lines.map(({ id, itemId, quantity }) => ({ base: id, itemId, quantity, species: round.species }));
    };
    return {
      ...{ user, db, send, sync, connect, gives, portionsOf },
      givesRound: async (lines, options) => gives(await portionsOf(lines), options),
      repeats: async () => gives(await readYesterday(db, farm, today)),
      undoes: ({ ids, note, quantities, day }) => removeFeedings(db, farm, ids, { note, quantities, day }),
      fed: (day = today) => readFedOn(db, farm, day),
      stock: async (feed = hay) => (await readFeedOverview(db, farm, today)).stocks.find((stock) => stock.item.id === feed).stock,
      waiting: () => countWaiting(db, user),
      times: async (lines, day = today) => timesGiven((await portionsOf(lines)).map(turnIn), await readFedOn(db, farm, day), day),
    };
  };
  const given = async (day = today) =>
    (await serverRows(server, "feed_movements", `farm_id = '${farm}' and kind = 'usage' and deleted_at is null and recorded_on = '${day}'`)).sort(
      (one, other) => (one.id < other.id ? -1 : 1),
    );
  return { owner, worker, farm, hay, grain, rounds, phone, given };
}
// Until what one sent last is with the others too.
async function inStep(...phones) {
  for (const phone of [...phones, ...phones]) await phone.connect();
}
// Every phone and the server say the same, and nothing is left to send or to settle.
async function agree({ given, hay }, phones, { left, by }) {
  const rows = await given();
  assert.deepEqual([...new Set(rows.map((row) => row.done_by))], by === undefined ? [] : [by], `credited to ${rows.map((row) => row.done_by).join(", ")}`);
  for (const phone of phones) {
    assert.deepEqual(await phone.waiting(), clear);
    assert.equal(await phone.stock(), left);
    assert.deepEqual(
      (await phone.fed()).map(({ id, quantity, doneBy }) => [id, quantity, doneBy]).sort(),
      rows.map((row) => [row.id, row.quantity, row.done_by]).sort(),
    );
  }
  assert.equal(
    rows.filter((row) => row.feed_item_id === hay).reduce((sum, row) => sum - row.quantity, 100),
    left,
    "what is left on the server",
  );
}
// The server takes the first request about a feeding, and its answer never arrives.
async function losesTheReply(phone, at = 1) {
  let seen = 0;
  const outcome = await phone.sync(async (request) => {
    if (request.table === "feed_movements" && request.action !== "read") seen += 1;
    if (seen > at) return noLine;
    const answer = await phone.send(request);
    return seen === at ? noLine : answer;
  });
  assert.deepEqual(outcome, noLine);
}
const orders = [
  ["the owner", (owner, worker) => [owner, worker]],
  ["the worker", (owner, worker) => [worker, owner]],
];

describe("Undo of a round that somebody else gave too", () => {
  for (const [who, inOrder] of orders) {
    for (const lines of [1, 2]) {
      const farmWithBoth = async () => {
        const found = await aFarm();
        const phones = [await found.phone(found.owner), await found.phone(found.worker)];
        const [first, second] = inOrder(...phones);
        return { ...found, first, second };
      };

      test(`${who} sent it first, ${lines} feeds: the other one takes back their own word, whenever they press it`, async () => {
        for (const when of ["before anything is sent", "while it is sent", "after both have heard", "as the first one is still to hear"]) {
          const found = await farmWithBoth();
          const { first, second } = found;
          await first.givesRound(lines);
          await first.connect();
          const noted = await second.givesRound(lines);
          let result = null;
          if (when === "before anything is sent") {
            result = await second.undoes(noted);
          } else if (when === "while it is sent") {
            const outcome = await second.sync(async (request) => {
              const answer = await second.send(request);
              if (result === null && request.table === "feed_movements" && request.action === "add") result = await second.undoes(noted);
              return answer;
            });
            assert.deepEqual(outcome, ok);
          } else {
            await second.connect();
            if (when === "after both have heard") await inStep(first, second);
            assert.equal(await second.stock(), 77);
            result = await second.undoes(noted);
            assert.deepEqual(result, { ok: true, stays: true }, "the screen says why it is still there");
            assert.equal(await second.stock(), 77, "at once, before it is sent");
          }
          assert.equal(result.ok, true);
          await inStep(second, first);
          await agree(found, [first, second], { left: 77, by: first.user });
          assert.deepEqual([...new Set((await found.given()).map((row) => row.also_noted))], [null], when);
          assert.equal((await first.times(lines)).times, 1, when);
        }
      });

      test(`${who} sent it first, ${lines} feeds, and takes it back: it is the other one's then, and goes with theirs`, async () => {
        const found = await farmWithBoth();
        const { first, second } = found;
        const [one, two] = [await first.givesRound(lines), await second.givesRound(lines)];
        await inStep(first, second);
        await agree(found, [first, second], { left: 77, by: first.user });
        assert.deepEqual(await first.undoes(one), { ok: true, stays: true });
        await inStep(first, second);
        await agree(found, [first, second], { left: 77, by: second.user });
        assert.deepEqual(await second.undoes(two), ok);
        assert.equal(await second.stock(), 100, "at once");
        await inStep(second, first);
        await agree(found, [first, second], { left: 100 });
      });

      test(`${who} sent it first, ${lines} feeds: an Undo whose way there or back is lost counts once`, async () => {
        for (const lost of ["the feeding", "the undo", "both"]) {
          const found = await farmWithBoth();
          const { first, second } = found;
          await first.givesRound(lines);
          await first.connect();
          const noted = await second.givesRound(lines);
          if (lost === "the undo") await second.connect();
          else await losesTheReply(second);
          assert.equal((await second.undoes(noted)).ok, true);
          if (lost !== "the feeding") await losesTheReply(second);
          await inStep(second, first);
          await agree(found, [first, second], { left: 77, by: first.user });
        }
      });
    }

    test(`both take it back, ${who} last: it was not given`, async () => {
      const found = await aFarm();
      const [last, early] = inOrder(await found.phone(found.owner), await found.phone(found.worker));
      const [one, two] = [await early.givesRound(2), await last.givesRound(2)];
      await inStep(early, last);
      // Neither has heard of the other one's Undo.
      await early.undoes(one);
      await last.undoes(two);
      await inStep(early, last);
      await agree(found, [early, last], { left: 100 });
      assert.equal(await last.stock(found.grain), 50);
    });
  }

  test("noted by somebody who had not heard that it was taken back: it is theirs at once, and an Undo before it is sent takes it back", async () => {
    for (const isUndone of [true, false]) {
      const found = await aFarm();
      const [wrong, gives] = [await found.phone(found.owner), await found.phone(found.worker)];
      const noted = await wrong.givesRound(2);
      await wrong.connect();
      await wrong.undoes(noted);
      await wrong.connect();
      const press = await gives.givesRound(2);
      assert.deepEqual(press.ids, noted.ids);
      // What the farm has comes through, and what this phone noted does not go yet.
      assert.deepEqual(await gives.sync(async (request) => (request.table === "feed_movements" ? noLine : gives.send(request))), noLine);
      assert.deepEqual(
        (await gives.fed()).map(({ doneBy }) => doneBy),
        [gives.user, gives.user],
      );
      if (isUndone) assert.deepEqual(await gives.undoes(press), ok);
      await inStep(gives, wrong);
      await agree(found, [gives, wrong], isUndone ? { left: 100 } : { left: 77, by: gives.user });
    }
  });

  test("the owner on two phones: an Undo on one of them leaves what they noted on the other", async () => {
    const found = await aFarm();
    const [a, b] = [await found.phone(found.owner), await found.phone(found.owner)];
    await a.givesRound(2);
    const noted = await b.givesRound(2);
    await inStep(a, b);
    await agree(found, [a, b], { left: 77, by: found.owner });
    assert.deepEqual(await b.undoes(noted), { ok: true, stays: true });
    await inStep(b, a);
    await agree(found, [a, b], { left: 77, by: found.owner });
    assert.deepEqual(await b.undoes(noted), { ok: true, stays: true }, "a second press changes nothing");
    await inStep(b, a);
    await agree(found, [a, b], { left: 77, by: found.owner });
  });

  test("the owner takes back on one phone what they noted on both: the worker's stays, and with theirs it was not given", async () => {
    for (const [isNamed, lost] of [
      [true, false],
      [true, true],
      [false, false],
      [false, true],
    ]) {
      const found = await aFarm();
      const [worker, a, b] = [await found.phone(found.worker), await found.phone(found.owner), await found.phone(found.owner)];
      const theirs = await worker.givesRound(2);
      await worker.connect();
      const [one, two] = [await a.givesRound(2), await b.givesRound(2)];
      await inStep(a, b);
      assert.deepEqual(await b.undoes(two), { ok: true, stays: true });
      // Before the farm has heard of that: the other press by its name, or whatever they noted of it.
      assert.equal((await b.undoes(isNamed ? one : { ids: two.ids })).ok, true);
      assert.equal(await b.stock(), 77, "the worker has given it all the time");
      if (lost) await losesTheReply(b);
      await inStep(b, a, worker);
      await agree(found, [worker, a, b], { left: 77, by: found.worker });
      assert.deepEqual([...new Set((await found.given()).map((row) => row.also_noted))], [null]);
      assert.deepEqual(await worker.undoes(theirs), ok);
      await inStep(worker, a, b);
      await agree(found, [worker, a, b], { left: 100 });
    }
  });

  test("three people: it goes with the last word on it", async () => {
    const found = await aFarm();
    const third = randomUUID();
    await server.query("insert into auth.users (id) values ($1)", [third]);
    await join(server, found.owner, found.farm, third, "Fatou");
    const phones = [await found.phone(found.owner), await found.phone(found.worker), await found.phone(third)];
    const notes = [];
    for (const phone of phones) notes.push(await phone.givesRound(1));
    await inStep(...phones);
    for (const [place, by] of [
      [1, found.owner],
      [0, third],
      [2, undefined],
    ]) {
      assert.equal((await phones[place].undoes(notes[place])).ok, true);
      await inStep(...phones);
      await agree(found, phones, { left: by === undefined ? 100 : 77, by });
    }
  });

  test("a feeding that somebody corrected since is not taken away with their correction", async () => {
    for (const [corrected, left] of [
      [{ quantity: 20 }, 80],
      [{ day: yesterday }, 77],
      [{ notes: "The old hay" }, 77],
    ]) {
      for (const heard of [true, false]) {
        const found = await aFarm();
        const [owner, worker] = [await found.phone(found.owner), await found.phone(found.worker)];
        const noted = await worker.givesRound(1);
        await inStep(worker, owner);
        const [movement] = (await readFeedMovements(owner.db, found.farm)).filter(({ kind }) => kind === "usage");
        assert.deepEqual(await correctMovement(owner.db, found.farm, movement.id, { ...movement, ...corrected, opened: movement }), ok);
        await owner.connect();
        if (heard) await worker.connect();
        assert.deepEqual(await worker.undoes(noted), heard ? { ok: false, error: "changed" } : ok, Object.keys(corrected).join());
        await inStep(worker, owner);
        const now = { quantity: 23, day: today, notes: null, ...corrected };
        assert.deepEqual(
          (await found.given(now.day)).map((row) => ({ quantity: row.quantity, day: row.recorded_on, notes: row.notes })),
          [now],
          "the farm keeps what the owner said",
        );
        assert.equal(await owner.stock(), left);
        assert.equal(await worker.stock(), left, "and so does the phone, until the person has decided");
        assert.deepEqual(await worker.waiting(), heard ? clear : { waiting: 0, refused: 1 });
        if (!heard) {
          const asked = (await readFeedMovements(worker.db, found.farm)).find((one) => one.refused);
          assert.deepEqual([asked.id, asked.refused.removal], [movement.id, true]);
          assert.equal(await undoMovementChange(worker.db, movement.id), true);
          await inStep(worker, owner);
          assert.deepEqual([await worker.waiting(), await worker.stock()], [clear, left]);
        }
      }
    }
  });

  test("a feeding that was noted by itself, before and after it is sent, and after another person has removed it", async () => {
    for (const when of ["before", "after", "removed"]) {
      const found = await aFarm();
      const { farm, hay } = found;
      const [owner, worker] = [await found.phone(found.owner), await found.phone(found.worker)];
      const [id, note] = [randomUUID(), randomUUID()];
      const values = { quantity: 7, day: today, species: null, notes: null };
      assert.deepEqual(await recordMovement(worker.db, { ...values, id, noteId: note, farmId: farm, itemId: hay, kind: "usage", userId: worker.user }), ok);
      if (when !== "before") await inStep(worker, owner);
      if (when === "removed") {
        assert.deepEqual(await removeMovement(owner.db, farm, id), ok);
        await owner.connect();
      }
      assert.deepEqual(await worker.undoes({ ids: [id], note, quantities: [7] }), ok);
      await inStep(worker, owner);
      await agree(found, [owner, worker], { left: 100 });
    }
  });

  test("somebody who looks at a feeding and removes it does so for everybody; what they had not seen stays", async () => {
    const found = await aFarm();
    const [owner, worker] = [await found.phone(found.owner), await found.phone(found.worker)];
    await worker.givesRound(1);
    await owner.givesRound(1);
    await inStep(worker, owner);
    const [{ id }] = await owner.fed();
    // The owner sees that the worker noted it, and that it was wrong.
    assert.deepEqual(await removeMovement(owner.db, found.farm, id), ok);
    assert.equal(await owner.stock(), 100);
    await inStep(owner, worker);
    await agree(found, [owner, worker], { left: 100 });

    // Theirs alone, as far as they know. The worker has noted the same meanwhile.
    const other = await aFarm();
    const [a, b] = [await other.phone(other.owner), await other.phone(other.worker)];
    await a.givesRound(1);
    await a.connect();
    await b.givesRound(1);
    await b.connect();
    assert.deepEqual(await removeMovement(a.db, other.farm, (await a.fed())[0].id), ok);
    await inStep(a, b);
    await agree(other, [a, b], { left: 77, by: other.worker });
  });
});

describe("one feeding, noted in two ways", () => {
  // Yesterday as it was: the round given in the morning, taken back once it was with everybody, and given again.
  async function yesterdayNotedAnew(found, phone, others) {
    const first = await phone.givesRound(1, { day: yesterday, at: `${yesterday}T07:00:00.000Z` });
    await inStep(phone, ...others);
    assert.deepEqual(await phone.undoes(first), ok);
    await phone.connect();
    await phone.givesRound(1, { day: yesterday, at: `${yesterday}T07:05:00.000Z` });
    await inStep(phone, ...others);
    assert.equal((await found.given(yesterday)).length, 1);
  }

  for (const [who, inOrder] of orders) {
    for (const again of [false, true]) {
      test(`the round by its name and the same as yesterday, which was ${again ? "noted anew" : "given once"}, ${who} first: 54 kg are left`, async () => {
        const found = await aFarm();
        const [named, repeated] = [await found.phone(found.owner), await found.phone(found.worker)];
        if (again) await yesterdayNotedAnew(found, named, [repeated]);
        else await named.givesRound(1, { day: yesterday });
        await inStep(named, repeated);
        assert.equal(await named.stock(), 77);
        await named.givesRound(1);
        await repeated.repeats();
        await inStep(...inOrder(named, repeated));
        const [row, ...others] = await found.given();
        assert.deepEqual([row.quantity, others.length], [23, 0]);
        for (const phone of [named, repeated]) {
          assert.deepEqual([await phone.stock(), await phone.waiting(), (await phone.times(1)).times], [54, clear, 1]);
        }
      });
    }

    test(`given, taken back and noted anew by one, and once by the other, ${who} first: it is one feeding`, async () => {
      for (const sent of ["nothing before", "the first try before"]) {
        const found = await aFarm();
        const [corrects, once] = [await found.phone(found.owner), await found.phone(found.worker)];
        const wrong = await corrects.givesRound(2);
        if (sent === "the first try before") await corrects.connect();
        await corrects.undoes(wrong);
        if (sent === "the first try before") await corrects.connect();
        const right = await corrects.givesRound(2);
        assert.equal(new Set([...wrong.ids, ...right.ids]).size, 4, "a feeding that was taken back keeps its id");
        await once.givesRound(2);
        await inStep(...inOrder(corrects, once));
        const [{ done_by: by }] = await found.given();
        await agree(found, [corrects, once], { left: 77, by });
        assert.equal((await found.given()).length, 2);
        // Each of them can still take back their own word.
        assert.deepEqual(await corrects.undoes(right), { ok: true, stays: true });
        await inStep(corrects, once);
        await agree(found, [corrects, once], { left: 77, by: once.user });
      }
    });

    test(`the same feeding with another quantity, noted anew by one of them, ${who} first: a person settles it, and it never counts twice`, async () => {
      for (const settle of ["given up", "corrected"]) {
        const found = await aFarm();
        const [corrects, once] = [await found.phone(found.owner), await found.phone(found.worker)];
        await corrects.undoes(await corrects.givesRound(1));
        const [portion] = await corrects.portionsOf(1);
        await corrects.gives([{ ...portion, quantity: 25 }]);
        await once.givesRound(1);
        const [first, last] = inOrder(corrects, once);
        await inStep(first, last);
        const farms = first === corrects ? 25 : 23;
        assert.deepEqual(
          (await found.given()).map((row) => row.quantity),
          [farms],
        );
        assert.deepEqual([await first.waiting(), await last.waiting()], [clear, { waiting: 0, refused: 1 }]);
        for (const phone of [first, last]) assert.equal(await phone.stock(), 100 - farms, "the farm's version counts meanwhile");
        const asked = (await readFeedMovements(last.db, found.farm)).find((movement) => movement.refused);
        assert.deepEqual([asked.refused.removal, asked.farmHas, asked.doneBy], [false, farms, first.user], "with what the farm has beside it");
        if (settle === "given up") assert.equal(await undoMovementChange(last.db, asked.id), true);
        else assert.deepEqual(await correctMovement(last.db, found.farm, asked.id, { ...asked, quantity: farms }), ok);
        await inStep(last, first);
        await agree(found, [first, last], { left: 100 - farms, by: first.user });
      }
    });
  }

  // Of two people who noted one feeding, one had taken theirs back before and noted it anew: the
  // farm counts both presses on that row, whose id the other phone has not read yet.
  test("a press that the farm counts on somebody else's row is taken back there, at whichever moment the Undo is pressed", async () => {
    const ways = {
      "as a request is answered": async (phone, noted, at) => {
        let [seen, result] = [0, null];
        const outcome = await phone.sync(async (request) => {
          const answer = await phone.send(request);
          if (request.table === "feed_movements" && (seen += 1) === at) result = await phone.undoes(noted);
          return answer;
        });
        assert.deepEqual(outcome, ok);
        return result;
      },
      "after an answer that was lost": async (phone, noted, at) => {
        let seen = 0;
        await phone.sync(async (request) => {
          if (request.table !== "feed_movements") return phone.send(request);
          seen += 1;
          if (seen > at) return noLine;
          const answer = await phone.send(request);
          return seen === at ? noLine : answer;
        });
        return seen < at ? null : phone.undoes(noted);
      },
      "once it was sent, before anything is read": async (phone, noted, at) => {
        if (at > 1) return null;
        assert.deepEqual(await syncAccount(phone.db, { sendChange: phone.send, fetchPage: async () => noLine }, phone.user), noLine);
        return phone.undoes(noted);
      },
      "once all of it is here": async (phone, noted, at) => {
        if (at > 1) return null;
        await phone.connect();
        assert.deepEqual([await phone.stock(), (await phone.fed()).length, await phone.waiting()], [77, noted.ids.length, clear], "one feeding, never two");
        return phone.undoes(noted);
      },
    };
    // The last of so many tries: the others were taken back before they were sent.
    const notes = async (phone, lines, tries) => {
      for (let one = 1; one < tries; one += 1) await phone.undoes(await phone.givesRound(lines));
      return phone.givesRound(lines);
    };
    for (const [lines, first, second] of [
      [1, 2, 1],
      [2, 2, 1],
      [1, 3, 2],
      [1, 1, 2],
    ]) {
      for (const [when, press] of Object.entries(ways)) {
        let result = null;
        for (let at = 1; at === 1 || result !== null; at += 1) {
          const found = await aFarm();
          const [anew, once] = [await found.phone(found.owner), await found.phone(found.worker)];
          const theirs = await notes(anew, lines, first);
          await anew.connect();
          result = await press(once, await notes(once, lines, second), at);
          if (result === null) break;
          const moment = `${lines} feeds, tries ${first} and ${second}, ${when}, request ${at}`;
          assert.equal(result.ok, true, moment);
          if (when.startsWith("once")) assert.deepEqual(result, { ok: true, stays: true }, moment);
          await inStep(once, anew);
          await agree(found, [anew, once], { left: 77, by: anew.user });
          assert.deepEqual([...new Set((await found.given()).map((row) => row.also_noted))], [null], moment);
          // Nobody else says that it was given: it goes with the word of the first one.
          assert.deepEqual(await anew.undoes(theirs), ok, moment);
          await inStep(anew, once);
          await agree(found, [anew, once], { left: 100 });
        }
      }
    }
  });

  test("a round that was given twice yesterday is given twice again, and is each time the round itself", async () => {
    const found = await aFarm();
    const [a, b] = [await found.phone(found.owner), await found.phone(found.worker)];
    await a.givesRound(2, { day: yesterday, at: `${yesterday}T07:00:00.000Z` });
    // In the evening without the grain.
    const [hay] = await a.portionsOf(2);
    await a.gives([hay], { day: yesterday, at: `${yesterday}T18:00:00.000Z` });
    await inStep(a, b);
    assert.equal(await a.stock(), 54);
    await b.repeats();
    const portions = (await readYesterday(b.db, found.farm, today)).map(turnIn);
    assert.equal(timesGiven(portions, await b.fed(), today).times, 1, "all that yesterday had is once");
    await a.givesRound(2);
    assert.equal(timesGiven(portions, await a.fed(), today).times, 1);
    await a.gives([hay]);
    await inStep(b, a);
    assert.equal((await found.given()).length, 3);
    for (const phone of [a, b]) {
      assert.deepEqual([await phone.stock(), await phone.stock(found.grain), await phone.waiting()], [8, 38, clear]);
      assert.equal((await phone.times(2)).times, 2);
    }
  });

  test("a second feeding that day is a second one, whoever gives it and whatever was taken back", async () => {
    const found = await aFarm();
    const [a, b] = [await found.phone(found.owner), await found.phone(found.worker)];
    await a.givesRound(1);
    const noon = await a.givesRound(1);
    await b.givesRound(1);
    await inStep(b, a);
    for (const phone of [a, b]) assert.deepEqual([await phone.stock(), (await phone.times(1)).times], [54, 2]);
    // The one of noon was a mistake, and is noted again in the evening.
    await a.undoes(noon);
    await inStep(a, b);
    for (const phone of [a, b]) assert.deepEqual([await phone.stock(), (await phone.times(1)).times], [77, 1]);
    await b.givesRound(1);
    await inStep(b, a);
    assert.equal((await found.given()).length, 2);
    for (const phone of [a, b]) assert.deepEqual([await phone.stock(), (await phone.times(1)).times, await phone.waiting()], [54, 2, clear]);
  });

  test("a farm without rounds that repeats the day before: a day that was noted anew is the same day, also for a phone that has not heard of it", async () => {
    const found = await aFarm();
    const [a, b] = [await found.phone(found.owner), await found.phone(found.worker)];
    await addFeedMovement(server, found.owner, found.farm, found.hay, { quantity: 10, recorded_on: "2026-12-13" });
    await inStep(a, b);
    const again = async (phone, day) => phone.gives(await readYesterday(phone.db, found.farm, day), { day });
    const wrong = await again(a, yesterday);
    await inStep(a, b);
    await a.undoes(wrong);
    await again(a, yesterday);
    // The other phone still has the first try of yesterday.
    await again(b, today);
    await again(a, today);
    await inStep(a, b);
    assert.deepEqual(
      (await found.given()).map((row) => row.quantity),
      [10],
    );
    for (const phone of [a, b]) assert.deepEqual([await phone.stock(), await phone.waiting()], [70, clear]);
  });
});

describe("a round of which only a part has arrived", () => {
  for (const [what, reply] of [
    ["the answer to the first feed is lost", true],
    ["the connection ends after the first feed", false],
  ]) {
    test(`${what}: the other phone does not say that it was given, and it is there once in the end`, async () => {
      const found = await aFarm();
      const [giver, other] = [await found.phone(found.worker), await found.phone(found.owner)];
      await giver.givesRound(2);
      if (reply) {
        await losesTheReply(giver);
      } else {
        let taken = 0;
        const outcome = await giver.sync(async (request) => (request.table === "feed_movements" && (taken += 1) > 1 ? noLine : giver.send(request)));
        assert.deepEqual(outcome, noLine);
      }
      await other.connect();
      assert.equal((await found.given()).length, 1);
      assert.deepEqual(await other.waiting(), clear, "nothing on this phone says that something is missing");
      assert.deepEqual(await other.times(2), { times: 0, by: null, partly: { by: found.worker } });
      assert.equal((await giver.times(2)).times, 1, "whoever gave it has all of it");
      // It tries again as often as it takes.
      await losesTheReply(giver);
      await inStep(giver, other);
      assert.equal((await found.given()).length, 2);
      for (const phone of [giver, other]) {
        assert.deepEqual(await phone.times(2), { times: 1, by: found.worker });
        assert.deepEqual([await phone.stock(), await phone.stock(found.grain), await phone.waiting()], [77, 44, clear]);
      }
    });
  }

  for (const [when, isFirst] of [
    ["before any of it arrived", true],
    ["after a part of it arrived", false],
    ["which its giver heard before they sent it", "heard"],
  ]) {
    test(`somebody else gave one feed of it alone, ${when}: for a third phone it is not whole yet`, async () => {
      const found = await aFarm();
      const [giver, other, third] = [await found.phone(found.owner), await found.phone(found.worker), await found.phone(found.worker)];
      // The other one gives the hay alone, on purpose.
      const [hay] = await other.portionsOf(2);
      await other.gives([hay]);
      await giver.givesRound(2);
      if (isFirst !== false) await other.connect();
      if (isFirst === "heard") {
        // Only their readings get through: the giver knows of the other's hay before anything of theirs is sent.
        assert.deepEqual(await giver.sync(async (request) => (request.table === "feed_movements" ? noLine : giver.send(request))), noLine);
        await other.connect();
      }
      await losesTheReply(giver);
      if (isFirst === false) await other.connect();
      await third.connect();
      assert.equal((await found.given()).length, 1, "the hay, which both have noted");
      const { times, partly } = await third.times(2);
      assert.deepEqual([times, partly !== undefined], [0, true], "the grain of the round is still on its way");
      await inStep(giver, other, third);
      assert.equal((await found.given()).length, 2);
      for (const phone of [giver, other, third]) {
        assert.deepEqual([(await phone.times(2)).times, (await phone.times(2)).partly], [1, undefined]);
        assert.deepEqual([await phone.stock(), await phone.stock(found.grain), await phone.waiting()], [77, 44, clear]);
      }
    });
  }

  test("a feed that was left out on purpose leaves it whole", async () => {
    const found = await aFarm();
    const [giver, other] = [await found.phone(found.worker), await found.phone(found.owner)];
    const [hay] = await giver.portionsOf(2);
    await giver.gives([hay]);
    await inStep(giver, other);
    // Nothing of it is still to come. That it was one feed of two is said all the same.
    assert.deepEqual(await other.times(2), { times: 1, by: found.worker, short: { complete: 0, given: 1, of: 2 } });
    assert.equal((await found.given()).length, 1);
  });

  test("a feeding of it that is removed later, or never taken by the farm, leaves the rest whole", async () => {
    const found = await aFarm();
    const { farm, hay } = found;
    const [giver, other] = [await found.phone(found.worker), await found.phone(found.owner)];
    const { ids } = await giver.givesRound(2);
    // Taken out before it was sent: the others learn of it with the rest.
    assert.deepEqual(await removeMovement(giver.db, farm, ids[1]), ok);
    await inStep(giver, other);
    const short = { complete: 0, given: 1, of: 2 };
    assert.deepEqual(await other.times(2), { times: 1, by: found.worker, short });

    // The farm refuses a feeding: a part of the round is missing until whoever gave it has settled that.
    const later = await giver.gives(await giver.portionsOf(2));
    const refuses = async (request) =>
      request.table === "feed_movements" && request.key.id === later.ids[1] && request.action === "add"
        ? { ok: false, refused: { code: "23514", message: "not this one" } }
        : giver.send(request);
    assert.deepEqual(await giver.sync(refuses), ok);
    await other.connect();
    for (const phone of [giver, other]) {
      const { times, partly } = await phone.times(2);
      assert.deepEqual([times, partly], [1, { by: found.worker }]);
    }
    assert.equal(await undoMovementChange(giver.db, later.ids[1]), true);
    await inStep(giver, other);
    for (const phone of [giver, other]) assert.deepEqual([await phone.times(2), await phone.waiting()], [{ times: 2, by: found.worker, short }, clear]);
    assert.equal((await found.given()).filter((row) => row.feed_item_id === hay).length, 2);
  });

  test("several feedings of one press that the farm refused are settled one by one: none goes on its way again by itself", async () => {
    const found = await aFarm();
    const [corrects, once] = [await found.phone(found.owner), await found.phone(found.worker)];
    await corrects.undoes(await corrects.givesRound(2));
    const { ids } = await corrects.gives((await corrects.portionsOf(2)).map((portion) => ({ ...portion, quantity: portion.quantity + 1 })));
    await once.givesRound(2);
    await inStep(once, corrects);
    assert.deepEqual(await corrects.waiting(), { waiting: 0, refused: 2 });
    for (const [place, id] of ids.entries()) {
      assert.equal(await undoMovementChange(corrects.db, id), true);
      assert.deepEqual(await corrects.waiting(), { waiting: 0, refused: 1 - place }, "the other one still waits for the person");
      await corrects.connect();
      assert.deepEqual(await corrects.waiting(), { waiting: 0, refused: 1 - place });
    }
    await inStep(corrects, once);
    await agree(found, [corrects, once], { left: 77, by: once.user });
    for (const phone of [corrects, once]) assert.deepEqual(await phone.times(2), { times: 1, by: once.user });
  });

  test("taken back whole while only a part of it had arrived, nothing of it stays", async () => {
    const found = await aFarm();
    const [giver, other] = [await found.phone(found.worker), await found.phone(found.owner)];
    const noted = await giver.givesRound(2);
    await losesTheReply(giver);
    await other.connect();
    assert.equal(await other.stock(), 77);
    assert.deepEqual(await giver.undoes(noted), ok);
    await inStep(giver, other);
    await agree(found, [giver, other], { left: 100 });
    assert.deepEqual(await other.times(2), { times: 0, by: null });
  });

  test("two people who gave the round without the same feeds: each feed once, and the round is whole", async () => {
    const found = await aFarm();
    const [a, b] = [await found.phone(found.owner), await found.phone(found.worker)];
    const [hay] = await a.portionsOf(2);
    await a.gives([hay]);
    await b.givesRound(2);
    await inStep(b, a);
    assert.equal((await found.given()).length, 2);
    for (const phone of [a, b]) {
      assert.deepEqual([await phone.stock(), await phone.stock(found.grain), (await phone.times(2)).times, await phone.waiting()], [77, 44, 1, clear]);
    }
  });
});
