import { isAuthRetryableFetchError, type User } from "@supabase/supabase-js";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState, Platform } from "react-native";

import { forgetPhotos } from "@/features/sheep/photo-storage";
import { leaveThisPhone } from "@/features/notifications/registration";
import { forgetAccount } from "@/lib/db/account";
import { useDatabase } from "@/lib/db/database-context";
import { forgetMadeFiles } from "@/lib/files/made-files";
import { canOpenAccount, forgetUnlessChangesWait } from "@/lib/sync/local-changes";
import { supabase } from "@/lib/supabase/client";

import { toAuthErrorCode, type AuthErrorCode } from "./auth-errors";
import { forgetUser, readRememberedUser, rememberUser, type AuthUser } from "./remembered-user";

export type SignInResult = { ok: true } | { ok: false; error: AuthErrorCode };

// confirmEmail: the account exists, but the user must open the link sent by
// email before the first sign-in.
export type SignUpResult = { ok: true; confirmEmail: boolean } | { ok: false; error: AuthErrorCode };

// "loading" only lasts while the phone's storage is read, at start.
type AuthState = { status: "loading"; user: null } | { status: "signedOut"; user: null } | { status: "signedIn"; user: AuthUser };

type AuthContextValue = AuthState & {
  signIn: (email: string, password: string) => Promise<SignInResult>;
  signUp: (email: string, password: string) => Promise<SignUpResult>;
  // Ends the session on this phone only, and removes what the phone holds of
  // the account. It works without a connection. (When the server ends the
  // session by itself, the phone is emptied too, unless changes made on it
  // were not sent: nobody could be asked.)
  signOut: (discard?: boolean) => Promise<void>;
  recoveryRequired: boolean;
  // The id of whoever is signed in at this very moment, or null, without
  // waiting for the screens to be drawn again. For work that goes on by itself,
  // like the sync, which must not start again for someone who has just signed out.
  signedInNow: () => string | null;
};

