import { useEffect, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import colors from "@/lib/theme/colors.json";

import { AppText } from "./app-text";
import { Icon } from "./icon";
import type { IconName } from "./icon-shapes";
import { coming } from "./motion";
import { Unfolding } from "./unfolding";

export type DisclosureProps = {
  icon: IconName;
  title: string;
  // What the part holds, under its title: what was filled in, or what it is for.
  description?: string;
  open: boolean;
  onToggle: () => void;
  // What shows once it is open.
  children: ReactNode;
};

// A part of a form that stays closed until someone asks for it: a line that
// says what it holds, and under it, once opened, its fields. For what most
// entries leave empty, so that the form stays short.
export function Disclosure({ icon, title, description, open, onToggle, children }: DisclosureProps) {
  // The arrow points down while it is closed, and up while it is open.
  const turned = useSharedValue(open ? 180 : 0);
  useEffect(() => {
    turned.set(withTiming(open ? 180 : 0, coming));
  }, [turned, open]);
  const arrow = useAnimatedStyle(() => ({ transform: [{ rotate: `${turned.get()}deg` }] }));

  return (
    <View className="rounded-2xl border border-line bg-card">
      <Pressable
        accessibilityRole="button"
        aria-expanded={open}
        onPress={onToggle}
        className="min-h-14 flex-row items-center gap-3 px-3.5 py-2 active:opacity-80">
        <Icon name={icon} size={22} color={colors["ink-2"]} />
        <View className="flex-1">
          <AppText variant="strong">{title}</AppText>
          {description ? (
            <AppText variant="description" color="muted">
              {description}
            </AppText>
          ) : null}
        </View>
        <Animated.View style={arrow}>
          <Icon name="chevron-down" size={20} color={colors["ink-2"]} />
        </Animated.View>
      </Pressable>
      <Unfolding open={open}>
        <View className="gap-3 border-t border-line px-3.5 pb-3.5 pt-3">{children}</View>
      </Unfolding>
    </View>
  );
}
