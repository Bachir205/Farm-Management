import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState, type ComponentRef } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, ScrollView, View, type LayoutChangeEvent } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { NothingYet } from "@/features/farm/nothing-yet";
import { RefusedChanges } from "@/features/farm/refused-changes";
import { SpeciesSwitcher } from "@/features/farm/species-switcher";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayOf } from "@/lib/calendar-date";
import { formatMoney, formatNearDay, formatNumber } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { ActionBar, AppText, BackHeader, Badge, Button, Card, Chip, Icon, ProgressBar, Row, Screen, SectionTitle, type ChipProps } from "@/lib/ui";

import { fedTodayOf, monthlyCostOf, stocksFor, stoppedFor, type FeedOverview, type FeedStock, type RefusedFeed } from "./feed-records";
import { useFeedOverview, useFeedWriter } from "./use-feed";

// The feed of the farm: each kind with what is left, what is used a day and
// how long it lasts, what was given today, and on the owner's phone what the
// purchases of this month cost. From here a feeding or a purchase is
// recorded, a kind of feed is added or corrected, and the history is opened.
// The feed the farm no longer uses is under the rest, to be found again.
// A notification leads to one of them (`item` in the address), which is brought up.
export function FeedScreen() {
  const { t } = useTranslation("feed");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/farm");
  const { farm, species } = useFarm();
  const isOwner = farm?.role === "owner";
  // The stock is counted on the day the screen is looked at: today, read when it comes into view.
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  const overview = useFeedOverview(today);
  const { giveUpItem } = useFeedWriter();
  const { item: asked } = useLocalSearchParams<{ item?: string | string[] }>();
  const { scroll, onList, onCard } = useCardBroughtUp(typeof asked === "string" ? asked : null);

  const stocks = overview ? stocksFor(overview, species) : [];
  const stopped = overview ? stoppedFor(overview, species) : [];
  const fedToday = overview ? fedTodayOf(overview, species) : [];
  const openItem = (itemId?: string) => router.push(itemId ? { pathname: "/farm/feed/item", params: { id: itemId } } : "/farm/feed/item");
  const record = (kind: "usage" | "purchase") => router.push({ pathname: "/farm/feed/movement", params: { kind } });

  return (
    <Screen>
      <BackHeader title={t("title")} subtitle={farm?.name ?? t("subtitle")} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {overview == null ? null : (
        <>
          <ScrollView ref={scroll} contentContainerClassName="gap-3 px-5 pb-6 pt-1.5">
            <RefusedChanges inFeed />
            <SpeciesSwitcher includeAll />
            {/* Money is the owner's: a worker's phone holds no cost, and shows no card. What is no longer used was paid for all the same. */}
            {isOwner && overview.stocks.length + overview.stopped.length > 0 ? <CostCard overview={overview} /> : null}
            <SectionTitle title={t("inStock")}>
              <Button variant="ghost" size="small" label={t("history")} onPress={() => router.push("/farm/feed/history")} />
              <Button variant="ghost" size="small" icon="plus" label={t("addItem")} onPress={() => openItem()} />
            </SectionTitle>
            {overview.stocks.length === 0 ? (
              <NothingYet icon="sack" title={t("empty.title")} text={t("empty.text")}>
                <Button icon="plus" label={t("empty.button")} onPress={() => openItem()} />
              </NothingYet>
            ) : (
              <View className="gap-2.5" onLayout={onList}>
                {stocks.map((stock) => (
                  <View key={stock.item.id} onLayout={(event) => onCard(stock.item.id, event)}>
                    {stock.item.refused ? (
                      <RefusedItemCard
                        stock={stock}
                        refused={stock.item.refused}
                        onCorrect={() => openItem(stock.item.id)}
                        onGiveUp={() => void giveUpItem(stock.item.id)}
                      />
                    ) : (
                      <StockCard stock={stock} today={today} onOpen={() => openItem(stock.item.id)} />
                    )}
                  </View>
                ))}
              </View>
            )}
            {fedToday.length > 0 ? <FedToday stocks={fedToday} /> : null}
            {stopped.length > 0 ? <NoLongerUsed stocks={stopped} today={today} onOpen={openItem} /> : null}
          </ScrollView>
          {overview.stocks.length > 0 ? (
            <ActionBar>
              <Button sharesLine icon="plus" label={t("feeding")} onPress={() => record("usage")} />
              <Button sharesLine variant="soft" icon="plus" label={t("purchase")} onPress={() => record("purchase")} />
            </ActionBar>
          ) : null}
        </>
      )}
    </Screen>
  );
}

