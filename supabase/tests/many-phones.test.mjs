// Many phones for a while, on a real server (see local-server.mjs), over
// connections as bad as on a farm. The other tests play one situation at a
// time. Here everybody does whatever comes to mind, and nobody waits for
// anybody: each phone is a database of its own, used through the functions of
// the app, and it syncs while its person goes on.
//
// On the way to the server a request can be lost, or its answer, or it arrives
// long after the phone has given it up; the server is busy, a gateway gives
// up, a Wi-Fi answers with its sign-in page, the session is over. The app is
// closed in the middle and opened again. Halfway the database itself is ended
// in the middle of its work and started again.
//
// Then every connection is good, and this must hold:
//   * each phone has sent everything, and shows what the server holds;
//   * the last thing a person said of a row has been on the server, or they are
//     told that it was refused: nothing is lost without a word;
//   * the server holds nothing that nobody said, and nothing twice;
//   * the records make sense together (stabilization-preflight.sql, contradictions-preflight.sql);
//   * every refusal can be settled, and then everybody sees the same lists,
//     reminders and stocks.
//
//   MINUTES  how long people go on (1)      FARMS    how many farms, of five phones (3)
//   SEED     the same choices again (1)     AT_ONCE  the phones of the second test (60)
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import * as feed from "../../src/features/farm/feed/feed-records.ts";
import * as feeding from "../../src/features/farm/feed/feed-rounds.ts";
import { readCost } from "../../src/features/farm/finance/cost-records.ts";
import * as finance from "../../src/features/farm/finance/finance-records.ts";
import * as members from "../../src/features/farm/members/members-records.ts";
import { makeRegular } from "../../src/features/farm/upkeep/cleaning-records.ts";
import * as upkeep from "../../src/features/farm/upkeep/upkeep-records.ts";
import * as washing from "../../src/features/farm/upkeep/washing-records.ts";
import * as notices from "../../src/features/notifications/notification-records.ts";
import { choose } from "../../src/features/notifications/preference-records.ts";
import { mostDaysAhead, reminderItems } from "../../src/features/notifications/reminder-items.ts";
import * as breeding from "../../src/features/sheep/breeding-records.ts";
import * as health from "../../src/features/sheep/health-records.ts";
import * as flock from "../../src/features/sheep/sheep-records.ts";
import * as weights from "../../src/features/sheep/weight-records.ts";
import * as tasks from "../../src/features/tasks/task-records.ts";
import { dayAfter, daysBetween } from "../../src/lib/calendar-date.ts";
import { createLocalDatabase } from "../../src/lib/db/local-database.ts";
import { migrate } from "../../src/lib/db/migrate.ts";
import { localSchema } from "../../src/lib/db/schema.ts";
import { isWorkedOut, plannedId } from "../../src/lib/db/shared-ids.ts";
import { openNodeDatabase } from "../../src/lib/db/testing/node-sqlite.mjs";
import { keepAmount, keepReportedCare, restoreConflict, reviewConflict } from "../../src/lib/sync/conflicts.ts";
import { followingId } from "../../src/lib/sync/following.ts";
import { countWaiting } from "../../src/lib/sync/local-changes.ts";
import { syncAccount } from "../../src/lib/sync/sync.ts";
import { pushedTables, syncedTables } from "../../src/lib/sync/tables.ts";
import { assertInStep, heldBackOn, heldByTheServer, keyOf, tables } from "./held-records.mjs";
import { openServer } from "./local-server.mjs";

const setting = (name, usual) => Number(process.env[name] ?? usual);
const seed = setting("SEED", 1);
const minutes = setting("MINUTES", 1);
const howManyFarms = setting("FARMS", 3);
const phonesAtOnce = setting("AT_ONCE", 60);

const here = path.dirname(fileURLToPath(import.meta.url));
const phonesFolder = path.join(here, "..", "..", ".preview", "local-server", "phones");
const fine = { ok: true };

let server;
let farms;
let phones;
before(async () => {
  server = await openServer();
  rmSync(phonesFolder, { recursive: true, force: true });
  mkdirSync(phonesFolder, { recursive: true });
  await keepHistory();
});
after(async () => {
  for (const phone of phones ?? []) phone.close();
  rmSync(phonesFolder, { recursive: true, force: true });
  await server?.exec("drop schema if exists many_phones cascade");
  await server?.close();
});

// Every version a row ever had on this server, for as long as the test lasts.
async function keepHistory() {
  await server.exec("drop schema if exists many_phones cascade");
  await server.exec("create schema many_phones");
  await server.exec("create table many_phones.history (place bigint generated always as identity primary key, name text, version jsonb)");
  await server.exec(`create function many_phones.note() returns trigger language plpgsql security definer set search_path = '' as
    $$ begin insert into many_phones.history (name, version) values (tg_table_name, to_jsonb(new)); return null; end $$`);
  for (const table of tables) {
    await server.exec(`create trigger many_phones_note after insert or update on public.${table} for each row execute function many_phones.note()`);
  }
}

// --- Chance -----------------------------------------------------------------------------
// The same choices for the same seed. What they lead to still depends on the moment.
function chanceFrom(start) {
  let state = start >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}
const upTo = (phone, most) => 1 + Math.floor(phone.chance() * most);
const oneOf = (phone, list) => list[Math.floor(phone.chance() * list.length)];
const maybe = (phone, value) => (phone.chance() < 0.5 ? value : null);
const aDay = (phone, first = 1, last = 20) => `2026-12-${String(first + Math.floor(phone.chance() * (last - first + 1))).padStart(2, "0")}`;
// Words and amounts that nobody else gives, and this person only once.
const aText = (phone) => `${phone.letter} ${(phone.said += 1)}`;
const aQuantity = (phone) => ((phone.said += 1) * 100 + phone.place) / 100;
const anAmount = (phone) => (phone.said += 1) * 100 + phone.place;

// --- The way to the server ------------------------------------------------------------------
const mishaps = ["lost", "answer lost", "answer lost", "late", "breaks off", "busy", "gateway", "sign-in page", "session over"];
const traffic = { requests: 0, mishaps: {}, answers: {}, codes: {}, times: [] };
const count = (list, name) => {
  list[name] = (list[name] ?? 0) + 1;
};
// Requests that their phone has given up and that still arrive.
const stillComing = new Set();

const noAnswer = () => new TypeError("fetch failed");
const page = (status) => new Response("<html><body>Welcome</body></html>", { status, headers: { "content-type": "text/html" } });
const sessionOver = () => Response.json({ code: "PGRST303", details: null, hint: null, message: "JWT expired" }, { status: 401 });

async function arrives(send, signal) {
  const began = performance.now();
  const answer = await send(signal);
  traffic.times.push(performance.now() - began);
  count(traffic.answers, answer.status);
  if (!answer.ok) {
    const said = await answer
      .clone()
      .json()
      .catch(() => ({}));
    count(traffic.codes, `${answer.status} ${said.code || said.message || "without a word"}`);
  }
  return answer;
}
const unheard = async (send) => {
  const answer = await arrives(send);
  await answer.arrayBuffer();
};

async function onItsWay(phone, send) {
  traffic.requests += 1;
  await sleep(phone.chance() * 15);
  if (phone.line === "none") throw noAnswer();
  const mishap = phone.line === "bad" && phone.chance() < 0.25 ? oneOf(phone, mishaps) : null;
  if (mishap === null) return arrives(send);
  count(traffic.mishaps, mishap);
  if (mishap === "answer lost") {
    await unheard(send);
    throw noAnswer();
  }
  if (mishap === "gateway") {
    await unheard(send);
    return page(504);
  }
  if (mishap === "late") {
    const arrival = sleep(20 + phone.chance() * 600)
      .then(() => unheard(send))
      .catch(() => {})
      .finally(() => stillComing.delete(arrival));
    stillComing.add(arrival);
    throw noAnswer();
  }
  if (mishap === "breaks off") return arrives(send, AbortSignal.timeout(upTo(phone, 25)));
  // The last two: the server is not reached from the front door, or it is put to sleep.
  if (mishap === "busy") return page(oneOf(phone, [429, 500, 502, 503, 522, 540]));
  if (mishap === "sign-in page") return page(200);
  if (mishap === "session over") return sessionOver();
  throw noAnswer();
}

// --- A phone -----------------------------------------------------------------------------
async function newPhone({ letter, place, user, isOwner, theirFarms }) {
  const phone = {
    letter,
    place,
    user,
    isOwner,
    farms: theirFarms,
    chance: chanceFrom(seed * 1000 + place),
    said: 0,
    line: "good",
    file: path.join(phonesFolder, `${place}.db`),
    // The last thing this person said of each column of each row.
    decisions: new Map(),
    // The rows they made and gave up before the server had them.
    givenUp: new Set(),
    keptTasks: new Set(),
    closed: 0,
    faults: [],
  };
  await open(phone);
  return phone;
}

// The app opens on what it left in its file, and remembers nothing else.
async function open(phone) {
  const { connection, driver } = openNodeDatabase(phone.file);
  connection.exec("pragma synchronous = off");
  const db = createLocalDatabase(driver);
  await migrate(db, localSchema);
  Object.assign(phone, { db, hand: inTheHandOf(phone, db), close: () => connection.close(), underWay: null, again: false });
  const { fetchPage, sendChange } = await server.requestsOver(phone.user, (send) => onItsWay(phone, send));
  phone.requests = {
    fetchPage,
    async sendChange(request) {
      const answer = await sendChange(request);
      const { action, table, key, values, check } = request;
      const heard = answer.ok ? "done" : (answer.refused?.message ?? answer.error);
      diary.push({
        at: new Date().toISOString(),
        who: phone.letter,
        name: `${table} ${keyOf(table, key)}`,
        note: `sent ${action} ${JSON.stringify(check ?? values)}: ${heard}`,
      });
      return answer;
    },
  };
}

// The app is ended wherever its sync stands. What was not written yet is gone.
async function closeInTheMiddle(phone) {
  phone.closed += 1;
  phone.close();
  await open(phone);
}

// One sync at a time, and one more when something changed since it began, as
// the app does (see sync-context.tsx).
function sync(phone) {
  if (phone.underWay) {
    phone.again = true;
    return phone.underWay;
  }
  phone.again = false;
  const { closed } = phone;
  phone.underWay = syncAccount(phone.db, phone.requests, phone.user, { protectUnsent: true })
    .then(async (answer) => {
      // What the others washed is here: a washing with nobody left is written down as over, and sent.
      if (answer.ok && (await washing.closeWashed(phone.hand, { userId: phone.user, today: theDay, newId: randomUUID }))) phone.again = true;
      return answer;
    })
    .catch((error) => {
      // A sync of the app that was closed finds its database gone.
      if (closed === phone.closed) phone.faults.push(error);
      return null;
    })
    .then((answer) => {
      if (closed !== phone.closed) return answer;
      phone.underWay = null;
      return phone.again ? sync(phone) : answer;
    });
  return phone.underWay;
}

// --- What people say ----------------------------------------------------------------------
// A moment is the same moment however it is written. Of a removal only the fact
// counts, as the server dates that of a care whose tick is taken back. So does
// the end of a feed or a tool: two people who stop using it decide the same,
// and the day of the first one stands. And so does what a person says of a line
// of their list: read on two phones, it is read.
const facts = ["deleted_at", "stopped_on", "read_at", "opened_at", "dismissed_at"];
function told(column, value) {
  if (facts.includes(column)) return value === null ? "no" : "yes";
  // A yes or a no is a number on a phone.
  if (typeof value === "boolean") return JSON.stringify(Number(value));
  return JSON.stringify(value !== null && column.endsWith("_at") ? Date.parse(value) : value);
}
// All that anybody ever said of a column of a row.
const said = new Set();
// The accounts that entered a row, or said that it was done: one of them must be the name it has on the server.
const doers = new Map();
const signedMoments = { farm_tasks: "completed_at", farm_task_animals: "done_at", upkeep_records: "id", sheep_washes: "id", feed_movements: "id" };
// The same in the order it was said, to tell the story of a row that went wrong.
const diary = [];
// The line of a checklist that a care was written for.
const lineOfCare = new Map();
// The care that someone chose to keep on the animal's card, apart from its line.
const keptApart = new Set();
// The presses that noted some work, each with its person, and those that were taken back (see shared-work.ts).
const presses = new Map();
const takenBack = new Set();
// The same of one row: a round is noted in one press, and somebody can take back a single feeding of it.
const takenBackThere = new Set();
// A feeding of a round that was taken back and noted anew has another id for the same turn of the day: the farm keeps one of them.
const turnOfDay = (id) => (id.charAt(14) === "8" ? `${id.slice(0, -4)}${id.slice(-2)}` : id);
// The feedings that were noted together, by the turn of each of them: the farm names those of every press that it keeps as one.
const notedTogether = new Map();
const pressesOf = ({ note_id: first, also_noted: others }) =>
  [first, ...(others?.split(" ") ?? []).map((one) => one.split("/")[1])].filter((id) => id && id !== "-");
// A work that is planned from an entry of the upkeep is the same one whatever its id is: two people can plan it for one day,
// and there it is to do once (see planned.ts). Each day of it with the phones that planned it.
const workOf = (table, row) => (table === "farm_tasks" && row.planned_item_id != null ? `work ${row.planned_item_id} ${row.planned_act}` : null);
const plannedBy = new Map();
const isToDo = (task) => task.completed_at === null && task.deleted_at === null;
// The ids that a phone can give it, for each day and each time that it was planned for that day.
const idsOf = ({ planned_item_id: item, planned_act: act }) =>
  new Set(
    Array.from({ length: 20 * 30 }, (_, place) => plannedId(item, act, `2026-12-${String(1 + (place % 20)).padStart(2, "0")}`, 1 + Math.floor(place / 20))),
  );
// What several people noted beside it, each whole: the farm keeps them one by one.
const notesOn = (task) => (task.notes_by === null ? [task.notes] : JSON.parse(task.notes_by).map(({ text }) => text));

async function everyRow(calls) {
  const rows = new Map();
  for (const table of pushedTables) {
    for (const row of await calls.all(`select ${syncedTables[table].columns.join(", ")} from ${table}`)) {
      rows.set(`${table} ${keyOf(table, row)}`, { table, row });
    }
  }
  return rows;
}

