import type { ReactNode } from "react";
import { View } from "react-native";

// One or two main buttons fixed at the bottom of a screen, above the
// navigation, while the content scrolls behind. Give the buttons "flex-1".
export function ActionBar({ children }: { children: ReactNode }) {
  return (
    <View className="flex-row items-center gap-2.5 border-t border-line bg-background px-5 pb-3 pt-2.5">{children}</View>
  );
}
