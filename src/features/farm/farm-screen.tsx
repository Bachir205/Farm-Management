import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { AccountCard } from "@/features/auth/account-card";
import { SyncBanner } from "@/features/sync/sync-banner";
import { useOnScreenFocus } from "@/lib/navigation";
import { AppText, FormScrollView, Screen, ScreenHeader, Tile, type IconName } from "@/lib/ui";

import { useFarm } from "./farm-context";
import { useMembers } from "./members/members-context";
import { RefusedChanges } from "./refused-changes";

type ModuleKey = "feed" | "equipment" | "cleaning" | "finance" | "reports" | "members";

// The parts of the farm, in the order of the design. A part whose screens are
// not built yet is shown dimmed: give it what it opens when they are.
// Money is the owner's business: a worker's Farm tab has no Finance at all.
const modules: { key: ModuleKey; icon: IconName; ownerOnly?: boolean }[] = [
  { key: "feed", icon: "sack" },
  { key: "equipment", icon: "wrench" },
  { key: "cleaning", icon: "droplet" },
  { key: "finance", icon: "wallet", ownerOnly: true },
  { key: "reports", icon: "chart" },
  { key: "members", icon: "users" },
];

const tilesPerRow = 2;

// The Farm tab: what belongs to the whole farm and not to one species.
export function FarmScreen() {
  const { t } = useTranslation("farm");
  const { t: tCommon } = useTranslation("common");
  const { t: tTabs } = useTranslation("tabs");
  const { t: tHome } = useTranslation("home");
  const router = useRouter();
  const { farm } = useFarm();
  const { status, members, refresh } = useMembers();

  // The number of people may have changed since this tab was last looked at.
  useOnScreenFocus(() => {
    void refresh();
  });

  const isOwner = farm?.role === "owner";
  const shown = modules.filter((module) => isOwner || !module.ownerOnly);
  const rows: (typeof modules)[] = [];
  for (let start = 0; start < shown.length; start += tilesPerRow) {
    rows.push(shown.slice(start, start + tilesPerRow));
  }

  return (
    <Screen>
      <ScreenHeader eyebrow={tTabs("farm")} title={farm?.name ?? tHome("myFarm")} />
      <SyncBanner onRetry={refresh} />
      {/* The account card can ask a question at the end of the screen: this kind of scrolling brings it into view. */}
      <FormScrollView aboveTabBar contentContainerClassName="gap-3 px-5 pb-6 pt-1.5">
        <RefusedChanges />
        <View className="gap-2.5">
          {rows.map((row) => (
            <View key={row[0].key} className="flex-row gap-2.5">
              {row.map((module) =>
                module.key === "members" ? (
                  <Tile
                    key={module.key}
                    className="flex-1"
                    icon={module.icon}
                    title={t("modules.members")}
                    // No number until the server has given the list.
                    status={status === "ready" ? t("people", { count: members.length }) : undefined}
                    onPress={() => router.push("/farm/members")}
                  />
                ) : (
                  <Tile
                    key={module.key}
                    className="flex-1"
                    icon={module.icon}
                    title={t(`modules.${module.key}`)}
                    status={tCommon("soon")}
                  />
                ),
              )}
              {/* An empty place keeps a tile that is alone on its row the same width as the others. */}
              {Array.from({ length: tilesPerRow - row.length }, (_, index) => (
                <View key={index} className="flex-1" />
              ))}
            </View>
          ))}
        </View>

        <AppText variant="heading" accessibilityRole="header" className="mt-0.5">
          {t("account")}
        </AppText>
        <AccountCard />
      </FormScrollView>
    </Screen>
  );
}
