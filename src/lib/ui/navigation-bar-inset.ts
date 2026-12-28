import { useState } from "react";
import { initialWindowMetrics, useSafeAreaInsets } from "react-native-safe-area-context";

// The tallest bar a phone or a tablet has of its own: three buttons take 48, the bar of a tablet 60.
const tallestBar = 64;

// Height of the phone's own navigation bar at the bottom of the screen (the
// thin bar to swipe, or the three buttons), which the app draws under. Use it
// for whatever must stay clear of that bar: the bottom navigation, the end of a
// scrolling screen, a sheet.
//
// It is not the bottom inset the phone reports. On Android that inset grows to
// the height of the keyboard while the keyboard is open (seen in Expo Go on
// Android 17): a bottom bar that followed it would climb above the keyboard and
// take the little room that is left for a form. No bar is as tall as a keyboard:
// whatever is taller leaves the bar as it was before.
//
// Any other change is followed. A phone that has just been started can have no
// bar yet when the app opens (seen on Android 17), and it can be given another
// style while the app is running.
export function useNavigationBarInset() {
  const { bottom } = useSafeAreaInsets();
  const isBar = bottom <= tallestBar;
  const [bar, setBar] = useState(() => (isBar ? bottom : Math.min(tallestBar, initialWindowMetrics?.insets.bottom ?? 0)));

  if (isBar && bottom !== bar) {
    setBar(bottom);
  }
  return isBar ? bottom : bar;
}
