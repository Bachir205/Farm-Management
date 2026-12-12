import { View } from "react-native";

import { AppText } from "./app-text";

export type StatCardProps = {
  value: string;
  label: string;
};

// A key number with a short label. Put three of them in a row.
export function StatCard({ value, label }: StatCardProps) {
  return (
    <View className="flex-1 gap-0.5 rounded-2xl border border-line bg-card px-3.5 py-2.5">
      <AppText variant="number" numberOfLines={1}>
        {value}
      </AppText>
      <AppText variant="caption" color="muted">
        {label}
      </AppText>
    </View>
  );
}
