import { View } from "react-native";

export type ProgressBarProps = {
  // From 0 to 1.
  value: number;
  tone?: "ok" | "warn";
  // What the bar measures, read by screen readers.
  accessibilityLabel: string;
};

export function ProgressBar({ value, tone = "ok", accessibilityLabel }: ProgressBarProps) {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100);

  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className="h-2 overflow-hidden rounded-full bg-neutral-soft">
      <View className={`h-full rounded-full ${tone === "warn" ? "bg-warn" : "bg-primary"}`} style={{ width: `${percent}%` }} />
    </View>
  );
}
