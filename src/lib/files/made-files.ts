// The files that the app makes to be given away: a page as a PDF, or a
// workbook. On a phone they are kept for a while where only the app can read
// them, and from there opened, sent, printed or saved. A browser has no such
// place: a page goes straight to its print window, and a workbook to its downloads.
//
// Nothing of it goes anywhere without `stands`: whether it is still what the person asked for, and
// what the farm says (see use-reports.ts). To make a file takes a while, and to pick a folder for it
// too. It is asked in the last moment, and nothing else happens between the answer and the hand-over.
import type { File as PhoneFile } from "expo-file-system";
import type { FilePrintOptions } from "expo-print";
import { Platform } from "react-native";

import { newId } from "@/lib/db/new-id";

import { firstAnswer } from "./first-answer";
import { pageMargins, pageOf, type Html } from "./page";

export type FileKind = "pdf" | "xlsx";

// `note` is what whoever makes the file has to know of it. It is not in the file.
export type FileContent = { name: string; note?: string } & (
  { kind: "pdf"; language: string; title: string; body: Html } | { kind: "xlsx"; bytes: Uint8Array }
);

// A file that is ready on the phone.
export type MadeFile = { uri: string; name: string; kind: FileKind };

const mimeTypes: Record<FileKind, string> = {
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

// A4, in the units of a PDF: 72 to an inch.
const inPoints = (millimetres: number) => Math.round((millimetres / 25.4) * 72);
const paper = { width: inPoints(210), height: inPoints(297) };

// How long a file is kept at least. An app it was sent to may still be reading it, on a slow connection.
const keptFor = 60 * 60 * 1000;

async function readyFolder() {
  const { Directory, Paths } = await import("expo-file-system");
  return new Directory(Paths.cache, "reports");
}

// In a browser the file goes out as soon as it is made, and not by a press on it.
export const goesOutByItself = Platform.OS === "web";

// Whether a file may still leave the app.
export type Stands = () => Promise<boolean>;

// Takes something of the app's own cache away. It can be gone already, or in a place that this app may not touch.
function forget(thing: { delete: () => void }) {
  try {
    thing.delete();
  } catch {
    // There is nothing to take away.
  }
}

// Every file has a folder of its own, so that its name can be the one people
// read. Those that have been given away long ago go when a new one is made.
async function placeFor(name: string) {
  const { Directory, File } = await import("expo-file-system");
  const all = await readyFolder();
  all.create({ intermediates: true, idempotent: true });
  for (const old of all.list()) {
    if (old instanceof Directory && Number(old.name.split("-")[0]) < Date.now() - keptFor) {
      old.delete();
    }
  }
  const own = new Directory(all, `${Date.now()}-${newId()}`);
  own.create();
  return { own, file: new File(own, name) };
}

// The phone first writes a page of its own accord, in a folder of its cache and
// under a name nobody can read. Those pages go, with the ones that came too late.
async function forgetPrinted() {
  const { Directory, Paths } = await import("expo-file-system");
  forget(new Directory(Paths.cache, "Print"));
}

// What the app made is of one account: it goes when that account signs out.
export async function forgetMadeFiles() {
  if (Platform.OS !== "web") {
    const all = await readyFolder();
    if (all.exists) {
      all.delete();
    }
    await forgetPrinted();
  }
}

// Makes the file. Null in a browser: the file is in the hands of the person by then. "stale" when it no
// longer stands once it is made: it went nowhere, and nothing of it is left.
export async function makeFile(content: FileContent, stands: Stands): Promise<MadeFile | null | "stale"> {
  if (goesOutByItself) {
    const isGiven = await (content.kind === "pdf" ? printInBrowser(pageOf({ ...content, hasMargins: true }), stands) : downloadInBrowser(content, stands));
    return isGiven ? null : "stale";
  }
  const { own, file } = await placeFor(content.name);
  let isReady = false;
  try {
    await (content.kind === "xlsx" ? file.write(content.bytes) : printInto(file, content));
    isReady = await stands();
    return isReady ? { uri: file.uri, name: content.name, kind: content.kind } : "stale";
  } finally {
    if (!isReady) {
      forget(own);
    }
  }
}

// How many pages the phone is laying out. Its folder for them is emptied after the last one:
// somebody who chose otherwise has the next report made while the one before is still on its way.
let onTheirWay = 0;

async function printInto(place: PhoneFile, content: Extract<FileContent, { kind: "pdf" }>): Promise<void> {
  const { printToFileAsync } = await import("expo-print");
  const { File } = await import("expo-file-system");
  // An iPhone does not read the margins of a page: it is told them beside it.
  const takesMargins = Platform.OS !== "ios";
  const [top, side, bottom] = [pageMargins.top, pageMargins.side, pageMargins.bottom].map(inPoints);
  const html = pageOf({ ...content, hasMargins: takesMargins });
  const page: FilePrintOptions = {
    html,
    ...paper,
    base64: true,
    // The large letters that someone chose for the screen are not for paper.
    textZoom: 100,
    ...(takesMargins ? {} : { margins: { top, bottom, left: side, right: side } }),
  };
  // Android can lose a page while it lays it out, when it tidies its memory in
  // that moment: it then fails, or never answers (expo-print, issue 52422).
  // Each row of a table takes its time, on a slow phone many times what it takes on a good one.
  const patience = 6000 + 10 * html.split("<tr").length;
  onTheirWay += 1;
  try {
    const printed = await firstAnswer(() => printToFileAsync(page), [patience, patience, 2 * patience]);
    forget(new File(printed.uri));
    if (!printed.base64) {
      throw new Error("The phone gave no page.");
    }
    await place.write(printed.base64, { encoding: "base64" });
  } finally {
    onTheirWay -= 1;
    if (onTheirWay === 0) {
      await forgetPrinted();
    }
  }
}

// How a press on one of the ways to give it away ended.
//   given   the phone has it
//   noApp   the phone has no app for it
//   closed  the person closed the choice of a folder
//   stale   it no longer stands, and nothing was given
export type Given = "given" | "noApp" | "closed" | "stale";

// Opens the file in the app the phone has for it.
export async function openFile({ uri, name, kind }: MadeFile, stands: Stands): Promise<Given> {
  const { File } = await import("expo-file-system");
  const file = new File(uri);
  if (!(await file.canPreview({ mimeType: mimeTypes[kind] }))) {
    return "noApp";
  }
  if (!(await stands())) {
    return "stale";
  }
  await file.preview({ title: name, mimeType: mimeTypes[kind] });
  return "given";
}

// Opens the phone's own list of the apps that a file can be sent with.
export async function sendFile({ uri, kind }: MadeFile, stands: Stands): Promise<Given> {
  const { shareAsync } = await import("expo-sharing");
  if (!(await stands())) {
    return "stale";
  }
  // An iPhone knows the file by its name, and would add the ending once more.
  await shareAsync(uri, Platform.OS === "android" ? { mimeType: mimeTypes[kind] } : {});
  return "given";
}

// Opens the phone's print window, with the page in it. Closing it is no failure.
export async function printFile({ uri }: MadeFile, stands: Stands): Promise<Given> {
  const { printAsync } = await import("expo-print");
  if (!(await stands())) {
    return "stale";
  }
  await printAsync({ uri }).catch((problem: unknown) => {
    if (Platform.OS !== "ios") {
      throw problem;
    }
  });
  return "given";
}

// On an iPhone the list of "Send" has "Save to Files". Android has nothing like it in every phone.
export const canSaveFile = Platform.OS === "android";

// Where the choice of a folder begins: the phone does not let an app write straight into its downloads.
const documents = "content://com.android.externalstorage.documents/document/primary%3ADocuments";

// Copies the file to a folder that the person picks.
export async function saveFile({ uri, name, kind }: MadeFile, stands: Stands): Promise<Given> {
  const { Directory, File } = await import("expo-file-system");
  const folder = await Directory.pickDirectoryAsync(documents).catch(() => null);
  if (folder === null) {
    return "closed";
  }
  if (!(await stands())) {
    return "stale";
  }
  await folder.createFile(name, mimeTypes[kind]).write(await new File(uri).bytes());
  return "given";
}

// --- In a browser -----------------------------------------------------------------------

// Both say whether the browser got it.

// The page is laid out in a frame that nobody sees, where nothing of it can run. That takes a moment too,
// in which somebody can choose another reader: it is asked once more when the page is there.
async function printInBrowser(page: string, stands: Stands): Promise<boolean> {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;width:0;height:0;border:0";
  const loaded = new Promise((resolve) => frame.addEventListener("load", resolve, { once: true }));
  frame.srcdoc = page;
  document.body.append(frame);
  let isGiven = false;
  try {
    await loaded;
    const inside = frame.contentWindow;
    if (!inside) {
      throw new Error("The page could not be laid out.");
    }
    if (await stands()) {
      inside.addEventListener("afterprint", () => frame.remove(), { once: true });
      inside.focus();
      inside.print();
      isGiven = true;
    }
    return isGiven;
  } finally {
    if (!isGiven) {
      frame.remove();
    }
  }
}

async function downloadInBrowser({ name, bytes }: Extract<FileContent, { kind: "xlsx" }>, stands: Stands): Promise<boolean> {
  if (!(await stands())) {
    return false;
  }
  const address = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mimeTypes.xlsx }));
  const link = document.createElement("a");
  link.href = address;
  link.download = name;
  link.click();
  // The browser has begun to read it by then.
  setTimeout(() => URL.revokeObjectURL(address), 60000);
  return true;
}
