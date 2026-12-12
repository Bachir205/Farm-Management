import { Pressable, Text, View } from "react-native";

import { Icon } from "./icon";
import type { IconName } from "./icon-shapes";
import { toneStyles, type Tone } from "./tones";

export type BannerProps = {
  tone: Exclude<Tone, "ok">;
  icon: IconName;
  // Optional first line in bold.
  title?: string;
  text: string;
  // With onPress the banner is a button and shows an arrow.
  onPress?: () => void;
};

// Message across the screen: offline, sending, a refused change, a withdrawal period.
export function Banner({ tone, icon, title, text, onPress }: BannerProps) {
  const style = toneStyles[tone];
  const containerClasses = `flex-row items-center gap-2.5 rounded-xl px-3 py-2.5 ${style.fill}`;
  const content = (
    <>
      <Icon name={icon} color={style.iconColor} />
      <View className="flex-1">
        {title ? <Text className={`font-bold text-description ${style.text}`}>{title}</Text> : null}
        <Text className={`font-medium text-description ${style.text}`}>{text}</Text>
      </View>
      {onPress ? <Icon name="chevron-right" size={20} color={style.iconColor} /> : null}
    </>
  );

  if (!onPress) {
    return (
      <View accessibilityRole="alert" className={containerClasses}>
        {content}
      </View>
    );
  }
  return (
    <Pressable accessibilityRole="button" onPress={onPress} className={`${containerClasses} active:opacity-80`}>
      {content}
    </Pressable>
  );
}
