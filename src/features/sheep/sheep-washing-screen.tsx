import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FlatList, View } from "react-native";

import { usePeopleWords } from "@/features/farm/members/use-people";
import { RefusedUpkeepCard } from "@/features/farm/upkeep/refused-upkeep";
import { useRefusedVersions } from "@/features/farm/upkeep/upkeep-words";
import { useSheepWashing, useWashingWriter } from "@/features/farm/upkeep/use-washing";
import type { SheepWash, SheepWashing } from "@/features/farm/upkeep/washing-records";
import { useWashingWords } from "@/features/farm/upkeep/washing-words";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayOf } from "@/lib/calendar-date";
import { formatCalendarDay } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { ActionBar, AppText, BackHeader, Badge, Banner, Button, Card, Chip, EmptyState, Icon, Row, Screen, type ChipProps } from "@/lib/ui";

import { titleOf } from "./sheep-words";
import { useSheepProfile } from "./use-flock";

// The space between two washes of the list.
function BetweenRows() {
  return <View className="h-2.5" />;
}

// The washing of one animal, opened from its profile: the last wash and whoever
// did it, the next one when it is part of a washing, and every wash before. The
// bar at the bottom notes that this animal alone was washed, today or another
// day. The sheep that are washed together are ticked on the page of their washing.
export function SheepWashingScreen() {
  const { t } = useTranslation("sheep");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/animals");
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const sheepId = typeof id === "string" && id !== "" ? id : null;
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  const { profile } = useSheepProfile(sheepId);
  const washing = useSheepWashing(sheepId, today);
  const { nameOf } = usePeopleWords();
  const { note, giveUp } = useWashingWriter();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  // A second press that comes before the screen has drawn the first one must not count.
  const inFlight = useRef(false);

  const open = (washId: string) => router.push({ pathname: "/animals/sheep/wash", params: { id: sheepId ?? "", wash: washId } });
  const noteToday = async () => {
    if (inFlight.current || !sheepId) {
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setFailed(!(await note(sheepId, { day: dayOf(new Date()), notes: null })).ok);
    inFlight.current = false;
    setSaving(false);
  };
  // A wash is noted for an animal of the flock: one that is gone keeps its washes, to read and to correct.
  const canNote = profile != null && profile.status === "alive" && !profile.refused;
  const washedToday = t(profile?.sex === "male" ? "washing.todayMale" : "washing.todayFemale");

  return (
    <Screen>
      <BackHeader title={t("washing.title")} subtitle={profile ? titleOf(profile) : undefined} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {profile === undefined || !washing ? null : profile === null ? (
        <EmptyState icon="sheep" title={t("gone.title")} text={t("gone.text")}>
          <Button variant="soft" label={t("gone.back")} onPress={() => router.replace("/animals")} />
        </EmptyState>
      ) : (
        <>
          <FlatList
            className="flex-1"
            data={washing.washes}
            keyExtractor={(wash) => wash.id}
            contentContainerClassName="px-5 pb-6 pt-1.5"
            ItemSeparatorComponent={BetweenRows}
            ListHeaderComponent={
              <View className="gap-3 pb-2.5">
                <LastAndNext washing={washing} washedToday={washedToday} today={today} canNote={canNote} />
                <AppText variant="subtitle" accessibilityRole="header" className="pt-1">
                  {t("washing.history")}
                </AppText>
              </View>
            }
            renderItem={({ item: wash }) => (
              <WashRow wash={wash} by={nameOf(wash.by)} today={today} onOpen={() => open(wash.id)} onGiveUp={() => void giveUp(wash.id)} />
            )}
            ListEmptyComponent={
              <AppText variant="description" color="muted">
                {t("washing.noHistory")}
              </AppText>
            }
          />
          {failed ? (
            <View className="px-5 py-1.5">
              <Banner tone="danger" icon="alert" text={t("washing.failed")} />
            </View>
          ) : null}
          {canNote ? (
            <ActionBar>
              {/* Once it is noted for today, the card over the history says so: there is nothing left to press for it. */}
              {washing.last?.day === today && !saving ? null : (
                <Button sharesLine icon="droplet" label={t("washing.logToday")} loading={saving} onPress={() => void noteToday()} />
              )}
              <Button
                sharesLine
                variant="soft"
                label={t("washing.anotherDay")}
                onPress={() => router.push({ pathname: "/animals/sheep/wash", params: { id: profile.id } })}
              />
            </ActionBar>
          ) : null}
        </>
      )}
    </Screen>
  );
}

// The last wash in large with whoever did it, and the next one, when the animal
// is part of a washing. One that has left the flock has no next one.
function LastAndNext({ washing, washedToday, today, canNote }: { washing: SheepWashing; washedToday: string; today: string; canNote: boolean }) {
  const { t, i18n } = useTranslation("sheep");
  const { byWords } = usePeopleWords();
  const { dueChip, oftenOf } = useWashingWords();
  const { last, next } = washing;
  const by = last?.by == null ? null : byWords([last.by]);
  const date = (day: string) => formatCalendarDay(day, i18n.language);
  const chip: ChipProps | null = last?.day === today ? { tone: "ok", icon: "check", label: washedToday } : next ? dueChip(next.day, today) : null;

  return (
    <Card className="gap-3" testID="sheep-washing">
      <View className="flex-row flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
        <View className="min-w-[45%] flex-1 gap-0.5">
          <AppText variant="caption" color="muted">
            {t("washing.lastWash")}
          </AppText>
          <AppText variant="heading">{last === null ? t("washing.never") : date(last.day)}</AppText>
          {by === null ? null : (
            <AppText variant="description" color="muted">
              {t("washing.washedBy", { by })}
            </AppText>
          )}
        </View>
        {chip ? <Chip {...chip} /> : null}
      </View>
      {next || canNote ? (
        <View className="gap-0.5">
          <AppText variant="caption" color="muted">
            {t("washing.nextWash")}
          </AppText>
          <AppText variant="body">{next ? t("washing.nextOn", { date: date(next.day), often: oftenOf(next.everyDays) }) : t("washing.noNext")}</AppText>
        </View>
      ) : null}
    </Card>
  );
}

// One wash of the history: its day, whoever did it, and what was said of it. A
// press opens it to be corrected. One the server refused has its card.
function WashRow({ wash, by, today, onOpen, onGiveUp }: { wash: SheepWash; by: string | null; today: string; onOpen: () => void; onGiveUp: () => void }) {
  const { t, i18n } = useTranslation("sheep");
  const { versionsOfWash } = useRefusedVersions();
  const day = formatCalendarDay(wash.day, i18n.language);

  if (wash.refused) {
    return (
      <RefusedUpkeepCard title={day} about="record" refused={wash.refused} versions={versionsOfWash(wash, today)} onCorrect={onOpen} onGiveUp={onGiveUp} />
    );
  }
  return (
    <View testID="sheep-wash">
      <Row
        leading={<Badge tone="ok" icon="droplet" />}
        title={day}
        description={[by ?? t("washing.washed"), wash.notes].filter((part) => part !== null).join(" · ")}
        trailing={<Icon name="edit" size={20} color={colors["ink-2"]} />}
        onPress={onOpen}
      />
    </View>
  );
}
