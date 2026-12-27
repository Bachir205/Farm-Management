import { View } from "react-native";

import { AppText } from "./app-text";
import { BesideWords } from "./beside-words";
import { IconButton } from "./icon-button";
import { roomForWords } from "./room-for-words";

export type StepperProps = {
  // What is counted.
  label: string;
  // The number as it is said: "3 days".
  value: string;
  // What the two buttons do, for a screen reader: "Vaccines: one day less".
  lessLabel: string;
  moreLabel: string;
  // Without one of them the number is at its end on that side.
  onLess?: () => void;
  onMore?: () => void;
};

// A small number with a button on each side, for what is a few more or a few less:
// nothing to type, and nothing that can be typed wrong. Beside its label while that has
// its room, else under it.
export function Stepper({ label, value, lessLabel, moreLabel, onLess, onMore }: StepperProps) {
  return (
    <BesideWords severalLines room={roomForWords(label, 15)} words={<AppText>{label}</AppText>}>
      <View className="flex-row items-center">
        <IconButton icon="minus-circle" accessibilityLabel={lessLabel} disabled={!onLess} onPress={onLess} />
        <AppText variant="strong" className="min-w-[86px] text-center" accessibilityLiveRegion="polite">
          {value}
        </AppText>
        <IconButton icon="plus-circle" accessibilityLabel={moreLabel} disabled={!onMore} onPress={onMore} />
      </View>
    </BesideWords>
  );
}
