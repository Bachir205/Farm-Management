import { useState } from "react";

import { canPutOff, saidBy, type Conflict, type PutOff } from "@/lib/sync/conflicts";

import { useAuth } from "@/features/auth/auth-context";

function readPutOff(key: string): PutOff {
  try {
    const said: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    return typeof said === "object" && said !== null ? Object.fromEntries(Object.entries(said).filter(([, words]) => typeof words === "string")) : {};
  } catch {
    // What cannot be read put nothing off: it is asked about again.
    return {};
  }
}

// What the person has put off in this farm, on this phone alone: it is found again after a
// restart. It is no decision, and nothing of the farm knows of it: the change itself stays where it
// was, not applied, with the others that wait for the person.
export function usePutOff(farmId: string | null) {
  const { user } = useAuth();
  const key = `farm.putOff.${user?.id}.${farmId}`;
  const [known, setKnown] = useState(() => ({ key, putOff: readPutOff(key) }));
  const putOff = known.key === key ? known.putOff : readPutOff(key);
  const keep = (next: PutOff) => {
    if (Object.keys(next).length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(next));
    setKnown({ key, putOff: next });
  };

  return {
    putOff,
    putOffNow: (conflict: Conflict) => {
      if (canPutOff(conflict)) keep({ ...putOff, [conflict.id]: saidBy(conflict) });
    },
    // It was decided, or it is asked about again.
    forget: (conflict: Conflict) => {
      const { [conflict.id]: _over, ...others } = putOff;
      keep(others);
    },
  };
}
