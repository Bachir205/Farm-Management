import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { NothingYet } from "@/features/farm/nothing-yet";
import { dayOf } from "@/lib/calendar-date";
import { formatCalendarDay, formatMoney } from "@/lib/i18n/format";
import { useOnScreenFocus } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { Badge, Icon, Row, SegmentedControl } from "@/lib/ui";

import { isYear, monthBeside, monthOf, owedInAll } from "../finance/finance-records";
import { cashFlowWordsIn, periodTitle } from "../finance/finance-words";
import { MoneyCard } from "../finance/money-card";
import { OwnerOnly } from "../finance/owner-only";
import { PeriodSwitcher } from "../finance/period-switcher";
import { hasMoney, moneyExcel, moneyPdf } from "./money-report";
import { Contents, ReportFrame } from "./report-frame";
import { asExcel, asPdf, useAbout, useReport, useReportOf } from "./use-reports";

// The money of a month or of a year, as a PDF or as a workbook: which one is in
// the address (`period`, "2026-12" or "2026"). Before it is made, the screen
// says what it will hold, and what is still to complete.
export function MoneyReportScreen() {
  return (
    <OwnerOnly>
      <MoneyReportPage />
    </OwnerOnly>
  );
}

function MoneyReportPage() {
  const { t, i18n } = useTranslation("reports");
  const { t: tCommon } = useTranslation("common");
  const { t: tFinance } = useTranslation("finance");
  const router = useRouter();
  const { period: asked } = useLocalSearchParams<{ period?: string | string[] }>();
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  const thisMonth = monthOf(today);
  // A period that is still to come has nothing to say.
  const period = typeof asked === "string" && /^\d{4}(-\d{2})?$/.test(asked) && asked <= thisMonth ? asked : thisMonth;
  const year = isYear(period);
  const source = useReportOf("money", period, today);
  const { report } = source;
  const about = useAbout();
  const file = useReport(source);
  const show = (chosen: string) => router.setParams({ period: chosen });

  const first = year ? report?.first.slice(0, 4) : report?.first;
  const last = year ? thisMonth.slice(0, 4) : thisMonth;
  const beside = (step: number) => (year ? String(Number(period) + step) : monthBeside(period, step));
  // The month to show of a year: the last one that has begun.
  const monthIn = (chosen: string) => (`${chosen}-12` < thisMonth ? `${chosen}-12` : thisMonth);
  const sales = report?.debts.flatMap((debt) => debt.sales) ?? [];
  const canMake = report ? hasMoney(report) : false;

  return (
    <ReportFrame
      title={t("money.title")}
      above="/farm/reports"
      report={file}
      unsettled={report?.unsettled}
      onPdf={
        report && canMake
          ? () => {
              const now = about();
              void file.make("pdf", () => asPdf(moneyPdf(report, now), now));
            }
          : undefined
      }
      onExcel={report && canMake ? () => void file.make("xlsx", () => asExcel(moneyExcel(report, about()))) : undefined}>
      <SegmentedControl<"month" | "year">
        accessibilityLabel={t("period.label")}
        segments={[
          { value: "month", label: t("period.month") },
          { value: "year", label: t("period.year") },
        ]}
        value={year ? "year" : "month"}
        onChange={(chosen) => show(chosen === "year" ? period.slice(0, 4) : year ? monthIn(period) : period)}
      />
      <PeriodSwitcher
        title={periodTitle(period, i18n.language)}
        previousLabel={year ? tFinance("previousYear") : tCommon("date.previousMonth")}
        nextLabel={year ? tFinance("nextYear") : tCommon("date.nextMonth")}
        onPrevious={first !== undefined && period > first ? () => show(beside(-1)) : undefined}
        onNext={period < last ? () => show(beside(1)) : undefined}
      />
      {!report ? null : !canMake ? (
        <NothingYet icon="wallet" title={t("noMoney.title")} text={t("noMoney.text")} />
      ) : (
        <>
          <MoneyCard title={cashFlowWordsIn(tFinance, "all")} totals={report.totals} />
          <Contents
            title={tFinance("during", { period: periodTitle(period, i18n.language) })}
            lines={[{ label: t("entries"), value: String(report.lines.length) }]}
          />
          {report.missing.length > 0 ? (
            <Row
              leading={<Badge tone="warn" icon="alert" />}
              title={tFinance("missing.entry", { count: report.missing.length })}
              description={tFinance("missing.entryText")}
              trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
              onPress={() => router.push({ pathname: "/farm/finance/missing", params: { month: period } })}
            />
          ) : null}
          {/* What is owed today is no part of a month that is over: it has its own day. */}
          {sales.length > 0 ? (
            <Contents
              title={tFinance("asOf", { date: formatCalendarDay(today, i18n.language) })}
              lines={[{ label: tFinance("owed.title"), value: formatMoney(owedInAll(sales), i18n.language) }]}
              note={t("money.anyDate")}
            />
          ) : null}
        </>
      )}
    </ReportFrame>
  );
}
