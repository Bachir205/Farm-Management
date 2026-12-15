import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { AccountCard } from "@/features/auth/account-card";
import { RefusedChanges } from "@/features/farm/refused-changes";
import { useNotifications } from "@/features/notifications/notifications-context";
import { LastSyncCard } from "@/features/sync/last-sync-card";
import { SyncBanner, UpToDateChip } from "@/features/sync/sync-banner";
import { setLanguage } from "@/lib/i18n";
import { fallbackLanguage, isSupportedLanguage, languageNames, supportedLanguages } from "@/lib/i18n/language";
import { useGoBack } from "@/lib/navigation";
import { AppText, BackHeader, Button, Card, Banner, FormScrollView, Screen, SegmentedControl } from "@/lib/ui";

// What belongs to the person and their phone, not to the farm: the language
// of the app, when the phone last synced, and the account that is signed in.
export function SettingsScreen() {
  const { t } = useTranslation("settings");
  const { t: tCommon } = useTranslation("common");
  const goBack = useGoBack("/farm");

  return (
    <Screen>
      <BackHeader title={t("title")} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {/* "Sign out" can ask a question at the end of the screen: this kind of scrolling brings it into view. */}
      <FormScrollView aboveTabBar contentContainerClassName="gap-5 px-5 pb-6 pt-1.5">
        <RefusedChanges />
        <Section title={t("language")}>
          <LanguageChoice />
        </Section>
        <Section title={t("notifications.title")}>
          <NotificationCard />
        </Section>
        <Section title={t("sync.title")} trailing={<UpToDateChip />}>
          <LastSyncCard />
        </Section>
        <Section title={t("account")}>
          <AccountCard />
        </Section>
      </FormScrollView>
    </Screen>
  );
}

function Section({ title, trailing, children }: { title: string; trailing?: ReactNode; children: ReactNode }) {
  return (
    <View className="gap-2">
      <View className="min-h-7 flex-row items-center justify-between gap-2">
        <AppText variant="heading" accessibilityRole="header" className="flex-1">
          {title}
        </AppText>
        {trailing}
      </View>
      {children}
    </View>
  );
}

// Both languages, each under its own name: someone who cannot read the
// screen still finds theirs. The choice is kept on the phone.
function LanguageChoice() {
  const { t, i18n } = useTranslation("settings");
  const current = isSupportedLanguage(i18n.language) ? i18n.language : fallbackLanguage;

  return (
    <SegmentedControl
      accessibilityLabel={t("language")}
      segments={supportedLanguages.map((language) => ({ value: language, label: languageNames[language] }))}
      value={current}
      onChange={setLanguage}
    />
  );
}

function NotificationCard() {
  const { t } = useTranslation("settings", { keyPrefix: "notifications" });
  const { status, enabled, busy, error, sent, enable, disable, sendTest } = useNotifications();
  const label = status === "unsupported" || status === "denied" ? status : enabled ? "on" : "off";
  return (
    <Card className="gap-3">
      <AppText>{t(label)}</AppText>
      {status !== "unsupported" ? (
        <Button
          variant="soft"
          disabled={busy}
          label={t(enabled ? "disable" : status === "denied" ? "settings" : "enable")}
          onPress={enabled ? disable : enable}
        />
      ) : null}
      {enabled ? <Button label={t("test")} loading={busy} onPress={sendTest} /> : null}
      {error ? <Banner tone="warn" icon="alert" text={t("error")} /> : sent ? <Banner tone="neutral" icon="check" text={t("sent")} /> : null}
    </Card>
  );
}
