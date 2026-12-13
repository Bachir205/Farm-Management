import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";

import { RefusedChanges } from "@/features/farm/refused-changes";
import { SyncBanner } from "@/features/sync/sync-banner";
import { EmptyState, Screen, ScreenHeader, type IconName } from "@/lib/ui";

type NotBuiltScreenProps = {
  title: string;
  icon: IconName;
  // What the tab can already offer, shown under the message.
  children?: ReactNode;
};

// Stands in for a tab whose screens are not built yet.
export function NotBuiltScreen({ title, icon, children }: NotBuiltScreenProps) {
  const { t } = useTranslation("notBuilt");

  return (
    <Screen>
      <ScreenHeader title={title} />
      <SyncBanner />
      <ScrollView contentContainerClassName="pb-6">
        <View className="px-5">
          <RefusedChanges />
        </View>
        <EmptyState icon={icon} title={t("title")} text={t("text")} />
        {children ? <View className="px-5 pt-6">{children}</View> : null}
      </ScrollView>
    </Screen>
  );
}
