// Checks that a report that was made is only given away as what the screen shows, to whoever may see
// it, for as long as that is so: not once its animal is gone or anything in it has changed, not for
// another reader, farm, period or language, not by a press that comes too late, nor by a file that
// is ready too late. The screens of the app themselves, on the phones of an owner and of a worker
// with the sync between them. The windows of the phone (to open, send, print and save) are played:
// they note what they are handed. What a browser is handed is in given-to-the-browser.test.mjs.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { chooseFarm, readMyFarms } from "../farm-records.ts";
import { textsIn } from "../../notifications/testing/app-texts.mjs";
import { addHealthRecord, addSheep, addWeight, createFarm, done, newServer, removeMember } from "../../../lib/sync/testing/phone-and-server.mjs";
import { asUser } from "../../../../supabase/tests/server-database.mjs";
import {
  aFarm as aFarmOn,
  aWait,
  hasBegun,
  keptFiles,
  leftPages,
  nothingIsLeft,
  phone,
  playScreens,
  price,
  someTimePasses,
  vetNote,
  ways,
} from "./testing/report-screens.mjs";

await playScreens("android");

let server;
before(async () => {
  server = await newServer();
});
after(() => server.close());
const aFarm = () => aFarmOn(server);

describe("a report that is still what the screen shows", () => {
  for (const language of ["en", "fr"]) {
    test(`is opened, sent, printed and saved, each time it is asked for, and by nobody else (${language})`, async () => {
      const { samba, theirs, opens } = await aFarm();
      const screen = await opens("SheepReportScreen", theirs, { id: samba, language });
      await screen.makes();
      assert.deepEqual(phone.handed, [], "a file that is ready goes nowhere by itself");
      assert.deepEqual(screen.offers(), ways);
      for (const how of ways) await screen.presses(how);
      assert.deepEqual(
        phone.handed.map((one) => one.how),
        ways,
      );
      for (const { page } of phone.handed) {
        assert.ok(page.includes("Samba") && page.includes("PPR"), page);
        assert.equal(
          page.includes(vetNote) || page.includes("Oxytetracycline") || page.includes(price),
          false,
          "it is for a buyer until somebody says otherwise",
        );
      }
      // What is heard of the farm without anything of this animal being another one changes nothing.
      await theirs.connect();
      await screen.settle();
      assert.deepEqual(screen.offers(), ways);
      screen.close();
    });
  }

  test("of the flock and of the money too, the money for the owner alone", async () => {
    const { mine, theirs, opens } = await aFarm();
    const flock = await opens("FlockReportScreen", theirs);
    await flock.makes();
    await flock.presses("send");
    const money = await opens("MoneyReportScreen", mine);
    await money.makes();
    await money.presses("send");
    const [ofFlock, ofMoney] = phone.handed;
    assert.equal(/85[\s,.\u202f\u00a0]?000/.test(ofFlock.page) || ofFlock.page.includes("FCFA"), false, "no price is in that of the flock");
    assert.ok(/85[\s,.\u202f\u00a0]?000/.test(ofMoney.page), ofMoney.page);
    const refused = await opens("MoneyReportScreen", theirs);
    await refused.settle();
    assert.deepEqual([refused.all("Redirect").length, refused.all("Button").length], [1, 0]);
    for (const screen of [flock, money, refused]) screen.close();
  });
});

