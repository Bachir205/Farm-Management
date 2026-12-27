// Two names that the server and this phone must agree on. The server has the same in
// supabase/functions/send-reminders/messages.ts: the tests compare them.

// The name of a notification on the phone. Another one of the same name takes its place
// instead of standing beside it: so a reminder that this phone gave by itself, and that
// the server sends as well, shows once. Apple takes 64 letters at most.
export function tagOf(farm: string, key: string): string {
  // Two numbers of 32 bits, mixed until each letter weighs on all of them.
  let first = 0xdeadbeef;
  let second = 0x41c6ce57;
  for (const letter of `${farm} ${key}`) {
    const code = letter.codePointAt(0) ?? 0;
    first = Math.imul(first ^ code, 2654435761);
    second = Math.imul(second ^ code, 1597334677);
  }
  first = Math.imul(first ^ (first >>> 16), 2246822507) ^ Math.imul(second ^ (second >>> 13), 3266489909);
  second = Math.imul(second ^ (second >>> 16), 2246822507) ^ Math.imul(first ^ (first >>> 13), 3266489909);
  const written = (number: number) => (number >>> 0).toString(16).padStart(8, "0");
  return `${farm.slice(0, 8)}-${written(first)}${written(second)}`;
}

// How a person wants this phone to ring.
export type Ring = { sound: boolean; vibration: boolean };

// The channel of Android that a notification goes through: each has its own sound and
// vibration, which only the settings of the phone can change once it is made. What is
// urgent has one of its own, and always rings.
export type Channel = "reminders" | "reminders-sound" | "reminders-vibration" | "reminders-silent" | "urgent";
export function channelOf({ sound, vibration }: Ring, isUrgent: boolean): Channel {
  if (isUrgent) {
    return "urgent";
  }
  return sound && vibration ? "reminders" : sound ? "reminders-sound" : vibration ? "reminders-vibration" : "reminders-silent";
}
