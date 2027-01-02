// The screens of the reports in Node, with a phone or a browser around them, for the tests of what
// leaves the app: the screens of the app themselves, on the phones of an owner and of a worker with the
// sync between them. What the phone itself brings is played, and notes what it is handed: its windows to
// open, send, print and save, its folders, and, in a browser, the print window and the downloads.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";

import { farmTables, readMyFarms } from "../../farm-records.ts";
import { wordsOf } from "../../../../lib/files/testing/read-files.mjs";
import { farmWithPhones, ok } from "../../../../lib/sync/testing/farm-with-phones.mjs";
import { addHealthRecord, addSheep, addWeight, setPrices } from "../../../../lib/sync/testing/phone-and-server.mjs";
import { openScreen, standIn, worldOf } from "../../../../lib/ui/testing/screens-in-node.mjs";
import { textsIn } from "../../../notifications/testing/app-texts.mjs";
import { removeSheep } from "../../../sheep/sheep-records.ts";

export const vetNote = "Kept apart: the neighbour's ram";
export const price = "85000";
export const ways = ["open", "send", "print", "save"];

// What is on the phone, and what it was handed. What takes its time waits for a promise here: the
// picture of an animal, a page that is laid out, a folder that is picked, the frame of a browser.
export const disk = new Map();
export const phone = { handed: [], photo: null, printing: null, picking: null, loading: null };
const nameIn = (uri) => uri.split("/").at(-1);
const titleIn = (html) => /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? "";
const pageIn = (html) => ({ title: wordsOf(titleIn(html)), page: wordsOf(html) });

// --- A phone ---------------------------------------------------------------------------------------

