import { useRouter } from "expo-router";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";

import { SyncBanner } from "@/features/sync/sync-banner";
import { useGoBack } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { BackHeader, Badge, Button, Chip, Icon, Row, Screen } from "@/lib/ui";

import { useFarm } from "./farm-context";

// The farms of whoever is signed in: someone can own one and work on another.
// The app is on one of them at a time. A press on another opens the app on
// it: every screen then reads that farm, and what the person is there. Under
// them, the way to one more farm.
export function FarmsScreen() {
  const { t } = useTranslation("farm");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/farm");
  const { farm, farms, openFarm } = useFarm();
  // A second press that comes before the first farm is open must not open another.
  const opening = useRef(false);

  const open = async (farmId: string) => {
    if (opening.current) {
      return;
    }
    if (farmId !== farm?.id) {
      opening.current = true;
      await openFarm(farmId);
      opening.current = false;
    }
    // The Farm tab is the farm's own screen: it now names the one that was chosen.
    router.dismissTo("/farm");
  };

  return (
    <Screen>
      <BackHeader title={t("farms.title")} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      <ScrollView contentContainerClassName="gap-3 px-5 pb-6 pt-1.5">
        <View className="gap-2" testID="my-farms">
          {farms.map((one) => {
            const current = one.id === farm?.id;
            return (
              <Row
                key={one.id}
                leading={<Badge tone={current ? "ok" : "neutral"} icon="home" />}
                title={one.name}
                description={t(`farms.roles.${one.role}`)}
                // The farm the app is on says so in words, not only by its colour.
                beside={current ? <Chip tone="ok" icon="check-circle" label={t("farms.open")} /> : undefined}
                trailing={current ? undefined : <Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
                onPress={() => void open(one.id)}
              />
            );
          })}
        </View>
        <Button variant="soft" icon="plus" label={t("farms.add")} onPress={() => router.push("/farm/add")} />
      </ScrollView>
    </Screen>
  );
}
