import { useRouter, type Href } from "expo-router";
import { useTranslation } from "react-i18next";
import { ScrollView } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { RefusedChanges } from "@/features/farm/refused-changes";
import { SyncBanner } from "@/features/sync/sync-banner";
import { useGoBack } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { AppText, BackHeader, Badge, Icon, Row, Screen, type IconName } from "@/lib/ui";

type ReportKind = "money" | "flock" | "sheep";

const kinds: { key: ReportKind; icon: IconName; href: Href; ownerOnly?: boolean }[] = [
  { key: "money", icon: "wallet", href: "/farm/reports/money", ownerOnly: true },
  { key: "flock", icon: "sheep", href: "/farm/reports/flock" },
  { key: "sheep", icon: "tag", href: "/farm/reports/sheep" },
];

// The reports of the farm: files to print, to keep or to send. The money is its
// owner's: a worker has the two others, which name no price on any phone.
export function ReportsScreen() {
  const { t } = useTranslation("reports");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/farm");
  const { farm } = useFarm();
  const isOwner = farm?.role === "owner";

  return (
    <Screen>
      <BackHeader title={t("title")} subtitle={farm?.name} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      <ScrollView contentContainerClassName="gap-2.5 px-5 pb-6 pt-1.5">
        <RefusedChanges />
        {kinds
          .filter((kind) => isOwner || !kind.ownerOnly)
          .map(({ key, icon, href }) => (
            <Row
              key={key}
              leading={<Badge tone="neutral" icon={icon} />}
              title={t(`kinds.${key}.title`)}
              description={t(`kinds.${key}.text`)}
              trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
              onPress={() => router.push(href)}
            />
          ))}
        {isOwner ? (
          <AppText variant="description" color="muted" className="px-1 pt-1">
            {t("noPrices")}
          </AppText>
        ) : null}
      </ScrollView>
    </Screen>
  );
}
