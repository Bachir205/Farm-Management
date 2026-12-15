import { useState } from "react";
import { View, Image } from "react-native";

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
  photoUri?: string | null;
};

// The square that stands for one animal, at the start of its row and at the
// head of its profile: larger than a round badge, because it will hold the
// animal's photo.
export function Thumb({ icon, size = "row", photoUri }: ThumbProps) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <View className={`overflow-hidden items-center justify-center bg-primary-soft ${sizes[size].box}`}>
      {photoUri && failed !== photoUri ? (
        <Image source={{ uri: photoUri }} style={{ width: "100%", height: "100%" }} resizeMode="cover" onError={() => setFailed(photoUri)} />
      ) : (
        <Icon name={icon} size={sizes[size].icon} color={colors.primary} />
      )}
    </View>
  );
}
