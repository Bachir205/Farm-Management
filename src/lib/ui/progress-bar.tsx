import { useEffect } from "react";
import { View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import colors from "@/lib/theme/colors.json";

import { coming } from "./motion";

const fillColours = {
  ok: colors.primary,
  warn: colors.warn,
  // Nothing left: the bar is empty, and what is left of it is red.
  danger: colors.danger,
} as const;

export type ProgressBarProps = {
  // From 0 to 1.
  value: number;
  tone?: keyof typeof fillColours;
  // What the bar measures, read by screen readers.
  accessibilityLabel: string;
};

// A bar that is filled as far as something is. It is there as it stands when the screen opens,
// and goes to a new value when that changes.
export function ProgressBar({ value, tone = "ok", accessibilityLabel }: ProgressBarProps) {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100);
  const filled = useSharedValue(percent);
  useEffect(() => {
    filled.set(withTiming(percent, coming));
  }, [filled, percent]);
  const style = useAnimatedStyle(() => ({ width: `${filled.get()}%` as const }));

  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className="h-2 overflow-hidden rounded-full bg-neutral-soft">
      <Animated.View style={[{ height: "100%", borderRadius: 4, backgroundColor: fillColours[tone] }, style]} />
    </View>
  );
}
