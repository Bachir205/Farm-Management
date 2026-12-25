import { TabTrigger, type TabTriggerSlotProps } from "expo-router/ui";
import { useState, type ComponentRef, type ReactNode, type Ref } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, Text, View } from "react-native";

import { useToDoCount } from "@/features/tasks/use-tasks";
import { dayOf } from "@/lib/calendar-date";
import { useCalendarRefresh } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { Icon, useNavigationBarInset, type IconName } from "@/lib/ui";

type TabButtonProps = Omit<TabTriggerSlotProps, "ref"> & {
  // TabTrigger hands its ref and press handlers to this button.
  ref?: Ref<ComponentRef<typeof Pressable>>;
  icon: IconName;
  label: string;
  // A number on the icon, for example the tasks that are late or due today: a
  // component of its own, so that the bar is not drawn again each time it counts.
  badge?: ReactNode;
};

// The number on the icon of a tab. Nothing while it is zero.
function TabCount({ count }: { count: number }) {
  if (count <= 0) {
    return null;
  }
  return (
    <View className="absolute -top-1 right-0.5 h-[18px] min-w-[18px] items-center justify-center rounded-full bg-warn px-[5px]">
      <Text className="font-bold text-[11px] leading-[14px] text-on-primary">{count}</Text>
    </View>
  );
}

// This badge remains mounted, even when the board is not the current tab.
function TasksCount() {
  const [today, setToday] = useState(() => dayOf(new Date()));
  useCalendarRefresh(() => setToday(dayOf(new Date())));
  const toDo = useToDoCount(today);
  return <TabCount count={toDo} />;
}

// One tab. The selected tab has a filled shape behind its icon and a bold
// label, so it does not rely on colour alone. The four tabs share the width of
// the phone, so that none leaves the screen when the letters are large; and the
// labels grow no further than their place in the bar.
// TabTrigger also hands over its own row layout in `style`. It is left out:
// this button stacks its icon above its label. The label comes first in the
// order of the elements, and the column is reversed to draw the icon above
// it: what reads the tab (a screen reader, a check) then meets its name
// before the number on its icon.
function TabButton({ icon, label, badge, isFocused = false, ref, style, ...pressableProps }: TabButtonProps) {
  return (
    <Pressable
      ref={ref}
      {...pressableProps}
      accessibilityRole="tab"
      aria-selected={isFocused}
      className="h-[52px] flex-1 flex-col-reverse items-center justify-center gap-0.5">
      <Text className={`text-tab ${isFocused ? "font-bold text-primary" : "font-medium text-ink-2"}`} numberOfLines={1} maxFontSizeMultiplier={1.4}>
        {label}
      </Text>
      <View className="h-[30px] w-[54px] items-center justify-center">
        {/* The filled shape is its own element, added when the tab is selected. On Android,
            a background that arrives later on an element that had none loses its round corners. */}
        {isFocused ? <View className="absolute inset-0 rounded-full bg-primary-soft" /> : null}
        {/* The icon has an element of its own: a browser paints the filled shape over a bare drawing. */}
        <View>
          <Icon name={icon} color={isFocused ? colors.primary : colors["ink-2"]} />
        </View>
        {badge}
      </View>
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
      <View className="h-[60px] flex-row items-center px-2" style={{ marginBottom: navigationBar }}>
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
          <TabButton icon="tasks" label={t("tasks")} badge={<TasksCount />} />
        </TabTrigger>
        <TabTrigger name="farm" asChild>
          <TabButton icon="grid" label={t("farm")} />
        </TabTrigger>
      </View>
    </View>
  );
}
