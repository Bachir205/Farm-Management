import { Pressable, Text, useWindowDimensions, View } from "react-native";

import colors from "@/lib/theme/colors.json";

import { GlidingPill, usePillPlaces } from "./gliding-pill";
import { Icon } from "./icon";
import type { IconName } from "./icon-shapes";
import { roomForLine, roomForWords } from "./room-for-words";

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

// The sides of the page and of the control (px-5 and p-1), the space between two segments (gap-1), the edges of the
// words in one (px-0.5), an icon with the space after it (gap-1.5), and the size of the words: text-body.
const sides = 48;
const gap = 4;
const edges = 4;
const iconRoom = 26;
const labelSize = 15;

// The white shape behind the chosen segment.
const pillClasses = "rounded-xl bg-card shadow-sm";

// One choice among a few: the species switcher, ewe or ram, sign in or create
// an account. The segments are as wide as each other while no word has to be broken for it: else each
// has the room of its own words. Words that do not fit go on to a second line.
// The white shape slides to the segment that is chosen.
export function SegmentedControl<Value extends string>({ segments, value, onChange, accessibilityLabel, twoColumns = false }: SegmentedControlProps<Value>) {
  const { width, fontScale } = useWindowDimensions();
  const hasIcons = width / fontScale >= narrowest;
  // Down a longer list of choices the icons and the words line up, so that the eye finds its way.
  const linesUp = twoColumns && segments.length > 4;
  const { places, noteLayout } = usePillPlaces<Value>();
  const place = places[value];
  const line = width - sides - gap * (segments.length - 1);
  const roomsBy = (roomFor: typeof roomForWords) =>
    segments.map(({ label, icon }) => roomFor(label, labelSize) * fontScale + edges + (icon && hasIcons ? iconRoom : 0));
  const [ofWords, ofLines] = [roomsBy(roomForWords), roomsBy(roomForLine)];
  const isEven = Math.max(...ofWords) * segments.length <= line;
  const rooms = ofLines.reduce((sum, room) => sum + room, 0) <= line ? ofLines : ofWords;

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
      {segments.map((segment, index) => {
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
            style={twoColumns || isEven ? undefined : { flexBasis: rooms[index] }}
            className={`min-h-11 ${twoColumns ? "basis-[46%] grow" : isEven ? "flex-1" : "grow shrink"} flex-row items-center gap-1.5 ${linesUp ? "justify-start py-1.5 pl-2 pr-1" : "justify-center"}`}>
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
