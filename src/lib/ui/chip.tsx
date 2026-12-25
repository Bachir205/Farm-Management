import { Text, View } from "react-native";

import { Icon } from "./icon";
import type { IconName } from "./icon-shapes";
import { toneStyles, type Tone } from "./tones";

export type ChipProps = {
  tone: Tone;
  icon: IconName;
  label: string;
};

// Status chip: icon and label on a soft fill. A label longer than its place is
// wide goes on to the next line, and is never cut.
export function Chip({ tone, icon, label }: ChipProps) {
  const style = toneStyles[tone];

  return (
    <View className={`min-h-7 max-w-full flex-row items-center gap-1 rounded-full py-1 pl-2 pr-2.5 ${style.fill}`}>
      <Icon name={icon} size={16} color={style.iconColor} />
      <Text className={`shrink font-semibold text-label ${style.text}`}>{label}</Text>
    </View>
  );
}
