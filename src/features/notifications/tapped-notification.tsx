import { usePathname, useRouter, type Href } from "expo-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { useAuth } from "@/features/auth/auth-context";
import { useFarm } from "@/features/farm/farm-context";
import { readMyFarms } from "@/features/farm/farm-records";
import { useSync } from "@/features/sync/sync-context";
import { dayOf } from "@/lib/calendar-date";
import { useDatabase } from "@/lib/db/database-context";

import { centerPath, pathOf } from "./notice-paths";
import { markOpened } from "./notification-records";
import { useNotices } from "./notices-context";
import { isPhone, loadPush } from "./phone-side";
import { tappedIn, whereTo, type Tapped, type Word } from "./tapped";

// Leads to what a notification is about when someone presses it on the phone, whether the
// app was in front, behind or closed. It draws nothing. It stands among the four tabs, so
// that it waits for whoever has to sign in first, and for the farm to be read.
export function TappedNotification() {
  const database = useDatabase();
  const router = useRouter();
  const pathname = usePathname();
  const { signedInNow } = useAuth();
  const { farm, openFarm } = useFarm();
  const { syncNow, syncAfterChange } = useSync();
  const { setWord } = useNotices();
  // The page to open, once the app is on the farm it is of; and the last one that was.
  const [next, setNext] = useState<{ farmId: string; href: Href } | null>(null);
  const opened = useRef(next);

  // What lies over the tabs closes first: the list behind the bell, or its settings.
  const open = useEffectEvent((href: Href) => {
    if (pathname.startsWith(centerPath)) {
      router.dismissTo(href, { withAnchor: true });
    } else {
      router.push(href, { withAnchor: true });
    }
  });
  const sayInTheList = useEffectEvent((word: Word) => {
    setWord(word);
    if (pathname !== centerPath) {
      open(centerPath);
    }
  });

  const noteOpened = async (person: string, tapped: Tapped) => {
    // The push can be here before the row that it is made of.
    if (!(await markOpened(database, person, tapped))) {
      await syncNow();
      await markOpened(database, person, tapped);
    }
    void syncAfterChange();
  };

  const follow = useEffectEvent(async (tapped: Tapped) => {
    const membership = async (farmId: string) => (await readMyFarms(database, tapped.person)).farms.find((one) => one.id === farmId);
    const answer = await whereTo(tapped, {
      person: signedInNow,
      isInFarm: async (farmId) => (await membership(farmId)) !== undefined,
      find: async ({ farm: farmId, told }) =>
        pathOf(database, { farmId, isOwner: (await membership(farmId))?.role === "owner", today: dayOf(new Date()) }, told),
      sync: async () => (await syncNow()).ok,
      onWait: () => sayInTheList("looking"),
    });
    if ("word" in answer) {
      sayInTheList(answer.word);
      return;
    }
    setWord(null);
    setNext({ farmId: tapped.farm, href: answer.href });
    if (farm?.id !== tapped.farm) {
      await openFarm(tapped.farm);
    }
    await noteOpened(tapped.person, tapped);
  });

  const farmId = farm?.id;
  useEffect(() => {
    if (next && next.farmId === farmId && opened.current !== next) {
      opened.current = next;
      open(next.href);
    }
  }, [next, farmId]);

  const take = useEffectEvent((data: unknown) => {
    const tapped = tappedIn(data);
    if (tapped) {
      void follow(tapped).catch(() => sayInTheList("gone"));
    } else if ((data as { kind?: unknown } | null)?.kind !== "test") {
      // A summary of before the notifications had a list of their own.
      open("/tasks");
    }
  });
  useEffect(() => {
    if (!isPhone) {
      return;
    }
    let mounted = true;
    let stop: (() => void) | undefined;
    void loadPush()
      .then((push) => {
        if (!mounted) {
          return;
        }
        const pressed = (response: NonNullable<ReturnType<typeof push.getLastNotificationResponse>>) => {
          if (response.actionIdentifier === push.DEFAULT_ACTION_IDENTIFIER) {
            // Followed once: the phone would give it again the next time the app starts.
            push.clearLastNotificationResponse();
            take(response.notification.request.content.data);
          }
        };
        const listener = push.addNotificationResponseReceivedListener(pressed);
        stop = () => listener.remove();
        // The one that opened the app.
        const last = push.getLastNotificationResponse();
        if (last) {
          pressed(last);
        }
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
      stop?.();
    };
  }, []);

  return null;
}
