import { Pressable } from "react-native";

import colors from "@/lib/theme/colors.json";

import { Icon } from "./icon";
import type { IconName } from "./icon-shapes";

export type IconButtonProps = {
  icon: IconName;
  // Read by screen readers, because the button shows no text.
  accessibilityLabel: string;
  onPress?: () => void;
  variant?: "plain" | "soft";
  disabled?: boolean;
};

// A button that shows only an icon: back, edit, scan.
export function IconButton({ icon, accessibilityLabel, onPress, variant = "plain", disabled = false }: IconButtonProps) {
  const soft = variant === "soft";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
      // The soft button is drawn 40 px wide; hitSlop keeps the touch area at 48 px.
      hitSlop={soft ? 4 : 0}
      className={`items-center justify-center rounded-full active:opacity-70 ${
        soft ? "h-10 w-10 bg-primary-soft" : "h-12 w-12"
      } ${disabled ? "opacity-50" : ""}`}>
      <Icon name={icon} color={soft ? colors.primary : colors.ink} />
    </Pressable>
  );
}
