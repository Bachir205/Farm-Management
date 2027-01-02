import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { SyncBanner } from "@/features/sync/sync-banner";
import { formatClock } from "@/lib/i18n/format";
import { useGoBack } from "@/lib/navigation";
import {
  AppText,
  BackHeader,
  Banner,
  BroughtIntoView,
  Button,
  Card,
  Disclosure,
  FormScrollView,
  HourField,
  Screen,
  SegmentedControl,
  Stepper,
  SwitchRow,
} from "@/lib/ui";

import { useNotifications } from "./notifications-context";
import { vibrates } from "./phone-side";
import {
  datedCategories,
  effectOf,
  mostDaysBefore,
  quietRuleOf,
  usualMorningHere,
  withoutSummaryOf,
  type DatedCategory,
  type PreferenceChange,
  type Preferences,
} from "./preference-records";
import { usePreferences } from "./use-preferences";

type Change = (next: PreferenceChange) => Promise<void>;

// What this phone does, then what the person is told of in the farm that is open: about
// what, how long before, and at which hours. Each choice counts at once.
export function NotificationSettingsScreen() {
  const { t } = useTranslation("notifications");
  const { t: tCommon } = useTranslation("common");
  const { farm } = useFarm();
  const { preferences, change } = usePreferences();
  const goBack = useGoBack("/farm/settings");

  return (
    <Screen>
      <BackHeader title={t("title")} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      <FormScrollView contentContainerClassName="gap-5 px-5 pb-6 pt-1.5">
        <Section title={t("phone.title")}>
          <ThisPhone />
        </Section>
        {/* Drawn once it is known what was chosen: a switch must not turn by itself. */}
        {preferences && farm ? (
          <>
            <Section title={t("choices.title")} text={t("choices.forFarm", { farm: farm.name })}>
              <AboutWhat preferences={preferences} change={change} isOwner={farm.role === "owner"} />
            </Section>
            {preferences.enabled ? (
              <>
                <Section title={t("choices.when")}>
                  <When preferences={preferences} change={change} />
                </Section>
                {farm.role === "owner" && preferences.about.money ? (
                  <Section title={t("choices.moneyMore")}>
                    <Money preferences={preferences} change={change} />
                  </Section>
                ) : null}
                <Section title={t("choices.keep")}>
                  <HowLongKept preferences={preferences} change={change} />
                </Section>
              </>
            ) : null}
          </>
        ) : null}
      </FormScrollView>
    </Screen>
  );
}

function Section({ title, text, children }: { title: string; text?: string; children: ReactNode }) {
  return (
    <View className="gap-2">
      <View>
        <AppText variant="heading" accessibilityRole="header">
          {title}
        </AppText>
        {text ? (
          <AppText variant="description" color="muted">
            {text}
          </AppText>
        ) : null}
      </View>
      {children}
    </View>
  );
}

function ThisPhone() {
  const { t } = useTranslation("notifications", { keyPrefix: "phone" });
  const phone = useNotifications();
  const { permission, on, busy, late, exact, passesDnd, test, ring, setOn, setRing, sendTest, allowExact, openPhoneSettings } = phone;

  if (permission === "unsupported") {
    return (
      <Card>
        <AppText>{t("unsupported")}</AppText>
      </Card>
    );
  }
  const isDenied = permission === "denied";
  return (
    <Card className="gap-2">
      <SwitchRow
        title={t("ring")}
        description={t(isDenied ? "denied" : on ? "on" : "off")}
        value={on}
        disabled={isDenied || busy}
        onChange={(next) => void setOn(next)}
      />
      {isDenied ? <Button variant="soft" label={t("openSettings")} onPress={openPhoneSettings} /> : null}
      {late && !isDenied ? <Banner tone="warn" icon="cloud-off" text={t(on ? "notTold" : "stillRings")} /> : null}
      {on ? (
        <>
          <SwitchRow
            title={t("sound")}
            description={t(ring.sound ? "soundOn" : "soundOff")}
            value={ring.sound}
            onChange={(sound) => setRing({ ...ring, sound })}
          />
          {vibrates ? <SwitchRow title={t("vibration")} value={ring.vibration} onChange={(vibration) => setRing({ ...ring, vibration })} /> : null}
          {/* Android changes this in its own settings alone: the switch leads there, and turns once it was done. */}
          {passesDnd === null ? null : (
            <SwitchRow title={t("passesDnd")} description={t(passesDnd ? "passesDndYes" : "passesDndNo")} value={passesDnd} onChange={phone.choosePassesDnd} />
          )}
          {exact.canAsk && !exact.isExact ? (
            <>
              <Banner tone="neutral" icon="clock" text={t("inexact")} />
              <Button variant="soft" label={t("allowExact")} onPress={() => void allowExact()} />
            </>
          ) : null}
          <Button variant="soft" label={t("test")} loading={test === "sending"} disabled={busy && test !== "sending"} onPress={() => void sendTest()} />
          {test === "sent" ? <Banner tone="neutral" icon="clock" text={t("sent")} /> : null}
          {test === "arrived" ? <Banner tone="neutral" icon="check-circle" text={t("arrived")} /> : null}
          {test === "failed" ? <Banner tone="warn" icon="alert" text={t("testFailed")} /> : null}
        </>
      ) : null}
    </Card>
  );
}

