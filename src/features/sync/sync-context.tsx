import { createContext, useContext, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";

import { uploadPhoto } from "@/features/sheep/photo-storage";
import { uploadWaitingPhotos } from "@/features/sheep/sheep-photos";
import { useAuth } from "@/features/auth/auth-context";
import { closeWashed } from "@/features/farm/upkeep/washing-records";
import { forgetOldNotices } from "@/features/notifications/notification-records";
import { dayOf } from "@/lib/calendar-date";
import { useDatabase } from "@/lib/db/database-context";
import { newId } from "@/lib/db/new-id";
import { useLocalQuery } from "@/lib/db/use-local-query";
import type { RequestErrorCode } from "@/lib/supabase/request-tools";
import { canOpenAccount, countWaiting, waitingTables, type Waiting } from "@/lib/sync/local-changes";
import { fetchPageFromServer, sendChangeToServer } from "@/lib/sync/server-requests";
import { syncAccount } from "@/lib/sync/sync";

import { requestRun, retryDelay, syncStatus, type SyncResult, type SyncStatus } from "./sync-status";

export type { SyncResult } from "./sync-status";

type SyncState = {
  // The account these facts are about. Another account starts from nothing.
  forUser: string | null;
  syncing: boolean;
  lastResult: SyncResult | null;
  // How many runs in a row left changes waiting to be sent.
  unfinishedRuns: number;
};

type SyncContextValue = {
  // What to show about the connection and the queue. Refusals have their own message.
  status: SyncStatus;
  // True while the server is being asked.
  syncing: boolean;
  // How the last run ended, or null as long as none has ended for this account.
  lastResult: SyncResult | null;
  // The last run found no connection: this phone is known to be offline, until a run gets through.
  isOffline: boolean;
  // How many rows have a change that is only on this phone, waiting to be sent.
  waiting: number;
  // How many rows have a change the server has refused: they wait for the user.
  refused: number;
  // Sends what was changed on this phone, brings what changed on the server,
  // and says how it went. The screens then show it by themselves: they read
  // the phone's database. If a run is already under way, this is that one:
  // for a screen that wants to be up to date.
  syncNow: () => Promise<SyncResult>;
  // The same, for right after the caller has changed something, on the phone
  // or on the server, and for a list that is pulled down. A run under way may
  // have passed that point already, so this one starts after it. Everyone who
  // asks in the meantime shares it.
  syncAfterChange: () => Promise<SyncResult>;
};

type Runs = {
  forUser: string;
  underWay: Promise<SyncResult> | null;
  next: Promise<SyncResult> | null;
  // When the last run began, by the phone's clock.
  lastStart: number;
  // When the last run that left work to send ended, by the phone's clock.
  lastUnfinished: number;
};

const SyncContext = createContext<SyncContextValue | null>(null);

// Coming back to the app asks the server again, but not more often than this.
const pauseBetweenReturns = 10000;
// Runs that end with work left within this much of each other are one
// attempt: a screen that comes into view and a change made on it ask for a
// run each, and a run queued behind another ends a moment after it. The
// pauses between attempts grow with the attempts, not with the asks.
const oneAttempt = 3000;

const server = { fetchPage: fetchPageFromServer, sendChange: sendChangeToServer };

const unavailable: SyncResult = { ok: false, error: "unknown" };
const nothingWaits: Waiting = { waiting: 0, refused: 0 };

const toRequestError = (error: RequestErrorCode | "stopped"): RequestErrorCode => (error === "stopped" ? "unknown" : error);

// Keeps the phone's database and the server in step for whoever is signed in:
// at the start, at each return to the app, when a screen asks, and by itself
// for as long as a change made on this phone could not be sent.
export function SyncProvider({ children }: { children: ReactNode }) {
  const database = useDatabase();
  const { user, signedInNow } = useAuth();
  const userId = user?.id ?? null;

  const [state, setState] = useState<SyncState>({ forUser: userId, syncing: false, lastResult: null, unfinishedRuns: 0 });
  if (state.forUser !== userId) {
    setState({ forUser: userId, syncing: false, lastResult: null, unfinishedRuns: 0 });
  }
  const runs = useRef<Runs | null>(null);

  const counts = useLocalQuery(
    waitingTables,
    (local) => (userId ? countWaiting(local, userId).catch(() => null) : Promise.resolve(nothingWaits)),
    userId ?? "nobody",
  );
  const { waiting, refused } = counts.data ?? nothingWaits;

  const start = (mine: Runs): Promise<SyncResult> => {
    // A run asked for a moment ago, for someone who has signed out since: it
    // would mark the phone's database, just emptied, as theirs again.
    if (signedInNow() !== mine.forUser) {
      return Promise.resolve(unavailable);
    }
    mine.lastStart = Date.now();
    setState((known) => (known.forUser === mine.forUser ? { ...known, syncing: true } : known));

    const run: Promise<SyncResult> = canOpenAccount(database, mine.forUser)
      .then((allowed) => {
        if (!allowed || signedInNow() !== mine.forUser) throw new Error("Account not ready");
        return syncAccount(database, server, mine.forUser, { protectUnsent: true });
      })
      .then(async (answer) => {
        // "stopped": the account signed out meanwhile. Nobody is waiting for that answer.
        const gaveUp = !answer.ok && "gaveUp" in answer && answer.gaveUp === true;
        const result: SyncResult = answer.ok ? answer : { ok: false, error: toRequestError(answer.error), ...(gaveUp ? { gaveUp } : {}) };
        // A reading can turn a new row into a change to send on the next run.
        // Ask the phone now: the counts at the start of the run are too old.
        if (answer.ok && signedInNow() === mine.forUser) {
          // Two people may have washed the last sheep each on their own phone: what this writes is sent by the next run.
          await closeWashed(database, { userId: mine.forUser, today: dayOf(new Date()), newId });
          await forgetOldNotices(database, mine.forUser, dayOf(new Date()));
          await uploadWaitingPhotos(database, mine.forUser, () => signedInNow() === mine.forUser, uploadPhoto);
        }
        const left = await countWaiting(database, mine.forUser);
        return { result, unfinished: left.waiting > 0 };
      })
      // The phone's own database failed. Keep trying if the screen still knows of changes.
      .catch(() => ({ result: unavailable, unfinished: true }))
      .then(({ result, unfinished }) => {
        if (mine.underWay === run) {
          mine.underWay = null;
        }
        const now = Date.now();
        const sameAttempt = unfinished && now - mine.lastUnfinished < oneAttempt;
        mine.lastUnfinished = unfinished ? now : 0;
        setState((known) =>
          known.forUser === mine.forUser
            ? {
                ...known,
                syncing: mine.next !== null,
                lastResult: result,
                unfinishedRuns: unfinished ? Math.max(1, known.unfinishedRuns + (sameAttempt ? 0 : 1)) : 0,
              }
            : known,
        );
        return result;
      });
    mine.underWay = run;
    return run;
  };

  // The runs of the account that is signed in.
  const runsOf = (forUser: string): Runs => {
    if (runs.current?.forUser !== forUser) {
      runs.current = { forUser, underWay: null, next: null, lastStart: 0, lastUnfinished: 0 };
    }
    return runs.current;
  };

  // A run now, or one right after the run under way: what that run read may be
  // older than the reason for asking (a change made on another phone a moment
  // ago, a change made here). One run is queued at most: every ask in the
  // meantime gets it.
  const startOrQueue = (): Promise<SyncResult> => {
    if (!userId) {
      return Promise.resolve(unavailable);
    }
    const mine = runsOf(userId);
    if (!mine.underWay) {
      return start(mine);
    }
    mine.next ??= mine.underWay.then(() => {
      mine.next = null;
      // Someone else has signed in since: this run is no longer wanted.
      return runs.current === mine ? start(mine) : unavailable;
    });
    return mine.next;
  };

  // Asks the server now: when a screen comes into view, or "Sync now".
  const request = (afterChange: boolean) => requestRun(userId ? runsOf(userId).underWay : null, afterChange, startOrQueue);
  const syncNow = () => request(false);
  // Sends what was just changed on this phone, and reads what followed.
  const syncAfterChange = () => request(true);

  const syncForNewAccount = useEffectEvent(() => {
    void syncNow();
  });
  useEffect(() => {
    if (userId) {
      syncForNewAccount();
    }
  }, [userId]);

  const syncOnReturn = useEffectEvent(() => {
    if (Date.now() - (runs.current?.lastStart ?? 0) > pauseBetweenReturns) {
      void syncNow();
    }
  });
  useEffect(() => {
    if (!userId) {
      return;
    }
    // "active" is the app coming back in front, on a phone and in a browser.
    const subscription = AppState.addEventListener("change", (appState) => {
      if (appState === "active") {
        syncOnReturn();
      }
    });
    return () => subscription.remove();
  }, [userId]);

  const known = state.forUser === userId;
  const syncing = known && state.syncing;
  const lastResult = known ? state.lastResult : null;
  const unfinishedRuns = known ? state.unfinishedRuns : 0;
  const status = counts.data === null ? "error" : syncStatus(counts.data, syncing, lastResult);

  // The phone cannot tell when the connection is back, so it asks: again and
  // again, less and less often, for as long as something waits to be sent.
  const tryAgain = useEffectEvent(() => {
    void syncNow();
  });
  const somethingWaits = waiting > 0;
  useEffect(() => {
    const pause = retryDelay(unfinishedRuns);
    if (!userId || !somethingWaits || pause === null || syncing) {
      return;
    }
    const timer = setTimeout(tryAgain, pause);
    return () => clearTimeout(timer);
  }, [userId, somethingWaits, unfinishedRuns, syncing]);

  const isOffline = lastResult?.ok === false && lastResult.error === "offline";
  return <SyncContext.Provider value={{ status, syncing, lastResult, isOffline, waiting, refused, syncNow, syncAfterChange }}>{children}</SyncContext.Provider>;
}

// Whether the phone is talking to the server, how the last time went, what
// still waits on this phone, and how to ask now.
export function useSync() {
  const value = useContext(SyncContext);
  if (!value) {
    throw new Error("useSync must be used inside <SyncProvider>.");
  }
  return value;
}
