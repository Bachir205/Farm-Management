import { ActivityIndicator, Pressable, Text } from "react-native";

import colors from "@/lib/theme/colors.json";

import { Icon } from "./icon";
import type { IconName } from "./icon-shapes";

const variantStyles = {
  primary: { container: "bg-primary", text: "text-on-primary", iconColor: colors["on-primary"] },
  soft: { container: "bg-primary-soft", text: "text-primary", iconColor: colors.primary },
  ghost: { container: "", text: "text-primary", iconColor: colors.primary },
  // For the press that takes something away: remove a member, delete an animal.
  danger: { container: "bg-danger-soft", text: "text-danger", iconColor: colors.danger },
} as const;

const sizeStyles = {
  large: { container: "min-h-[52px] px-5 py-2", text: "text-input" },
  small: { container: "min-h-11 px-4 py-2", text: "text-description" },
} as const;

export type ButtonProps = {
  label: string;
  onPress?: () => void;
  variant?: keyof typeof variantStyles;
  size?: keyof typeof sizeStyles;
  icon?: IconName;
  disabled?: boolean;
  // Shows a spinner and blocks a second press while something is being saved.
  loading?: boolean;
  // For layout only, for example "flex-1" inside an action bar.
  className?: string;
};

export function Button({ label, onPress, variant = "primary", size = "large", icon, disabled = false, loading = false, className = "" }: ButtonProps) {
  const variantStyle = variantStyles[variant];
  const sizeStyle = sizeStyles[size];

  return (
    <Pressable
      accessibilityRole="button"
      // Read out together with the state of the button. Without it, Android
      // reads a button that is loading as "busy" and leaves its words out.
      accessibilityLabel={label}
      aria-disabled={disabled || loading}
      aria-busy={loading}
      disabled={disabled || loading}
      onPress={onPress}
      className={`flex-row items-center justify-center gap-2 rounded-full active:opacity-80 ${variantStyle.container} ${
        sizeStyle.container
      } ${disabled ? "opacity-50" : ""} ${className}`}>
      {/* The spinner is for the eyes: a screen reader already hears that the button is busy. */}
      {loading ? <ActivityIndicator color={variantStyle.iconColor} accessible={false} importantForAccessibility="no" /> : null}
      {icon && !loading ? <Icon name={icon} size={20} color={variantStyle.iconColor} /> : null}
      {/* A long label goes on to a second line, never cut: the phone may show texts twice as large. */}
      <Text className={`shrink text-center font-semibold ${sizeStyle.text} ${variantStyle.text}`}>{label}</Text>
    </Pressable>
  );
}
