import { View } from "react-native";

import { AppText, IconButton } from "@/lib/ui";

type PeriodSwitcherProps = {
  // The month or the year that is shown.
  title: string;
  previousLabel: string;
  nextLabel: string;
  // Without one the arrow is dimmed: there is nothing on that side.
  onPrevious?: () => void;
  onNext?: () => void;
};

// The month or the year the amounts are of, between two arrows.
export function PeriodSwitcher({ title, previousLabel, nextLabel, onPrevious, onNext }: PeriodSwitcherProps) {
  return (
    <View className="-mx-2 flex-row items-center justify-between gap-1">
      <IconButton icon="chevron-left" accessibilityLabel={previousLabel} disabled={!onPrevious} onPress={onPrevious} />
      <AppText variant="heading" accessibilityRole="header" className="flex-1 text-center">
        {title}
      </AppText>
      <IconButton icon="chevron-right" accessibilityLabel={nextLabel} disabled={!onNext} onPress={onNext} />
    </View>
  );
}
