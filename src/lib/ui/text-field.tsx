import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { TextInput, View, type TextInputProps } from "react-native";

import colors from "@/lib/theme/colors.json";

import { AppText } from "./app-text";

export type TextFieldProps = Omit<TextInputProps, "style"> & {
  label: string;
  // Shows "optional" beside the label.
  optional?: boolean;
  hint?: string;
  // A button inside the field, for example an IconButton to scan a tag.
  trailing?: ReactNode;
};

// Label above, 52 px field. The border turns green and thicker while typing.
export function TextField({ label, optional = false, hint, trailing, onFocus, onBlur, ...inputProps }: TextFieldProps) {
  const { t } = useTranslation();
  const [focused, setFocused] = useState(false);

  // The thicker border takes 1 px from the padding, so the text does not move.
  const borderClasses = focused ? "border-2 border-primary pl-[13px]" : "border border-line-strong pl-3.5";
  const rightPaddingClasses = trailing ? (focused ? "pr-[5px]" : "pr-1.5") : focused ? "pr-[13px]" : "pr-3.5";

  return (
    <View className="gap-1.5">
      <View className="flex-row items-baseline gap-1.5">
        <AppText variant="field">
          {label}
        </AppText>
        {optional ? (
          <AppText variant="caption" color="muted">
            {t("optional")}
          </AppText>
        ) : null}
      </View>
      <View
        className={`min-h-[52px] flex-row items-center gap-2.5 rounded-[14px] bg-card ${borderClasses} ${rightPaddingClasses}`}>
        <TextInput
          accessibilityLabel={label}
          placeholderTextColor={colors["ink-2"]}
          className="flex-1 py-0 font-regular text-[16px] text-ink"
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          {...inputProps}
        />
        {trailing}
      </View>
      {hint ? (
        <AppText variant="description" color="muted">
          {hint}
        </AppText>
      ) : null}
    </View>
  );
}
