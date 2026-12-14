import { Stack } from "expo-router";

import colors from "@/lib/theme/colors.json";

// The Animals tab always has its list at the bottom of the pile: someone sent
// straight to the form of a new animal, by the + button or from Home, finds
// the list behind it when they go back.
export const unstable_settings = { anchor: "index" };

// The screens of the Animals tab, one over the other. The bottom navigation
// stays in place. Each species keeps its own screens in a folder of its name.
export default function AnimalsLayout() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} />;
}
