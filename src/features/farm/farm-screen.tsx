import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, useWindowDimensions, View } from "react-native";

import { Bell } from "@/features/notifications/bell";
import { SyncBanner } from "@/features/sync/sync-banner";
import { weekDays } from "@/features/tasks/task-records";
import { dayOf } from "@/lib/calendar-date";
import { formatNearDay, formatSignedMoney } from "@/lib/i18n/format";
import { useOnScreenFocus } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { Badge, Icon, Row, Screen, ScreenHeader, Tile, type IconName, type TileProps } from "@/lib/ui";

import { useFarm } from "./farm-context";
import { countedStocks, soonestOut, stocksToCount, type FeedOverview } from "./feed/feed-records";
import { useDaysLeftWords } from "./feed/stock-card";
import { useFeedOverview } from "./feed/use-feed";
import { monthOf, totalsOf, type MoneyLine } from "./finance/finance-records";
import { useMoneyOf } from "./finance/use-finance";
import { useMembers } from "./members/members-context";
import { RefusedChanges } from "./refused-changes";
import { firstToClean, isWashing, type CleaningOverview, type Once, type Regular } from "./upkeep/cleaning-records";
import { upkeepPaths } from "./upkeep/upkeep-paths";
import { countedUpkeep, serviceSoonDays, supplyStateOf, type UpkeepOverview } from "./upkeep/upkeep-records";
import { useQuantityWords } from "./upkeep/upkeep-words";
import { useUpkeepOverview } from "./upkeep/use-upkeep";
import { useCleaning } from "./upkeep/use-washing";

type ModuleKey = "feed" | "equipment" | "cleaning" | "finance" | "reports" | "members";

// The parts of the farm, in the order of the design. Money is the owner's
// business: a worker's Farm tab has no Finance at all.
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
  const { t: tTabs } = useTranslation("tabs");
  const { t: tHome } = useTranslation("home");
  const { t: tReports } = useTranslation("reports");
  const { t: tSettings } = useTranslation("settings");
  const router = useRouter();
  const { farm, farms } = useFarm();
  const { status, members, refresh } = useMembers();
  const openFarms = () => router.push("/farm/farms");
  // The stock of feed, and what is due, are counted on the day the tab is looked at.
  const [today, setToday] = useState(() => dayOf(new Date()));
  const feed = useFeedOverview(today);
  const feedWords = useFeedTileWords();
  const equipment = useUpkeepOverview("equipment", today);
  const supplies = useUpkeepOverview("supply", today);
  const equipmentWords = useEquipmentTileWords();
  const cleaning = useCleaning(today);
  const cleaningWords = useCleaningTileWords();
  const money = useMoneyOf(monthOf(today));
  const financeWords = useFinanceTileWords();

  // The number of people, the stock of feed and what is due may have changed since this tab was last looked at.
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
      <ScreenHeader
        eyebrow={tTabs("farm")}
        title={farm?.name ?? tHome("myFarm")}
        onTitlePress={openFarms}
        titleAction={t("farms.change")}
        trailing={<Bell />}
      />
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
                ) : module.key === "equipment" ? (
                  <EquipmentTile
                    key={module.key}
                    icon={module.icon}
                    title={t("modules.equipment")}
                    says={equipment && supplies ? equipmentWords(equipment, supplies) : null}
                  />
                ) : module.key === "cleaning" ? (
                  <Tile
                    key={module.key}
                    className="flex-1"
                    icon={module.icon}
                    title={t("modules.cleaning")}
                    {...(cleaning ? cleaningWords(cleaning, today) : {})}
                    onPress={() => router.push(upkeepPaths.cleaning.list)}
                  />
                ) : module.key === "finance" ? (
                  <Tile
                    key={module.key}
                    className="flex-1"
                    icon={module.icon}
                    title={t("modules.finance")}
                    {...(money ? financeWords(money) : {})}
                    onPress={() => router.push("/farm/finance")}
                  />
                ) : (
                  <Tile
                    key={module.key}
                    className="flex-1"
                    icon={module.icon}
                    title={t("modules.reports")}
                    status={tReports("tile")}
                    onPress={() => router.push("/farm/reports")}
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
  const none = useNoneWords();
  const daysWords = useDaysLeftWords();

  return (feed: FeedOverview): TileWords => {
    const stocks = countedStocks(feed);
    if (stocks.length === 0) {
      return none(t("tile.none"));
    }
    const soonest = soonestOut(feed);
    if (soonest === null) {
      // That all is well is only said of stocks that somebody has counted.
      const uncounted = stocksToCount(feed);
      const [first] = uncounted;
      if (first) {
        const status =
          uncounted.length === 1
            ? t("tile.soonestOut", { name: first.item.name, state: t("tile.notCounted") })
            : t("tile.toCount", { count: uncounted.length });
        return { status, statusTone: "neutral", statusIcon: "info" };
      }
      return { status: t("tile.items", { count: stocks.length }), statusTone: "ok", statusIcon: "check-circle" };
    }
    if (soonest.state.status === "empty") {
      return { status: t("tile.soonestOut", { name: soonest.item.name, state: t("outOfStock") }), statusTone: "danger", statusIcon: "alert" };
    }
    return {
      status: t("tile.soonestOut", { name: soonest.item.name, state: daysWords(soonest.state.daysLeft) }),
      statusTone: "warn",
      statusIcon: "clock",
    };
  };
}

type TileWords = Pick<TileProps, "status" | "statusTone" | "statusIcon">;

// That the farm has none of something is said once this phone has received the whole farm.
function useNoneWords() {
  const { farmIsWhole } = useFarm();

  return (words: string): TileWords => (farmIsWhole ? { status: words } : {});
}

