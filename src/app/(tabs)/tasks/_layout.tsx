import { Stack } from "expo-router";

import colors from "@/lib/theme/colors.json";

// The Tasks tab always has its board at the bottom of the pile: someone sent
// straight to a task, from a reminder for example, finds the board behind it
// when they go back.
export const unstable_settings = { anchor: "index" };

// The screens of the Tasks tab, one over the other. The bottom navigation stays in place.
export default function TasksLayout() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} />;
}
