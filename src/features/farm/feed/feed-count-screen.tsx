import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { SyncBanner } from "@/features/sync/sync-banner";
import { useGoBack } from "@/lib/navigation";
import { BackHeader, Button, EmptyState, Screen } from "@/lib/ui";

import type { FeedMovement } from "./feed-records";
import { StockCountForm } from "./stock-count-form";
import { useFeedItemEntry, useFeedMovements, useFeedWriter } from "./use-feed";

// What was given of a feed, as the farm has it.
const givenOf = (movements: readonly FeedMovement[], itemId: string) =>
  movements.filter((movement) => movement.itemId === itemId && movement.kind === "usage" && movement.refused === null);

// The first count of a feed, with its id in the address (see StockCountForm).
export function FeedCountScreen() {
  const { t } = useTranslation("feed");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/farm/feed");
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const itemId = typeof id === "string" && id !== "" ? id : null;
  const item = useFeedItemEntry(itemId);
  const movements = useFeedMovements();
  const { countItem, takeBackCount } = useFeedWriter();

  return (
    <Screen>
      <BackHeader title={t("count.title")} subtitle={item?.name} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {(itemId !== null && item === undefined) || movements === undefined ? null : !item ? (
        <EmptyState icon="sack" title={t("item.gone.title")} text={t("item.gone.text")}>
          <Button variant="soft" label={t("item.gone.back")} onPress={() => router.replace("/farm/feed")} />
        </EmptyState>
      ) : (
        <StockCountForm
          key={item.id}
          name={item.name}
          unit={item.unit}
          used={givenOf(movements, item.id)}
          onSave={(onHand, day) => countItem(item.id, onHand, day)}
          onUndo={() => takeBackCount(item.id)}
          onBought={() => router.replace({ pathname: "/farm/feed/movement", params: { kind: "purchase", item: item.id } })}
          onDone={goBack}
        />
      )}
    </Screen>
  );
}

// A count that was noted, on the page that corrects the movements: how much there was, and the day.
export function CountCorrection({ count, onRemoving, onDone }: { count: FeedMovement; onRemoving: (removing: boolean) => void; onDone: () => void }) {
  const movements = useFeedMovements();
  const { correctCount, removeMovement } = useFeedWriter();
  // As the form was opened with it: only what the person changed from here is theirs to write.
  const [opened] = useState(count);

  return movements === undefined ? null : (
    <StockCountForm
      name={opened.itemName}
      unit={opened.unit}
      used={givenOf(movements, opened.itemId)}
      editing={{
        onHand: opened.onHand ?? opened.quantity,
        countedAfter: opened.countedAfter ?? 0,
        day: opened.day,
        wasBought: movements.some(({ id, itemId, kind }) => itemId === opened.itemId && kind === "purchase" && id !== opened.id),
        onRemove: () => removeMovement(opened.id),
        onRemoving,
      }}
      onSave={(onHand, day) => correctCount({ opened, onHand, day })}
      onDone={onDone}
    />
  );
}
