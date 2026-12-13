import { useNavigation, useRouter, type Href } from "expo-router";
import { useEffect, useEffectEvent } from "react";

// Runs the work each time this screen comes into view: when it opens, and when
// the user comes back to it from another screen or another tab. The work may
// run twice in a row when the screen opens, so it must cost nothing the second time.
export function useOnScreenFocus(work: () => void) {
  const navigation = useNavigation();
  const onFocus = useEffectEvent(work);

  useEffect(() => {
    if (navigation.isFocused()) {
      onFocus();
    }
    return navigation.addListener("focus", () => onFocus());
  }, [navigation]);
}

// What the back button of a screen does: back to where the user came from, or
// to the screen above this one when the app was opened straight on it.
export function useGoBack(fallback: Href) {
  const router = useRouter();

  return () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace(fallback);
    }
  };
}
