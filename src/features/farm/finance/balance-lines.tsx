import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { formatMoney } from "@/lib/i18n/format";
import { AppText, Card, type AppTextProps } from "@/lib/ui";

import type { Balance } from "./finance-records";
import { balancePartsIn, type BalancePart } from "./finance-words";

// What is late is red, and says so. What nobody agreed on a day for never is.
const colors: Record<BalancePart["when"], AppTextProps["color"]> = { late: "danger", today: "ink", coming: "ink", undated: "muted" };

function Line({ label, amount, color, isTotal = false }: { label: string; amount: number; color?: AppTextProps["color"]; isTotal?: boolean }) {
  const { i18n } = useTranslation();

  return (
    <View className="flex-row flex-wrap items-baseline justify-between gap-x-3">
      <AppText variant={isTotal ? "strong" : "body"} color={color} className="shrink">
        {label}
      </AppText>
      <AppText variant="strong" color={color} className="ml-auto">
        {formatMoney(amount, i18n.language)}
      </AppText>
    </View>
  );
}

// What is left to pay, part by part: what is due today, what was to be paid before, each day that
// is still to come, and what has no day, each with its own amount.
export function BalanceLines({ parts }: { parts: readonly BalancePart[] }) {
  return parts.map(({ key, when, label, amount }) => <Line key={key} label={label} amount={amount} color={colors[when]} />);
}

// All that is owed to the farm. What is to be had now comes first, in large, and the total has a
// line of its own: nobody takes the one for the other.
export function BalanceCard({ balance, today }: { balance: Balance; today: string }) {
  const { t, i18n } = useTranslation("finance");
  const parts = balancePartsIn(t, balance, i18n.language, today);
  const [now] = parts.filter(({ when }) => when === "today" || when === "late");
  const others = parts.filter((part) => part !== now);

  return (
    <Card className="gap-2.5" testID="owed-total">
      <View className="gap-0.5">
        <AppText variant="caption" color={now ? colors[now.when] : "muted"}>
          {now ? now.label : t("owed.total")}
        </AppText>
        <AppText variant="number" color={now ? colors[now.when] : "ink"}>
          {formatMoney(now ? now.amount : balance.total, i18n.language)}
        </AppText>
      </View>
      {now === undefined || others.length > 0 ? (
        <View className="gap-1.5 border-t border-line pt-2">
          <BalanceLines parts={others} />
          {now ? <Line label={t("owed.total")} amount={balance.total} isTotal /> : null}
        </View>
      ) : null}
    </Card>
  );
}
