import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { RefreshControl, ScrollView } from "react-native";

import { Bell } from "@/features/notifications/bell";
import { SyncBanner, UpToDateNote } from "@/features/sync/sync-banner";
import { useSync } from "@/features/sync/sync-context";
import { dayOf } from "@/lib/calendar-date";
import { useOnScreenFocus } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { Button, Screen, ScreenHeader } from "@/lib/ui";

import { useAuth } from "@/features/auth/auth-context";
import { useLocalQuery } from "@/lib/db/use-local-query";
import { dashboardReady, dashboardTables } from "../farm-records";
import { useFarm } from "../farm-context";
import { RefusedChanges } from "../refused-changes";
import { useSetupProgress } from "../setup-progress";
import { SpeciesSwitcher } from "../species-switcher";
import { greetingKey } from "./greeting";
import { HomeDashboard } from "./home-dashboard";
import { SetupChecklist } from "./setup-checklist";

// Keep setup suggestions below real work. Dismissal belongs to one account and farm.
export function HomeScreen() {
  const { t } = useTranslation("home");
  const { t: tFarm } = useTranslation("farm");
  const router = useRouter();
  const { farm, farmIsWhole } = useFarm();
  const { syncNow } = useSync();
  const { ready, allDone } = useSetupProgress();
  const { user } = useAuth();
  const preference = `farm.setup.${user?.id}.${farm?.id}`;
  const [preferenceChange, updatePreference] = useState<{ key: string; hidden: boolean }>();
  const hidden = preferenceChange?.key === preference ? preferenceChange.hidden : localStorage.getItem(preference) === "hidden";
  const dashboard = useLocalQuery(dashboardTables, (db) => (farm ? dashboardReady(db, farm.id, false) : Promise.resolve(false)), preference);
  const toggle = () => {
    if (hidden) localStorage.removeItem(preference);
    else localStorage.setItem(preference, "hidden");
    updatePreference({ key: preference, hidden: !hidden });
  };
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
        eyebrowEnd={<UpToDateNote />}
        title={farm?.name ?? t("myFarm")}
        // The farms of this person are a screen of the Farm tab: opened from here,
        // the Farm screen is put under it (see "withAnchor" in setup-checklist.tsx).
        onTitlePress={() => router.push("/farm/farms", { withAnchor: true })}
        titleAction={tFarm("farms.change")}
        trailing={<Bell />}
      />
      <SyncBanner />
      <ScrollView
        contentContainerClassName="gap-3 px-5 pb-6 pt-1.5"
        refreshControl={<RefreshControl refreshing={pulled} onRefresh={readAgain} colors={[colors.primary]} tintColor={colors.primary} />}>
        <RefusedChanges />
        <SpeciesSwitcher includeAll />
        {hidden || dashboard.data ? <HomeDashboard key={preference} today={today} /> : null}
        {/* A step that looks open may be done in the part of the farm that is not here yet. */}
        {ready && farmIsWhole && !allDone ? (
          <>
            {!hidden ? <SetupChecklist /> : null}
            <Button variant="ghost" label={t(hidden ? "setup.show" : "setup.hide")} onPress={toggle} />
          </>
        ) : null}
      </ScrollView>
    </Screen>
  );
}