describe("a report whose animal is gone", () => {
  test("is offered no more once the phone has heard of it, and a press that was under way gives nothing away", async () => {
    const { samba, mine, theirs, opens, removes, inStep } = await aFarm();
    const screen = await opens("SheepReportScreen", theirs, { id: samba });
    await screen.reads("vet");
    await screen.makes();
    const buttons = screen.buttons();
    await removes();
    await inStep(mine, theirs);
    await screen.settle();
    assert.deepEqual([screen.isReady(), screen.offers()], [false, []]);
    assert.ok(screen.says(textsIn.getFixedT("en", "sheep")("gone.title")));
    await screen.pressesLate(buttons);
    assert.deepEqual(await theirs.waiting(), { waiting: 0, refused: 0 });
    screen.close();
  });

  test("is not given away by a press before the screen has heard of it: it is read once more first", async () => {
    for (const how of ways) {
      const { samba, theirs, opens } = await aFarm();
      const screen = await opens("SheepReportScreen", theirs, { id: samba });
      await screen.makes();
      // On the phone, and told to nobody.
      await theirs.db.run("update sheep set deleted_at = '2026-12-31T10:00:00+00:00' where id = ?", [samba]);
      assert.deepEqual(screen.offers(), ways);
      await screen.presses(how);
      assert.deepEqual([phone.handed, screen.isReady()], [[], false], how);
      screen.close();
    }
  });

  test("while a folder is picked for it, is not written there", async () => {
    const { samba, mine, theirs, opens, removes, inStep } = await aFarm();
    const screen = await opens("SheepReportScreen", theirs, { id: samba });
    await screen.makes();
    let picks;
    phone.picking = new Promise((resolve) => {
      picks = resolve;
    });
    someTimePasses();
    const saving = screen.buttons().save();
    await removes();
    await inStep(mine, theirs);
    picks();
    await saving;
    await screen.settle();
    assert.deepEqual(phone.handed, []);
    screen.close();
  });

  test("and there again under the same id, is made anew: neither the old file nor one that was on its way comes back", async () => {
    for (const isMaking of [false, true]) {
      const { samba, mine, theirs, opens, inStep } = await aFarm();
      const screen = await opens("SheepReportScreen", theirs, { id: samba });
      const printing = aWait();
      if (isMaking) {
        phone.printing = printing.wait;
        await screen.begins();
        await hasBegun(printing);
      } else {
        await screen.makes();
      }
      const removed = (at) => server.query("update public.sheep set deleted_at = $2 where id = $1", [samba, at]);
      await removed("2026-12-31T10:00:00+00:00");
      await inStep(mine, theirs);
      await screen.settle();
      assert.equal(screen.isReady(), false);
      await removed(null);
      await inStep(mine, theirs);
      await screen.settle();
      printing.comes();
      if (isMaking) await screen.until(nothingIsLeft, "the end of the one that was being made");
      await screen.settle(40);
      assert.deepEqual([screen.isReady(), screen.offers()], [false, []], isMaking ? "it was ready too late" : "it is not the file of before");
      // Asked for again, it is there again.
      phone.printing = null;
      await screen.makes();
      await screen.presses("open");
      assert.equal(phone.handed.length, 1);
      screen.close();
    }
  });

  test("while it is made, is never ready", async () => {
    const { samba, mine, theirs, opens, removes, inStep } = await aFarm();
    const screen = await opens("SheepReportScreen", theirs, { id: samba });
    const printing = aWait();
    phone.printing = printing.wait;
    await screen.begins();
    await hasBegun(printing);
    await removes();
    await inStep(mine, theirs);
    printing.comes();
    await screen.until(nothingIsLeft, "the end of it");
    await screen.settle(40);
    assert.deepEqual([screen.isReady(), screen.offers()], [false, []]);
    screen.close();
  });
});