// The database as the screens of this person use it: what each of their
// actions changes is noted, apart from what the sync does in the meantime.
function inTheHandOf(phone, db) {
  return {
    ...db,
    async inOneTransaction(work) {
      const { before, now, result } = await db.inOneTransaction(async (transaction) => {
        const before = await everyRow(transaction);
        const result = await work(transaction);
        return { before, result, now: await everyRow(transaction) };
      });
      for (const [name, { table, row }] of now) {
        const known = before.get(name)?.row;
        // The task after one that was just done is only expected: nobody said it.
        if (!known && isNext(table, row)) continue;
        const { creatable, changeable } = syncedTables[table];
        const work = workOf(table, row);
        const words = {};
        for (const column of known ? changeable : creatable) {
          if (known && known[column] === row[column]) continue;
          words[column] = row[column];
          said.add(`${name} ${column} ${told(column, row[column])}`);
          if (work) said.add(`${work} ${column} ${told(column, row[column])}`);
          // What is left empty in a new row is not said: two owners who each type one of two amounts agree.
          const decision = { name, table, column, value: row[column], isNew: !known, isUnsent: !known || known.updated_at === null };
          if (known || row[column] !== null) phone.decisions.set(`${name} ${column}`, decision);
        }
        if (work && !known) plannedBy.set(`${work} ${row.due_on}`, (plannedBy.get(`${work} ${row.due_on}`) ?? new Set()).add(phone.letter));
        if (Object.keys(words).length > 0) diary.push({ at: new Date().toISOString(), who: phone.letter, name, note: `says ${JSON.stringify(words)}` });
        const [asks, press, ...more] = words.my_word?.split(" ") ?? [];
        // A count that was taken back is of whoever counts anew.
        const isAnew = Boolean(known?.deleted_at) && words.deleted_at === null && ["feed_movements", "upkeep_records"].includes(table);
        if (words[signedMoments[table]] || asks === "also" || isAnew) doers.set(name, (doers.get(name) ?? new Set()).add(phone.user));
        // A task that is to do again has the note it had before, which is of whoever did it then.
        const isNoted = row.deleted_at === null && (table !== "farm_tasks" || row.completed_at !== null);
        for (const note of [isNoted ? words.note_id : null, asks === "also" ? press : null]) if (note) presses.set(note, phone.user);
        // What is noted of an entry ends what was planned of it as well, under the id of that record (0046_one_work_a_day.sql).
        if (table === "upkeep_records" && !known && row.kind === "done") presses.set(row.id, phone.user);
        // Somebody corrected what they took back, they were asked, and gave their Undo up again. Or they said it once more
        // before the farm had heard of the Undo: they stand for it by the same press then.
        const [had, ...which] = known?.my_word?.split(" ") ?? [];
        const saysOtherwise = words.my_word !== undefined && asks !== "all";
        const isStillGoing = (one) => asks === "back" && [press, ...more].includes(one);
        for (const one of had === "back" && saysOtherwise ? which.filter((note) => !isStillGoing(note)) : []) {
          takenBack.delete(one);
          takenBackThere.delete(`${name} ${one}`);
        }
        // All that is named goes, also when it was "whatever I said of it".
        if (asks === "back") for (const one of [press, ...more]) takenBackThere.add(`${name} ${one}`);
        for (const id of words.noted_with?.split(" ") ?? []) notedTogether.set(turnOfDay(row.id), (notedTogether.get(turnOfDay(row.id)) ?? new Set()).add(id));
        // They were told that the farm keeps a task they had removed, and left it there.
        if (table === "farm_tasks" && known?.deleted_at && row.deleted_at === null) phone.keptTasks.add(row.id);
        if (table === "farm_task_animals") {
          if (row.health_record_id) lineOfCare.set(row.health_record_id, row.id);
          const left = known?.health_record_id;
          if (left && left !== row.health_record_id) {
            const care = now.get(`sheep_health_records ${left}`)?.row;
            if (care?.deleted_at === null) keptApart.add(left);
            // Taken back before this phone had read the care of the tick.
            if (!care) said.add(`sheep_health_records ${left} deleted_at yes`);
          }
        }
      }
      for (const name of before.keys()) if (!now.has(name)) phone.givenUp.add(name);
      return result;
    },
  };
}

const mine = (phone, farm) => ({ farmId: farm.id, userId: phone.user, id: randomUUID() });
// A form opens on what the phone holds, is left open for a moment now and
// then, and saves all it shows.
async function inAForm(phone, opened, change, save) {
  if (!opened) return undefined;
  if (phone.chance() < 0.3) await sleep(phone.chance() * 80);
  return save({ ...opened, ...change, opened });
}
const animalsOf = async (phone, farm, isWanted) => (await flock.readFlock(phone.hand, farm.id)).filter(isWanted);
const isAlive = (animal) => animal.status === "alive" && animal.refused === null;
const anAnimal = async (phone, farm, isWanted = isAlive) => oneOf(phone, await animalsOf(phone, farm, isWanted));
const aTag = (phone) => `T-${upTo(phone, 150)}`;

// What the form was opened with: only what is typed otherwise there is written.
async function theSaleInView(phone, farm, animal) {
  const profile = await flock.readSheepProfile(phone.hand, farm.id, animal.id);
  return { expectedSaleId: profile?.saleId ?? null, ...(profile && { opened: profile }) };
}
async function leaves(phone, farm, kind) {
  const animal = await anAnimal(phone, farm, kind === "sold" ? (one) => one.refused === null && one.status !== "dead" : isAlive);
  if (!animal) return undefined;
  const leaving = { kind, day: aDay(phone, 10), ...(await theSaleInView(phone, farm, animal)) };
  if (!phone.isOwner) return flock.recordLeaving(phone.hand, farm.id, animal.id, leaving);
  const salePrice = maybe(phone, anAmount(phone));
  // A buyer who pays a part of it now, and the rest later.
  const part = kind === "sold" && salePrice !== null && phone.chance() < 0.6;
  const terms = part
    ? { received: Math.floor(salePrice / upTo(phone, 4) / 2), buyer: oneOf(phone, ["Ousmane", "Fatou", null]), due: maybe(phone, aDay(phone, 21, 31)) }
    : null;
  return flock.recordLeaving(phone.hand, farm.id, animal.id, { ...leaving, salePrice, terms });
}

async function aWeight(phone, farm) {
  const animal = await anAnimal(phone, farm);
  return animal && oneOf(phone, await weights.readWeights(phone.hand, farm.id, animal.id));
}

const laterDays = (phone) => ({ nextDueOn: maybe(phone, aDay(phone, 21, 31)), withdrawalUntil: maybe(phone, aDay(phone, 21, 31)) });
async function aCare(phone, farm) {
  const animal = await anAnimal(phone, farm);
  return animal && oneOf(phone, await health.readHealth(phone.hand, farm.id, animal.id));
}
// What something cost is the owner's to say, and is only on their phones. The
// forms ask it with the rest: the first time it is asked, and as it is known.
const newCost = (phone) => phone.isOwner && { cost: { amount: maybe(phone, anAmount(phone)) } };
const costInAForm = (phone, known) => phone.isOwner && { cost: phone.chance() < 0.4 ? newCost(phone).cost : (known ?? { amount: null }), openedCost: known };
async function correctsCare(phone, farm) {
  const opened = await aCare(phone, farm);
  if (!opened) return undefined;
  const { cost, waits } = await health.readHealthCost(phone.hand, opened.id);
  const itsCost = !waits && costInAForm(phone, cost);
  const { review } = opened;
  const answer = review && {
    confirmReview: review,
    nextDueOn: oneOf(phone, [review.wasDue, review.nowDue]) ?? null,
    withdrawalUntil: oneOf(phone, [review.wasUntil, review.nowUntil]) ?? null,
  };
  const change = answer ?? oneOf(phone, [{ notes: aText(phone) }, laterDays(phone), { title: aText(phone) }]);
  const later = (day) => (day !== null && day < (change.day ?? opened.day) ? null : day);
  return inAForm(phone, opened, change, (entry) =>
    health.correctHealth(phone.hand, farm.id, opened.id, {
      ...entry,
      ...itsCost,
      nextDueOn: later(entry.nextDueOn),
      withdrawalUntil: later(entry.withdrawalUntil),
    }),
  );
}

const aMating = async (phone, farm) => oneOf(phone, await breeding.readMatings(phone.hand, farm.id));
async function mates(phone, farm) {
  const ewe = await anAnimal(phone, farm, (animal) => isAlive(animal) && animal.sex === "female");
  const ram = await anAnimal(phone, farm, (animal) => isAlive(animal) && animal.sex === "male");
  if (!ewe) return undefined;
  const matedOn = `2026-07-${String(upTo(phone, 28)).padStart(2, "0")}`;
  return breeding.recordMating(phone.hand, {
    ...mine(phone, farm),
    eweId: ewe.id,
    ramId: ram?.id ?? null,
    matedOn,
    expectedOn: aDay(phone, 5, 25),
    status: oneOf(phone, ["mated", "pregnant"]),
    notes: aText(phone),
  });
}
async function lambs(phone, farm) {
  const mating = oneOf(
    phone,
    (await breeding.readMatings(phone.hand, farm.id)).filter((one) => breeding.awaitsLambing(one)),
  );
  if (!mating) return undefined;
  return breeding.recordBirth(phone.hand, {
    ...mine(phone, farm),
    eweId: mating.ewe.id,
    matingId: mating.id,
    ramId: null,
    lambedOn: aDay(phone, 10),
    stillborn: 0,
    notes: null,
    lambs: [{ id: randomUUID(), tag: aTag(phone), sex: "female", weight: { id: randomUUID(), kilograms: upTo(phone, 6) } }],
  });
}

const aTask = async (phone, farm) => oneOf(phone, await tasks.readTasks(phone.hand, farm.id));
// Its hour, its reminder, how often it comes back, who does it.
const beside = (phone, farm) => ({
  dueAt: maybe(phone, oneOf(phone, ["06:30", "09:00", "17:45"])),
  remindBefore: maybe(phone, oneOf(phone, [0, 30, 1440])),
  repeatDays: maybe(phone, oneOf(phone, [1, 3, 7])),
  isImportant: phone.chance() < 0.3,
  assignedTo: maybe(phone, oneOf(phone, [farm.owner, ...farm.workers])),
});
const aPlan = (phone, farm) => ({
  title: aText(phone),
  species: "sheep",
  dueOn: aDay(phone),
  notes: null,
  plan: beside(phone, farm),
  ...oneOf(phone, [
    { kind: "general", health: null },
    { kind: "cleaning", health: null, plan: tasks.noPlan },
    { kind: "health", health: { kind: oneOf(phone, ["treatment", "vaccination"]), title: aText(phone), ...laterDays(phone) } },
    { kind: "health", health: { kind: "deworming", title: aText(phone), ...laterDays(phone) } },
  ]),
});
async function plansATask(phone, farm) {
  // One thing to do, or the same thing for several animals.
  const animals = phone.chance() < 0.4 ? [] : (await animalsOf(phone, farm, isAlive)).filter(() => phone.chance() < 0.6).slice(0, 6);
  return tasks.createTask(phone.hand, {
    ...mine(phone, farm),
    ...aPlan(phone, farm),
    animals: animals.map((animal) => ({ id: randomUUID(), sheepId: animal.id })),
  });
}
async function onAList(phone, farm, isDone) {
  const task = await aTask(phone, farm);
  const opened = task && (await tasks.readTaskEntry(phone.hand, farm.id, task.id));
  return opened && { task, lines: opened.list.filter((line) => (line.doneAt !== null) === isDone).map((line) => line.id) };
}
async function ticks(phone, farm) {
  const found = await onAList(phone, farm, false);
  if (!found?.lines.length) return undefined;
  const rowIds = phone.chance() < 0.3 ? found.lines : [oneOf(phone, found.lines)];
  const { farmId, userId } = mine(phone, farm);
  return tasks.tickAnimals(phone.hand, { farmId, userId, taskId: found.task.id, rowIds, today: aDay(phone, 14, 16), newId: randomUUID });
}
async function unticks(phone, farm) {
  const found = await onAList(phone, farm, true);
  return found?.lines.length ? tasks.untickAnimal(phone.hand, farm.id, oneOf(phone, found.lines)) : undefined;
}

const aFeed = async (phone, farm) => oneOf(phone, await feed.readFeedItems(phone.hand, farm.id));
const aMovement = async (phone, farm) => oneOf(phone, await feed.readFeedMovements(phone.hand, farm.id));
// Where something of a stock belongs in its day: as it is noted, or beside the last count of that day, or nobody has said.
const inItsDay = (phone) => oneOf(phone, ["now", "now", "before", "after", "unknown"]);
// Most of it is of the last days, so that some is of the very day of a count.
const aStockDay = (phone) => aDay(phone, phone.chance() < 0.3 ? 1 : 15);
async function movesFeed(phone, farm, kind) {
  const item = await aFeed(phone, farm);
  if (!item) return undefined;
  const cost = kind === "purchase" && phone.isOwner ? maybe(phone, anAmount(phone)) : null;
  return feed.recordMovement(phone.hand, {
    ...mine(phone, farm),
    itemId: item.id,
    kind,
    quantity: aQuantity(phone),
    day: aStockDay(phone),
    order: inItsDay(phone),
    species: null,
    cost,
    notes: null,
  });
}
// What is there of a stock. It is counted for the first time, under an id that every phone gives it, and left to whoever has
// made it known by then. Or once more, whatever is known of it.
const whatIsThere = (phone) => ({ onHand: phone.chance() < 0.2 ? 0 : aQuantity(phone), day: aStockDay(phone), order: inItsDay(phone) });
const aCount = (phone, farm, item) => {
  const { id, ...who } = mine(phone, farm);
  return { ...who, itemId: item.id, ...(phone.chance() < 0.6 && { id }), ...whatIsThere(phone) };
};
async function countsFeed(phone, farm) {
  const item = await aFeed(phone, farm);
  return item && feed.countFeed(phone.hand, aCount(phone, farm, item));
}
async function countsSupply(phone, farm) {
  const item = await anUpkeep(phone, farm, ["supply"]);
  return item && upkeep.countSupply(phone.hand, aCount(phone, farm, item));
}
async function correctsMovement(phone, farm) {
  const movement = await aMovement(phone, farm);
  if (!movement) return undefined;
  // A count has a form of its own, which asks what was there.
  if (movement.isCount) {
    const opened = await feed.readFeedMovement(phone.hand, farm.id, movement.id);
    return opened && feed.correctCount(phone.hand, farm.id, { opened, ...whatIsThere(phone) });
  }
  const changes = [{ quantity: aQuantity(phone) }, { day: aDay(phone) }, { notes: aText(phone) }, { order: inItsDay(phone) }];
  if (phone.isOwner && movement.kind === "purchase") changes.push({ cost: anAmount(phone) }, { cost: null });
  return inAForm(phone, await feed.readFeedMovement(phone.hand, farm.id, movement.id), oneOf(phone, changes), (entry) =>
    feed.correctMovement(phone.hand, farm.id, movement.id, entry),
  );
}

