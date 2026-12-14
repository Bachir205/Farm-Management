import { View } from "react-native";

import colors from "@/lib/theme/colors.json";

import { Icon } from "./icon";
import type { IconName } from "./icon-shapes";

export type ThumbProps = {
  // Shown until the thing has a picture of its own.
  icon: IconName;
};

// The square at the start of a row that stands for one animal: larger than a
// round badge, because it will hold the animal's photo.
export function Thumb({ icon }: ThumbProps) {
  return (
    <View className="h-[52px] w-[52px] items-center justify-center rounded-[14px] bg-primary-soft">
      <Icon name={icon} color={colors.primary} />
    </View>
  );
}
