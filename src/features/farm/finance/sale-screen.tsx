import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";

import { titleOf } from "@/features/sheep/sheep-words";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayOf } from "@/lib/calendar-date";
import { formatMoney, formatNearDay } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { ActionBar, AppText, BackHeader, Badge, Button, Card, Chip, EmptyState, Icon, ProgressBar, Row, Screen } from "@/lib/ui";

import type { Sale } from "./finance-records";
import { inOneLine, refusalOfLine } from "./finance-words";
import { OwnerOnly } from "./owner-only";
import { useSales } from "./use-finance";

// One sale: its price, what is still owed of it, and what was received, on the
// day of the sale and since. Opened with the id of the animal.
export function SaleScreen() {
  return (
    <OwnerOnly>
      <OneSale />
    </OwnerOnly>
  );
}

function OneSale() {
  const { t, i18n } = useTranslation("finance");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/farm/finance");
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const read = useSales();
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));

  const sale = read?.sales.find((one) => one.sheep.id === id && one.price !== null);
  const date = (day: string) => formatNearDay(day, i18n.language, today);

  return (
    <Screen>
      <BackHeader title={sale ? titleOf(sale.sheep) : t("sale.title")} subtitle={t("sale.title")} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {!read ? null : !sale ? (
        <EmptyState icon="tag" title={t("sale.gone.title")} text={t("sale.gone.text")}>
          <Button variant="soft" label={t("sale.gone.back")} onPress={() => router.dismissTo("/farm/finance")} />
        </EmptyState>
      ) : (
        <>
          <ScrollView contentContainerClassName="gap-3 px-5 pb-6 pt-1.5">
            <AppText variant="description" color="muted">
              {inOneLine([
                sale.buyer ? t("sale.soldTo", { date: date(sale.day), buyer: sale.buyer }) : t("sale.soldOn", { date: date(sale.day) }),
                sale.due === undefined || sale.owed <= 0 ? null : t(sale.due < today ? "owed.wasDue" : "owed.dueBy", { date: date(sale.due) }),
              ])}
            </AppText>
            <SaleCard sale={sale} />
            <AppText variant="subtitle" accessibilityRole="header" className="pt-1">
              {t("sale.payments")}
            </AppText>
            <View className="gap-2" testID="sale-payments">
              <Row
                compact
                leading={<Badge tone="ok" icon="tag" />}
                title={formatMoney(sale.received, i18n.language)}
                description={inOneLine([t("sale.onTheDay"), date(sale.day)])}
              />
              {/* Those that the server refused come last, to be put right: what is left to pay goes without them. */}
              {[...sale.payments, ...(sale.refusedPayments ?? [])].map((payment) => (
                <Row
                  key={payment.id}
                  compact
                  leading={<Badge tone={payment.refused ? "danger" : "ok"} icon={payment.refused ? "alert" : "plus-circle"} />}
                  title={formatMoney(payment.amount, i18n.language)}
                  description={inOneLine([refusalOfLine(t, payment), date(payment.day), payment.notes])}
                  trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
                  onPress={() => router.push({ pathname: "/farm/finance/payment", params: { id: payment.id } })}
                />
              ))}
            </View>
            <Button
              variant="ghost"
              icon="edit"
              label={t("sale.correct")}
              onPress={() => router.push({ pathname: "/farm/finance/sold", params: { id: sale.sheep.id } })}
            />
          </ScrollView>
          {sale.owed > 0 ? (
            <ActionBar>
              <Button
                className="flex-1"
                icon="plus"
                label={t("owed.pay")}
                onPress={() => router.push({ pathname: "/farm/finance/payment", params: { sale: sale.sheep.id } })}
              />
            </ActionBar>
          ) : null}
        </>
      )}
    </Screen>
  );
}

// What is left to pay of the price, and how far the buyer is.
function SaleCard({ sale }: { sale: Sale }) {
  const { t, i18n } = useTranslation("finance");
  const money = (amount: number) => formatMoney(amount, i18n.language);
  const price = sale.price ?? 0;
  const paid = price - sale.owed;
  const label = sale.owed > 0 ? t("sale.left") : sale.owed < 0 ? t("sale.over") : t("sale.price");

  return (
    <Card className="gap-2.5" testID="sale-card">
      <View className="flex-row flex-wrap items-end justify-between gap-x-3 gap-y-1">
        <View className="gap-0.5">
          <AppText variant="caption" color="muted">
            {label}
          </AppText>
          <AppText variant="number">{money(sale.owed === 0 ? price : Math.abs(sale.owed))}</AppText>
        </View>
        {sale.owed > 0 ? null : <Chip tone={sale.owed < 0 ? "warn" : "ok"} icon={sale.owed < 0 ? "alert" : "check-circle"} label={t("sale.allPaid")} />}
      </View>
      {sale.owed === 0 ? null : (
        <>
          <ProgressBar value={price > 0 ? paid / price : 1} accessibilityLabel={t("sale.paid")} />
          <View className="flex-row flex-wrap gap-x-6 gap-y-1">
            {(
              [
                [t("sale.price"), price],
                [t("sale.paid"), paid],
              ] as const
            ).map(([name, amount]) => (
              <View key={name}>
                <AppText variant="caption" color="muted">
                  {name}
                </AppText>
                <AppText variant="strong">{money(amount)}</AppText>
              </View>
            ))}
          </View>
        </>
      )}
    </Card>
  );
}
