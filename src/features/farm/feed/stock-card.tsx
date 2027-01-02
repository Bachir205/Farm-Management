import { useTranslation } from "react-i18next";
import { Pressable, View } from "react-native";

import { formatNearDay } from "@/lib/i18n/format";
import { AppText, Button, Chip, GivingWay, IconButton, ProgressBar, usePressScale, type ChipProps } from "@/lib/ui";

import { packsToOrder } from "./feed-packs";
import type { FeedStock } from "./feed-records";
import { useFeedWords } from "./feed-words";

// How the state of a stock shows: an icon and words in its tone, never the colour alone. The
// days that are left are worked out from what was given lately: the words call them an estimate.
function useStateWords() {
  const { t, i18n } = useTranslation("feed");
  const daysWords = useDaysLeftWords();

  return (stock: FeedStock, today: string): { chip: ChipProps; line: string | null; barTone: "ok" | "warn" | "danger" } => {
    const { state, item } = stock;
    switch (state.status) {
      case "unknown":
        return { chip: { tone: "neutral", icon: "info", label: t("notCounted") }, line: t("count.missing"), barTone: "ok" };
      // Little or nothing by what is known: whether more came in, somebody has to say first. That is no alarm.
      case "toPlace":
        return { chip: { tone: "neutral", icon: "info", label: t("count.place.chip") }, line: null, barTone: "ok" };
      case "empty":
        return { chip: { tone: "danger", icon: "alert", label: t("outOfStock") }, line: t("nothingLeft"), barTone: "danger" };
      case "noUsage":
        return { chip: { tone: "neutral", icon: "sack", label: t("inStockChip") }, line: t("noUsage"), barTone: "ok" };
      case "low":
        return {
          chip: { tone: "warn", icon: "clock", label: daysWords(state.daysLeft) },
          line:
            state.daysLeft === 0
              ? t("orderToday")
              : t("orderBefore", { count: item.lowStockDays, date: formatNearDay(state.runsOutOn ?? today, i18n.language, today) }),
          barTone: "warn",
        };
      case "ok":
        return {
          chip: { tone: "ok", icon: "check-circle", label: daysWords(state.daysLeft) },
          line: t("enoughUntil", { date: formatNearDay(state.runsOutOn ?? today, i18n.language, today) }),
          barTone: "ok",
        };
    }
  };
}

// The whole days that are left. Less than one is not none: there is still some.
export function useDaysLeftWords() {
  const { t } = useTranslation("feed");

  return (daysLeft: number | null): string => (daysLeft === 0 ? t("underOneDay") : t("daysLeft", { count: daysLeft ?? 0 }));
}

type StockCardProps = {
  stock: FeedStock;
  today: string;
  // What one unit of it cost the last time, on the owner's phone.
  price?: number;
  onOpen: () => void;
  onFeed: () => void;
  // To its first count, as long as nobody knows what is left of it, or to one more.
  onCount: () => void;
  // To an entry of which nobody can tell whether it was before the last count or after it.
  onPlace: (movementId: string) => void;
};

// One kind of feed: what is left, in its unit and in packs, what is used a day, where that
// leaves it, and what to order when it runs low. Its words open it to be corrected, and so does
// the pencil. The buttons beside it count it once more, and note a feeding of it. One that nobody
// has counted asks for that, and so does one with an entry that somebody has to place.
export function StockCard({ stock, today, price, onOpen, onFeed, onCount, onPlace }: StockCardProps) {
  const { t, i18n } = useTranslation("feed");
  const words = useFeedWords();
  const stateWords = useStateWords();
  const { item } = stock;
  const { chip, line, barTone } = stateWords(stock, today);
  const numbers = [
    stock.stock === null ? null : words.both(stock.stock, item.unit, item.pack),
    stock.perDay === null ? null : t("perDay", { quantity: words.quantity(stock.perDay, item.unit) }),
  ].filter((part) => part !== null);
  const order = packsToOrder(stock);
  const press = usePressScale();

  return (
    <GivingWay style={press.style}>
      <View className="rounded-2xl border border-line bg-card" testID="feed-stock">
        <Pressable accessibilityRole="button" onPress={onOpen} {...press.handlers} className="gap-2.5 rounded-t-2xl px-4 pb-1.5 pt-3.5 active:opacity-80">
          <View className="flex-row flex-wrap items-start gap-x-3 gap-y-1.5">
            <View className="min-w-[45%] flex-1">
              <AppText variant="strong">{item.name}</AppText>
              {numbers.length > 0 ? (
                <AppText variant="description" color="muted">
                  {numbers.join(" · ")}
                </AppText>
              ) : null}
            </View>
            <Chip {...chip} />
          </View>
          {stock.state.fill === null ? null : <ProgressBar value={stock.state.fill} tone={barTone} accessibilityLabel={line ?? chip.label} />}
          <View className="gap-0.5">
            {line === null ? null : (
              <AppText variant="description" color="muted">
                {line}
              </AppText>
            )}
            {order && item.pack ? (
              <AppText variant="description" color="warn">
                {t("orderPacks", { packs: words.packs(order.packs, item.pack), days: order.days })}
              </AppText>
            ) : null}
            {price === undefined ? null : (
              <AppText variant="description" color="muted" testID="feed-price">
                {t("lastPrice", { prices: words.prices(price, item.unit, item.pack) })}
              </AppText>
            )}
          </View>
        </Pressable>
        {stock.toPlace !== null && stock.count ? (
          <View className="items-start gap-2 px-4 pb-2 pt-1" testID="feed-to-place">
            <AppText variant="description">
              {t("count.place.toCheck", { count: stock.unplaced, date: formatNearDay(stock.count.day, i18n.language, today) })}
            </AppText>
            <Button
              size="small"
              label={t("count.place.open")}
              accessibilityLabel={t("count.place.openOf", { name: item.name })}
              onPress={() => onPlace(stock.toPlace ?? "")}
            />
          </View>
        ) : null}
        {stock.state.status === "unknown" ? (
          <View className="px-4 pb-2 pt-1">
            <Button size="small" icon="edit" label={t("count.enter")} accessibilityLabel={t("count.enterOf", { name: item.name })} onPress={onCount} />
          </View>
        ) : null}
        <View className="flex-row flex-wrap items-center justify-end gap-1 px-2 pb-2">
          <IconButton icon="edit" accessibilityLabel={t("editItem", { name: item.name })} onPress={onOpen} />
          {stock.state.status === "unknown" ? null : (
            <Button variant="ghost" size="small" label={t("count.again")} accessibilityLabel={t("count.againOf", { name: item.name })} onPress={onCount} />
          )}
          <Button variant="soft" size="small" icon="plus" label={t("give")} accessibilityLabel={t("giveOf", { name: item.name })} onPress={onFeed} />
        </View>
      </View>
    </GivingWay>
  );
}
