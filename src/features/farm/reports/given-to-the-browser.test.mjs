// Checks what a browser is handed of a report. There is no file that waits for a press there: the page
// goes to the print window, and the workbook to the downloads, as soon as it is made. So it has to be
// what the screen shows in that very moment: not for the vet once a buyer is chosen, however long its
// picture or its page took, not after the animal is gone or the person is no longer in the farm, and not
// once somebody has asked for another one. The screens of the app themselves, with a browser that is
// played (see testing/report-screens.mjs). Run with: npm run test:local
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";

import { textsIn } from "../../notifications/testing/app-texts.mjs";
import { html } from "../../../lib/files/page.ts";
import { addWeight, newServer, removeMember } from "../../../lib/sync/testing/phone-and-server.mjs";
import { aFarm as aFarmOn, aWait, frames, hasBegun, phone, playScreens, price, vetNote } from "./testing/report-screens.mjs";

await playScreens("web");

let server;
before(async () => {
  server = await newServer();
});
after(() => server.close());

// Everybody gets a farm of their own, where Samba has a picture: it is waited for before the page is made.
const aFarm = () => aFarmOn(server, { photo: true });
const sayIn = (language) => textsIn.getFixedT(language, "reports");
const titleFor = (reader, language = "en") => `#014 · Samba, ${sayIn(language)(`sheep.versions.${reader}`)}`;
// What went to the print window: the title of each page, and whether it has what only the vet reads.
const printed = () => phone.handed.map(({ how, title, page }) => ({ how, title, isOfTheVet: page.includes(vetNote) || page.includes("Oxytetracycline") }));
const onePage = (reader, language) => [{ how: "print window", title: titleFor(reader, language), isOfTheVet: reader === "vet" }];
const hasNoPrice = () => phone.handed.every(({ page }) => !page.includes(price) && !/85[\s,.\u202f\u00a0]000/.test(page) && !page.includes("FCFA"));

// Where the making of a page waits: for the picture of the animal, and then for the page to be laid out.
const waits = ["photo", "loading"];
// Opens the page of Samba for the vet, asks for it, and stays in the middle of that.
async function inTheMiddle(found, wait, { language = "en", reader = "vet" } = {}) {
  const held = aWait();
  phone[wait] = held.wait;
  const screen = await found.opens("SheepReportScreen", found.theirs, { id: found.samba, language });
  if (reader === "vet") await screen.reads("vet");
  await screen.begins();
  await hasBegun(held);
  await screen.settle();
  assert.deepEqual([screen.isIdle(), phone.handed, frames.size], [false, [], wait === "loading" ? 1 : 0], "it is being made");
  const [frame] = frames;
  const ends = async () => {
    held.comes();
    await screen.until(() => !frames.has(frame), "the end of it");
    await screen.settle(60);
  };
  return { screen, ends };
}

// Right before something goes, the farm is read once more on the phone. This holds that up, until `comes`.
function readsSlowly(db) {
  const [held, began] = [aWait(), aWait()];
  for (const name of ["all", "first", "inOneTransaction"]) {
    const reads = db[name];
    db[name] = async (...asked) => {
      began.comes();
      await held.wait;
      return reads(...asked);
    };
  }
  return { begins: began.wait, comes: held.comes };
}

