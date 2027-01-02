// Checks what is said of the money that buyers still owe: only a day that was agreed on makes a
// payment due or late, a sale without one is a suggestion to ask, each amount stands beside the
// day it is for, and all that is owed has words of its own. The same in the money of the farm,
// in the bell, and in what goes out, where it is worked out once more as it is handed over. On a
// real Postgres in memory with the migrations and a phone's own SQLite; the clock is the test's.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { messageOf } from "../../../supabase/functions/send-reminders/messages.ts";
import { sayLine } from "../../../supabase/functions/send-reminders/words.ts";
import { addSheep, changesFor, createFarm, done, join, newServer, openPhone, pagesFor, setPrices } from "../../lib/sync/testing/phone-and-server.mjs";
import { syncAccount } from "../../lib/sync/sync.ts";
import { balanceOf, readSales } from "../farm/finance/finance-records.ts";
import { balancePartsIn, dueWordsIn } from "../farm/finance/finance-words.ts";
import { readBoard } from "../tasks/task-records.ts";
import { owedOf, readNotices, readOwed, standingOf, withOwed } from "./notification-records.ts";
import { noticeWordsIn } from "./notification-words.ts";
import { textsIn } from "./testing/app-texts.mjs";
import { notifiedFarm, owner, worker } from "./testing/notified-farm.mjs";

