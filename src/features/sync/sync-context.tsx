import { createContext, useContext, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";

import { useAuth } from "@/features/auth/auth-context";
import { useDatabase } from "@/lib/db/database-context";
import type { RequestErrorCode, RequestFailure } from "@/lib/supabase/request-tools";
import { pullAccount } from "@/lib/sync/pull";
import { fetchPageFromServer } from "@/lib/sync/server-requests";

// How a reading of the server ended.
export type SyncResult = { ok: true } | RequestFailure;

type SyncState = {
  // The account these facts are about. Another account starts from nothing.
  forUser: string | null;
  syncing: boolean;
  lastResult: SyncResult | null;
};

type SyncContextValue = {
  // True while the server is being asked.
  syncing: boolean;
  // How the last reading ended, or null as long as none has ended for this account.
  lastResult: SyncResult | null;
  // Brings to the phone what changed on the server, and says how it went. The
  // screens then show it by themselves: they read the phone's database. If a
  // reading is already under way, this is that one: for a screen that wants
  // to be up to date.
  syncNow: () => Promise<SyncResult>;
  // The same, for right after the caller has changed something on the server.
  // A reading under way may have asked the server before that change, so this
  // one starts after it. Everyone who asks in the meantime shares it.
  syncAfterChange: () => Promise<SyncResult>;
};

type Runs = {
  forUser: string;
  underWay: Promise<SyncResult> | null;
  next: Promise<SyncResult> | null;
  // When the last reading began, by the phone's clock.
  lastStart: number;
};

const SyncContext = createContext<SyncContextValue | null>(null);

// Coming back to the app asks the server again, but not more often than this.
const pauseBetweenReturns = 10000;

const noAccount: SyncResult = { ok: false, error: "unknown" };

const toRequestError = (error: RequestErrorCode | "stopped"): RequestErrorCode => (error === "stopped" ? "unknown" : error);

// Keeps the phone's database up to date with the server for whoever is signed
// in: at the start, at each return to the app, and when a screen asks. For now
// it only brings rows to the phone: sending the phone's own changes comes next.
export function SyncProvider({ children }: { children: ReactNode }) {
  const database = useDatabase();
  const { user } = useAuth();
  const userId = user?.id ?? null;

  const [state, setState] = useState<SyncState>({ forUser: userId, syncing: false, lastResult: null });
  if (state.forUser !== userId) {
    setState({ forUser: userId, syncing: false, lastResult: null });
  }
  const runs = useRef<Runs | null>(null);

  const start = (mine: Runs): Promise<SyncResult> => {
    mine.lastStart = Date.now();
    setState((known) => (known.forUser === mine.forUser ? { ...known, syncing: true } : known));

    const reading: Promise<SyncResult> = pullAccount(database, fetchPageFromServer, mine.forUser)
      .then(
        // "stopped": the account signed out meanwhile. Nobody is waiting for that answer.
        (result): SyncResult => (result.ok ? result : { ok: false, error: toRequestError(result.error) }),
        // The phone's own database failed.
        (): SyncResult => ({ ok: false, error: "unknown" }),
      )
      .then((result) => {
        if (mine.underWay === reading) {
          mine.underWay = null;
        }
        setState((known) =>
          known.forUser === mine.forUser ? { ...known, syncing: mine.next !== null, lastResult: result } : known,
        );
        return result;
      });
    mine.underWay = reading;
    return reading;
  };

  // The readings of the account that is signed in.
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
      // Someone else has signed in since: this reading is no longer wanted.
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
  return (
    <SyncContext.Provider
      value={{ syncing: known && state.syncing, lastResult: known ? state.lastResult : null, syncNow, syncAfterChange }}>
      {children}
    </SyncContext.Provider>
  );
}

// Whether the phone is asking the server, how the last time went, and how to ask now.
export function useSync() {
  const value = useContext(SyncContext);
  if (!value) {
    throw new Error("useSync must be used inside <SyncProvider>.");
  }
  return value;
}
