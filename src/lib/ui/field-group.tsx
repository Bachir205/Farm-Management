import { useRef, type ComponentRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import colors from "@/lib/theme/colors.json";

import { AppText } from "./app-text";
import { useMessageInView } from "./form-scroll-view";
import { Icon } from "./icon";

export type FieldGroupProps = {
  label: string;
  // Shows "optional" beside the label.
  optional?: boolean;
  hint?: string;
  // What is wrong with the value. It takes the place of the hint.
  error?: string;
  children: ReactNode;
};

// The label above and the message below, like a TextField has them, around a
// control that is not one: a choice between two, a date typed in three parts.
export function FieldGroup({ label, optional = false, hint, error, children }: FieldGroupProps) {
  const { t } = useTranslation();
  const wholeGroup = useRef<ComponentRef<typeof View>>(null);
  useMessageInView(wholeGroup, Boolean(error));

  return (
    <View ref={wholeGroup} className="gap-1.5">
      <View className="flex-row flex-wrap items-baseline gap-x-1.5">
        <AppText variant="field">{label}</AppText>
        {optional ? (
          <AppText variant="caption" color="muted">
            {t("optional")}
          </AppText>
        ) : null}
      </View>
      {children}
      {error ? (
        // An icon with the text: the red alone would not say "error" to everyone.
        <View accessibilityRole="alert" className="flex-row gap-1.5">
          <View className="pt-0.5">
            <Icon name="alert" size={16} color={colors.danger} />
          </View>
          <AppText variant="description" color="danger" className="flex-1">
            {error}
          </AppText>
        </View>
      ) : hint ? (
        <AppText variant="description" color="muted">
          {hint}
        </AppText>
      ) : null}
    </View>
  );
}
