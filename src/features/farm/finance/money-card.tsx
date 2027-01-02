import { useTranslation } from "react-i18next";
import { useWindowDimensions, View } from "react-native";

import { formatMoney, formatSignedMoney } from "@/lib/i18n/format";
import { AppText, PressableCard } from "@/lib/ui";

import type { Totals } from "./finance-records";

// On a phone narrower than this, or with letters larger for its width, two amounts have no room side by side.
const narrowest = 340;

type MoneyCardProps = {
  totals: Totals;
  // What the amounts are, and of what: "Net cash flow · Whole farm".
  title: string;
  // What is to be known beside them: amounts that nobody has said yet.
  note?: string;
  onPress?: () => void;
};

// What came in less what went out, with its sign, and the two sides it comes from. It is no
// profit and no loss: what buyers still owe is not in it, nor what a purchase is worth later on.
export function MoneyCard({ totals, title, note, onPress }: MoneyCardProps) {
  const { t, i18n } = useTranslation("finance");
  const { width, fontScale } = useWindowDimensions();
  const isNarrow = width / fontScale < narrowest;

  const content = (
    <>
      <AppText variant="label" color="muted" testID="money-what">
        {title}
      </AppText>
      <AppText variant="number" testID="money-result">
        {formatSignedMoney(totals.result, i18n.language)}
      </AppText>
      <View className={`mt-0.5 border-t border-line pt-2 ${isNarrow ? "gap-1.5" : "flex-row gap-3"}`}>
        {(
          [
            [t("income"), totals.income],
            [t("expenses"), totals.expenses],
          ] as const
        ).map(([label, amount]) => (
          <View key={label} className={isNarrow ? "" : "flex-1"}>
            <AppText variant="caption" color="muted">
              {label}
            </AppText>
            <AppText variant="strong">{formatMoney(amount, i18n.language)}</AppText>
          </View>
        ))}
      </View>
      {note ? (
        <AppText variant="description" color="warn">
          {note}
        </AppText>
      ) : null}
    </>
  );
  const classes = "gap-1.5 rounded-2xl border border-line bg-card px-4 py-3.5";
  return onPress ? (
    <PressableCard onPress={onPress} testID="money-card" look={classes}>
      {content}
    </PressableCard>
  ) : (
    <View testID="money-card" className={classes}>
      {content}
    </View>
  );
}
