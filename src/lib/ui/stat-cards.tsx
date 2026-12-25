import { useWindowDimensions, View } from "react-native";

import { AppText } from "./app-text";

export type StatCard = {
  value: string;
  label: string;
};

export type StatCardsProps = {
  // Three of them fill a line.
  stats: readonly StatCard[];
  testID?: string;
};

// A phone narrower than this, or with letters larger for its width, would break the labels of three cards in a row.
const narrowest = 356;

// Key numbers with a short label each, side by side, or one under the other
// where their words would have no room.
export function StatCards({ stats, testID }: StatCardsProps) {
  const { width, fontScale } = useWindowDimensions();
  const isNarrow = width / fontScale < narrowest;

  return (
    <View className={isNarrow ? "gap-2" : "flex-row gap-2.5"} testID={testID}>
      {stats.map(({ value, label }) => (
        // A card fills its cell along a row. Down a column it would have no height on a phone, though a browser gives it one.
        <View key={label} className={isNarrow ? "flex-row" : "flex-1 flex-row"}>
          <View className="flex-1 gap-0.5 rounded-2xl border border-line bg-card px-3.5 py-2.5">
            <AppText variant="number" numberOfLines={1}>
              {value}
            </AppText>
            <AppText variant="caption" color="muted">
              {label}
            </AppText>
          </View>
        </View>
      ))}
    </View>
  );
}
