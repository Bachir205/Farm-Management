import { useContext } from "react";
import { ActivityIndicator, Pressable, Text, useWindowDimensions } from "react-native";

import colors from "@/lib/theme/colors.json";

import { RoomInBarContext } from "./action-bar";
import { Icon } from "./icon";
import type { IconName } from "./icon-shapes";
import { roomForLine, roomForWords } from "./room-for-words";

const variantStyles = {
  primary: { container: "bg-primary", text: "text-on-primary", iconColor: colors["on-primary"] },
  soft: { container: "bg-primary-soft", text: "text-primary", iconColor: colors.primary },
  ghost: { container: "", text: "text-primary", iconColor: colors.primary },
  // For the press that takes something away: remove a member, delete an animal.
  danger: { container: "bg-danger-soft", text: "text-danger", iconColor: colors.danger },
} as const;

// `letters` is the size of the text, and `sides` the room at its left and its right.
const sizeStyles = {
  large: { container: "min-h-[52px] px-5 py-2", text: "text-input", letters: 16, sides: 40 },
  small: { container: "min-h-11 px-4 py-2", text: "text-description", letters: 14, sides: 32 },
} as const;

// The icon and the space after it.
const iconRoom = 28;

export type ButtonProps = {
  label: string;
  // What a screen reader says instead, where several buttons of a screen have the same label: "Feed: Hay".
  accessibilityLabel?: string;
  onPress?: () => void;
  variant?: keyof typeof variantStyles;
  size?: keyof typeof sizeStyles;
  icon?: IconName;
  disabled?: boolean;
  // Shows a spinner and blocks a second press while something is being saved.
  loading?: boolean;
  // One of the buttons that share a line, each with the same part of it: an
  // ActionBar, or a row with "flex-wrap". They go one under the other when a
  // word of theirs would have no room, as a phone breaks such a word in two.
  // In a bar their icons give way first, and an icon also gives way to several
  // words that would need one more line for it.
  sharesLine?: boolean;
  // For layout only, for example "grow" in a row with "flex-wrap".
  className?: string;
};

export function Button({
  label,
  accessibilityLabel = label,
  onPress,
  variant = "primary",
  size = "large",
  icon,
  disabled = false,
  loading = false,
  sharesLine = false,
  className = "",
}: ButtonProps) {
  const { fontScale } = useWindowDimensions();
  const room = useContext(RoomInBarContext);
  const variantStyle = variantStyles[variant];
  const sizeStyle = sizeStyles[size];
  const wholeLine = roomForLine(label, sizeStyle.letters) * fontScale + sizeStyle.sides + iconRoom;
  const givesWay = !room.forIcons || (label.includes(" ") && wholeLine > room.ofOne);
  const shownIcon = sharesLine && givesWay ? undefined : icon;

  return (
    <Pressable
      accessibilityRole="button"
      // Read out together with the state of the button. Without it, Android
      // reads a button that is loading as "busy" and leaves its words out.
      accessibilityLabel={accessibilityLabel}
      aria-disabled={disabled || loading}
      aria-busy={loading}
      disabled={disabled || loading}
      onPress={onPress}
      style={sharesLine ? { minWidth: roomForWords(label, sizeStyle.letters) * fontScale + sizeStyle.sides + (shownIcon ? iconRoom : 0) } : undefined}
      // Never wider than what holds it: among others in a row with "flex-wrap", its words go on to a second line instead.
      className={`max-w-full flex-row items-center justify-center gap-2 rounded-full active:opacity-80 ${variantStyle.container} ${
        sizeStyle.container
      } ${disabled ? "opacity-50" : ""} ${sharesLine ? "shrink grow basis-[40%]" : ""} ${className}`}>
      {/* The spinner is for the eyes: a screen reader already hears that the button is busy. */}
      {loading ? <ActivityIndicator color={variantStyle.iconColor} accessible={false} importantForAccessibility="no" /> : null}
      {shownIcon && !loading ? <Icon name={shownIcon} size={20} color={variantStyle.iconColor} /> : null}
      {/* A long label goes on to a second line, never cut: the phone may show texts twice as large. */}
      <Text className={`shrink text-center font-semibold ${sizeStyle.text} ${variantStyle.text}`}>{label}</Text>
    </Pressable>
  );
}
