// Someone has pressed a notification: what it was, and where that leads. Without React and
// without the phone, so that the tests can go through every case: the app that was closed,
// another farm, another account, something that this phone has not received yet or that
// is no longer there.
import type { Href } from "expo-router";

import type { NoticeDetails } from "./notification-records.ts";
import type { Told } from "./notice-paths.ts";

export type Tapped = {
  // The row of the server, or null for a reminder that this phone gave by itself.
  notification: string | null;
  key: string | null;
  farm: string;
  person: string;
  told: Told;
};

const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);

// What a notification carries (see messageOf in the function that sends them). Null for one
// that says nothing of itself: the summary of an older server, or a test.
export function tappedIn(data: unknown): Tapped | null {
  if (typeof data !== "object" || data === null) {
    return null;
  }
  const said = data as Record<string, unknown>;
  const farm = text(said.farm);
  const person = text(said.person);
  const kind = text(said.kind);
  if (!farm || !person || !kind) {
    return null;
  }
  const details = typeof said.details === "object" && said.details !== null ? (said.details as Record<string, unknown>) : {};
  // Only words and numbers: the rest is of a server that this app does not know.
  const known = Object.fromEntries(Object.entries(details).filter(([, value]) => typeof value === "string" || typeof value === "number"));
  return {
    notification: text(said.notification),
    key: text(said.key),
    farm,
    person,
    told: { kind, stage: text(said.stage) ?? "", day: text(said.day), details: known as NoticeDetails },
  };
}

// Why someone is not led to what they pressed. It is said over the list behind the bell.
//   looking       the server is being asked for it
//   gone          it was removed since
//   offline       it is not on this phone, and there is no connection to ask for it
//   leftFarm      they are no longer in that farm
//   otherAccount  it was for somebody else who has used this phone
export type Word = "looking" | "gone" | "offline" | "leftFarm" | "otherAccount";

export type Steps = {
  // Who is signed in now.
  person: () => string | null;
  // Whether this person is in that farm, by what the phone knows.
  isInFarm: (farm: string) => Promise<boolean>;
  // Where it is looked at, or null when the phone does not have it.
  find: (tapped: Tapped) => Promise<Href | null>;
  // Asks the server for what is new. False without a connection.
  sync: () => Promise<boolean>;
  // The server is about to be asked, which can take a while.
  onWait: () => void;
};

// A push can come before the phone has read what it speaks of: what is not found is looked
// for on the server, once, before anybody is told that it is not there.
export async function whereTo(tapped: Tapped, steps: Steps): Promise<{ href: Href } | { word: Word }> {
  if (tapped.person !== steps.person()) {
    return { word: "otherAccount" };
  }
  let answered: boolean | null = null;
  const ask = async () => {
    if (answered === null) {
      steps.onWait();
      answered = await steps.sync();
    }
    return answered;
  };
  if (!(await steps.isInFarm(tapped.farm)) && (!(await ask()) || !(await steps.isInFarm(tapped.farm)))) {
    return { word: answered ? "leftFarm" : "offline" };
  }
  let href = await steps.find(tapped);
  if (href === null && (await ask())) {
    href = await steps.find(tapped);
  }
  // They can have signed out while the server was asked.
  if (tapped.person !== steps.person()) {
    return { word: "otherAccount" };
  }
  return href === null ? { word: answered ? "gone" : "offline" } : { href };
}
