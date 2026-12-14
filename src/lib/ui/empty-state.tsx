import type { ReactNode } from "react";
import { View } from "react-native";

import colors from "@/lib/theme/colors.json";

import { AppText } from "./app-text";
import { Icon } from "./icon";
import type { IconName } from "./icon-shapes";

export type EmptyStateProps = {
  // Without one the block is short and starts with its words: for a search that
  // found nothing, where the keyboard leaves little room under the field.
  icon?: IconName;
  title: string;
  text?: string;
  // Buttons that let the user fill the empty place.
  children?: ReactNode;
};

// What a list or a screen shows when it has nothing yet.
export function EmptyState({ icon, title, text, children }: EmptyStateProps) {
  return (
    <View className={`items-center gap-2.5 px-9 pb-2 ${icon ? "pt-7" : "pt-2"}`}>
      {icon ? (
        <View className="h-24 w-24 items-center justify-center rounded-full bg-primary-soft">
          <Icon name={icon} size={40} color={colors.primary} />
        </View>
      ) : null}
      <AppText variant="subtitle" className="text-center">
        {title}
      </AppText>
      {text ? (
        <AppText variant="description" color="muted" className="text-center">
          {text}
        </AppText>
      ) : null}
      {children ? <View className="mt-1 gap-2.5 self-stretch">{children}</View> : null}
    </View>
  );
}