describe("a report that the screen shows otherwise by now", () => {
  test("says so, and is made again: for what was corrected, weighed or noted since, on this phone or on another one", async () => {
    const changes = [
      ["a weight", ({ server: on, owner, farm, samba }) => addWeight(on, owner, farm, samba, { weight_kg: 43, measured_on: "2026-12-20" })],
      [
        "a care",
        ({ server: on, owner, farm, samba }) => addHealthRecord(on, owner, farm, samba, { kind: "deworming", title: "Ivermectin", recorded_on: "2026-12-20" }),
      ],
      [
        "a name",
        async ({ server: on, owner, samba }) =>
          done(await asUser(on, owner, () => on.query("update public.sheep set name = 'Samba II' where id = $1", [samba]))),
      ],
    ];
    for (const [name, change] of changes) {
      const found = await aFarm();
      const { samba, mine, theirs, opens, inStep } = found;
      const screen = await opens("SheepReportScreen", theirs, { id: samba });
      await screen.makes();
      const buttons = screen.buttons();
      await change(found);
      await inStep(mine, theirs);
      await screen.settle();
      assert.deepEqual([screen.isReady(), screen.isOutdated()], [false, true], name);
      await screen.pressesLate(buttons);
      await screen.makes();
      assert.equal(screen.isOutdated(), false);
      await screen.presses("send");
      assert.equal(phone.handed.length, 1, name);
      screen.close();
    }
  });

  test("for the vet, is not there for a buyer, nor again for the vet without being made", async () => {
    const { samba, theirs, opens } = await aFarm();
    const screen = await opens("SheepReportScreen", theirs, { id: samba });
    await screen.reads("vet");
    await screen.makes();
    await screen.presses("open");
    assert.ok(phone.handed[0].page.includes(vetNote));
    const buttons = screen.buttons();
    await screen.reads("buyer");
    assert.deepEqual([screen.isReady(), screen.offers()], [false, []]);
    await screen.pressesLate(buttons);
    await screen.reads("vet");
    assert.equal(screen.isReady(), false);
    await screen.reads("buyer");
    await screen.makes();
    await screen.pressesLate(buttons);
    await screen.presses("send");
    assert.deepEqual([phone.handed.length, phone.handed[1].page.includes(vetNote)], [2, false]);
    screen.close();
  });

  test("in another language, or of another month, is not there", async () => {
    const { samba, mine, theirs, opens } = await aFarm();
    const sheep = await opens("SheepReportScreen", theirs, { id: samba });
    await sheep.makes();
    const buttons = sheep.buttons();
    sheep.world.language = "fr";
    sheep.draw();
    await sheep.settle();
    assert.deepEqual([sheep.isReady(), sheep.offers()], [false, []]);
    await sheep.pressesLate(buttons);
    for (const [name, change] of [
      ["FlockReportScreen", { month: "2026-11" }],
      ["MoneyReportScreen", { period: "2026" }],
    ]) {
      const screen = await opens(name, mine);
      await screen.makes();
      const its = screen.buttons();
      screen.world.goes(change);
      await screen.settle();
      assert.deepEqual([screen.isReady(), screen.offers()], [false, []], name);
      await screen.pressesLate(its);
      screen.close();
    }
    sheep.close();
  });
});

describe("a report that is asked for, and is not wanted any more before it is ready", () => {
  for (const language of ["en", "fr"]) {
    test(`is never ready and leaves nothing of itself on the phone, and the one after it is made in peace (${language})`, async () => {
      const { samba, theirs, opens } = await aFarm();
      const screen = await opens("SheepReportScreen", theirs, { id: samba, language });
      const [first, second] = [aWait(), aWait()];
      await screen.reads("vet");
      phone.printing = first.wait;
      await screen.begins();
      await hasBegun(first);
      await screen.reads("buyer");
      assert.ok(screen.isIdle(), "the one for the buyer can be asked for at once");
      phone.printing = second.wait;
      await screen.begins();
      await hasBegun(second);
      const pages = leftPages();
      assert.equal(pages.length, 2);

      first.comes();
      await screen.until(() => leftPages().length === 1 && keptFiles().length === 0, "the end of the one for the vet");
      await screen.settle();
      assert.deepEqual([screen.isReady(), screen.isIdle()], [false, false], "only the newer one is being made");
      assert.deepEqual([keptFiles(), leftPages()], [[], [pages[1]]], "nothing for the vet is left, and the page for the buyer was not taken away");
      second.comes();
      await screen.until(screen.isReady, "the file for the buyer");
      assert.deepEqual([keptFiles().length, leftPages()], [1, []]);
      await screen.presses("send");
      assert.deepEqual(
        phone.handed.map(({ how, title, page }) => [how, title, page.includes(vetNote)]),
        [["send", `#014 · Samba, ${textsIn.getFixedT(language, "reports")("sheep.versions.buyer")}`, false]],
      );
      screen.close();
    });
  }

  test("is not ready either when the same is chosen once more, nor when its screen was left", async () => {
    const { samba, theirs, opens } = await aFarm();
    for (const isLeft of [false, true]) {
      const screen = await opens("SheepReportScreen", theirs, { id: samba });
      const printing = aWait();
      await screen.reads("vet");
      phone.printing = printing.wait;
      await screen.begins();
      await hasBegun(printing);
      if (isLeft) {
        screen.close();
      } else {
        await screen.reads("buyer");
        await screen.reads("vet");
      }
      printing.comes();
      await screen.until(nothingIsLeft, "the end of it");
      await screen.settle();
      if (!isLeft) assert.deepEqual([screen.isReady(), screen.isIdle()], [false, true]);
      assert.deepEqual([keptFiles(), leftPages(), phone.handed], [[], [], []], isLeft ? "left" : "chosen once more");
      screen.close();
    }
  });

  test("but waits on its screen for whoever looked at something else meanwhile", async () => {
    const { samba, theirs, opens } = await aFarm();
    const screen = await opens("SheepReportScreen", theirs, { id: samba });
    const printing = aWait();
    phone.printing = printing.wait;
    await screen.begins();
    await hasBegun(printing);
    screen.world.isInView = false;
    printing.comes();
    await screen.until(screen.isReady, "its file");
    screen.world.isInView = true;
    await screen.presses("open");
    assert.equal(phone.handed.length, 1);
    screen.close();
  });
});

