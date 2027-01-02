import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FlatList, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { usageWindowDays } from "@/features/farm/feed/feed-records";
import { usePeopleWords } from "@/features/farm/members/use-people";
import { useIsAlone } from "@/features/notifications/use-alert";
import { SyncBanner } from "@/features/sync/sync-banner";
import { useNoteWords, usePlanWords } from "@/features/tasks/task-words";
import { dayOf } from "@/lib/calendar-date";
import { formatNearDay } from "@/lib/i18n/format";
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
  Chip,
  EmptyState,
  Icon,
  IconButton,
  Row,
  Screen,
  type BadgeProps,
  type ChipProps,
} from "@/lib/ui";

import { RefusedUpkeepCard } from "./refused-upkeep";
import { StoppedCard } from "./stopped-card";
import type { TurnPlan } from "./planned-work";
import { oncePaths, upkeepIcons, upkeepPaths } from "./upkeep-paths";
import { supplyStateOf, usedLately, type UpkeepAct, type UpkeepEntry, type UpkeepRecord } from "./upkeep-records";
import { actName, useQuantityWords, useRefusedVersions, useUpkeepState, type PageKind } from "./upkeep-words";
import { useFinishUpkeep, useUpkeepEntry, useUpkeepWriter } from "./use-upkeep";

// The space between two lines of the history.
function BetweenRows() {
  return <View className="h-2" />;
}

// One tool, one thing to clean or one supply: where it stands, when it is due
// or what is left of it, and its history, the latest first. From here a
// service, a problem, a repair, a cleaning, a purchase or a usage is noted, one
// of them is corrected, and the entry itself is.
export function UpkeepItemScreen({ kind }: { kind: PageKind }) {
  const { t } = useTranslation("upkeep");
  const { t: tFeed } = useTranslation("feed");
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
  const { versionsOfItem } = useRefusedVersions();
  const { nameOf } = usePeopleWords();

  const correct = () => router.push({ pathname: paths.form, params: { id: itemId ?? "" } });
  const note = (act: UpkeepAct) => router.push({ pathname: paths.record, params: { item: itemId ?? "", act } });
  const count = () => router.push({ pathname: upkeepPaths.supply.count, params: { id: itemId ?? "" } });
  // A task is corrected among the tasks. The page of the cleaning has those that are to do once as well.
  const openTask = (taskId: string) =>
    kind === "cleaning"
      ? router.push({ pathname: oncePaths.farm.form, params: { id: taskId } })
      : router.push({ pathname: oncePaths.tasks.form, params: { id: taskId } }, { withAnchor: true });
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
                    versions={versionsOfItem(entry)}
                    onCorrect={correct}
                    // One the server never had leaves the phone with its history: there is no page left to show.
                    onGiveUp={() => void giveUpItem(entry.id).then(() => (entry.refused?.isNew ? goBack() : undefined))}
                  />
                ) : null}
                {entry.stoppedOn !== null && settled ? <StoppedCard entry={entry} today={today} /> : null}
                {kind === "supply" ? <SupplyCard entry={entry} today={today} /> : <DueCard kind={kind} entry={entry} today={today} />}
                {entry.plan && settled && entry.stoppedOn === null ? <PlannedRow plan={entry.plan} onOpen={openTask} /> : null}
                {kind === "supply" && settled && entry.stoppedOn === null && supplyStateOf(entry) !== "unknown" ? (
                  <Button
                    className="self-start"
                    variant="ghost"
                    size="small"
                    label={tFeed("count.again")}
                    accessibilityLabel={tFeed("count.againOf", { name: entry.name })}
                    onPress={count}
                  />
                ) : null}
                <AppText variant="subtitle" accessibilityRole="header" className="pt-1">
                  {t("history")}
                </AppText>
              </View>
            }
            renderItem={({ item: record }) => (
              <View className="px-5" testID="upkeep-record">
                <HistoryRow
                  kind={kind}
                  unit={entry.unit}
                  record={record}
                  by={nameOf(record.by)}
                  today={today}
                  onOpen={() => (record.isTask ? openTask(record.id) : router.push({ pathname: paths.record, params: { id: record.id } }))}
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
          {settled && entry.stoppedOn === null ? <Actions entry={entry} today={today} onNote={note} onCount={count} /> : null}
        </>
      )}
    </Screen>
  );
}

