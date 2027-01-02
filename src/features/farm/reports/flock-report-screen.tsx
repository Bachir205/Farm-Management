import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { NothingYet } from "@/features/farm/nothing-yet";
import { dayOf } from "@/lib/calendar-date";
import { formatCalendarDay } from "@/lib/i18n/format";
import { useOnScreenFocus } from "@/lib/navigation";

import { monthBeside, monthOf } from "../finance/finance-records";
import { periodTitle } from "../finance/finance-words";
import { PeriodSwitcher } from "../finance/period-switcher";
import { flockExcel, flockPdf, happenedIn, hasFlock } from "./flock-report";
import { BeforeSharing, Contents, ReportFrame } from "./report-frame";
import { wordsIn } from "./report-words";
import { asExcel, asPdf, useAbout, useReport, useReportOf } from "./use-reports";

// The flock as it is today with what happened in a month, as a PDF or as a
// workbook. The month is in the address (`month`). The owner and the workers
// make the same one: it names no price.
export function FlockReportScreen() {
  const { t, i18n } = useTranslation("reports");
  const { t: tCommon } = useTranslation("common");
  const { t: tFinance } = useTranslation("finance");
  const router = useRouter();
  const { month: asked } = useLocalSearchParams<{ month?: string | string[] }>();
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  const thisMonth = monthOf(today);
  const month = typeof asked === "string" && /^\d{4}-\d{2}$/.test(asked) && asked < thisMonth ? asked : thisMonth;
  const source = useReportOf("flock", month, today);
  const { report } = source;
  const about = useAbout();
  const file = useReport(source);
  const show = (chosen: string) => router.setParams({ month: chosen });
  // A farm that has sold every animal still has its months.
  const canMake = report ? hasFlock(report) || report.first < thisMonth : false;

  return (
    <ReportFrame
      title={t("flock.title")}
      above="/farm/reports"
      report={file}
      unsettled={report?.unsettled}
      onPdf={
        report && canMake
          ? () => {
              const now = about();
              void file.make("pdf", () => asPdf(flockPdf(report, now), now));
            }
          : undefined
      }
      onExcel={report && canMake ? () => void file.make("xlsx", () => asExcel(flockExcel(report, about()))) : undefined}>
      {!report ? null : !canMake ? (
        <NothingYet icon="sheep" title={t("noFlock.title")} text={t("noFlock.text")} />
      ) : (
        <>
          <PeriodSwitcher
            title={periodTitle(month, i18n.language)}
            previousLabel={tCommon("date.previousMonth")}
            nextLabel={tCommon("date.nextMonth")}
            onPrevious={month > report.first ? () => show(monthBeside(month, -1)) : undefined}
            onNext={month < thisMonth ? () => show(monthBeside(month, 1)) : undefined}
          />
          <Contents
            title={tFinance("during", { period: periodTitle(month, i18n.language) })}
            lines={happenedIn(report, wordsIn(i18n)).map(({ label, count }) => ({ label, value: String(count) }))}
          />
          {/* The flock and the care that comes are of today, whatever month was chosen. */}
          <Contents
            title={tFinance("asOf", { date: formatCalendarDay(today, i18n.language) })}
            lines={[
              { label: t("flock.inFlock"), value: String(report.counts.all) },
              { label: t("flock.counts.toCome"), value: String(report.toCome.length) },
            ]}
          />
          <BeforeSharing />
        </>
      )}
    </ReportFrame>
  );
}