// Scrolls to the card of `asked`, once, when it is drawn. A phone says where the card is in
// its list, and where the list is on the page, in no order that can be counted on.
function useCardBroughtUp(asked: string | null) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const places = useRef<{ list?: number; card?: number; shown?: string }>({});
  const bringUp = () => {
    const { list, card, shown } = places.current;
    if (asked && shown !== asked && list !== undefined && card !== undefined) {
      places.current.shown = asked;
      scroll.current?.scrollTo({ y: Math.max(list + card - 8, 0), animated: true });
    }
  };
  const onList = ({ nativeEvent }: LayoutChangeEvent) => {
    places.current.list = nativeEvent.layout.y;
    bringUp();
  };
  const onCard = (id: string, { nativeEvent }: LayoutChangeEvent) => {
    if (id === asked) {
      places.current.card = nativeEvent.layout.y;
      bringUp();
    }
  };
  return { scroll, onList, onCard };
}

// What the feed of this month cost, and per head of the flock when there is one:
// beside it, or under it when both amounts have no room on one line.
function CostCard({ overview }: { overview: FeedOverview }) {
  const { t, i18n } = useTranslation("feed");
  const { species } = useFarm();
  const cost = monthlyCostOf(overview, species);

  return (
    <Card className="flex-row flex-wrap items-start justify-between gap-x-3 gap-y-1.5" testID="feed-cost">
      <View className="gap-0.5">
        <AppText variant="caption" color="muted">
          {t("costThisMonth")}
        </AppText>
        <AppText variant="number">{formatMoney(cost.total, i18n.language)}</AppText>
      </View>
      {cost.perSheep === null ? null : (
        <View className="ml-auto items-end gap-0.5">
          <AppText variant="caption" color="muted">
            {t("perSheep")}
          </AppText>
          <AppText variant="heading">{formatMoney(cost.perSheep, i18n.language)}</AppText>
        </View>
      )}
    </Card>
  );
}

// How the state of a stock shows: an icon and words in its tone, never the colour alone.
function useStateWords() {
  const { t, i18n } = useTranslation("feed");

  return (stock: FeedStock, today: string): { chip: ChipProps; line: string; barTone: "ok" | "warn" | "danger" } => {
    const { state } = stock;
    switch (state.status) {
      case "empty":
        return { chip: { tone: "danger", icon: "alert", label: t("outOfStock") }, line: t("nothingLeft"), barTone: "danger" };
      case "noUsage":
        return { chip: { tone: "neutral", icon: "sack", label: t("inStockChip") }, line: t("noUsage"), barTone: "ok" };
      case "low":
        return {
          chip: { tone: "warn", icon: "clock", label: t("daysLeft", { count: state.daysLeft ?? 0 }) },
          line: t("orderBefore", { date: formatNearDay(state.runsOutOn ?? today, i18n.language, today) }),
          barTone: "warn",
        };
      case "ok":
        return {
          chip: { tone: "ok", icon: "check-circle", label: t("daysLeft", { count: state.daysLeft ?? 0 }) },
          line: t("enoughUntil", { date: formatNearDay(state.runsOutOn ?? today, i18n.language, today) }),
          barTone: "ok",
        };
    }
  };
}