describe("a report of somebody who may not see it any more", () => {
  test("is not given away: they were taken out of the farm", async () => {
    const { samba, farm, owner, worker, theirs, opens } = await aFarm();
    const screen = await opens("SheepReportScreen", theirs, { id: samba });
    await screen.makes();
    const buttons = screen.buttons();
    await removeMember(server, owner, farm, worker);
    // Before the screen has heard of it: only their membership is over on this phone.
    await theirs.db.run("update farm_members set deleted_at = '2026-12-31T10:00:00+00:00' where user_id = ?", [worker]);
    await screen.pressesLate(buttons);
    await theirs.connect();
    await screen.settle();
    assert.deepEqual([screen.isReady(), screen.offers()], [false, []]);
    await screen.pressesLate(buttons);
    screen.close();
  });

  test("nor from another farm of theirs, though the animal is there under the same number", async () => {
    const { samba, worker, theirs, opens } = await aFarm();
    const second = await createFarm(server, worker, "Baobab");
    await addSheep(server, worker, second, { tag_number: "014", name: "Samba", sex: "male" });
    await theirs.connect();
    const screen = await opens("SheepReportScreen", theirs, { id: samba });
    await screen.makes();
    const buttons = screen.buttons();
    // The choice is made, and no screen has been told.
    await theirs.db.run("insert or replace into local_meta (key, value) values ('current-farm', ?)", [second]);
    assert.equal((await readMyFarms(theirs.db, worker)).farm.id, second);
    await screen.pressesLate(buttons);
    await chooseFarm(theirs.db, second);
    await screen.settle();
    assert.deepEqual([screen.isReady(), screen.offers()], [false, []]);
    screen.close();
  });

  test("nor the money of a farm that is no longer theirs", async () => {
    const { mine, opens, farm, owner } = await aFarm();
    const screen = await opens("MoneyReportScreen", mine);
    await screen.makes();
    const buttons = screen.buttons();
    await mine.db.run("update farm_members set role = 'worker' where farm_id = ? and user_id = ?", [farm, owner]);
    await screen.pressesLate(buttons);
    screen.close();
  });

  test("nor while the phone may not have the whole farm", async () => {
    const { samba, theirs, opens } = await aFarm();
    const screen = await opens("SheepReportScreen", theirs, { id: samba });
    await screen.makes();
    screen.world.farmIsWhole = false;
    screen.draw();
    await screen.settle();
    assert.deepEqual([screen.isReady(), screen.offers()], [false, []]);
    screen.close();
  });
});
