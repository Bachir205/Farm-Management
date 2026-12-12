// Provides localStorage on a phone. A browser already has it.
import "expo-sqlite/localStorage/install";

export type AuthUser = {
  id: string;
  email: string;
};

// Who is signed in on this phone, kept beside the session. A session can only
// be renewed with a connection, and it expires within the hour. This record
// does not expire: the app opens on the user's farm at once, online or not,
// until the user signs out or the server ends the session.
const storageKey = "farm.signed-in-user";

function isAuthUser(value: unknown): value is AuthUser {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return typeof candidate.id === "string" && typeof candidate.email === "string";
}

export function readRememberedUser(): AuthUser | null {
  try {
    const stored = localStorage.getItem(storageKey);
    const value: unknown = stored ? JSON.parse(stored) : null;
    return isAuthUser(value) ? value : null;
  } catch {
    // An unreadable record is the same as no record.
    return null;
  }
}

export function rememberUser(user: AuthUser) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(user));
  } catch {
    // Storage is full or closed: the user stays signed in until the app is closed.
  }
}

export function forgetUser() {
  try {
    localStorage.removeItem(storageKey);
  } catch {
    // Nothing was stored.
  }
}
