import { useEffect, useRef, useState } from "react";

import { useDatabase } from "./database-context";
import type { LocalDatabase } from "./local-database";

type Answer<Result> = { about: string; data: Result };

// What a reading of the phone's database gives, kept up to date: it is read
// when the screen opens and again each time one of `tables` is said to have
// changed (see `changed` in local-database.ts), by this screen, another one or
// the sync.
//
// `about` names what is asked (the farm, the person): when it changes, what
// was read for the old one is dropped at once and `data` is undefined until
// the new reading is there. `data` is also undefined during the very first
// reading, which takes a few thousandths of a second.
//
// `reload` reads once more and ends when the screen has the result: for the
// moment right after a change that the caller wants to see before going on.
export function useLocalQuery<Result>(
  tables: readonly string[],
  read: (database: LocalDatabase) => Promise<Result>,
  about: string,
): { data: Result | undefined; reload: () => Promise<void> } {
  const database = useDatabase();
  const [answer, setAnswer] = useState<Answer<Result> | null>(null);
  const [failure, setFailure] = useState<{ error: unknown } | null>(null);

  // The reading always uses the function of the last render.
  const latestRead = useRef(read);
  useEffect(() => {
    latestRead.current = read;
  });
  // Readings are numbered: only the answer of the last one started is kept.
  const lastReading = useRef(0);
  const readAgain = useRef<(() => Promise<void>) | null>(null);

  const listenedTables = tables.join(",");
  useEffect(() => {
    let current = true;
    const load = async () => {
      lastReading.current += 1;
      const reading = lastReading.current;
      try {
        const data = await latestRead.current(database);
        if (current && reading === lastReading.current) {
          // The same answer as before changes nothing on the screen.
          setAnswer((known) =>
            known && known.about === about && JSON.stringify(known.data) === JSON.stringify(data) ? known : { about, data },
          );
        }
      } catch (error) {
        if (current && reading === lastReading.current) {
          setFailure({ error });
        }
      }
    };
    readAgain.current = load;
    void load();
    const stop = database.onChange(listenedTables.split(","), () => void load());
    return () => {
      current = false;
      stop();
    };
  }, [database, about, listenedTables]);

  if (failure) {
    // A reading that fails is a fault in the app or in the phone's storage:
    // the screen shows it instead of going on with nothing.
    throw failure.error;
  }
  return {
    data: answer && answer.about === about ? answer.data : undefined,
    reload: () => readAgain.current?.() ?? Promise.resolve(),
  };
}
