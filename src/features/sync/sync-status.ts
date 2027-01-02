import type { RequestFailure } from "@/lib/supabase/request-tools";
import type { Waiting } from "@/lib/sync/local-changes";

// How a run ended, not whether every change made on the phone was accepted.
export type SyncResult = { ok: true } | RequestFailure;

// A refusal is shown separately: it must stay visible while other changes go
// through. No message during the first reading or a routine check for updates.
export type SyncStatus = "upToDate" | "sending" | "waiting" | "offline" | "error" | null;

export function syncStatus(counts: Waiting | undefined, syncing: boolean, lastResult: SyncResult | null): SyncStatus {
  if (!counts) {
    return null;
  }
  if (syncing && counts.waiting > 0) {
    return "sending";
  }
  if (lastResult && !lastResult.ok) {
    return lastResult.error === "offline" ? "offline" : "error";
  }
  if (counts.waiting > 0) {
    return "waiting";
  }
  return lastResult?.ok && !syncing && counts.refused === 0 ? "upToDate" : null;
}

// A newly focused screen does not need a second round trip. A write can
// have arrived after the active send passed it, so it needs the next run.
export function requestRun(active: Promise<SyncResult> | null, afterChange: boolean, startOrQueue: () => Promise<SyncResult>) {
  return active && !afterChange ? active : startOrQueue();
}

// Whether the last run found that this phone has no connection: what it asked went nowhere. An
// error of the server says nothing of the kind, and nor does an answer that did not come in time:
// nobody is told then to look for a network that may well be there.
export const hasNoConnection = (lastResult: SyncResult | null): boolean => lastResult?.ok === false && lastResult.error === "offline" && !lastResult.gaveUp;

// Runs in a row that ended with work left to send, even if the server
// answered every request. Stop when the queue empties, not on a refusal.
const pauses = [10000, 20000, 40000, 60000];

export function retryDelay(unfinishedRuns: number): number | null {
  return unfinishedRuns === 0 ? null : pauses[Math.min(unfinishedRuns, pauses.length) - 1];
}

// How to say when the phone was last in step with the server. Within the
// hour it is how long ago: what someone who has just pressed "Sync now"
// looks for. Before that it is a day and a time, which stay right for as long
// as the screen stays open. The screen has the words.
export type LastSyncAge = { said: "justNow" } | { said: "minutesAgo"; minutes: number } | { said: "today" | "yesterday" | "onDay" };

const oneMinute = 60000;

const startOfDay = (day: Date, daysBefore = 0) => new Date(day.getFullYear(), day.getMonth(), day.getDate() - daysBefore).getTime();

// `moment` is the text the sync kept (see lastSyncOf), `now` the phone's
// clock. Null when there is no moment, or a text that is not one.
export function lastSyncAge(moment: string | null, now: Date): LastSyncAge | null {
  const then = moment ? new Date(moment) : null;
  if (!then || Number.isNaN(then.getTime())) {
    return null;
  }
  const elapsed = now.getTime() - then.getTime();
  // Also a moment a few seconds ahead: the clock was read just before the run ended.
  if (Math.abs(elapsed) < oneMinute) {
    return { said: "justNow" };
  }
  if (elapsed > 0 && elapsed < 60 * oneMinute) {
    return { said: "minutesAgo", minutes: Math.floor(elapsed / oneMinute) };
  }
  // By the days of the calendar, as the phone counts them where it is. A
  // moment ahead of a clock that was set back is said by its day as well.
  if (startOfDay(then) === startOfDay(now)) {
    return { said: "today" };
  }
  return { said: startOfDay(then) === startOfDay(now, 1) ? "yesterday" : "onDay" };
}
