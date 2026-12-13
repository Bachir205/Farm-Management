import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView } from "react-native";

import { NotSentBanner } from "@/features/sync/not-sent-banner";
import { Screen, ScreenHeader } from "@/lib/ui";

import { useFarm } from "../farm-context";
import { SpeciesSwitcher } from "../species-switcher";
import { greetingKey } from "./greeting";
import { SetupChecklist } from "./setup-checklist";

// Home of the farm. For now it shows the first-day steps. The key numbers,
// today's tasks and the month's money join it as their data becomes available.
export function HomeScreen() {
  const { t } = useTranslation("home");
  const { farm } = useFarm();
  // Read the clock once when the screen opens, not on every render.
  const [greeting] = useState(() => greetingKey(new Date()));

  return (
    <Screen>
      <ScreenHeader eyebrow={t(greeting)} title={farm?.name ?? t("myFarm")} />
      <ScrollView contentContainerClassName="gap-3 px-5 pb-6 pt-1.5">
        {/* A farm made without a connection opens here: it is on this phone, and not on the server yet. */}
        <NotSentBanner />
        <SpeciesSwitcher includeAll />
        <SetupChecklist />
      </ScrollView>
    </Screen>
  );
}
