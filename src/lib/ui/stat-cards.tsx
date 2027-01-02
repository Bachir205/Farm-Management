import { useWindowDimensions, View } from "react-native";

import { AppText } from "./app-text";
import { roomForWords } from "./room-for-words";

export type StatCard = {
  value: string;
  label: string;
};

export type StatCardsProps = {
  // Three of them fill a line.
  stats: readonly StatCard[];
  testID?: string;
};

// The two sides of the page (px-5), the space between two cards (gap-2.5), and the edges of a card (px-3.5 and its lines).
const sides = 40;
const gap = 10;
const edges = 30;
// The size of a label: text-caption.
const labelSize = 13;

// Key numbers with a short label each, side by side. They are as wide as each other while no word
// of a label has to be broken for it. Else each has the room its words need, and what no longer
// fits on the line goes under it.
export function StatCards({ stats, testID }: StatCardsProps) {
  const { width, fontScale } = useWindowDimensions();
  const line = width - sides;
  const rooms = stats.map(({ label }) => Math.min(roomForWords(label, labelSize) * fontScale + edges, line));
  const isEven = Math.max(...rooms) * stats.length + gap * (stats.length - 1) <= line;

  return (
    <View className="flex-row flex-wrap gap-2.5" testID={testID}>
      {stats.map(({ value, label }, place) => (
        // A card fills its cell along a row. Down a column it would have no height on a phone, though a browser gives it one.
        <View key={label} className="grow flex-row" style={{ flexBasis: isEven ? 0 : rooms[place] }}>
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
