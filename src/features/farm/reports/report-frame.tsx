import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { RefusedChanges } from "@/features/farm/refused-changes";
import { SyncBanner } from "@/features/sync/sync-banner";
import type { FileKind } from "@/lib/files/made-files";
import { useGoBack } from "@/lib/navigation";
import { ActionBar, AppText, BackHeader, Banner, Button, Card, EmptyState, FormScrollView, Screen } from "@/lib/ui";
import type { Waiting } from "@/lib/sync/local-changes";
import type { Href } from "expo-router";

import { ReadyFile } from "./ready-file";
import type { useReport } from "./use-reports";

type ReportFrameProps = {
  title: string;
  // What the button of the PDF says, where it is more than the name of the file.
  pdfLabel?: string;
  // Where the back arrow leads when the app was opened straight on this screen.
  above: Href;
  report: Pick<ReturnType<typeof useReport>, "making" | "failed" | "file" | "note" | "isOutdated" | "stands">;
  // What the two buttons make. Without one its button is not there, and without any there is nothing to make yet.
  onPdf?: () => void;
  onExcel?: () => void;
  // What this phone says of these things that the farm has not taken.
  unsettled?: Waiting;
  children: ReactNode;
};

// The frame of the screens that make a report: what it will say, the buttons
// that make it, and the file once it is there. A phone that has not received
// the whole farm yet makes none: a part of it would be missing, and nobody would know.
// What was refused is not in the report: that is said before it is made, with the way to
// settle it, and so is what no other phone has yet.
export function ReportFrame({ title, pdfLabel, above, report, onPdf, onExcel, unsettled, children }: ReportFrameProps) {
  const { t } = useTranslation("reports");
  const { t: tCommon } = useTranslation("common");
  const goBack = useGoBack(above);
  const { farm, farmIsWhole } = useFarm();
  const { making, failed, note, isOutdated, stands } = report;
  // What was made of a farm that this phone may have only a part of by now is not given away either.
  const file = farmIsWhole ? report.file : null;
  const button = (kind: FileKind) => ({ loading: making === kind, disabled: making !== null && making !== kind });

  return (
    <Screen>
      <BackHeader title={title} subtitle={farm?.name} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {/* The file that was made appears at the end: this kind of scrolling brings it into view. */}
      <FormScrollView aboveTabBar contentContainerClassName="gap-3 px-5 pb-6 pt-1.5">
        {farmIsWhole && unsettled && unsettled.refused > 0 ? (
          <>
            <RefusedChanges />
            <Banner tone="warn" icon="alert" text={t("page.refused", { count: unsettled.refused })} />
          </>
        ) : null}
        {farmIsWhole ? children : <EmptyState icon="clock" title={t("notWhole.title")} text={t("notWhole.text")} />}
        {farmIsWhole && unsettled && unsettled.waiting > 0 ? (
          <Banner tone="neutral" icon="clock" text={t("page.waiting", { count: unsettled.waiting })} />
        ) : null}
        {failed ? <Banner tone="warn" icon="alert" text={t("failed")} /> : null}
        {isOutdated ? <Banner tone="warn" icon="refresh" text={t("file.outdated")} /> : null}
        {file ? <ReadyFile key={file.uri} file={file} note={note} stands={() => stands(file)} /> : null}
      </FormScrollView>
      {farmIsWhole && (onPdf || onExcel) ? (
        <ActionBar>
          {onPdf ? <Button sharesLine icon="file" label={pdfLabel ?? t("pdf")} {...button("pdf")} onPress={onPdf} /> : null}
          {onExcel ? <Button sharesLine variant="soft" icon="table" label={t("excel")} {...button("xlsx")} onPress={onExcel} /> : null}
        </ActionBar>
      ) : null}
    </Screen>
  );
}

// What the report will have in it, one thing a line with how much there is of it. The title says
// of when: what happened in the period that was chosen is never beside what is so today.
export function Contents({ title, lines, note }: { title: string; lines: readonly { label: string; value: string }[]; note?: string }) {
  return (
    <Card className="gap-2" testID="report-holds">
      <AppText variant="strong" accessibilityRole="header">
        {title}
      </AppText>
      {lines.map(({ label, value }) => (
        <View key={label} className="flex-row flex-wrap items-baseline justify-between gap-x-3">
          <AppText variant="body" className="shrink">
            {label}
          </AppText>
          <AppText variant="strong" className="ml-auto">
            {value}
          </AppText>
        </View>
      ))}
      {note ? (
        <AppText variant="description" color="muted">
          {note}
        </AppText>
      ) : null}
    </Card>
  );
}

// What the reports without a price leave out, and what they do not: a note can say anything.
// Whoever gives one away reads it first.
export function BeforeSharing() {
  const { t } = useTranslation("reports");

  return <Banner tone="neutral" icon="info" title={t("sharing.title")} text={t("sharing.text")} />;
}
