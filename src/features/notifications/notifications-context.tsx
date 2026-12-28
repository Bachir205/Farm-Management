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
  askExact,
  askPermission,
  canBeWrittenTo,
  forgetTokenOfPhone,
  isPhone,
  loadPush,
  makeChannels,
  onAnotherToken,
  openUrgentChannel,
  readExact,
  readPassesDnd,
  readPermission,
  tokenOfPhone,
  zoneOfPhone,
  type Permission,
} from "./phone-side";
import { followZone } from "./preference-records";
import { deviceId, keepRing, readRing, registrations } from "./registration";
import { bringInStep, forgetToken, registerPhone, turnOff } from "./registration-flow";
import { useOwnNotifications } from "./use-own-notifications";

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
  // Whether the server knows how to write to this phone, or null as long as it was not tried.
  isKnown: boolean | null;
  // What the phone gives by itself comes on the minute, or can be made to (see readExact).
  exact: { isExact: boolean; canAsk: boolean };
  // What is urgent rings on Do Not Disturb, or null where nobody can choose that (see readPassesDnd).
  passesDnd: boolean | null;
  test: Test;
};

type Notifications = Omit<State, "forUser" | "isKnown"> & {
  ring: Ring;
  setOn: (on: boolean) => Promise<void>;
  setRing: (ring: Ring) => void;
  sendTest: () => Promise<void>;
  openPhoneSettings: () => void;
  allowExact: () => Promise<void>;
  // Leads to the page of the phone where it is chosen whether what is urgent rings on Do Not Disturb.
  choosePassesDnd: () => void;
};

const NotificationsContext = createContext<Notifications | null>(null);

const nothingYet = (forUser: string | null): State => ({
  forUser,
  permission: isPhone ? "undetermined" : "unsupported",
  on: false,
  busy: false,
  late: false,
  isKnown: null,
  exact: { isExact: true, canAsk: false },
  passesDnd: null,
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
// show anything, what it shows by itself, and what the server knows of the phone. It is
// looked at again when the app comes in front, after a sync, and when the farms, the
// language or the sound change; the server is only asked when there is something new to
// tell it (see registration-flow.ts).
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

  // Without a connection, or on a phone that the server cannot write to, the phone does more by itself.
  const here = state.forUser === userId ? state : nothingYet(userId);
  const own = useOwnNotifications({
    person: account === "loading" ? undefined : userId,
    on: here.on,
    farms,
    ring,
    isExact: here.exact.isExact,
    isReached: lastResult === null ? null : lastResult.ok && here.isKnown,
    looks,
  });
  const ownReminders = own === null ? null : JSON.stringify(own);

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
      const exact = await readExact(push);
      const passesDnd = await readPassesDnd(push);
      if (!isCurrent()) {
        return;
      }
      setState((known) => {
        const isSame = known.exact.isExact === exact.isExact && known.exact.canAsk === exact.canAsk;
        return known.forUser === userId ? { ...known, permission, on, passesDnd, exact: isSame ? known.exact : exact } : known;
      });
      await bringInStep(registrations, userId, deviceId(), allowed, isCurrent);
      // The server is told once the phone has taken its own reminders upon itself: before that it would send them too.
      if (on && ownReminders === null) {
        return;
      }
      if (on && farmList !== "" && canBeWrittenTo) {
        const keys = JSON.parse(ownReminders ?? "{}") as Record<string, string[]>;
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
          own_reminders: keys[id] ?? [],
        }));
        await registerPhone(registrations, rows, isCurrent);
      }
      tell({ late: false, isKnown: canBeWrittenTo });
    };
    keepInStep().catch(() => tell({ late: true, isKnown: false }));
    return () => {
      current = false;
    };
  }, [account, userId, farmList, language, online, ring, looks, ownReminders, t]);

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

  // The person comes back from the settings of the phone: what it holds is given to it again, to the minute.
  const allowExact = async () => {
    try {
      const isExact = await askExact(await loadPush());
      setState((known) => ({ ...known, exact: { ...known.exact, isExact } }));
    } catch {
      // This phone has no such page: it stays as it is.
    }
  };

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
    <NotificationsContext.Provider
      value={{
        ...state,
        ring,
        setOn,
        setRing,
        sendTest,
        allowExact,
        openPhoneSettings: () => void Linking.openSettings(),
        choosePassesDnd: () => void openUrgentChannel(),
      }}>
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
