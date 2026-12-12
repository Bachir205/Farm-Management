import { Pressable, Text, View } from "react-native";

export type TabItem<Value extends string> = {
  value: Value;
  label: string;
};

export type TabsProps<Value extends string> = {
  tabs: TabItem<Value>[];
  value: Value;
  onChange: (value: Value) => void;
};

// Sections inside a screen. The selected one has a bar under it, not only another colour.
export function Tabs<Value extends string>({ tabs, value, onChange }: TabsProps<Value>) {
  return (
    <View accessibilityRole="tablist" className="flex-row gap-5 border-b border-line">
      {tabs.map((tab) => {
        const selected = tab.value === value;
        return (
          <Pressable
            key={tab.value}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => onChange(tab.value)}
            className="min-h-11 justify-center">
            <Text className={`font-semibold text-body ${selected ? "text-primary" : "text-ink-2"}`}>{tab.label}</Text>
            {selected ? <View className="absolute -bottom-px left-0 right-0 h-[3px] rounded-t-sm bg-primary" /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}
