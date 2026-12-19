import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FlatList, Pressable, View } from "react-native";

import { SyncBanner } from "@/features/sync/sync-banner";
import { useStageWords } from "@/features/sheep/sheep-words";
import { dayOf, daysBetween } from "@/lib/calendar-date";
import { formatTime } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import { ActionBar, AppText, BackHeader, Banner, Button, Card, Checkbox, Chip, EmptyState, IconButton, ProgressBar, Screen } from "@/lib/ui";

import { bucketOf, type TaskAnimal, type TaskEntry } from "./task-records";
import { useDayChip } from "./tasks-screen";
import { useTaskEntry, useTaskWriter } from "./use-tasks";

// The space between two animals of the list.
function BetweenRows() {
  return <View className="h-2" />;
}

// The checklist of a task for several animals: how far it is, then one row
// per animal, ticked with a press and unticked with another. When the task
// says what to write on the health cards, each tick records it on the
// animal's card. The bar at the bottom ticks all the others at once.
export function TaskBatchScreen() {
  const { t, i18n } = useTranslation("tasks");
  const { t: tCommon } = useTranslation("common");
  const { t: tSheep } = useTranslation("sheep");
  const router = useRouter();
  const goBack = useGoBack("/tasks");
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const taskId = typeof id === "string" && id !== "" ? id : null;
  const task = useTaskEntry(taskId);
  const { tick, untick } = useTaskWriter();
  const stageWords = useStageWords();
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));

  const edit = () => {
    if (taskId) {
      router.push({ pathname: "/tasks/edit", params: { id: taskId } });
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
  const toggle = (animal: TaskAnimal) => {
    if (task) void perform(() => (animal.doneAt === null ? tick(task.id, [animal.id], dayOf(new Date())) : untick(animal.id)));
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
      <SyncBanner />
      {failed ? <Banner tone="danger" icon="alert" text={t("batch.failed")} /> : null}
      {task === undefined ? null : task === null ? (
        <EmptyState icon="tasks" title={t("gone.title")} text={t("gone.text")}>
          <Button variant="soft" label={tCommon("back")} onPress={goBack} />
        </EmptyState>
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
              <Pressable
                accessibilityRole="checkbox"
                aria-checked={animal.doneAt !== null}
                accessibilityLabel={t(animal.doneAt === null ? "batch.tick" : "batch.untick", { tag: animal.tag })}
                disabled={busy}
                onPress={() => toggle(animal)}
                className="min-h-14 flex-row items-center gap-3 rounded-2xl border border-line bg-card px-3 py-[7px] active:opacity-80"
                testID="task-animal">
                <Checkbox checked={animal.doneAt !== null} />
                <View className="flex-1">
                  <AppText variant="strong" numberOfLines={1}>
                    {animal.name ? `#${animal.tag} · ${animal.name}` : `#${animal.tag}`}
                  </AppText>
                  <AppText variant="description" color="muted" numberOfLines={1}>
                    {stageWords(animal, today)}
                  </AppText>
                </View>
                {animal.doneAt ? (
                  <AppText variant="description" color="muted">
                    {t("batch.doneAt", { time: formatTime(animal.doneAt, i18n.language) })}
                  </AppText>
                ) : null}
              </Pressable>
              {animal.reviewDates && animal.healthRecordId ? (
                <Banner
                  tone="warn"
                  icon="alert"
                  text={tSheep("health.reviewTitle")}
                  onPress={() =>
                    router.push({ pathname: "/animals/sheep/health", params: { id: animal.sheepId, record: animal.healthRecordId! } }, { withAnchor: true })
                  }
                />
              ) : null}
            </View>
          )}
          ListEmptyComponent={<EmptyState icon="sheep" title={t("batch.noAnimals.title")} text={t("batch.noAnimals.text")} />}
        />
      )}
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
                label={confirming ? t("batch.record") : t("batch.markOthers", { count: left })}
                onPress={tickOthers}
              />
            </View>
          </View>
        </ActionBar>
      ) : null}
    </Screen>
  );
}

// How far the task is: the animals done out of all, the bar, and the day.
function Progress({ task, today }: { task: TaskEntry; today: string }) {
  const { t } = useTranslation("tasks");
  const dayChip = useDayChip();
  const total = task.list.length;
  const done = task.list.filter((animal) => animal.doneAt !== null).length;
  const allDone = task.noEligibleAnimals || (total > 0 && done === total);
  const daysLeft = daysBetween(today, task.dueOn) ?? 0;
  const chip = allDone
    ? { tone: "ok" as const, icon: "check-circle" as const, label: t("done") }
    : dayChip({ day: task.dueOn, daysLeft, bucket: bucketOf(task.dueOn, today) }, today);
  const progress = task.noEligibleAnimals ? t("batch.noneLeft") : t("progress", { done, total });

  return (
    <View className="pb-3">
      <Card className="gap-2.5" testID="task-progress">
        <View className="flex-row flex-wrap items-start gap-x-3 gap-y-1.5">
          <View className="min-w-[45%] flex-1">
            <AppText variant="strong">{progress}</AppText>
            {task.health ? (
              <AppText variant="description" color="muted">
                {t("batch.savedOnCards")}
              </AppText>
            ) : null}
          </View>
          <Chip {...chip} />
        </View>
        <ProgressBar value={total === 0 ? 0 : done / total} tone={allDone ? "ok" : chip.tone === "danger" ? "danger" : "warn"} accessibilityLabel={progress} />
      </Card>
    </View>
  );
}
