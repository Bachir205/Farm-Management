import { TabTrigger, type TabTriggerSlotProps } from "expo-router/ui";
import type { ComponentRef, Ref } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, Text, View } from "react-native";

import colors from "@/lib/theme/colors.json";
import { Icon, useNavigationBarInset, type IconName } from "@/lib/ui";

type TabButtonProps = Omit<TabTriggerSlotProps, "ref"> & {
  // TabTrigger hands its ref and press handlers to this button.
  ref?: Ref<ComponentRef<typeof Pressable>>;
  icon: IconName;
  label: string;
  // Number shown on the icon, for example the tasks that are late or due today.
  count?: number;
};

// One tab. The selected tab has a filled shape behind its icon and a bold
// label, so it does not rely on colour alone.
// TabTrigger also hands over its own row layout in `style`. It is left out:
// this button stacks its icon above its label.
function TabButton({ icon, label, count = 0, isFocused = false, ref, style, ...pressableProps }: TabButtonProps) {
  return (
    <Pressable
      ref={ref}
      {...pressableProps}
      accessibilityRole="tab"
      aria-selected={isFocused}
      className="h-[52px] min-w-16 flex-col items-center justify-center gap-0.5">
      <View className="h-[30px] w-[54px] items-center justify-center">
        {/* The filled shape is its own element, added when the tab is selected. On Android,
            a background that arrives later on an element that had none loses its round corners. */}
        {isFocused ? <View className="absolute inset-0 rounded-full bg-primary-soft" /> : null}
        {/* The icon has an element of its own: a browser paints the filled shape over a bare drawing. */}
        <View>
          <Icon name={icon} color={isFocused ? colors.primary : colors["ink-2"]} />
        </View>
        {count > 0 ? (
          <View className="absolute -top-1 right-0.5 h-[18px] min-w-[18px] items-center justify-center rounded-full bg-warn px-[5px]">
            <Text className="font-bold text-[11px] leading-[14px] text-on-primary">{count}</Text>
          </View>
        ) : null}
      </View>
      <Text className={`text-tab ${isFocused ? "font-bold text-primary" : "font-medium text-ink-2"}`} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

// Bottom navigation: Home, Animals, the + button, Tasks, Farm.
export function TabBar({ onQuickAdd }: { onQuickAdd: () => void }) {
  const { t } = useTranslation("tabs");
  // The bar stays where it is when the keyboard opens, and the keyboard covers it.
  const navigationBar = useNavigationBarInset();

  return (
    // The 12 px above the white bar are see-through. They belong to the bar so
    // that the raised + button can be pressed over its whole surface.
    <View className="pt-3">
      <View className="absolute bottom-0 left-0 right-0 top-3 border-t border-line bg-card" />
      <View className="h-[60px] flex-row items-center justify-around px-2" style={{ marginBottom: navigationBar }}>
        <TabTrigger name="home" asChild>
          <TabButton icon="home" label={t("home")} />
        </TabTrigger>
        <TabTrigger name="animals" asChild>
          <TabButton icon="sheep" label={t("animals")} />
        </TabTrigger>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("quickAdd")}
          onPress={onQuickAdd}
          className="h-[54px] w-[54px] -translate-y-3 items-center justify-center rounded-full bg-primary shadow-md active:opacity-90">
          <Icon name="plus" color={colors["on-primary"]} />
        </Pressable>
        <TabTrigger name="tasks" asChild>
          <TabButton icon="tasks" label={t("tasks")} />
        </TabTrigger>
        <TabTrigger name="farm" asChild>
          <TabButton icon="grid" label={t("farm")} />
        </TabTrigger>
      </View>
    </View>
  );
}
