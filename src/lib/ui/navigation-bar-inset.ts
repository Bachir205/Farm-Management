import { useState } from "react";
import { initialWindowMetrics, useSafeAreaInsets } from "react-native-safe-area-context";

// Height of the phone's own navigation bar at the bottom of the screen (the
// thin bar to swipe, or the three buttons), which the app draws under. Use it
// for whatever must stay clear of that bar: the bottom navigation, the end of a
// scrolling screen, a sheet.
//
// It is not the bottom inset the phone reports. On Android that inset grows to
// the height of the keyboard while the keyboard is open (seen in Expo Go on
// Android 17): a bottom bar that followed it would climb above the keyboard and
// take the little room that is left for a form. The keyboard only ever makes
// the inset larger, so the navigation bar is the smallest value seen, starting
// from the one measured when the app opened.
//
// Known limit: someone who changes the navigation style of the phone to a
// taller one while the app is running gets the right value at the next start.
export function useNavigationBarInset() {
  const { bottom } = useSafeAreaInsets();
  const [smallest, setSmallest] = useState(() => Math.min(bottom, initialWindowMetrics?.insets.bottom ?? bottom));

  if (bottom < smallest) {
    setSmallest(bottom);
  }
  return Math.min(smallest, bottom);
}
