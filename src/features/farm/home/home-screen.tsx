import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView } from "react-native";

import { SyncBanner, UpToDateChip } from "@/features/sync/sync-banner";
import { Screen, ScreenHeader } from "@/lib/ui";

import { useFarm } from "../farm-context";
import { RefusedChanges } from "../refused-changes";
import { SpeciesSwitcher } from "../species-switcher";
import { greetingKey } from "./greeting";
import { SetupChecklist } from "./setup-checklist";

// Home of the farm. For now it shows the first-day steps. The key numbers,
// today's tasks and the month's money join it as their data becomes available.
export function HomeScreen() {
  const { t } = useTranslation("home");
  const { t: tFarm } = useTranslation("farm");
  const router = useRouter();
  const { farm } = useFarm();
  // Read the clock once when the screen opens, not on every render.
  const [greeting] = useState(() => greetingKey(new Date()));

  return (
    <Screen>
      <ScreenHeader
        eyebrow={t(greeting)}
        title={farm?.name ?? t("myFarm")}
        // The farms of this person are a screen of the Farm tab: opened from here,
        // the Farm screen is put under it (see "withAnchor" in setup-checklist.tsx).
        onTitlePress={() => router.push("/farm/farms", { withAnchor: true })}
        titleAction={tFarm("farms.change")}
        trailing={<UpToDateChip />}
      />
      <SyncBanner />
      <ScrollView contentContainerClassName="gap-3 px-5 pb-6 pt-1.5">
        <RefusedChanges />
        <SpeciesSwitcher includeAll />
        <SetupChecklist />
      </ScrollView>
    </Screen>
  );
}
