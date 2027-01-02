import { useTranslation } from "react-i18next";
import { ActivityIndicator, View } from "react-native";

import { SignOutButton } from "@/features/auth/account-card";
import { useAuth } from "@/features/auth/auth-context";
import { SyncBanner } from "@/features/sync/sync-banner";
import { useSync } from "@/features/sync/sync-context";
import { hasNoConnection } from "@/features/sync/sync-status";
import colors from "@/lib/theme/colors.json";
import { AppText, Banner, Button, EmptyState, FormScrollView, Screen, ScreenHeader } from "@/lib/ui";

import { useFarm } from "../farm-context";
import { FarmWays } from "./farm-ways";

// Where someone who is signed in and has no farm arrives: they create their
// farm, or join one with the code its owner gave them. Creating needs no
// connection once the server has said that this account has no farm: joining
// always does. Someone who is here because the owner of their farm took them
// out of it is told so first.
export function FarmSetupScreen() {
  const { status } = useFarm();

  if (status === "loading" || status === "starting") {
    return <Checking />;
  }
  if (status === "unknown") {
    return <NotChecked />;
  }
  return <SetupForms />;
}

// The server is being asked whether this account already has a farm.
function Checking() {
  const { t } = useTranslation("farmSetup");

  return (
    <Screen>
      {/* One thing for a screen reader, read with its words: without them Android only says "busy". */}
      <View accessible accessibilityRole="progressbar" accessibilityLabel={t("checking")} aria-busy className="flex-1 items-center justify-center gap-3">
        <ActivityIndicator size="large" color={colors.primary} accessible={false} importantForAccessibility="no" />
        <AppText variant="description" color="muted">
          {t("checking")}
        </AppText>
      </View>
    </Screen>
  );
}

// The server could not be asked. Offering to create a farm now could give a
// second farm to someone who already has one. The cause is only said when it is
// known: a phone without a connection is one thing, a server that answers with
// an error, or not in time, is another.
function NotChecked() {
  const { t } = useTranslation("farmSetup");
  const { checkAgain } = useFarm();
  const isOffline = hasNoConnection(useSync().lastResult);

  return (
    <Screen>
      <View className="flex-1 justify-center gap-4 pb-8">
        <EmptyState
          icon={isOffline ? "cloud-off" : "info"}
          title={t(isOffline ? "notChecked.offline" : "notChecked.title")}
          text={t(isOffline ? "notChecked.reconnect" : "notChecked.text")}>
          <Button icon="refresh" label={t("notChecked.retry")} onPress={checkAgain} />
        </EmptyState>
        <View className="px-5">
          <Account />
        </View>
      </View>
    </Screen>
  );
}

// The two ways to get a farm, under what the screen has to say first.
function SetupForms() {
  const { t } = useTranslation("farmSetup");
  const { wasRemoved } = useFarm();

  return (
    <Screen>
      <ScreenHeader eyebrow={t("welcome")} title={t("title")} />
      <SyncBanner offlineText={t("offlineHint")} />
      <FormScrollView contentContainerClassName="gap-3 px-5 pb-8 pt-1.5">
        {/* Someone who had a farm yesterday is told why this screen is back, before being offered to start again. */}
        {wasRemoved ? <Banner tone="neutral" icon="info" title={t("removed.title")} text={t("removed.text")} /> : null}
        <FarmWays />

        <Account />
      </FormScrollView>
    </Screen>
  );
}

// Which account this is, and the way out: someone who signed in with the wrong
// email would otherwise be held on this screen.
function Account() {
  const { t } = useTranslation("farmSetup");
  const { user } = useAuth();

  if (!user) {
    return null;
  }

  return (
    <View className="items-center pt-1">
      <AppText variant="description" color="muted">
        {t("signedInAs")}
      </AppText>
      {/* Never cut short: the end of an address is what tells two accounts apart. */}
      <AppText variant="field" className="text-center">
        {user.email}
      </AppText>
      <SignOutButton compact />
    </View>
  );
}