// What the Equipment tile says, and of which of its two sections: what is to
// repair, else a supply that is used up, else the services that are near or
// late, else a supply that runs low, else how much of it is in use.
type EquipmentSays = { section: "equipment" | "supply"; words: TileWords };

function useEquipmentTileWords() {
  const { t } = useTranslation("upkeep");
  const none = useNoneWords();
  const quantityWords = useQuantityWords();

  return (equipment: UpkeepOverview, supplies: UpkeepOverview): EquipmentSays => {
    const tools = countedUpkeep(equipment);
    // The most urgent first: what is used up, then what runs low.
    const inStock = countedUpkeep(supplies);
    const empty = inStock.find((supply) => supplyStateOf(supply) === "empty");
    const low = inStock.find((supply) => supplyStateOf(supply) === "low");
    const toRepair = tools.filter((tool) => tool.problem !== null).length;
    const due = tools.filter((tool) => tool.daysLeft !== null && tool.daysLeft <= serviceSoonDays).length;
    if (toRepair > 0) {
      return { section: "equipment", words: { status: t("equipment.tile.toRepair", { count: toRepair }), statusTone: "danger", statusIcon: "alert" } };
    }
    if (empty) {
      return { section: "supply", words: { status: t("supply.tile.empty", { name: empty.name }), statusTone: "danger", statusIcon: "alert" } };
    }
    if (due > 0) {
      return { section: "equipment", words: { status: t("equipment.tile.due", { count: due }), statusTone: "warn", statusIcon: "clock" } };
    }
    if (low) {
      const status = t("supply.tile.low", { name: low.name, quantity: quantityWords(low.stock ?? 0, low.unit) });
      return { section: "supply", words: { status, statusTone: "warn", statusIcon: "trending-down" } };
    }
    if (tools.length > 0) {
      return { section: "equipment", words: { status: t("equipment.tile.items", { count: tools.length }), statusTone: "ok", statusIcon: "check-circle" } };
    }
    const uncounted = inStock.find((supply) => supplyStateOf(supply) === "unknown");
    if (uncounted) {
      return { section: "supply", words: { status: t("supply.tile.notCounted", { name: uncounted.name }), statusTone: "neutral", statusIcon: "info" } };
    }
    return inStock.length > 0
      ? { section: "supply", words: { status: t("supply.tile.items", { count: inStock.length }), statusTone: "ok", statusIcon: "check-circle" } }
      : { section: "equipment", words: none(t("equipment.tile.none")) };
  };
}

// The tile of the equipment opens the section it speaks of.
function EquipmentTile({ icon, title, says }: { icon: IconName; title: string; says: EquipmentSays | null }) {
  const router = useRouter();

  return <Tile className="flex-1" icon={icon} title={title} {...says?.words} onPress={() => router.push(upkeepPaths[says?.section ?? "equipment"].list)} />;
}

// On a phone narrower than this, or with letters larger for its width, an amount needs the room of the arrow beside it.
const narrowest = 340;

// What the Finance tile says: what is left of this month once everything is counted.
function useFinanceTileWords() {
  const { t, i18n } = useTranslation("finance");
  const { width, fontScale } = useWindowDimensions();
  const none = useNoneWords();

  return (lines: readonly MoneyLine[]): TileWords => {
    if (lines.length === 0) {
      return none(t("tile.none"));
    }
    const { result } = totalsOf(lines);
    // Half a phone is narrow for millions: here alone their currency may go to a second line.
    const status = t("tile.month", { amount: formatSignedMoney(result, i18n.language).replace("\u00a0FCFA", " FCFA") });
    const arrow = width / fontScale < narrowest ? undefined : result > 0 ? "trending-up" : "trending-down";
    return result === 0 ? { status } : { status, statusTone: result > 0 ? "ok" : "danger", statusIcon: arrow };
  };
}

// What the Cleaning tile says: what is due first, to clean or to wash, and when.
function useCleaningTileWords() {
  const { t, i18n } = useTranslation("upkeep");
  const none = useNoneWords();
  const nameOf = (entry: Once | Regular): string => {
    if ("source" in entry) {
      return entry.source === "task" ? entry.task.title : nameOf(entry.washing);
    }
    // Of a washing without a name the word alone: "Washing: tomorrow".
    return isWashing(entry) ? (entry.ownName ?? t("washing.title")) : entry.name;
  };

  return (overview: CleaningOverview, today: string): TileWords => {
    const first = firstToClean(overview, today);
    if (first === null) {
      // With nothing due, a farm that has cleaned something is not told that it has no cleaning.
      const { once, regular, stopped, done } = overview;
      return once.length + regular.length + stopped.length + done.length > 0 ? {} : none(t("cleaning.tile.none"));
    }
    const { day: dueOn, daysLeft } = first;
    const said = (state: string) => t("cleaning.tile.first", { name: nameOf(first.entry), state });
    if (daysLeft < 0) {
      return { status: said(t("cleaning.tile.late", { count: -daysLeft })), statusTone: "danger", statusIcon: "alert" };
    }
    if (daysLeft === 0) {
      return { status: said(t("cleaning.tile.today")), statusTone: "warn", statusIcon: "clock" };
    }
    const state =
      daysLeft === 1
        ? t("cleaning.tile.tomorrow")
        : daysLeft <= weekDays
          ? t("cleaning.tile.inDays", { count: daysLeft })
          : t("cleaning.tile.on", { date: formatNearDay(dueOn, i18n.language, today) });
    return { status: said(state), statusIcon: "calendar" };
  };
}
