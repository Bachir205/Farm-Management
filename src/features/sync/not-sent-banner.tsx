import { useTranslation } from "react-i18next";

import { Banner } from "@/lib/ui";

import { useSync } from "./sync-context";

// How many rows made or changed on this phone could not be sent the last time
// the app tried. 0 when nothing waits, and while nothing has failed.
export function useNotSentCount(): number {
  const { waiting, lastResult } = useSync();
  return lastResult !== null && !lastResult.ok ? waiting : 0;
}

// Says, at the top of a screen, that what was done on this phone is saved
// here and has not reached the server yet, and how much of it. Nothing is
// shown when nothing waits. The app tries again by itself: with `onPress` the
// banner is also a button, for a screen that has its own way of trying now.
export function NotSentBanner({ onPress }: { onPress?: () => void }) {
  const { t } = useTranslation("sync");
  const count = useNotSentCount();

  if (count === 0) {
    return null;
  }
  return <Banner tone="warn" icon="cloud-off" text={t("offline", { count })} onPress={onPress} />;
}
