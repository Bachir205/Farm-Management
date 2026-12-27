// What this phone remembers of its notifications, and how it tells the server (see
// registration-flow.ts for what is done with it, and when).
import { randomUUID } from "expo-crypto";

import { supabase } from "@/lib/supabase/client";

import type { Ring } from "./notification-names";
import { leavePhone, type Decision, type RegistrationStore, type Told } from "./registration-flow";

// Of the phone itself, whoever is signed in. They outlive the farm's data, which leaves with the account.
const keys = {
  device: "farm.push.device",
  holder: "farm.push.holder",
  told: "farm.push.told",
  silent: "farm.push.silent",
  still: "farm.push.still",
} as const;
// Of one person on this phone.
const decisionKey = (user: string) => `farm.push.${user}`;

const keep = (key: string, value: string | null) => (value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value));

// A name that the app makes up for this phone the first time it needs one.
export function deviceId(): string {
  const saved = localStorage.getItem(keys.device);
  if (saved) {
    return saved;
  }
  const made = randomUUID();
  localStorage.setItem(keys.device, made);
  return made;
}
const knownDevice = () => localStorage.getItem(keys.device);

// How the phone rings: with both, as long as nobody has said otherwise.
export const readRing = (): Ring => ({ sound: localStorage.getItem(keys.silent) === null, vibration: localStorage.getItem(keys.still) === null });
export function keepRing({ sound, vibration }: Ring): void {
  keep(keys.silent, sound ? null : "yes");
  keep(keys.still, vibration ? null : "yes");
}

const patience = 10000;
// What the server says to someone who is not, or not yet, in the farm they name.
const notOfTheFarm = "42501";

const isDecision = (text: string | null): text is Decision => text === "on" || text === "blocked" || text === "removing";

function readTold(): Told | null {
  try {
    return JSON.parse(localStorage.getItem(keys.told) ?? "null") as Told | null;
  } catch {
    return null;
  }
}

export const registrations: RegistrationStore = {
  decision: (user) => {
    const saved = localStorage.getItem(decisionKey(user));
    return isDecision(saved) ? saved : null;
  },
  decide: (user, decision) => keep(decisionKey(user), decision),
  holder: () => localStorage.getItem(keys.holder),
  hold: (user) => keep(keys.holder, user),
  told: readTold,
  noteTold: (told) => keep(keys.told, told && JSON.stringify(told)),
  async register(row) {
    const { error } = await supabase.from("push_tokens").upsert(row, { onConflict: "user_id,farm_id,device_id" }).abortSignal(AbortSignal.timeout(patience));
    if (!error) {
      return "taken";
    }
    if (error.code === notOfTheFarm) {
      return "refused";
    }
    throw error;
  },
  async remove(user, device) {
    const { error } = await supabase
      .from("push_tokens")
      .delete()
      .eq("user_id", user)
      .eq("device_id", device)
      .abortSignal(AbortSignal.timeout(patience / 2));
    if (error) {
      throw error;
    }
  },
  async release(device) {
    const { error } = await supabase.rpc("release_phone", { phone: device }).abortSignal(AbortSignal.timeout(patience));
    if (error) {
      throw error;
    }
  },
};

// The person signs out. What they decided on this phone stays with it, for when they are back.
export const leaveThisPhone = (user: string) => leavePhone(registrations, user, knownDevice());
