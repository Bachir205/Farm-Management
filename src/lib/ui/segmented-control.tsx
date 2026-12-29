import { Pressable, Text, useWindowDimensions, View } from "react-native";

import colors from "@/lib/theme/colors.json";

import { GlidingPill, usePillPlaces } from "./gliding-pill";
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

// On a phone narrower than this, or with letters larger for its width, the words of three segments need the room of their icons.
const narrowest = 340;

// The white shape behind the chosen segment.
const pillClasses = "rounded-xl bg-card shadow-sm";

// One choice among a few: the species switcher, ewe or ram, sign in or create
// an account. Words that do not fit in their segment go on to a second line.
// The white shape slides to the segment that is chosen.
export function SegmentedControl<Value extends string>({ segments, value, onChange, accessibilityLabel, twoColumns = false }: SegmentedControlProps<Value>) {
  const { width, fontScale } = useWindowDimensions();
  const hasIcons = width / fontScale >= narrowest;
  // Down a longer list of choices the icons and the words line up, so that the eye finds its way.
  const linesUp = twoColumns && segments.length > 4;
  const { places, noteLayout } = usePillPlaces<Value>();
  const place = places[value];

  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      className={`flex-row gap-1 rounded-2xl bg-neutral-soft p-1 ${twoColumns ? "flex-wrap" : ""}`}>
      {place ? (
        <GlidingPill at={value} place={place}>
          <View className={`flex-1 ${pillClasses}`} />
        </GlidingPill>
      ) : null}
      {segments.map((segment) => {
        const selected = segment.value === value;
        const icon = hasIcons ? segment.icon : undefined;
        return (
          <Pressable
            key={segment.value}
            accessibilityRole="tab"
            aria-selected={selected}
            aria-disabled={segment.disabled}
            disabled={segment.disabled}
            onPress={() => onChange(segment.value)}
            onLayout={noteLayout(segment.value)}
            className={`min-h-11 ${twoColumns ? "basis-[46%] grow" : "flex-1"} flex-row items-center gap-1.5 ${linesUp ? "justify-start py-1.5 pl-2 pr-1" : "justify-center"}`}>
            {/* Until the phone has said where the segments are, the shape is in the chosen one. It is an element
                of its own, added and removed: on a phone, a class that brings a shadow to a view that was there
                without it forces that view to be rebuilt, and in development that shows an error screen. */}
            {selected && !place ? <View className={`absolute inset-0 ${pillClasses}`} /> : null}
            {icon ? (
              <View className="shrink-0">
                <Icon name={icon} size={20} color={selected ? colors.ink : colors["ink-2"]} />
              </View>
            ) : null}
            <View className={`shrink ${linesUp ? "" : twoColumns ? "px-1" : "px-0.5"} ${icon || linesUp ? "" : "items-center"}`}>
              <Text className={`font-semibold text-body ${linesUp ? "" : "text-center"} ${selected ? "text-ink" : "text-ink-2"}`}>{segment.label}</Text>
              {segment.caption ? <Text className="font-semibold text-[11px] leading-[13px] text-ink-2">{segment.caption}</Text> : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}
