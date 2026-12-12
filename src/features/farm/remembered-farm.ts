// Provides localStorage on a phone. A browser already has it.
import "expo-sqlite/localStorage/install";

export type FarmRole = "owner" | "worker";

export type Farm = {
  id: string;
  name: string;
  // What the signed-in user is on this farm.
  role: FarmRole;
};

// The farm the app opens on, kept on the phone with the user it belongs to.
// Asking the server needs a connection. This record does not: someone who has
// a farm gets it back at once, online or not, at every start.
const storageKey = "farm.current-farm";

type Remembered = Farm & { userId: string };

function isRemembered(value: unknown): value is Remembered {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.userId === "string" &&
    typeof candidate.id === "string" &&
    typeof candidate.name === "string" &&
    (candidate.role === "owner" || candidate.role === "worker")
  );
}

// The farm remembered for this user. A farm remembered for someone else does not count.
export function readRememberedFarm(userId: string): Farm | null {
  try {
    const stored = localStorage.getItem(storageKey);
    const value: unknown = stored ? JSON.parse(stored) : null;
    if (!isRemembered(value) || value.userId !== userId) {
      return null;
    }
    return { id: value.id, name: value.name, role: value.role };
  } catch {
    // An unreadable record is the same as no record.
    return null;
  }
}

export function rememberFarm(userId: string, farm: Farm) {
  try {
    const record: Remembered = { userId, id: farm.id, name: farm.name, role: farm.role };
    localStorage.setItem(storageKey, JSON.stringify(record));
  } catch {
    // Storage is full or closed: the farm is asked again at the next start.
  }
}

export function forgetFarm() {
  try {
    localStorage.removeItem(storageKey);
  } catch {
    // Nothing was stored.
  }
}
