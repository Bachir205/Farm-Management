import { useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { FlatList, View } from "react-native";

import { SyncBanner } from "@/features/sync/sync-banner";
import { formatCalendarDay, formatNumber, formatSigned } from "@/lib/i18n/format";
import { useGoBack } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { ActionBar, AppText, BackHeader, Badge, Button, Card, EmptyState, Icon, Row, Screen } from "@/lib/ui";

import { titleOf } from "./sheep-words";
import { useSheepProfile } from "./use-flock";
import { useSheepWeights } from "./use-weights";
import type { RefusedWeight, WeightRecord } from "./weight-records";

// The space between two weights of the list.
function BetweenRows() {
  return <View className="h-2.5" />;
}

// Every weight of one animal, the latest first, each with the change since the
// weighing before it. A press on a weight opens the form that corrects it,
// where one noted by mistake is removed. Opened from the profile, with the
// animal's id in the address.
export function WeightsScreen() {
  const { t } = useTranslation("sheep");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/animals");
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const sheepId = typeof id === "string" && id !== "" ? id : null;
  const { profile } = useSheepProfile(sheepId);
  const { weights, giveUp } = useSheepWeights(sheepId);

  const add = () => {
    if (sheepId) {
      router.push({ pathname: "/animals/sheep/weight", params: { id: sheepId } });
    }
  };
  const edit = (weightId: string) => {
    if (sheepId) {
      router.push({ pathname: "/animals/sheep/weight", params: { id: sheepId, weight: weightId } });
    }
  };
  // A weight is noted for an animal of the flock: one that is gone keeps its weights, to read and to correct.
  const canAdd = profile != null && profile.status === "alive" && !profile.refused?.removal;

  return (
    <Screen>
      <BackHeader title={t("weights.title")} subtitle={profile ? titleOf(profile) : undefined} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {profile === undefined || weights === undefined ? null : profile === null ? (
        <EmptyState icon="sheep" title={t("gone.title")} text={t("gone.text")}>
          <Button variant="soft" label={t("gone.back")} onPress={() => router.replace("/animals")} />
        </EmptyState>
      ) : (
        <>
          <FlatList
            className="flex-1"
            data={weights}
            keyExtractor={(weight) => weight.id}
            contentContainerClassName="px-5 pb-6 pt-1.5"
            ItemSeparatorComponent={BetweenRows}
            renderItem={({ item: weight }) =>
              weight.refused ? (
                <RefusedWeightCard weight={weight} refused={weight.refused} onCorrect={() => edit(weight.id)} onGiveUp={() => void giveUp(weight.id)} />
              ) : (
                <Weight weight={weight} onOpen={() => edit(weight.id)} />
              )
            }
            ListEmptyComponent={<EmptyState icon="scale" title={t("weights.none")} text={canAdd ? t("weights.emptyText") : undefined} />}
          />
          {canAdd ? (
            <ActionBar>
              <Button className="flex-1" icon="plus" label={t("weights.add")} onPress={add} />
            </ActionBar>
          ) : null}
        </>
      )}
    </Screen>
  );
}

// One weighing: the weight, the day, and what it changed since the one before.
function Weight({ weight, onOpen }: { weight: WeightRecord; onOpen: () => void }) {
  const { t, i18n } = useTranslation("sheep");
  const change = weight.change?.kilograms ?? null;

  return (
    <Row
      title={t("weight", { weight: formatNumber(weight.kilograms, i18n.language) })}
      description={formatCalendarDay(weight.day, i18n.language)}
      trailing={
        <View className="flex-row items-center gap-2.5">
          {change === null ? null : (
            // A gain is green and goes up, a loss is grey and goes down: never the colour alone.
            <View className="flex-row items-center gap-1">
              {change === 0 ? null : (
                <Icon name={change > 0 ? "trending-up" : "trending-down"} size={16} color={change > 0 ? colors.primary : colors["ink-2"]} />
              )}
              <AppText variant="description" color={change > 0 ? "primary" : "muted"}>
                {t("weight", { weight: formatSigned(change, i18n.language) })}
              </AppText>
            </View>
          )}
          <Icon name="edit" size={20} color={colors["ink-2"]} />
        </View>
      }
      onPress={onOpen}
    />
  );
}

// A weight the server would not take as this phone has it: the card says so,
// in red, and offers to correct it or to give it up.
function RefusedWeightCard({
  weight,
  refused,
  onCorrect,
  onGiveUp,
}: {
  weight: WeightRecord;
  refused: RefusedWeight;
  onCorrect: () => void;
  onGiveUp: () => void;
}) {
  const { t, i18n } = useTranslation("sheep");

  return (
    <Card className="gap-3">
      <View className="flex-row items-center gap-3">
        <Badge tone="danger" icon="alert" />
        <View className="flex-1">
          <AppText variant="strong">
            {`${t("weight", { weight: formatNumber(weight.kilograms, i18n.language) })} · ${formatCalendarDay(weight.day, i18n.language)}`}
          </AppText>
          <AppText variant="description" color="danger">
            {t(refused.removal ? "weights.refused.removal" : refused.unborn ? "refused.unborn" : "weights.refused.notSaved")}
          </AppText>
        </View>
      </View>
      {/* Side by side while both labels fit, one under the other when they do not. */}
      <View className="flex-row flex-wrap gap-2.5">
        {refused.removal ? null : <Button className="grow" variant="soft" size="small" icon="edit" label={t("refused.correct")} onPress={onCorrect} />}
        <Button
          className="grow"
          variant={refused.removal ? "soft" : "ghost"}
          size="small"
          label={t(refused.isNew ? "refused.remove" : "refused.undo")}
          onPress={onGiveUp}
        />
      </View>
    </Card>
  );
}
