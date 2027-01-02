import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import colors from "@/lib/theme/colors.json";
import { AppText, Banner, Chip, Icon, type BannerProps } from "@/lib/ui";

import { useSync } from "./sync-context";

// The only positive message about the sync, beside its title in the settings.
export function UpToDateChip() {
  const { t } = useTranslation("sync");
  const { status } = useSync();

  return status === "upToDate" ? <Chip tone="ok" icon="check-circle" label={t("upToDate")} /> : null;
}

// The same in the header of Home, on its small first line: the name of the farm keeps the
// room that a chip would take from it.
export function UpToDateNote() {
  const { t } = useTranslation("sync");
  const { status } = useSync();

  return status === "upToDate" ? (
    <View className="flex-row items-center gap-1">
      <Icon name="check-circle" size={16} color={colors.primary} />
      <AppText variant="label" color="primary">
        {t("upToDate")}
      </AppText>
    </View>
  ) : null;
}

type SyncBannerProps = {
  // A screen can refresh more than the sync itself (the invitation codes).
  onRetry?: () => void;
  // A screen can have a more specific message, or know that its own data is stale.
  offlineText?: string;
  stale?: boolean;
  // The form under it asks for an alert: without a connection, that it is not sent is what matters.
  alertWaits?: boolean;
};

// Just under the header, outside the scroll: a person editing the last row
// of a long list still sees what is being sent. Press a warning to retry now.
// On a checklist it goes over the buttons: it comes and goes with each tick, and
// the rows must not move with it.
//
// A phone that has not received the whole farm yet says so: an animal or a feed
// that is missing here may well be in the farm, and is not to be entered again.
export function SyncBanner({ onRetry, offlineText, stale = false, alertWaits = false }: SyncBannerProps) {
  const { t } = useTranslation("sync");
  const { t: tNotifications } = useTranslation("notifications");
  const { status, syncing, isOffline, waiting: count, syncNow } = useSync();
  const { farmIsWhole } = useFarm();
  const retry = onRetry ?? syncNow;

  let banner: BannerProps;
  if (alertWaits && isOffline) {
    banner = { tone: "warn", icon: "cloud-off", title: t("offlineTitle"), text: tNotifications("alert.notSent"), onPress: retry };
  } else if (status === "sending") {
    banner = { tone: "neutral", icon: "refresh", text: t("sending", { count }) };
  } else if (status === "waiting") {
    banner = { tone: "neutral", icon: "clock", text: t("waiting", { count }), onPress: retry };
  } else if (status === "error") {
    const text = count ? t("error", { count }) : farmIsWhole ? t("errorEmpty") : t("notWhole");
    banner = { tone: "warn", icon: "alert", text, onPress: retry };
  } else if (status === "offline" || stale) {
    const text = count ? t("offline", { count }) : (offlineText ?? (farmIsWhole ? t("offlineEmpty") : t("notWhole")));
    banner = { tone: "warn", icon: "cloud-off", text, onPress: retry };
  } else if (syncing && !farmIsWhole) {
    banner = { tone: "neutral", icon: "refresh", text: t("stillComing") };
  } else {
    return null;
  }
  return (
    <View className="px-5 py-1.5">
      <Banner {...banner} />
    </View>
  );
}
