// The files that the app makes to be given away: a page as a PDF, or a
// workbook. On a phone they are kept for a while where only the app can read
// them, and from there opened, sent, printed or saved. A browser has no such
// place: a page goes straight to its print window, and a workbook to its downloads.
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
  return new File(own, name);
}

// The phone first writes a page of its own accord, in a folder of its cache and
// under a name nobody can read. Those pages go, with the ones that came too late.
async function forgetPrinted() {
  const { Directory, Paths } = await import("expo-file-system");
  try {
    new Directory(Paths.cache, "Print").delete();
  } catch {
    // There is none, or it is in a place that this app may not touch.
  }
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

// Makes the file. Null in a browser: the file is in the hands of the person by then.
export async function makeFile(content: FileContent): Promise<MadeFile | null> {
  if (Platform.OS === "web") {
    await (content.kind === "pdf" ? printInBrowser(pageOf({ ...content, hasMargins: true })) : downloadInBrowser(content));
    return null;
  }
  const place = await placeFor(content.name);
  if (content.kind === "xlsx") {
    await place.write(content.bytes);
  } else {
    const { printToFileAsync } = await import("expo-print");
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
    const printed = await firstAnswer(() => printToFileAsync(page), [patience, patience, 2 * patience]);
    if (!printed.base64) {
      throw new Error("The phone gave no page.");
    }
    await place.write(printed.base64, { encoding: "base64" });
    await forgetPrinted();
  }
  return { uri: place.uri, name: content.name, kind: content.kind };
}

// Whether a file may still leave the app. It is asked in the last moment, right before the phone gets
// it: not before a folder is picked, which can take a while.
type Stands = () => Promise<boolean>;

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

// The page is laid out in a frame that nobody sees, where nothing of it can run.
async function printInBrowser(page: string): Promise<void> {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;width:0;height:0;border:0";
  const loaded = new Promise((resolve) => frame.addEventListener("load", resolve, { once: true }));
  frame.srcdoc = page;
  document.body.append(frame);
  await loaded;
  const inside = frame.contentWindow;
  if (!inside) {
    frame.remove();
    throw new Error("The page could not be laid out.");
  }
  inside.addEventListener("afterprint", () => frame.remove(), { once: true });
  inside.focus();
  inside.print();
}

function downloadInBrowser({ name, bytes }: Extract<FileContent, { kind: "xlsx" }>) {
  const address = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mimeTypes.xlsx }));
  const link = document.createElement("a");
  link.href = address;
  link.download = name;
  link.click();
  // The browser has begun to read it by then.
  setTimeout(() => URL.revokeObjectURL(address), 60000);
}
