import type { ReactNode } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "./app-text";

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