type Line = { name: string; label: string; value: string };

// Where an entry stands, in large, then what else is said of it, each with its label.
function StateCard({ head, lines }: { head: { label: string; value: string; detail: string | null; chip: ChipProps | null } | null; lines: Line[] }) {
  return (
    <Card className="gap-3" testID="upkeep-state">
      {head ? (
        <View className="flex-row flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
          <View className="min-w-[45%] flex-1 gap-0.5">
            <AppText variant="caption" color="muted">
              {head.label}
            </AppText>
            <AppText variant="heading">{head.value}</AppText>
            {head.detail === null ? null : (
              <AppText variant="description" color="muted">
                {head.detail}
              </AppText>
            )}
          </View>
          {head.chip ? <Chip {...head.chip} /> : null}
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
  );
}

// When a tool or a cleaning is due and when it was done last, with what is to
// repair over it. One that is no longer used is never due.
function DueCard({ kind, entry, today }: { kind: Exclude<PageKind, "supply">; entry: UpkeepEntry; today: string }) {
  const { t, i18n } = useTranslation("upkeep");
  const { t: tTasks } = useTranslation("tasks");
  const { t: tSpecies } = useTranslation("species");
  const { t: tNotifications } = useTranslation("notifications");
  const isAlone = useIsAlone();
  const stateOf = useUpkeepState();
  const { dueOn, everyDays } = entry;
  const isUsed = entry.stoppedOn === null && !entry.removed;
  const problem = isUsed ? entry.problem : null;
  const date = (day: string) => formatNearDay(day, i18n.language, today);

  return (
    <>
      {problem ? (
        <Banner
          tone="danger"
          icon="alert"
          title={t(problem.isUrgent ? "toRepairNow" : "toRepair")}
          text={[t("reported", { date: date(problem.day) }), problem.notes, problem.notSent && !isAlone ? tNotifications("alert.notSent") : null]
            .filter((part) => part !== null)
            .join(" · ")}
        />
      ) : null}
      <StateCard
        head={
          isUsed
            ? {
                label: t(`${kind}.next`),
                value: dueOn === null ? t("noService") : date(dueOn),
                detail: everyDays === null ? null : tTasks("reminders.every", { count: everyDays }),
                // What is to repair has its banner, over this.
                chip: problem ? null : stateOf(entry, today).chip,
              }
            : null
        }
        lines={[
          { name: "last", label: t(`${kind}.last`), value: entry.lastDoneOn === null ? t("neverDone") : date(entry.lastDoneOn) },
          { name: "species", label: t("species"), value: entry.species === null ? t("wholeFarm") : tSpecies(entry.species) },
          ...(entry.notes === null ? [] : [{ name: "notes", label: t("notes"), value: entry.notes }]),
        ]}
      />
    </>
  );
}

// What somebody planned for that very day: it is the same one cleaning, or the same service. A press leads to the task, where
// it is put off or taken back.
function PlannedRow({ plan, onOpen }: { plan: TurnPlan; onOpen: (taskId: string) => void }) {
  const { t } = useTranslation("upkeep");
  const planWords = usePlanWords();
  const said = planWords.ofTurn(plan).join(" · ");

  return (
    <View testID="planned-for-its-day">
      <Row
        leading={<Badge tone="neutral" icon="calendar" />}
        title={t("planned.title")}
        description={said === "" ? t("planned.open") : said}
        trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
        onPress={() => onOpen(plan.taskId)}
      />
    </View>
  );
}

// What is left of a supply, what was used of it lately, and when the app
// reminds to buy. Nobody is reminded of one that is no longer used.
function SupplyCard({ entry, today }: { entry: UpkeepEntry; today: string }) {
  const { t, i18n } = useTranslation("upkeep");
  const { t: tNotifications } = useTranslation("notifications");
  const stateOf = useUpkeepState();
  const { t: tFeed } = useTranslation("feed");
  const quantityWords = useQuantityWords();
  const stock = entry.stock ?? 0;
  const isKnown = supplyStateOf(entry) !== "unknown";
  const isUsed = entry.stoppedOn === null && !entry.removed;
  const reminder = entry.lowStock === null ? t("reminderAtNothing") : t("reminderAt", { quantity: quantityWords(entry.lowStock, entry.unit) });

  // Of an entry that nobody can place beside the last count: it is in the history under this, to be opened.
  const toPlace =
    entry.toPlace && entry.count
      ? tFeed("count.place.toCheck", { count: entry.unplaced ?? 1, date: formatNearDay(entry.count.day, i18n.language, today) })
      : null;

  return (
    <StateCard
      head={{
        label: t("nowInStock"),
        value: isKnown ? quantityWords(Math.max(stock, 0), entry.unit) : tFeed("notCounted"),
        detail: !isKnown ? tFeed("count.missing") : (toPlace ?? (stock < 0 ? t("missingPurchase") : null)),
        chip: isUsed ? stateOf(entry, today).chip : null,
      }}
      lines={[
        {
          name: "used",
          label: t("usedLately", { days: usageWindowDays }),
          value: quantityWords(usedLately(entry.records, today, entry.refused?.isNew), entry.unit),
        },
        ...(isUsed ? [{ name: "reminder", label: t("reminder"), value: reminder }] : []),
        ...(isUsed && entry.isEssential ? [{ name: "essential", label: t("supply.form.essential"), value: tNotifications("alert.shortage") }] : []),
        ...(entry.notes === null ? [] : [{ name: "notes", label: t("notes"), value: entry.notes }]),
      ]}
    />
  );
}

// How each thing that was noted shows beside its words.
const actBadges: Record<UpkeepAct, Pick<BadgeProps, "tone" | "icon">> = {
  done: { tone: "ok", icon: "check" },
  problem: { tone: "danger", icon: "alert" },
  repair: { tone: "ok", icon: "wrench" },
  purchase: { tone: "ok", icon: "plus" },
  usage: { tone: "neutral", icon: "fuel" },
};

// What was counted came in as well, and nobody bought it.
const countBadge: Pick<BadgeProps, "tone" | "icon"> = { tone: "neutral", icon: "check" };

// One line of the history: what was done, broken, bought or used, the day, by
// whom, and what was said of it. A press opens it to be corrected.
function HistoryRow({
  kind,
  unit,
  record,
  by,
  today,
  onOpen,
  onGiveUp,
}: {
  kind: PageKind;
  unit: string | null;
  record: UpkeepRecord;
  // Whoever noted it, when it is known.
  by: string | null;
  today: string;
  onOpen: () => void;
  onGiveUp: () => void;
}) {
  const { t, i18n } = useTranslation("upkeep");
  const quantityWords = useQuantityWords();
  const { versionsOfRecord } = useRefusedVersions();
  const { notesOn } = useNoteWords();
  const { t: tFeed } = useTranslation("feed");
  const name = record.isCount ? t(record.isFirst ? "acts.count" : "acts.countAgain") : t(`acts.${actName(kind, record.act)}`);
  // Of a count of an app of before nobody can always tell any more what was seen: it is to say again.
  const quantity = record.isCount && record.onHand === null ? tFeed("count.toConfirm") : record.quantity === null ? null : quantityWords(record.quantity, unit);
  const title = quantity === null ? name : `${name} · ${quantity}`;
  const isUnplaced = record.place === "unknown";
  const day = formatNearDay(record.day, i18n.language, today);

  if (record.refused) {
    const versions = versionsOfRecord(record, unit, today);
    return <RefusedUpkeepCard title={`${title} · ${day}`} about="record" refused={record.refused} versions={versions} onCorrect={onOpen} onGiveUp={onGiveUp} />;
  }
  return (
    <Row
      leading={<Badge {...(isUnplaced ? { tone: "warn", icon: "info" } : record.isCount ? countBadge : actBadges[record.act])} />}
      title={title}
      description={[
        isUnplaced ? tFeed("count.place.inHistory") : null,
        day,
        by,
        record.notes,
        // What was planned is said as that: it is not what somebody noted of the work.
        record.plan && record.plan.notes !== null ? t("planned.notes", { notes: notesOn(record.plan).join(" · ") }) : null,
      ]
        .filter((part) => part !== null)
        .join(" · ")}
      trailing={<Icon name="edit" size={20} color={colors["ink-2"]} />}
      onPress={onOpen}
    />
  );
}

// What can be noted of the entry. A cleaning is done in one press; what was
// done of a tool, or what broke, is said in words, and what was bought or used
// of a supply with its quantity.
function Actions({ entry, today, onNote, onCount }: { entry: UpkeepEntry; today: string; onNote: (act: UpkeepAct) => void; onCount: () => void }) {
  const { t } = useTranslation("upkeep");
  const { t: tFeed } = useTranslation("feed");
  const finish = useFinishUpkeep();
  const [failed, setFailed] = useState(false);

  if (entry.kind === "equipment") {
    return (
      <ActionBar>
        {entry.problem ? (
          <>
            <Button sharesLine icon="wrench" label={t("noteRepair")} onPress={() => onNote("repair")} />
            <Button sharesLine variant="soft" icon="plus" label={t("noteService")} onPress={() => onNote("done")} />
          </>
        ) : (
          <>
            <Button sharesLine icon="plus" label={t("noteService")} onPress={() => onNote("done")} />
            <Button sharesLine variant="soft" icon="alert" label={t("noteProblem")} onPress={() => onNote("problem")} />
          </>
        )}
      </ActionBar>
    );
  }
  if (entry.kind === "supply") {
    // Once nothing is left, the next thing to note is a purchase. Of one that nobody has counted, that comes first.
    const state = supplyStateOf(entry);
    const isEmpty = state === "empty";
    if (state === "unknown") {
      return (
        <ActionBar>
          <Button sharesLine icon="edit" label={tFeed("count.enter")} onPress={onCount} />
          <Button sharesLine variant="soft" icon="fuel" label={t("noteUsage")} onPress={() => onNote("usage")} />
        </ActionBar>
      );
    }
    const used = <Button key="usage" sharesLine variant={isEmpty ? "soft" : "primary"} label={t("noteUsage")} icon="fuel" onPress={() => onNote("usage")} />;
    const bought = (
      <Button key="purchase" sharesLine variant={isEmpty ? "primary" : "soft"} label={t("notePurchase")} icon="plus" onPress={() => onNote("purchase")} />
    );
    return <ActionBar>{isEmpty ? [bought, used] : [used, bought]}</ActionBar>;
  }
  const clean = async () => setFailed(!(await finish({ itemId: entry.id, need: "done", name: entry.name })).ok);
  return (
    <>
      {failed ? (
        <View className="px-5 py-1.5">
          <Banner tone="danger" icon="alert" text={t("failed")} />
        </View>
      ) : null}
      <ActionBar>
        {/* Once it is noted for today, the card over the history says so: there is nothing left to press for it. */}
        {entry.lastDoneOn === today ? null : <Button sharesLine icon="plus" label={t("logToday")} onPress={() => void clean()} />}
        <Button sharesLine variant="soft" label={t("anotherDay")} onPress={() => onNote("done")} />
      </ActionBar>
    </>
  );
}
