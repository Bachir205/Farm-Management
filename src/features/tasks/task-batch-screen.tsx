import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FlatList, View } from "react-native";

import { usePeopleWords } from "@/features/farm/members/use-people";
import { oncePaths, type OpenedFrom } from "@/features/farm/upkeep/upkeep-paths";
import { SyncBanner } from "@/features/sync/sync-banner";
import { useCareWords } from "@/features/sheep/sheep-health";
import { useStageWords } from "@/features/sheep/sheep-words";
import { dayOf } from "@/lib/calendar-date";
import { formatCalendarDay, formatNearDay, formatTime } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import { ActionBar, AppText, BackHeader, Banner, Button, Card, CheckRow, Chip, EmptyState, IconButton, ProgressBar, Screen } from "@/lib/ui";

import { otherWithdrawalOf, standsOn, type SaleDay, type TaskAnimal, type TaskEntry } from "./task-records";
import { useDayChip } from "./task-words";
import { useTaskEntry, useTaskWriter } from "./use-tasks";

// The space between two animals of the list.
function BetweenRows() {
  return <View className="h-2" />;
}

// The checklist of a task for several animals: how far it is, then one row
// per animal, ticked with a press and unticked with another, with whoever
// ticked it. When the task says what to write on the health cards, each tick
// records it on the animal's card, and what there is to check about a card is
// said under its animal. The bar at the bottom ticks all the others at once.
// Opened from the tasks or, for a cleaning, from the page of the cleaning (`place`).
export function TaskBatchScreen({ place }: { place: OpenedFrom }) {
  const { t, i18n } = useTranslation("tasks");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const paths = oncePaths[place];
  const goBack = useGoBack(paths.home);
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const taskId = typeof id === "string" && id !== "" ? id : null;
  const task = useTaskEntry(taskId);
  const { tick, untick } = useTaskWriter();
  const stageWords = useStageWords();
  const { nameOf } = usePeopleWords();
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));

  const edit = () => {
    if (taskId) {
      router.push({ pathname: paths.form, params: { id: taskId } });
    }
  };
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const writing = useRef(false);
  const pending = task?.list.filter((animal) => !animal.doneAt).map((animal) => animal.id) ?? [];
  const left = pending.length;
  const selection = JSON.stringify([taskId, task?.health, pending]);
  const confirming = confirmation === selection;
  const perform = async (work: () => Promise<{ ok: boolean }>) => {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setFailed(false);
    setConfirmation(null);
    try {
      const result = await work();
      setFailed(!result.ok);
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };
  // The event the tick wrote, over this list: the next animal is there again
  // once it is corrected. Or all the health of the animal, when it wrote none.
  const openCard = ({ sheepId, healthRecordId }: TaskAnimal) => {
    if (healthRecordId) {
      router.push({ pathname: "/tasks/health", params: { id: sheepId, record: healthRecordId } }, { withAnchor: place === "farm" });
    } else {
      router.push({ pathname: "/animals/sheep/profile", params: { id: sheepId, tab: "health" } }, { withAnchor: true });
    }
  };
  const toggle = (animal: TaskAnimal) => {
    if (task) void perform(() => (animal.doneAt === null ? tick(task.id, [animal.id], dayOf(new Date())) : untick(animal.id)));
  };
  // Who ticked it, and at what time or, since then, on what day.
  const doneWords = ({ doneAt, by }: TaskAnimal) => {
    if (doneAt === null) {
      return undefined;
    }
    const day = dayOf(new Date(doneAt));
    const isToday = day === today;
    const when = isToday ? formatTime(doneAt, i18n.language) : formatNearDay(day, i18n.language, today);
    const name = nameOf(by);
    return name !== null ? t("batch.doneBy", { name, time: when }) : isToday ? t("batch.doneAt", { time: when }) : t("doneOn", { date: when });
  };
  const tickOthers = () => {
    if (!task || !left) return;
    if (task.health && left > 1 && !confirming) {
      setConfirmation(selection);
      return;
    }
    void perform(() => tick(task.id, pending, dayOf(new Date())));
  };

  return (
    <Screen>
      <BackHeader
        title={task?.title ?? t("title")}
        subtitle={task ? [task.health?.title ?? null, task.notes].filter((part) => part !== null).join(" · ") || undefined : undefined}
        backLabel={tCommon("back")}
        onBack={goBack}
        trailing={task ? <IconButton icon="edit" accessibilityLabel={t("batch.edit")} onPress={edit} /> : undefined}
      />
      {failed ? <Banner tone="danger" icon="alert" text={t("batch.failed")} /> : null}
      {task === undefined ? null : task === null ? (
        <>
          <SyncBanner />
          <EmptyState icon="tasks" title={t("gone.title")} text={t("gone.text")}>
            <Button variant="soft" label={tCommon("back")} onPress={goBack} />
          </EmptyState>
        </>
      ) : (
        <FlatList
          className="flex-1"
          data={task.list}
          keyExtractor={(animal) => animal.id}
          extraData={task}
          contentContainerClassName="px-5 pb-6 pt-1.5"
          ItemSeparatorComponent={BetweenRows}
          ListHeaderComponent={<Progress task={task} today={today} />}
          renderItem={({ item: animal }) => (
            <View className="gap-1">
              <CheckRow
                title={animal.name ? `#${animal.tag} · ${animal.name}` : `#${animal.tag}`}
                description={stageWords(animal, today)}
                checked={animal.doneAt !== null}
                done={doneWords(animal)}
                accessibilityLabel={t(animal.doneAt === null ? "batch.tick" : "batch.untick", { tag: animal.tag })}
                disabled={busy}
                onPress={() => toggle(animal)}
                testID="task-animal"
              />
              <CardNotice task={task} animal={animal} today={today} onOpen={() => openCard(animal)} />
            </View>
          )}
          ListEmptyComponent={<EmptyState icon="sheep" title={t("batch.noAnimals.title")} text={t("batch.noAnimals.text")} />}
        />
      )}
      {/* Not above the list: each tick is sent at once, and the next animal would move under the finger. */}
      {task ? <SyncBanner /> : null}
      {task && left > 0 ? (
        <ActionBar>
          <View className="flex-1 gap-2">
            {confirming ? <AppText variant="strong">{t("batch.confirm", { count: left, product: task.health?.title })}</AppText> : null}
            <View className="flex-row flex-wrap gap-2">
              {confirming ? <Button className="grow" variant="soft" label={tCommon("back")} onPress={() => setConfirmation(null)} /> : null}
              <Button
                className="grow"
                icon="check"
                loading={busy}
                label={confirming ? t("batch.record") : t(left === task.list.length ? "batch.markAll" : "batch.markOthers", { count: left })}
                onPress={tickOthers}
              />
            </View>
          </View>
        </ActionBar>
      ) : null}
    </Screen>
  );
}

