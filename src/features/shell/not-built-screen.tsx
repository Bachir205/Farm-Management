import { useTranslation } from "react-i18next";

import { EmptyState, Screen, ScreenHeader, type IconName } from "@/lib/ui";

// Stands in for a tab whose screens are not built yet.
export function NotBuiltScreen({ title, icon }: { title: string; icon: IconName }) {
  const { t } = useTranslation("notBuilt");

  return (
    <Screen>
      <ScreenHeader title={title} />
      <EmptyState icon={icon} title={t("title")} text={t("text")} />
    </Screen>
  );
}
