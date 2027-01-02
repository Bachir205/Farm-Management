import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FlatList, View } from "react-native";

import { usePeopleWords } from "@/features/farm/members/use-people";
import { useStageWords } from "@/features/sheep/sheep-words";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayOf } from "@/lib/calendar-date";
import { formatCalendarDay, formatNearDay } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import {
  ActionBar,
  AppText,
  BackHeader,
  Badge,
  Banner,
  Button,
  Card,
  CheckRow,
  Chip,
  EmptyState,
  Icon,
  IconButton,
  ProgressBar,
  Row,
  Screen,
  Tabs,
  type ChipProps,
} from "@/lib/ui";

import { RefusedUpkeepCard } from "./refused-upkeep";
import { StoppedCard } from "./stopped-card";
import { upkeepIcons, washingPaths, type OpenedFrom } from "./upkeep-paths";
import { useRefusedVersions } from "./upkeep-words";
import { useUpkeepWriter } from "./use-upkeep";
import { useWashing, useWashingTimes, useWashingWriter } from "./use-washing";
import { nameOf, type WashingAnimal, type WashingEntry, type WashingTime } from "./washing-records";
import { useWashingWords } from "./washing-words";

// The two parts of the page: the sheep, ticked one by one, and the last times it was over.
type Section = "sheep" | "history";

type Line = { key: string } & ({ animal: WashingAnimal } | { time: WashingTime } | { refusedTime: WashingEntry["refusedTimes"][number] });

const linesOf = (washing: WashingEntry, section: Section, times: readonly WashingTime[]): Line[] =>
  section === "sheep"
    ? washing.list.map((animal) => ({ key: animal.sheepId, animal }))
    : [...washing.refusedTimes.map((refusedTime) => ({ key: refusedTime.id, refusedTime })), ...times.map((time) => ({ key: time.day, time }))];

// The space between two lines.
function BetweenRows() {
  return <View className="h-2" />;
}

