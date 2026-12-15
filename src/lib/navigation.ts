import { useNavigation, useRouter, type Href } from "expo-router";
import { useEffect, useEffectEvent } from "react";
import { BackHandler } from "react-native";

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

// What the phone's own back button does while something is open in the place
// of a screen (a list to pick from, one step of several): it closes that, and
// the screen under it stays. Only while this screen is the one in view: a
// screen that waits behind another, or in another tab, must not answer.
// Android alone has such a button.
export function usePhoneBackButton(onBack: () => void) {
  const navigation = useNavigation();
  const close = useEffectEvent(onBack);

  useEffect(() => {
    const listening = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!navigation.isFocused()) {
        return false;
      }
      close();
      // The press is used up.
      return true;
    });
    return () => listening.remove();
  }, [navigation]);
}
