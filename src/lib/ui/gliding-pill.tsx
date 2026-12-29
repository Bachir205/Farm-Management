import { useEffect, useRef, useState, type ReactNode } from "react";
import type { LayoutChangeEvent } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { gliding } from "./motion";

export type PillPlace = { x: number; y: number; width: number; height: number };

const isSamePlace = (one: PillPlace | undefined, other: PillPlace) =>
  one !== undefined && one.x === other.x && one.y === other.y && one.width === other.width && one.height === other.height;

// Where each of several choices is, as the phone laid them out. A choice that is not drawn has
// no width, and keeps the place it had.
export function usePillPlaces<Value extends string>() {
  const [places, setPlaces] = useState<Partial<Record<Value, PillPlace>>>({});
  const note = (value: Value, { x, y, width, height }: PillPlace) => {
    if (width > 0) {
      setPlaces((known) => (isSamePlace(known[value], { x, y, width, height }) ? known : { ...known, [value]: { x, y, width, height } }));
    }
  };

  return { places, note, noteLayout: (value: Value) => (event: LayoutChangeEvent) => note(value, event.nativeEvent.layout) };
}

type GlidingPillProps = {
  // Which choice it is behind.
  at: string;
  place: PillPlace;
  // The shape itself, filling its place.
  children: ReactNode;
};

// The shape behind the chosen one of several, which slides to the next one instead of jumping
// there. A place that changes under the same choice (the phone was turned, the letters are
// larger) is taken at once. It stands before the choices, so that they are drawn over it.
export function GlidingPill({ at, place, children }: GlidingPillProps) {
  const { x, y, width, height } = place;
  const left = useSharedValue(x);
  const top = useSharedValue(y);
  const wide = useSharedValue(width);
  const tall = useSharedValue(height);
  const wasAt = useRef(at);

  useEffect(() => {
    const moves = wasAt.current !== at;
    wasAt.current = at;
    const to = (value: number) => (moves ? withSpring(value, gliding) : value);
    left.set(to(x));
    top.set(to(y));
    wide.set(to(width));
    tall.set(to(height));
  }, [at, x, y, width, height, left, top, wide, tall]);

  const style = useAnimatedStyle(() => ({
    width: wide.get(),
    height: tall.get(),
    transform: [{ translateX: left.get() }, { translateY: top.get() }],
  }));

  return <Animated.View style={[{ position: "absolute", left: 0, top: 0, pointerEvents: "none" }, style]}>{children}</Animated.View>;
}