// One washing: how far it is or when it was over, and its sheep, each ticked
// with a press and unticked with another, with whoever washed it. The bar at the
// bottom ticks the others at once, ends it without them, or notes that all of
// them were washed on another day. Its history has the last times, to be
// corrected. Opened from the cleaning or from the tasks (`place`), which the
// back arrow returns to.
export function WashingScreen({ place }: { place: OpenedFrom }) {
  const { t, i18n } = useTranslation("upkeep");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const paths = washingPaths[place];
  const goBack = useGoBack(paths.home);
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const itemId = typeof id === "string" && id !== "" ? id : null;
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  const washing = useWashing(itemId, today);
  const { wash, unwash, finish } = useWashingWriter();
  const { giveUpItem, giveUpRecord } = useUpkeepWriter();
  const { titleOfWashing, sheepOf } = useWashingWords();
  const { versionsOfItem } = useRefusedVersions();
  const people = usePeopleWords();
  const stageWords = useStageWords();
  const [section, setSection] = useState<Section>("sheep");
  const times = useWashingTimes(section === "history" ? itemId : null, today);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // A second press that comes before the screen has drawn the first one must not count.
  const writing = useRef(false);

  const perform = async (work: () => Promise<{ ok: boolean }>) => {
    if (writing.current) {
      return;
    }
    writing.current = true;
    setBusy(true);
    setFailed(false);
    const { ok } = await work();
    setFailed(!ok);
    writing.current = false;
    setBusy(false);
  };
  const toggle = ({ sheepId, wash: washed }: WashingAnimal) => {
    if (itemId) {
      void perform(() => (washed ? unwash(itemId, sheepId) : wash(itemId, [sheepId])));
    }
  };
  const correct = () => router.push({ pathname: paths.form, params: { id: itemId ?? "" } });
  const correctTime = (day: string) => router.push({ pathname: paths.record, params: { item: itemId ?? "", day } });
  const settled = washing ? washing.refused === null && !washing.removed : false;
  const isUsed = washing ? settled && washing.stoppedOn === null : false;

  const row = (line: Line) => {
    if ("animal" in line) {
      const { tag, name, wash: washed } = line.animal;
      const by = washed ? people.nameOf(washed.by) : null;
      const day = washed ? formatNearDay(washed.day, i18n.language, today) : null;
      return (
        <CheckRow
          title={name ? `#${tag} · ${name}` : `#${tag}`}
          description={stageWords(line.animal, today)}
          checked={washed !== null}
          done={day === null ? undefined : [by, day].filter((part) => part !== null).join(" · ")}
          accessibilityLabel={t(washed ? "washing.untick" : "washing.tick", { tag })}
          disabled={busy || !isUsed}
          onPress={() => toggle(line.animal)}
          testID="washing-animal"
        />
      );
    }
    if ("refusedTime" in line) {
      const { id: recordId, day, refused } = line.refusedTime;
      return (
        <RefusedUpkeepCard
          title={t("washing.over", { date: formatNearDay(day, i18n.language, today) })}
          about="record"
          refused={refused}
          versions={null}
          onCorrect={() => correctTime(day)}
          onGiveUp={() => void giveUpRecord(recordId)}
        />
      );
    }
    const { day, sheep, people: washers, notes } = line.time;
    return (
      <View testID="washing-time">
        <Row
          leading={<Badge tone="ok" icon={upkeepIcons.cleaning} />}
          title={formatCalendarDay(day, i18n.language)}
          description={[t("washing.group.picked", { count: sheep }), people.namesOf(washers), notes].filter((part) => part !== null).join(" · ")}
          trailing={<Icon name="edit" size={20} color={colors["ink-2"]} />}
          onPress={() => correctTime(day)}
        />
      </View>
    );
  };

  return (
    <Screen>
      <BackHeader
        title={washing?.ownName ?? t("washing.title")}
        subtitle={washing ? sheepOf(nameOf(washing)) : undefined}
        backLabel={tCommon("back")}
        onBack={goBack}
        trailing={settled ? <IconButton icon="edit" accessibilityLabel={t("edit")} onPress={correct} /> : undefined}
      />
      {washing === undefined ? null : washing === null ? (
        <>
          <SyncBanner />
          <EmptyState icon={upkeepIcons.washing} title={t("washing.goneTitle")} text={t("gone")}>
            <Button variant="soft" label={tCommon("back")} onPress={goBack} />
          </EmptyState>
        </>
      ) : (
        <>
          <FlatList
            className="flex-1"
            data={linesOf(washing, section, times ?? [])}
            keyExtractor={(line) => line.key}
            contentContainerClassName="px-5 pb-6 pt-1.5"
            ItemSeparatorComponent={BetweenRows}
            ListHeaderComponent={
              <View className="gap-3 pb-3">
                {washing.refused ? (
                  <RefusedUpkeepCard
                    title={titleOfWashing(washing)}
                    about="item"
                    refused={washing.refused}
                    versions={versionsOfItem(washing)}
                    onCorrect={correct}
                    // One the server never had leaves the phone with its washes: there is no page left to show.
                    onGiveUp={() => void giveUpItem(washing.id).then(() => (washing.refused?.isNew ? goBack() : undefined))}
                  />
                ) : null}
                {washing.stoppedOn !== null && settled ? <StoppedCard entry={washing} today={today} /> : null}
                {failed ? <Banner tone="danger" icon="alert" text={t("failed")} /> : null}
                <ProgressCard washing={washing} by={people.byWords(washing.people)} isUsed={isUsed} today={today} />
                <Tabs<Section>
                  accessibilityLabel={t("washing.tabs.label")}
                  value={section}
                  onChange={setSection}
                  tabs={[
                    { value: "sheep", label: t("washing.tabs.sheep") },
                    { value: "history", label: t("washing.tabs.history") },
                  ]}
                />
              </View>
            }
            renderItem={({ item: line }) => row(line)}
            ListEmptyComponent={
              section === "sheep" ? (
                <EmptyState icon={upkeepIcons.washing} title={t("washing.nobody")} />
              ) : times ? (
                <AppText variant="description" color="muted">
                  {t("noHistory")}
                </AppText>
              ) : undefined
            }
          />
          {/* Not above the list: each tick is sent at once, and the next animal would move under the finger. */}
          <SyncBanner />
          {isUsed ? (
            <Actions
              washing={washing}
              section={section}
              busy={busy}
              today={today}
              onWash={(sheepIds) => void perform(() => wash(washing.id, sheepIds))}
              onFinish={() => void perform(() => finish(washing.id))}
              onAnotherDay={() => router.push({ pathname: paths.record, params: { item: washing.id } })}
            />
          ) : null}
        </>
      )}
    </Screen>
  );
}

