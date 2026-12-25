import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import colors from "@/lib/theme/colors.json";

import { AppText } from "./app-text";
import { Icon } from "./icon";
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
  // With onTitlePress the title is a button, with an arrow after it: it opens
  // a choice of what the screen is about (which farm). `titleAction` says what
  // the press does to someone who does not see the arrow: "Change farm".
  onTitlePress?: () => void;
  titleAction?: string;
  trailing?: ReactNode;
};

// Header of a main tab: a small line above a large title.
export function ScreenHeader({ eyebrow, title, onTitlePress, titleAction, trailing }: ScreenHeaderProps) {
  const heading = (
    <AppText variant="title" accessibilityRole="header" numberOfLines={1} className={onTitlePress ? "shrink" : ""}>
      {title}
    </AppText>
  );

  return (
    <View className="min-h-[62px] flex-row items-center justify-between gap-3 px-5 pb-1 pt-0.5">
      <View className="flex-1">
        {eyebrow ? (
          <AppText variant="eyebrow" color="muted">
            {eyebrow}
          </AppText>
        ) : null}
        {onTitlePress ? (
          // As wide as its words, so that a press beside a short name does nothing. The header keeps its height:
          // the room a finger needs is around the button, not in it.
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={titleAction ? `${title}, ${titleAction}` : title}
            onPress={onTitlePress}
            hitSlop={{ top: 14, bottom: 10, left: 8, right: 12 }}
            className="max-w-full flex-row items-center gap-1 self-start active:opacity-70">
            {heading}
            <Icon name="chevron-down" size={20} color={colors["ink-2"]} />
          </Pressable>
        ) : (
          heading
        )}
      </View>
      {trailing}
    </View>
  );
}

export type BackHeaderProps = {
  title: string;
  // Under the title: what this screen belongs to.
  subtitle?: string;
  // Read by screen readers on the back button, which shows no text.
  backLabel: string;
  onBack: () => void;
  // An action on the right. Without one, an empty place keeps the title in the middle.
  trailing?: ReactNode;
};

// Header of a screen opened from another one: a back button, then the title in
// the middle. With large letters or in a longer language, a title that does not
// fit goes on to a second line.
export function BackHeader({ title, subtitle, backLabel, onBack, trailing }: BackHeaderProps) {
  return (
    <View className="min-h-14 flex-row items-center justify-between px-2">
      <IconButton icon="chevron-left" accessibilityLabel={backLabel} onPress={onBack} />
      <View className="flex-1 items-center">
        <AppText variant="heading" accessibilityRole="header" className="text-center" numberOfLines={2}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="description" color="muted" className="text-center" numberOfLines={2}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {trailing ?? <View className="w-12" />}
    </View>
  );
}
