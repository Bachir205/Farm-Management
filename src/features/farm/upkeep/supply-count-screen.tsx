import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { StockCountForm } from "@/features/farm/feed/stock-count-form";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayOf } from "@/lib/calendar-date";
import { useGoBack } from "@/lib/navigation";
import { BackHeader, Button, EmptyState, Screen } from "@/lib/ui";

import { upkeepIcons, upkeepPaths } from "./upkeep-paths";
import type { UpkeepRecord, UpkeepRecordEntry } from "./upkeep-records";
import { useUpkeepEntry, useUpkeepWriter } from "./use-upkeep";

// What was used of a supply, as the farm has it.
const usedOf = (records: readonly UpkeepRecord[]) =>
  records.flatMap(({ act, day, quantity, refused }) => (act === "usage" && refused === null && quantity !== null ? [{ day, quantity }] : []));

// The first count of a supply, with its id in the address (see StockCountForm).
export function SupplyCountScreen() {
  const { t } = useTranslation("upkeep");
  const { t: tFeed } = useTranslation("feed");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/farm/equipment");
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const itemId = typeof id === "string" && id !== "" ? id : null;
  const [today] = useState(() => dayOf(new Date()));
  const entry = useUpkeepEntry(itemId, today);
  const { countItem, takeBackCount } = useUpkeepWriter();

  return (
    <Screen>
      <BackHeader title={tFeed("count.title")} subtitle={entry?.name} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {entry === undefined ? null : entry?.kind !== "supply" ? (
        <EmptyState icon={upkeepIcons.supply} title={t("supply.goneTitle")} text={t("gone")}>
          <Button variant="soft" label={t("supply.back")} onPress={() => router.dismissTo(upkeepPaths.supply.list)} />
        </EmptyState>
      ) : (
        <StockCountForm
          key={entry.id}
          name={entry.name}
          unit={entry.unit ?? ""}
          used={usedOf(entry.records)}
          onSave={(onHand, day) => countItem(entry.id, onHand, day)}
          onUndo={() => takeBackCount(entry.id)}
          onBought={() => router.replace({ pathname: upkeepPaths.supply.record, params: { item: entry.id, act: "purchase" } })}
          onDone={goBack}
        />
      )}
    </Screen>
  );
}

// A count that was noted, on the page that corrects the records: how much there was, and the day.
export function SupplyCountCorrection({
  count,
  onRemoving,
  onDone,
}: {
  count: UpkeepRecordEntry;
  onRemoving: (removing: boolean) => void;
  onDone: () => void;
}) {
  const [today] = useState(() => dayOf(new Date()));
  const supply = useUpkeepEntry(count.item.id, today);
  const { correctCount, removeRecord } = useUpkeepWriter();
  // As the form was opened with it: only what the person changed from here is theirs to write.
  const [opened] = useState(count);

  return !supply ? null : (
    <StockCountForm
      name={opened.item.name}
      unit={opened.item.unit ?? ""}
      used={usedOf(supply.records)}
      editing={{
        onHand: opened.onHand ?? opened.quantity ?? 0,
        countedAfter: opened.countedAfter ?? 0,
        day: opened.day,
        wasBought: supply.records.some(({ id, act }) => act === "purchase" && id !== opened.id),
        onRemove: () => removeRecord(opened.id),
        onRemoving,
      }}
      onSave={(onHand, day) => correctCount({ opened, onHand, day })}
      onDone={onDone}
    />
  );
}
