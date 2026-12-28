import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { taskTables } from "@/features/tasks/task-records";
import { useDatabase } from "@/lib/db/database-context";

import type { Ring } from "./notification-names";
import { noticeWordsIn } from "./notification-words";
import { plannedReminders, plannedSummaries, type ForWhom } from "./own-notifications";
import { isPhone, keepOwn, loadPush } from "./phone-side";
import { preferenceTables } from "./preference-records";

// What it is worked out from. The reminders need the tasks alone, the summaries all that the farm has.
const reminderTables = ["farm_tasks", "farm_task_animals", "farm_members", ...preferenceTables];
const summaryTables = [...taskTables, ...preferenceTables];
// A sync writes many tables one after the other: one reading serves them all. The whole
// farm is read for each day of the summaries: that waits until the person has a rest.
const pause = 1500;
const longPause = 10000;
const rest = 80;

// One thing at a time, in the order it was asked: what was planned for someone who signs
// out in the meantime is taken back by the next one.
let pending: Promise<unknown> = Promise.resolve();
function serialize(work: () => Promise<void>): Promise<void> {
  const result = pending.then(work);
  pending = result.catch(() => undefined);
  return result;
}

// Goes up once these tables have been left alone for a while after a change.
function useChangesOf(tables: readonly string[], wait: number, isWanted: boolean): number {
  const database = useDatabase();
  const [changes, setChanges] = useState(0);

  useEffect(() => {
    if (!isWanted) {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const forget = () => {
      if (timer !== null) {
        clearTimeout(timer);
      }
    };
    const stop = database.onChange(tables, () => {
      forget();
      timer = setTimeout(() => setChanges((count) => count + 1), wait);
    });
    return () => {
      stop();
      forget();
    };
  }, [database, tables, wait, isWanted]);
  return changes;
}

export type OwnFarm = ForWhom["farms"][number];
// The reminders that this phone gives by itself, by their keys, for each farm.
export type OwnReminders = Record<string, string[]>;

type Asked = {
  // Whoever is signed in, or null for nobody. Undefined while that is being looked up.
  person: string | null | undefined;
  // This phone rings for them.
  on: boolean;
  farms: readonly OwnFarm[];
  ring: Ring;
  isExact: boolean;
  // Whether the server can reach this phone, or null as long as nobody knows.
  isReached: boolean | null;
  // Goes up each time the phone has to be looked at again.
  looks: number;
};

// Keeps what the phone is to show by itself in step with what it knows (see
// own-notifications.ts): when the app starts or comes in front, and when a task, a choice
// or a farm changes, here or by a sync. Gives the reminders that the phone has taken upon
// itself, so that the server does not send them as well, or null until that is known.
export function useOwnNotifications({ person, on, farms, ring, isExact, isReached, looks }: Asked): OwnReminders | null {
  const database = useDatabase();
  const { i18n } = useTranslation();
  const { language } = i18n;
  const isOn = Boolean(person) && on;
  const farmList = JSON.stringify(farms.map(({ id, name }): OwnFarm => ({ id, name })));
  const about = `${person ?? "nobody"} ${isOn}`;
  const [taken, setTaken] = useState<{ about: string; keys: OwnReminders } | null>(null);
  // The first time, the phone is given everything again: something can have made it forget.
  const isAfresh = useRef({ reminder: true, summary: true });
  // The summaries are the server's to send. The phone has some of its own for as long as the
  // server cannot reach it, and what it has stays until that is known.
  const hasSummaries = isOn && isReached === false;
  const taskChanges = useChangesOf(reminderTables, pause, isPhone && isOn);
  const farmChanges = useChangesOf(summaryTables, longPause, isPhone && hasSummaries);

  useEffect(() => {
    if (!isPhone || person === undefined) {
      return;
    }
    let current = true;
    const take = (keys: OwnReminders) => {
      if (current) {
        setTaken((known) => (known?.about === about && JSON.stringify(known.keys) === JSON.stringify(keys) ? known : { about, keys }));
      }
    };
    const keep = async () => {
      if (!current) {
        return;
      }
      const push = await loadPush();
      const whom = { person: person ?? "", farms: JSON.parse(farmList) as OwnFarm[], now: new Date(), words: noticeWordsIn(i18n, language) };
      const reminders = isOn ? await plannedReminders(database, whom) : [];
      if (!current) {
        return;
      }
      await keepOwn(push, "reminder", reminders, ring, { isExact, afresh: isAfresh.current.reminder });
      isAfresh.current.reminder = false;
      const keys: OwnReminders = {};
      for (const { farm, key } of reminders) {
        keys[farm] = [...(keys[farm] ?? []), key];
      }
      take(keys);
    };
    // A phone that cannot keep them leaves them all to the server.
    serialize(keep).catch(() => take({}));
    return () => {
      current = false;
    };
  }, [database, i18n, language, person, isOn, about, farmList, ring, isExact, looks, taskChanges]);

  useEffect(() => {
    if (!isPhone || person === undefined || (isOn && isReached === null)) {
      return;
    }
    let current = true;
    const goOn = async () => {
      await new Promise((resolve) => setTimeout(resolve, rest));
      return current;
    };
    const keep = async () => {
      if (!current) {
        return;
      }
      const push = await loadPush();
      const whom = { person: person ?? "", farms: JSON.parse(farmList) as OwnFarm[], now: new Date(), words: noticeWordsIn(i18n, language) };
      const summaries = hasSummaries ? await plannedSummaries(database, whom, goOn) : [];
      if (summaries !== null && current) {
        await keepOwn(push, "summary", summaries, ring, { isExact, afresh: isAfresh.current.summary });
        isAfresh.current.summary = false;
      }
    };
    serialize(keep).catch(() => undefined);
    return () => {
      current = false;
    };
  }, [database, i18n, language, person, isOn, farmList, ring, isExact, isReached, hasSummaries, looks, farmChanges]);

  return taken?.about === about ? taken.keys : null;
}
