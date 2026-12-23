import { createContext, useCallback, useContext, useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { Pressable, ScrollView, View, type LayoutChangeEvent } from "react-native";

import colors from "@/lib/theme/colors.json";

import { Icon } from "./icon";

// The margin of the page on each side of the row, and the width of the arrow
// that stands at its right edge while a part of the row is hidden past it.
const pageMargin = 20;
const arrowWidth = 40;

// Tells the row where a choice is, each time that choice is laid out.
type Placed = (value: string, event: LayoutChangeEvent) => void;

const RowPlaces = createContext<Placed | null>(null);

// For a choice of the row, which is a component of its own: gives the onLayout
// that tells the row where it is.
export function usePlaceInRow(value: string) {
  const placed = useContext(RowPlaces);
  return (event: LayoutChangeEvent) => placed?.(value, event);
}

type SidewaysRowProps = {
  // The value of the choice that is made: the row keeps it in view.
  chosen: string;
  accessibilityLabel: string;
  // The space between the choices and around them. The row runs to the edges
  // of the screen: keep the 20 px of the page on each side ("px-5").
  contentContainerClassName: string;
  // For a row beside a search field: a press on a choice counts while the keyboard is open.
  keyboardShouldPersistTaps?: "handled";
  // The name of the arrow, for a scenario that looks for it.
  arrowTestID: string;
  // The choices, each with the onLayout of `usePlaceInRow`.
  children: ReactNode;
};

// A row of choices that scrolls sideways when a phone is too narrow for it:
// the groups of a list, the tabs of a screen. It sits in a page with the usual
// 20 px on each side and runs past it to the edges of the screen. While
// choices are hidden past the right edge, an arrow stands there and a press on
// it shows them: the edge may fall between two choices, where nothing would
// show that others follow. The chosen one is brought whole into view: a choice
// that is made must be seen to be. It belongs straight in the page: in a card,
// or in a box that already runs to the edges, it would start outside of them.
export function SidewaysRow({ chosen, accessibilityLabel, contentContainerClassName, keyboardShouldPersistTaps, arrowTestID, children }: SidewaysRowProps) {
  const row = useRef<ComponentRef<typeof ScrollView>>(null);
  // Where each choice is in the row, how wide the row is on the screen and with all its choices, and from where it is shown.
  const places = useRef(new Map<string, { start: number; end: number }>());
  const shown = useRef({ width: 0, content: 0, from: 0 });
  // True while choices are hidden past the right edge.
  const [more, setMore] = useState(false);

  // The row ends with the margin of the page: what is hidden is what lies beyond it.
  const lookForMore = useCallback(() => {
    const { width, content, from } = shown.current;
    setMore(width > 0 && content - (from + width) > pageMargin);
  }, []);

  const reveal = useCallback((value: string) => {
    const place = places.current.get(value);
    const { width, content, from } = shown.current;
    if (!place || width === 0) {
      return;
    }
    // Never past the end of the row: not every phone stops there by itself.
    const farthest = Math.max(0, content - width);
    if (place.start - pageMargin < from) {
      row.current?.scrollTo({ x: Math.max(0, place.start - pageMargin), animated: true });
    } else if (place.end + arrowWidth > from + width) {
      // Clear of the arrow, which is there when other choices follow this one.
      row.current?.scrollTo({ x: Math.min(farthest, place.end + arrowWidth - width), animated: true });
    }
  }, []);

  useEffect(() => {
    reveal(chosen);
  }, [reveal, chosen]);

  // A choice grows with its words: where it is in the row is noted each time it is laid out.
  const placed: Placed = (value, event) => {
    const { x, width } = event.nativeEvent.layout;
    places.current.set(value, { start: x, end: x + width });
    if (value === chosen) {
      reveal(value);
    }
  };

  return (
    <View className="-mx-5">
      <ScrollView
        ref={row}
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps={keyboardShouldPersistTaps}
        accessibilityRole="tablist"
        accessibilityLabel={accessibilityLabel}
        className="grow-0"
        contentContainerClassName={contentContainerClassName}
        scrollEventThrottle={32}
        onScroll={(event) => {
          shown.current.from = event.nativeEvent.contentOffset.x;
          lookForMore();
        }}
        onLayout={(event) => {
          shown.current.width = event.nativeEvent.layout.width;
          lookForMore();
          reveal(chosen);
        }}
        onContentSizeChange={(width) => {
          shown.current.content = width;
          lookForMore();
        }}>
        <RowPlaces value={placed}>{children}</RowPlaces>
      </ScrollView>
      {more ? (
        // For the eye and the thumb only: a screen reader goes from choice to choice, and the row follows it.
        <Pressable
          testID={arrowTestID}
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
