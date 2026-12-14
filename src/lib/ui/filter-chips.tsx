import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

import colors from "@/lib/theme/colors.json";

import { Icon } from "./icon";

export type FilterChip<Value extends string> = {
  value: Value;
  label: string;
  // How many things the choice holds, written after its name.
  count?: number;
};

export type FilterChipsProps<Value extends string> = {
  filters: FilterChip<Value>[];
  value: Value;
  onChange: (value: Value) => void;
  accessibilityLabel: string;
};

// The margin of the page on each side of the row, and the width of the arrow
// that stands at its right edge while chips are hidden past it.
const pageMargin = 20;
const arrowWidth = 40;

// One choice among the groups of a list: all, ewes, rams, lambs. The row sits
// in a page with the usual 20 px on each side and runs past it to the edges of
// the screen. When the phone is too narrow for every chip the row scrolls
// sideways, and an arrow at its right edge says so: the edge may fall between
// two chips, where nothing would show that others follow. The chosen chip is
// brought whole into view: a group that is chosen must be seen to be.
export function FilterChips<Value extends string>({ filters, value, onChange, accessibilityLabel }: FilterChipsProps<Value>) {
  const row = useRef<ComponentRef<typeof ScrollView>>(null);
  // Where each chip is in the row, how wide the row is on the screen and with all its chips, and from where it is shown.
  const places = useRef(new Map<string, { start: number; end: number }>());
  const shown = useRef({ width: 0, content: 0, from: 0 });
  // True while chips are hidden past the right edge.
  const [more, setMore] = useState(false);

  // The row ends with the margin of the page: what is hidden is what lies beyond it.
  const lookForMore = useCallback(() => {
    const { width, content, from } = shown.current;
    setMore(width > 0 && content - (from + width) > pageMargin);
  }, []);

  const reveal = useCallback((chip: string) => {
    const place = places.current.get(chip);
    const { width, content, from } = shown.current;
    if (!place || width === 0) {
      return;
    }
    // Never past the end of the row: not every phone stops there by itself.
    const farthest = Math.max(0, content - width);
    if (place.start - pageMargin < from) {
      row.current?.scrollTo({ x: Math.max(0, place.start - pageMargin), animated: true });
    } else if (place.end + arrowWidth > from + width) {
      // Clear of the arrow, which is there when other chips follow this one.
      row.current?.scrollTo({ x: Math.min(farthest, place.end + arrowWidth - width), animated: true });
    }
  }, []);

  useEffect(() => {
    reveal(value);
  }, [reveal, value]);

  return (
    <View className="-mx-5">
      <ScrollView
        ref={row}
        horizontal
        showsHorizontalScrollIndicator={false}
        // A press on a chip counts even while the keyboard of a search field is open.
        keyboardShouldPersistTaps="handled"
        accessibilityRole="tablist"
        accessibilityLabel={accessibilityLabel}
        className="grow-0"
        contentContainerClassName="gap-2 px-5"
        scrollEventThrottle={32}
        onScroll={(event) => {
          shown.current.from = event.nativeEvent.contentOffset.x;
          lookForMore();
        }}
        onLayout={(event) => {
          shown.current.width = event.nativeEvent.layout.width;
          lookForMore();
          reveal(value);
        }}
        onContentSizeChange={(width) => {
          shown.current.content = width;
          lookForMore();
        }}>
        {filters.map((filter) => {
          const selected = filter.value === value;
          return (
            <Pressable
              key={filter.value}
              accessibilityRole="tab"
              aria-selected={selected}
              onPress={() => onChange(filter.value)}
              // A chip grows with its count: where it is in the row is noted each time it is laid out.
              onLayout={(event) => {
                const { x, width } = event.nativeEvent.layout;
                places.current.set(filter.value, { start: x, end: x + width });
                if (selected) {
                  reveal(filter.value);
                }
              }}
              // A chip always has a fill, so its colour can change after the first render (see the kit notes).
              className={`min-h-11 flex-row items-center gap-1.5 rounded-full px-3.5 active:opacity-80 ${
                selected ? "bg-primary" : "bg-neutral-soft"
              }`}>
              <Text className={`font-semibold text-description ${selected ? "text-on-primary" : "text-ink"}`}>{filter.label}</Text>
              {filter.count === undefined ? null : (
                <Text className={`font-medium text-description ${selected ? "text-on-primary" : "text-ink-2"}`}>{filter.count}</Text>
              )}
            </Pressable>
          );
        })}
      </ScrollView>
      {more ? (
        // For the eye and the thumb only: a screen reader goes from chip to chip, and the row follows it.
        <Pressable
          testID="more-chips"
          accessible={false}
          importantForAccessibility="no"
          aria-hidden
          onPress={() => row.current?.scrollToEnd({ animated: true })}
          className="absolute bottom-0 right-0 top-0 w-10 items-center justify-center bg-background active:opacity-80">
          <Icon name="chevron-right" size={20} color={colors["ink-2"]} />
        </Pressable>
      ) : null}
    </View>
  );
}
