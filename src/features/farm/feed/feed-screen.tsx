import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState, type ComponentRef } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, View, type LayoutChangeEvent } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { NothingYet } from "@/features/farm/nothing-yet";
import { RefusedChanges } from "@/features/farm/refused-changes";
import { SpeciesSwitcher } from "@/features/farm/species-switcher";
import { SyncBanner } from "@/features/sync/sync-banner";
import { usePullToSync } from "@/features/sync/use-pull-to-sync";
import { dayOf } from "@/lib/calendar-date";
import { formatMoney, formatNearDay } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { ActionBar, AppText, BackHeader, Badge, Button, Card, Icon, Row, Screen, SectionTitle } from "@/lib/ui";

import { FedToday } from "./fed-today";
import { inSpecies, monthlyCostOf, stocksFor, stoppedFor, type FeedOverview, type FeedStock, type RefusedFeed } from "./feed-records";
import { RoundsPart } from "./rounds-part";
import { StockCard } from "./stock-card";
import { useFedOn, useFeedOverview, useFeedRounds, useFeedWriter, useLastPrices, useYesterday } from "./use-feed";

// The feed of the farm: what was given today and by whom, the rounds that are given
// each day, then each kind with what is left, what is used a day and how long it
// lasts, and on the owner's phone what the purchases of this month cost. From here a
// round, a feeding or a purchase is recorded, a kind of feed is added or corrected,
// and the history is opened.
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
  const { refreshControl } = usePullToSync();
  const { giveUpItem, giveUpRound } = useFeedWriter();
  const prices = useLastPrices();
  const rounds = useFeedRounds();
  const fed = useFedOn(today);
  const yesterday = useYesterday(today);
  const { item: asked } = useLocalSearchParams<{ item?: string | string[] }>();
  const { scroll, onList, onCard } = useCardBroughtUp(typeof asked === "string" ? asked : null);

  const stocks = overview ? stocksFor(overview, species) : [];
  const stopped = overview ? stoppedFor(overview, species) : [];
  const openItem = (itemId?: string) => router.push(itemId ? { pathname: "/farm/feed/item", params: { id: itemId } } : "/farm/feed/item");
  const record = (kind: "usage" | "purchase", item?: string) => router.push({ pathname: "/farm/feed/movement", params: { kind, ...(item ? { item } : {}) } });
  // A feeding for the whole farm is for every species too.
  const forThem = <Entry extends { species: FeedStock["item"]["species"] }>(entries: readonly Entry[]) =>
    entries.filter((entry) => inSpecies(entry.species, species));

  return (
    <Screen>
      <BackHeader title={t("title")} subtitle={farm?.name ?? t("subtitle")} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {overview == null || !rounds || !fed || !yesterday ? null : (
        <>
          <ScrollView ref={scroll} contentContainerClassName="gap-3 px-5 pb-6 pt-1.5" refreshControl={refreshControl}>
            <RefusedChanges inFeed />
            <SpeciesSwitcher includeAll />
            {overview.stocks.length > 0 ? (
              <>
                <FedToday feedings={forThem(fed)} onOpen={(id) => router.push({ pathname: "/farm/feed/movement", params: { id } })} />
                <RoundsPart
                  rounds={forThem(rounds)}
                  yesterday={forThem(yesterday)}
                  fed={fed}
                  today={today}
                  onAdd={() => router.push("/farm/feed/round")}
                  onGive={(round) => router.push({ pathname: "/farm/feed/give", params: { round } })}
                  onRepeat={() => router.push("/farm/feed/give")}
                  onEdit={(id) => router.push({ pathname: "/farm/feed/round", params: { id } })}
                  onGiveUp={(id) => void giveUpRound(id)}
                />
              </>
            ) : null}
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
                      <StockCard
                        stock={stock}
                        today={today}
                        price={prices?.[stock.item.id]}
                        onOpen={() => openItem(stock.item.id)}
                        onFeed={() => record("usage", stock.item.id)}
                        onCount={() => router.push({ pathname: "/farm/feed/count", params: { id: stock.item.id } })}
                        onPlace={(id) => router.push({ pathname: "/farm/feed/movement", params: { id } })}
                      />
                    )}
                  </View>
                ))}
              </View>
            )}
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
