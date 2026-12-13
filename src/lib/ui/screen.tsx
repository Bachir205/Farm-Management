import type { ReactNode } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "./app-text";
import { IconButton } from "./icon-button";

// A full page on the cream background that stays clear of the phone's status bar.
// Where there is no status bar (the web), it keeps a small margin at the top.
export function Screen({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();

  return (
    <View className="flex-1 bg-background" style={{ paddingTop: Math.max(insets.top, 12) }}>
      {children}
    </View>
  );
}

export type ScreenHeaderProps = {
  // Small line above the title: a greeting, a count.
  eyebrow?: string;
  title: string;
  trailing?: ReactNode;
};

// Header of a main tab: a small line above a large title.
export function ScreenHeader({ eyebrow, title, trailing }: ScreenHeaderProps) {
  return (
    <View className="min-h-[62px] flex-row items-center justify-between gap-3 px-5 pb-1 pt-0.5">
      <View className="flex-1">
        {eyebrow ? (
          <AppText variant="eyebrow" color="muted">
            {eyebrow}
          </AppText>
        ) : null}
        <AppText variant="title" accessibilityRole="header" numberOfLines={1}>
          {title}
        </AppText>
      </View>
      {trailing}
    </View>
  );
}

export type BackHeaderProps = {
  title: string;
  // One line under the title: what this screen belongs to.
  subtitle?: string;
  // Read by screen readers on the back button, which shows no text.
  backLabel: string;
  onBack: () => void;
  // An action on the right. Without one, an empty place keeps the title in the middle.
  trailing?: ReactNode;
};

// Header of a screen opened from another one: a back button, then the title in the middle.
export function BackHeader({ title, subtitle, backLabel, onBack, trailing }: BackHeaderProps) {
  return (
    <View className="min-h-14 flex-row items-center justify-between px-2">
      <IconButton icon="chevron-left" accessibilityLabel={backLabel} onPress={onBack} />
      <View className="flex-1 items-center">
        <AppText variant="heading" accessibilityRole="header" numberOfLines={1}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="description" color="muted" numberOfLines={1}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {trailing ?? <View className="w-12" />}
    </View>
  );
}
