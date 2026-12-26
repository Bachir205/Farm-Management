import { useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView } from "react-native";

import { NothingYet } from "@/features/farm/nothing-yet";
import { titleOf } from "@/features/sheep/sheep-words";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayOf } from "@/lib/calendar-date";
import { formatMoney, formatMonthTitle, formatNearDay } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { BackHeader, Badge, Icon, Row, Screen, type IconName } from "@/lib/ui";

import { monthOf, type Missing } from "./finance-records";
import { OwnerOnly } from "./owner-only";
import { useMissing } from "./use-finance";

const icons: Record<Missing["type"], IconName> = {
  feed: "sack",
  supply: "fuel",
  bought: "sheep",
  sold: "tag",
  noDay: "calendar",
  outdated: "clock",
  overpaid: "alert",
  payment: "wallet",
};

// Where each thing is completed.
function placeOf(missing: Missing): Href {
  switch (missing.type) {
    case "feed":
      return { pathname: "/farm/feed/movement", params: { id: missing.id } };
    case "supply":
      return { pathname: "/farm/supplies/record", params: { id: missing.id } };
    case "bought":
    case "noDay":
      return { pathname: "/farm/finance/bought", params: { id: missing.sheep.id, part: "purchase" } };
    case "sold":
    case "outdated":
      return { pathname: "/farm/finance/sold", params: { id: missing.sheep.id } };
    case "overpaid":
      return { pathname: "/farm/finance/sale", params: { id: missing.sheep.id } };
    case "payment":
      return { pathname: "/farm/finance/payment", params: { id: missing.payment.id } };
  }
}

// What keeps the money of a month from being whole: a purchase that a worker
// noted, without its cost, a sheep without its price, a payment whose sale is
// gone. A press opens the place where it is completed, and it then leaves the list.
export function MissingScreen() {
  return (
    <OwnerOnly>
      <ToComplete />
    </OwnerOnly>
  );
}

function ToComplete() {
  const { t, i18n } = useTranslation("finance");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/farm/finance");
  const { month: asked } = useLocalSearchParams<{ month?: string | string[] }>();
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  const month = typeof asked === "string" && /^\d{4}-\d{2}$/.test(asked) ? asked : monthOf(today);
  const missing = useMissing(month);

  const date = (day: string) => formatNearDay(day, i18n.language, today);
  const money = (amount: number) => formatMoney(amount, i18n.language);
  const wordsOf = (one: Missing): string => {
    switch (one.type) {
      case "feed":
      case "supply":
        return t("missing.cost", { date: date(one.day) });
      case "bought":
      case "sold":
      case "outdated":
        return t(`missing.${one.type}`, { date: date(one.day) });
      case "noDay":
      case "overpaid":
        return t(`missing.${one.type}`, { amount: money(one.amount) });
      case "payment":
        return t("missing.payment", { amount: money(one.payment.amount) });
    }
  };

  return (
    <Screen>
      <BackHeader title={t("missing.title")} subtitle={formatMonthTitle(month, i18n.language, true)} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {missing == null ? null : missing.length === 0 ? (
        <NothingYet icon="check" title={t("missing.empty.title")} text={t("missing.empty.text")} />
      ) : (
        <ScrollView contentContainerClassName="gap-2 px-5 pb-6 pt-1.5" testID="money-missing">
          {missing.map((one) => (
            <Row
              key={`${one.type} ${"id" in one ? one.id : one.type === "payment" ? one.payment.id : one.sheep.id}`}
              leading={<Badge tone="warn" icon={icons[one.type]} />}
              title={"what" in one ? one.what : titleOf(one.sheep)}
              description={wordsOf(one)}
              trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
              onPress={() => router.push(placeOf(one))}
            />
          ))}
        </ScrollView>
      )}
    </Screen>
  );
}
