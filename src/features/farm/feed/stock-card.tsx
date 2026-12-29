import { useTranslation } from "react-i18next";
import { Pressable, View } from "react-native";

import { formatNearDay } from "@/lib/i18n/format";
import { AppText, Button, Chip, GivingWay, IconButton, ProgressBar, usePressScale, type ChipProps } from "@/lib/ui";

import { packsToOrder } from "./feed-packs";
import type { FeedStock } from "./feed-records";
import { useFeedWords } from "./feed-words";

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

type StockCardProps = {
  stock: FeedStock;
  today: string;
  // What one unit of it cost the last time, on the owner's phone.
  price?: number;
  onOpen: () => void;
  onFeed: () => void;
};

// One kind of feed: what is left, in its unit and in packs, what is used a day, where that
// leaves it, and what to order when it runs low. Its words open it to be corrected, and so does
// the pencil. The button beside it notes a feeding of it.
export function StockCard({ stock, today, price, onOpen, onFeed }: StockCardProps) {
  const { t } = useTranslation("feed");
  const words = useFeedWords();
  const stateWords = useStateWords();
  const { item } = stock;
  const { chip, line, barTone } = stateWords(stock, today);
  const left = words.both(stock.stock, item.unit, item.pack);
  const numbers = stock.perDay === null ? left : `${left} · ${t("perDay", { quantity: words.quantity(stock.perDay, item.unit) })}`;
  const order = packsToOrder(stock);
  const press = usePressScale();

  return (
    <GivingWay style={press.style}>
      <View className="rounded-2xl border border-line bg-card" testID="feed-stock">
        <Pressable accessibilityRole="button" onPress={onOpen} {...press.handlers} className="gap-2.5 rounded-t-2xl px-4 pb-1.5 pt-3.5 active:opacity-80">
          <View className="flex-row flex-wrap items-start gap-x-3 gap-y-1.5">
            <View className="min-w-[45%] flex-1">
              <AppText variant="strong">{item.name}</AppText>
              <AppText variant="description" color="muted">
                {numbers}
              </AppText>
            </View>
            <Chip {...chip} />
          </View>
          {stock.state.fill === null ? null : <ProgressBar value={stock.state.fill} tone={barTone} accessibilityLabel={line} />}
          <View className="gap-0.5">
            <AppText variant="description" color="muted">
              {line}
            </AppText>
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
        <View className="flex-row items-center justify-end gap-1 px-2 pb-2">
          <IconButton icon="edit" accessibilityLabel={t("editItem", { name: item.name })} onPress={onOpen} />
          <Button variant="soft" size="small" icon="plus" label={t("give")} accessibilityLabel={t("giveOf", { name: item.name })} onPress={onFeed} />
        </View>
      </View>
    </GivingWay>
  );
}
