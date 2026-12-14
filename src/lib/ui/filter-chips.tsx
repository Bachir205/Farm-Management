import { Pressable, ScrollView, Text } from "react-native";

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

// One choice among the groups of a list: all, ewes, rams, lambs. The row sits
// in a page with the usual 20 px on each side and runs past it to the edges of
// the screen: when the phone is too narrow for every chip, the last one is cut
// by the edge, which says that the row scrolls sideways.
export function FilterChips<Value extends string>({ filters, value, onChange, accessibilityLabel }: FilterChipsProps<Value>) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      // A press on a chip counts even while the keyboard of a search field is open.
      keyboardShouldPersistTaps="handled"
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      className="-mx-5 grow-0"
      contentContainerClassName="gap-2 px-5">
      {filters.map((filter) => {
        const selected = filter.value === value;
        return (
          <Pressable
            key={filter.value}
            accessibilityRole="tab"
            aria-selected={selected}
            onPress={() => onChange(filter.value)}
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
  );
}
