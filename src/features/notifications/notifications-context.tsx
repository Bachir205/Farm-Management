import { createContext, useContext, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AppState, Linking, Platform } from "react-native";

import { useAuth } from "@/features/auth/auth-context";
import { useFarm } from "@/features/farm/farm-context";
import { useSync } from "@/features/sync/sync-context";
import { useDatabase } from "@/lib/db/database-context";
import { supabase } from "@/lib/supabase/client";

import type { Channel, Ring } from "./notification-names";
import {
  askPermission,
  canBeWrittenTo,
  forgetTokenOfPhone,
  isPhone,
  loadPush,
  makeChannels,
  onAnotherToken,
  readPermission,
  tokenOfPhone,
  zoneOfPhone,
  type Permission,
} from "./phone-side";
import { followZone } from "./preference-records";
import { deviceId, keepRing, readRing, registrations } from "./registration";
import { bringInStep, forgetToken, registerPhone, turnOff } from "./registration-flow";

// What this app understands of what it is sent (see `app_level` in 0028_notifications.sql).
const appLevel = 2;

// A test that the person asks for. "sent" is what the server knows: it has left. "arrived"
// is what the phone knows, when it comes through while the app is open.
export type Test = "none" | "sending" | "sent" | "arrived" | "failed";

type State = {
  // The account these facts are about. Another account starts from nothing.
  forUser: string | null;
  permission: "unsupported" | Permission;
  // This phone rings for whoever is signed in.
  on: boolean;
  // Something is being asked of the phone or of the server.
  busy: boolean;
  // The server has not heard yet what this phone wants. It is asked again by itself.
  late: boolean;
  test: Test;
};

type Notifications = Omit<State, "forUser"> & {
  ring: Ring;
  setOn: (on: boolean) => Promise<void>;
  setRing: (ring: Ring) => void;
  sendTest: () => Promise<void>;
  openPhoneSettings: () => void;
};

const NotificationsContext = createContext<Notifications | null>(null);

const nothingYet = (forUser: string | null): State => ({
  forUser,
  permission: isPhone ? "undetermined" : "unsupported",
  on: false,
  busy: false,
  late: false,
  test: "none",
});

const channelNames = {
  reminders: "reminders",
  "reminders-sound": "soundOnly",
  "reminders-vibration": "vibrationOnly",
  "reminders-silent": "silent",
  urgent: "urgent",
} as const satisfies Record<Channel, string>;