const day = "2026-12-15";
const at = (hour, on = day) => `${on}T${hour}:00Z`;
const dayFrom = (days, from = day) => new Date(Date.parse(`${from}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
// The spaces of an amount are not those of a sentence.
const plain = (text) => text.replaceAll("\u00a0", " ").replaceAll("\u202f", " ");
const quiet = { quiet_from: "21:00", quiet_until: "08:00", time_zone: "UTC", money: true, money_details: true };

let server;
before(async () => {
  server = await newServer();
});
after(() => server.close());

async function aFarm(preferences = quiet, language = "en") {
  await server.query("delete from public.farms");
  await server.query("delete from private.farm_changes");
  const found = await notifiedFarm({ server });
  const { farm, as, phone, prefer, claim, settle, tick } = found;
  await phone(owner, { language });
  await phone(worker, { language });
  // A worker who asks for the money hears nothing of it.
  for (const person of [owner, worker]) await prefer(person, preferences);

  const sells = async ({ tag = `R-${randomUUID().slice(0, 4)}`, on = "2026-11-15", due = null, buyer = "Ousmane", price = 20000, received = 0 } = {}) => {
    const ram = await addSheep(server, owner, farm, { tag_number: tag, sex: "male" });
    await done(await as(owner, "update public.sheep set status = 'sold', sale_date = $2 where id = $1", [ram, on]));
    const [{ sale_id: sale }] = (await server.query("select sale_id from public.sheep where id = $1", [ram])).rows;
    const terms = { id: randomUUID(), sale, received, buyer, ...(due === null ? {} : { due }) };
    await setPrices(server, owner, farm, ram, { sale_price: price, sale_terms: JSON.stringify(terms) });
    // The owner agrees on another day, or on none (null): an app of before leaves the word out, and changes nothing by that.
    const agrees = async (until) =>
      done(await as(owner, "update public.sheep_prices set sale_terms = $2 where sheep_id = $1", [ram, JSON.stringify({ ...terms, due: until })]));
    const pays = async (amount) =>
      done(
        await as(
          owner,
          "insert into public.finance_entries (farm_id, kind, category, amount, entered_on, species, sheep_id, sale_terms_id) values ($1, 'income', 'sale', $2, $3, 'sheep', $4, $5)",
          [farm, amount, day, ram, terms.id],
        ),
      );
    return { ram, terms, agrees, pays };
  };
  // What goes out to a person at that moment: the title, and each line of it.
  const says = async (moment, person = owner) => {
    const jobs = await claim(moment);
    await settle(
      jobs.map((job) => ({ delivery: job.delivery, ticket: `ticket-${job.delivery}` })),
      moment,
    );
    return jobs
      .filter((job) => job.person === person)
      .flatMap((job) => {
        const { title, body } = messageOf(job, Date.parse(moment));
        const [first, ...rest] = plain([title, ...body.split("\n")].join("\n")).split("\n");
        return [first.replace(/^Keur Samba ?: /, ""), ...rest].slice(1).map((line) => line.replace(" · Keur Samba", ""));
      });
  };
  const begins = async (on = dayFrom(-1)) => {
    await found.startFrom(at("08:00", on));
    await tick(at("08:01", on));
  };
  // The owner's phone, in step with the farm.
  const phoneInStep = async () => {
    const database = await openPhone();
    const calls = { fetchPage: pagesFor(server, owner), sendChange: changesFor(server, owner) };
    assert.deepEqual(await syncAccount(database, calls, owner), { ok: true });
    return database;
  };
  return { ...found, sells, says, begins, phoneInStep };
}

// The bell of a person on a phone, the owner's when nobody is named, as it says it in a language. `known` is what
// the app has read of the farm by then.
async function bellOn(database, farm, language, today = day, person = owner, known = null) {
  const standing = known ?? standingOf(await readBoard(database, farm, today), await readOwed(database, farm, person, today));
  const words = noticeWordsIn(textsIn, language);
  return (await readNotices(database, farm, person, standing))
    .filter((notice) => notice.kind === "payment" && !notice.isOver)
    .map((notice) => {
      const { title, text } = words.say(notice, today);
      return plain(`${title} · ${text}`);
    })
    .sort();
}

describe("20,000 due on the 15th and 50,000 on the first of January, of one buyer", () => {
  const expected = {
    en: "Payment to receive: Ousmane · Due today: 20,000 FCFA · Total outstanding: 70,000 FCFA",
    fr: "Paiement à recevoir : Ousmane · Paiement dû aujourd'hui : 20 000 FCFA · Solde total : 70 000 FCFA",
  };
  for (const language of ["en", "fr"]) {
    test(`on the 15th only the 20,000 are due, and the 70,000 are named apart (${language})`, async () => {
      const found = await aFarm(quiet, language);
      const { farm, sells, begins, tick, says, told, phoneInStep } = found;
      await sells({ tag: "SN-014", on: "2026-11-15", due: day, price: 40000, received: 20000 });
      await sells({ tag: "SN-020", on: "2026-11-15", due: "2027-01-01", price: 70000, received: 20000 });
      await begins();
      await tick(at("07:00"));
      assert.deepEqual(await says(at("08:00")), [expected[language]]);
      const phone = await phoneInStep();
      assert.deepEqual(await bellOn(phone, farm, language), [expected[language]], "the bell says the same, word for word");
      assert.deepEqual(await says(at("08:01"), worker), []);
      assert.deepEqual(await told(worker, "category = 'money'"), []);
      assert.equal(/20000|50000|70000|amounts/.test(JSON.stringify([await told(owner)])), false, "no amount is written down");

      // The money of the farm on that phone, by the same sums.
      const { sales } = await readSales(phone, farm);
      const balance = balanceOf(sales, day);
      assert.deepEqual(balance, {
        ...{ late: 0, since: null, lateDays: 0, today: 20000, coming: [{ day: "2027-01-01", amount: 50000 }] },
        ...{ undated: 0, followUp: null, total: 70000 },
      });
      const t = textsIn.getFixedT(language, "finance");
      assert.deepEqual(
        balancePartsIn(t, balance, language, day).map(({ label, amount }) => [plain(label), amount]),
        language === "en"
          ? [
              ["Due today", 20000],
              ["Due Jan 1, 2027", 50000],
            ]
          : [
              ["À payer aujourd'hui", 20000],
              ["Échéance du 1er janv. 2027", 50000],
            ],
      );
    });

    test(`a phone that anybody can look at says neither who nor how much (${language})`, async () => {
      const found = await aFarm({ ...quiet, money_details: false }, language);
      const { sells, begins, tick, claim } = found;
      await sells({ due: day });
      await sells({ tag: "SN-020", due: dayFrom(-5), buyer: "Awa", price: 5000 });
      await sells({ tag: "SN-021", buyer: "Modou", price: 60000 });
      await sells({ tag: "SN-022", due: dayFrom(2), buyer: "Fatou", price: 7000 });
      await begins();
      await tick(at("07:00"));
      const jobs = await claim(at("08:00"));
      assert.deepEqual(
        jobs.map((job) => job.person),
        [owner],
      );
      assert.equal(/20000|5000|60000|7000|amounts/.test(JSON.stringify(jobs)), false, "it is not even handed over");
      const { title, body } = messageOf(jobs[0], Date.parse(at("08:00")));
      assert.equal(/Ousmane|Awa|Modou|Fatou|SN-|\d{4}/.test(title + body), false);
      const open = language === "en" ? "Open the app to see it" : "Ouvrez l'appli pour le voir";
      assert.deepEqual(
        body.split("\n").map((line) => line.replace(" · Keur Samba", "")),
        (language === "en"
          ? ["Overdue payment", "Payment due today", "Payment to receive", "Suggested follow-up"]
          : ["Paiement en retard", "Paiement dû aujourd'hui", "Paiement à recevoir", "Relance suggérée"]
        ).map((line) => `${line} · ${open}`),
      );
    });
  }

  test("what was received since is taken off the sale it is for, and what is paid is asked of nobody", async () => {
    const { sells, begins, tick, says } = await aFarm();
    const first = await sells({ due: day });
    await sells({ due: "2027-01-01", price: 50000 });
    await begins();
    await tick(at("07:00"));
    await first.pays(5000);
    assert.deepEqual(await says(at("08:00")), ["Payment to receive: Ousmane · Due today: 15,000 FCFA · Total outstanding: 65,000 FCFA"]);
    await first.pays(15000);
    await tick(at("07:00", dayFrom(1)));
    assert.deepEqual(await says(at("08:00", dayFrom(1))), [], "the rest is for January");
    await begins("2026-12-30");
    await tick(at("07:00", "2026-12-31"));
    assert.deepEqual(await says(at("08:00", "2026-12-31")), ["Payment to receive: Ousmane · Due tomorrow: 50,000 FCFA"]);
  });

  test("late, today and tomorrow each have their amount, and the evening speaks of the day after", async () => {
    const { sells, begins, tick, says } = await aFarm({ money: true, money_details: true, evening_at: "19:00", time_zone: "UTC" });
    await sells({ due: dayFrom(-5), price: 10000 });
    await sells({ due: dayFrom(-2), price: 1000 });
    await sells({ due: day, price: 20000 });
    await sells({ due: dayFrom(1), price: 30000 });
    await sells({ due: dayFrom(9), price: 40000 });
    await begins();
    const whole = "Total outstanding: 101,000 FCFA";
    await tick(at("19:00", dayFrom(-1)));
    assert.deepEqual(await says(at("19:00", dayFrom(-1))), [
      `Payment to receive: Ousmane · Total overdue: 11,000 FCFA · Oldest due date: Dec 10 · Due tomorrow: 20,000 FCFA · ${whole}`,
    ]);
    await tick(at("07:00"));
    assert.deepEqual(await says(at("07:00")), [
      `Payment to receive: Ousmane · Total overdue: 11,000 FCFA · Oldest due date: Dec 10 · Due today: 20,000 FCFA · Due tomorrow: 30,000 FCFA · ${whole}`,
    ]);
  });
});

describe("20,000 due on the first and 50,000 on the 14th, both of them late on the 15th", () => {
  const dates = ["2026-12-01", "2026-12-14"];
  const bothLate = async (found, [first, second] = dates, ...others) => {
    const older = await found.sells({ tag: "SN-014", due: first, price: 40000, received: 20000 });
    const newer = await found.sells({ tag: "SN-020", due: second, price: 50000 });
    for (const values of others) await found.sells(values);
    await found.begins();
    return { older, newer };
  };
  const expected = {
    en: "Payment to receive: Ousmane · Total overdue: 70,000 FCFA · Oldest due date: Dec 1",
    fr: "Paiement à recevoir : Ousmane · Total en retard : 70 000 FCFA · Première échéance : 1er déc.",
  };
  for (const language of ["en", "fr"]) {
    test(`are 70,000 in all, of which the first day is only the oldest, wherever it is said (${language})`, async () => {
      const found = await aFarm(quiet, language);
      const { farm, tick, says, phoneInStep } = found;
      await bothLate(found);
      const { rows } = await server.query("select item_key, day::text, amounts from private.money_owed($1, $2)", [farm, day]);
      assert.deepEqual(rows, [{ item_key: "payment:ousmane", day: "2026-12-01", amounts: { late: 70000, since: "2026-12-01", lateDays: 2, total: 70000 } }]);
      await tick(at("07:00"));
      assert.deepEqual(await says(at("08:00")), [expected[language]]);
      const phone = await phoneInStep();
      assert.deepEqual(await bellOn(phone, farm, language), [expected[language]], "the bell says the same, word for word");

      // In the money of the farm the two have an amount and a day each, and what they come to has the oldest day apart.
      const { sales } = await readSales(phone, farm);
      const balance = balanceOf(sales, day);
      assert.deepEqual([balance.late, balance.since, balance.lateDays, balance.total], [70000, "2026-12-01", 2, 70000]);
      const t = textsIn.getFixedT(language, "finance");
      const parts = (of) => balancePartsIn(t, balanceOf(of, day), language, day).map(({ label, amount, note }) => [plain(label), amount, note && plain(note)]);
      assert.deepEqual(parts(sales), [
        language === "en" ? ["Total overdue", 70000, "Oldest due date: Dec 1"] : ["Total en retard", 70000, "Première échéance : 1er déc."],
      ]);
      const byTag = Object.fromEntries(sales.map((sale) => [sale.sheep.tag, sale]));
      assert.deepEqual(
        ["SN-014", "SN-020"].map((tag) => [...parts([byTag[tag]]), plain(dueWordsIn(t, byTag[tag], language, day))]),
        language === "en"
          ? [
              [["Overdue since Dec 1", 20000, undefined], "Was to be paid by Dec 1"],
              [["Overdue since Dec 14", 50000, undefined], "Was to be paid by Dec 14"],
            ]
          : [
              [["En retard depuis le 1er déc.", 20000, undefined], "Devait être payé au plus tard le 1er déc."],
              [["En retard depuis le 14 déc.", 50000, undefined], "Devait être payé au plus tard le 14 déc."],
            ],
      );
    });
  }

  test("of one and the same day are late since that day", async () => {
    const found = await aFarm();
    await bothLate(found, ["2026-12-01", "2026-12-01"]);
    await found.tick(at("07:00"));
    const said = ["Payment to receive: Ousmane · Overdue since Dec 1: 70,000 FCFA"];
    assert.deepEqual(await found.says(at("08:00")), said);
    assert.deepEqual(await bellOn(await found.phoneInStep(), found.farm, "en"), said);
  });

  test("have their amounts in the bell from the start, also when the word of them comes to the phone by itself", async () => {
    const found = await aFarm();
    const { farm, tick, phoneInStep } = found;
    await bothLate(found);
    // The phone has the sales, and the app has read what there is to see to. Nobody was told of a payment yet.
    const phone = await phoneInStep();
    const before = standingOf(await readBoard(phone, farm, day), await readOwed(phone, farm, owner, day));
    assert.equal(before.owed, undefined);
    assert.equal(await withOwed(phone, before, farm, owner, day), before);
    await tick(at("07:00"));
    assert.deepEqual(await syncAccount(phone, { fetchPage: pagesFor(server, owner), sendChange: changesFor(server, owner) }, owner), { ok: true });
    const now = await withOwed(phone, before, farm, owner, day);
    assert.deepEqual(await bellOn(phone, farm, "en", day, owner, now), [expected.en]);
    assert.deepEqual([now.items, now.tasks], [before.items, before.tasks], "all else is as it was read");
    assert.equal(await withOwed(phone, now, farm, owner, day), now, "and it is not read once more");
  });

  test("beside what is for today, for later and for no day at all, each has its own words", async () => {
    const found = await aFarm();
    const more = [
      { due: day, price: 3000 },
      { due: "2027-01-01", price: 4000 },
      { on: "2026-11-10", price: 5000 },
    ];
    await bothLate(found, dates, ...more);
    await found.tick(at("07:00"));
    const lines = [
      "Payment to receive: Ousmane · Total overdue: 70,000 FCFA · Oldest due date: Dec 1 · Due today: 3,000 FCFA · Total outstanding: 82,000 FCFA",
      "Suggested follow-up: Ousmane · 5,000 FCFA · No due date agreed · Total outstanding: 82,000 FCFA",
    ];
    assert.deepEqual(await found.says(at("08:00")), lines);
    assert.deepEqual(await bellOn(await found.phoneInStep(), found.farm, "en"), lines);
  });

  // What is paid or agreed on while the message waits: with a run of the minute in between, and without one.
  const cases = [
    ["a part of the older one is paid", ({ older }) => older.pays(5000), "Total overdue: 65,000 FCFA · Oldest due date: Dec 1"],
    ["the older one is paid", ({ older }) => older.pays(20000), "Overdue since Dec 14: 50,000 FCFA"],
    ["the newer one is paid", ({ newer }) => newer.pays(50000), "Overdue since Dec 1: 20,000 FCFA"],
    ["the older one was for the 14th too", ({ older }) => older.agrees("2026-12-14"), "Overdue since Dec 14: 70,000 FCFA"],
    ["the older one was for another late day", ({ older }) => older.agrees("2026-12-10"), "Total overdue: 70,000 FCFA · Oldest due date: Dec 10"],
    ["the older one is put off", ({ older }) => older.agrees("2027-01-01"), "Overdue since Dec 14: 50,000 FCFA · Total outstanding: 70,000 FCFA"],
    [
      "the older one is put off to today",
      ({ older }) => older.agrees(day),
      "Overdue since Dec 14: 50,000 FCFA · Due today: 20,000 FCFA · Total outstanding: 70,000 FCFA",
    ],
  ];
  for (const [name, change, text] of cases) {
    test(`while the message waits ${name}`, async () => {
      for (const minuteRan of [true, false]) {
        const found = await aFarm();
        const { farm, tick, says, claim, phoneInStep } = found;
        const both = await bothLate(found);
        await tick(at("07:00"));
        await change(both);
        if (minuteRan) await tick(at("07:30"));
        assert.deepEqual(await says(at("08:00")), [`Payment to receive: Ousmane · ${text}`], `${name}, ${minuteRan}`);
        assert.deepEqual(await claim(at("08:05")), [], "once");
        assert.deepEqual(await bellOn(await phoneInStep(), farm, "en"), [`Payment to receive: Ousmane · ${text}`]);
      }
    });
  }

  test("at midnight and in the new year each is of the day it is for, and the oldest one has its year", async () => {
    const found = await aFarm({ money: true, money_details: true, time_zone: "UTC", money_days: 0 });
    const { farm, tick, says, sells, phoneInStep } = found;
    await sells({ tag: "SN-014", due: "2026-12-31", price: 20000 });
    await sells({ tag: "SN-020", due: "2027-01-01", price: 50000 });
    await found.begins("2026-12-30");
    const phone = await phoneInStep();
    const mornings = [
      ["2026-12-31", "Due today: 20,000 FCFA · Due tomorrow: 50,000 FCFA · Total outstanding: 70,000 FCFA"],
      ["2027-01-01", "Overdue since Dec 31, 2026: 20,000 FCFA · Due today: 50,000 FCFA · Total outstanding: 70,000 FCFA"],
      ["2027-01-02", "Total overdue: 70,000 FCFA · Oldest due date: Dec 31, 2026"],
    ];
    for (const [today, text] of mornings) {
      await tick(at("07:00", today));
      assert.deepEqual(await says(at("07:00", today)), [`Payment to receive: Ousmane · ${text}`], today);
      const calls = { fetchPage: pagesFor(server, owner), sendChange: changesFor(server, owner) };
      assert.deepEqual(await syncAccount(phone, calls, owner), { ok: true });
      assert.deepEqual(await bellOn(phone, farm, "en", today), [`Payment to receive: Ousmane · ${text}`], today);
    }
  });

  test("the names and the amounts that were asked for go with the setting, also while the message waits", async () => {
    for (const minuteRan of [true, false]) {
      const found = await aFarm();
      await bothLate(found);
      await found.tick(at("07:00"));
      await found.prefer(owner, { money_details: false }, found.farm, at("07:20"));
      if (minuteRan) await found.tick(at("07:30"));
      const jobs = await found.claim(at("08:00"));
      assert.deepEqual(
        jobs.map((job) => job.person),
        [owner],
      );
      assert.equal(/70000|20000|50000|amounts|lateDays/.test(JSON.stringify(jobs)), false, "it is not even handed over");
      const { title, body } = messageOf(jobs[0], Date.parse(at("08:00")));
      assert.equal(/Ousmane|SN-|70|Dec 1/.test(title + body), false);
      assert.ok(body.startsWith("Overdue payment · Open the app to see it"), body);
    }
  });

  test("where nobody can tell of how many days it is, only what they come to is said", () => {
    const words = (language, details, owed = null) => {
      const line = { kind: "payment", stage: "late", day: "2026-12-01", details: { count: 2, buyer: "Ousmane", ...details } };
      return plain(sayLine(line, day, language, { shown: true, owed }).text);
    };
    // The amounts of a server that did not count the days yet.
    const amounts = { late: 70000, since: "2026-12-01", total: 90000 };
    assert.equal(words("en", { amounts }), "Total overdue: 70,000 FCFA · Oldest due date: Dec 1 · Total outstanding: 90,000 FCFA");
    assert.equal(words("fr", { amounts }), "Total en retard : 70 000 FCFA · Première échéance : 1er déc. · Solde total : 90 000 FCFA");
    // And of one that only knew all that is owed, with a first day that may never have been agreed on.
    assert.equal(words("en", {}, 70000), "Total outstanding: 70,000 FCFA");
    assert.equal(words("fr", {}, 70000), "Solde total : 70 000 FCFA");
  });
});

describe("a sale for which nobody agreed on a day", () => {
  test("is never due nor late: from a month after it on it is suggested to ask, and only what was agreed is due", async () => {
    const { farm, sells, begins, tick, says, toldWords, told, phoneInStep } = await aFarm({ ...quiet, money_days: 3 });
    await sells({ tag: "SN-014", on: "2026-11-15", buyer: "Awa", price: 80000, received: 20000 });
    await sells({ tag: "SN-020", on: "2026-11-15", buyer: "Ousmane", due: day });
    await begins(dayFrom(-2));
    await tick(at("07:00", dayFrom(-1)));
    assert.deepEqual(
      await says(at("08:00", dayFrom(-1))),
      ["Payment to receive: Ousmane · Due tomorrow: 20,000 FCFA"],
      "nobody is asked before the month is over",
    );
    await tick(at("07:00"));
    const lines = ["Payment to receive: Ousmane · Due today: 20,000 FCFA", "Suggested follow-up: Awa · 60,000 FCFA · No due date agreed"];
    assert.deepEqual(await says(at("08:00")), lines);
    assert.deepEqual((await toldWords(owner, "kind = 'payment' and resolved_at is null")).sort(), ["normal payment follow", "normal payment today"]);
    const phone = await phoneInStep();
    assert.deepEqual(await bellOn(phone, farm, "en"), [...lines].sort());
    assert.deepEqual(await bellOn(phone, farm, "fr"), [
      "Paiement à recevoir : Ousmane · Paiement dû aujourd'hui : 20 000 FCFA",
      "Relance suggérée : Awa · 60 000 FCFA · Aucune échéance convenue",
    ]);
    const { sales } = await readSales(phone, farm);
    const wordsOf = (tag, language, today) => {
      const sale = sales.find((one) => one.sheep.tag === tag);
      return plain(dueWordsIn(textsIn.getFixedT(language, "finance"), sale, language, today));
    };
    assert.deepEqual(
      [wordsOf("SN-014", "en", day), wordsOf("SN-014", "fr", day), wordsOf("SN-014", "en", dayFrom(-1)), wordsOf("SN-020", "en", day)],
      [
        "Suggested follow-up · No due date agreed",
        "Relance suggérée · Aucune échéance convenue",
        "No due date agreed · Follow-up suggested from Dec 15",
        "To be paid today",
      ],
    );
    assert.deepEqual(
      [balanceOf(sales, dayFrom(40)).late, balanceOf(sales, dayFrom(40)).undated],
      [20000, 60000],
      "of the two only the agreed one is ever late",
    );

    // The day after, the one is late, and the other still is only a suggestion: each is there once.
    await tick(at("07:00", dayFrom(1)));
    assert.deepEqual(await says(at("08:00", dayFrom(1))), [
      "Payment to receive: Ousmane · Overdue since Dec 15: 20,000 FCFA",
      "Suggested follow-up: Awa · 60,000 FCFA · No due date agreed",
    ]);
    assert.deepEqual((await told(owner, "kind = 'payment' and resolved_at is null")).map((row) => [row.item_key, row.stage, row.priority]).sort(), [
      ["payment:awa", "follow", "normal"],
      ["payment:ousmane", "late", "high"],
    ]);
  });

  test("of a buyer who has a day for something else has a line of its own, and none of the two is said twice", async () => {
    const { farm, sells, begins, tick, says, told, phoneInStep } = await aFarm();
    const agreed = await sells({ due: day });
    await sells({ on: "2026-11-10", price: 50000 });
    await sells({ on: "2026-11-12", price: 1000 });
    await begins();
    await tick(at("07:00"));
    const lines = [
      "Payment to receive: Ousmane · Due today: 20,000 FCFA · Total outstanding: 71,000 FCFA",
      "Suggested follow-up: Ousmane · 51,000 FCFA · No due date agreed · Total outstanding: 71,000 FCFA",
    ];
    assert.deepEqual(await says(at("08:00")), lines);
    assert.deepEqual(await bellOn(await phoneInStep(), farm, "en"), lines);
    for (const hour of ["09:00", "10:00"]) await tick(at(hour));
    const open = async () => (await told(owner, "kind = 'payment' and resolved_at is null")).map((row) => `${row.item_key} ${row.stage}`).sort();
    assert.deepEqual(await open(), ["follow:ousmane follow", "payment:ousmane today"]);
    // Once the one with a day is paid, what is left has the line of the buyer.
    await agreed.pays(20000);
    await tick(at("07:00", dayFrom(1)));
    assert.deepEqual(await says(at("08:00", dayFrom(1))), ["Suggested follow-up: Ousmane · 51,000 FCFA · No due date agreed"]);
    assert.deepEqual(await open(), ["payment:ousmane follow"]);
  });
});

describe("a day that is agreed on, changed or taken away while the message waits", () => {
  // From what it was to what it is, and what goes out: with a run of the minute in between, and without one.
  const cases = [
    ["a day is agreed on: today", {}, day, ["Payment to receive: Ousmane · Due today: 20,000 FCFA"], ["2026-12-15 today"]],
    ["a day is agreed on: a past one", {}, dayFrom(-3), ["Payment to receive: Ousmane · Overdue since Dec 12: 20,000 FCFA"], ["2026-12-12 late"]],
    ["a day is agreed on: far from now", {}, "2027-02-01", [], []],
    ["a day is moved", { due: day }, dayFrom(2), ["Payment to receive: Ousmane · Due Dec 17: 20,000 FCFA"], ["2026-12-17 soon"]],
    ["a day is taken away", { due: day }, null, ["Suggested follow-up: Ousmane · 20,000 FCFA · No due date agreed"], null],
    ["a day is taken away, a week after the sale", { due: day, on: "2026-12-08" }, null, [], []],
  ];
  for (const [name, sale, until, lines, stands] of cases) {
    test(name, async () => {
      for (const minuteRan of [true, false]) {
        const { sells, begins, tick, says, told, claim } = await aFarm();
        const { agrees } = await sells(sale);
        await begins();
        await tick(at("07:00"));
        assert.equal((await told(owner, "kind = 'summary'")).length, 1);
        await agrees(until);
        if (minuteRan) await tick(at("07:30"));
        assert.deepEqual(await says(at("08:00")), lines, `${name}, ${minuteRan}`);
        assert.deepEqual(await claim(at("08:05")), [], "once");
        if (stands !== null) {
          await tick(at("08:06"));
          const open = await told(owner, "kind = 'payment' and resolved_at is null");
          assert.deepEqual(
            open.map((row) => `${row.day} ${row.stage}`),
            stands,
          );
        }
        // And the next morning says it as it is then, once.
        await tick(at("07:00", dayFrom(1)));
        const [next = "", ...others] = await says(at("08:00", dayFrom(1)));
        assert.deepEqual(others, []);
        const later = { [day]: "Overdue since Dec 15", [dayFrom(-3)]: "Overdue since Dec 12", [dayFrom(2)]: "Due tomorrow", null: "No due date agreed" }[until];
        assert.equal(next === "" ? undefined : later, lines.length === 0 ? undefined : later);
        assert.ok(next === "" || next.includes(later), next);
      }
    });
  }

  test("on the phone the bell goes by that at once, without a connection", async () => {
    const { farm, sells, begins, tick, phoneInStep } = await aFarm();
    const { ram, terms } = await sells({});
    await begins();
    await tick(at("07:00"));
    const phone = await phoneInStep();
    assert.deepEqual(await bellOn(phone, farm, "en"), ["Suggested follow-up: Ousmane · 20,000 FCFA · No due date agreed"]);
    const agreeHere = (due) => phone.run("update sheep_prices set sale_terms = ? where sheep_id = ?", [JSON.stringify({ ...terms, due }), ram]);
    await agreeHere(day);
    assert.deepEqual(await bellOn(phone, farm, "en"), ["Payment to receive: Ousmane · Due today: 20,000 FCFA"]);
    await agreeHere("2027-01-01");
    assert.deepEqual(await bellOn(phone, farm, "en"), ["Payment to receive: Ousmane · Due Jan 1, 2027: 20,000 FCFA"]);
    await agreeHere(null);
    assert.deepEqual(await bellOn(phone, farm, "en", dayFrom(-1)), [], "asking is for tomorrow");
  });
});

describe("two people, each the owner of one farm and a worker in the other", () => {
  test("each hears of the money of their own farm alone, and has none of the other's on their phone", async () => {
    const { farm, as, phone, prefer, sells, begins, tick, claim } = await aFarm();
    const second = await createFarm(server, worker, "Baobab");
    await join(server, worker, second, owner, "Awa");
    for (const person of [owner, worker]) {
      await phone(person, { device: "tablet", farmId: second });
      await prefer(person, quiet, second);
    }
    await sells({ tag: "SN-014", due: day });
    const ram = await addSheep(server, worker, second, { tag_number: "B-1", sex: "male" });
    await done(await as(worker, "update public.sheep set status = 'sold', sale_date = '2026-11-15' where id = $1", [ram]));
    const [{ sale_id: sale }] = (await server.query("select sale_id from public.sheep where id = $1", [ram])).rows;
    await setPrices(server, worker, second, ram, {
      sale_price: 90000,
      sale_terms: JSON.stringify({ id: randomUUID(), sale, received: 1000, buyer: "Modou", due: day }),
    });
    await begins();
    await tick(at("07:00"));

    // Each message is of one farm, for one person: that of the money goes to its owner.
    const jobs = await claim(at("08:00"));
    const linesFor = (person) =>
      jobs
        .filter((job) => job.person === person)
        .map((job) => [
          job.farm_name,
          ...plain(messageOf(job, Date.parse(at("08:00"))).body)
            .split("\n")
            .map((line) => line.replace(/ · (Keur Samba|Baobab)$/, "")),
        ]);
    assert.deepEqual(linesFor(owner), [["Keur Samba", "Payment to receive: Ousmane · Due today: 20,000 FCFA"]]);
    assert.deepEqual(linesFor(worker), [["Baobab", "Payment to receive: Modou · Due today: 89,000 FCFA"]]);

    // On a phone that holds both farms, the bell and the money are those of the farm its person owns.
    for (const [person, own, other, line] of [
      [owner, farm, second, "Payment to receive: Ousmane · Due today: 20,000 FCFA"],
      [worker, second, farm, "Payment to receive: Modou · Due today: 89,000 FCFA"],
    ]) {
      const database = await openPhone();
      assert.deepEqual(await syncAccount(database, { fetchPage: pagesFor(server, person), sendChange: changesFor(server, person) }, person), { ok: true });
      assert.deepEqual([await bellOn(database, own, "en", day, person), await bellOn(database, other, "en", day, person)], [[line], []]);
      assert.equal(await readOwed(database, other, person, day), null);
      assert.deepEqual(
        (await readSales(database, other)).sales
          .map((one) => [one.price, one.owed])
          .flat()
          .filter(Boolean),
        [],
      );
      const held = async (table) => (await database.all(`select farm_id from ${table}`)).map((row) => row.farm_id);
      assert.deepEqual([await held("sheep_prices"), (await held("sheep")).sort()], [[own], [farm, second].sort()], "the animals of both, the prices of one");
    }
  });
});

describe("the phone and the server", () => {
  test("have the same lines, days, stages and amounts, on farms made at random", async () => {
    let seed = 20261215;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const oneOf = (list) => list[Math.floor(random() * list.length)];
    for (let round = 0; round < 6; round += 1) {
      const { farm, sells, phoneInStep } = await aFarm();
      for (let index = 0; index < 14; index += 1) {
        const { pays } = await sells({
          tag: `R-${index}`,
          on: dayFrom(-Math.floor(random() * 60)),
          due: random() < 0.4 ? null : dayFrom(Math.floor(random() * 12) - 5),
          buyer: oneOf(["Ousmane", " ousmane ", "OUSMANE", "Awa", "Fatou Ndiaye", null]),
          price: oneOf([20000, 45000, 12500.5]),
          received: oneOf([0, 5000, 12500]),
        });
        if (random() < 0.4) await pays(oneOf([1000, 7500.25, 45000]));
      }
      const phone = await phoneInStep();
      const { sales } = await readSales(phone, farm);
      for (const today of [dayFrom(-4), day, dayFrom(3), dayFrom(31)]) {
        const { rows } = await server.query(
          "select item_key, day::text, state, private.notice_stage('payment', state, day, $2, false) as stage, amounts from private.money_owed($1, $2)",
          [farm, today],
        );
        const ofServer = rows
          .filter((row) => row.state === "due" || row.day <= today)
          .map((row) => [row.item_key, { day: row.day, stage: row.stage, priority: row.stage === "late" ? "high" : "normal", amounts: row.amounts }]);
        const inOrder = (lines) => Object.fromEntries([...lines].sort(([one], [other]) => (one < other ? -1 : 1)));
        assert.deepEqual(inOrder(owedOf(sales, today)), inOrder(ofServer), `round ${round}, ${today}`);
      }
    }
  });

  test("say each line in the same words, in both languages, with the amounts and without them", () => {
    const amounts = [
      { today: 20000, total: 20000 },
      { today: 20000, next: 50000, nextDay: "2027-01-01", total: 70000 },
      { late: 10000, since: "2026-12-10", lateDays: 1, total: 10000 },
      { late: 10000, since: "2026-12-10", lateDays: 1, today: 5000, next: 7000, nextDay: "2026-12-16", total: 22000 },
      { late: 10000, since: "2026-12-01", lateDays: 3, total: 10000 },
      { late: 10000, since: "2025-12-01", lateDays: 2, today: 5000, next: 7000, nextDay: "2026-12-16", total: 22000 },
      { late: 10000, since: "2026-12-10", total: 10000 },
      { next: 7000, nextDay: "2026-12-16", total: 9000 },
      { next: 7000, nextDay: "2026-12-18", total: 7000 },
      null,
    ];
    for (const language of ["en", "fr"]) {
      const app = noticeWordsIn(textsIn, language);
      const same = (line) =>
        assert.deepEqual(
          sayLine(line, day, language, { shown: true }),
          app.say({ ...line, details: { ...line.details, amounts: line.details.amounts ?? undefined } }, day),
        );
      for (const one of amounts) {
        for (const [stage, on] of [
          ["late", "2026-12-10"],
          ["today", day],
          ["soon", "2026-12-16"],
          ["soon", "2026-12-18"],
        ]) {
          for (const who of [{ buyer: "Ousmane", count: 2 }, { count: 1, tag: "SN-090" }, { count: 2 }])
            same({ kind: "payment", stage, day: on, details: { ...who, amounts: one } });
        }
      }
      for (const one of [{ undated: 60000, total: 60000 }, { undated: 60000, total: 80000 }, null]) {
        same({ kind: "payment", stage: "follow", day, details: { count: 1, buyer: "Awa", amounts: one } });
      }
    }
  });
});