// What is given together: a list of feeds, each with how much. What is given in one has an id that
// follows from it and from the day, so several phones can write the same rows.
const aRound = async (phone, farm) =>
  oneOf(
    phone,
    (await feeding.readFeedRounds(phone.hand, farm.id)).filter((round) => round.refused === null && round.lines.length > 0),
  );
async function someFeeds(phone, farm, most) {
  const items = (await feed.readFeedItems(phone.hand, farm.id)).filter((item) => item.refused === null);
  return items.sort(() => phone.chance() - 0.5).slice(0, upTo(phone, most));
}
async function keepsARound(phone, farm) {
  const items = await someFeeds(phone, farm, 3);
  if (items.length === 0) return undefined;
  const lines = items.map((item) => ({ itemId: item.id, quantity: aQuantity(phone) }));
  return feeding.createRound(phone.hand, { ...mine(phone, farm), name: aText(phone), species: null, notes: maybe(phone, aText(phone)), lines });
}
async function correctsARound(phone, farm) {
  const round = await aRound(phone, farm);
  if (!round) return undefined;
  const lines = round.lines.map(({ itemId, quantity }) => ({ itemId, quantity }));
  const [more] = (await someFeeds(phone, farm, 3)).filter((item) => !lines.some((line) => line.itemId === item.id));
  const changes = [
    { name: aText(phone) },
    { notes: aText(phone) },
    { lines: lines.map((line, place) => (place === 0 ? { ...line, quantity: aQuantity(phone) } : line)) },
    { lines: lines.toReversed() },
  ];
  if (more) changes.push({ lines: [...lines, { itemId: more.id, quantity: aQuantity(phone) }] });
  if (lines.length > 1) changes.push({ lines: lines.slice(1) });
  const opened = { name: round.name, species: round.species, notes: round.notes, lines };
  return inAForm(phone, opened, oneOf(phone, changes), (entry) => feeding.correctRound(phone.hand, farm.id, round.id, entry));
}
// "Undo" is there for a moment after a press. Meanwhile the sync goes on, and others do the same thing.
async function maybeTakesThatBack(phone, press, undo) {
  if (phone.chance() > 0.3) return;
  await sleep(phone.chance() * 600);
  const answer = await undo(phone.hand);
  if (answer.ok) takenBack.add(press);
  doings["presses Undo"] ??= {};
  count(doings["presses Undo"], answer.ok ? (answer.stays ? "another one noted it too" : "done") : answer.error);
}
// Of a round, or of what the day before had; most often as much as it says.
async function gives(phone, farm, portions, day) {
  if (portions.length === 0) return undefined;
  const given = portions.map(({ base, itemId, quantity }) => ({ base, itemId, quantity: phone.chance() < 0.2 ? aQuantity(phone) : quantity, species: null }));
  const note = randomUUID();
  const answer = await feeding.givePortions(phone.hand, { farmId: farm.id, userId: phone.user, day, portions: given, noteId: note });
  if (answer.ok) {
    const press = { note, quantities: given.map(({ quantity }) => quantity) };
    await maybeTakesThatBack(phone, note, (db) => feeding.removeFeedings(db, farm.id, answer.ids, press));
  }
  return answer;
}
// Finishes a task by one press, or by two before the list shows it.
async function finishes(phone, farm, task) {
  const note = randomUUID();
  if (phone.chance() < 0.2) await tasks.completeTask(phone.hand, farm.id, task.id, true, undefined, randomUUID());
  const answer = await tasks.completeTask(phone.hand, farm.id, task.id, true, undefined, note);
  // The screen takes back the press that stands for them.
  const press = answer.note ?? note;
  if (answer.ok) await maybeTakesThatBack(phone, press, (db) => tasks.completeTask(db, farm.id, task.id, false, undefined, press));
  return answer;
}
// What was to do once for some of the sheep is done regularly from now on.
async function makesRegular(phone, farm) {
  const task = oneOf(
    phone,
    (await tasks.readTasks(phone.hand, farm.id)).filter((one) => one.kind === "cleaning" && one.refused === null && one.animals.total > 0),
  );
  const opened = task && (await tasks.readTaskEntry(phone.hand, farm.id, task.id));
  // The last sheep of the list can have been sold since the list of the tasks was read: the form asks for one then, and saves nothing.
  if (!opened || opened.list.length === 0) return undefined;
  if (phone.chance() < 0.3) await sleep(phone.chance() * 80);
  const picked = opened.list.map(({ sheepId }) => sheepId);
  // Often as the form proposes it: then somebody else can do the very same.
  const usual = { everyDays: 14, day: opened.dueOn };
  const values = { everyDays: upTo(phone, 15), day: aDay(phone), ...(phone.chance() < 0.6 && usual) };
  return makeRegular(phone.hand, handOf(phone, farm, theDay), opened, {
    ...{ flockGroup: "picked", name: opened.title, species: "sheep", picked, notes: null },
    ...values,
  });
}

// The day the lists are looked at in the end.
const theDay = "2026-12-20";
const upkeepKinds = ["equipment", "cleaning", "supply"];
async function anUpkeep(phone, farm, kinds = upkeepKinds) {
  const all = [];
  for (const kind of kinds) {
    const overview = await upkeep.readUpkeepOverview(phone.hand, farm.id, kind, "2026-12-20");
    all.push(...overview.inUse, ...overview.stopped);
  }
  return oneOf(phone, all);
}
// What a tool cost, with the day it was bought, or that nobody knows it.
const aPrice = (phone) => (phone.chance() < 0.7 ? { amount: anAmount(phone), boughtOn: aDay(phone) } : { amount: null });
const newUpkeep = (phone, farm) => {
  const kind = oneOf(phone, upkeepKinds);
  const values = { ...mine(phone, farm), kind, name: aText(phone), species: null, firstDueOn: aDay(phone), notes: null };
  const price = kind === "equipment" && phone.isOwner && { price: aPrice(phone) };
  if (kind !== "supply") return upkeep.createUpkeepItem(phone.hand, { ...values, everyDays: upTo(phone, 30), ...price });
  const openingStock = { recordId: randomUUID(), quantity: aQuantity(phone), day: aDay(phone), ...newCost(phone) };
  const stock = { everyDays: null, unit: "L", lowStock: maybe(phone, aQuantity(phone)), ...(phone.chance() < 0.7 && { openingStock }) };
  return upkeep.createUpkeepItem(phone.hand, { ...values, ...stock });
};
const entryOf = async (phone, farm) => {
  const item = await anUpkeep(phone, farm);
  return item && upkeep.readUpkeepEntry(phone.hand, farm.id, item.id, "2026-12-20");
};
async function correctsUpkeep(phone, farm) {
  const opened = await entryOf(phone, farm);
  const ofItsKind = opened?.kind === "supply" ? [{ unit: aText(phone) }, { lowStock: aQuantity(phone) }] : [{ everyDays: upTo(phone, 90) }];
  const change = oneOf(phone, [{ name: aText(phone) }, { notes: aText(phone) }, ...ofItsKind]);
  const known = opened?.kind === "equipment" && phone.isOwner ? await readCost(phone.hand, opened.id) : undefined;
  const price = known !== undefined && { price: phone.chance() < 0.4 ? aPrice(phone) : (known ?? { amount: null }), openedPrice: known };
  return inAForm(phone, opened, change, (entry) => upkeep.correctUpkeepItem(phone.hand, farm.id, opened.id, { ...entry, ...price }));
}
async function notesUpkeep(phone, farm) {
  const item = await anUpkeep(phone, farm);
  if (!item) return undefined;
  const act = oneOf(phone, { equipment: ["done", "problem", "repair"], cleaning: ["done"], supply: ["purchase", "usage", "usage"] }[item.kind]);
  const quantity = item.kind === "supply" ? aQuantity(phone) : null;
  const what = { act, day: quantity === null ? aDay(phone) : aStockDay(phone), quantity, ...(quantity !== null && { order: inItsDay(phone) }) };
  const note = { ...mine(phone, farm), itemId: item.id, ...what, notes: maybe(phone, aText(phone)), isUrgent: phone.chance() < 0.4 };
  return upkeep.recordUpkeep(phone.hand, { ...note, ...(hasCost(item.kind, act) && newCost(phone)) });
}
// A service, a repair and a purchase are paid for.
const hasCost = (kind, act) => act === "repair" || act === "purchase" || (act === "done" && kind === "equipment");
async function correctsNote(phone, farm) {
  const record = oneOf(phone, (await entryOf(phone, farm))?.records ?? []);
  if (!record) return undefined;
  const ofAStock = [{ quantity: aQuantity(phone) }, { order: inItsDay(phone) }];
  const changes = [{ day: aDay(phone) }, { notes: aText(phone) }, ...(record.quantity === null ? [] : ofAStock)];
  const opened = await upkeep.readUpkeepRecord(phone.hand, farm.id, record.id);
  if (opened?.onHand !== undefined) return upkeep.correctSupplyCount(phone.hand, farm.id, { opened, ...whatIsThere(phone) });
  const itsCost = opened && hasCost(opened.item.kind, opened.act) && costInAForm(phone, await readCost(phone.hand, record.id));
  return inAForm(phone, opened, oneOf(phone, changes), (entry) => upkeep.correctUpkeepRecord(phone.hand, farm.id, record.id, { ...entry, ...itsCost }));
}
async function removesNote(phone, farm) {
  const record = oneOf(phone, (await entryOf(phone, farm))?.records ?? []);
  return record && upkeep.removeUpkeepRecord(phone.hand, farm.id, record.id);
}

// The sheep that are washed together, on a day of the last weeks.
const handOf = (phone, farm, today) => ({ farmId: farm.id, userId: phone.user, today, newId: randomUUID });
async function aWashing(phone, farm, today) {
  const one = oneOf(phone, await washing.readWashings(phone.hand, farm.id, today));
  return one && washing.readWashing(phone.hand, farm.id, one.id, today);
}
async function newWashing(phone, farm) {
  const flockGroup = oneOf(phone, upkeep.flockGroups);
  const chosen = flockGroup === "picked" ? (await animalsOf(phone, farm, isAlive)).filter(() => phone.chance() < 0.5) : [];
  if (flockGroup === "picked" && chosen.length === 0) return undefined;
  return upkeep.createUpkeepItem(phone.hand, {
    ...mine(phone, farm),
    kind: "washing",
    name: maybe(phone, aText(phone)) ?? "",
    species: "sheep",
    flockGroup,
    everyDays: maybe(phone, upTo(phone, 15)),
    firstDueOn: aDay(phone),
    notes: null,
    ...(chosen.length > 0 && { picks: chosen.map((animal) => ({ id: randomUUID(), sheepId: animal.id })) }),
  });
}
async function correctsWashing(phone, farm) {
  const opened = await aWashing(phone, farm, theDay);
  if (!opened) return undefined;
  const animal = await anAnimal(phone, farm);
  const picks = {
    added: animal ? [{ id: randomUUID(), sheepId: animal.id }] : [],
    removed: phone.chance() < 0.3 ? opened.picked.slice(0, 1) : [],
  };
  const change = oneOf(phone, [
    { name: aText(phone) },
    { notes: aText(phone) },
    { everyDays: upTo(phone, 15) },
    { flockGroup: oneOf(phone, upkeep.flockGroups) },
    { flockGroup: "picked", picks },
  ]);
  return inAForm(phone, opened, change, (entry) => upkeep.correctUpkeepItem(phone.hand, farm.id, opened.id, entry));
}
async function washes(phone, farm) {
  const today = aDay(phone, 12);
  const one = await aWashing(phone, farm, today);
  const left = one?.list.filter((animal) => animal.wash === null).map((animal) => animal.sheepId) ?? [];
  if (left.length === 0) return undefined;
  const some = phone.chance() < 0.3 ? left : left.filter(() => phone.chance() < 0.4);
  return washing.washSheep(phone.hand, handOf(phone, farm, today), one.id, some, today);
}
async function unwashes(phone, farm) {
  const today = aDay(phone, 12);
  const one = await aWashing(phone, farm, today);
  const animal = oneOf(phone, one?.list.filter((line) => line.wash !== null) ?? []);
  return animal && washing.unwashSheep(phone.hand, handOf(phone, farm, today), one.id, animal.sheepId);
}
async function endsAWashing(phone, farm) {
  const today = aDay(phone, 12);
  const one = await aWashing(phone, farm, today);
  if (!one) return undefined;
  if (phone.chance() < 0.4) return washing.finishWashing(phone.hand, handOf(phone, farm, today), one.id);
  return washing.washAllOn(phone.hand, handOf(phone, farm, theDay), one.id, { day: today, notes: maybe(phone, aText(phone)) });
}
async function changesATime(phone, farm) {
  const one = await aWashing(phone, farm, theDay);
  const time = oneOf(phone, one?.times ?? []);
  if (!time) return undefined;
  if (phone.chance() < 0.4) return washing.removeTime(phone.hand, handOf(phone, farm, theDay), one.id, time.day);
  const change = oneOf(phone, [{ day: aDay(phone) }, { notes: aText(phone) }]);
  return inAForm(phone, { day: time.day, notes: time.notes }, change, (entry) => washing.correctTime(phone.hand, handOf(phone, farm, theDay), one.id, entry));
}
async function aWash(phone, farm) {
  const animal = await anAnimal(phone, farm);
  return animal && oneOf(phone, (await washing.readSheepWashing(phone.hand, farm.id, animal.id, theDay)).washes);
}

