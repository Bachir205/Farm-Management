import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import { openLocalDatabase } from "./database";
import type { LocalDatabase } from "./local-database";
import { NewerDatabaseError } from "./migrate";

// What the app shows when it cannot open its database.
export type DatabaseFailure = {
  // "tooNew": the data on this phone was written by a newer version of the
  // app, and only an update helps. "unknown": anything else, worth another try.
  reason: "tooNew" | "unknown";
  // What the system said, for whoever helps the user.
  detail: string;
  // True while the app is trying again.
  retrying: boolean;
  tryAgain: () => void;
};

type DatabaseState =
  | { status: "opening" }
  | { status: "ready"; database: LocalDatabase }
  | { status: "failed"; reason: DatabaseFailure["reason"]; detail: string; retrying: boolean };

type DatabaseProviderProps = {
  // The app. It is drawn once the database is open, so every screen can read it.
  children: ReactNode;
  // What to draw in its place when the database cannot be opened.
  whenFailed: (failure: DatabaseFailure) => ReactNode;
};

const DatabaseContext = createContext<LocalDatabase | null>(null);

// Opens the phone's database before the app is drawn. While it opens, which
// takes a moment, nothing is drawn: the splash screen is still up.
export function DatabaseProvider({ children, whenFailed }: DatabaseProviderProps) {
  const [state, setState] = useState<DatabaseState>({ status: "opening" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    openLocalDatabase().then(
      (database) => {
        if (current) {
          setState({ status: "ready", database });
        }
      },
      (error: unknown) => {
        if (current) {
          setState({
            status: "failed",
            reason: error instanceof NewerDatabaseError ? "tooNew" : "unknown",
            detail: error instanceof Error ? error.message : String(error),
            retrying: false,
          });
        }
      },
    );
    return () => {
      current = false;
    };
  }, [attempt]);

  if (state.status === "opening") {
    return null;
  }
  if (state.status === "failed") {
    return whenFailed({
      reason: state.reason,
      detail: state.detail,
      retrying: state.retrying,
      tryAgain: () => {
        setState({ ...state, retrying: true });
        setAttempt(attempt + 1);
      },
    });
  }
  return <DatabaseContext.Provider value={state.database}>{children}</DatabaseContext.Provider>;
}

// The phone's database, open and at the version this app needs.
export function useDatabase(): LocalDatabase {
  const database = useContext(DatabaseContext);
  if (!database) {
    throw new Error("useDatabase must be used inside <DatabaseProvider>.");
  }
  return database;
}
