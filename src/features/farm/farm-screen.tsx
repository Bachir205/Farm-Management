import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";

import { SyncBanner } from "@/features/sync/sync-banner";
import { dayOf } from "@/lib/calendar-date";
import { useOnScreenFocus } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { Badge, Icon, Row, Screen, ScreenHeader, Tile, type IconName, type TileProps } from "@/lib/ui";

import { useFarm } from "./farm-context";
import { soonestOut, type FeedOverview } from "./feed/feed-records";
import { useFeedOverview } from "./feed/use-feed";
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

// The Farm tab: what belongs to the whole farm and not to one species, the
// way to the other farms of whoever is signed in, and the way to the settings
// of the app.
export function FarmScreen() {
  const { t } = useTranslation("farm");
  const { t: tCommon } = useTranslation("common");
  const { t: tTabs } = useTranslation("tabs");
  const { t: tHome } = useTranslation("home");
  const { t: tSettings } = useTranslation("settings");
  const router = useRouter();
  const { farm, farms } = useFarm();
  const { status, members, refresh } = useMembers();
  const openFarms = () => router.push("/farm/farms");
  // The stock of feed is counted on the day the tab is looked at.
  const [today, setToday] = useState(() => dayOf(new Date()));
  const feed = useFeedOverview(today);
  const feedWords = useFeedTileWords();

  // The number of people, and the stock of feed, may have changed since this tab was last looked at.
  useOnScreenFocus(() => {
    setToday(dayOf(new Date()));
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
      <ScreenHeader eyebrow={tTabs("farm")} title={farm?.name ?? tHome("myFarm")} onTitlePress={openFarms} titleAction={t("farms.change")} />
      <SyncBanner onRetry={refresh} />
      <ScrollView contentContainerClassName="gap-3 px-5 pb-6 pt-1.5">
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
                ) : module.key === "feed" ? (
                  <Tile
                    key={module.key}
                    className="flex-1"
                    icon={module.icon}
                    title={t("modules.feed")}
                    // Nothing until the phone has read the stock.
                    {...(feed ? feedWords(feed) : {})}
                    onPress={() => router.push("/farm/feed")}
                  />
                ) : (
                  <Tile key={module.key} className="flex-1" icon={module.icon} title={t(`modules.${module.key}`)} status={tCommon("soon")} />
                ),
              )}
              {/* An empty place keeps a tile that is alone on its row the same width as the others. */}
              {Array.from({ length: tilesPerRow - row.length }, (_, index) => (
                <View key={index} className="flex-1" />
              ))}
            </View>
          ))}
        </View>

        {/* The other farms of this person, and the way to one more. */}
        <Row
          leading={<Badge tone="neutral" icon="home" />}
          title={t("farms.title")}
          description={farms.length > 1 ? t("farms.entryMany", { count: farms.length }) : t("farms.entryOne")}
          trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
          onPress={openFarms}
        />
        {/* The language, the sync and the account, with "Sign out": one screen further. */}
        <Row
          leading={<Badge tone="neutral" icon="settings" />}
          title={tSettings("title")}
          description={tSettings("entry")}
          trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
          onPress={() => router.push("/farm/settings")}
        />
      </ScrollView>
    </Screen>
  );
}

// What the Feed tile says of the stock: the kind of feed that runs out first,
// with a warning, else how many kinds there are, or that there is none yet.
function useFeedTileWords() {
  const { t } = useTranslation("feed");

  return (feed: FeedOverview): Pick<TileProps, "status" | "statusTone" | "statusIcon"> => {
    const stocks = feed.stocks.filter((stock) => stock.item.refused === null);
    if (stocks.length === 0) {
      return { status: t("tile.none") };
    }
    const soonest = soonestOut(feed);
    if (soonest === null) {
      return { status: t("tile.items", { count: stocks.length }), statusTone: "ok", statusIcon: "check-circle" };
    }
    if (soonest.state.status === "empty") {
      return { status: t("tile.soonestOut", { name: soonest.item.name, state: t("outOfStock") }), statusTone: "danger", statusIcon: "alert" };
    }
    return {
      status: t("tile.soonestOut", { name: soonest.item.name, state: t("daysLeft", { count: soonest.state.daysLeft ?? 0 }) }),
      statusTone: "warn",
      statusIcon: "clock",
    };
  };
}
