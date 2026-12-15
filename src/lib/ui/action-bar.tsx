import type { ReactNode } from "react";
import { View } from "react-native";

import { useNavigationBarInset } from "./navigation-bar-inset";

export type ActionBarProps = {
  children: ReactNode;
  // On a screen that has nothing under it: the bar keeps clear of the phone's
  // own navigation bar by itself. Inside the tabs the bottom navigation does
  // that, and the bar sits right on it.
  atScreenBottom?: boolean;
};

// One or two main buttons fixed at the bottom of a screen, above the
// navigation, while the content scrolls behind. Give the buttons "flex-1".
export function ActionBar({ children, atScreenBottom = false }: ActionBarProps) {
  const navigationBar = useNavigationBarInset();

  return (
    <View
      className="flex-row items-center gap-2.5 border-t border-line bg-background px-5 pb-3 pt-2.5"
      style={atScreenBottom ? { paddingBottom: navigationBar + 12 } : undefined}>
      {children}
    </View>
  );
}