// What there is to check on the card of an animal that was ticked: a question
// about its care, or another "Do not sell until" day than the task has by now.
// Both days are then there, one under the other, in orange when the card lets
// the animal go first.
function CardNotice({ task, animal, today, onOpen }: { task: TaskEntry; animal: TaskAnimal; today: string; onOpen: () => void }) {
  const { t, i18n } = useTranslation("tasks");
  const { t: tSheep } = useTranslation("sheep");
  const careWords = useCareWords();
  if (animal.reviewDates) {
    return <Banner tone="warn" icon="alert" text={tSheep("health.reviewTitle")} onPress={onOpen} />;
  }
  const other = otherWithdrawalOf(task, animal, today);
  if (other === null) {
    return null;
  }
  // Two products of one kind are told apart by their names.
  const sameKind = other.card?.kind === other.task.kind;
  const says = ({ until, kind, title }: SaleDay) => {
    const day = until === null ? t("batch.otherDay.noDay") : formatCalendarDay(until, i18n.language);
    return title === undefined ? day : `${sameKind ? title : careWords(kind, title)} · ${day}`;
  };
  return (
    <Banner
      tone={other.early ? "warn" : "neutral"}
      icon={other.early ? "alert" : "info"}
      title={t("batch.otherDay.title")}
      text={[
        t("batch.otherDay.card", { says: other.card === null ? t("batch.otherDay.unwritten") : says(other.card) }),
        t("batch.otherDay.task", { says: says(other.task) }),
      ].join("\n")}
      onPress={onOpen}
    />
  );
}

// How far the task is: the animals done out of all, the bar, and the day. And
// for how many of them the card has another day than the task: in a long list
// they are further down.
function Progress({ task, today }: { task: TaskEntry; today: string }) {
  const { t } = useTranslation("tasks");
  const dayChip = useDayChip();
  const total = task.list.length;
  const done = task.list.filter((animal) => animal.doneAt !== null).length;
  const allDone = task.noEligibleAnimals || (total > 0 && done === total);
  const chip = allDone ? { tone: "ok" as const, icon: "check-circle" as const, label: t("done") } : dayChip(standsOn(task.dueOn, today), today);
  const progress = task.noEligibleAnimals ? t("batch.noneLeft") : t("progress", { done, total });
  const others = task.list.map((animal) => otherWithdrawalOf(task, animal, today)).filter((other) => other !== null);
  const early = others.some((other) => other.early);

  return (
    <View className="pb-3">
      <Card className="gap-2.5" testID="task-progress">
        <View className="flex-row flex-wrap items-start gap-x-3 gap-y-1.5">
          <View className="min-w-[45%] flex-1">
            <AppText variant="strong">{progress}</AppText>
            {task.health && others.every((other) => other.card !== null) ? (
              <AppText variant="description" color="muted">
                {t("batch.savedOnCards")}
              </AppText>
            ) : null}
          </View>
          <Chip {...chip} />
        </View>
        {others.length > 0 ? (
          <View className="flex-row">
            <Chip tone={early ? "warn" : "neutral"} icon={early ? "alert" : "info"} label={t("batch.otherDay.count", { count: others.length })} />
          </View>
        ) : null}
        <ProgressBar value={total === 0 ? 0 : done / total} tone={allDone ? "ok" : chip.tone === "danger" ? "danger" : "warn"} accessibilityLabel={progress} />
      </Card>
    </View>
  );
}
