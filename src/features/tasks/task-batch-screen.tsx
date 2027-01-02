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
import { ActionBar, AppText, BackHeader, Banner, Button, Card, CheckRow, Chip, EmptyState, IconButton, ProgressBar, Screen, type ChipProps } from "@/lib/ui";

import { careProgressOf, otherWithdrawalOf, standsOn, type CareProgress, type SaleDay, type TaskAnimal, type TaskEntry } from "./task-records";
import { useDayChip } from "./task-words";
import { useTaskEntry, useTaskWriter } from "./use-tasks";

// The space between two animals of the list.
function BetweenRows() {
  return <View className="h-2" />;
}

// The checklist of a task for several animals: how far it is, then one row
// per animal, ticked with a press and unticked with another, with whoever
// ticked it. When the task says what to write on the health cards, each tick
// records it on the animal's card: how many cards have it is then what the list
// counts, and what there is to check about one is said under its animal. The bar
// at the bottom ticks all the others at once.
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
  // Not one whose undo the farm has refused: it is ticked there, and somebody decides on it first.
  const pending = task?.list.filter((animal) => !animal.doneAt && animal.care !== "review").map((animal) => animal.id) ?? [];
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
                // Alone, it has the whole line, and its words go on to a second one on a narrow phone.
                className={confirming ? "grow" : "w-full"}
                icon="check"
                loading={busy}
                label={
                  confirming
                    ? t("batch.record")
                    : task.health
                      ? t(left === task.list.length ? "batch.care.logAll" : "batch.care.logOthers", { count: left })
                      : t(left === task.list.length ? "batch.markAll" : "batch.markOthers", { count: left })
                }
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
  const router = useRouter();
  if (animal.reviewDates) {
    return <Banner tone="warn" icon="alert" text={tSheep("health.reviewTitle")} onPress={onOpen} />;
  }
  if (animal.care === "review" && (task.health || animal.healthRecordId)) {
    return <Banner tone="danger" icon="alert" text={t("batch.care.refused")} onPress={() => router.push("/")} />;
  }
  const other = otherWithdrawalOf(task, animal, today);
  // The card names another care: whoever knows what was given looks at it. Where the days differ as well, both are named under this.
  if (animal.otherCare && other === null) {
    const { kind, title } = animal.otherCare;
    return <Banner tone="warn" icon="alert" text={t("batch.care.otherOnCard", { care: careWords(kind, title) })} onPress={onOpen} />;
  }
  if (other === null) {
    return task.health && (animal.care === "missing" || animal.care === "notHere") ? (
      <Banner
        tone={animal.care === "missing" ? "warn" : "neutral"}
        icon={animal.care === "missing" ? "alert" : "clock"}
        text={t(animal.care === "missing" ? "batch.care.unwritten" : "batch.care.onItsWay")}
        onPress={onOpen}
      />
    ) : null;
  }
  // Two products of one kind are told apart by their names.
  const sameKind = other.card?.kind === other.task.kind;
  const says = ({ until, kind, title }: SaleDay) => {
    const day = until === null ? t("batch.otherDay.noDay") : t("batch.otherDay.through", { date: formatCalendarDay(until, i18n.language) });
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

// How far the task is, the bar, and the day. Of a task that writes on the health cards, how many
// cards have the care, and by itself all that keeps the others from having it: a tick alone is
// no care. And for how many of them the card has another day than the task: in a long list
// they are further down.
function Progress({ task, today }: { task: TaskEntry; today: string }) {
  const { t, i18n } = useTranslation("tasks");
  const { t: tSheep } = useTranslation("sheep");
  const dayChip = useDayChip();
  const careWords = useCareProgressWords();
  const total = task.list.length;
  const care = careProgressOf(task);
  const done = care ? care.onCards : task.list.filter((animal) => animal.doneAt !== null).length;
  const allDone = total > 0 && done === total;
  // Everyone is ticked, and yet a card does not have the care, or somebody has to decide on it.
  const isToReview = care !== null && !allDone && total > 0 && care.left === 0;
  const chip: ChipProps | null = task.noEligibleAnimals
    ? null
    : allDone
      ? { tone: "ok", icon: "check-circle", label: t("done") }
      : isToReview
        ? { tone: "warn", icon: "alert", label: t("batch.care.toReview") }
        : dayChip(standsOn(task.dueOn, today), today);
  const { progress, lines } = care && total > 0 ? careWords(care) : { progress: t("progress", { done, total }), lines: [] };
  const others = task.list.map((animal) => otherWithdrawalOf(task, animal, today)).filter((other) => other !== null);
  const early = others.some((other) => other.early);
  // What a tick holds the animal to, as long as that day is not over.
  const until = task.health?.withdrawalUntil ?? null;
  const hold = until !== null && until >= today ? tSheep("health.saleHold", { date: formatNearDay(until, i18n.language, today) }) : null;

  return (
    <View className="pb-3">
      <Card className="gap-2.5" testID="task-progress">
        <View className="flex-row flex-wrap items-start gap-x-3 gap-y-1.5">
          <View className="min-w-[45%] flex-1">
            <AppText variant="strong">{task.noEligibleAnimals ? t("batch.noneLeft") : progress}</AppText>
            {lines.map((line) => (
              <AppText key={line} variant="description" color="muted">
                {line}
              </AppText>
            ))}
            {hold === null ? null : <AppText variant="description">{hold}</AppText>}
          </View>
          {chip ? <Chip {...chip} /> : null}
        </View>
        {others.length > 0 ? (
          <View className="flex-row">
            <Chip tone={early ? "warn" : "neutral"} icon={early ? "alert" : "info"} label={t("batch.otherDay.count", { count: others.length })} />
          </View>
        ) : null}
        {total === 0 ? null : (
          <ProgressBar value={done / total} tone={allDone ? "ok" : chip?.tone === "danger" ? "danger" : "warn"} accessibilityLabel={progress} />
        )}
      </Card>
    </View>
  );
}

// "Care recorded for 1 of 2 animals", then what is left to do, or that every card has it, which is
// only said when the farm has it so of each of them; and each thing that keeps it from that, by itself.
function useCareProgressWords() {
  const { t } = useTranslation("tasks");

  return (care: CareProgress): { progress: string; lines: string[] } => {
    const { total, left, onCards, others, recorded } = care;
    const isWhole = total > 0 && onCards === total;
    const ticked = total - left;
    const exceptions = (["waits", "review", "missing", "notHere"] as const).flatMap((state) =>
      care[state] > 0 ? [t(`batch.care.${state}`, { count: care[state] })] : [],
    );
    return {
      progress: total === 1 ? t(isWhole ? "batch.care.onlyOne.done" : "batch.care.onlyOne.toDo") : t("batch.care.onCards", { count: onCards, total }),
      lines: [
        ...(ticked === 0 ? [t("batch.care.start")] : left > 0 ? [t("batch.care.left", { count: left })] : []),
        ...(isWhole && recorded === total ? [t("batch.care.all", { count: total })] : []),
        ...(others > 0 ? [t("batch.care.others", { count: others })] : []),
        ...exceptions,
      ],
    };
  };
}