// One kind of feed: what is left and what is used a day, where that leaves
// it, and the day to order before. A press opens it to be corrected.
function StockCard({ stock, today, onOpen }: { stock: FeedStock; today: string; onOpen: () => void }) {
  const { t, i18n } = useTranslation("feed");
  const stateWords = useStateWords();
  const { chip, line, barTone } = stateWords(stock, today);
  const quantity = (value: number) => t("quantity", { quantity: formatNumber(value, i18n.language, 2), unit: stock.item.unit });
  const numbers = stock.perDay === null ? quantity(stock.stock) : `${quantity(stock.stock)} · ${t("perDay", { quantity: quantity(stock.perDay) })}`;

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onOpen}
      testID="feed-stock"
      className="gap-2.5 rounded-2xl border border-line bg-card px-4 py-3.5 active:opacity-80">
      <View className="flex-row flex-wrap items-start gap-x-3 gap-y-1.5">
        <View className="min-w-[45%] flex-1">
          <AppText variant="strong">{stock.item.name}</AppText>
          <AppText variant="description" color="muted">
            {numbers}
          </AppText>
        </View>
        <Chip {...chip} />
      </View>
      {stock.state.fill === null ? null : <ProgressBar value={stock.state.fill} tone={barTone} accessibilityLabel={line} />}
      <AppText variant="description" color="muted">
        {line}
      </AppText>
    </Pressable>
  );
}

// What was given today, kind by kind: "Hay 23 kg · Concentrate 6 kg".
function FedToday({ stocks }: { stocks: FeedStock[] }) {
  const { t, i18n } = useTranslation("feed");

  return (
    <Row
      leading={<Badge tone="ok" icon="check" />}
      title={t("fedToday")}
      description={stocks
        .map((stock) => `${stock.item.name} ${t("quantity", { quantity: formatNumber(stock.fedToday, i18n.language, 2), unit: stock.item.unit })}`)
        .join(" · ")}
    />
  );
}

// The kinds of feed the farm stopped using, each with its day. A press opens one, to be used again or corrected.
function NoLongerUsed({ stocks, today, onOpen }: { stocks: FeedStock[]; today: string; onOpen: (itemId: string) => void }) {
  const { t, i18n } = useTranslation("feed");

  return (
    <View className="gap-2.5 pt-2" testID="feed-stopped">
      <AppText variant="subtitle" accessibilityRole="header">
        {t("noLongerUsed")}
      </AppText>
      {stocks.map(({ item }) => (
        <Row
          key={item.id}
          leading={<Badge tone="neutral" icon="sack" />}
          title={item.name}
          description={t("stoppedSince", { date: formatNearDay(item.stoppedOn ?? today, i18n.language, today) })}
          trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
          onPress={() => onOpen(item.id)}
        />
      ))}
    </View>
  );
}

// A kind of feed the server would not take as this phone has it: the card says
// so, in red, and offers to correct it or to give it up.
function RefusedItemCard({ stock, refused, onCorrect, onGiveUp }: { stock: FeedStock; refused: RefusedFeed; onCorrect: () => void; onGiveUp: () => void }) {
  const { t } = useTranslation("feed");

  return (
    <Card className="gap-3" testID="feed-stock-refused">
      <View className="flex-row items-center gap-3">
        <Badge tone="danger" icon="alert" />
        <View className="flex-1">
          <AppText variant="strong">{stock.item.name}</AppText>
          <AppText variant="description" color="danger">
            {t(refused.removal ? "refused.itemRemoval" : "refused.item")}
          </AppText>
        </View>
      </View>
      {/* Side by side while both labels fit, one under the other when they do not. */}
      <View className="flex-row flex-wrap gap-2.5">
        {refused.removal ? null : <Button className="grow" variant="soft" size="small" icon="edit" label={t("refused.correct")} onPress={onCorrect} />}
        <Button
          className="grow"
          variant={refused.removal ? "soft" : "ghost"}
          size="small"
          label={t(refused.isNew ? "refused.remove" : "refused.undo")}
          onPress={onGiveUp}
        />
      </View>
    </Card>
  );
}
