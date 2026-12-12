import { View, type ViewProps } from "react-native";

const paddingClasses = {
  normal: "px-4 py-3.5",
  tight: "px-3.5 py-[11px]",
  none: "",
} as const;

export type CardProps = ViewProps & {
  padding?: keyof typeof paddingClasses;
};

// White surface with a thin border. The border keeps cards visible in sunlight,
// where white on the cream background is hard to tell apart.
export function Card({ padding = "normal", className = "", ...props }: CardProps) {
  return (
    <View className={`rounded-2xl border border-line bg-card ${paddingClasses[padding]} ${className}`} {...props} />
  );
}
