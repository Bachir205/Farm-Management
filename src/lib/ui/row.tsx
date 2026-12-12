import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { AppText } from "./app-text";

export type RowProps = {
  title: string;
  description?: string;
  // Usually a Badge or a thumbnail.
  leading?: ReactNode;
  // Usually a Chip, a value or an arrow.
  trailing?: ReactNode;
  compact?: boolean;
  // A finished step: the title is greyed and struck through.
  done?: boolean;
  onPress?: () => void;
};

// A list entry in its own card: what it is on the left, its status on the right.
export function Row({ title, description, leading, trailing, compact = false, done = false, onPress }: RowProps) {
  const containerClasses = `flex-row items-center gap-3 rounded-2xl border border-line bg-card px-3 ${
    compact ? "min-h-14 py-[7px]" : "min-h-16 py-2.5"
  }`;
  const content = (
    <>
      {leading}
      <View className="flex-1">
        <AppText variant="strong" color={done ? "muted" : "ink"} className={done ? "line-through" : ""}>
          {title}
        </AppText>
        {description ? (
          <AppText variant="description" color="muted">
            {description}
          </AppText>
        ) : null}
      </View>
      {trailing}
    </>
  );

  if (!onPress) {
    return <View className={containerClasses}>{content}</View>;
  }
  return (
    <Pressable accessibilityRole="button" onPress={onPress} className={`${containerClasses} active:opacity-80`}>
      {content}
    </Pressable>
  );
}
