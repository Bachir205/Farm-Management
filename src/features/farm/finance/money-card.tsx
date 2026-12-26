import { useTranslation } from "react-i18next";
import { Pressable, useWindowDimensions, View } from "react-native";

import { formatMoney, formatSignedMoney } from "@/lib/i18n/format";
import { AppText, Chip } from "@/lib/ui";

import type { Totals } from "./finance-records";
import { useResultChip } from "./finance-words";

// On a phone narrower than this, or with letters larger for its width, two amounts have no room side by side.
const narrowest = 340;

type MoneyCardProps = {
  totals: Totals;
  // What the amounts are of, when nothing over the card says it.
  title?: string;
  onPress?: () => void;
};

// What is left once everything is counted, with its sign and its word, and the
// two sides it comes from.
export function MoneyCard({ totals, title, onPress }: MoneyCardProps) {
  const { t, i18n } = useTranslation("finance");
  const { width, fontScale } = useWindowDimensions();
  const resultChip = useResultChip();
  const chip = resultChip(totals.result);
  const isNarrow = width / fontScale < narrowest;

  const content = (
    <>
      {title ? (
        <AppText variant="label" color="muted">
          {title}
        </AppText>
      ) : null}
      <View className="flex-row flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <AppText variant="number" testID="money-result">
          {formatSignedMoney(totals.result, i18n.language)}
        </AppText>
        {chip ? <Chip {...chip} /> : null}
      </View>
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
    </>
  );
  const classes = "gap-1.5 rounded-2xl border border-line bg-card px-4 py-3.5";
  return onPress ? (
    <Pressable accessibilityRole="button" onPress={onPress} testID="money-card" className={`${classes} active:opacity-80`}>
      {content}
    </Pressable>
  ) : (
    <View testID="money-card" className={classes}>
      {content}
    </View>
  );
}
