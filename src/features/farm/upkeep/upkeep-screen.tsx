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
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import { BackHeader, Button, Screen, SectionTitle, Tabs } from "@/lib/ui";

import { upkeepIcons, upkeepPaths } from "./upkeep-paths";
import { upkeepFor } from "./upkeep-records";
import { EntryRow, Stopped } from "./upkeep-rows";
import { useUpkeepOverview } from "./use-upkeep";

// The two sections of the equipment: the tools, and what they run on.
type Section = "equipment" | "supply";

// The equipment of the farm: each tool with where it stands, what asks for
// someone first. A press opens one with its history. What the farm no longer
// uses is under the rest, to be found again. A second section has the fuel, the
// oil and the other supplies, and is named in the address (`tab=supply`). The
// cleaning has a screen of its own (cleaning-screen.tsx).
export function UpkeepScreen() {
  const { t } = useTranslation("upkeep");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const { refreshControl } = usePullToSync();
  const goBack = useGoBack("/farm");
  const { farm, species } = useFarm();
  const { tab } = useLocalSearchParams<{ tab?: string | string[] }>();
  const kind: Section = tab === "supply" ? "supply" : "equipment";
  // What is due is counted on the day the screen is looked at: today, read when it comes into view.
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  const overview = useUpkeepOverview(kind, today);

  const paths = upkeepPaths[kind];
  const open = (itemId: string) => router.push({ pathname: paths.item, params: { id: itemId } });
  const add = () => router.push(paths.form);

  return (
    <Screen>
      <BackHeader title={t("equipment.title")} subtitle={farm?.name} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      <ScrollView contentContainerClassName="gap-3 px-5 pb-6 pt-1.5" refreshControl={refreshControl}>
        <RefusedChanges inUpkeep={kind} />
        <SpeciesSwitcher includeAll />
        <Tabs<Section>
          accessibilityLabel={t("tabs.label")}
          value={kind}
          onChange={(chosen) => router.setParams({ tab: chosen })}
          tabs={[
            { value: "equipment", label: t("tabs.equipment") },
            { value: "supply", label: t("tabs.supply") },
          ]}
        />
        {overview == null ? null : (
          <>
            {overview.inUse.length === 0 ? (
              <NothingYet icon={upkeepIcons[kind]} title={t(`${kind}.empty.title`)} text={t(`${kind}.empty.text`)}>
                <Button icon="plus" label={t(`${kind}.empty.button`)} onPress={add} />
              </NothingYet>
            ) : (
              <>
                <SectionTitle title={t(`${kind}.inUse`)}>
                  <Button variant="ghost" size="small" icon="plus" label={t("add")} onPress={add} />
                </SectionTitle>
                <View className="gap-2.5">
                  {upkeepFor(overview.inUse, species).map((entry) => (
                    <EntryRow
                      key={entry.id}
                      entry={entry}
                      today={today}
                      onOpen={() => open(entry.id)}
                      onCorrect={() => router.push({ pathname: paths.form, params: { id: entry.id } })}
                    />
                  ))}
                </View>
              </>
            )}
            <Stopped title={t(`${kind}.stopped`)} list={upkeepFor(overview.stopped, species)} today={today} onOpen={(entry) => open(entry.id)} />
          </>
        )}
      </ScrollView>
    </Screen>
  );
}
