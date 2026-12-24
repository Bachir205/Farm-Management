import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FlatList, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayOf } from "@/lib/calendar-date";
import { formatNearDay } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { ActionBar, AppText, BackHeader, Badge, Banner, Button, Card, Chip, EmptyState, Icon, IconButton, Row, Screen } from "@/lib/ui";

import { RefusedUpkeepCard } from "./refused-upkeep";
import { upkeepIcons, upkeepPaths } from "./upkeep-paths";
import type { Upkeep, UpkeepAct, UpkeepEntry, UpkeepKind, UpkeepRecord } from "./upkeep-records";
import { actName, useUpkeepState } from "./upkeep-words";
import { useUpkeepEntry, useUpkeepWriter } from "./use-upkeep";

// The space between two lines of the history.
function BetweenRows() {
  return <View className="h-2" />;
}

// One tool, or one thing to clean: where it stands, when it is due, and its
// history, the latest first. From here a service, a problem, a repair or a
// cleaning is noted, one of them is corrected, and the entry itself is.
export function UpkeepItemScreen({ kind }: { kind: UpkeepKind }) {
  const { t } = useTranslation("upkeep");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const paths = upkeepPaths[kind];
  const goBack = useGoBack(paths.list);
  const { farm } = useFarm();
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const itemId = typeof id === "string" && id !== "" ? id : null;
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  const read = useUpkeepEntry(itemId, today);
  // A tool is not one of the cleanings: its address is another.
  const entry = read && read.kind !== kind ? null : read;
  const { giveUpItem, giveUpRecord } = useUpkeepWriter();

  const correct = () => router.push({ pathname: paths.form, params: { id: itemId ?? "" } });
  const note = (act: UpkeepAct) => router.push({ pathname: paths.record, params: { item: itemId ?? "", act } });
  const settled = entry ? entry.refused === null && !entry.removed : false;

  return (
    <Screen>
      <BackHeader
        title={entry?.name ?? t(`${kind}.title`)}
        subtitle={farm?.name}
        backLabel={tCommon("back")}
        onBack={goBack}
        trailing={settled ? <IconButton icon="edit" accessibilityLabel={t("edit")} onPress={correct} /> : undefined}
      />
      <SyncBanner />
      {entry === undefined ? null : entry === null ? (
        <EmptyState icon={upkeepIcons[kind]} title={t(`${kind}.goneTitle`)} text={t("gone")}>
          <Button variant="soft" label={t(`${kind}.back`)} onPress={() => router.dismissTo(paths.list)} />
        </EmptyState>
      ) : (
        <>
          <FlatList
            className="flex-1"
            data={entry.records}
            keyExtractor={(record) => record.id}
            contentContainerClassName="pb-6 pt-1.5"
            ItemSeparatorComponent={BetweenRows}
            ListHeaderComponent={
              <View className="gap-3 px-5 pb-3">
                {entry.refused ? (
                  <RefusedUpkeepCard
                    title={entry.name}
                    about="item"
                    refused={entry.refused}
                    onCorrect={correct}
                    // One the server never had leaves the phone with its history: there is no page left to show.
                    onGiveUp={() => void giveUpItem(entry.id).then(() => (entry.refused?.isNew ? goBack() : undefined))}
                  />
                ) : null}
                {entry.stoppedOn !== null && settled ? <StoppedCard entry={entry} today={today} /> : null}
                <StateCard entry={entry} today={today} />
                <AppText variant="subtitle" accessibilityRole="header" className="pt-1">
                  {t("history")}
                </AppText>
              </View>
            }
            renderItem={({ item: record }) => (
              <View className="px-5" testID="upkeep-record">
                <HistoryRow
                  kind={kind}
                  record={record}
                  today={today}
                  onOpen={() => router.push({ pathname: paths.record, params: { id: record.id } })}
                  onGiveUp={() => void giveUpRecord(record.id)}
                />
              </View>
            )}
            ListEmptyComponent={
              <AppText variant="description" color="muted" className="px-5">
                {t("noHistory")}
              </AppText>
            }
          />
          {settled && entry.stoppedOn === null ? <Actions entry={entry} today={today} onNote={note} /> : null}
        </>
      )}
    </Screen>
  );
}

// When the entry is due and when it was done last, with what is to repair over
// it. One that is no longer used is never due.
function StateCard({ entry, today }: { entry: Upkeep; today: string }) {
  const { t, i18n } = useTranslation("upkeep");
  const { t: tTasks } = useTranslation("tasks");
  const { t: tSpecies } = useTranslation("species");
  const stateOf = useUpkeepState();
  const { chip } = stateOf(entry, today);
  const { kind, dueOn, everyDays } = entry;
  const isUsed = entry.stoppedOn === null && !entry.removed;
  const problem = isUsed ? entry.problem : null;
  const date = (day: string) => formatNearDay(day, i18n.language, today);
  const lines = [
    { name: "last", label: t(`${kind}.last`), value: entry.lastDoneOn === null ? t("neverDone") : date(entry.lastDoneOn) },
    { name: "species", label: t("species"), value: entry.species === null ? t("wholeFarm") : tSpecies(entry.species) },
    ...(entry.notes === null ? [] : [{ name: "notes", label: t("notes"), value: entry.notes }]),
  ];

  return (
    <>
      {problem ? (
        <Banner
          tone="danger"
          icon="alert"
          title={t("toRepair")}
          text={[t("reported", { date: date(problem.day) }), problem.notes].filter((part) => part !== null).join(" · ")}
        />
      ) : null}
      <Card className="gap-3" testID="upkeep-state">
        {isUsed ? (
          <View className="flex-row flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
            <View className="min-w-[45%] flex-1 gap-0.5">
              <AppText variant="caption" color="muted">
                {t(`${kind}.next`)}
              </AppText>
              <AppText variant="heading">{dueOn === null ? t("noService") : date(dueOn)}</AppText>
              {everyDays === null ? null : (
                <AppText variant="description" color="muted">
                  {tTasks("reminders.every", { count: everyDays })}
                </AppText>
              )}
            </View>
            {/* What is to repair has its banner, over this. */}
            {problem ? null : <Chip {...chip} />}
          </View>
        ) : null}
        {lines.map((line) => (
          <View key={line.name} className="gap-0.5">
            <AppText variant="caption" color="muted">
              {line.label}
            </AppText>
            <AppText variant="body">{line.value}</AppText>
          </View>
        ))}
      </Card>
    </>
  );
}

