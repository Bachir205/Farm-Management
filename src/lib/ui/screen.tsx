import { createContext, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import colors from "@/lib/theme/colors.json";

import { AppText } from "./app-text";
import { Icon } from "./icon";
import { IconButton } from "./icon-button";

// The space kept clear at the top of every screen: the phone's status bar, or a
// small margin where there is none (the web).
function useTopOfScreen() {
  return Math.max(useSafeAreaInsets().top, 12);
}

// A full page on the cream background that stays clear of the phone's status bar.
export function Screen({ children }: { children: ReactNode }) {
  const top = useTopOfScreen();

  return (
    <View className="flex-1 bg-background" style={{ paddingTop: top }}>
      {children}
    </View>
  );
}

// How far from the top of the phone the place starts that holds a form. The phone
// says where its keyboard is on the screen, and where the form is in that place:
// without this, the form would end that much under the keyboard.
export const PlaceTopContext = createContext(0);

// The header of a Screen with all that is under it, where something else takes its
// place at times, such as the flock to pick from. It is hidden then, not removed:
// what was typed in it stays. It stands straight in the Screen.
export function ScreenPage({ hidden, children }: { hidden: boolean; children: ReactNode }) {
  const top = useTopOfScreen();

  return (
    <PlaceTopContext.Provider value={top}>
      <View className={hidden ? "hidden" : "flex-1"}>{children}</View>
    </PlaceTopContext.Provider>
  );
}

export type ScreenHeaderProps = {
  // Small line above the title: a greeting, a count.
  eyebrow?: string;
  // After that line, in small as well: that everything is up to date.
  eyebrowEnd?: ReactNode;
  title: string;
  // With onTitlePress the title is a button, with an arrow after it: it opens
  // a choice of what the screen is about (which farm). `titleAction` says what
  // the press does to someone who does not see the arrow: "Change farm".
  onTitlePress?: () => void;
  titleAction?: string;
  trailing?: ReactNode;
};

// Header of a main tab: a small line above a large title.
export function ScreenHeader({ eyebrow, eyebrowEnd, title, onTitlePress, titleAction, trailing }: ScreenHeaderProps) {
  const heading = (
    <AppText variant="title" accessibilityRole="header" numberOfLines={1} className={onTitlePress ? "shrink" : ""}>
      {title}
    </AppText>
  );

  return (
    <View className="min-h-[62px] flex-row items-center justify-between gap-3 px-5 pb-1 pt-0.5">
      <View className="flex-1">
        {eyebrow ? (
          <View className="flex-row flex-wrap items-center gap-x-2.5">
            <AppText variant="eyebrow" color="muted">
              {eyebrow}
            </AppText>
            {eyebrowEnd}
          </View>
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
