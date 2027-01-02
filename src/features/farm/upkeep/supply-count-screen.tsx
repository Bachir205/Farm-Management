import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { StockCountForm } from "@/features/farm/feed/stock-count-form";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayOf } from "@/lib/calendar-date";
import { newId } from "@/lib/db/new-id";
import { useGoBack } from "@/lib/navigation";
import { BackHeader, Button, EmptyState, Screen } from "@/lib/ui";

import { upkeepIcons, upkeepPaths } from "./upkeep-paths";
import type { UpkeepEntry, UpkeepRecord, UpkeepRecordEntry } from "./upkeep-records";
import { useUpkeepEntry, useUpkeepWriter } from "./use-upkeep";

// What was used of a supply, as the farm has it.
const usedOf = (records: readonly UpkeepRecord[]) =>
  records.flatMap(({ act, day, quantity, refused, place }) => (act === "usage" && refused === null && quantity !== null ? [{ day, quantity, place }] : []));

// A count of a supply, with its id in the address (see StockCountForm): the first one, or one more.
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

  return (
    <Screen>
      {entry?.kind !== "supply" ? (
        <>
          <BackHeader title={tFeed("count.title")} backLabel={tCommon("back")} onBack={goBack} />
          <SyncBanner />
          {entry === undefined ? null : (
            <EmptyState icon={upkeepIcons.supply} title={t("supply.goneTitle")} text={t("gone")}>
              <Button variant="soft" label={t("supply.back")} onPress={() => router.dismissTo(upkeepPaths.supply.list)} />
            </EmptyState>
          )}
        </>
      ) : (
        <NewCount
          key={entry.id}
          entry={entry}
          onBought={() => router.replace({ pathname: upkeepPaths.supply.record, params: { item: entry.id, act: "purchase" } })}
          onDone={goBack}
        />
      )}
    </Screen>
  );
}

function NewCount({ entry, onBought, onDone }: { entry: UpkeepEntry; onBought: () => void; onDone: () => void }) {
  const { t: tFeed } = useTranslation("feed");
  const { t: tCommon } = useTranslation("common");
  const { countItem, takeBackCount } = useUpkeepWriter();
  // Somebody has counted it, or bought some: this count comes after that, under an id of its own (see feed-count-screen.tsx).
  const [again] = useState(() => (entry.stock !== null || entry.count ? newId() : undefined));

  return (
    <>
      <BackHeader title={tFeed(again ? "count.againTitle" : "count.title")} subtitle={entry.name} backLabel={tCommon("back")} onBack={onDone} />
      <SyncBanner />
      <StockCountForm
        name={entry.name}
        unit={entry.unit ?? ""}
        used={usedOf(entry.records)}
        isAgain={again !== undefined}
        onSave={(onHand, day, order) => countItem(entry.id, onHand, day, { id: again, order })}
        onUndo={() => takeBackCount(entry.id, again)}
        onBought={again ? undefined : onBought}
        onDone={onDone}
      />
    </>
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
  // What came in after it, or was counted: what is left now is not of this count alone.
  const moment = ({ day, at }: Pick<UpkeepRecord, "day" | "at">) => `${day} ${at ?? "~"}`;
  const cameSince = (record: UpkeepRecord) =>
    record.act === "purchase" && record.id !== opened.id && (record.isCount ? moment(record) > moment(opened) : record.place === "after");

  return !supply ? null : (
    <StockCountForm
      name={opened.item.name}
      unit={opened.item.unit ?? ""}
      used={usedOf(supply.records)}
      isAgain={!opened.isFirst}
      editing={{
        onHand: opened.onHand ?? null,
        day: opened.day,
        hasMoment: opened.at != null,
        isNotTheLast: supply.records.some(cameSince),
        onRemove: () => removeRecord(opened.id),
        onRemoving,
      }}
      onSave={(onHand, day, order) => correctCount({ opened, onHand, day, order })}
      onDone={onDone}
    />
  );
}