const hands = (how, uri) => {
  phone.handed.push({ how, name: nameIn(uri), ...pageIn(disk.get(uri) ?? "") });
};
class Directory {
  constructor(...parts) {
    this.uri = parts.map((part) => part.uri ?? part).join("/");
  }
  get name() {
    return nameIn(this.uri);
  }
  create() {}
  // With all that is in it, as on a phone.
  delete() {
    for (const uri of disk.keys()) if (uri.startsWith(`${this.uri}/`)) disk.delete(uri);
  }
  list() {
    return [];
  }
  createFile(name) {
    return { write: async (content) => phone.handed.push({ how: "save", name, ...pageIn(Buffer.from(content).toString("utf8")) }) };
  }
  static async pickDirectoryAsync() {
    await phone.picking;
    return new Directory("the folder of the person");
  }
}
class File extends Directory {
  delete() {
    disk.delete(this.uri);
  }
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
// Where the phone leaves the pages that it lays out, until somebody takes them away.
const printFolder = "cache/Print";
let printed = 0;
async function printToFileAsync({ html }) {
  printed += 1;
  const uri = `${printFolder}/${printed}.pdf`;
  disk.set(uri, html);
  await phone.printing;
  if (!disk.has(uri)) throw new Error("The page was taken away while it was laid out.");
  return { uri, base64: Buffer.from(html, "utf8").toString("base64") };
}
// The files that were made and are kept, and the pages that were left behind.
export const keptFiles = () => [...disk.keys()].filter((uri) => !uri.startsWith(printFolder));
export const leftPages = () => [...disk.keys()].filter((uri) => uri.startsWith(printFolder));

// --- A browser -------------------------------------------------------------------------------------

// The frames that are in the page: one is there from when it is laid out until it was printed.
export const frames = new Set();
class Frame {
  listeners = {};
  style = {};
  srcdoc = "";
  setAttribute() {}
  addEventListener(name, listener) {
    this.listeners[name] = listener;
  }
  remove() {
    frames.delete(this);
  }
  get contentWindow() {
    return !frames.has(this)
      ? null
      : {
          focus() {},
          addEventListener: (name, listener) => this.addEventListener(name, listener),
          print: () => {
            phone.handed.push({ how: "print window", ...pageIn(this.srcdoc) });
            this.listeners.afterprint?.();
          },
        };
  }
}
class Link {
  click() {
    phone.handed.push({ how: "download", name: this.download });
  }
}
const inABrowser = {
  createElement: (name) => (name === "iframe" ? new Frame() : new Link()),
  body: {
    append: (frame) => {
      frames.add(frame);
      void Promise.resolve(phone.loading).then(() => frame.listeners.load?.());
    },
  },
};

// --- The app around the screen -----------------------------------------------------------------------

// A second press right after the first one counts as the same: between two of a test some time goes by.
const clock = Date.now;
let gone = 0;
export const someTimePasses = () => {
  gone += 5000;
};

// Puts a phone ("android") or a browser ("web") around the screens. Once, before the first screen is opened.
export async function playScreens(os) {
  Date.now = () => clock() + gone;
  // What the app waits for at most, and what it tidies up after a minute, holds no test up.
  const wait = globalThis.setTimeout;
  globalThis.setTimeout = (work, time, ...rest) => {
    const timer = wait(work, time, ...rest);
    if (time >= 10000) timer.unref();
    return timer;
  };
  if (os === "web") globalThis.document = inABrowser;

  standIn("expo-file-system", { Directory, File, Paths: { cache: { uri: "cache" } } });
  standIn("expo-print", { printToFileAsync, printAsync: async ({ uri }) => hands("print", uri) });
  standIn("expo-sharing", { shareAsync: async (uri) => hands("send", uri) });
  standIn("react-native", { Platform: { OS: os }, View: "View", useWindowDimensions: () => ({ width: 360, height: 720, fontScale: 1 }) });

  const inWords = Object.fromEntries(["en", "fr"].map((language) => [language, { language, getFixedT: (...of) => textsIn.getFixedT(...of) }]));
  standIn("react-i18next", {
    useTranslation: (of) => ({ t: textsIn.getFixedT(worldOf().language, of), i18n: inWords[worldOf().language] }),
  });
  standIn("expo-router", {
    Redirect: "Redirect",
    useLocalSearchParams: () => worldOf().params,
    useRouter: () => ({ push: () => undefined, replace: () => undefined, setParams: worldOf().goes }),
  });
  standIn("@/lib/navigation", {
    useGoBack: () => () => undefined,
    useOnScreenFocus: () => undefined,
    useIsInView: () => {
      const world = worldOf();
      return () => world.isInView;
    },
  });
  standIn("@/lib/db/new-id", { newId: randomUUID });
  standIn("@/lib/db/database-context", { useDatabase: () => worldOf().db });
  standIn("@/features/auth/auth-context", { useAuth: () => ({ user: { id: worldOf().user } }) });
  standIn("@/features/sync/sync-context", { useSync: () => ({ lastResult: { ok: true } }) });
  standIn("@/features/sync/sync-banner", { SyncBanner: "SyncBanner" });
  standIn("@/features/farm/refused-changes", { RefusedChanges: "RefusedChanges" });
  standIn("@/features/sheep/photo-storage", { pictureInPage: async () => phone.photo });
  standIn("@/features/sheep/sheep-picker", { SheepPicker: "SheepPicker" });
  standIn("@/features/sheep/use-flock", { useFlock: () => ({ animals: [] }) });
  standIn("@/features/sheep/use-sheep-photo-uri", { useSheepPhotoUri: () => null });
  const { useLocalQuery } = await import("../../../../lib/db/use-local-query.ts");
  standIn("@/features/farm/farm-context", {
    // As the app does: the farm of whoever is signed in, read again when that changes on the phone.
    useFarm: () => {
      const { user, farmIsWhole } = worldOf();
      const mine = useLocalQuery(farmTables, (local) => readMyFarms(local, user), user).data;
      return { farm: mine?.farm ?? null, farmIsWhole };
    },
  });
}

// --- What the tests go through -----------------------------------------------------------------------

const modules = { SheepReportScreen: "sheep-report-screen", FlockReportScreen: "flock-report-screen", MoneyReportScreen: "money-report-screen" };

// A farm with Samba, the ram that is for sale: weighed, vaccinated, treated, and with what he cost.
export async function aFarm(server, { photo = false } = {}) {
  const found = await farmWithPhones(server);
  const { farm, owner } = found;
  const samba = randomUUID();
  await addSheep(server, owner, farm, { id: samba, tag_number: "014", name: "Samba", sex: "male", ...(photo ? { photo_path: `${farm}/${samba}.jpg` } : {}) });
  await addWeight(server, owner, farm, samba, { weight_kg: 41.5, measured_on: "2026-12-01" });
  await addHealthRecord(server, owner, farm, samba, { kind: "vaccination", title: "PPR", recorded_on: "2026-11-02", notes: "Batch 7" });
  await addHealthRecord(server, owner, farm, samba, { kind: "treatment", title: "Oxytetracycline", recorded_on: "2026-11-20", notes: vetNote });
  await setPrices(server, owner, farm, samba, { purchase_price: Number(price) });
  const [mine, theirs] = [await found.phone(owner), await found.phone(found.worker)];
  Object.assign(phone, { handed: [], photo: null, printing: null, picking: null, loading: null });
  disk.clear();
  frames.clear();

  // A report on a phone, with what its buttons say in the language of that phone.
  const opens = async (name, { db, user }, { language = "en", ...params } = {}) => {
    const world = { db, user, language, params, farmIsWhole: true, isInView: true };
    const screen = await openScreen(`@/features/farm/reports/${modules[name]}`, name, world);
    world.goes = (change) => {
      world.params = { ...world.params, ...change };
      screen.draw();
    };
    const words = () => textsIn.getFixedT(world.language, "reports");
    const makes = (kind = "pdf") => screen.button(name === "SheepReportScreen" ? words()("sheep.check") : words()(kind));
    const isReady = () => screen.all("BroughtIntoView").some((node) => node.props.testID === "ready-file");
    const button = (how) => screen.button(words()(`file.${how}`));
    const presses = async (how) => {
      someTimePasses();
      await button(how).props.onPress();
      await screen.settle();
    };
    const begins = async (kind) => {
      await screen.until(() => makes(kind) !== null, "its button");
      makes(kind).props.onPress();
    };
    return {
      ...screen,
      isReady,
      presses,
      begins,
      // Whether the button waits for a press: nothing is being made.
      isIdle: () => makes() !== null && !makes().props.loading,
      // The four ways to give it away, as the buttons of this moment: a press can come once they are gone.
      buttons: () => Object.fromEntries(ways.map((how) => [how, button(how)?.props.onPress])),
      offers: () => ways.filter((how) => button(how) !== null),
      isOutdated: () => screen.says(words()("file.outdated")),
      makes: async () => {
        await begins();
        await screen.until(isReady, "the file");
      },
      reads: async (reader) => {
        await screen.until(() => screen.all("SegmentedControl").length > 0, "whom it is for");
        screen.all("SegmentedControl")[0].props.onChange(reader);
        await screen.settle();
      },
      // What the screen says that it is a report for.
      version: () => screen.texts().find((text) => ["buyer", "vet"].some((reader) => text === words()(`sheep.versions.${reader}`))) ?? null,
      speaks: async (spoken) => {
        world.language = spoken;
        screen.draw();
        await screen.settle();
      },
      // Every press that was still under way: none of them may hand anything over.
      pressesLate: async (buttons) => {
        const before = phone.handed.length;
        for (const how of ways) {
          someTimePasses();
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

// Something that takes its time, until `comes` is called. `isAsked` says whether the app waits for it by now.
export function aWait() {
  let comes;
  let hasAsked = false;
  const end = new Promise((resolve) => {
    comes = resolve;
  });
  const wait = {
    then(...of) {
      hasAsked = true;
      return end.then(...of);
    },
  };
  return { wait, comes, isAsked: () => hasAsked };
}
// The app shows that it is busy before it begins. It has begun once it waits for what takes its time, however
// busy this computer is.
export async function hasBegun({ isAsked }) {
  const end = clock() + 20000;
  while (!isAsked()) {
    if (clock() > end) throw new Error("The app never began.");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
// What was made and is not wanted any more is gone from the phone: that one is over then.
export const nothingIsLeft = () => keptFiles().length === 0 && leftPages().length === 0;
