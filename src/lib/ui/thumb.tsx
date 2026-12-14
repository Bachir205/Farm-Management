import { View } from "react-native";

import colors from "@/lib/theme/colors.json";

import { Icon } from "./icon";
import type { IconName } from "./icon-shapes";

const sizes = {
  // At the start of a row of a list.
  row: { box: "h-[52px] w-[52px] rounded-[14px]", icon: 24 },
  // At the head of a profile.
  large: { box: "h-24 w-24 rounded-[20px]", icon: 40 },
} as const;

export type ThumbProps = {
  // Shown until the thing has a picture of its own.
  icon: IconName;
  size?: keyof typeof sizes;
};

// The square that stands for one animal, at the start of its row and at the
// head of its profile: larger than a round badge, because it will hold the
// animal's photo.
export function Thumb({ icon, size = "row" }: ThumbProps) {
  return (
    <View className={`items-center justify-center bg-primary-soft ${sizes[size].box}`}>
      <Icon name={icon} size={sizes[size].icon} color={colors.primary} />
    </View>
  );
}
