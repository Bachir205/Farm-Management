// Checks that a report that was made is only given away as what the screen shows, to whoever may see
// it, for as long as that is so: not once its animal is gone or anything in it has changed, not for
// another reader, farm, period or language, not by a press that comes too late, nor by a file that
// is ready too late. The screens of the app themselves, on the phones of an owner and of a worker
// with the sync between them. The windows of the phone (to open, send, print and save) are played:
// they note what they are handed. Run with: npm run test:local
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { chooseFarm, farmTables, readMyFarms } from "../farm-records.ts";
import { wordsOf } from "../../../lib/files/testing/read-files.mjs";
import { textsIn } from "../../notifications/testing/app-texts.mjs";
import { farmWithPhones, ok } from "../../../lib/sync/testing/farm-with-phones.mjs";
import { addHealthRecord, addSheep, addWeight, createFarm, done, newServer, removeMember, setPrices } from "../../../lib/sync/testing/phone-and-server.mjs";
import { asUser } from "../../../../supabase/tests/server-database.mjs";
import { removeSheep } from "../../sheep/sheep-records.ts";
import { openScreen, standIn, worldOf } from "../../../lib/ui/testing/screens-in-node.mjs";

// --- The phone, as far as a report goes ----------------------------------------------------------

const disk = new Map();
const phone = { handed: [], printing: null, picking: null };
const nameIn = (uri) => uri.split("/").at(-1);
const hands = (how, uri) => {
  phone.handed.push({ how, name: nameIn(uri), page: wordsOf(disk.get(uri) ?? "") });
};
class Directory {
  constructor(...parts) {
    this.uri = parts.map((part) => part.uri ?? part).join("/");
  }
  get name() {
    return nameIn(this.uri);
  }
  create() {}
  delete() {}
  list() {
    return [];
  }
  createFile(name) {
    return { write: async (content) => phone.handed.push({ how: "save", name, page: wordsOf(Buffer.from(content).toString("utf8")) }) };
  }
  static async pickDirectoryAsync() {
    await phone.picking;
    return new Directory("the folder of the person");
  }
}
class File extends Directory {
  async write(content, { encoding } = {}) {
    disk.set(this.uri, encoding === "base64" ? Buffer.from(content, "base64").toString("utf8") : Buffer.from(content).toString("latin1"));
  }
  async bytes() {
    return Buffer.from(disk.get(this.uri), "utf8");
  }
  async canPreview() {
    return true;
  }
  async preview() {
    hands("open", this.uri);
  }
}
standIn("expo-file-system", { Directory, File, Paths: { cache: { uri: "cache" } } });
standIn("expo-print", {
  printToFileAsync: async ({ html }) => {
    await phone.printing;
    return { base64: Buffer.from(html, "utf8").toString("base64") };
  },
  printAsync: async ({ uri }) => hands("print", uri),
});
standIn("expo-sharing", { shareAsync: async (uri) => hands("send", uri) });
standIn("react-native", { Platform: { OS: "android" }, View: "View", useWindowDimensions: () => ({ width: 360, height: 720, fontScale: 1 }) });

// --- The app around the screen ---------------------------------------------------------------------

const inWords = Object.fromEntries(["en", "fr"].map((language) => [language, { language, getFixedT: (...of) => textsIn.getFixedT(...of) }]));
standIn("react-i18next", {
  useTranslation: (of) => ({ t: textsIn.getFixedT(worldOf().language, of), i18n: inWords[worldOf().language] }),
});
standIn("expo-router", {
  Redirect: "Redirect",
  useLocalSearchParams: () => worldOf().params,
  useRouter: () => ({ push: () => undefined, replace: () => undefined, setParams: worldOf().goes }),
});
standIn("@/lib/navigation", { useGoBack: () => () => undefined, useOnScreenFocus: () => undefined });
standIn("@/lib/db/new-id", { newId: randomUUID });
standIn("@/lib/db/database-context", { useDatabase: () => worldOf().db });
standIn("@/features/auth/auth-context", { useAuth: () => ({ user: { id: worldOf().user } }) });
standIn("@/features/sync/sync-context", { useSync: () => ({ lastResult: { ok: true } }) });
standIn("@/features/sync/sync-banner", { SyncBanner: "SyncBanner" });
standIn("@/features/farm/refused-changes", { RefusedChanges: "RefusedChanges" });
standIn("@/features/sheep/photo-storage", { pictureInPage: async () => null });
standIn("@/features/sheep/sheep-picker", { SheepPicker: "SheepPicker" });
standIn("@/features/sheep/use-flock", { useFlock: () => ({ animals: [] }) });
standIn("@/features/sheep/use-sheep-photo-uri", { useSheepPhotoUri: () => null });
const { useLocalQuery } = await import("../../../lib/db/use-local-query.ts");
standIn("@/features/farm/farm-context", {
  // As the app does: the farm of whoever is signed in, read again when that changes on the phone.
  useFarm: () => {
    const { user, farmIsWhole } = worldOf();
    const mine = useLocalQuery(farmTables, (local) => readMyFarms(local, user), user).data;
    return { farm: mine?.farm ?? null, farmIsWhole };
  },
});

