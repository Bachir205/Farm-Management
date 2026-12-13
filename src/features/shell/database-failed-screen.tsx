import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView } from "react-native";

import type { DatabaseFailure } from "@/lib/db/database-context";
import { AppText, Button, EmptyState, Screen, useNavigationBarInset } from "@/lib/ui";

// Takes the place of the whole app when the phone's database cannot be opened:
// without it no screen has anything to show or anywhere to save.
export function DatabaseFailedScreen({ failure }: { failure: DatabaseFailure }) {
  const { t } = useTranslation("database");
  const navigationBar = useNavigationBarInset();
  const tooNew = failure.reason === "tooNew";

  useEffect(() => {
    // The app itself is not drawn, so nothing else will take the splash screen down.
    SplashScreen.hide();
  }, []);

  return (
    <Screen>
      <StatusBar style="dark" />
      {/* In the middle of the screen, and scrolling on a small phone with large text. */}
      <ScrollView
        contentContainerClassName="grow justify-center pt-6"
        contentContainerStyle={{ paddingBottom: 24 + navigationBar }}>
        <EmptyState icon="alert" title={t(tooNew ? "tooNew.title" : "failed.title")} text={t(tooNew ? "tooNew.text" : "failed.text")}>
          {/* Trying again cannot make an old app understand newer data. */}
          {tooNew ? null : <Button icon="refresh" label={t("failed.retry")} loading={failure.retrying} onPress={failure.tryAgain} />}
        </EmptyState>
        {/* The system's own words, for whoever helps the user. */}
        <AppText variant="caption" color="muted" selectable numberOfLines={4} className="mt-4 px-9 text-center">
          {failure.detail}
        </AppText>
      </ScrollView>
    </Screen>
  );
}
