import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { NothingYet } from "@/features/farm/nothing-yet";
import { titleOf } from "@/features/sheep/sheep-words";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayOf } from "@/lib/calendar-date";
import { formatMoney, formatNearDay } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { AppText, BackHeader, Badge, Button, Icon, Row, Screen, type BadgeProps } from "@/lib/ui";

import { BalanceCard, BalanceLines } from "./balance-lines";
import { balanceOf, debtsOf, followUpOn, type Sale } from "./finance-records";
import { balancePartsIn, dueWordsIn } from "./finance-words";
import { OwnerOnly } from "./owner-only";
import { useSales } from "./use-finance";

// Who has not paid everything, buyer by buyer: what is due today, what was to be paid before,
// what is still to come, what nobody agreed on a day for, and all of it, never one for the
// other. Then of which sheep and since when. A payment is noted for a buyer, whatever the number
// of their sheep; a press on a sheep shows what was paid of it.
export function OwedScreen() {
  return (
    <OwnerOnly>
      <Owed />
    </OwnerOnly>
  );
}

function Owed() {
  const { t, i18n } = useTranslation("finance");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/farm/finance");
  const { farm } = useFarm();
  const read = useSales();
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  const money = (amount: number) => formatMoney(amount, i18n.language);
  const debts = read ? debtsOf(read.sales) : [];

  return (
    <Screen>
      <BackHeader title={t("owed.title")} subtitle={farm?.name} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {!read ? null : debts.length === 0 ? (
        <NothingYet icon="wallet" title={t("owed.empty.title")} text={t("owed.empty.text")} />
      ) : (
        <ScrollView contentContainerClassName="gap-3 px-5 pb-6 pt-1.5">
          <BalanceCard balance={balanceOf(read.sales, today)} today={today} />
          {debts.map((debt) => {
            const parts = balancePartsIn(t, balanceOf(debt.sales, today), i18n.language, today);
            return (
              <View key={debt.key} className="gap-2 pt-1" testID="owed-buyer">
                <View className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <View className="shrink">
                    <AppText variant="heading" accessibilityRole="header">
                      {debt.buyer?.trim() ?? t("owed.unnamed")}
                    </AppText>
                    <AppText variant="description" color="muted">
                      {t("owed.part", { label: t("owed.total"), amount: money(debt.owed) })}
                    </AppText>
                  </View>
                  <Button
                    variant="soft"
                    size="small"
                    icon="plus"
                    label={t("owed.pay")}
                    className="ml-auto"
                    onPress={() => router.push({ pathname: "/farm/finance/payment", params: { of: debt.key } })}
                  />
                </View>
                {/* Of one day alone the lines of the sheep say it. */}
                {parts.length > 1 || parts[0]?.note ? (
                  <View className="gap-1 pb-1">
                    <BalanceLines parts={parts} />
                  </View>
                ) : null}
                {debt.sales.map((sale) => (
                  <OwedSale key={sale.sheep.id} sale={sale} today={today} />
                ))}
              </View>
            );
          })}
        </ScrollView>
      )}
    </Screen>
  );
}

// What is late is red, what is for today or worth a question stands out, and the rest is quiet.
function badgeOf(sale: Sale, today: string): Pick<BadgeProps, "tone" | "icon"> {
  if (sale.due !== undefined && sale.due < today) {
    return { tone: "danger", icon: "alert" };
  }
  return { tone: (sale.due ?? followUpOn(sale)) <= today ? "warn" : "neutral", icon: "clock" };
}

// One sheep of a buyer: since when, what is left of its price, and by which day it is to be paid.
function OwedSale({ sale, today }: { sale: Sale; today: string }) {
  const { t, i18n } = useTranslation("finance");
  const router = useRouter();
  const money = (amount: number) => formatMoney(amount, i18n.language);
  const date = (day: string) => formatNearDay(day, i18n.language, today);
  const said = [
    t("owed.since", { date: date(sale.day) }),
    t("owed.leftOf", { left: money(sale.owed), price: money(sale.price ?? 0) }),
    dueWordsIn(t, sale, i18n.language, today),
  ];

  return (
    <Row
      compact
      leading={<Badge {...badgeOf(sale, today)} />}
      title={titleOf(sale.sheep)}
      description={said.join("\n")}
      trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
      onPress={() => router.push({ pathname: "/farm/finance/sale", params: { id: sale.sheep.id } })}
    />
  );
}