// What the server refused is given up: the farm's version is taken.
const takesTheFarms = {
  farm_members: (db, row) => members.undoMemberChange(db, row.farm_id, row.user_id),
  sheep: (db, row) => flock.undoSheepChange(db, row.id),
  sheep_weight_records: (db, row) => weights.undoWeightChange(db, row.id),
  sheep_health_records: (db, row) => health.undoHealthChange(db, row.id),
  sheep_matings: (db, row) => breeding.undoMatingChange(db, row.id),
  farm_tasks: (db, row) => tasks.undoTaskChange(db, row.id),
  feed_items: (db, row) => feed.undoFeedItemChange(db, row.id),
  feed_movements: (db, row) => feed.undoMovementChange(db, row.id),
  // The lines of a round are part of it.
  feed_rounds: (db, row) => feeding.undoRoundChange(db, row.id),
  feed_round_items: (db, row) => feeding.undoRoundChange(db, row.round_id),
  upkeep_items: (db, row) => upkeep.undoUpkeepItemChange(db, row.id),
  upkeep_records: (db, row) => upkeep.undoUpkeepRecordChange(db, row.id),
  // The sheep that are picked are part of their washing.
  upkeep_item_animals: (db, row) => upkeep.undoUpkeepItemChange(db, row.item_id),
  sheep_washes: (db, row) => washing.undoWashChange(db, row.id),
};
async function settlesARefusal(phone, farm, { insists = false, keeps = true } = {}) {
  // An amount and a tick are settled in one place, one after the other.
  const conflict = await reviewConflict(phone.hand, farm.id, phone.isOwner);
  if (conflict?.care && keeps && phone.chance() < 0.3) return { ok: await keepReportedCare(phone.hand, farm.id, conflict) };
  // Two phones of the owner said something else of one amount: theirs is right, or the other one.
  if (conflict?.choice && insists && phone.chance() < 0.5) return { ok: await keepAmount(phone.hand, farm.id, conflict) };
  if (conflict && ["check", "price", "feed", "entry"].includes(conflict.type)) return { ok: await restoreConflict(phone.hand, farm.id, conflict) };
  for (const [table, takesIt] of Object.entries(takesTheFarms)) {
    const row = await phone.hand.first(`select * from ${table} where local_state = 'refused' and farm_id = ? limit 1`, [farm.id]);
    if (row) return { ok: await takesIt(phone.hand, row) };
  }
  return undefined;
}

// How often each thing comes to mind.
const habits = [];
const habit = (often, name, act) => habits.push({ often, name, act });

// Before most of what is noted of an animal, in the middle of it, or not known.
const aBirthDay = (phone) => oneOf(phone, [null, null, "2024-03-01", "2025-06-15", "2026-07-10", "2026-07-20", "2026-12-03", "2026-12-12"]);
habit(3, "enters an animal", (phone, farm) => {
  const birthDay = phone.chance() < 0.5 ? "2025-01-01" : null;
  const values = { ...mine(phone, farm), tag: aTag(phone), sex: oneOf(phone, ["female", "female", "male"]), name: aText(phone), birthDay };
  return flock.createSheep(phone.hand, phone.isOwner ? { ...values, purchasePrice: maybe(phone, anAmount(phone)) } : values);
});
habit(8, "corrects an animal", async (phone, farm) => {
  const animal = await anAnimal(phone, farm, () => true);
  if (!animal) return undefined;
  const parent = async (sex) => (await anAnimal(phone, farm, (one) => isAlive(one) && one.sex === sex && one.id !== animal.id))?.id ?? null;
  const changes = [
    { name: aText(phone) },
    { breed: aText(phone) },
    { notes: aText(phone) },
    { heightCm: (400 + upTo(phone, 400)) / 10 },
    { tag: aTag(phone) },
    { birthDay: aBirthDay(phone) },
    { birthDay: aBirthDay(phone) },
    { sireId: await parent("male") },
    { damId: await parent("female") },
    ...(phone.isOwner ? [{ purchasePrice: anAmount(phone) }, { purchasePrice: null }] : []),
  ];
  return inAForm(phone, await flock.readSheepEntry(phone.hand, farm.id, animal.id), oneOf(phone, changes), (entry) => {
    if (!phone.isOwner) delete entry.purchasePrice;
    return flock.correctSheep(phone.hand, farm.id, animal.id, entry);
  });
});
habit(4, "sells an animal", (phone, farm) => leaves(phone, farm, "sold"));
habit(0.5, "loses an animal", (phone, farm) => leaves(phone, farm, "dead"));
habit(2, "takes an animal back", async (phone, farm) => {
  const animal = await anAnimal(phone, farm, (one) => one.status !== "alive" && one.refused === null);
  if (!animal) return undefined;
  return flock.putBackInFlock(phone.hand, farm.id, animal.id, { clearSalePrice: phone.isOwner, ...(await theSaleInView(phone, farm, animal)) });
});
habit(0.3, "removes an animal", async (phone, farm) => {
  const animal = await anAnimal(phone, farm);
  return animal && flock.removeSheep(phone.hand, farm.id, animal.id);
});

habit(6, "weighs", async (phone, farm) => {
  const animal = await anAnimal(phone, farm);
  return (
    animal && weights.noteWeight(phone.hand, { ...mine(phone, farm), sheepId: animal.id, day: aDay(phone, 1, 6), kilograms: (200 + upTo(phone, 500)) / 10 })
  );
});
habit(3, "corrects a weight", async (phone, farm) => {
  const weight = await aWeight(phone, farm);
  return weight && weights.correctWeight(phone.hand, farm.id, weight.id, { day: aDay(phone, 1, 6), kilograms: (200 + upTo(phone, 500)) / 10 });
});
habit(1, "removes a weight", async (phone, farm) => {
  const weight = await aWeight(phone, farm);
  return weight && weights.removeWeight(phone.hand, farm.id, weight.id);
});

habit(4, "gives care", async (phone, farm) => {
  const animal = await anAnimal(phone, farm);
  const care = { kind: oneOf(phone, health.healthKinds), title: aText(phone), day: aDay(phone), notes: null, ...laterDays(phone), ...newCost(phone) };
  if (phone.chance() < 0.3) care.isEmergency = true;
  return animal && health.recordHealth(phone.hand, { ...mine(phone, farm), sheepId: animal.id, ...care });
});
habit(5, "corrects care", correctsCare);
habit(3, "says that an emergency is over", async (phone, farm) => {
  const all = Object.values(Object.fromEntries(await health.readHealthOfAll(phone.hand, farm.id))).flat();
  const care = oneOf(
    phone,
    all.filter((one) => one.emergency === "open"),
  );
  return care && health.endEmergency(phone.hand, farm.id, care.id);
});
habit(1, "removes care", async (phone, farm) => {
  const care = await aCare(phone, farm);
  return care && health.removeHealth(phone.hand, farm.id, care.id);
});

habit(2, "notes a mating", mates);
habit(3, "corrects a mating", async (phone, farm) => {
  const opened = await aMating(phone, farm);
  const change = oneOf(phone, [{ notes: aText(phone) }, { expectedOn: aDay(phone, 5, 25) }, { status: oneOf(phone, ["mated", "pregnant", "failed"]) }]);
  // The form of a ewe that has lambed says nothing of that: it is not its to change.
  return inAForm(phone, opened, change, (entry) =>
    breeding.correctMating(phone.hand, farm.id, opened.id, entry.status === "lambed" ? { ...entry, status: "mated" } : entry),
  );
});
habit(1, "notes a birth", lambs);
habit(0.5, "removes a mating", async (phone, farm) => {
  const mating = await aMating(phone, farm);
  return mating && breeding.removeMating(phone.hand, farm.id, mating.id);
});

habit(2, "plans a task", plansATask);
habit(3, "corrects a task", async (phone, farm) => {
  const task = await aTask(phone, farm);
  const opened = task && (await tasks.readTaskEntry(phone.hand, farm.id, task.id));
  const change = oneOf(phone, [{ title: aText(phone) }, { dueOn: aDay(phone) }, { notes: aText(phone) }, { plan: beside(phone, farm) }, aPlan(phone, farm)]);
  return inAForm(phone, opened, change, (entry) => tasks.correctTask(phone.hand, farm.id, task.id, entry));
});
habit(10, "ticks", ticks);
habit(4, "takes a tick back", unticks);
habit(6, "finishes a task", async (phone, farm) => {
  const task = await aTask(phone, farm);
  if (!task) return undefined;
  if (phone.chance() < 0.7) return finishes(phone, farm, task);
  return phone.chance() < 0.5 ? tasks.completeTask(phone.hand, farm.id, task.id, false) : tasks.reopenTask(phone.hand, farm.id, task.id);
});
habit(3, "makes a list regular", makesRegular);
// Several people do the same one, take it back, and go on to the next.
const comeBack = async (phone, farm) => (await tasks.readTasks(phone.hand, farm.id)).filter((one) => one.repeatDays !== null && one.animals.total === 0);
habit(2, "plans one thing to do that comes back", (phone, farm) =>
  tasks.createTask(phone.hand, {
    ...mine(phone, farm),
    ...{ title: aText(phone), species: null, kind: "general", health: null, dueOn: aDay(phone), notes: null, animals: [] },
    plan: { ...beside(phone, farm), repeatDays: oneOf(phone, [1, 3, 7]) },
  }),
);
habit(8, "does one that comes back, or takes it back", async (phone, farm) => {
  const task = oneOf(phone, await comeBack(phone, farm));
  if (!task) return undefined;
  return task.completedAt === null || phone.chance() < 0.2 ? finishes(phone, farm, task) : tasks.completeTask(phone.hand, farm.id, task.id, false);
});
habit(1, "removes one that comes back", async (phone, farm) => {
  const task = oneOf(phone, await comeBack(phone, farm));
  return task && tasks.removeTask(phone.hand, farm.id, task.id);
});
habit(0.5, "removes a task", async (phone, farm) => {
  const task = await aTask(phone, farm);
  return task && tasks.removeTask(phone.hand, farm.id, task.id);
});

habit(1, "enters a feed", (phone, farm) => {
  const opening = { movementId: randomUUID(), quantity: aQuantity(phone), day: aDay(phone), ...(phone.isOwner && { cost: anAmount(phone) }) };
  const values = { ...mine(phone, farm), name: aText(phone), unit: "kg", species: null, lowStockDays: upTo(phone, 20), notes: null };
  // Some leave out what there is of it.
  return feed.createFeedItem(phone.hand, { ...values, ...(phone.chance() < 0.6 && { openingStock: opening }) });
});
habit(3, "counts what there is of a feed", countsFeed);
habit(2, "corrects a feed", async (phone, farm) => {
  const item = await aFeed(phone, farm);
  const opened = item && (await feed.readFeedItem(phone.hand, farm.id, item.id));
  const change = oneOf(phone, [
    { name: aText(phone) },
    { unit: aText(phone) },
    { lowStockDays: upTo(phone, 60) },
    { notes: aText(phone) },
    { pack: maybe(phone, { unit: aText(phone), size: aQuantity(phone) }) },
  ]);
  return inAForm(phone, opened, change, (entry) => feed.correctFeedItem(phone.hand, farm.id, item.id, entry));
});
habit(1, "stops a feed, or takes it up again", async (phone, farm) => {
  const item = await aFeed(phone, farm);
  if (!item) return undefined;
  return phone.chance() < 0.5 ? feed.stopFeedItem(phone.hand, farm.id, item.id, aDay(phone)) : feed.resumeFeedItem(phone.hand, farm.id, item.id);
});
habit(0.3, "removes a feed", async (phone, farm) => {
  const item = await aFeed(phone, farm);
  return item && feed.removeFeedItem(phone.hand, farm.id, item.id);
});
habit(4, "buys feed", (phone, farm) => movesFeed(phone, farm, "purchase"));
habit(6, "feeds", (phone, farm) => movesFeed(phone, farm, "usage"));
habit(4, "corrects a movement of feed", correctsMovement);
habit(1, "removes a movement of feed", async (phone, farm) => {
  const movement = await aMovement(phone, farm);
  return movement && feed.removeMovement(phone.hand, farm.id, movement.id);
});
habit(1, "keeps a round of feedings", keepsARound);
habit(3, "corrects a round", correctsARound);
habit(0.3, "deletes a round", async (phone, farm) => {
  const round = await aRound(phone, farm);
  return round && feeding.removeRound(phone.hand, farm.id, round.id);
});
habit(6, "gives a round", async (phone, farm) => {
  const round = await aRound(phone, farm);
  // Few days, so that several people give the same round of the same day.
  return (
    round &&
    gives(
      phone,
      farm,
      round.lines.map(({ id, itemId, quantity }) => ({ base: id, itemId, quantity })),
      aDay(phone, 16, 20),
    )
  );
});
habit(2, "gives what the day before had", async (phone, farm) => {
  const day = aDay(phone, 17, 20);
  return gives(phone, farm, await feeding.readYesterday(phone.hand, farm.id, day), day);
});
habit(1, "takes back what was given", async (phone, farm) => {
  const fed = await feeding.readFedOn(phone.hand, farm.id, aDay(phone, 16, 20));
  return fed.length > 0
    ? feeding.removeFeedings(
        phone.hand,
        farm.id,
        fed.slice(0, 2).map(({ id }) => id),
      )
    : undefined;
});

habit(2, "enters a tool, a cleaning or a supply", newUpkeep);
habit(5, "corrects a tool, a cleaning or a supply", correctsUpkeep);
habit(2, "stops one, or takes it up again", async (phone, farm) => {
  const item = await anUpkeep(phone, farm);
  if (!item) return undefined;
  return phone.chance() < 0.5 ? upkeep.stopUpkeepItem(phone.hand, farm.id, item.id, aDay(phone)) : upkeep.resumeUpkeepItem(phone.hand, farm.id, item.id);
});
habit(0.5, "removes one", async (phone, farm) => {
  const item = await anUpkeep(phone, farm);
  return item && upkeep.removeUpkeepItem(phone.hand, farm.id, item.id);
});
habit(10, "notes a service, a cleaning, a purchase or a usage", notesUpkeep);
habit(2, "counts what there is of a supply", countsSupply);
habit(4, "says in one press that it was done", async (phone, farm) => {
  const item = await anUpkeep(phone, farm, ["equipment", "cleaning"]);
  const need = item?.kind === "equipment" ? oneOf(phone, ["done", "repair"]) : "done";
  return item && upkeep.markUpkeepDone(phone.hand, { ...mine(phone, farm), itemId: item.id, need, day: aDay(phone, 18) });
});
habit(2, "takes that back", async (phone, farm) => {
  const done = oneOf(phone, await upkeep.readUpkeepDone(phone.hand, farm.id, "2026-12-20"));
  return done && upkeep.undoUpkeepEntries(phone.hand, farm.id, done);
});
habit(5, "corrects a note", correctsNote);
habit(2, "removes a note", removesNote);
// For one more day, from what was done: in English on one phone, and in French on another one. There are few days, so that
// several people plan the same. What somebody thinks of beside it, an hour or a person, they say on the task that is there.
const onceMore = {
  cleaning: { kind: "cleaning", titles: ["Clean: ", "Nettoyer : "] },
  equipment: { kind: "maintenance", titles: ["Service: ", "Entretenir : "] },
};
const fewDays = (phone) => aDay(phone, 18, 20);
habit(6, "plans a cleaning or a service for one more day", async (phone, farm) => {
  const item = await anUpkeep(phone, farm, ["cleaning", "equipment"]);
  if (!item) return undefined;
  const { kind, titles } = onceMore[item.kind];
  // Two that say the opposite, and one is a part of the other.
  const notes = oneOf(phone, [null, aText(phone), "move the mats", "do not move the mats"]);
  const values = { title: `${titles[phone.place % 2]}${item.name}`, kind, species: item.species, dueOn: fewDays(phone), notes };
  return tasks.createTask(phone.hand, { ...mine(phone, farm), ...values, health: null, animals: [], planned: { item: item.id, act: "done" } });
});
habit(8, "puts off what was planned, does it, takes that back or removes it", async (phone, farm) => {
  const task = oneOf(
    phone,
    (await tasks.readTasks(phone.hand, farm.id)).filter((one) => one.planned !== null),
  );
  if (!task) return undefined;
  if (task.completedAt !== null && phone.chance() < 0.7) return tasks.reopenTask(phone.hand, farm.id, task.id);
  const what = phone.chance();
  if (what < 0.3) return finishes(phone, farm, task);
  if (what < 0.45) return tasks.removeTask(phone.hand, farm.id, task.id);
  const change = oneOf(phone, [{ dueOn: fewDays(phone) }, { dueOn: fewDays(phone) }, { notes: aText(phone) }, { plan: beside(phone, farm) }]);
  return inAForm(phone, await tasks.readTaskEntry(phone.hand, farm.id, task.id), change, (entry) => tasks.correctTask(phone.hand, farm.id, task.id, entry));
});

