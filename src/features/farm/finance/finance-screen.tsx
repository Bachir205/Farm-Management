import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { NothingYet } from "@/features/farm/nothing-yet";
import { RefusedChanges } from "@/features/farm/refused-changes";
import { SpeciesSwitcher } from "@/features/farm/species-switcher";
import { SyncBanner } from "@/features/sync/sync-banner";
import { usePullToSync } from "@/features/sync/use-pull-to-sync";
import { dayOf } from "@/lib/calendar-date";
import { formatMonthTitle, formatMoney, formatSignedMoney } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { ActionBar, AppText, BackHeader, Badge, Button, Card, FilterChips, Icon, IconButton, ProgressBar, Row, Screen, Tabs } from "@/lib/ui";

import { AnimalsMoney } from "./animals-money";
import {
  byCategory,
  byMonth,
  debtsOf,
  firstMonthOf,
  linesFor,
  linesOfTheFarm,
  monthBeside,
  monthOf,
  owedInAll,
  totalsOf,
  type Missing,
  type MoneyKind,
  type MoneyLine,
} from "./finance-records";
import { iconOf, inOneLine, useCategoryWords } from "./finance-words";
import { MoneyCard } from "./money-card";
import { MoneyLines } from "./money-lines";
import { OwnerOnly } from "./owner-only";
import { PeriodSwitcher } from "./period-switcher";
import { useAllMissing, useAllMoney, useMissing, useSales } from "./use-finance";

const views = ["month", "year", "animals"] as const;
type View_ = (typeof views)[number];

// The money of the farm, for its owner: what is left of a month, where it came
// from and where it went, and every entry behind it; the months of a year side
// by side; and what each animal cost and brought in. Which one, and of which
// month, is in the address (`view`, `month`).
export function FinanceScreen() {
  return (
    <OwnerOnly>
      <Finance />
    </OwnerOnly>
  );
}

function Finance() {
  const { t } = useTranslation("finance");
  const { t: tCommon } = useTranslation("common");
  const { t: tReports } = useTranslation("reports");
  const router = useRouter();
  const goBack = useGoBack("/farm");
  const { farm, species } = useFarm();
  const { view: askedView, month: askedMonth } = useLocalSearchParams<{ view?: string | string[]; month?: string | string[] }>();
  const view = views.find((one) => one === askedView) ?? "month";
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  const thisMonth = monthOf(today);
  // A month that is still to come has nothing to show.
  const month = typeof askedMonth === "string" && /^\d{4}-\d{2}$/.test(askedMonth) && askedMonth < thisMonth ? askedMonth : thisMonth;
  const lines = useAllMoney();
  const missing = useAllMissing();
  const { refreshControl } = usePullToSync();
  const shown = lines ? linesFor(lines, species) : [];
  // An amount that nobody has said yet leads as far back as one that is known: it is completed from its month.
  const first = lines ? firstMonthOf(lines, today, missing ?? []) : thisMonth;

  return (
    <Screen>
      <BackHeader
        title={t("title")}
        subtitle={farm?.name}
        backLabel={tCommon("back")}
        onBack={goBack}
        trailing={
          // What is shown, as a file to print or to send.
          view === "animals" ? undefined : (
            <IconButton
              icon="file"
              accessibilityLabel={tReports("money.title")}
              onPress={() => router.push({ pathname: "/farm/reports/money", params: { period: view === "year" ? month.slice(0, 4) : month } })}
            />
          )
        }
      />
      <SyncBanner />
      <ScrollView contentContainerClassName="gap-3 px-5 pb-6 pt-1.5" refreshControl={refreshControl}>
        <RefusedChanges />
        <SpeciesSwitcher includeAll />
        <Tabs<View_>
          accessibilityLabel={t("views.label")}
          value={view}
          onChange={(chosen) => router.setParams({ view: chosen })}
          tabs={views.map((value) => ({ value, label: t(`views.${value}`) }))}
        />
        {lines == null || missing == null ? null : view === "animals" ? (
          <AnimalsMoney />
        ) : view === "year" ? (
          <YearView
            lines={shown}
            missing={missing}
            year={Number(month.slice(0, 4))}
            first={first}
            last={thisMonth}
            onOpen={(chosen) => router.setParams(chosen)}
          />
        ) : (
          <MonthView
            key={month}
            lines={shown}
            all={lines}
            month={month}
            first={first}
            today={today}
            onMonth={(chosen) => router.setParams({ month: chosen })}
          />
        )}
      </ScrollView>
      {view === "month" ? (
        <ActionBar>
          <Button
            sharesLine
            icon="minus-circle"
            label={t("add.expense")}
            onPress={() => router.push({ pathname: "/farm/finance/entry", params: { kind: "expense" } })}
          />
          <Button
            sharesLine
            variant="soft"
            icon="plus-circle"
            label={t("add.income")}
            onPress={() => router.push({ pathname: "/farm/finance/entry", params: { kind: "income" } })}
          />
        </ActionBar>
      ) : null}
    </Screen>
  );
}

