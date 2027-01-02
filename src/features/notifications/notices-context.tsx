import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { useAuth } from "@/features/auth/auth-context";
import { useFarm } from "@/features/farm/farm-context";
import { countToDo, readBoard, taskTables } from "@/features/tasks/task-records";
import { dayOf } from "@/lib/calendar-date";
import { useDatabase } from "@/lib/db/database-context";
import { useCalendarRefresh } from "@/lib/navigation";

import { readOutcomes, type Outcome } from "./notice-outcomes";
import { isUnread, noticeTables, owedTables, readNotices, readOwed, standingOf, withOwed, type Notice, type Standing } from "./notification-records";
import { isPhone, loadPush, tidyShown } from "./phone-side";
import type { Word } from "./tapped";

type Known = {
  // The person and the farm it was read for: others start from nothing.
  about: string;
  // What is late or for today, for the badge of the Tasks tab.
  toDo: number;
  notices: Notice[];
  // What became of those that are over, by their ids, as far as the records of the farm show it.
  outcomes: Record<string, Outcome>;
  // What is to see to, once the board was read.
  standing: Standing | null;
};

type Notices = {
  today: string;
  toDo: number;
  // What this person was told in this farm. Undefined for the moment it is read.
  notices: Notice[] | undefined;
  outcomes: Record<string, Outcome>;
  unread: number;
  // Whether something urgent is among what is not read.
  isUrgent: boolean;
  // Why a notification that was pressed led to the list, as long as it is to be said.
  word: Word | null;
  setWord: (word: Word | null) => void;
};

const NoticesContext = createContext<Notices | null>(null);
const noOutcomes: Record<string, Outcome> = {};

// What the board and what buyers owe depend on.
const standingTables = [...new Set<string>([...taskTables, ...owedTables])];

// How long the board waits after the last change before it is read again: a sync writes
// many tables one after the other, and one reading serves them all.
const pause = 800;

// What the bell and the badge of the Tasks tab say, on every screen: one reading of the
// board for both. It is always at work, so it is kept light, one reading for a burst of
// changes, and a failure of it shows what was last known rather than stopping the app.
export function NoticesProvider({ children }: { children: ReactNode }) {
  const database = useDatabase();
  const { user } = useAuth();
  const { farm } = useFarm();
  const userId = user?.id ?? null;
  const farmId = farm?.id ?? null;
  const about = userId && farmId ? `${userId} ${farmId}` : null;
  const [today, setToday] = useState(() => dayOf(new Date()));
  useCalendarRefresh(() => setToday(dayOf(new Date())));
  const [known, setKnown] = useState<Known | null>(null);
  const [word, setWord] = useState<Word | null>(null);

  useEffect(() => {
    if (!userId || !farmId || !about) {
      return;
    }
    let current = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let standing: Standing | null = null;
    let toDo = 0;
    const show = async () => {
      const seen = standing;
      const notices = await readNotices(database, farmId, userId, seen);
      const outcomes = await readOutcomes(database, farmId, notices, seen);
      if (current) {
        setKnown({ about, toDo, notices, outcomes, standing: seen });
      }
    };
    const look = async () => {
      const board = await readBoard(database, farmId, today);
      standing = standingOf(board, await readOwed(database, farmId, userId, today));
      toDo = countToDo(board);
      await show();
    };
    const hear = async () => {
      const seen = standing;
      const now = seen && (await withOwed(database, seen, farmId, userId, today));
      // The board can have been read in the meantime, and that says more.
      if (standing === seen) {
        standing = now;
      }
      await show();
    };
    // What it says is not worth a failure of the whole app: it keeps what it had.
    const quietly = (work: () => Promise<void>) => void work().catch(() => undefined);
    quietly(look);
    const stopBoard = database.onChange(standingTables, () => {
      if (timer !== null) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => quietly(look), pause);
    });
    const stopNotices = database.onChange(noticeTables, () => quietly(hear));
    return () => {
      current = false;
      stopBoard();
      stopNotices();
      if (timer !== null) {
        clearTimeout(timer);
      }
    };
  }, [database, about, userId, farmId, today]);

  const mine = known !== null && known.about === about ? known : null;

  // What was read or settled, here or elsewhere, no longer waits in the list of the phone itself.
  useEffect(() => {
    const standing = mine?.standing;
    if (isPhone && farmId && standing) {
      loadPush()
        .then((push) => tidyShown(push, farmId, mine.notices, standing))
        .catch(() => undefined);
    }
  }, [farmId, mine]);

  const value = useMemo(() => {
    const notices = mine?.notices;
    const waiting = notices?.filter(isUnread) ?? [];
    return {
      today,
      toDo: mine?.toDo ?? 0,
      notices,
      outcomes: mine?.outcomes ?? noOutcomes,
      unread: waiting.length,
      isUrgent: waiting.some((notice) => notice.priority === "critical"),
      word,
      setWord,
    };
  }, [mine, today, word]);

  return <NoticesContext.Provider value={value}>{children}</NoticesContext.Provider>;
}

// What this person was told in the farm that is open, and how much there is to do today.
export function useNotices() {
  const value = useContext(NoticesContext);
  if (!value) {
    throw new Error("useNotices must be used inside <NoticesProvider>.");
  }
  return value;
}