// Then the two are one thing to do, until somebody changes either of their days.
habit(6, "makes one come back on the very day for which somebody planned it", async (phone, farm) => {
  const open = (await tasks.readTasks(phone.hand, farm.id)).filter((one) => one.planned?.act === "done" && one.completedAt === null);
  const task = oneOf(phone, open);
  const opened = task && (await upkeep.readUpkeepEntry(phone.hand, farm.id, task.planned.item, theDay));
  const everyDays = opened?.lastDoneOn ? daysBetween(opened.lastDoneOn, task.dueOn) : 0;
  return everyDays > 0 ? inAForm(phone, opened, { everyDays }, (entry) => upkeep.correctUpkeepItem(phone.hand, farm.id, opened.id, entry)) : undefined;
});

habit(1, "enters a washing", newWashing);
habit(3, "corrects a washing", correctsWashing);
habit(1, "stops a washing, or takes it up again", async (phone, farm) => {
  const one = await aWashing(phone, farm, theDay);
  if (!one) return undefined;
  return phone.chance() < 0.4 ? upkeep.stopUpkeepItem(phone.hand, farm.id, one.id, aDay(phone)) : upkeep.resumeUpkeepItem(phone.hand, farm.id, one.id);
});
habit(0.3, "removes a washing", async (phone, farm) => {
  const one = await aWashing(phone, farm, theDay);
  return one && upkeep.removeUpkeepItem(phone.hand, farm.id, one.id);
});
habit(12, "washes some of the sheep", washes);
habit(4, "takes a wash back", unwashes);
habit(3, "ends a washing, or washes all of them", endsAWashing);
habit(3, "corrects a day of washing, or removes it", changesATime);
habit(4, "washes one sheep", async (phone, farm) => {
  const animal = await anAnimal(phone, farm);
  const version = { day: aDay(phone), notes: maybe(phone, aText(phone)) };
  return animal && washing.noteWash(phone.hand, handOf(phone, farm, theDay), animal.id, version);
});
habit(3, "corrects a wash", async (phone, farm) => {
  const wash = await aWash(phone, farm);
  const change = oneOf(phone, [{ day: aDay(phone) }, { notes: aText(phone) }]);
  return inAForm(phone, wash && (await washing.readSheepWash(phone.hand, farm.id, wash.id)), change, (entry) =>
    washing.correctWash(phone.hand, handOf(phone, farm, theDay), wash.id, entry),
  );
});
habit(1, "removes a wash", async (phone, farm) => {
  const wash = await aWash(phone, farm);
  return wash && washing.removeWash(phone.hand, handOf(phone, farm, theDay), wash.id);
});

habit(3, "chooses what to be told", async (phone, farm) => {
  const isWanted = phone.chance() < 0.5;
  const change = oneOf(phone, [
    { urgent: isWanted },
    { about: { [oneOf(phone, ["health", "stocks", "tasks"])]: isWanted } },
    { days: { [oneOf(phone, ["health", "breeding"])]: upTo(phone, 14) } },
    { morningAt: oneOf(phone, ["05:30", "07:00", "20:15"]) },
    { quiet: isWanted ? { from: "21:00", until: "06:00" } : null },
    { keepDays: oneOf(phone, [30, 90, 365]) },
  ]);
  return { ok: await choose(phone.hand, { farmId: farm.id, userId: phone.user, zone: "Africa/Dakar" }, change) };
});
habit(6, "reads what they were told, or puts it away", async (phone, farm) => {
  const list = await notices.readNotices(phone.hand, farm.id, phone.user, null);
  const one = oneOf(phone, list);
  if (!one) return undefined;
  const says = oneOf(phone, [
    () => notices.markAllRead(phone.hand, phone.user, list),
    () => notices.markRead(phone.hand, phone.user, one.id),
    () => notices.markOpened(phone.hand, phone.user, { notification: one.id, farm: farm.id, key: null }),
    () => notices.dismiss(phone.hand, phone.user, one.id),
  ]);
  await says();
  return { ok: true };
});

habit(1, "gives a worker another name", async (phone, farm) => {
  const worker =
    phone.isOwner &&
    oneOf(
      phone,
      (await members.readMembers(phone.hand, farm.id)).filter((member) => member.role === "worker"),
    );
  return worker ? { ok: await members.renameMember(phone.hand, farm.id, worker.userId, aText(phone)) } : undefined;
});
habit(6, "settles a refusal", (phone, farm) => settlesARefusal(phone, farm, { insists: true }));

// --- The money, on the two phones of the owner ----------------------------------------------
const ofTheOwner = (act) => (phone, farm) => (phone.isOwner ? act(phone, farm) : undefined);
// For the whole farm, for the sheep, or for one of them, also one that has left.
async function aboutWhom(phone, farm) {
  const animal = phone.chance() < 0.4 ? await anAnimal(phone, farm, () => true) : undefined;
  return animal ? { sheepId: animal.id, species: "sheep" } : { sheepId: null, species: maybe(phone, "sheep") };
}
const anEntry = async (phone, farm) => {
  const lines = await finance.readMoney(phone.hand, farm.id, finance.allDays);
  const line = oneOf(
    phone,
    lines.filter((one) => one.source === "entry"),
  );
  return line && finance.readEntry(phone.hand, farm.id, line.id);
};
habit(
  5,
  "types an expense or an income",
  ofTheOwner(async (phone, farm) => {
    const kind = oneOf(phone, ["expense", "expense", "income"]);
    const typed = { category: oneOf(phone, finance.entryCategories[kind]), amount: anAmount(phone), day: aDay(phone), notes: maybe(phone, aText(phone)) };
    return finance.createEntry(phone.hand, { ...mine(phone, farm), kind, ...typed, ...(await aboutWhom(phone, farm)) });
  }),
);
habit(
  5,
  "corrects an entry",
  ofTheOwner(async (phone, farm) => {
    const opened = await anEntry(phone, farm);
    if (!opened) return undefined;
    const changes = [{ amount: anAmount(phone) }, { day: aDay(phone) }, { notes: aText(phone) }, { category: "other" }, await aboutWhom(phone, farm)];
    return inAForm(phone, opened, oneOf(phone, changes), (entry) => finance.correctEntry(phone.hand, farm.id, opened.id, entry));
  }),
);
habit(
  1,
  "removes an entry",
  ofTheOwner(async (phone, farm) => {
    const entry = await anEntry(phone, farm);
    return entry && finance.removeEntry(phone.hand, farm.id, entry.id);
  }),
);
habit(
  10,
  "notes what a buyer pays later",
  ofTheOwner(async (phone, farm) => {
    const debt = oneOf(phone, finance.debtsOf((await finance.readSales(phone.hand, farm.id)).sales));
    if (!debt) return undefined;
    const paid = finance.shareOut(phone.chance() < 0.3 ? debt.owed : upTo(phone, debt.owed), debt.sales);
    const shares = paid.map(({ sale, amount }) => ({ id: randomUUID(), termsId: sale.termsId, amount }));
    const last = debt.sales
      .map((sale) => sale.day)
      .sort()
      .at(-1);
    return finance.recordPayment(phone.hand, { ...mine(phone, farm), shares, day: last > theDay ? last : theDay, notes: maybe(phone, aText(phone)) });
  }),
);
habit(
  2,
  "corrects a payment, or takes it back",
  ofTheOwner(async (phone, farm) => {
    const { sales } = await finance.readSales(phone.hand, farm.id);
    const opened = oneOf(
      phone,
      sales.flatMap((sale) => sale.payments),
    );
    if (!opened) return undefined;
    if (phone.chance() < 0.3) return finance.removeEntry(phone.hand, farm.id, opened.id);
    const change = oneOf(phone, [{ amount: upTo(phone, opened.amount) }, { notes: aText(phone) }]);
    return inAForm(phone, opened, change, (entry) => finance.correctPayment(phone.hand, farm.id, opened.id, entry));
  }),
);
habit(
  3,
  "says what a payment is whose sale is gone",
  ofTheOwner(async (phone, farm) => {
    const payment = oneOf(phone, (await finance.readSales(phone.hand, farm.id)).loose);
    if (!payment) return undefined;
    if (phone.chance() < 0.2) return finance.removeEntry(phone.hand, farm.id, payment.id);
    const termsId = maybe(phone, payment.currentTerms);
    return finance.settlePayment(phone.hand, farm.id, payment.id, { termsId });
  }),
);

const inAll = habits.reduce((sum, { often }) => sum + often, 0);
function whatComesToMind(phone) {
  let left = phone.chance() * inAll;
  return habits.find(({ often }) => (left -= often) < 0) ?? habits[0];
}

// --- A day on the farms --------------------------------------------------------------------
const doings = {};
async function livesUntil(phone, end) {
  while (Date.now() < end) {
    await sleep(phone.chance() * 250);
    if (phone.chance() < 0.12) phone.line = oneOf(phone, ["good", "good", "good", "bad", "bad", "bad", "none"]);
    if (phone.chance() < 0.02) await closeInTheMiddle(phone);
    const farm = oneOf(phone, phone.farms);
    const { name, act } = whatComesToMind(phone);
    try {
      const answer = await act(phone, farm);
      doings[name] ??= {};
      // Null as well: what was chosen went away in the moment before it was read whole.
      count(doings[name], answer == null ? "nothing there" : answer.ok ? "done" : (answer.error ?? "no longer there"));
    } catch (error) {
      phone.faults.push(Object.assign(error, { message: `${phone.letter} ${name}: ${error.message}` }));
    }
    if (phone.chance() < 0.7) void sync(phone);
  }
}

// The run of each minute of the server, more often than in life, while everybody writes.
const looks = "select private.notifications_tick()";
async function minutesPass(end) {
  let passed = 0;
  while (Date.now() < end) {
    await sleep(1000);
    try {
      await server.exec(looks);
      passed += 1;
    } catch {
      // The database is away for a moment.
    }
  }
  return passed;
}

// An owner with two phones and three workers with one each. The vet has one
// phone and is a worker of every farm.
async function newFarms() {
  const asked = async (user, request) => {
    const { data, error } = await server.as(user, request);
    assert.equal(error, null, error?.message);
    return data;
  };
  const vet = await server.newAccount();
  const made = [];
  const list = [];
  const add = async (letter, user, isOwner, theirFarms) => list.push(await newPhone({ letter, place: list.length + 1, user, isOwner, theirFarms }));
  for (let number = 1; number <= howManyFarms; number += 1) {
    const farm = { id: randomUUID(), name: `Farm ${number}`, owner: await server.newAccount(), workers: [vet] };
    for (let place = 0; place < 3; place += 1) farm.workers.push(await server.newAccount());
    await asked(farm.owner, (api) => api.from("farms").insert({ id: farm.id, name: farm.name }).select("id"));
    for (const worker of farm.workers) {
      const [invite] = await asked(farm.owner, (api) => api.from("farm_invites").insert({ farm_id: farm.id, member_name: "Awa" }).select("code"));
      await asked(worker, (api) => api.rpc("accept_farm_invite", { p_code: invite.code }));
    }
    made.push(farm);
    await add(`${number}A`, farm.owner, true, [farm]);
    await add(`${number}B`, farm.owner, true, [farm]);
    for (const [place, worker] of farm.workers.slice(1).entries()) await add(`${number}${"CDE"[place]}`, worker, false, [farm]);
  }
  await add("vet", vet, false, made);
  return { made, list };
}

// What there is on a farm when everybody begins, so that people meet on the same rows.
async function furnish(phone, farm) {
  for (const [name, times] of [
    ["enters an animal", 12],
    ["enters a feed", 3],
    ["keeps a round of feedings", 2],
    ["enters a tool, a cleaning or a supply", 8],
    ["enters a washing", 5],
    ["plans a task", 4],
    ["plans one thing to do that comes back", 4],
    ["types an expense or an income", 6],
    ["sells an animal", 3],
  ]) {
    for (let made = 0; made < times; made += 1) await habits.find((one) => one.name === name).act(phone, farm);
  }
}

// What a phone goes on holding back, with all that was said and sent of it.
async function tellWhatWaits(phone) {
  for (const table of pushedTables) {
    for (const row of await phone.db.all(`select * from ${table} where local_state = 'pending'`)) {
      const name = `${table} ${keyOf(table, row)}`;
      console.log(`${phone.letter} holds back ${name}: ${JSON.stringify(row)}`);
      for (const kept of ["task_checks", "sync_attempts"]) {
        const about = (await phone.db.all(`select * from ${kept}`)).filter((one) => JSON.stringify(one).includes(keyOf(table, row)));
        for (const one of about) console.log(`  ${kept}: ${JSON.stringify(one)}`);
      }
      const ids = new Set(Object.values(row).filter((value) => typeof value === "string" && /^[0-9a-f-]{36}$/.test(value)));
      for (const one of diary) {
        if (ids.has(one.name.split(" ")[1]) && one.name.split(" ")[1] !== row.farm_id) console.log(`  ${one.at} ${one.who}, ${one.name}: ${one.note}`);
      }
    }
  }
}

// What a phone would still send now, apart from the amounts that wait behind a refusal.
async function whatWaits(phone) {
  const { waiting, refused } = await countWaiting(phone.db, phone.user);
  return { waiting: waiting - (await heldBackOn(phone.db)).length, refused };
}

