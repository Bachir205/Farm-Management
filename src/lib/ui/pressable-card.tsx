import type { ReactNode } from "react";
import { Pressable, View, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring, type AnimatedStyle } from "react-native-reanimated";

import { pressing, releasing } from "./motion";

// How much smaller a card is under the finger.
const givesWay = 0.03;

// For a card that gives way a little while it, or the main part of it, is pressed: `handlers`
// for what takes the press, and `style` for the GivingWay around the card. What takes the
// press keeps its size, so that a finger at its edge stays on it.
export function usePressScale() {
  const pressed = useSharedValue(0);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: 1 - givesWay * pressed.get() }] }));

  return {
    style,
    handlers: {
      onPressIn: () => pressed.set(withSpring(1, pressing)),
      onPressOut: () => pressed.set(withSpring(0, releasing)),
    },
  };
}

type GivingWayProps = {
  // What usePressScale gives.
  style: StyleProp<AnimatedStyle<StyleProp<ViewStyle>>>;
  children: ReactNode;
};

// It takes all the height it has, so that cards side by side stay as tall as each other. The
// look of the card is in the view inside it: an animated view does not read classes.
export function GivingWay({ style, children }: GivingWayProps) {
  return <Animated.View style={[{ flexGrow: 1 }, style]}>{children}</Animated.View>;
}

export type PressableCardProps = Pick<PressableProps, "accessibilityLabel" | "aria-disabled" | "disabled" | "onPress" | "testID"> & {
  // How it stands among the others, for example "flex-1" in a row of two.
  className?: string;
  // What the card looks like, and how what is in it stands.
  look: string;
  children: ReactNode;
};

// A card that is one button, and gives way a little under the finger.
export function PressableCard({ className = "", look, children, ...pressable }: PressableCardProps) {
  const press = usePressScale();

  return (
    <Pressable accessibilityRole="button" {...pressable} {...press.handlers} className={`active:opacity-80 ${className}`}>
      <GivingWay style={press.style}>
        <View className={`grow ${look}`}>{children}</View>
      </GivingWay>
    </Pressable>
  );
}
