import { Pressable, Text } from "react-native";

import { SidewaysRow, usePlaceInRow } from "./sideways-row";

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

// One choice among the groups of a list: all, ewes, rams, lambs. When the phone
// is too narrow for every chip the row scrolls sideways, with an arrow at its
// edge, and the chosen chip is brought whole into view (see SidewaysRow).
export function FilterChips<Value extends string>({ filters, value, onChange, accessibilityLabel }: FilterChipsProps<Value>) {
  return (
    <SidewaysRow
      chosen={value}
      accessibilityLabel={accessibilityLabel}
      contentContainerClassName="gap-2 px-5"
      // A press on a chip counts even while the keyboard of a search field is open.
      keyboardShouldPersistTaps="handled"
      arrowTestID="more-chips">
      {filters.map((filter) => (
        <Chip key={filter.value} filter={filter} selected={filter.value === value} onPress={() => onChange(filter.value)} />
      ))}
    </SidewaysRow>
  );
}

function Chip({ filter, selected, onPress }: { filter: FilterChip<string>; selected: boolean; onPress: () => void }) {
  const onLayout = usePlaceInRow(filter.value);

  return (
    <Pressable
      accessibilityRole="tab"
      aria-selected={selected}
      onPress={onPress}
      onLayout={onLayout}
      // A chip always has a fill, so its colour can change after the first render (see the kit notes).
      className={`min-h-11 flex-row items-center gap-1.5 rounded-full px-3.5 active:opacity-80 ${selected ? "bg-primary" : "bg-neutral-soft"}`}>
      <Text className={`font-semibold text-description ${selected ? "text-on-primary" : "text-ink"}`}>{filter.label}</Text>
      {filter.count === undefined ? null : (
        <Text className={`font-medium text-description ${selected ? "text-on-primary" : "text-ink-2"}`}>{filter.count}</Text>
      )}
    </Pressable>
  );
}