// Every connection is good. Each phone sends what it has, and hears of the others.
async function calmDown() {
  for (const phone of phones) phone.line = "good";
  await Promise.all([...stillComing]);
  await Promise.all(phones.map((phone) => phone.underWay));
  for (let round = 1; round <= 20; round += 1) {
    const answers = await Promise.all(phones.map(sync));
    const waiting = await Promise.all(phones.map(whatWaits));
    if (answers.every((answer) => answer?.ok) && waiting.every((counts) => counts.waiting === 0)) {
      assert.deepEqual(await Promise.all(phones.map(sync)), Array(phones.length).fill(fine));
      return round;
    }
    if (round === 20) {
      for (const [place, phone] of phones.entries()) if (waiting[place].waiting > 0) await tellWhatWaits(phone);
      assert.fail(`still not in step: ${phones.map((phone, place) => `${phone.letter} ${JSON.stringify([answers[place], waiting[place]])}`).join("; ")}`);
    }
    await sleep(500);
  }
}

const heldFor = (phone) => heldByTheServer(server, ...phone.farms.map((farm) => farm.id));
const middle = (times, share) => Math.round([...times].sort((one, other) => one - other)[Math.min(times.length - 1, Math.floor(times.length * share))] ?? 0);
const speeds = (times) => `half within ${middle(times, 0.5)} ms, 95 of 100 within ${middle(times, 0.95)} ms, the slowest ${middle(times, 1)} ms`;

const byKey = (one, other) => (one.key < other.key ? -1 : one.key > other.key ? 1 : 0);
const versions = {};
async function historyOf(name) {
  const farmColumn = name === "farms" ? "id" : "farm_id";
  const ids = farms.map((farm) => `'${farm.id}'`).join(", ");
  const { rows } = await server.query(
    `select version from many_phones.history where name = '${name}' and version->>'${farmColumn}' in (${ids}) order by place`,
  );
  return rows.map((row) => row.version);
}

// The entry and the work that a phone planned a task of.
const plannedOn = (phone, name) => ({
  id: name.split(" ")[1],
  planned_item_id: phone.decisions.get(`${name} planned_item_id`)?.value ?? null,
  planned_act: phone.decisions.get(`${name} planned_act`)?.value ?? null,
});

// What people said of a row and of those it belongs with, what their phones sent
// of it, and each version the server had, in the order of the clock.
function tellTheStory(t, name) {
  const [table, id] = name.split(" ");
  const about = new Set([name]);
  if (table === "sheep_prices") about.add(`sheep ${id}`);
  if (table === "sheep_health_records") {
    if (lineOfCare.has(id)) about.add(`farm_task_animals ${lineOfCare.get(id)}`);
    for (const line of versions.farm_task_animals) if (line.health_record_id === id) about.add(`farm_task_animals ${line.id}`);
  }
  // The farm keeps one feeding of a turn of the day, whatever its id is.
  if (table === "feed_movements") {
    const all = [
      ...versions.feed_movements.map((version) => version.id),
      ...diary.filter((one) => one.name.startsWith(table)).map((one) => one.name.split(" ")[1]),
    ];
    for (const one of all) if (turnOfDay(one) === turnOfDay(id)) about.add(`${table} ${one}`);
  }
  // What was planned alike, whatever its id is.
  const plan =
    table === "farm_tasks" && [...versions.farm_tasks, ...phones.map((phone) => plannedOn(phone, name))].find((one) => one.id === id && workOf(table, one));
  if (plan) for (const one of versions.farm_tasks) if (workOf(table, one) === workOf(table, plan)) about.add(`${table} ${one.id}`);
  // What belongs to an entry of the upkeep, the entry, and the list that it was made of.
  const saidOf = (row, column) => phones.map((phone) => phone.decisions.get(`${row} ${column}`)?.value).find(Boolean);
  const entry = table === "upkeep_items" ? id : saidOf(name, "item_id");
  if (entry) {
    about.add(`upkeep_items ${entry}`);
    const list = saidOf(`upkeep_items ${entry}`, "from_task_id") ?? versions.upkeep_items.find((version) => version.id === entry)?.from_task_id;
    if (list) about.add(`farm_tasks ${list}`);
    for (const line of versions.farm_task_animals) if (line.task_id === list) about.add(`farm_task_animals ${line.id}`);
  }
  const lines = diary.filter((one) => about.has(one.name)).map((one) => `${one.at} ${one.who}, ${one.name.split(" ")[0]}: ${one.note}`);
  for (const row of about) {
    const [of] = row.split(" ");
    for (const version of versions[of].filter((one) => `${of} ${keyOf(of, one)}` === row)) {
      const values = Object.fromEntries(Object.entries(version).filter(([column, value]) => value !== null && !["farm_id", "created_at"].includes(column)));
      lines.push(`${new Date(version.updated_at).toISOString()} the server has ${of} ${JSON.stringify(values)}`);
    }
  }
  t.diagnostic(`The story of ${name}${about.size > 1 ? `, with ${[...about].slice(1).join(", ")}` : ""}`);
  for (const line of lines.sort()) t.diagnostic(`  ${line}`);
}

// Once everybody is in step no phone expects a task any more: the farm has it, or there is none.
async function tellWhatIsExpected(t, phone) {
  for (const task of await phone.db.all("select * from farm_tasks where updated_at is null and local_state = 'synced'")) {
    versions.farm_tasks ??= await historyOf("farm_tasks");
    const before = (await phone.db.all("select * from farm_tasks")).filter((one) => followingId(one.id) === task.id);
    for (const one of [...before, task]) {
      t.diagnostic(`${phone.letter} still expects a task: ${JSON.stringify(one)}`);
      tellTheStory(t, `farm_tasks ${one.id}`);
    }
  }
}

// What a count says for the apps of before.
const ofACount = ["quantity", "counted_after"];
// What the server says of a row by itself, whatever the phones said. The price
// of a sale that is over is put away.
const ofTheServer = {
  // The feeds of a round are in some order: nobody is asked about theirs.
  feed_round_items: ["place"],
  sheep_prices: ["deleted_at"],
  sheep_health_records: ["plan_review"],
  // By whose press work was noted is looked at by itself. And whoever writes a note beside a planned work signs it there.
  farm_tasks: ["completed_at", "note_id", "my_word", "notes_by"],
  farm_task_animals: ["done_at"],
  feed_movements: ["note_id", "my_word"],
};
// The id of the task after another one, and of its lines, is worked out: 8, where chance has 4. So is that of one that
// somebody planned from an entry of the upkeep, which is their own.
const isNext = (table, row) => ["farm_tasks", "farm_task_animals"].includes(table) && row.id.charAt(14) === "8" && workOf(table, row) === null;
// What is left of a stock by its rows: what was seen last, and what came in and was used after that. Of the day of that
// count itself the moments decide, and what has none, and was not on a phone by then, is left out until somebody says. Without
// a count it is what was bought less what was used, once something was bought.
function leftOf(rows) {
  const dayOf = (row) => row.recorded_on ?? row.done_on;
  const momentOf = (row) => (row.happened_at === null ? null : Date.parse(row.happened_at));
  const moved = (list) => list.reduce((sum, row) => sum + Math.round(row.quantity * 100) * (row.kind === "purchase" ? 1 : -1), 0);
  const counts = rows.filter((row) => row.counted_after !== null);
  const others = rows.filter((row) => row.counted_after === null);
  if (counts.length === 0) {
    return { stock: others.some((row) => row.kind === "purchase") ? moved(others) / 100 : null, unplaced: 0, counts: 0 };
  }
  // One without a moment is of the end of its day.
  const places = (row) => [dayOf(row), momentOf(row) ?? Infinity, Date.parse(row.created_at), row.id];
  const isLater = (one, other) => {
    const [mine, theirs] = [places(one), places(other)];
    const first = mine.findIndex((value, place) => value !== theirs[place]);
    return mine[first] > theirs[first];
  };
  const last = counts.reduce((one, other) => (isLater(one, other) ? one : other));
  const seen = momentOf(last);
  const ofItsDay = others.filter((row) => dayOf(row) === dayOf(last) && seen !== null);
  const after = ofItsDay.filter((row) => momentOf(row) !== null && momentOf(row) > seen);
  const unplaced = ofItsDay.filter((row) => momentOf(row) === null && Date.parse(row.created_at) > seen).length;
  const since = [...others.filter((row) => dayOf(row) > dayOf(last)), ...after];
  return { stock: (Math.round(last.on_hand * 100) + moved(since)) / 100, unplaced, counts: counts.length };
}
// After two reports, or under a plan that changed, a care has the safest dates
// of both sides, and the question about it holds what each side said.
const datesOfCare = ["next_due_on", "withdrawal_until"];