// Keeps this phone in step with whoever is signed in on it: whether the phone lets the app
// show anything, and what the server knows of the phone. It is looked at again when the app
// comes in front, after a sync, and when the farms, the language or the sound change; the
// server is only asked when there is something new to tell it (see registration-flow.ts).
export function NotificationsProvider({ children }: { children: ReactNode }) {
  const database = useDatabase();
  const { user, status: account, signedInNow } = useAuth();
  const { farm, farms } = useFarm();
  const { lastResult, syncNow, syncAfterChange } = useSync();
  const { t, i18n } = useTranslation("notifications");
  const language = i18n.language === "fr" ? "fr" : "en";
  const userId = user?.id ?? null;
  const farmId = farm?.id ?? null;
  // The farm that is open first. A phone rings for each farm of its person: which of them
  // have a word is chosen farm by farm (see preference-records.ts).
  const farmList = [...new Set([farmId, ...farms.map((one) => one.id)])].filter((id) => id !== null).join(" ");
  const online = lastResult?.ok ?? false;

  const [state, setState] = useState(() => nothingYet(userId));
  if (state.forUser !== userId) {
    setState(nothingYet(userId));
  }
  const [ring, setRingState] = useState(readRing);
  // Goes up each time the phone has to be looked at again.
  const [looks, setLooks] = useState(0);
  const performing = useRef(false);

  const show = (next: Partial<State>) => setState((known) => (known.forUser === userId ? { ...known, ...next } : known));
  const isStillIn = useEffectEvent((id: string | null) => signedInNow() === id);

  useEffect(() => {
    if (!isPhone) {
      return;
    }
    const listener = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        setLooks((count) => count + 1);
      }
    });
    return () => listener.remove();
  }, []);

  useEffect(() => {
    if (!isPhone || account === "loading") {
      return;
    }
    let current = true;
    const isCurrent = () => current && isStillIn(userId);
    const tell = (next: Partial<State>) => {
      if (current) {
        setState((known) => (known.forUser === userId ? { ...known, ...next } : known));
      }
    };
    const keepInStep = async () => {
      const push = await loadPush();
      if (!current) {
        return;
      }
      await makeChannels(push, ring, (channel) => t(`channels.${channelNames[channel]}`));
      const permission = await readPermission(push);
      if (!isCurrent()) {
        return;
      }
      if (!userId) {
        await forgetToken(registrations, isCurrent, () => forgetTokenOfPhone(push));
        return;
      }
      const allowed = permission === "granted";
      const decision = registrations.decision(userId);
      const on = allowed && (decision === "on" || decision === "blocked");
      tell({ permission, on });
      await bringInStep(registrations, userId, deviceId(), allowed, isCurrent);
      if (on && farmList !== "" && canBeWrittenTo) {
        const token = await tokenOfPhone(push);
        const rows = farmList.split(" ").map((id) => ({
          user_id: userId,
          farm_id: id,
          device_id: deviceId(),
          token,
          platform: Platform.OS,
          language,
          app_level: appLevel,
          time_zone: zoneOfPhone(),
          ...ring,
          own_reminders: [],
        }));
        await registerPhone(registrations, rows, isCurrent);
      }
      tell({ late: false });
    };
    keepInStep().catch(() => tell({ late: true }));
    return () => {
      current = false;
    };
  }, [account, userId, farmList, language, online, ring, looks, t]);

  // Whoever has chosen an hour keeps it on the clock of where they are.
  const followClock = useEffectEvent(async (id: string) => {
    const zone = zoneOfPhone();
    if (zone && (await followZone(database, id, zone)) > 0) {
      void syncAfterChange();
    }
  });
  useEffect(() => {
    if (isPhone && userId) {
      followClock(userId).catch(() => undefined);
    }
  }, [userId, looks]);

  // While the app is open: what comes for this person shows, and the farm is read again, as
  // something has just happened there. What was meant for somebody else stays out of sight.
  const isMine = useEffectEvent((person: unknown) => person === undefined || person === signedInNow());
  const arrived = useEffectEvent((data: Record<string, unknown>) => {
    if (data.kind === "test") {
      show({ test: "arrived" });
    } else if (isMine(data.person)) {
      void syncNow();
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
        push.setNotificationHandler({
          handleNotification: async ({ request }) => {
            const mine = isMine(request.content.data?.person);
            return { shouldShowBanner: mine, shouldShowList: mine, shouldPlaySound: mine, shouldSetBadge: false };
          },
        });
        const listeners = [
          push.addNotificationReceivedListener(({ request }) => arrived(request.content.data ?? {})),
          onAnotherToken(push, () => setLooks((count) => count + 1)),
        ];
        stop = () => listeners.forEach((listener) => listener.remove());
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
      stop?.();
    };
  }, []);

  // One thing at a time: a second press while the first is at work does nothing.
  const perform = async (work: (id: string) => Promise<void>, whenItFails: Partial<State>) => {
    if (!isPhone || !userId || performing.current) {
      return;
    }
    performing.current = true;
    show({ busy: true, test: "none" });
    try {
      await work(userId);
    } catch {
      show(whenItFails);
    } finally {
      performing.current = false;
      show({ busy: false });
    }
  };

  const setOn = (on: boolean) =>
    perform(
      async (id) => {
        if (on) {
          const push = await loadPush();
          const permission = await askPermission(push);
          if (permission === "granted") {
            registrations.decide(id, "on");
          }
          show({ permission, on: permission === "granted" });
          setLooks((count) => count + 1);
        } else {
          show({ on: false });
          await turnOff(registrations, id, deviceId());
          show({ late: false });
        }
      },
      { late: true },
    );

  const setRing = (next: Ring) => {
    keepRing(next);
    setRingState(next);
  };

  const sendTest = () =>
    perform(
      async () => {
        show({ test: "sending" });
        const { data, error } = await supabase.functions.invoke("send-reminders", { body: { mode: "test", farmId, deviceId: deviceId() } });
        if (error || !data?.sent) {
          // The server may no longer know this phone: it is told again.
          registrations.noteTold(null);
          setLooks((count) => count + 1);
          throw new Error("Not sent");
        }
        // It can come through before this answer does.
        setState((known) => (known.forUser === userId && known.test === "sending" ? { ...known, test: "sent" } : known));
      },
      { test: "failed" },
    );

  return (
    <NotificationsContext.Provider value={{ ...state, ring, setOn, setRing, sendTest, openPhoneSettings: () => void Linking.openSettings() }}>
      {children}
    </NotificationsContext.Provider>
  );
}

// Whether this phone rings for whoever is signed in, how, and how to change it.
export function useNotifications() {
  const value = useContext(NotificationsContext);
  if (!value) {
    throw new Error("useNotifications must be used inside <NotificationsProvider>.");
  }
  return value;
}
