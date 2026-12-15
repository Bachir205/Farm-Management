import { useNavigation, useRouter, type Href } from "expo-router";
import { useEffect, useEffectEvent, useRef } from "react";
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

// For the first screen of a pile: when `what` changes, every screen that was
// opened above this one is closed, whether the pile is in view or not. `what`
// names what all those screens were about (the farm): the profile of an animal
// of another farm has nothing to show.
export function useCloseAboveWhenChanged(what: string | null) {
  const navigation = useNavigation();
  const known = useRef(what);

  useEffect(() => {
    if (known.current === what) {
      return;
    }
    known.current = what;
    // Asked of this screen's own pile, which may not be the one in view.
    if ((navigation.getState()?.index ?? 0) > 0) {
      navigation.dispatch({ type: "POP_TO_TOP" });
    }
  }, [what, navigation]);
}