test("many phones that do as they please end in step, and nothing is lost", { timeout: (minutes + 10) * 60000 }, async (t) => {
  const { made, list } = await newFarms();
  farms = made;
  phones = list;
  await calmDown();
  for (const farm of farms) {
    await furnish(
      phones.find((phone) => phone.user === farm.owner),
      farm,
    );
  }
  await calmDown();

  const end = Date.now() + minutes * 60000;
  const crash = (async () => {
    await sleep(minutes * 30000);
    await server.killDatabase();
    await sleep(3000);
    await server.startDatabase();
  })();
  const [passed] = await Promise.all([minutesPass(end), crash, ...phones.map((phone) => livesUntil(phone, end))]);
  const faults = phones.flatMap((phone) => phone.faults);
  assert.deepEqual([...new Set(faults.map((error) => error.message))], [], `${faults.length} faults, the first ${faults[0]?.stack}`);
  const rounds = await calmDown();
  await server.exec(looks);
  await calmDown();

  t.diagnostic(`the server looked ${passed} times`);
  t.diagnostic(
    `${phones.length} phones on ${farms.length} farms for ${minutes} min, seed ${seed}; closed ${phones.reduce((sum, phone) => sum + phone.closed, 0)} times`,
  );
  t.diagnostic(`in step after ${rounds} rounds; ${traffic.requests} requests, on the way: ${JSON.stringify(traffic.mishaps)}`);
  t.diagnostic(`answers ${JSON.stringify(traffic.answers)}, which said no: ${JSON.stringify(traffic.codes)}`);
  t.diagnostic(`time of an answer: ${speeds(traffic.times)}`);
  if (process.env.SHOW) for (const [name, answers] of Object.entries(doings)) t.diagnostic(`${name}: ${JSON.stringify(answers)}`);

  await t.test("each phone shows what the server holds", async () => {
    for (const phone of phones) {
      await tellWhatIsExpected(t, phone);
      const refused = await assertInStep(phone, await heldFor(phone));
      phone.refused = new Set(refused.map((row) => `${row.table} ${keyOf(row.table, row)}`));
      for (const row of await heldBackOn(phone.db)) phone.refused.add(`finance_entries ${keyOf("finance_entries", row)}`);
    }
    t.diagnostic(`refused and waiting for their person: ${phones.reduce((sum, phone) => sum + phone.refused.size, 0)} rows`);
  });

  const there = await heldByTheServer(server, ...farms.map((farm) => farm.id));
  for (const table of tables) versions[table] = await historyOf(table);
  // The line of a list that a wash comes from, when the server wrote it: its id follows from the line's.
  const carried = new Map(there.farm_task_animals.map((line) => [followingId(line.id), line]));
  // What this person made of a task that the farm keeps never took its place: they are told so, of the task. What others make of
  // that task later has the same id, and is of a moment of its own. And somebody can remove the task before the person has
  // answered: the question goes with it, and what they made of it is not there (docs/STABILIZATION.md, "Limits").
  const becameNothing = (phone, entry) => {
    const saidOf = (column) => phone.decisions.get(`upkeep_items ${entry} ${column}`)?.value;
    const task = entry && saidOf("from_task_id");
    if (!task) return false;
    const isTheirs = (version) => version.id === entry && told("created_at", version.created_at) === told("created_at", saidOf("created_at"));
    const wasTold = diary.some(({ who, name, note }) => who === phone.letter && name === `upkeep_items ${entry}` && note.endsWith(": the task is still there"));
    return !versions.upkeep_items.some(isTheirs) && (phone.keptTasks.has(task) || phone.refused.has(`farm_tasks ${task}`) || wasTold);
  };

  await t.test("nothing was lost without a word", () => {
    const wereThere = new Set();
    const removed = new Set();
    const versionsOf = new Map();
    for (const table of pushedTables) {
      for (const version of versions[table]) {
        const name = `${table} ${keyOf(table, version)}`;
        versionsOf.set(name, [...(versionsOf.get(name) ?? []), version]);
        for (const column of syncedTables[table].columns) wereThere.add(`${name} ${column} ${told(column, version[column])}`);
      }
      for (const row of there[table]) if (row.deleted_at !== null) removed.add(`${table} ${keyOf(table, row)}`);
    }
    // Two people who tick the same animal report one care, and the farm keeps
    // the first event. Each part of the second report, what was given, the day
    // and the two dates, must stand on that event or in the question about it.
    // A note is no part of the care: it is never dropped.
    const partsOfCare = ["kind", "title", "recorded_on", ...datesOfCare];
    const stands = (phone, care, column, value) => {
      const ofItsLine = (versionsOf.get(`farm_task_animals ${lineOfCare.get(care)}`) ?? [])
        .filter((line) => line.health_record_id !== null)
        .flatMap((line) => versionsOf.get(`sheep_health_records ${line.health_record_id}`) ?? []);
      const events = [...(versionsOf.get(`sheep_health_records ${care}`) ?? []), ...ofItsLine];
      if (partsOfCare.includes(column)) return events.some((event) => event[column] === value || event.plan_review?.includes(value ?? "null"));
      const said = (part) => phone.decisions.get(`sheep_health_records ${care} ${part}`)?.value ?? null;
      return column !== "notes" && ofItsLine.length > 0 && partsOfCare.every((part) => stands(phone, care, part, said(part)));
    };
    // A feeding stands by the presses that noted it (see shared-work.ts). Whoever took theirs back
    // says nothing of it any more, and it can still be there by another press: of somebody else, or
    // of their other phone. What was noted together is named beside what others noted with it.
    const isHeardOf = (phone, name, column, value) => {
      const all = versionsOf.get(name) ?? [];
      const feeding = all.at(-1);
      const press = phone.decisions.get(`${name} note_id`)?.value;
      if (column === "deleted_at") {
        const isTheirs = (row) => (press ? pressesOf(row).includes(press) : JSON.stringify([row.done_by, row.also_noted]).includes(phone.user));
        return feeding !== undefined && !isTheirs(feeding);
      }
      const withIt = all.filter((version) => pressesOf(version).includes(press));
      const names = (version) => value?.split(" ").every((id) => version.noted_with?.includes(id));
      return Boolean(phone.decisions.get(`${name} deleted_at`)?.value) || (column === "noted_with" && (withIt.length === 0 || withIt.some(names)));
    };
    // Two people who saw the same of a stock on one day have counted it once: the farm keeps the words of whoever came first.
    const countedAlike = (phone, name) => {
      const said = (column) => phone.decisions.get(`${name} ${column}`)?.value ?? null;
      const seenIn = (row) => JSON.stringify([Math.round(row.on_hand * 100), row.recorded_on ?? row.done_on]);
      const own = { on_hand: said("on_hand"), recorded_on: said("recorded_on"), done_on: said("done_on") };
      return (versionsOf.get(name) ?? []).some((version) => version.on_hand !== null && seenIn(version) === seenIn(own));
    };
    // Of what two people noted alike the farm keeps one moment of its day, and one of them said it (see momentOfBoth).
    const hasAMoment = (name) =>
      (versionsOf.get(name) ?? []).some(
        (version) => version.happened_at != null && said.has(`${name} happened_at ${told("happened_at", version.happened_at)}`),
      );
    // The same work that two people plan for one day is one task, in the words of whoever was there first, with what each of
    // them noted beside it. It can have another id than on the phone that planned it. And what somebody planned and took back
    // before it ever arrived was theirs alone.
    const isPlannedAs = (phone, { name, column, value, isNew, isUnsent }) => {
      const said = (part) => phone.decisions.get(`${name} ${part}`)?.value ?? null;
      const work = workOf("farm_tasks", { planned_item_id: said("planned_item_id"), planned_act: said("planned_act") });
      if (work === null) return false;
      const planned = versions.farm_tasks.filter((task) => workOf("farm_tasks", task) === work);
      const isTheirs = (task) => task.plan_id === said("plan_id");
      if (column === "deleted_at") return isUnsent ? !planned.some(isTheirs) : planned.some((task) => isTheirs(task) && task.deleted_at !== null);
      const isIn = (task) => (column === "notes" ? notesOn(task).includes(value) : told(column, task[column]) === told(column, value));
      return planned.some(isIn) || (isNew && planned.some((task) => task.due_on === said("due_on") && task.deleted_at === null));
    };
    let decisions = 0;
    const lost = [];
    const unclear = new Set();
    for (const phone of phones) {
      for (const decision of phone.decisions.values()) {
        const { name, column, value, table } = decision;
        if (ofTheServer[table]?.includes(column)) continue;
        // What an app of before reads of a count, the farm works out from all that it has: what somebody saw is said beside it.
        const isCount = phone.decisions.get(`${name} on_hand`)?.value != null;
        if (isCount && ofACount.includes(column)) continue;
        decisions += 1;
        if (wereThere.has(`${name} ${column} ${told(column, value)}`)) continue;
        // Its person is told, has given it up, or someone took the whole row away.
        if (phone.refused.has(name) || phone.givenUp.has(name) || removed.has(name)) continue;
        if (table === "feed_movements" && isHeardOf(phone, name, column, value)) continue;
        if (table === "farm_tasks" && isPlannedAs(phone, decision)) continue;
        // Or they took it back themselves before it ever arrived. What two people made of one task, or counted of one stock, can be
        // there all the same, as the other one's.
        // The moment goes with what was seen: whoever takes the count of the farm has no other one.
        if (isCount && ["created_at", "happened_at"].includes(column) && countedAlike(phone, name)) continue;
        if (column === "happened_at" && isWorkedOut(name.split(" ")[1]) && hasAMoment(name)) continue;
        const isOfBoth = (table === "upkeep_items" || isCount) && isWorkedOut(name.split(" ")[1]);
        if ((isOfBoth || !versionsOf.has(name)) && phone.decisions.get(`${name} deleted_at`)?.value) continue;
        // Where the farm keeps a task, nothing has taken its place: they are asked about the task. And a washing that the farm never
        // had can be given up. The sheep that were washed for either were washed all the same, each by herself.
        const entry = table === "upkeep_items" ? name.split(" ")[1] : phone.decisions.get(`${name} item_id`)?.value;
        const isNone = becameNothing(phone, entry) || (table === "sheep_washes" && phone.givenUp.has(`upkeep_items ${entry}`));
        // A list is done with the only line that has arrived of it, and to do again with the next: made regular in both moments
        // it is one entry, and the farm keeps the first, which names no list that was done.
        if (table === "upkeep_items" && column === "from_task_id" && versionsOf.get(name)?.some((version) => version.from_task_id === null)) continue;
        if (isNone && (table !== "sheep_washes" || column === "item_id")) continue;
        // A sale that is taken back takes its price along: the server puts the amount away.
        if (table === "sheep_prices" && value === null && versionsOf.get(name)?.some((version) => version.deleted_at !== null)) continue;
        const care = table === "sheep_health_records" ? name.split(" ")[1] : column === "health_record_id" ? value : null;
        if (care !== null && stands(phone, care, column, value)) continue;
        lost.push(`${phone.letter}: ${name} ${column} = ${JSON.stringify(value)}`);
        unclear.add(name);
      }
    }
    t.diagnostic(`${decisions} things that people said last were looked up`);
    for (const name of unclear) tellTheStory(t, name);
    assert.deepEqual(lost, []);
  });

  await t.test("the server holds nothing that nobody said, and nothing twice", () => {
    const madeUp = [];
    for (const table of pushedTables) {
      if (["farms", "farm_members"].includes(table)) continue;
      const everThere = new Set(versions[table].map((version) => keyOf(table, version)));
      assert.equal(there[table].length, everThere.size, `${table}: a row went away`);
      for (const row of there[table]) {
        const name = `${table} ${keyOf(table, row)}`;
        const work = workOf(table, row);
        for (const column of syncedTables[table].creatable) {
          if (ofTheServer[table]?.includes(column) || said.has(`${name} ${column} ${told(column, row[column])}`)) continue;
          // What an app of before reads of a count (0041_counted_stays_counted.sql).
          if (row.on_hand != null && ofACount.includes(column)) continue;
          // What somebody planned can have another id here, and what two of them noted beside it stands together. The second
          // one is put away, where the first one was to do on that day (0044_planned_once.sql).
          if (work && column === "id" && idsOf(row).has(row.id)) continue;
          const each = work && column === "notes" ? notesOn(row) : [row[column]];
          if (work && each.every((one) => said.has(`${work} ${column} ${told(column, one)}`))) continue;
          const isTheSame = (one) => one.id !== row.id && workOf(table, one) === work && one.due_on === row.due_on && isToDo(one);
          if (work && column === "deleted_at" && versions.farm_tasks.some(isTheSame)) continue;
          // The sale is over, and with it what was said of its price.
          if (table === "sheep_prices" && row[column] === null) continue;
          // The server made the next one of a task that comes back, and its lines.
          if (isNext(table, row)) continue;
          // It wrote down the washes of a list that has become a washing, and put away a payment as it took its answer.
          if (table === "sheep_washes" && carried.has(row.id)) continue;
          // A wash for something that the farm never had is one of the sheep by herself.
          if (table === "sheep_washes" && column === "item_id" && row.item_id === null) {
            const maker = phones.find((phone) => phone.decisions.get(`${name} item_id`)?.value);
            const entry = maker?.decisions.get(`${name} item_id`).value;
            if (entry && (!there.upkeep_items.some((item) => item.id === entry) || becameNothing(maker, entry))) continue;
          }
          if (table === "finance_entries" && column === "deleted_at" && there.finance_entries.some((one) => one.replaces_id === row.id)) continue;
          if (column === "noted_with" && row.noted_with.split(" ").every((id) => notedTogether.get(turnOfDay(row.id))?.has(id))) continue;
          // And it put away the second row of one feeding, whose press is remembered on the first, as that was then.
          const isAside = (one) => one.id !== row.id && one.quantity === row.quantity && turnOfDay(one.id) === turnOfDay(row.id);
          if (table === "feed_movements" && column === "deleted_at" && versions.feed_movements.some(isAside)) continue;
          // Everybody who ever noted it took their own press back, each without having heard that the others did: it goes with the last one.
          const pressedThere =
            table === "feed_movements" && column === "deleted_at" ? versions[table].filter((one) => one.id === row.id).flatMap(pressesOf) : [];
          if (pressedThere.length > 0 && pressedThere.every((note) => takenBack.has(note) || takenBackThere.has(`${name} ${note}`))) continue;
          // The care of a tick is dated by the server, and can have the dates of its plan.
          if (lineOfCare.has(row.id) && ["created_at", ...datesOfCare].includes(column)) continue;
          madeUp.push(`${name} ${column} = ${JSON.stringify(row[column])}`);
          tellTheStory(t, name);
        }
      }
    }
    assert.deepEqual(madeUp, []);
  });

  await t.test("what was done has the name of someone who did it", () => {
    const wrong = [];
    for (const [table, moment] of Object.entries(signedMoments)) {
      const person = table === "farm_tasks" ? "completed_by" : "done_by";
      for (const row of there[table]) {
        const name = `${table} ${keyOf(table, row)}`;
        // The list of a task says who did it, and its last line, or the last animal that leaves, completes it.
        if (table === "farm_tasks" && there.farm_task_animals.some((line) => line.task_id === row.id)) continue;
        // A wash that came from a list is of whoever ticked the sheep there.
        const signed = table === "sheep_washes" && carried.has(row.id) ? doers.get(`farm_task_animals ${carried.get(row.id).id}`) : doers.get(name);
        // Of a feeding that was noted under two ids the farm keeps one, with the presses of both: whoever pressed did it.
        const pressed = row.note_id != null && presses.get(row.note_id) === row[person];
        const expected = row[moment] === null ? row[person] === null : pressed || signed?.has(row[person]);
        if (!expected) wrong.push(`${name}: ${row[person]}, and not one of ${JSON.stringify([...(doers.get(name) ?? [])])}`);
      }
    }
    for (const one of wrong.slice(0, 5)) tellTheStory(t, one.split(":")[0]);
    assert.deepEqual(wrong, []);
  });

  await t.test("a press counts for its person alone, until they take it back", () => {
    const wrong = [];
    let shared = 0;
    const gone = new Set(there.upkeep_records.filter((record) => record.deleted_at !== null).map((record) => record.id));
    for (const table of ["feed_movements", "farm_tasks"]) {
      for (const row of there[table]) {
        const name = `${table} ${keyOf(table, row)}`;
        const [person, ...others] = [row.completed_by ?? row.done_by, ...(row.also_noted?.split(" ") ?? []).map((one) => one.split("/")[0])];
        const notes = pressesOf(row);
        if (others.length > 0) shared += 1;
        for (const note of notes) if (![person, ...others].includes(presses.get(note))) wrong.push(`${name}: the press ${note} is of somebody else`);
        // One that was taken back stands for nothing, unless its phone still says otherwise.
        const stands = row.deleted_at === null && (table === "feed_movements" || row.completed_at !== null);
        const refused = phones.some((phone) => phone.refused.has(name));
        const isGone = (note) => takenBack.has(note) || takenBackThere.has(`${name} ${note}`);
        if (stands && !refused) for (const note of notes.filter(isGone)) wrong.push(`${name}: the press ${note} was taken back`);
        // A record that is gone ends nothing that was planned, unless that was planned anew for its day.
        const work = workOf(table, row);
        const isAnew = (one) => one.id !== row.id && isToDo(one) && one.due_on === row.due_on && workOf(table, one) === work;
        const byNone = work !== null && stands && row.note_id !== null && notes.every((note) => gone.has(note));
        if (byNone && !versions.farm_tasks.some(isAnew)) wrong.push(`${name}: done by nothing but records that are gone`);
      }
    }
    t.diagnostic(`${presses.size} presses, ${takenBack.size} of them taken back; ${shared} things were noted by several people`);
    for (const one of wrong.slice(0, 5)) tellTheStory(t, one.split(":")[0]);
    assert.deepEqual(wrong, []);
  });

  await t.test("nothing is noted of an animal from before its birth", () => {
    const born = new Map(
      there.sheep.filter((animal) => animal.deleted_at === null && animal.birth_date !== null).map((animal) => [animal.id, animal.birth_date]),
    );
    const wrong = [];
    for (const [table, day, ...of] of [
      ["sheep_weight_records", "measured_on", "sheep_id"],
      ["sheep_health_records", "recorded_on", "sheep_id"],
      ["sheep_washes", "washed_on", "sheep_id"],
      ["sheep_matings", "mated_on", "ewe_id", "ram_id"],
      ["sheep", "birth_date", "sire_id", "dam_id"],
    ]) {
      for (const row of there[table].filter((one) => one.deleted_at === null && one[day] !== null)) {
        for (const column of of) if (born.get(row[column]) > row[day]) wrong.push(`${table} ${row.id}: ${row[day]}, born ${born.get(row[column])}`);
      }
    }
    for (const one of wrong.slice(0, 5)) tellTheStory(t, one.split(":")[0]);
    assert.deepEqual(wrong, []);
  });

  await t.test("a list that was made a washing takes its ticks along, and a payment is settled once", () => {
    const wrong = [];
    let ticks = 0;
    const since = (table, id, isSo) => Date.parse(versions[table].find((version) => version.id === id && isSo(version))?.updated_at);
    const lists = new Map(there.farm_tasks.filter((task) => task.deleted_at !== null).map((task) => [task.id, task]));
    for (const washing of there.upkeep_items.filter((item) => item.deleted_at === null && lists.has(item.from_task_id))) {
      const goneAt = since("farm_tasks", washing.from_task_id, (task) => task.deleted_at !== null);
      for (const line of there.farm_task_animals.filter((one) => one.task_id === washing.from_task_id && one.deleted_at === null)) {
        const wash = there.sheep_washes.find((one) => carried.get(one.id) === line);
        // A list that was begun stays, and what was ticked goes with it when somebody removes it after that.
        const isListsOwn = goneAt > since("farm_task_animals", line.id, (one) => one.done_at !== null) && goneAt > Date.parse(washing.created_at);
        if (line.done_at !== null) ticks += 1;
        // Somebody can have removed the wash after that. It is never lost, and never there for a sheep that nobody ticked.
        if (line.done_at !== null ? !wash && !isListsOwn : wash?.deleted_at === null) {
          wrong.push(`farm_task_animals ${line.id}: ${line.done_at}, ${JSON.stringify(wash)}`);
        }
      }
    }
    const answered = new Set();
    for (const answer of there.finance_entries.filter((entry) => entry.replaces_id !== null)) {
      const payment = there.finance_entries.find((entry) => entry.id === answer.replaces_id);
      if (answered.has(answer.replaces_id)) wrong.push(`finance_entries ${answer.replaces_id}: settled twice`);
      if (!payment || payment.deleted_at === null) wrong.push(`finance_entries ${answer.replaces_id}: counts beside its answer`);
      answered.add(answer.replaces_id);
    }
    // One thing takes the place of a task, and only once the task is gone.
    const places = there.upkeep_items.filter((item) => item.deleted_at === null && item.from_task_id !== null);
    for (const { id, from_task_id: task } of places) {
      if (!lists.has(task)) wrong.push(`upkeep_items ${id}: its task is still there`);
      if (places.some((other) => other.id !== id && other.from_task_id === task)) wrong.push(`upkeep_items ${id}: not the only one of its task`);
    }
    const makers = new Map();
    for (const phone of phones) {
      for (const { name, column, value } of phone.decisions.values()) {
        if (column === "from_task_id" && value) makers.set(name, (makers.get(name) ?? 0) + 1);
      }
    }
    const both = [...makers.values()].filter((count) => count > 1).length;
    t.diagnostic(`${places.length} tasks were made regular and still are; ${both} by several people at once`);
    t.diagnostic(`${ticks} ticks of lists that became a washing; ${answered.size} payments were settled`);
    for (const one of wrong.slice(0, 5)) tellTheStory(t, one.split(":")[0]);
    assert.deepEqual(wrong, []);
  });

  await t.test("what was planned from an entry is to do once on a day, whoever planned it", () => {
    const works = there.farm_tasks.filter((task) => workOf("farm_tasks", task) !== null);
    const seen = new Set();
    const twice = [];
    for (const task of works.filter(isToDo)) {
      const day = `${workOf("farm_tasks", task)} ${task.due_on}`;
      if (seen.has(day)) twice.push(`farm_tasks ${task.id}`);
      seen.add(day);
    }
    const bySeveral = [...plannedBy.values()].filter((who) => who.size > 1).length;
    t.diagnostic(
      `${plannedBy.size} works were planned for a day, ${bySeveral} of them by several phones; ${works.length} tasks came of it, ${seen.size} to do`,
    );
    const isOfARecord = (task) => task.completed_at !== null && there.upkeep_records.some((record) => record.id === task.note_id);
    const wasSaid = (task) => said.has(`farm_tasks ${task.id} completed_at ${told("completed_at", task.completed_at)}`);
    const unheard = works.filter((task) => isOfARecord(task) && !wasSaid(task)).length;
    const both = works.filter((task) => notesOn(task).filter((note) => note !== null).length > 1).length;
    t.diagnostic(`${unheard} were ended by the record of somebody who had not heard of them; ${both} have the notes of several people`);
    for (const name of twice.slice(0, 3)) tellTheStory(t, name);
    assert.deepEqual(twice, []);
  });

  await t.test("a task that comes back has one after it, and nobody was told anything twice", async () => {
    const known = new Map(there.farm_tasks.map((task) => [task.id, task]));
    const withAnimals = new Set(there.farm_task_animals.filter((line) => line.deleted_at === null).map((line) => line.task_id));
    const alone = [];
    let following = 0;
    for (const task of there.farm_tasks) {
      const comesBack = task.completed_at !== null && task.deleted_at === null && task.repeat_days !== null && task.health_kind === null;
      if (comesBack && !withAnimals.has(task.id) && !known.has(followingId(task.id))) alone.push(task.id);
      if (isNext("farm_tasks", task)) following += 1;
    }
    for (const id of alone.slice(0, 3)) tellTheStory(t, `farm_tasks ${id}`);
    assert.deepEqual(alone, [], "done, and nothing after it");
    const ids = farms.map((farm) => `'${farm.id}'`).join(", ");
    const { rows: twice } = await server.query(
      `select user_id, item_key, stage, count(*)::int as times from public.notifications
       where farm_id in (${ids}) and resolved_at is null group by user_id, farm_id, item_key, stage having count(*) > 1`,
    );
    assert.deepEqual(twice, []);
    const { rows: failures } = await server.query(`select step, message from private.notification_failures where farm_id in (${ids})`);
    assert.deepEqual(failures, []);
    // What is urgent on the farm in the end, each person has a line for, unless they want nothing at once.
    const { rows: untold } = await server.query(`
      select i.item_key, w.user_id from unnest(array[${ids}]::uuid[]) f(id) cross join lateral private.people_to_tell(f.id) w
        cross join lateral private.reminder_items(f.id, current_date, 0) i
      where w.enabled and w.urgent and i.kind = 'emergency' and not exists (
        select 1 from public.notifications n where n.farm_id = f.id and n.user_id = w.user_id and n.item_key = i.item_key and n.resolved_at is null)`);
    assert.deepEqual(untold, []);
    const { rows: counts } = await server.query(
      `select kind, count(*)::int as count from public.notifications where farm_id in (${ids}) group by kind order by kind`,
    );
    t.diagnostic(`${following} tasks came after another one; people were told ${counts.map(({ kind, count }) => `${kind} ${count}`).join(", ")}`);
  });

  await t.test("the records make sense together", async () => {
    const rows = [];
    for (const file of ["stabilization-preflight.sql", "contradictions-preflight.sql"]) {
      const check = readFileSync(path.join(here, file), "utf8");
      rows.push(...(await server.query(check.replace(/^--.*$/gm, ""))).rows);
    }
    const ids = farms.map((farm) => farm.id);
    // A care that someone kept on the card, while the line was ticked again, was reported twice. And a farm can have two
    // washings of the same sheep after the same days, of two lists or entered by themselves: that they look alike proves nothing.
    const isAllowed = ({ issue, record_id: id }) => issue === "possible_regular_twice" || (issue === "possible_duplicate_dose" && keptApart.has(id));
    const found = rows.filter((row) => ids.includes(row.farm_id) && !isAllowed(row));
    for (const { issue, record_id } of found) tellTheStory(t, `${/dose|check/.test(issue) ? "sheep_health_records" : "sheep"} ${record_id}`);
    assert.deepEqual(found, []);
  });

  await t.test("every refusal can be settled", async () => {
    // Somebody can keep a care that the farm refuses once more, as the animal was born after that day. Then they give it up.
    for (const keeps of [true, false]) {
      for (const phone of phones) {
        for (const farm of phone.farms) {
          for (let left = 500; left > 0 && (await settlesARefusal(phone, farm, { keeps })); left -= 1);
        }
      }
      await calmDown();
    }
    for (const phone of phones) {
      for (const table of pushedTables) {
        for (const row of await phone.db.all(`select * from ${table} where local_state = 'refused'`)) {
          t.diagnostic(`${phone.letter} still has a refused row of ${table}: ${JSON.stringify(row)}`);
          tellTheStory(t, `${table} ${keyOf(table, row)}`);
        }
      }
      assert.deepEqual(await countWaiting(phone.db, phone.user), { waiting: 0, refused: 0 }, `phone ${phone.letter}`);
      assert.deepEqual(await assertInStep(phone, await heldFor(phone)), []);
    }
  });

  await t.test("everybody sees the same, and what is left of a stock is right", async () => {
    const now = await heldByTheServer(server, ...farms.map((farm) => farm.id));
    const counts = { counted: 0, again: 0, unplaced: 0 };
    for (const farm of farms) {
      const { rows } = await server.query(`select i.id, l.left_now, l.unplaced::int as unplaced from (
          select id from public.feed_items where farm_id = '${farm.id}'
          union all select id from public.upkeep_items where farm_id = '${farm.id}' and kind = 'supply') i
        cross join lateral private.stock_left(i.id) l`);
      const left = new Map(rows.map((row) => [row.id, row]));
      // The same by the rows themselves, one stock after the other.
      for (const [id, { left_now: stock, unplaced }] of left) {
        const moved = [...now.feed_movements.filter((row) => row.feed_item_id === id), ...now.upkeep_records.filter((row) => row.item_id === id)];
        const own = leftOf(moved.filter((row) => row.deleted_at === null));
        assert.deepEqual([stock, unplaced], [own.stock, own.unplaced], `the stock of ${id}`);
        if (own.counts > 0) counts.counted += 1;
        if (own.counts > 1) counts.again += 1;
        counts.unplaced += own.unplaced;
      }
      const isRight = ({ stock, unplaced = 0 }, id, what) =>
        assert.deepEqual([stock, unplaced], [left.get(id)?.left_now ?? null, left.get(id)?.unplaced ?? 0], what);
      const views = [];
      for (const phone of phones.filter((one) => one.farms.includes(farm))) {
        const { stocks, stopped } = await feed.readFeedOverview(phone.db, farm.id, "2026-12-20");
        for (const stock of [...stocks, ...stopped]) isRight(stock, stock.item.id, `feed on phone ${phone.letter}`);
        const kinds = [];
        for (const kind of upkeepKinds) kinds.push(await upkeep.readUpkeepOverview(phone.db, farm.id, kind, theDay));
        for (const supply of [...kinds[2].inUse, ...kinds[2].stopped]) isRight(supply, supply.id, `supply on phone ${phone.letter}`);
        // Each of them with all that was noted of it, and planned of it.
        const pages = [];
        for (const { id } of kinds.flatMap(({ inUse, stopped: unused }) => [...inUse, ...unused]))
          pages.push(await upkeep.readUpkeepEntry(phone.db, farm.id, id, theDay));
        // Two reminders that read the same have no order between them.
        const board = Object.entries(await tasks.readBoard(phone.db, farm.id, "2026-12-20")).map(([part, list]) => [
          part,
          list.map((one) => JSON.stringify(one)).sort(),
        ]);
        const flags = await health.readHealthFlags(phone.db, farm.id, theDay);
        const animals = await flock.readFlock(phone.db, farm.id);
        // Of each washing its sheep and its last times, and of each sheep her washes.
        const washings = [];
        for (const one of await washing.readWashings(phone.db, farm.id, theDay)) {
          const { picked, ...entry } = await washing.readWashing(phone.db, farm.id, one.id, theDay);
          washings.push({ ...entry, picked: picked.sort() });
        }
        const washes = [];
        for (const animal of animals) washes.push(await washing.readSheepWashing(phone.db, farm.id, animal.id, theDay));
        const reminders = reminderItems(await tasks.readBoard(phone.db, farm.id, theDay))
          .filter((item) => item.day === null || item.day <= dayAfter(theDay, mostDaysAhead))
          .sort(byKey);
        const rounds = await feeding.readFeedRounds(phone.db, farm.id);
        const fed = [];
        for (const day of ["2026-12-16", "2026-12-18", theDay]) fed.push(await feeding.readFedOn(phone.db, farm.id, day));
        // By the clock of each phone they come in another order.
        for (const list of fed) list.sort((one, other) => (one.id < other.id ? -1 : 1));
        views.push({ kinds, pages, board, flags, animals, washings, washes, rounds, fed, matings: await breeding.readMatings(phone.db, farm.id), reminders });
      }
      for (const view of views) assert.deepEqual(view, views[0]);
      // The server reminds of the same things.
      const { rows: items } = await server.query(
        `select kind, item_key as key, day::text as day, state, pressing, person, details,
           case when kind in ('care', 'lambing') then (select array_agg(a.id::text order by a.id) from unnest(animals) a(id)) end as animals
         from private.reminder_items('${farm.id}', '${theDay}')`,
      );
      assert.deepEqual(views[0].reminders, items.sort(byKey));
    }
    t.diagnostic(`${counts.counted} stocks were counted, ${counts.again} of them more than once; nobody can place ${counts.unplaced} entries`);
  });

  await t.test("the owner sees the same money on both phones, and nobody else sees any", async () => {
    for (const farm of farms) {
      const views = [];
      for (const phone of phones.filter((one) => one.farms.includes(farm))) {
        const { sales, loose } = await finance.readSales(phone.db, farm.id);
        const lines = await finance.readMoney(phone.db, farm.id, finance.allDays);
        const animals = await finance.readMoneyByAnimal(phone.db, farm.id);
        if (!phone.isOwner) {
          assert.deepEqual([lines, loose, animals, sales.filter((sale) => sale.price !== null)], [[], [], [], []], `money on phone ${phone.letter}`);
          continue;
        }
        const missing = await finance.readMissing(phone.db, farm.id, finance.allDays);
        views.push({ lines, sales, loose, animals, missing });
        // Whichever way it is added up, the farm has the same: by its lines, or by its sales.
        const received = lines.filter((line) => ["sold", "payment"].includes(line.source)).reduce((sum, line) => sum + line.amount, 0);
        const owed = sales.reduce((sum, sale) => sum + sale.owed, 0);
        assert.equal(
          received + owed,
          sales.reduce((sum, sale) => sum + (sale.price ?? 0), 0),
          `the sales on phone ${phone.letter}`,
        );
        // The farm has every amount that is on none of its lines.
        const { rows } = await server.query(`select f.id from public.finance_entries f
          left join public.sheep_health_records h on h.id = f.health_record_id left join public.sheep s on s.id = coalesce(h.sheep_id, f.sheep_id)
          left join public.upkeep_records r on r.id = f.upkeep_record_id left join public.upkeep_items i on i.id = coalesce(f.upkeep_item_id, r.item_id)
          where f.farm_id = '${farm.id}' and f.deleted_at is null and f.sale_terms_id is null and f.amount > 0
            and h.deleted_at is null and r.deleted_at is null and i.deleted_at is null and (h.id is null or s.deleted_at is null)`);
        const own = lines.filter((line) => ["entry", "care", "upkeep", "supply", "tool"].includes(line.source)).map((line) => line.id);
        assert.deepEqual(own.sort(), rows.map((row) => row.id).sort(), `what counts on phone ${phone.letter}`);
      }
      assert.equal(views.length, 2);
      assert.deepEqual(views[1], views[0]);
    }
  });
});

test("many new phones read their farms at the same moment", { timeout: 300000 }, async (t) => {
  const people = phones.map(({ user, isOwner, farms: theirFarms }) => ({ user, isOwner, theirFarms }));
  const newOnes = [];
  for (let place = 0; place < phonesAtOnce; place += 1) {
    newOnes.push(await newPhone({ letter: `new ${place + 1}`, place: 1000 + place, ...people[place % people.length] }));
  }
  phones.push(...newOnes);
  traffic.times = [];
  const times = await Promise.all(
    newOnes.map(async (phone) => {
      const began = performance.now();
      assert.deepEqual(await sync(phone), fine);
      return performance.now() - began;
    }),
  );
  for (const phone of newOnes) assert.deepEqual(await assertInStep(phone, await heldFor(phone)), []);
  t.diagnostic(`${newOnes.length} phones, a whole farm each: ${speeds(times)}`);
  t.diagnostic(`${traffic.times.length} requests: ${speeds(traffic.times)}`);
});
