import { useNavigation } from "expo-router";
import { createContext, useContext, useEffect, useEffectEvent, useMemo, useState, type ReactNode } from "react";
import { AccessibilityInfo, PanResponder, Platform, Pressable, Text, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import colors from "@/lib/theme/colors.json";

import { AppText } from "./app-text";
import { Icon } from "./icon";
import { coming, gliding, leaving } from "./motion";

// "done" for what was done, "waits" for what is on this phone alone, and "problem" for what did
// not happen: the icon says it before the words, and never a tick for something that is not done.
export type ToastTone = "done" | "waits" | "problem";

const toneIcons = { done: "check-circle", waits: "cloud-off", problem: "alert" } as const;

export type ToastContent = {
  // What was done, in a few words.
  text: string;
  tone?: ToastTone;
  // What can still be done about it: "Undo".
  action?: { label: string; onPress: () => void };
};

type ShownToast = ToastContent & { key: number };

const ShowToastContext = createContext<(toast: ToastContent) => void>(() => undefined);
const ToastContext = createContext<{ toast: ShownToast | null; room: number; remove: (key: number) => void }>({
  toast: null,
  room: 0,
  remove: () => undefined,
});
const RoomContext = createContext<(height: number) => () => void>(() => () => undefined);

// Around the screens that say, for a moment and over whatever they show, that something was
// done. One thing at a time: what is said next takes the place of what was said before.
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ShownToast | null>(null);
  // The bars with buttons that stand over the bottom navigation, on the screen in view.
  const [bars, setBars] = useState<readonly { height: number }[]>([]);

  const show = useMemo(() => (next: ToastContent) => setToast((before) => ({ ...next, key: (before?.key ?? 0) + 1 })), []);
  const keepClear = useMemo(
    () => (height: number) => {
      const bar = { height };
      setBars((known) => [...known, bar]);
      return () => setBars((known) => known.filter((one) => one !== bar));
    },
    [],
  );
  const room = bars.reduce((highest, { height }) => Math.max(highest, height), 0);
  const place = useMemo(() => ({ toast, room, remove: (key: number) => setToast((now) => (now?.key === key ? null : now)) }), [toast, room]);

  return (
    <ShowToastContext.Provider value={show}>
      <RoomContext.Provider value={keepClear}>
        <ToastContext.Provider value={place}>{children}</ToastContext.Provider>
      </RoomContext.Provider>
    </ShowToastContext.Provider>
  );
}

// Says something for a moment. It does nothing where there is no place for it.
export const useToast = () => useContext(ShowToastContext);

// For a bar with buttons at the bottom of a screen: what is said stands over it for as long as
// that screen is in view.
export function useRoomForToast(height: number) {
  const keepClear = useContext(RoomContext);
  const navigation = useNavigation();

  useEffect(() => {
    if (height === 0) {
      return;
    }
    let giveBack: (() => void) | undefined;
    const take = () => {
      giveBack ??= keepClear(height);
    };
    const leave = () => {
      giveBack?.();
      giveBack = undefined;
    };
    if (navigation.isFocused()) {
      take();
    }
    const stops = [navigation.addListener("focus", take), navigation.addListener("blur", leave)];
    return () => {
      leave();
      for (const stop of stops) {
        stop();
      }
    };
  }, [height, keepClear, navigation]);
}

// Where it shows: over what is `above` the bottom of the phone, which is the bottom navigation.
export function ToastPlace({ above }: { above: number }) {
  const { toast, room, remove } = useContext(ToastContext);

  return toast ? (
    <Toast key={toast.key} text={toast.text} tone={toast.tone} action={toast.action} bottom={above + room + 8} onGone={() => remove(toast.key)} />
  ) : null;
}

// How long it is there, in milliseconds: longer when there is something to press.
const lasts = 3500;
const lastsWithAction = 6000;
// Someone who has the screen read out hears it, looks for the button, and presses it.
const lastsWhenReadOut = 20000;

async function howLong(hasAction: boolean): Promise<number> {
  const usual = hasAction ? lastsWithAction : lasts;
  if (Platform.OS === "web") {
    return usual;
  }
  try {
    // Android lets a person ask for more time to act.
    const [isReadOut, asked] = await Promise.all([AccessibilityInfo.isScreenReaderEnabled(), AccessibilityInfo.getRecommendedTimeoutMillis(usual)]);
    return Math.max(usual, asked, isReadOut ? lastsWhenReadOut : 0);
  } catch {
    return usual;
  }
}

// What it looks like: a dark bar over the light screens, with what was done and what can be done about it.
export function ToastBar({ text, tone = "done", action }: ToastContent) {
  return (
    <View accessibilityRole="alert" testID="toast" className="flex-row items-center gap-2.5 rounded-2xl bg-ink pl-4 pr-2 shadow-md">
      <Icon name={toneIcons[tone]} size={20} color={colors["primary-soft"]} />
      <AppText variant="body" color="onPrimary" className="flex-1 py-3.5">
        {text}
      </AppText>
      {action ? (
        <Pressable
          accessibilityRole="button"
          onPress={action.onPress}
          className="min-h-12 min-w-12 items-center justify-center rounded-full px-3 active:opacity-70">
          <Text className="font-bold text-body text-primary-soft">{action.label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

type ToastProps = ToastContent & {
  bottom: number;
  onGone: () => void;
};

function Toast({ text, tone, action, bottom, onGone }: ToastProps) {
  const shown = useSharedValue(0);
  // How far it stands from the bottom of the phone: the next screen can have a bar where this one has none.
  const up = useSharedValue(bottom);
  useEffect(() => {
    up.set(withSpring(bottom, gliding));
  }, [up, bottom]);
  const style = useAnimatedStyle(() => ({ opacity: shown.get(), transform: [{ translateY: (1 - shown.get()) * 20 - up.get() }] }));

  const [isLeaving, setLeaving] = useState(false);
  const hasAction = action !== undefined;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isOver = false;
    shown.set(withTiming(1, coming));
    AccessibilityInfo.announceForAccessibility(text);
    void howLong(hasAction).then((wait) => {
      if (!isOver) {
        timer = setTimeout(() => setLeaving(true), wait);
      }
    });
    return () => {
      isOver = true;
      clearTimeout(timer);
    };
  }, [shown, text, hasAction]);

  const goAway = useEffectEvent(() => {
    shown.set(
      withTiming(0, leaving, (finished) => {
        "worklet";
        if (finished) {
          scheduleOnRN(onGone);
        }
      }),
    );
  });
  useEffect(() => {
    if (isLeaving) {
      goAway();
    }
  }, [isLeaving]);

  // A thumb that pushes it down sends it away.
  const [push] = useState(() =>
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, { dx, dy }) => dy > 6 && dy > Math.abs(dx),
      onPanResponderGrant: () => setLeaving(true),
    }),
  );

  return (
    <Animated.View
      style={[{ position: "absolute", right: 0, bottom: 0, left: 0, alignItems: "center", paddingHorizontal: 16, pointerEvents: "box-none" }, style]}>
      <View className="w-full max-w-[480px]" {...push.panHandlers}>
        <ToastBar
          text={text}
          tone={tone}
          action={
            action && {
              label: action.label,
              onPress: () => {
                // It is on its way out after one press.
                if (!isLeaving) {
                  setLeaving(true);
                  action.onPress();
                }
              },
            }
          }
        />
      </View>
    </Animated.View>
  );
}
