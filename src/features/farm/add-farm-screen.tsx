import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";

import { SyncBanner } from "@/features/sync/sync-banner";
import { useGoBack } from "@/lib/navigation";
import { BackHeader, FormScrollView, Screen } from "@/lib/ui";

import { FarmWays } from "./setup/farm-ways";

// One more farm for someone who has one: they create it, with or without a
// connection, or join it with the code its owner gave them. The app then
// opens on that farm, and the others stay theirs to come back to.
export function AddFarmScreen() {
  const { t } = useTranslation("farm");
  const { t: tSetup } = useTranslation("farmSetup");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/farm/farms");

  return (
    <Screen>
      <BackHeader title={t("farms.addTitle")} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner offlineText={tSetup("offlineHint")} />
      <FormScrollView aboveTabBar contentContainerClassName="gap-3 px-5 pb-8 pt-1.5">
        {/* The Farm tab is the farm's own screen: it names the new one. */}
        <FarmWays onDone={() => router.dismissTo("/farm")} />
      </FormScrollView>
    </Screen>
  );
}