describe("a page that a browser prints", () => {
  let found;
  beforeEach(async () => {
    found = await aFarm();
  });

  for (const language of ["en", "fr"]) {
    for (const reader of ["buyer", "vet"]) {
      test(`is the one that was asked for, once: for the ${reader} (${language})`, async () => {
        const screen = await found.opens("SheepReportScreen", found.theirs, { id: found.samba, language });
        await screen.reads(reader);
        assert.equal(screen.version(), sayIn(language)(`sheep.versions.${reader}`));
        await screen.begins();
        await screen.until(() => phone.handed.length > 0, "its page");
        await screen.settle(40);
        assert.deepEqual(printed(), onePage(reader, language));
        assert.ok(hasNoPrice(), "what it cost is on no page");
        assert.deepEqual([frames.size, screen.isIdle(), screen.isOutdated(), screen.isReady()], [0, true, false, false]);
        screen.close();
      });
    }

    for (const wait of waits) {
      test(`is none for the vet once a buyer is chosen, while its ${wait === "photo" ? "picture" : "page"} is on its way (${language})`, async () => {
        const { screen, ends } = await inTheMiddle(found, wait, { language });
        await screen.reads("buyer");
        assert.equal(screen.version(), sayIn(language)("sheep.versions.buyer"));
        assert.ok(screen.isIdle(), "the one for the buyer can be asked for at once");
        await ends();
        assert.deepEqual([printed(), frames.size], [[], 0], "the browser gets nothing, and nothing of it is left");
        assert.deepEqual([screen.isIdle(), screen.isOutdated()], [true, false], "nobody is told that the farm has changed: it has not");

        await screen.begins();
        await screen.until(() => phone.handed.length > 0, "the page for the buyer");
        await screen.settle(40);
        assert.deepEqual(printed(), onePage("buyer", language));
        assert.ok(hasNoPrice());
        screen.close();
      });
    }
  }

  for (const wait of waits) {
    test(`is none once a buyer is chosen while the farm is read once more, after its ${wait === "photo" ? "picture" : "page"} came`, async () => {
      const { screen, ends } = await inTheMiddle(found, wait);
      const reading = readsSlowly(found.theirs.db);
      const ended = ends();
      await reading.begins;
      await screen.reads("buyer");
      reading.comes();
      await ended;
      await screen.settle(60);
      assert.deepEqual([printed(), frames.size, screen.isIdle(), screen.isOutdated()], [[], 0, true, false]);
      screen.close();
    });

    test(`is not there again once the vet is chosen once more, and is made anew when it is asked for (${wait})`, async () => {
      const { screen, ends } = await inTheMiddle(found, wait);
      await screen.reads("buyer");
      await screen.reads("vet");
      assert.ok(screen.isIdle());
      await ends();
      assert.deepEqual([printed(), frames.size], [[], 0], "what was asked for before is over, also when the same is on the screen again");
      await screen.begins();
      await screen.until(() => phone.handed.length > 0, "its page");
      await screen.settle(40);
      assert.deepEqual(printed(), onePage("vet"));
      screen.close();
    });

    test(`gives way to one that is asked for after it, whichever is ready first (${wait})`, async () => {
      const first = await inTheMiddle(found, wait);
      const { screen } = first;
      await screen.reads("buyer");
      const second = aWait();
      phone[wait] = second.wait;
      await screen.begins();
      await hasBegun(second);
      // The newer one is still on its way when the older one is ready, and nothing of it is taken away with that.
      await first.ends();
      assert.deepEqual([printed(), frames.size, screen.isIdle()], [[], wait === "loading" ? 1 : 0, false]);
      second.comes();
      await screen.until(() => phone.handed.length > 0, "the page for the buyer");
      await screen.settle(40);
      assert.deepEqual([printed(), frames.size, screen.isIdle()], [onePage("buyer"), 0, true]);
      screen.close();
    });

    test(`is none of an animal that somebody removed meanwhile, or wrote something else of (${wait})`, async () => {
      const gone = await inTheMiddle(found, wait);
      await found.removes();
      await found.inStep(found.mine, found.theirs);
      await gone.ends();
      assert.deepEqual([printed(), frames.size], [[], 0]);
      assert.ok(gone.screen.says(textsIn.getFixedT("en", "sheep")("gone.title")));
      gone.screen.close();

      const other = await aFarm();
      const changed = await inTheMiddle(other, wait);
      // On the phone, and the screen has not heard of it: it is read once more right before it goes.
      await other.theirs.db.run("update sheep set name = 'Samba II' where id = ?", [other.samba]);
      await changed.ends();
      await changed.screen.until(changed.screen.isOutdated, "that the farm has changed");
      assert.deepEqual([printed(), frames.size, changed.screen.isOutdated(), changed.screen.isIdle()], [[], 0, true, true]);
      changed.screen.close();

      const third = await aFarm();
      const weighed = await inTheMiddle(third, wait);
      await addWeight(server, third.owner, third.farm, third.samba, { weight_kg: 44, measured_on: "2026-12-21" });
      await third.inStep(third.mine, third.theirs);
      await weighed.ends();
      await weighed.screen.until(weighed.screen.isOutdated, "that the farm has changed");
      assert.deepEqual([printed(), weighed.screen.isOutdated()], [[], true]);
      await weighed.screen.begins();
      await weighed.screen.until(() => phone.handed.length > 0, "the page with what is new");
      await weighed.screen.settle(40);
      assert.deepEqual(printed(), onePage("vet"));
      assert.ok(phone.handed[0].page.includes("44"));
      weighed.screen.close();
    });

    test(`is none for somebody who is no longer in the farm, or has another language, by then (${wait})`, async () => {
      const { screen, ends } = await inTheMiddle(found, wait);
      await removeMember(server, found.owner, found.farm, found.worker);
      await found.theirs.db.run("update farm_members set deleted_at = '2026-12-31T10:00:00+00:00' where user_id = ?", [found.worker]);
      await ends();
      assert.deepEqual([printed(), frames.size], [[], 0]);
      screen.close();

      const other = await aFarm();
      const spoken = await inTheMiddle(other, wait);
      await spoken.screen.speaks("fr");
      assert.ok(spoken.screen.isIdle());
      await spoken.ends();
      assert.deepEqual([printed(), frames.size], [[], 0]);
      await spoken.screen.begins();
      await spoken.screen.until(() => phone.handed.length > 0, "the page in French");
      await spoken.screen.settle(40);
      assert.deepEqual(printed(), onePage("vet", "fr"));
      spoken.screen.close();
    });

    test(`is none once its screen was left, or is behind another one (${wait})`, async () => {
      const left = await inTheMiddle(found, wait);
      left.screen.close();
      await left.ends();
      assert.deepEqual([printed(), frames.size], [[], 0], "the screen was closed");

      // Another tab of the app is in front: a print window would open over something else.
      const other = await aFarm();
      const hidden = await inTheMiddle(other, wait);
      hidden.screen.world.isInView = false;
      await hidden.ends();
      assert.deepEqual([printed(), frames.size], [[], 0]);
      hidden.screen.world.isInView = true;
      hidden.screen.draw();
      await hidden.screen.until(hidden.screen.isIdle, "its button");
      await hidden.screen.settle(40);
      assert.deepEqual([printed(), hidden.screen.isIdle(), hidden.screen.isOutdated()], [[], true, false], "the button waits there for whoever comes back");
      hidden.screen.close();
    });
  }

  test("is made once of a press that is made twice", async () => {
    const screen = await found.opens("SheepReportScreen", found.theirs, { id: found.samba });
    await screen.until(() => screen.button(sayIn("en")("sheep.check")) !== null, "its button");
    const press = screen.button(sayIn("en")("sheep.check")).props.onPress;
    press();
    press();
    await screen.until(() => phone.handed.length > 0, "its page");
    await screen.settle(60);
    assert.deepEqual(printed(), onePage("buyer"));
    screen.close();
  });
});