type MonthViewProps = {
  // The lines of the species that was chosen, and all of them.
  lines: readonly MoneyLine[];
  all: readonly MoneyLine[];
  month: string;
  first: string;
  today: string;
  onMonth: (month: string) => void;
};

function MonthView({ lines, all, month, first, today, onMonth }: MonthViewProps) {
  const { t, i18n } = useTranslation("finance");
  const { t: tCommon } = useTranslation("common");
  const { species } = useFarm();
  const [filter, setFilter] = useState<"all" | MoneyKind>("all");
  const inMonth = (line: MoneyLine) => monthOf(line.day) === month;
  const own = lines.filter(inMonth);
  const leftOut = species === "all" ? [] : linesOfTheFarm(all).filter(inMonth);
  const listed = own.filter((line) => filter === "all" || line.kind === filter);

  return (
    <>
      <View className="gap-1">
        <PeriodSwitcher
          title={formatMonthTitle(month, i18n.language, true)}
          previousLabel={tCommon("date.previousMonth")}
          nextLabel={tCommon("date.nextMonth")}
          onPrevious={month > first ? () => onMonth(monthBeside(month, -1)) : undefined}
          onNext={month < monthOf(today) ? () => onMonth(monthBeside(month, 1)) : undefined}
        />
        <MoneyCard totals={totalsOf(own)} />
      </View>
      {leftOut.length > 0 ? (
        <AppText variant="description" color="muted">
          {t("wholeFarm", { amount: formatSignedMoney(totalsOf(leftOut).result, i18n.language) })}
        </AppText>
      ) : null}
      <StillOwed />
      <ToComplete period={month} />
      {own.length === 0 ? (
        <NothingYet icon="wallet" title={t("empty.title")} text={t("empty.text")} />
      ) : (
        <>
          <Categories title={t("whereFrom")} lines={own} kind="income" />
          <Categories title={t("whereTo")} lines={own} kind="expense" />
          <AppText variant="subtitle" accessibilityRole="header" className="pt-1">
            {t("entries")}
          </AppText>
          {own.some((line) => line.kind === "income") && own.some((line) => line.kind === "expense") ? (
            <FilterChips<"all" | MoneyKind>
              accessibilityLabel={t("filters.label")}
              filters={(["all", "income", "expense"] as const).map((value) => ({ value, label: t(`filters.${value}`) }))}
              value={filter}
              onChange={setFilter}
            />
          ) : null}
          <MoneyLines key={filter} lines={listed} today={today} />
        </>
      )}
    </>
  );
}

// What the buyers still owe, whatever the month, with the way to who they are.
function StillOwed() {
  const { t, i18n } = useTranslation("finance");
  const router = useRouter();
  const read = useSales();
  const debts = read ? debtsOf(read.sales) : [];

  if (!read || debts.length === 0) {
    return null;
  }
  const count = debts.reduce((sum, debt) => sum + debt.sales.length, 0);
  return (
    <Row
      leading={<Badge tone="warn" icon="clock" />}
      title={t("owed.entry", { amount: formatMoney(owedInAll(read.sales), i18n.language) })}
      description={inOneLine([
        t("owed.sales", { count }),
        debts
          .map((debt) => debt.buyer?.trim())
          .filter(Boolean)
          .slice(0, 3)
          .join(", "),
      ])}
      trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
      onPress={() => router.push("/farm/finance/owed")}
    />
  );
}

// How many amounts of the month, or of the year, are not known, with the way to them.
function ToComplete({ period }: { period: string }) {
  const { t } = useTranslation("finance");
  const router = useRouter();
  const missing = useMissing(period);

  if (!missing || missing.length === 0) {
    return null;
  }
  return (
    <Row
      leading={<Badge tone="warn" icon="alert" />}
      title={t("missing.entry", { count: missing.length })}
      description={t("missing.entryText")}
      trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
      onPress={() => router.push({ pathname: "/farm/finance/missing", params: { month: period } })}
    />
  );
}

