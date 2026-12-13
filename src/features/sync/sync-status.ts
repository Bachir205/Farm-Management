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

// Runs in a row that ended with work left to send, even if the server
// answered every request. Stop when the queue empties, not on a refusal.
const pauses = [10000, 20000, 40000, 60000];

export function retryDelay(unfinishedRuns: number): number | null {
  return unfinishedRuns === 0 ? null : pauses[Math.min(unfinishedRuns, pauses.length) - 1];
}