describe("a workbook that a browser saves", () => {
  const isSaved = () => phone.handed.filter(({ how }) => how === "download").length;

  test("is saved once, and not when another period is chosen, or the money is no longer theirs, as it is made", async () => {
    const found = await aFarm();
    const { mine, farm, owner, opens } = found;
    const screen = await opens("MoneyReportScreen", mine);
    await screen.begins("excel");
    await screen.until(() => isSaved() > 0, "its workbook");
    await screen.settle(40);
    assert.deepEqual([isSaved(), phone.handed.length], [1, 1]);

    await screen.begins("excel");
    screen.world.goes({ period: "2026" });
    await screen.settle(100);
    assert.equal(isSaved(), 1, "that of the month is not saved over the year on the screen");
    // Asked for, the one of the year comes, once: the other one is over by then.
    await screen.begins("excel");
    await screen.until(() => isSaved() > 1, "the workbook of the year");
    await screen.settle(40);
    const names = phone.handed.map(({ name }) => name);
    assert.equal(names.length, 2);
    assert.notEqual(names[0], names[1]);
    assert.ok(names[1].includes("2026") && !names[1].includes("2026-"), names[1]);

    await screen.begins("excel");
    await mine.db.run("update farm_members set role = 'worker' where farm_id = ? and user_id = ?", [farm, owner]);
    await screen.settle(100);
    assert.equal(isSaved(), 2);
    screen.close();
  });

  test("is asked about in the very last moment, as a page is", async () => {
    const { makeFile } = await import("@/lib/files/made-files");
    phone.handed = [];
    for (const content of [
      { kind: "xlsx", name: "Money.xlsx", bytes: new Uint8Array([1]) },
      { kind: "pdf", name: "Samba.pdf", language: "en", title: "Samba", body: html`<p>Samba</p>` },
    ]) {
      assert.equal(await makeFile(content, async () => false), "stale");
      assert.deepEqual([phone.handed, frames.size], [[], 0]);
      assert.equal(await makeFile(content, async () => true), null);
      assert.equal(phone.handed.length, 1);
      phone.handed = [];
    }
  });
});
