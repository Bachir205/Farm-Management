import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { RefreshControl, ScrollView } from "react-native";

import { SyncBanner, UpToDateChip } from "@/features/sync/sync-banner";
import { useSync } from "@/features/sync/sync-context";
import { dayOf } from "@/lib/calendar-date";
import { useOnScreenFocus } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { Screen, ScreenHeader } from "@/lib/ui";

import { useFarm } from "../farm-context";
import { RefusedChanges } from "../refused-changes";
import { useSetupProgress } from "../setup-progress";
import { SpeciesSwitcher } from "../species-switcher";
import { greetingKey } from "./greeting";
import { HomeDashboard } from "./home-dashboard";
import { SetupChecklist } from "./setup-checklist";

// Home of the farm: the first-day checklist until every step is done, then the
// key flock numbers and today's tasks and reminders (money joins with Finance).
export function HomeScreen() {
  const { t } = useTranslation("home");
  const { t: tFarm } = useTranslation("farm");
  const router = useRouter();
  const { farm } = useFarm();
  const { syncNow } = useSync();
  const { ready, allDone } = useSetupProgress();
  // Read the clock when the screen opens or regains focus, not on every render.
  const [greeting, setGreeting] = useState(() => greetingKey(new Date()));
  const [today, setToday] = useState(() => dayOf(new Date()));
  const [pulled, setPulled] = useState(false);

  useOnScreenFocus(() => {
    const now = new Date();
    setGreeting(greetingKey(now));
    setToday(dayOf(now));
    void syncNow();
  });

  const readAgain = async () => {
    setPulled(true);
    await syncNow();
    setPulled(false);
  };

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
      <ScrollView
        contentContainerClassName="gap-3 px-5 pb-6 pt-1.5"
        refreshControl={<RefreshControl refreshing={pulled} onRefresh={readAgain} colors={[colors.primary]} tintColor={colors.primary} />}>
        <RefusedChanges />
        <SpeciesSwitcher includeAll />
        {!ready ? null : allDone ? <HomeDashboard today={today} /> : <SetupChecklist />}
      </ScrollView>
    </Screen>
  );
}
