import { useNavigation } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppState, View } from "react-native";

import { useAuth } from "@/features/auth/auth-context";
import { useLocalQuery } from "@/lib/db/use-local-query";
import { formatDay, formatTime } from "@/lib/i18n/format";
import { lastSyncOf, lastSyncTables } from "@/lib/sync/sync";
import { AppText, Badge, Banner, Button, Card } from "@/lib/ui";

import { useSync } from "./sync-context";
import { lastSyncAge } from "./sync-status";

// "3 minutes ago" must not stay on screen for an hour: while the card is in
// view it reads the clock again this often.
const clockPause = 20000;

// The phone's clock as the card last read it: when it opened, then a few
// times a minute while its screen is in view, and at once when the screen or
// the app comes back in front.
function useClock(): Date {
  const navigation = useNavigation();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const read = () => {
      if (navigation.isFocused()) {
        setNow(new Date());
      }
    };
    const timer = setInterval(read, clockPause);
    const stopListening = navigation.addListener("focus", read);
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        read();
      }
    });
    return () => {
      clearInterval(timer);
      stopListening();
      appState.remove();
    };
  }, [navigation]);

  return now;
}

// When this phone was last in step with the server, and the button to ask
// now. What is being sent, what waits and "offline" are said by the banner
// every screen has under its header, and only that banner.
export function LastSyncCard() {
  const { t, i18n } = useTranslation("settings");
  const { user } = useAuth();
  const { syncing, lastResult, syncNow } = useSync();
  const userId = user?.id ?? null;
  const kept = useLocalQuery(
    lastSyncTables,
    (database) => (userId ? lastSyncOf(database, userId) : Promise.resolve(null)),
    userId ?? "nobody",
  );
  const now = useClock();
  // True from a press of the button whose run failed until a run goes
  // through: the card then says why, next to the button that was pressed.
  const [failed, setFailed] = useState(false);
  if (failed && lastResult?.ok) {
    setFailed(false);
  }
  const problem = failed && lastResult && !lastResult.ok ? lastResult.error : null;

  const sync = async () => {
    setFailed(false);
    const result = await syncNow();
    setFailed(!result.ok);
  };

  const moment = kept.data ?? null;
  const age = lastSyncAge(moment, now);
  let when: string;
  if (!moment || !age) {
    // During the reading of the phone, a few thousandths of a second, the line is kept without words.
    when = kept.data === undefined ? "\u00a0" : t("sync.never");
  } else if (age.said === "justNow") {
    when = t("sync.justNow");
  } else if (age.said === "minutesAgo") {
    when = t("sync.minutesAgo", { count: age.minutes });
  } else if (age.said === "onDay") {
    when = t("sync.onDay", { day: formatDay(moment, i18n.language), time: formatTime(moment, i18n.language) });
  } else {
    when = t(`sync.${age.said}`, { time: formatTime(moment, i18n.language) });
  }

  return (
    <Card className="gap-3">
      <View className="flex-row items-center gap-3">
        <Badge tone="neutral" icon="clock" />
        <View className="flex-1">
          <AppText variant="strong">{t("sync.last")}</AppText>
          <AppText variant="description" color="muted">
            {when}
          </AppText>
        </View>
      </View>
      {problem ? (
        // Orange like the banner under the header, which says the same of every run: nothing is lost.
        <Banner tone="warn" icon={problem === "offline" ? "cloud-off" : "alert"} text={t(`sync.errors.${problem}`)} />
      ) : null}
      <Button icon="refresh" label={t("sync.now")} loading={syncing} onPress={sync} />
    </Card>
  );
}
