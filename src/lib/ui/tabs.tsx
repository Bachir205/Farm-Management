import { Pressable, Text, View } from "react-native";

import { SidewaysRow, usePlaceInRow } from "./sideways-row";

export type TabItem<Value extends string> = {
  value: Value;
  label: string;
  // For a section that is not built yet: a small second line ("Soon"). The tab
  // is then dimmed and cannot be chosen.
  soon?: string;
};

export type TabsProps<Value extends string> = {
  tabs: TabItem<Value>[];
  value: Value;
  onChange: (value: Value) => void;
  accessibilityLabel: string;
};

// Sections inside a screen. The selected one has a bar under it, not only
// another colour. The row sits in a page with the usual 20 px on each side and
// its line runs to the edges of the screen. With large text, or in a longer
// language, a phone is too narrow for every tab: the row then scrolls
// sideways, with an arrow at its edge, and keeps the selected tab in view.
export function Tabs<Value extends string>({ tabs, value, onChange, accessibilityLabel }: TabsProps<Value>) {
  const twoLines = tabs.some((tab) => tab.soon !== undefined);

  return (
    <SidewaysRow
      chosen={value}
      accessibilityLabel={accessibilityLabel}
      // As wide as the screen at least, so that the line under the tabs is whole.
      contentContainerClassName="grow gap-5 border-b border-line px-5"
      arrowTestID="more-tabs">
      {tabs.map((tab) => (
        <Tab key={tab.value} tab={tab} selected={tab.value === value} twoLines={twoLines} onPress={() => onChange(tab.value)} />
      ))}
    </SidewaysRow>
  );
}

type TabProps = {
  tab: TabItem<string>;
  selected: boolean;
  // Another tab of the row has a second line: this one keeps the room of one, so that the names stay on one line.
  twoLines: boolean;
  onPress: () => void;
};

function Tab({ tab, selected, twoLines, onPress }: TabProps) {
  const onLayout = usePlaceInRow(tab.value);
  const notBuilt = tab.soon !== undefined;

  return (
    <Pressable
      accessibilityRole="tab"
      // Its name, and "Soon" when it has it: not the empty second line that keeps the names on one line.
      accessibilityLabel={tab.soon ? `${tab.label}, ${tab.soon}` : tab.label}
      aria-selected={selected}
      aria-disabled={notBuilt}
      disabled={notBuilt}
      onPress={onPress}
      onLayout={onLayout}
      className={`min-h-11 justify-center ${notBuilt ? "opacity-50" : ""}`}>
      <Text className={`font-semibold text-body ${selected ? "text-primary" : "text-ink-2"}`}>{tab.label}</Text>
      {twoLines ? <Text className="font-semibold text-[11px] leading-[13px] text-ink-2">{tab.soon ?? "\u00a0"}</Text> : null}
      {selected ? <View className="absolute -bottom-px left-0 right-0 h-[3px] rounded-t-sm bg-primary" /> : null}
    </Pressable>
  );
}
