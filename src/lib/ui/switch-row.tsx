import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { AppText } from "./app-text";

export type SwitchRowProps = {
  title: string;
  // What it does, or what is chosen of it: "3 days before".
  description?: string;
  // Usually a Badge.
  leading?: ReactNode;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  testID?: string;
};

// Yes or no, for a choice that counts at once, without a button to save it. The whole
// line is what gets pressed. It stands in a Card, one under the other.
export function SwitchRow({ title, description, leading, value, onChange, disabled = false, testID }: SwitchRowProps) {
  return (
    <Pressable
      accessibilityRole="switch"
      aria-checked={value}
      aria-disabled={disabled}
      accessibilityLabel={description ? `${title}. ${description}` : title}
      disabled={disabled}
      onPress={() => onChange(!value)}
      className={`min-h-12 flex-row items-center gap-3 py-1 active:opacity-70 ${disabled ? "opacity-50" : ""}`}
      testID={testID}>
      {leading}
      <View className="flex-1">
        <AppText variant="strong">{title}</AppText>
        {description ? (
          <AppText variant="description" color="muted">
            {description}
          </AppText>
        ) : null}
      </View>
      {/* On or off is said by the side of the knob and by the fill, not by the colour alone. */}
      <View
        className={`h-[30px] w-[50px] justify-center rounded-full border-2 px-[3px] ${value ? "items-end border-primary bg-primary" : "items-start border-line-strong bg-card"}`}>
        <View className={`h-5 w-5 rounded-full ${value ? "bg-on-primary" : "bg-line-strong"}`} />
      </View>
    </Pressable>
  );
}
