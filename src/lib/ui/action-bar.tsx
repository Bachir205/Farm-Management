import { createContext, useState, type ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";

import { useNavigationBarInset } from "./navigation-bar-inset";
import { useRoomForToast } from "./toast";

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
// The space at the two ends of the bar (px-5), and between two buttons (gap-2.5).
const spaces = 50;
// Whether icons have a place in the bar at all, and how wide one of two buttons is.
export const RoomInBarContext = createContext({ forIcons: true, ofOne: Infinity });

// One or two main buttons fixed at the bottom of a screen, above the
// navigation, while the content scrolls behind. Give two of them "sharesLine",
// and "flex-1" to one that is always alone.
export function ActionBar({ children, atScreenBottom = false }: ActionBarProps) {
  const navigationBar = useNavigationBarInset();
  const { width, fontScale } = useWindowDimensions();
  // What is said for a moment over the bottom of the screen leaves the buttons free.
  const [height, setHeight] = useState(0);
  useRoomForToast(height);

  return (
    <RoomInBarContext.Provider value={{ forIcons: width / fontScale >= narrowest, ofOne: (width - spaces) / 2 }}>
      <View
        onLayout={({ nativeEvent }) => setHeight(nativeEvent.layout.height)}
        className="flex-row flex-wrap items-center gap-2.5 border-t border-line bg-background px-5 pb-3 pt-2.5"
        style={atScreenBottom ? { paddingBottom: navigationBar + 12 } : undefined}>
        {children}
      </View>
    </RoomInBarContext.Provider>
  );
}
