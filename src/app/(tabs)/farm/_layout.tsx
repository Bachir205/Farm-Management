import { Stack } from "expo-router";

import colors from "@/lib/theme/colors.json";

// The Farm tab always has its own screen at the bottom of the pile: someone
// sent straight to one of its other screens, from Home for example, finds the
// Farm screen behind it when they go back.
export const unstable_settings = { anchor: "index" };

// The screens of the Farm tab, one over the other. The bottom navigation stays in place.
export default function FarmLayout() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} />;
}
