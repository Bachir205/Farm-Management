import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { useAuth } from "@/features/auth/auth-context";
import { RefusedChanges } from "@/features/farm/refused-changes";
import { pictureInPage } from "@/features/sheep/photo-storage";
import { SheepPicker } from "@/features/sheep/sheep-picker";
import { titleOf, useLeftWords, useStageWords } from "@/features/sheep/sheep-words";
import { useFlock } from "@/features/sheep/use-flock";
import { useSheepPhotoUri } from "@/features/sheep/use-sheep-photo-uri";
import { SyncBanner } from "@/features/sync/sync-banner";
import { useSync } from "@/features/sync/sync-context";
import { dayOf } from "@/lib/calendar-date";
import { useDatabase } from "@/lib/db/database-context";
import { formatCalendarDay } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import { AppText, Banner, Button, EmptyState, FieldGroup, Row, Screen, SegmentedControl, Thumb } from "@/lib/ui";

import type { Hold, Reader, SheepReport } from "./report-records";
import { ReportFrame } from "./report-frame";
import { sheepPdf } from "./sheep-report";
import { asPdf, useAbout, useReportFile, useSheepReport } from "./use-reports";

// The sheep whose page is made: the flock first, then those that were sold or
// died. A press opens its page over this list, and back leads to the next one.
export function PickSheepForReportScreen() {
  const { t } = useTranslation("reports");
  const router = useRouter();
  const goBack = useGoBack("/farm/reports");
  const { animals } = useFlock();
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  // One that is being deleted on this phone waits to be put back first.
  const known = animals?.filter((animal) => !animal.refused?.removal);

  return (
    <Screen>
      <SheepPicker
        title={t("sheep.pick")}
        banner={<SyncBanner />}
        animals={known && [...known.filter((animal) => animal.status === "alive"), ...known.filter((animal) => animal.status !== "alive")]}
        today={today}
        onPick={(animal) => router.push({ pathname: "/farm/reports/sheep-page", params: { id: animal.id } })}
        onClose={goBack}
      />
    </Screen>
  );
}

// How long the picture of an animal is waited for, in milliseconds. The page is made without it after that.
const pictureWait = 10000;

// One sheep on paper, for a buyer or for the vet. Opened from the list of the
// reports and from the profile of the animal: back leads to where one came from.
export function SheepReportScreen() {
  const { t } = useTranslation("reports");
  const { t: tSheep } = useTranslation("sheep");
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const sheepId = typeof id === "string" && id !== "" ? id : null;
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  const sheep = useSheepReport(sheepId, today);
  const [reader, setReader] = useState<Reader>("buyer");
  // The page that was made has no photo although the animal has one.
  const [withoutPhoto, setWithoutPhoto] = useState(false);
  const photoOf = usePhotoOf();
  const about = useAbout();
  const file = useReportFile(`${sheepId ?? "no animal"} ${reader}`, sheep);

  const makePage = (animal: SheepReport) => {
    void file.make("pdf", async () => {
      const photo = await photoOf(animal);
      setWithoutPhoto(photo === null && animal.photoPath !== null);
      const now = about();
      return asPdf(sheepPdf(animal, { ...now, reader, photo }), now);
    });
  };

  return (
    <ReportFrame
      title={t("sheep.title")}
      pdfLabel={t("sheep.check")}
      above="/farm/reports/sheep"
      report={file}
      note={withoutPhoto ? t("sheep.photoMissing") : undefined}
      // Of an animal that the farm does not have, more has to be said than that something was refused.
      unsettled={sheep?.isRefused ? { ...sheep.unsettled, refused: 0 } : sheep?.unsettled}
      onPdf={sheep ? () => makePage(sheep) : undefined}>
      {sheep === undefined ? null : sheep === null ? (
        <EmptyState icon="sheep" title={tSheep("gone.title")} text={tSheep("gone.text")}>
          <Button variant="soft" label={tSheep("gone.back")} onPress={() => router.replace("/animals")} />
        </EmptyState>
      ) : (
        <>
          {sheep.isRefused ? (
            <>
              <RefusedChanges />
              <Banner tone="danger" icon="alert" text={t("sheep.refused")} />
            </>
          ) : null}
          <WhoseRow sheep={sheep} today={today} />
          {sheep.hold ? <HoldBanner hold={sheep.hold} /> : null}
          <FieldGroup label={t("sheep.reader")}>
            <SegmentedControl<Reader>
              accessibilityLabel={t("sheep.reader")}
              segments={(["buyer", "vet"] as const).map((value) => ({ value, label: t(`sheep.readers.${value}`) }))}
              value={reader}
              onChange={setReader}
            />
          </FieldGroup>
          <View className="gap-0.5" testID="report-version">
            <AppText variant="strong">{t(`sheep.versions.${reader}`)}</AppText>
            <AppText variant="description" color="muted">
              {t(`sheep.holds.${reader}`)}
            </AppText>
          </View>
          {/* What was typed beside a care goes along with it, and nobody has read it for that. */}
          {reader === "vet" ? <Banner tone="warn" icon="alert" title={t("sheep.notesTitle")} text={t("sheep.notesText")} /> : null}
        </>
      )}
    </ReportFrame>
  );
}

// An animal that must not be sold yet: whoever is about to give its page to a buyer sees it first.
function HoldBanner({ hold }: { hold: Hold }) {
  const { t, i18n } = useTranslation("reports");
  const { t: tSheep } = useTranslation("sheep");
  const title = hold.until === null ? tSheep("health.doNotSell") : tSheep("health.saleHold", { date: formatCalendarDay(hold.until, i18n.language) });

  return <Banner tone="danger" icon="alert" title={title} text={hold.toCheck ? tSheep("health.reviewHold") : t("sheep.holdSaid")} />;
}

// The animal the page is about, as the lists show it.
function WhoseRow({ sheep, today }: { sheep: SheepReport; today: string }) {
  const stageWords = useStageWords();
  const leftWords = useLeftWords();
  const photoUri = useSheepPhotoUri(sheep.photoPath);

  return <Row leading={<Thumb icon="sheep" photoUri={photoUri} />} title={titleOf(sheep)} description={leftWords(sheep) ?? stageWords(sheep, today)} />;
}

// The picture that goes into the page. A farm with a poor connection is not kept waiting for it.
function usePhotoOf() {
  const database = useDatabase();
  const { user } = useAuth();
  const { lastResult } = useSync();

  return async ({ photoPath }: SheepReport): Promise<string | null> => {
    if (photoPath === null || !user) {
      return null;
    }
    const waited = new Promise<null>((resolve) => setTimeout(() => resolve(null), pictureWait));
    // It is asked for as long as nothing says that there is no connection: the first sync may still be under way.
    return Promise.race([pictureInPage(database, photoPath, lastResult?.ok !== false, user.id).catch(() => null), waited]);
  };
}
