import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Modal, Pressable, ScrollView, useWindowDimensions, View } from "react-native";

import { useFarm, type Species } from "@/features/farm/farm-context";
import { useFeedItems } from "@/features/farm/feed/use-feed";
import colors from "@/lib/theme/colors.json";
import { AppText, Badge, Button, Icon, IconButton, useNavigationBarInset, type IconName } from "@/lib/ui";

import { emergencyAction, farmActions, feedingWithoutFeed, speciesActions, type QuickAction } from "./quick-add-actions";

const speciesIcons: Record<Species, IconName> = {
  sheep: "sheep",
  poultry: "egg",
};

const actionsPerRow = 3;

// On a phone narrower than this, or with letters larger for its width, the names take the room around them.
const narrowest = 340;

function ActionGrid({ actions, onDone }: { actions: QuickAction[]; onDone: () => void }) {
  const { t } = useTranslation("quickAdd");
  const router = useRouter();
  const { width, fontScale } = useWindowDimensions();
  const isNarrow = width / fontScale < narrowest;
  const gap = isNarrow ? "gap-1.5" : "gap-2.5";

  const rows: QuickAction[][] = [];
  for (let start = 0; start < actions.length; start += actionsPerRow) {
    rows.push(actions.slice(start, start + actionsPerRow));
  }

  return (
    <View className={gap}>
      {rows.map((row) => (
        <View key={row[0].key} className={`flex-row ${gap}`}>
          {row.map((action) => {
            const href = action.href;
            return (
              <Pressable
                key={action.key}
                accessibilityRole="button"
                aria-disabled={!href}
                disabled={!href}
                onPress={() => {
                  if (href) {
                    onDone();
                    // The screen is in the pile of another tab: that tab's own screen goes under it (see setup-checklist.tsx).
                    router.push(href, { withAnchor: true });
                  }
                }}
                className={`min-h-[92px] flex-1 items-center justify-center gap-2 rounded-2xl border border-line bg-card py-2.5 active:opacity-80 ${
                  isNarrow ? "px-0.5" : "px-1.5"
                } ${href ? "" : "opacity-50"}`}>
                <Badge tone="ok" icon={action.icon} />
                {/* Three tiles have to fit on the line: their names grow with the letters of the phone, but not without end. */}
                <AppText variant="label" className="text-center" numberOfLines={3} maxFontSizeMultiplier={1.3}>
                  {t(`actions.${action.key}`)}
                </AppText>
              </Pressable>
            );
          })}
          {/* Empty cells keep the last row's tiles the same width as the others. */}
          {Array.from({ length: actionsPerRow - row.length }, (_, index) => (
            <View key={index} className="flex-1" />
          ))}
        </View>
      ))}
    </View>
  );
}

function GroupLabel({ icon, label }: { icon: IconName; label: string }) {
  return (
    <View className="flex-row items-center gap-1.5">
      <Icon name={icon} size={16} color={colors["ink-2"]} />
      <AppText variant="label" color="muted">
        {label}
      </AppText>
    </View>
  );
}

// The content of the sheet: actions for the current species, then for the farm.
export function QuickAddPanel({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation("quickAdd");
  const router = useRouter();
  const { t: tCommon } = useTranslation("common");
  const { t: tSpecies } = useTranslation("species");
  const { farm, species } = useFarm();
  // With "All" selected the sheet offers the first species: sheep.
  const currentSpecies: Species = species === "all" ? "sheep" : species;
  // Without a kind of feed in use, "Feeding" opens the Feed screen, which asks for one first.
  const feedItems = useFeedItems();
  const hasFeed = feedItems === undefined || feedItems.length > 0;
  const actionsForTheFarm = farmActions
    .filter((action) => farm?.role === "owner" || !action.ownerOnly)
    .map((action) => (action.key === "feeding" && !hasFeed ? { ...action, href: feedingWithoutFeed } : action));

  return (
    <View className="gap-2.5">
      <View className="h-1 w-10 self-center rounded-full bg-line-strong" />
      <View className="-mr-3 flex-row items-center justify-between">
        <AppText variant="subtitle" accessibilityRole="header">
          {t("title")}
        </AppText>
        <IconButton icon="x" accessibilityLabel={tCommon("close")} onPress={onClose} />
      </View>

      <GroupLabel icon={speciesIcons[currentSpecies]} label={tSpecies(currentSpecies)} />
      <ActionGrid actions={speciesActions[currentSpecies]} onDone={onClose} />

      <GroupLabel icon="grid" label={t("farmGroup")} />
      <ActionGrid actions={actionsForTheFarm} onDone={onClose} />

      {currentSpecies === "sheep" ? (
        <Button
          variant="danger"
          icon="alert"
          label={t("actions.emergency")}
          className="mt-1"
          onPress={() => {
            onClose();
            router.push(emergencyAction, { withAnchor: true });
          }}
        />
      ) : null}
    </View>
  );
}

export type QuickAddSheetProps = {
  visible: boolean;
  onClose: () => void;
};

// Opened by the + button of the bottom navigation, from any tab.
export function QuickAddSheet({ visible, onClose }: QuickAddSheetProps) {
  const { t } = useTranslation("common");
  const navigationBar = useNavigationBarInset();

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <View className="flex-1 justify-end">
        <Pressable accessibilityRole="button" accessibilityLabel={t("close")} onPress={onClose} className="absolute inset-0 bg-ink/50" />
        {/* On a small phone, or with large letters, the sheet is as tall as the screen lets it and scrolls. */}
        <View className="max-h-[92%] rounded-t-3xl bg-background">
          <ScrollView className="grow-0" contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: navigationBar + 16 }}>
            <QuickAddPanel onClose={onClose} />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
