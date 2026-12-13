import { createContext, useContext, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";

import { useAuth } from "@/features/auth/auth-context";
import { useDatabase } from "@/lib/db/database-context";
import { useLocalQuery } from "@/lib/db/use-local-query";
import type { RequestErrorCode, RequestFailure } from "@/lib/supabase/request-tools";
import { countWaiting, waitingTables, type Waiting } from "@/lib/sync/local-changes";
import { fetchPageFromServer, sendChangeToServer } from "@/lib/sync/server-requests";
import { syncAccount } from "@/lib/sync/sync";

// How a run of the sync ended.
export type SyncResult = { ok: true } | RequestFailure;

type SyncState = {
  // The account these facts are about. Another account starts from nothing.
  forUser: string | null;
  syncing: boolean;
  lastResult: SyncResult | null;
  // How many runs have failed in a row.
  failures: number;
};

type SyncContextValue = {
  // True while the server is being asked.
  syncing: boolean;
  // How the last run ended, or null as long as none has ended for this account.
  lastResult: SyncResult | null;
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
  // or on the server. A run under way may have passed that point already, so
  // this one starts after it. Everyone who asks in the meantime shares it.
  syncAfterChange: () => Promise<SyncResult>;
};

type Runs = {
  forUser: string;
  underWay: Promise<SyncResult> | null;
  next: Promise<SyncResult> | null;
  // When the last run began, by the phone's clock.
  lastStart: number;
};

const SyncContext = createContext<SyncContextValue | null>(null);

// Coming back to the app asks the server again, but not more often than this.
const pauseBetweenReturns = 10000;

// While changes wait and the server cannot be reached, the app tries again by
// itself: after 10 seconds, then 20, then 40, then every minute.
const pausesBeforeTryingAgain = [10000, 20000, 40000, 60000];

const server = { fetchPage: fetchPageFromServer, sendChange: sendChangeToServer };

const noAccount: SyncResult = { ok: false, error: "unknown" };
const nothingWaits: Waiting = { waiting: 0, refused: 0 };

const toRequestError = (error: RequestErrorCode | "stopped"): RequestErrorCode => (error === "stopped" ? "unknown" : error);

// Keeps the phone's database and the server in step for whoever is signed in:
// at the start, at each return to the app, when a screen asks, and by itself
// for as long as a change made on this phone could not be sent.
export function SyncProvider({ children }: { children: ReactNode }) {
  const database = useDatabase();
  const { user, signedInNow } = useAuth();
  const userId = user?.id ?? null;

  const [state, setState] = useState<SyncState>({ forUser: userId, syncing: false, lastResult: null, failures: 0 });
  if (state.forUser !== userId) {
    setState({ forUser: userId, syncing: false, lastResult: null, failures: 0 });
  }
  const runs = useRef<Runs | null>(null);

  const counts = useLocalQuery(
    waitingTables,
    (local) => (userId ? countWaiting(local, userId) : Promise.resolve(nothingWaits)),
    userId ?? "nobody",
  );
  const { waiting, refused } = counts.data ?? nothingWaits;

  const start = (mine: Runs): Promise<SyncResult> => {
    // A run asked for a moment ago, for someone who has signed out since: it
    // would mark the phone's database, just emptied, as theirs again.
    if (signedInNow() !== mine.forUser) {
      return Promise.resolve(noAccount);
    }
    mine.lastStart = Date.now();
    setState((known) => (known.forUser === mine.forUser ? { ...known, syncing: true } : known));

    const run: Promise<SyncResult> = syncAccount(database, server, mine.forUser)
      .then(
        // "stopped": the account signed out meanwhile. Nobody is waiting for that answer.
        (result): SyncResult => (result.ok ? result : { ok: false, error: toRequestError(result.error) }),
        // The phone's own database failed.
        (): SyncResult => ({ ok: false, error: "unknown" }),
      )
      .then((result) => {
        if (mine.underWay === run) {
          mine.underWay = null;
        }
        setState((known) =>
          known.forUser === mine.forUser
            ? { ...known, syncing: mine.next !== null, lastResult: result, failures: result.ok ? 0 : known.failures + 1 }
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
      runs.current = { forUser, underWay: null, next: null, lastStart: 0 };
    }
    return runs.current;
  };

  const syncNow = (): Promise<SyncResult> => {
    if (!userId) {
      return Promise.resolve(noAccount);
    }
    const mine = runsOf(userId);
    return mine.next ?? mine.underWay ?? start(mine);
  };

  const syncAfterChange = (): Promise<SyncResult> => {
    if (!userId) {
      return Promise.resolve(noAccount);
    }
    const mine = runsOf(userId);
    if (!mine.underWay) {
      return start(mine);
    }
    mine.next ??= mine.underWay.then(() => {
      mine.next = null;
      // Someone else has signed in since: this run is no longer wanted.
      return runs.current === mine ? start(mine) : noAccount;
    });
    return mine.next;
  };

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
  const failures = known ? state.failures : 0;

  // The phone cannot tell when the connection is back, so it asks: again and
  // again, less and less often, for as long as something waits to be sent.
  const tryAgain = useEffectEvent(() => {
    void syncNow();
  });
  const somethingWaits = waiting > 0;
  useEffect(() => {
    if (!userId || !somethingWaits || failures === 0 || syncing) {
      return;
    }
    const pause = pausesBeforeTryingAgain[Math.min(failures, pausesBeforeTryingAgain.length) - 1];
    const timer = setTimeout(tryAgain, pause);
    return () => clearTimeout(timer);
  }, [userId, somethingWaits, failures, syncing]);

  return (
    <SyncContext.Provider
      value={{ syncing, lastResult: known ? state.lastResult : null, waiting, refused, syncNow, syncAfterChange }}>
      {children}
    </SyncContext.Provider>
  );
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
