import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { useWindowDimensions, View } from "react-native";

import { useFarm, type Species } from "@/features/farm/farm-context";
import { useFeedItems } from "@/features/farm/feed/use-feed";
import colors from "@/lib/theme/colors.json";
import { AppText, Badge, Icon, PressableCard, Sheet, type IconName } from "@/lib/ui";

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
              <PressableCard
                key={action.key}
                aria-disabled={!href}
                disabled={!href}
                onPress={() => {
                  if (href) {
                    onDone();
                    // The screen is in the pile of another tab: that tab's own screen goes under it (see setup-checklist.tsx).
                    router.push(href, { withAnchor: true });
                  }
                }}
                className={`flex-1 ${href ? "" : "opacity-50"}`}
                look={`min-h-[92px] items-center justify-center gap-2 rounded-2xl border border-line bg-card py-2.5 ${isNarrow ? "px-0.5" : "px-1.5"}`}>
                <Badge tone="ok" icon={action.icon} />
                {/* Three tiles have to fit on the line: their names grow with the letters of the phone, but not without end. */}
                <AppText variant="label" className="text-center" numberOfLines={3} maxFontSizeMultiplier={1.3}>
                  {t(`actions.${action.key}`)}
                </AppText>
              </PressableCard>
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
      <GroupLabel icon={speciesIcons[currentSpecies]} label={tSpecies(currentSpecies)} />
      <ActionGrid actions={speciesActions[currentSpecies]} onDone={onClose} />

      <GroupLabel icon="grid" label={t("farmGroup")} />
      <ActionGrid actions={actionsForTheFarm} onDone={onClose} />

      {/* A way in like the others, and no alarm: red is for an emergency that somebody has reported. */}
      {currentSpecies === "sheep" ? (
        <PressableCard
          className="mt-1"
          look="min-h-16 flex-row items-center gap-3 rounded-2xl border border-primary bg-card px-3 py-2.5"
          onPress={() => {
            onClose();
            router.push(emergencyAction, { withAnchor: true });
          }}>
          <Badge tone="ok" icon="plus-circle" />
          <View className="flex-1">
            <AppText variant="strong" color="primary">
              {t("actions.emergency")}
            </AppText>
            <AppText variant="description" color="muted">
              {t("emergencyText")}
            </AppText>
          </View>
          <Icon name="chevron-right" size={20} color={colors["ink-2"]} />
        </PressableCard>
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
  const { t } = useTranslation("quickAdd");
  const { t: tCommon } = useTranslation("common");

  return (
    <Sheet visible={visible} onClose={onClose} title={t("title")} closeLabel={tCommon("close")}>
      <QuickAddPanel onClose={onClose} />
    </Sheet>
  );
}
