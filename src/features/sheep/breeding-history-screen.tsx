import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FlatList, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { NothingYet } from "@/features/farm/nothing-yet";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayOf } from "@/lib/calendar-date";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import { BackHeader, Screen } from "@/lib/ui";

import { MatingRow, RefusedMatingCard } from "./sheep-breeding";
import { useMatings } from "./use-breeding";

// The space between two entries of the list.
function BetweenRows() {
  return <View className="h-2" />;
}

// Every mating of the farm, the latest first: what became of each, and the
// ewe it was. A press on one opens the form that corrects it, where one
// recorded by mistake is removed.
export function BreedingHistoryScreen() {
  const { t } = useTranslation("sheep");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/animals");
  const { farm } = useFarm();
  const { matings, giveUp } = useMatings();
  // The days count from today. The clock is read when the screen comes into view, not each time it is drawn.
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));

  const edit = (matingId: string) => router.push({ pathname: "/animals/sheep/mating", params: { id: matingId } });

  return (
    <Screen>
      <BackHeader title={t("breeding.historyTitle")} subtitle={farm?.name} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {matings === undefined ? null : (
        <FlatList
          className="flex-1"
          data={matings}
          keyExtractor={(mating) => mating.id}
          contentContainerClassName="px-5 pb-6 pt-1.5"
          ItemSeparatorComponent={BetweenRows}
          renderItem={({ item: mating }) => (
            <View testID="mating-entry">
              {mating.refused ? (
                <RefusedMatingCard
                  mating={mating}
                  refused={mating.refused}
                  today={today}
                  onCorrect={() => edit(mating.id)}
                  onGiveUp={() => void giveUp(mating.id)}
                />
              ) : (
                <MatingRow mating={mating} today={today} ofRam={false} named onOpen={() => edit(mating.id)} />
              )}
            </View>
          )}
          ListEmptyComponent={<NothingYet icon="heart" title={t("breeding.historyEmpty.title")} text={t("breeding.historyEmpty.text")} />}
        />
      )}
    </Screen>
  );
}