// How far the washing is, with the day it is due; or, for as long as the last
// time is nearer than the next one, when it was over and by whom, and when the
// next one is.
function ProgressCard({ washing, by, isUsed, today }: { washing: WashingEntry; by: string | null; isUsed: boolean; today: string }) {
  const { t, i18n } = useTranslation("upkeep");
  const { t: tTasks } = useTranslation("tasks");
  const { oftenOf, dueChip } = useWashingWords();
  const { time, dueOn, everyDays, washed, total, notes } = washing;
  const date = (day: string) => formatNearDay(day, i18n.language, today);
  const progress = t("washing.progress", { washed, total });

  const head =
    time !== null
      ? by === null
        ? t("washing.over", { date: date(time) })
        : t("washing.overBy", { date: date(time), by })
      : washing.sheep === 0
        ? t("washing.nobody")
        : progress;
  const next = isUsed && time !== null && dueOn !== null ? t("nextOn", { date: date(dueOn) }) : null;
  const details = [time !== null && washed < total ? progress : null, next].filter((part) => part !== null);
  // How often comes after the rest, or starts the line by itself.
  const often = everyDays === null ? t("cleaning.form.once") : tTasks("reminders.every", { count: everyDays });
  const line = details.length > 0 ? [...details, oftenOf(everyDays)].join(" · ") : often;
  const chip: ChipProps | null = !isUsed
    ? null
    : time === today
      ? { tone: "ok", icon: "check", label: t("doneToday") }
      : dueOn !== null
        ? dueChip(dueOn, today)
        : time !== null
          ? { tone: "ok", icon: "check-circle", label: t("done") }
          : null;

  return (
    <Card className="gap-2.5" testID="washing-progress">
      <View className="flex-row flex-wrap items-start gap-x-3 gap-y-1.5">
        <View className="min-w-[45%] flex-1">
          <AppText variant="strong">{head}</AppText>
          <AppText variant="description" color="muted">
            {line}
          </AppText>
        </View>
        {chip ? <Chip {...chip} /> : null}
      </View>
      <ProgressBar
        value={total === 0 ? 0 : washed / total}
        tone={time !== null ? "ok" : chip?.tone === "danger" ? "danger" : "warn"}
        accessibilityLabel={progress}
      />
      {notes === null ? null : <AppText variant="description">{notes}</AppText>}
    </Card>
  );
}

type ActionsProps = {
  washing: WashingEntry;
  section: Section;
  busy: boolean;
  today: string;
  onWash: (sheepIds: string[]) => void;
  onFinish: () => void;
  onAnotherDay: () => void;
};

// What can be done with all of them at once. To end it without some of them is
// asked first: these are then to wash with the next one only.
function Actions({ washing, section, busy, today, onWash, onFinish, onAnotherDay }: ActionsProps) {
  const { t, i18n } = useTranslation("upkeep");
  const left = washing.list.filter((animal) => animal.wash === null).map((animal) => animal.sheepId);
  // The question is about those who are left now: one more tick takes it away.
  const about = `${washing.time} ${left.join(" ")}`;
  const [askedAbout, setAskedAbout] = useState<string | null>(null);
  const isUnderWay = washing.time === null;
  const last = washing.list.reduce<string | null>((day, { wash }) => (wash && (day === null || wash.day > day) ? wash.day : day), null);

  if (section === "sheep" && askedAbout === about && last !== null) {
    return (
      <ActionBar>
        <View className="flex-1 gap-2">
          <View>
            <AppText variant="strong">{t("washing.finishQuestion", { count: left.length })}</AppText>
            <AppText variant="description" color="muted">
              {washing.everyDays === null ? t("washing.finishOnceText") : t("washing.finishText", { date: formatNearDay(last, i18n.language, today) })}
            </AppText>
          </View>
          <View className="flex-row flex-wrap gap-2.5">
            <Button sharesLine variant="soft" label={t("washing.keep")} disabled={busy} onPress={() => setAskedAbout(null)} />
            <Button sharesLine label={t("washing.finish")} loading={busy} onPress={onFinish} />
          </View>
        </View>
      </ActionBar>
    );
  }

  // One to do once has one time: once it is over, there is no other day to note.
  const hasAnotherDay = washing.sheep > 0 && (washing.everyDays !== null || isUnderWay);
  if (section === "history" || left.length === 0) {
    return hasAnotherDay ? (
      <ActionBar>
        <Button className="flex-1" variant="soft" label={t("anotherDay")} onPress={onAnotherDay} />
      </ActionBar>
    ) : null;
  }
  return (
    <ActionBar>
      {/* It says how many sheep it is about: the whole width is for these words. */}
      <Button
        className="w-full"
        icon="check"
        loading={busy}
        label={t(washing.washed === 0 ? "washing.markAll" : "washing.markOthers", { count: left.length })}
        onPress={() => onWash(left)}
      />
      {isUnderWay && last !== null ? (
        <Button className="w-full" variant="soft" label={t("washing.finish")} disabled={busy} onPress={() => setAskedAbout(about)} />
      ) : hasAnotherDay ? (
        <Button className="w-full" variant="soft" label={t("anotherDay")} disabled={busy} onPress={onAnotherDay} />
      ) : null}
    </ActionBar>
  );
}
