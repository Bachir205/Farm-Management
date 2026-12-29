import { TabTrigger, useTabTrigger, type TabTriggerSlotProps } from "expo-router/ui";
import { useRef, type ComponentRef, type ReactNode, type Ref } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, Text, View } from "react-native";

import { useNotices } from "@/features/notifications/notices-context";
import colors from "@/lib/theme/colors.json";
import { GlidingPill, Icon, useNavigationBarInset, usePillPlaces, type IconName, type PillPlace } from "@/lib/ui";

const tabNames = ["home", "animals", "tasks", "farm"] as const;
type TabName = (typeof tabNames)[number];

type TabButtonProps = Omit<TabTriggerSlotProps, "ref"> & {
  // TabTrigger hands its ref and press handlers to this button.
  ref?: Ref<ComponentRef<typeof Pressable>>;
  icon: IconName;
  label: string;
  // Tells the bar where the icon is in it: the filled shape behind the chosen one goes there.
  onPlace: (place: PillPlace) => void;
  // The bar draws that shape. Until it knows where to, the button does.
  drawsShape: boolean;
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

// What is late and what is for today.
function TasksCount() {
  const { toDo } = useNotices();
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
function TabButton({ icon, label, badge, onPlace, drawsShape, isFocused = false, ref, style, ...pressableProps }: TabButtonProps) {
  // The button in the bar, and the icon in the button.
  const layouts = useRef<{ button?: PillPlace; icon?: PillPlace }>({});
  const tellPlace = () => {
    const { button, icon: inButton } = layouts.current;
    if (button && inButton && button.width > 0) {
      onPlace({ ...inButton, x: button.x + inButton.x, y: button.y + inButton.y });
    }
  };

  return (
    <Pressable
      ref={ref}
      {...pressableProps}
      accessibilityRole="tab"
      aria-selected={isFocused}
      onLayout={({ nativeEvent }) => {
        layouts.current.button = nativeEvent.layout;
        tellPlace();
      }}
      className="h-[52px] flex-1 flex-col-reverse items-center justify-center gap-0.5">
      <Text className={`text-tab ${isFocused ? "font-bold text-primary" : "font-medium text-ink-2"}`} numberOfLines={1} maxFontSizeMultiplier={1.4}>
        {label}
      </Text>
      <View
        className="h-[30px] w-[54px] items-center justify-center"
        onLayout={({ nativeEvent }) => {
          layouts.current.icon = nativeEvent.layout;
          tellPlace();
        }}>
        {/* The filled shape is its own element, added when the tab is selected. On Android,
            a background that arrives later on an element that had none loses its round corners. */}
        {isFocused && drawsShape ? <View className="absolute inset-0 rounded-full bg-primary-soft" /> : null}
        {/* The icon has an element of its own: a browser paints the filled shape over a bare drawing. */}
        <View>
          <Icon name={icon} color={isFocused ? colors.primary : colors["ink-2"]} />
        </View>
        {badge}
      </View>
    </Pressable>
  );
}

// Bottom navigation: Home, Animals, the + button, Tasks, Farm. The filled shape behind the
// icon of the chosen tab slides there from the one before, under the + button.
export function TabBar({ onQuickAdd, onHeight }: { onQuickAdd: () => void; onHeight: (height: number) => void }) {
  const { t } = useTranslation("tabs");
  const { getTrigger } = useTabTrigger({ name: tabNames[0] });
  const chosen = tabNames.find((name) => getTrigger(name)?.isFocused);
  const { places, note } = usePillPlaces<TabName>();
  const place = chosen && places[chosen];
  const inBar = (name: TabName) => ({ onPlace: (at: PillPlace) => note(name, at), drawsShape: !place });
  // The bar stays where it is when the keyboard opens, and the keyboard covers it.
  const navigationBar = useNavigationBarInset();

  return (
    // The 12 px above the white bar are see-through. They belong to the bar so
    // that the raised + button can be pressed over its whole surface.
    <View className="pt-3" onLayout={({ nativeEvent }) => onHeight(nativeEvent.layout.height)}>
      <View className="absolute bottom-0 left-0 right-0 top-3 border-t border-line bg-card" />
      <View className="h-[60px] flex-row items-center px-2" style={{ marginBottom: navigationBar }}>
        {place ? (
          <GlidingPill at={chosen} place={place}>
            <View className="flex-1 rounded-full bg-primary-soft" />
          </GlidingPill>
        ) : null}
        <TabTrigger name="home" asChild>
          <TabButton icon="home" label={t("home")} {...inBar("home")} />
        </TabTrigger>
        <TabTrigger name="animals" asChild>
          <TabButton icon="sheep" label={t("animals")} {...inBar("animals")} />
        </TabTrigger>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("quickAdd")}
          onPress={onQuickAdd}
          className="h-[54px] w-[54px] -translate-y-3 items-center justify-center rounded-full bg-primary shadow-md active:opacity-90">
          <Icon name="plus" color={colors["on-primary"]} />
        </Pressable>
        <TabTrigger name="tasks" asChild>
          <TabButton icon="tasks" label={t("tasks")} badge={<TasksCount />} {...inBar("tasks")} />
        </TabTrigger>
        <TabTrigger name="farm" asChild>
          <TabButton icon="grid" label={t("farm")} {...inBar("farm")} />
        </TabTrigger>
      </View>
    </View>
  );
}
