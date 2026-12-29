import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { IsUnfoldingContext, usePartMoves } from "./form-scroll-view";
import { coming, leaving } from "./motion";

type Stage = "closed" | "opening" | "open" | "closing";

// A part of a screen that opens to its full height and closes to nothing, and what is under it
// moves along. Once it is open it is as tall as what is in it, which may still grow. While it
// is closed there is nothing in it.
export function Unfolding({ open, children }: { open: boolean; children: ReactNode }) {
  const atOnce = useReducedMotion();
  const [stage, setStage] = useState<Stage>(open ? "open" : "closed");
  if (open && (stage === "closed" || stage === "closing")) {
    setStage(atOnce ? "open" : "opening");
  } else if (!open && (stage === "open" || stage === "opening")) {
    setStage(atOnce ? "closed" : "closing");
  }
  usePartMoves(stage === "opening" || stage === "closing");

  // How tall what is in it is, and how much of that shows. `isFree`: all of it, whatever it comes to.
  const whole = useSharedValue(0);
  const shown = useSharedValue(0);
  const isFree = useSharedValue(open || atOnce);
  const style = useAnimatedStyle((): { height: number | "auto"; opacity: number } =>
    isFree.get() ? { height: "auto", opacity: 1 } : { height: shown.get(), opacity: whole.get() > 0 ? shown.get() / whole.get() : 0 },
  );
  // The same height, for this side of the app.
  const height = useRef(0);

  const unfold = () =>
    shown.set(
      withTiming(height.current, coming, (finished) => {
        "worklet";
        if (finished) {
          isFree.set(true);
          scheduleOnRN(setStage, "open");
        }
      }),
    );
  const fold = () => {
    if (isFree.get()) {
      shown.set(height.current);
      isFree.set(false);
    }
    shown.set(
      withTiming(0, leaving, (finished) => {
        "worklet";
        if (finished) {
          scheduleOnRN(setStage, "closed");
        }
      }),
    );
  };
  const enter = useEffectEvent((now: Stage) => {
    if (now === "opening" && height.current > 0) {
      // It was closing, and is asked for again: back from where it is.
      unfold();
    } else if (now === "closing") {
      fold();
    } else if (now === "closed") {
      height.current = 0;
      shown.set(0);
      isFree.set(atOnce);
    }
  });
  useEffect(() => enter(stage), [stage]);

  if (stage === "closed") {
    return null;
  }
  return (
    <Animated.View
      aria-hidden={stage === "closing"}
      importantForAccessibility={stage === "closing" ? "no-hide-descendants" : "auto"}
      style={[{ overflow: "hidden", pointerEvents: stage === "closing" ? "none" : "auto" }, style]}>
      <View
        onLayout={({ nativeEvent }) => {
          height.current = nativeEvent.layout.height;
          whole.set(nativeEvent.layout.height);
          if (stage === "opening") {
            unfold();
          }
        }}>
        <IsUnfoldingContext.Provider value={stage === "opening"}>{children}</IsUnfoldingContext.Provider>
      </View>
    </Animated.View>
  );
}
