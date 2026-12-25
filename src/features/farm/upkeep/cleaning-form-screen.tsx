import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useFarm } from "@/features/farm/farm-context";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayOf } from "@/lib/calendar-date";
import { useGoBack } from "@/lib/navigation";
import { BackHeader, Button, EmptyState, Screen } from "@/lib/ui";

import { CleaningForm } from "./cleaning-form";
import { upkeepIcons, washingPaths, type OpenedFrom } from "./upkeep-paths";
import { useUpkeepEntry } from "./use-upkeep";
import { useWashing } from "./use-washing";

// Something to clean or the sheep to wash: a new one, or one that is corrected,
// with its id in the address. The form that corrects one is also where the farm
// stops it, and where one entered by mistake is deleted. A washing opened from
// the tasks is corrected among them (`place`).
export function CleaningFormScreen({ place }: { place: OpenedFrom }) {
  const { t } = useTranslation("upkeep");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const { home } = washingPaths[place];
  const goBack = useGoBack(home);
  const { farm } = useFarm();
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const itemId = typeof id === "string" && id !== "" ? id : null;
  const [today] = useState(() => dayOf(new Date()));
  const entry = useUpkeepEntry(itemId, today);
  const washing = useWashing(itemId, today);
  // The entry is being deleted from this screen: it leaves the phone a moment
  // before the screen is left, and is then not "not found".
  const [removing, setRemoving] = useState(false);

  const isReading = itemId !== null && (entry === undefined || washing === undefined);
  const editing = washing ?? (entry?.kind === "cleaning" ? entry : null);
  const isGone = itemId !== null && !isReading && editing === null;
  // A new entry ends on the list, wherever the form was opened from. So does one
  // that is deleted: its page is under this form, and has nothing left to show.
  const leave = () => router.dismissTo(home);
  const title = t(washing ? "washing.form.editTitle" : itemId ? "cleaning.form.editTitle" : "cleaning.form.newTitle");
  const head = (
    <>
      <BackHeader title={title} subtitle={farm?.name} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
    </>
  );

  return (
    <Screen>
      {isReading || (isGone && removing) ? (
        head
      ) : isGone ? (
        <>
          {head}
          <EmptyState icon={upkeepIcons.cleaning} title={t("cleaning.goneTitle")} text={t("gone")}>
            <Button variant="soft" label={tCommon("back")} onPress={leave} />
          </EmptyState>
        </>
      ) : (
        // A form keeps what is typed: a new reading of the entry does not take its place.
        <CleaningForm
          key={itemId ?? "new"}
          head={head}
          today={today}
          editing={editing ?? undefined}
          onRemoving={setRemoving}
          onDone={itemId ? goBack : leave}
          onRemoved={leave}
        />
      )}
    </Screen>
  );
}
