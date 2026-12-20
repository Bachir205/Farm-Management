import { Pressable, Text, View } from "react-native";

import colors from "@/lib/theme/colors.json";

import { Icon } from "./icon";
import type { IconName } from "./icon-shapes";

export type Segment<Value extends string> = {
  value: Value;
  label: string;
  icon?: IconName;
  // Small second line, for example "Soon" on a species that is not available yet.
  caption?: string;
  disabled?: boolean;
};

export type SegmentedControlProps<Value extends string> = {
  segments: Segment<Value>[];
  value: Value;
  onChange: (value: Value) => void;
  accessibilityLabel: string;
  // Four long choices (care types) still need legible, separate labels.
  twoColumns?: boolean;
};

// One choice among a few: the species switcher, ewe or ram, sign in or create an account.
export function SegmentedControl<Value extends string>({ segments, value, onChange, accessibilityLabel, twoColumns = false }: SegmentedControlProps<Value>) {
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      className={`flex-row gap-1 rounded-2xl bg-neutral-soft p-1 ${twoColumns ? "flex-wrap" : ""}`}>
      {segments.map((segment) => {
        const selected = segment.value === value;
        return (
          <Pressable
            key={segment.value}
            accessibilityRole="tab"
            aria-selected={selected}
            aria-disabled={segment.disabled}
            disabled={segment.disabled}
            onPress={() => onChange(segment.value)}
            // Every segment carries a shadow class from its first render, "none" when it
            // is not selected. On a phone, a class that brings a shadow later forces the
            // segment to be rebuilt, and in development that shows an error screen.
            className={`min-h-11 ${twoColumns ? "basis-[46%] grow" : "flex-1"} flex-row items-center justify-center gap-1.5 rounded-xl ${selected ? "bg-card shadow-sm" : "shadow-none"}`}>
            {segment.icon ? <Icon name={segment.icon} size={20} color={selected ? colors.ink : colors["ink-2"]} /> : null}
            <View className={twoColumns ? "shrink px-1" : undefined}>
              <Text
                className={`font-semibold text-body ${twoColumns ? "text-center" : ""} ${selected ? "text-ink" : "text-ink-2"}`}
                numberOfLines={twoColumns ? undefined : 1}>
                {segment.label}
              </Text>
              {segment.caption ? <Text className="font-semibold text-[11px] leading-[13px] text-ink-2">{segment.caption}</Text> : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}
