// The message that Expo takes for one phone, from what the server hands over to send.
import { say, type Details, type Line } from "./words.ts";

// A row of claim_notification_deliveries.
export type Job = {
  delivery: number;
  token: string;
  app_level: number;
  platform: string;
  language: string;
  sound: boolean;
  vibration: boolean;
  notification: string;
  farm: string;
  person: string;
  farm_name: string;
  kind: string;
  priority: string;
  item_key: string;
  stage: string;
  day: string | null;
  today: string;
  // JSON, as it was written down.
  details: string;
  money_details: boolean;
  owed: number | null;
  expires_at: string;
};

export type Message = {
  to: string;
  title: string;
  body: string;
  channelId: string;
  sound: "default" | null;
  priority: "high";
  interruptionLevel?: "time-sensitive";
  ttl: number;
  tag: string;
  collapseId: string;
  data: Record<string, unknown>;
};

// The name of a notification on the phone. Another one of the same name takes its place
// instead of standing beside it: one that is sent twice as an answer was lost, one that is
// told again, and the reminder that the phone gives by itself, which has the same name
// (src/features/notifications/notification-names.ts). Apple takes 64 letters at most.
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

// Where Android shows it. The channels are made by the app, and each has its own sound and
// vibration, which only the phone's settings can change after that. An app of before the
// levels has one channel.
export function channelOf({ app_level, priority, sound, vibration }: Pick<Job, "app_level" | "priority" | "sound" | "vibration">): string {
  if (app_level < 2) {
    return "reminders";
  }
  if (priority === "critical") {
    return "urgent";
  }
  return sound && vibration ? "reminders" : sound ? "reminders-sound" : vibration ? "reminders-vibration" : "reminders-silent";
}

export function messageOf(job: Job, now: number): Message {
  const details = JSON.parse(job.details) as Details;
  const line: Line = { kind: job.kind, stage: job.stage, day: job.day, details };
  const { title, text } = say(line, job.farm_name, job.today, job.language, { shown: job.money_details, owed: job.owed });
  const tag = tagOf(job.farm, job.item_key);
  // What the phone needs to open the right page, and nothing of the rest: not who owes money, nor the lines of a summary.
  const { id, sheep, count, care, title: name, month } = details;
  return {
    to: job.token,
    title,
    body: text,
    channelId: channelOf(job),
    sound: job.app_level < 2 || job.sound || job.priority === "critical" ? "default" : null,
    // Shown at once, also on a phone that sleeps: each of these is made to be read.
    priority: "high",
    // An iPhone lets what is urgent through its focus modes, unless the person says no to that in its
    // settings. On Android the person allows it for the channel.
    ...(job.platform === "ios" && job.priority === "critical" ? { interruptionLevel: "time-sensitive" as const } : {}),
    ttl: Math.max(60, Math.round((Date.parse(job.expires_at) - now) / 1000)),
    tag,
    collapseId: tag,
    data: {
      notification: job.notification,
      farm: job.farm,
      person: job.person,
      kind: job.kind,
      stage: job.stage,
      day: job.day,
      details: { id, sheep, count, care, title: name, month },
    },
  };
}