const signedOut: AuthState = { status: "signedOut", user: null };

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const database = useDatabase();
  // Someone who signed in before starts signed in, with or without a
  // connection: the remembered user is read at once.
  const [state, setState] = useState<AuthState>(() => {
    const user = readRememberedUser();
    return user ? { status: "signedIn", user } : { status: "loading", user: null };
  });
  // True while signOut() is at work: it changes the screens itself, at its end.
  const [recoveryRequired, setRecoveryRequired] = useState(false);
  const generation = useRef(0);
  const leaving = useRef(false);
  // Who is signed in at this very moment (see signedInNow). It changes in the
  // same breath as the record kept on the phone, before the screens are drawn again.
  const signedInId = useRef(state.user?.id ?? null);

  useEffect(() => {
    let mounted = true;

    const showSignedIn = async (sessionUser: User) => {
      if (leaving.current) return;
      const request = ++generation.current;
      const allowed = await canOpenAccount(database, sessionUser.id);
      if (!mounted || request !== generation.current || leaving.current) return;
      if (!allowed) {
        signedInId.current = null;
        forgetUser();
        setRecoveryRequired(true);
        setState(signedOut);
        return;
      }
      setRecoveryRequired(false);
      const user: AuthUser = { id: sessionUser.id, email: sessionUser.email ?? "" };
      signedInId.current = user.id;
      rememberUser(user);
      // A renewed session of the same user changes nothing for the screens.
      setState((current) => (current.user?.id === user.id && current.user.email === user.email ? current : { status: "signedIn", user }));
    };
    const showSignedOut = () => {
      generation.current++;
      signedInId.current = null;
      forgetUser();
      setState(signedOut);
      // Nobody is signed in, and nobody was asked first: what the phone holds
      // of the account goes, as at a sign-out, except work that was not sent
      // yet, which waits for its owner to sign in again.
      void forgetUnlessChangesWait(database)
        .then((emptied) => (emptied ? forgetPhotos() : undefined))
        .catch(() => undefined);
      // The reports that were made are only copies.
      void forgetMadeFiles().catch(() => undefined);
    };

    // Everything that happens to the session later: sign in, renewal, and a
    // sign out decided here or by the server (account removed, session revoked).
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        if (!leaving.current) {
          showSignedOut();
        }
      } else if (session) {
        showSignedIn(session.user);
      }
    });

    // What the stored session says, once at start.
    supabase.auth
      .getSession()
      .then(({ data: { session }, error }) => {
        if (!mounted) {
          return;
        }
        if (session) {
          showSignedIn(session.user);
        } else if (error && isAuthRetryableFetchError(error)) {
          // The session has expired and there is no connection to renew it. It
          // is still on the phone: whoever was signed in stays signed in.
          setState((current) => (current.status === "loading" ? signedOut : current));
        } else {
          showSignedOut();
        }
      })
      .catch(() => {
        // The storage could not be read. Keep what is already known.
        if (mounted) {
          setState((current) => (current.status === "loading" ? signedOut : current));
        }
      });

    // The answer normally comes at once. It can be slow when a session has to
    // be renewed over a bad connection and nobody is remembered: do not keep
    // the splash screen up for that. If the session arrives later, the app opens.
    const patience = setTimeout(() => {
      setState((current) => (current.status === "loading" ? signedOut : current));
    }, 3000);

    return () => {
      mounted = false;
      clearTimeout(patience);
      data.subscription.unsubscribe();
    };
  }, [database]);

  useEffect(() => {
    if (Platform.OS === "web") {
      return;
    }
    // A browser tells Supabase when its tab is in front. A phone app has to say
    // it itself, so the session is renewed only while the app is open.
    const subscription = AppState.addEventListener("change", (appState) => {
      if (appState === "active") {
        supabase.auth.startAutoRefresh();
      } else {
        supabase.auth.stopAutoRefresh();
      }
    });
    return () => subscription.remove();
  }, []);

  const signIn = async (email: string, password: string): Promise<SignInResult> => {
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    return error ? { ok: false, error: toAuthErrorCode(error) } : { ok: true };
  };

  const signUp = async (email: string, password: string): Promise<SignUpResult> => {
    const { data, error } = await supabase.auth.signUp({ email: email.trim(), password });
    if (error) {
      return { ok: false, error: toAuthErrorCode(error) };
    }
    return { ok: true, confirmEmail: data.session === null };
  };

  const signOut = async (discard = false) => {
    if (leaving.current) return;
    leaving.current = true;
    generation.current++;
    if (signedInId.current && Platform.OS !== "web") {
      await leaveThisPhone(signedInId.current).catch(() => undefined);
    }
    try {
      // "local" removes the session from this phone first, then tells the
      // server if it can. A second phone of the same user stays signed in.
      await supabase.auth.signOut({ scope: "local" });
    } catch {
      // The session could not be removed: the app forgets the user all the same.
    }
    // From here on nobody is signed in (see signedInNow): the sync starts nothing new.
    signedInId.current = null;
    forgetUser();
    // Check again in the transaction which would empty the phone. Changes
    // made since Settings checked must stay unless explicitly discarded.
    const cleared = await (discard ? forgetAccount(database).then(() => true) : forgetUnlessChangesWait(database)).catch(() => false);
    if (cleared) await forgetPhotos().catch(() => undefined);
    await forgetMadeFiles().catch(() => undefined);
    setRecoveryRequired(!cleared);
    leaving.current = false;
    setState(signedOut);
  };

  // Someone who is leaving is no longer there: nothing new is begun for them.
  const signedInNow = () => (leaving.current ? null : signedInId.current);

  return <AuthContext.Provider value={{ ...state, signIn, signUp, signOut, signedInNow, recoveryRequired }}>{children}</AuthContext.Provider>;
}

// Who is signed in on this phone, and how to sign in, create an account and sign out.
export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error("useAuth must be used inside <AuthProvider>.");
  }
  return value;
}
