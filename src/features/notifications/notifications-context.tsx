import Constants from "expo-constants";
import * as Device from "expo-device";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AppState, Linking, Platform } from "react-native";

import { useAuth } from "@/features/auth/auth-context";
import { useFarm } from "@/features/farm/farm-context";
import { useSync } from "@/features/sync/sync-context";
import { supabase } from "@/lib/supabase/client";
import { deviceId, preference, serialize, unregister } from "./registration";

const supported = (Platform.OS === "android" || Platform.OS === "ios") && Device.isDevice;
type Status = "unsupported" | "undetermined" | "granted" | "denied";
type Notifications = {
  status: Status;
  enabled: boolean;
  busy: boolean;
  error: boolean;
  sent: boolean;
  enable: () => void;
  disable: () => void;
  sendTest: () => void;
};
const Context = createContext<Notifications | null>(null);

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { farm } = useFarm();
  const id = user?.id;
  const farmId = farm?.id;
  const { i18n, t } = useTranslation("settings");
  const language = i18n.language === "fr" ? "fr" : "en";
  const { lastResult } = useSync();
  const online = lastResult?.ok;
  const [state, setState] = useState<{ status: Status; enabled: boolean; busy: boolean; error: boolean; sent: boolean }>({
    status: supported ? "undetermined" : "unsupported",
    enabled: false,
    busy: false,
    error: false,
    sent: false,
  });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!supported || !id || !farmId) return;
    let current = true;
    const refresh = () => setAttempt((n) => n + 1);
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") refresh();
    });
    let rotation: { remove: () => void } | undefined;
    async function register(userId: string, farmId: string) {
      const push = await import("expo-notifications");
      if (!current) return;
      push.setNotificationHandler({
        handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
      });
      if (Platform.OS === "android") {
        await push.setNotificationChannelAsync("reminders", {
          name: t("notifications.channel"),
          importance: push.AndroidImportance.DEFAULT,
          lightColor: "#2F5D3A",
          vibrationPattern: [0, 250, 150, 250],
        });
      }
      const saved = localStorage.getItem(preference(userId));
      const permission = await push.getPermissionsAsync();
      if (!current) return;
      const status: Status =
        permission.granted || permission.ios?.status === push.IosAuthorizationStatus.PROVISIONAL
          ? "granted"
          : permission.canAskAgain
            ? "undetermined"
            : "denied";
      const enabled = saved === "on" && status === "granted";
      setState({ status, enabled, busy: enabled, error: false, sent: false });
      if (!enabled) {
        if (saved) await unregister(userId);
        return;
      }
      const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
      if (!projectId) throw new Error("Missing project id");
      const { data: token } = await push.getExpoPushTokenAsync({ projectId });
      if (!current) return;
      rotation = push.addPushTokenListener(refresh);
      await serialize(async () => {
        if (!current || localStorage.getItem(preference(userId)) !== "on") return;
        const row = { user_id: userId, farm_id: farmId, device_id: deviceId(), token, platform: Platform.OS, language };
        const { error } = await supabase.from("push_tokens").upsert(row, { onConflict: "user_id,farm_id,device_id" });
        if (error) throw error;
        // Other farms already registered on this phone follow its language and token too.
        const change = await supabase
          .from("push_tokens")
          .update({ language, token })
          .eq("user_id", userId)
          .eq("device_id", row.device_id)
          .neq("farm_id", farmId);
        if (change.error) throw change.error;
      });
      if (current) setState((s) => ({ ...s, busy: false }));
    }
    register(id, farmId).catch(() => {
      if (current) setState((s) => ({ ...s, busy: false, error: true }));
    });
    return () => {
      current = false;
      subscription.remove();
      rotation?.remove();
    };
  }, [attempt, id, farmId, language, online, t]);

  async function perform(action: "enable" | "disable" | "test") {
    if (!supported || !id || !farmId || state.busy) return;
    setState((s) => ({ ...s, busy: true, error: false, sent: false }));
    try {
      if (action === "test") {
        const { data, error } = await supabase.functions.invoke("send-reminders", { body: { mode: "test", farmId, deviceId: deviceId() } });
        if (error || !data?.sent) throw new Error("Not sent");
        setState((s) => ({ ...s, sent: true }));
      } else if (action === "disable") {
        await unregister(id);
        setAttempt((n) => n + 1);
      } else if (state.status === "denied") {
        await Linking.openSettings();
      } else {
        const push = await import("expo-notifications");
        const permission = await push.requestPermissionsAsync();
        if (permission.granted) localStorage.setItem(preference(id), "on");
        setAttempt((n) => n + 1);
      }
    } catch {
      setState((s) => ({ ...s, error: true }));
    } finally {
      setState((s) => ({ ...s, busy: false }));
    }
  }
  return (
    <Context.Provider value={{ ...state, enable: () => perform("enable"), disable: () => perform("disable"), sendTest: () => perform("test") }}>
      {children}
    </Context.Provider>
  );
}

export function useNotifications() {
  const value = useContext(Context);
  if (!value) throw new Error("useNotifications must be used inside NotificationsProvider");
  return value;
}