// --- What the tests go through -----------------------------------------------------------------------

const vetNote = "Kept apart: the neighbour's ram";
const price = "85000";
const ways = ["open", "send", "print", "save"];

let server;
before(async () => {
  server = await newServer();
});
after(() => server.close());

// A second press right after the first one counts as the same: between two of a test some time goes by.
const clock = Date.now;
let gone = 0;
Date.now = () => clock() + gone;

async function aFarm() {
  const found = await farmWithPhones(server);
  const { farm, owner } = found;
  const samba = await addSheep(server, owner, farm, { tag_number: "014", name: "Samba", sex: "male" });
  await addWeight(server, owner, farm, samba, { weight_kg: 41.5, measured_on: "2026-12-01" });
  await addHealthRecord(server, owner, farm, samba, { kind: "vaccination", title: "PPR", recorded_on: "2026-11-02", notes: "Batch 7" });
  await addHealthRecord(server, owner, farm, samba, { kind: "treatment", title: "Oxytetracycline", recorded_on: "2026-11-20", notes: vetNote });
  await setPrices(server, owner, farm, samba, { purchase_price: Number(price) });
  const [mine, theirs] = [await found.phone(owner), await found.phone(found.worker)];
  phone.handed = [];
  phone.printing = null;
  phone.picking = null;

  // A report on a phone, with what its buttons say in the language of that phone.
  const opens = async (name, { db, user }, { language = "en", ...params } = {}) => {
    const module = { SheepReportScreen: "sheep-report-screen", FlockReportScreen: "flock-report-screen", MoneyReportScreen: "money-report-screen" }[name];
    const world = { db, user, language, params, farmIsWhole: true };
    const screen = await openScreen(`@/features/farm/reports/${module}`, name, world);
    world.goes = (change) => {
      world.params = { ...world.params, ...change };
      screen.draw();
    };
    const words = () => textsIn.getFixedT(world.language, "reports");
    const makes = () => screen.button(name === "SheepReportScreen" ? words()("sheep.check") : words()("pdf"));
    const isReady = () => screen.all("BroughtIntoView").some((node) => node.props.testID === "ready-file");
    const button = (how) => screen.button(words()(`file.${how}`));
    const presses = async (how) => {
      gone += 5000;
      await button(how).props.onPress();
      await screen.settle();
    };
    return {
      ...screen,
      isReady,
      presses,
      // The four ways to give it away, as the buttons of this moment: a press can come once they are gone.
      buttons: () => Object.fromEntries(ways.map((how) => [how, button(how)?.props.onPress])),
      offers: () => ways.filter((how) => button(how) !== null),
      isOutdated: () => screen.says(words()("file.outdated")),
      begins: async () => {
        await screen.until(() => makes() !== null, "its button");
        makes().props.onPress();
      },
      makes: async () => {
        await screen.until(() => makes() !== null, "its button");
        makes().props.onPress();
        await screen.until(isReady, "the file");
      },
      reads: async (reader) => {
        await screen.until(() => screen.all("SegmentedControl").length > 0, "whom it is for");
        screen.all("SegmentedControl")[0].props.onChange(reader);
        await screen.settle();
      },
      // Every press that was still under way: none of them may hand anything over.
      pressesLate: async (buttons) => {
        const before = phone.handed.length;
        for (const how of ways) {
          gone += 5000;
          await buttons[how]?.();
        }
        await screen.settle();
        assert.deepEqual(phone.handed.slice(before), [], "nothing leaves the app");
      },
    };
  };
  const removes = async (id = samba) => ok(removeSheep(mine.db, farm, id));
  return { ...found, samba, mine, theirs, opens, removes };
}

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
    gone += 5000;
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
      let prints;
      if (isMaking) {
        phone.printing = new Promise((resolve) => {
          prints = resolve;
        });
        await screen.begins();
        await new Promise((resolve) => setTimeout(resolve, 90));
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
      prints?.();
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
    let prints;
    phone.printing = new Promise((resolve) => {
      prints = resolve;
    });
    await screen.begins();
    await new Promise((resolve) => setTimeout(resolve, 90));
    await removes();
    await inStep(mine, theirs);
    prints();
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
