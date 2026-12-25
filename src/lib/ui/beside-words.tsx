import type { ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";

export type BesideWordsProps = {
  words: ReactNode;
  // The least the words can do with, as room-for-words.ts counts it.
  room: number;
  // Words of several lines keep a quarter of the phone as well, more with large letters: a tall and narrow column is hard to read.
  severalLines?: boolean;
  // What stands beside them: a Chip, a button.
  children: ReactNode;
  // For layout only, for example "flex-1" in a row.
  className?: string;
};

// Words with something beside them, on one line while none of the words has to be
// broken for it. On a narrow phone, with large letters or in a longer language,
// what is beside them goes under them.
export function BesideWords({ words, room, severalLines = false, children, className = "" }: BesideWordsProps) {
  const { width, fontScale } = useWindowDimensions();
  // Under half of the phone, so that very long words never make this wider than its row: whatever is beside them is then under them.
  const least = Math.min(Math.max(room, severalLines ? width / 4 : 0) * fontScale, width * 0.45);

  return (
    <View className={`flex-row flex-wrap items-center gap-x-3 gap-y-1.5 ${className}`}>
      {/* A phone breaks the line by this width only when the words cannot shrink; and it would count a "min-w" in per cent from the whole row. */}
      <View className="grow" style={{ flexBasis: least }}>
        {words}
      </View>
      {children}
    </View>
  );
}