// About what. A subject that is turned off can still have something urgent in it, which is told
// all the same: its line says so, and only where it is so.
function AboutWhat({ preferences, change, isOwner }: { preferences: Preferences; change: Change; isOwner: boolean }) {
  const { t } = useTranslation("notifications", { keyPrefix: "choices" });
  const { enabled, urgent, about } = preferences;
  const effects = { health: effectOf(preferences, "health"), breeding: effectOf(preferences, "breeding") };

  return (
    <>
      <Card className="gap-1">
        <SwitchRow title={t("all")} description={enabled ? undefined : t("nothing")} value={enabled} onChange={(next) => void change({ enabled: next })} />
        {enabled ? (
          <>
            <SwitchRow
              title={t("urgent")}
              description={t(urgent ? "urgentText" : "urgentOff")}
              value={urgent}
              onChange={(next) => void change({ urgent: next })}
            />
            <SwitchRow
              title={t("health")}
              description={effects.health === "urgentOnly" || effects.health === "nothing" ? t(`effects.health.${effects.health}`) : undefined}
              value={about.health}
              onChange={(health) => void change({ about: { health } })}
            />
            <SwitchRow
              title={t("breeding")}
              description={effects.breeding === "urgentOnly" || effects.breeding === "nothing" ? t(`effects.breeding.${effects.breeding}`) : undefined}
              value={about.breeding}
              onChange={(breeding) => void change({ about: { breeding } })}
            />
            <SwitchRow
              title={t("stocks")}
              description={t(`effects.stocks.${effectOf(preferences, "stocks")}`)}
              value={about.stocks}
              onChange={(stocks) => void change({ about: { stocks } })}
            />
            <SwitchRow title={t("cleaning")} value={about.cleaning} onChange={(cleaning) => void change({ about: { cleaning } })} />
            <SwitchRow
              title={t("equipment")}
              description={t(`effects.equipment.${effectOf(preferences, "equipment")}`)}
              value={about.equipment}
              onChange={(equipment) => void change({ about: { equipment } })}
            />
            <SwitchRow title={t("tasks")} description={t("tasksText")} value={about.tasks} onChange={(tasks) => void change({ about: { tasks } })} />
            {isOwner ? (
              <SwitchRow title={t("money")} description={t("moneyText")} value={about.money} onChange={(money) => void change({ about: { money } })} />
            ) : null}
          </>
        ) : null}
      </Card>
      {enabled ? <HowLongBefore preferences={preferences} change={change} isOwner={isOwner} /> : null}
    </>
  );
}

// Most people leave it as it is: it stays closed until someone looks for it.
function HowLongBefore({ preferences, change, isOwner }: { preferences: Preferences; change: Change; isOwner: boolean }) {
  const { t } = useTranslation("notifications", { keyPrefix: "choices" });
  const [open, setOpen] = useState(false);
  const { about, days } = preferences;
  const shown = datedCategories.filter((category) => about[category] && (category !== "money" || isOwner));
  if (shown.length === 0) {
    return null;
  }
  const said = (category: DatedCategory) => t("before.days", { count: days[category] });

  return (
    <Disclosure icon="calendar" title={t("before.title")} description={t("before.text", { count: mostDaysBefore })} open={open} onToggle={() => setOpen(!open)}>
      {shown.map((category) => {
        const count = days[category];
        const set = (next: number) => () => void change({ days: { [category]: next } });
        return (
          <Stepper
            key={category}
            label={t(category)}
            value={said(category)}
            lessLabel={t("before.less", { name: t(category) })}
            moreLabel={t("before.more", { name: t(category) })}
            onLess={count > 0 ? set(count - 1) : undefined}
            onMore={count < mostDaysBefore ? set(count + 1) : undefined}
          />
        );
      })}
    </Disclosure>
  );
}