// One side of the money, category by category, the largest first, each with its part of the whole.
function Categories({ title, lines, kind }: { title: string; lines: readonly MoneyLine[]; kind: MoneyKind }) {
  const { i18n } = useTranslation();
  const categoryWords = useCategoryWords();
  const sums = byCategory(lines, kind);
  const whole = sums.reduce((sum, one) => sum + one.amount, 0);

  if (sums.length === 0) {
    return null;
  }
  return (
    <Card className="gap-3" testID={`money-${kind}`}>
      <AppText variant="strong" accessibilityRole="header">
        {title}
      </AppText>
      {sums.map(({ category, amount }) => (
        <View key={category} className="flex-row gap-3">
          <View className="pt-0.5">
            <Icon name={iconOf(category)} size={20} color={colors["ink-2"]} />
          </View>
          <View className="flex-1 gap-1.5">
            <View className="flex-row flex-wrap items-baseline justify-between gap-x-3">
              <AppText variant="body" className="shrink">
                {categoryWords(kind, category)}
              </AppText>
              <AppText variant="strong" className="ml-auto">
                {formatMoney(amount, i18n.language)}
              </AppText>
            </View>
            <ProgressBar value={amount / whole} tone={kind === "income" ? "ok" : "warn"} accessibilityLabel={categoryWords(kind, category)} />
          </View>
        </View>
      ))}
    </Card>
  );
}

type YearViewProps = {
  lines: readonly MoneyLine[];
  // All that is to complete, of every year.
  missing: readonly Missing[];
  year: number;
  // The first and the last month that can have any.
  first: string;
  last: string;
  onOpen: (chosen: { view?: View_; month: string }) => void;
};

// The months of a year, the last one first, each with what was left of it and what is
// still to complete. A press opens one.
function YearView({ lines, missing, year, first, last, onOpen }: YearViewProps) {
  const { t, i18n } = useTranslation("finance");
  const ofYear = lines.filter((line) => line.day.startsWith(`${year}-`));
  const missingIn = (period: string) => missing.filter((one) => "day" in one && one.day.startsWith(`${period}-`)).length;
  const months = byMonth(ofYear, year, last).filter((month) => month.month >= first);
  // The same month of another year, or the first or the last one there is.
  const beside = (years: number) => {
    const asked = `${year + years}-12`;
    return asked > last ? last : asked;
  };

  return (
    <>
      <View className="gap-1">
        <PeriodSwitcher
          title={String(year)}
          previousLabel={t("previousYear")}
          nextLabel={t("nextYear")}
          onPrevious={year > Number(first.slice(0, 4)) ? () => onOpen({ month: beside(-1) }) : undefined}
          onNext={year < Number(last.slice(0, 4)) ? () => onOpen({ month: beside(1) }) : undefined}
        />
        <MoneyCard totals={totalsOf(ofYear)} />
      </View>
      <ToComplete period={String(year)} />
      {ofYear.length === 0 && missingIn(String(year)) === 0 ? (
        <NothingYet icon="wallet" title={t("year.empty.title", { year })} text={t("year.empty.text")} />
      ) : (
        <>
          <AppText variant="subtitle" accessibilityRole="header" className="pt-1">
            {t("year.months")}
          </AppText>
          <View className="gap-2">
            {months.map(({ month, income, expenses, result }) => (
              <Row
                key={month}
                compact
                title={formatMonthTitle(month, i18n.language, false)}
                description={
                  [
                    ...(income === 0 && expenses === 0
                      ? []
                      : [`${t("income")} ${formatMoney(income, i18n.language)}`, `${t("expenses")} ${formatMoney(expenses, i18n.language)}`]),
                    ...(missingIn(month) > 0 ? [t("missing.entry", { count: missingIn(month) })] : []),
                  ].join("\n") || undefined
                }
                beside={
                  <AppText variant="strong" color={result > 0 ? "primary" : result < 0 ? "danger" : "muted"} className="ml-auto">
                    {formatSignedMoney(result, i18n.language)}
                  </AppText>
                }
                trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
                onPress={() => onOpen({ view: "month", month })}
              />
            ))}
          </View>
        </>
      )}
    </>
  );
}
