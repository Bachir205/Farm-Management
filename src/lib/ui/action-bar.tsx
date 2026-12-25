import { createContext, type ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";

import { useNavigationBarInset } from "./navigation-bar-inset";

export type ActionBarProps = {
  children: ReactNode;
  // On a screen that has nothing under it: the bar keeps clear of the phone's
  // own navigation bar by itself. Inside the tabs the bottom navigation does
  // that, and the bar sits right on it.
  atScreenBottom?: boolean;
};

// On a phone narrower than this, or with letters larger for its width, the
// words of two buttons need the room of their icons: all of them go without.
const narrowest = 340;
export const IconsInBarContext = createContext(true);

// One or two main buttons fixed at the bottom of a screen, above the
// navigation, while the content scrolls behind. Give two of them "sharesLine",
// and "flex-1" to one that is always alone.
export function ActionBar({ children, atScreenBottom = false }: ActionBarProps) {
  const navigationBar = useNavigationBarInset();
  const { width, fontScale } = useWindowDimensions();

  return (
    <IconsInBarContext.Provider value={width / fontScale >= narrowest}>
      <View
        className="flex-row flex-wrap items-center gap-2.5 border-t border-line bg-background px-5 pb-3 pt-2.5"
        style={atScreenBottom ? { paddingBottom: navigationBar + 12 } : undefined}>
        {children}
      </View>
    </IconsInBarContext.Provider>
  );
}
