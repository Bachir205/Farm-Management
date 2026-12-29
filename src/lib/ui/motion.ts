import { Easing, type WithSpringConfig, type WithTimingConfig } from "react-native-reanimated";

// How things move in the app: for a moment, and without a bounce that draws the eye. They are
// moved by the part of the phone that draws, so that nothing stutters while the app is at work.
// Whoever asked their phone for less motion sees none of it: Reanimated then goes straight to
// the end of each of these.

// From one place to another: the shape behind the chosen tab.
export const gliding: WithSpringConfig = { duration: 240, dampingRatio: 1 };
// Under the finger: at once down, a little slower back.
export const pressing: WithSpringConfig = { duration: 90, dampingRatio: 1 };
export const releasing: WithSpringConfig = { duration: 220, dampingRatio: 0.7 };
// What opens, fills or comes in, and what leaves.
export const coming: WithTimingConfig = { duration: 240, easing: Easing.out(Easing.cubic) };
export const leaving: WithTimingConfig = { duration: 180, easing: Easing.in(Easing.quad) };
