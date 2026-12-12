import { View } from "react-native";

import { Icon } from "./icon";
import type { IconName } from "./icon-shapes";
import { toneStyles, type Tone } from "./tones";

export type BadgeProps = {
  tone: Tone;
  icon: IconName;
};

// Round icon badge at the start of a row.
export function Badge({ tone, icon }: BadgeProps) {
  const style = toneStyles[tone];

  return (
    <View className={`h-10 w-10 items-center justify-center rounded-full ${style.fill}`}>
      <Icon name={icon} color={style.iconColor} />
    </View>
  );
}