// The hours that a switch starts from, for the evening and for the quiet hours.
const firstEvening = "18:00";
const firstQuiet = { from: "21:00", until: "06:00" };

function When({ preferences, change }: { preferences: Preferences; change: Change }) {
  const { t, i18n } = useTranslation("notifications", { keyPrefix: "choices" });
  const { morning, eveningAt, quiet, urgent, urgentAnytime } = preferences;
  // Without an hour of their own it comes at one that is the same all over the world: here, that is this one.
  const [here] = useState(() => usualMorningHere(new Date()));
  const morningAt = preferences.morningAt ?? here;
  const said = (hour: string) => formatClock(hour, i18n.language);
  const rule = quietRuleOf(preferences);
  const without = withoutSummaryOf(preferences);

  return (
    <Card className="gap-1">
      <SwitchRow
        title={t("morning")}
        // Without any summary most of it goes to no phone: that is to be known before somebody counts on it.
        description={morning ? t("at", { time: said(morningAt) }) : without ? t(`noSummary.${without}`) : undefined}
        value={morning}
        onChange={(next) => void change({ morning: next })}
      />
      {morning ? (
        <View className="pb-2">
          <HourField label={t("hour")} title={t("morning")} value={morningAt} onChange={(next) => void change({ morningAt: next })} testID="morning-hour" />
        </View>
      ) : null}
      <SwitchRow
        title={t("evening")}
        description={eveningAt === null ? t("eveningText") : t("eveningAt", { time: said(eveningAt) })}
        value={eveningAt !== null}
        onChange={(next) => void change({ eveningAt: next ? firstEvening : null })}
      />
      {eveningAt !== null ? (
        <BroughtIntoView className="pb-2">
          <HourField label={t("hour")} title={t("evening")} value={eveningAt} onChange={(next) => void change({ eveningAt: next })} testID="evening-hour" />
        </BroughtIntoView>
      ) : null}
      <SwitchRow
        title={t("quiet")}
        description={quiet && rule !== "off" ? t(`quietRules.${rule}`, { from: said(quiet.from), until: said(quiet.until) }) : t("quietRules.off")}
        value={quiet !== null}
        onChange={(next) => void change({ quiet: next ? firstQuiet : null })}
      />
      {quiet ? (
        <BroughtIntoView className="gap-1">
          <View className="flex-row flex-wrap gap-2.5 pb-2">
            <View className="grow basis-[120px]">
              <HourField
                label={t("from")}
                title={t("quiet")}
                value={quiet.from}
                onChange={(from) => void change({ quiet: { ...quiet, from } })}
                testID="quiet-from"
              />
            </View>
            <View className="grow basis-[120px]">
              <HourField
                label={t("until")}
                title={t("quiet")}
                value={quiet.until}
                onChange={(until) => void change({ quiet: { ...quiet, until } })}
                testID="quiet-until"
              />
            </View>
          </View>
          {urgent ? (
            <SwitchRow
              title={t("urgentAnytime")}
              description={t("urgentAnytimeText")}
              value={urgentAnytime}
              onChange={(next) => void change({ urgentAnytime: next })}
            />
          ) : null}
          <AppText variant="description" color="muted" className="pb-1">
            {t("quietNote")}
          </AppText>
        </BroughtIntoView>
      ) : null}
    </Card>
  );
}

function Money({ preferences, change }: { preferences: Preferences; change: Change }) {
  const { t } = useTranslation("notifications", { keyPrefix: "choices" });
  return (
    <Card className="gap-1">
      <SwitchRow
        title={t("moneyDetails")}
        description={t("moneyDetailsText")}
        value={preferences.moneyDetails}
        onChange={(moneyDetails) => void change({ moneyDetails })}
      />
      <SwitchRow
        title={t("moneyMonthly")}
        description={t("moneyMonthlyText")}
        value={preferences.moneyMonthly}
        onChange={(moneyMonthly) => void change({ moneyMonthly })}
      />
    </Card>
  );
}

const usualKeeps = [30, 90, 365];

function HowLongKept({ preferences, change }: { preferences: Preferences; change: Change }) {
  const { t } = useTranslation("notifications", { keyPrefix: "choices" });
  const kept = preferences.keepDays;
  const choices = usualKeeps.includes(kept) ? usualKeeps : [...usualKeeps, kept].sort((one, other) => one - other);
  return (
    <SegmentedControl
      accessibilityLabel={t("keep")}
      segments={choices.map((days) => ({ value: String(days), label: days === 365 ? t("keepYear") : t("keepDays", { count: days }) }))}
      value={String(kept)}
      onChange={(days) => void change({ keepDays: Number(days) })}
    />
  );
}
