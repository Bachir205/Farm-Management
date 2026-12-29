import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { formatCalendarDay, formatNearDay, formatNumber, formatSigned, formatStretch } from "@/lib/i18n/format";
import colors from "@/lib/theme/colors.json";
import { AppText, Button, Card, Icon, LineChart } from "@/lib/ui";

import type { SheepProfile } from "./sheep-records";

export type WeightCardProps = {
  profile: SheepProfile;
  // Today, in the server's words: a day of this year is written without its year.
  today: string;
  onAdd: () => void;
  onOpenAll: () => void;
};

// The weight of an animal, on its profile: the last one noted with the day it
// was weighed and the change since the weighing before, the curve of all of
// them, the way to note a new one, and the way to the list. An animal that is
// gone keeps its weights to read: a new one is noted for an animal of the flock.
export function WeightCard({ profile, today, onAdd, onOpenAll }: WeightCardProps) {
  const { t, i18n } = useTranslation("sheep");
  const language = i18n.language;
  const weight = profile.lastWeight;
  // An animal that is deleted on this phone waits to be put back: nothing is noted for it meanwhile.
  const canAdd = profile.status === "alive" && !profile.refused?.removal;
  const change = weight?.change ?? null;
  const gained = change !== null && change.kilograms > 0;
  // A curve takes two days: two weights of the same day are one place on it.
  const first = profile.weights.at(0);
  const last = profile.weights.at(-1);
  const curve = first && last && first.day !== last.day ? { first, last, ends: formatStretch(first.day, last.day, language, today) } : null;
  const kilograms = (value: number) => t("weight", { weight: formatNumber(value, language) });

  if (!weight && !canAdd) {
    return null;
  }
  return (
    <Card className="gap-3">
      {weight ? (
        <View className="gap-1">
          <View className="flex-row flex-wrap items-baseline justify-between gap-x-3">
            <View className="flex-row items-baseline gap-2">
              <AppText variant="number">{kilograms(weight.kilograms)}</AppText>
              <AppText variant="description" color="muted">
                {t("profile.weight")}
              </AppText>
            </View>
            <AppText variant="description" color="muted">
              {formatCalendarDay(weight.day, language)}
            </AppText>
          </View>
          {change ? (
            // A gain is green and goes up, a loss is grey and goes down: never the colour alone.
            <View className="flex-row items-center gap-1">
              {change.kilograms === 0 ? null : (
                <Icon name={gained ? "trending-up" : "trending-down"} size={16} color={gained ? colors.primary : colors["ink-2"]} />
              )}
              <AppText variant="description" color={gained ? "primary" : "muted"} className="flex-1">
                {t("weights.changeSince", {
                  change: formatSigned(change.kilograms, language),
                  date: formatNearDay(change.since, language, today),
                })}
              </AppText>
            </View>
          ) : null}
        </View>
      ) : (
        <AppText variant="strong">{t("weights.none")}</AppText>
      )}
      {curve ? (
        <LineChart
          testID="weight-curve"
          points={profile.weights.map((weighed) => ({ day: weighed.day, value: weighed.kilograms }))}
          formatValue={(value) => formatNumber(value, language)}
          describePoint={({ day, value }) => `${formatCalendarDay(day, language)} · ${kilograms(value)}`}
          startLabel={curve.ends.start}
          endLabel={curve.ends.end}
          accessibilityLabel={t("weights.curve", {
            first: kilograms(curve.first.kilograms),
            firstDay: formatNearDay(curve.first.day, language, today),
            last: kilograms(curve.last.kilograms),
            lastDay: formatNearDay(curve.last.day, language, today),
            weighings: profile.weights.length,
          })}
        />
      ) : weight && canAdd ? (
        // Weighed once: what the next weighing brings.
        <AppText variant="description" color="muted">
          {t("weights.oneMore")}
        </AppText>
      ) : null}
      {/* Side by side while both labels fit, one under the other when they do not (a small phone, large text). */}
      <View className="flex-row flex-wrap gap-2.5">
        {canAdd ? <Button className="grow" variant="soft" size="small" icon="plus" label={t("weights.add")} onPress={onAdd} /> : null}
        {profile.weights.length > 0 ? (
          <Button className="grow" variant="ghost" size="small" label={t("weights.all", { count: profile.weights.length })} onPress={onOpenAll} />
        ) : null}
      </View>
    </Card>
  );
}
