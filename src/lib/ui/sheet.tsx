import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { Modal, PanResponder, Pressable, ScrollView, useWindowDimensions, View, type PanResponderGestureState } from "react-native";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { AppText } from "./app-text";
import { IconButton } from "./icon-button";
import { coming, gliding, leaving } from "./motion";
import { useNavigationBarInset } from "./navigation-bar-inset";

export type SheetProps = {
  visible: boolean;
  // Also what a person does by pressing beside it, dragging it down or with the phone's own back button.
  onClose: () => void;
  title: string;
  // Read by screen readers on the cross, and on the part of the screen beside the sheet.
  closeLabel: string;
  children: ReactNode;
};

// A sheet that comes up from the bottom of the phone, over a screen that gets darker behind it.
// It goes back down by its cross, by a press beside it, by the phone's back button, or under a
// thumb that drags it. On a small phone, or with large letters, it is as tall as the screen
// lets it and what is in it scrolls. Whoever closes it from outside (`visible`), for the next
// screen, does so at once: that screen may want the keyboard.
export function Sheet({ visible, onClose, ...content }: SheetProps) {
  const atOnce = useReducedMotion();
  const [isLeaving, setLeaving] = useState(false);
  if (!visible && isLeaving) {
    setLeaving(false);
  }
  const leave = () => setLeaving(true);

  return (
    <Modal visible={visible} transparent animationType={atOnce ? "none" : "fade"} statusBarTranslucent onRequestClose={leave}>
      <SheetContent {...content} isLeaving={isLeaving} onLeave={leave} onGone={onClose} />
    </Modal>
  );
}

// How far a sheet is dragged down to be let go, as a part of its height, or how fast, in units
// of the screen per millisecond. Less than both, and it goes back up.
const farEnough = 0.3;
const fastEnough = 0.5;

// A finger that goes down, and not across.
const goesDown = ({ dx, dy }: PanResponderGestureState) => dy > 4 && dy > Math.abs(dx) * 1.5;

// What a thumb does to the sheet: it takes it along down the screen, and lets it go. `under` is
// how far under its place the sheet stands.
function createDrag(under: SharedValue<number>, onLeave: () => void) {
  const sheet = { height: 0, scrolledBy: 0, isTaken: false };
  // What is in it scrolls first: only from its top does a drag take the sheet along.
  const takes = (_: unknown, gesture: PanResponderGestureState) => {
    sheet.isTaken = sheet.scrolledBy <= 0 && goesDown(gesture);
    return sheet.isTaken;
  };
  const goBackUp = () => under.set(withSpring(0, gliding));
  const { panHandlers } = PanResponder.create({
    // A finger that comes down beside the buttons is the sheet's from there: the Modal around takes
    // it otherwise, and what is in a Modal is then not asked again when the finger moves.
    onStartShouldSetPanResponder: () => {
      sheet.isTaken = false;
      return true;
    },
    onMoveShouldSetPanResponder: takes,
    onMoveShouldSetPanResponderCapture: takes,
    // Until the finger goes down with the sheet, what is in it can still scroll under it.
    onShouldBlockNativeResponder: () => sheet.isTaken,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => cancelAnimation(under),
    onPanResponderMove: (_, { dy }) => under.set(Math.max(0, dy)),
    onPanResponderRelease: (_, { dy, vy }) => {
      if (dy > sheet.height * farEnough || vy > fastEnough) {
        onLeave();
      } else {
        goBackUp();
      }
    },
    onPanResponderTerminate: goBackUp,
  });
  return {
    panHandlers,
    isTall: (height: number) => {
      sheet.height = height;
    },
    isScrolledBy: (units: number) => {
      sheet.scrolledBy = units;
    },
  };
}

type SheetContentProps = Omit<SheetProps, "visible" | "onClose"> & {
  isLeaving: boolean;
  onLeave: () => void;
  onGone: () => void;
};

function SheetContent({ title, closeLabel, children, isLeaving, onLeave, onGone }: SheetContentProps) {
  const navigationBar = useNavigationBarInset();
  const { height: screen } = useWindowDimensions();
  const atOnce = useReducedMotion();

  // How far under its place it is: all of its height while it is not there.
  const tall = useSharedValue(screen);
  const under = useSharedValue(atOnce ? 0 : screen);
  const sheet = useAnimatedStyle(() => ({ transform: [{ translateY: under.get() }] }));
  const shade = useAnimatedStyle(() => ({ opacity: Math.max(0, 1 - under.get() / tall.get()) }));

  const [drag] = useState(() => createDrag(under, onLeave));
  const height = useRef(0);
  const laidOut = (now: number) => {
    const isFirst = height.current === 0;
    height.current = now;
    drag.isTall(now);
    tall.set(now);
    if (isFirst && !atOnce) {
      under.set(now);
      under.set(withTiming(0, coming));
    }
  };

  const goDown = useEffectEvent(() => {
    under.set(
      withTiming(height.current || screen, leaving, (finished) => {
        "worklet";
        if (finished) {
          scheduleOnRN(onGone);
        }
      }),
    );
  });
  useEffect(() => {
    if (isLeaving) {
      goDown();
    }
  }, [isLeaving]);

  return (
    <View className="flex-1 justify-end">
      <Animated.View style={[{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }, shade]}>
        <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} onPress={onLeave} className="flex-1 bg-ink/50" />
      </Animated.View>
      <Animated.View accessibilityViewIsModal style={[{ maxHeight: "92%" }, sheet]} onLayout={({ nativeEvent }) => laidOut(nativeEvent.layout.height)}>
        <View className="shrink rounded-t-3xl bg-background" {...drag.panHandlers}>
          <View className="px-5 pt-2">
            <View className="h-1 w-10 self-center rounded-full bg-line-strong" />
            <View className="-mr-3 flex-row items-center justify-between pt-2.5">
              <AppText variant="subtitle" accessibilityRole="header" className="shrink">
                {title}
              </AppText>
              <IconButton icon="x" accessibilityLabel={closeLabel} onPress={onLeave} />
            </View>
          </View>
          <ScrollView
            className="grow-0"
            bounces={false}
            scrollEventThrottle={32}
            onScroll={({ nativeEvent }) => drag.isScrolledBy(nativeEvent.contentOffset.y)}
            contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 10, paddingBottom: navigationBar + 16 }}>
            {children}
          </ScrollView>
        </View>
      </Animated.View>
    </View>
  );
}
