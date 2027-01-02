import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { SyncBanner } from "@/features/sync/sync-banner";
import { dayOf } from "@/lib/calendar-date";
import { newId } from "@/lib/db/new-id";
import { useGoBack } from "@/lib/navigation";
import { BackHeader, Button, EmptyState, Screen } from "@/lib/ui";

import type { FeedMovement, FeedStock } from "./feed-records";
import { StockCountForm } from "./stock-count-form";
import { useFeedItemEntry, useFeedMovements, useFeedOverview, useFeedWriter } from "./use-feed";

// What was given of a feed, as the farm has it.
const givenOf = (movements: readonly FeedMovement[], itemId: string) =>
  movements.filter((movement) => movement.itemId === itemId && movement.kind === "usage" && movement.refused === null);

// A count of a feed, with its id in the address (see StockCountForm): the first one, or one more of
// a feed that somebody has counted or bought already.
export function FeedCountScreen() {
  const { t } = useTranslation("feed");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/farm/feed");
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const itemId = typeof id === "string" && id !== "" ? id : null;
  const [today] = useState(() => dayOf(new Date()));
  const item = useFeedItemEntry(itemId);
  const movements = useFeedMovements();
  const overview = useFeedOverview(today);
  const isReading = (itemId !== null && item === undefined) || movements === undefined || overview === undefined;

  return (
    <Screen>
      {isReading || !item ? (
        <>
          <BackHeader title={t("count.title")} backLabel={tCommon("back")} onBack={goBack} />
          <SyncBanner />
          {isReading ? null : (
            <EmptyState icon="sack" title={t("item.gone.title")} text={t("item.gone.text")}>
              <Button variant="soft" label={t("item.gone.back")} onPress={() => router.replace("/farm/feed")} />
            </EmptyState>
          )}
        </>
      ) : (
        <NewCount
          key={item.id}
          item={item}
          stock={overview && [...overview.stocks, ...overview.stopped].find((one) => one.item.id === item.id)}
          used={givenOf(movements, item.id)}
          onBought={() => router.replace({ pathname: "/farm/feed/movement", params: { kind: "purchase", item: item.id } })}
          onDone={goBack}
        />
      )}
    </Screen>
  );
}

type NewCountProps = {
  item: { id: string; name: string; unit: string };
  stock: FeedStock | null | undefined;
  used: FeedMovement[];
  onBought: () => void;
  onDone: () => void;
};

function NewCount({ item, stock, used, onBought, onDone }: NewCountProps) {
  const { t } = useTranslation("feed");
  const { t: tCommon } = useTranslation("common");
  const { countItem, takeBackCount } = useFeedWriter();
  // Somebody has counted it, or bought some: this count comes after that, under an id of its own. As the form was
  // opened: who counts it first meanwhile is not written over without a word.
  const [again] = useState(() => (stock && (stock.stock !== null || stock.count !== null) ? newId() : undefined));

  return (
    <>
      <BackHeader title={t(again ? "count.againTitle" : "count.title")} subtitle={item.name} backLabel={tCommon("back")} onBack={onDone} />
      <SyncBanner />
      <StockCountForm
        name={item.name}
        unit={item.unit}
        used={used}
        isAgain={again !== undefined}
        onSave={(onHand, day, order) => countItem(item.id, onHand, day, { id: again, order })}
        onUndo={() => takeBackCount(item.id, again)}
        onBought={again ? undefined : onBought}
        onDone={onDone}
      />
    </>
  );
}

// A count that was noted, on the page that corrects the movements: how much there was, and the day.
export function CountCorrection({ count, onRemoving, onDone }: { count: FeedMovement; onRemoving: (removing: boolean) => void; onDone: () => void }) {
  const movements = useFeedMovements();
  const { correctCount, removeMovement } = useFeedWriter();
  // As the form was opened with it: only what the person changed from here is theirs to write.
  const [opened] = useState(count);
  // What came in after it, or was counted: what is left now is not of this count alone.
  const moment = ({ day, at }: Pick<FeedMovement, "day" | "at">) => `${day} ${at ?? "~"}`;
  const cameSince = (movement: FeedMovement) =>
    movement.itemId === opened.itemId &&
    movement.kind === "purchase" &&
    movement.id !== opened.id &&
    (movement.isCount ? moment(movement) > moment(opened) : movement.place === "after");

  return movements === undefined ? null : (
    <StockCountForm
      name={opened.itemName}
      unit={opened.unit}
      used={givenOf(movements, opened.itemId)}
      isAgain={!opened.isFirst}
      editing={{
        onHand: opened.onHand ?? null,
        day: opened.day,
        hasMoment: opened.at !== null,
        isNotTheLast: movements.some(cameSince),
        onRemove: () => removeMovement(opened.id),
        onRemoving,
      }}
      onSave={(onHand, day, order) => correctCount({ opened, onHand, day, order })}
      onDone={onDone}
    />
  );
}