// One line of the history: what was done or what broke, the day, and what was
// said of it. A press opens it to be corrected.
function HistoryRow({
  kind,
  record,
  today,
  onOpen,
  onGiveUp,
}: {
  kind: UpkeepKind;
  record: UpkeepRecord;
  today: string;
  onOpen: () => void;
  onGiveUp: () => void;
}) {
  const { t, i18n } = useTranslation("upkeep");
  const title = t(`acts.${actName(kind, record.act)}`);
  const day = formatNearDay(record.day, i18n.language, today);

  if (record.refused) {
    return <RefusedUpkeepCard title={`${title} · ${day}`} about="record" refused={record.refused} onCorrect={onOpen} onGiveUp={onGiveUp} />;
  }
  return (
    <Row
      leading={
        <Badge tone={record.act === "problem" ? "danger" : "ok"} icon={record.act === "problem" ? "alert" : record.act === "repair" ? "wrench" : "check"} />
      }
      title={title}
      description={record.notes === null ? day : `${day} · ${record.notes}`}
      trailing={<Icon name="edit" size={20} color={colors["ink-2"]} />}
      onPress={onOpen}
    />
  );
}

// What can be noted of the entry. A cleaning is done in one press; what was
// done of a tool, or what broke, is said in words.
function Actions({ entry, today, onNote }: { entry: UpkeepEntry; today: string; onNote: (act: UpkeepAct) => void }) {
  const { t } = useTranslation("upkeep");
  const { markDone } = useUpkeepWriter();
  const [failed, setFailed] = useState(false);

  if (entry.kind === "equipment") {
    return (
      <ActionBar>
        {entry.problem ? (
          <>
            <Button className="flex-1" icon="wrench" label={t("noteRepair")} onPress={() => onNote("repair")} />
            <Button className="flex-1" variant="soft" icon="plus" label={t("noteService")} onPress={() => onNote("done")} />
          </>
        ) : (
          <>
            <Button className="flex-1" icon="plus" label={t("noteService")} onPress={() => onNote("done")} />
            <Button className="flex-1" variant="soft" icon="alert" label={t("noteProblem")} onPress={() => onNote("problem")} />
          </>
        )}
      </ActionBar>
    );
  }
  const clean = async () => setFailed(!(await markDone({ itemId: entry.id, need: "done" })).ok);
  return (
    <>
      {failed ? (
        <View className="px-5 py-1.5">
          <Banner tone="danger" icon="alert" text={t("failed")} />
        </View>
      ) : null}
      <ActionBar>
        <Button className="flex-1" icon="check" label={t("doneToday")} disabled={entry.lastDoneOn === today} onPress={() => void clean()} />
        <Button className="flex-1" variant="soft" label={t("anotherDay")} onPress={() => onNote("done")} />
      </ActionBar>
    </>
  );
}

// Over the page of what the farm no longer uses or cleans: since when, and the way to take it back.
function StoppedCard({ entry, today }: { entry: Upkeep; today: string }) {
  const { t, i18n } = useTranslation("upkeep");
  const { resumeItem } = useUpkeepWriter();
  const [working, setWorking] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  // A second press that comes before the screen has drawn the first one must not count.
  const inFlight = useRef(false);

  const resume = async () => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setHasFailed(false);
    setWorking(true);
    // Taken back, this card is gone from the page.
    setHasFailed(!(await resumeItem(entry.id)).ok);
    inFlight.current = false;
    setWorking(false);
  };

  return (
    <Card className="gap-3" testID="upkeep-item-stopped">
      <View className="flex-row items-center gap-3">
        <Badge tone="neutral" icon={upkeepIcons[entry.kind]} />
        <View className="flex-1">
          <AppText variant="strong">{t(`${entry.kind}.stoppedSince`, { date: formatNearDay(entry.stoppedOn ?? today, i18n.language, today) })}</AppText>
          <AppText variant="description" color="muted">
            {t(`${entry.kind}.resume.text`)}
          </AppText>
        </View>
      </View>
      {hasFailed ? <Banner tone="danger" icon="alert" text={t("failed")} /> : null}
      <Button variant="soft" label={t(`${entry.kind}.resume.action`)} loading={working} onPress={() => void resume()} />
    </Card>
  );
}
