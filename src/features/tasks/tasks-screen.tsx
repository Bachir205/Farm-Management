import { useRouter, type Href } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { RefreshControl, ScrollView, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { NothingYet } from "@/features/farm/nothing-yet";
import { SpeciesSwitcher } from "@/features/farm/species-switcher";
import { upkeepIcons, upkeepPaths } from "@/features/farm/upkeep/upkeep-paths";
import type { UpkeepDone, UpkeepDue } from "@/features/farm/upkeep/upkeep-records";
import { useUpkeepWriter } from "@/features/farm/upkeep/use-upkeep";
import { useCareWords } from "@/features/sheep/sheep-health";
import { SyncBanner } from "@/features/sync/sync-banner";
import { useSync } from "@/features/sync/sync-context";
import { dayOf } from "@/lib/calendar-date";
import { formatCalendarDay, formatNearDay, formatNumber } from "@/lib/i18n/format";
import { useOnScreenFocus, useCloseAboveWhenChanged } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { AppText, Badge, Button, Card, Chip, Icon, IconButton, Row, Screen, ScreenHeader, Tabs, type ChipProps, type IconName } from "@/lib/ui";

import { boardFor, doneOf, type Board, type BoardItem, type Bucket, type Task, type TaskKind } from "./task-records";
import { useBoard, useTaskWriter } from "./use-tasks";

type List = "toDo" | "upcoming" | "done";

// The icon of each kind of task.
export const kindIcons: Record<TaskKind, IconName> = {
  health: "syringe",
  breeding: "heart",
  feed: "sack",
  cleaning: "droplet",
  maintenance: "wrench",
  general: "tasks",
};

// The chip of a day: how late it is, that it is today, or how far it is.
export function useDayChip() {
  const { t, i18n } = useTranslation("tasks");

  return (item: Pick<BoardItem, "day" | "daysLeft" | "bucket">, today: string): ChipProps => {
    switch (item.bucket) {
      case "late":
        return { tone: "danger", icon: "alert", label: t("late", { count: -item.daysLeft }) };
      case "today":
        return { tone: "warn", icon: "clock", label: t("dueToday") };
      case "week":
        return { tone: "neutral", icon: "calendar", label: t("inDays", { count: item.daysLeft }) };
      default:
        return { tone: "neutral", icon: "calendar", label: t("on", { date: formatNearDay(item.day, i18n.language, today) }) };
    }
  };
}

// The Tasks tab: what is late, for today and for this week, with what the
// app reminds of by itself; then what comes later, and what was done.
export function TasksScreen() {
  const { t } = useTranslation("tasks");
  const { t: tTabs } = useTranslation("tabs");
  const router = useRouter();
  const { species, farm } = useFarm();
  useCloseAboveWhenChanged(farm ? `${farm.id}:${farm.role}` : null);
  const { syncNow } = useSync();
  const [today, setToday] = useState(() => dayOf(new Date()));
  const { board, giveUp } = useBoard(today);
  const { complete } = useTaskWriter();
  const [list, setList] = useState<List>("toDo");
  const [pulled, setPulled] = useState(false);

  useOnScreenFocus(() => {
    setToday(dayOf(new Date()));
    // Someone else may have entered or done a task since.
    void syncNow();
  });

  const readAgain = async () => {
    setPulled(true);
    await syncNow();
    setPulled(false);
  };

  const shown = board ? boardFor(board, species) : undefined;
  const toDoCount = shown ? shown.late.length + shown.today.length + shown.week.length : 0;
  // A line is kept over the title while the phone's database is read, so the title does not move.
  const eyebrow = shown === undefined ? "\u00a0" : t("toDoToday", { count: shown.late.length + shown.today.length });

  const openTask = (task: Task) =>
    router.push(
      task.noEligibleAnimals || task.animals.total > 0
        ? { pathname: "/tasks/batch", params: { id: task.id } }
        : { pathname: "/tasks/edit", params: { id: task.id } },
    );
  // A reminder leads to what it is about, in another tab: that tab opens on it, its own screen behind.
  const openElsewhere = (href: Href) => router.push(href, { withAnchor: true });
  const openReminder = (item: BoardItem) => {
    if (item.source === "health") {
      if (item.animals.length === 1) {
        openElsewhere({ pathname: "/animals/sheep/profile", params: { id: item.animals[0]?.id ?? "", tab: "health" } });
      } else {
        router.push({ pathname: "/tasks/new", params: { care: item.care, title: item.title, day: item.day } });
      }
    } else if (item.source === "lambing") {
      openElsewhere({ pathname: "/animals/sheep/profile", params: { id: item.ewe.id, tab: "breeding" } });
    } else if (item.source === "feed") {
      openElsewhere("/farm/feed");
    } else if (item.source === "upkeep") {
      openUpkeep(item);
    }
  };
  const openUpkeep = ({ kind, itemId }: Pick<UpkeepDue, "kind" | "itemId">) => openElsewhere({ pathname: upkeepPaths[kind].item, params: { id: itemId } });

  return (
    <Screen>
      <ScreenHeader
        eyebrow={eyebrow}
        title={tTabs("tasks")}
        trailing={<IconButton icon="plus" accessibilityLabel={t("add")} onPress={() => router.push("/tasks/new")} />}
      />
      <SyncBanner />
      <ScrollView
        contentContainerClassName="gap-3 px-5 pb-6 pt-1.5"
        refreshControl={<RefreshControl refreshing={pulled} onRefresh={readAgain} colors={[colors.primary]} tintColor={colors.primary} />}>
        <SpeciesSwitcher includeAll />
        <Tabs<List>
          accessibilityLabel={t("tabs.label")}
          value={list}
          onChange={setList}
          tabs={[
            { value: "toDo", label: t("tabs.toDo", { count: toDoCount }) },
            { value: "upcoming", label: t("tabs.upcoming") },
            { value: "done", label: t("tabs.done") },
          ]}
        />
        {shown === undefined ? null : list === "toDo" ? (
          <ToDo
            board={shown}
            today={today}
            onOpenTask={openTask}
            onOpenReminder={openReminder}
            onDone={(task) => void complete(task.id, true)}
            onGiveUp={giveUp}
          />
        ) : list === "upcoming" ? (
          shown.upcoming.length === 0 ? (
            <NothingYet icon="calendar" title={t("empty.upcoming.title")} text={t("empty.upcoming.text")}>
              <Button icon="plus" label={t("add")} onPress={() => router.push("/tasks/new")} />
            </NothingYet>
          ) : (
            <Section
              bucket="upcoming"
              items={shown.upcoming}
              today={today}
              onOpenTask={openTask}
              onOpenReminder={openReminder}
              onDone={(task) => void complete(task.id, true)}
            />
          )
        ) : shown.done.length + shown.upkeepDone.length === 0 ? (
          <NothingYet icon="check" title={t("empty.done.title")} text={t("empty.done.text")} />
        ) : (
          <View className="gap-2" testID="tasks-done">
            {doneOf(shown).map((item) =>
              item.source === "task" ? (
                <DoneRow
                  key={item.task.id}
                  task={item.task}
                  today={today}
                  onOpen={() => openTask(item.task)}
                  onToDoAgain={() => void complete(item.task.id, false)}
                />
              ) : (
                <UpkeepDoneRow key={`${item.act} ${item.itemId} ${item.day}`} done={item} today={today} onOpen={() => openUpkeep(item)} />
              ),
            )}
          </View>
        )}
      </ScrollView>
    </Screen>
  );
}

type ToDoProps = {
  board: Board;
  today: string;
  onOpenTask: (task: Task) => void;
  onOpenReminder: (item: BoardItem) => void;
  onDone: (task: Task) => void;
  onGiveUp: (taskId: string) => Promise<void>;
};

// The first list: what the server refused first, then the three parts.
function ToDo({ board, today, onOpenTask, onOpenReminder, onDone, onGiveUp }: ToDoProps) {
  const { t } = useTranslation("tasks");
  const router = useRouter();
  const nothing = board.late.length + board.today.length + board.week.length === 0;

  return (
    <>
      {board.refused.map((task) => (
        <RefusedTaskCard
          key={task.id}
          task={task}
          onCorrect={() => router.push({ pathname: "/tasks/edit", params: { id: task.id } })}
          onGiveUp={() => void onGiveUp(task.id)}
        />
      ))}
      {nothing ? (
        <NothingYet icon="check" title={t("empty.toDo.title")} text={t("empty.toDo.text")}>
          <Button icon="plus" label={t("add")} onPress={() => router.push("/tasks/new")} />
        </NothingYet>
      ) : (
        (["late", "today", "week"] as const).map((bucket) =>
          board[bucket].length === 0 ? null : (
            <Section key={bucket} bucket={bucket} items={board[bucket]} today={today} onOpenTask={onOpenTask} onOpenReminder={onOpenReminder} onDone={onDone} />
          ),
        )
      )}
    </>
  );
}

type SectionProps = {
  bucket: Bucket;
  items: readonly BoardItem[];
  today: string;
  onOpenTask: (task: Task) => void;
  onOpenReminder: (item: BoardItem) => void;
  onDone: (task: Task) => void;
};

// One part of the board: its title, then its rows.
function Section({ bucket, items, today, onOpenTask, onOpenReminder, onDone }: SectionProps) {
  const { t } = useTranslation("tasks");

  return (
    <View className="gap-2" testID={`tasks-${bucket}`}>
      <AppText variant="subtitle" accessibilityRole="header" className="pt-1">
        {t(`sections.${bucket}`)}
      </AppText>
      {items.map((item) =>
        item.source === "task" ? (
          <TaskRow key={item.task.id} item={item} task={item.task} today={today} onOpen={() => onOpenTask(item.task)} onDone={() => onDone(item.task)} />
        ) : (
          <ReminderRow key={reminderKey(item)} item={item} today={today} onOpen={() => onOpenReminder(item)} />
        ),
      )}
    </View>
  );
}

export const reminderKey = (item: BoardItem) =>
  item.source === "health"
    ? `health ${item.care} ${item.title} ${item.day}`
    : item.source === "lambing"
      ? `lambing ${item.matingId}`
      : item.source === "feed"
        ? `feed ${item.itemId}`
        : item.source === "upkeep"
          ? `upkeep ${item.need} ${item.itemId}`
          : "";

// A task that was entered: its kind, how far it is, and the way to do it. A
// task for several animals opens its checklist; one thing to do is done in one press.
export function TaskRow({ item, task, today, onOpen, onDone }: { item: BoardItem; task: Task; today: string; onOpen: () => void; onDone: () => void }) {
  const { t } = useTranslation("tasks");
  const dayChip = useDayChip();
  const chip = dayChip(item, today);
  const batch = task.animals.total > 0;
  // A checklist says how far it is, with its day as a chip; one thing to do
  // says its day in words, so that its Done button has the room of the row.
  const parts = batch
    ? [t("progress", { done: task.animals.done, total: task.animals.total }), task.health?.title ?? null, task.notes]
    : [item.bucket === "today" ? null : chip.label, task.notes ?? t(`kinds.${task.kind}`)];
  const described = parts.filter((part) => part !== null);

  return (
    <View testID="task-row">
      <Row
        leading={<Badge tone={chip.tone === "danger" || chip.tone === "warn" ? chip.tone : "neutral"} icon={kindIcons[task.kind]} />}
        title={task.title}
        description={described.length > 0 ? described.join(" · ") : t(`kinds.${task.kind}`)}
        trailing={
          batch ? (
            <View className="flex-row items-center gap-2">
              <Chip {...chip} />
              <Icon name="chevron-right" size={20} color={colors["ink-2"]} />
            </View>
          ) : (
            <Button variant="soft" size="small" icon="check" label={t("done")} onPress={onDone} />
          )
        }
        onPress={onOpen}
      />
    </View>
  );
}

// What the app reminds of: a vaccine or a product due, a lambing expected,
// a feed or a supply that runs out, a cleaning, a service or a repair. A press
// leads to what it is about.
export function ReminderRow({ item, today, onOpen }: { item: BoardItem; today: string; onOpen: () => void }) {
  const { t, i18n } = useTranslation("tasks");
  const { t: tSheep } = useTranslation("sheep");
  const { t: tUpkeep } = useTranslation("upkeep");
  const dayChip = useDayChip();
  const chip = dayChip(item, today);
  const badgeTone = chip.tone === "danger" || chip.tone === "warn" ? chip.tone : "neutral";

  if (item.source === "health") {
    const one = item.animals.length === 1 ? item.animals[0] : undefined;
    return (
      <View testID="reminder-row">
        <Row
          leading={<Badge tone={badgeTone} icon={item.care === "deworming" ? "pill" : "syringe"} />}
          title={t("reminders.health", { care: tSheep(`health.kinds.${item.care}`), title: item.title })}
          description={one ? t("reminders.healthForOne", { tag: one.tag }) : t("reminders.healthFor", { count: item.animals.length })}
          trailing={
            <View className="flex-row items-center gap-2">
              <Chip {...chip} />
              <Icon name="chevron-right" size={20} color={colors["ink-2"]} />
            </View>
          }
          onPress={onOpen}
        />
      </View>
    );
  }
  if (item.source === "lambing") {
    return (
      <View testID="reminder-row">
        <Row
          leading={<Badge tone={badgeTone} icon="heart" />}
          title={t("reminders.lambing", { tag: item.ewe.tag })}
          description={t(item.bucket === "late" ? "reminders.lambingOverdue" : "reminders.lambingExpected", {
            date: formatNearDay(item.day, i18n.language, today),
          })}
          trailing={
            <View className="flex-row items-center gap-2">
              <Chip {...chip} />
              <Icon name="chevron-right" size={20} color={colors["ink-2"]} />
            </View>
          }
          onPress={onOpen}
        />
      </View>
    );
  }
  if (item.source === "feed") {
    const out = item.status === "empty";
    return (
      <View testID="reminder-row">
        <Row
          leading={<Badge tone={out ? "danger" : "warn"} icon="sack" />}
          title={t(out ? "reminders.feedOut" : "reminders.feedLow", { name: item.name })}
          description={out || item.daysOfStock === null ? t("reminders.noStock") : t("reminders.daysOfStock", { count: item.daysOfStock })}
          trailing={
            <View className="flex-row items-center gap-2">
              {out ? null : <Chip tone="neutral" icon="calendar" label={t("before", { date: formatNearDay(item.day, i18n.language, today) })} />}
              <Icon name="chevron-right" size={20} color={colors["ink-2"]} />
            </View>
          }
          onPress={onOpen}
        />
      </View>
    );
  }
  if (item.source === "upkeep" && item.need === "buy") {
    // It is bought with its quantity, on its own page: not in one press from here.
    const out = item.left.quantity <= 0;
    const quantity = tUpkeep("quantity", { quantity: formatNumber(item.left.quantity, i18n.language, 2), unit: item.left.unit });
    return (
      <View testID="reminder-row">
        <Row
          leading={<Badge tone={out ? "danger" : "warn"} icon={upkeepIcons.supply} />}
          title={t(out ? "reminders.feedOut" : "reminders.buy", { name: item.name })}
          description={out ? t("reminders.noStock") : tUpkeep("left", { quantity })}
          trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
          onPress={onOpen}
        />
      </View>
    );
  }
  return item.source === "upkeep" ? <UpkeepReminderRow item={item} today={today} onOpen={onOpen} /> : null;
}

// What a cleaning, a service or a repair is called among the tasks: "Clean: Shelter A".
const upkeepTitle = ({ kind, need }: { kind: UpkeepDue["kind"]; need: UpkeepDone["act"] }) =>
  need === "repair" ? "reminders.repair" : kind === "cleaning" ? "reminders.clean" : "reminders.service";

type UpkeepToDo = Extract<BoardItem, { source: "upkeep"; need: "done" | "repair" }>;

// A cleaning or a service due, or a tool to repair: one thing to do, done in
// one press like a task that was entered. The next one is counted from then.
function UpkeepReminderRow({ item, today, onOpen }: { item: UpkeepToDo; today: string; onOpen: () => void }) {
  const { t, i18n } = useTranslation("tasks");
  const dayChip = useDayChip();
  const { markDone } = useUpkeepWriter();
  const chip = dayChip(item, today);
  const isRepair = item.need === "repair";
  const tone = isRepair ? "danger" : chip.tone === "danger" || chip.tone === "warn" ? chip.tone : "neutral";
  const parts = isRepair
    ? [item.problem?.notes ?? t("reminders.reported", { date: formatNearDay(item.problem?.day ?? today, i18n.language, today) })]
    : [item.bucket === "today" ? null : chip.label, t("reminders.every", { count: item.everyDays ?? 0 })];

  return (
    <View testID="reminder-row">
      <Row
        leading={<Badge tone={tone} icon={upkeepIcons[item.kind]} />}
        title={t(upkeepTitle(item), { name: item.name })}
        description={parts.filter((part) => part !== null).join(" · ")}
        trailing={
          // Nothing is done twice on one day.
          item.doneToday && !isRepair ? (
            <Icon name="chevron-right" size={20} color={colors["ink-2"]} />
          ) : (
            <Button variant="soft" size="small" icon="check" label={t("done")} onPress={() => void markDone(item)} />
          )
        }
        onPress={onOpen}
      />
    </View>
  );
}

// The same once it was done: when, and the way to take it back while nothing was done since.
function UpkeepDoneRow({ done, today, onOpen }: { done: UpkeepDone; today: string; onOpen: () => void }) {
  const { t, i18n } = useTranslation("tasks");
  const { toDoAgain } = useUpkeepWriter();

  return (
    <View testID="task-row">
      <Row
        done
        leading={<Badge tone="ok" icon="check" />}
        title={t(upkeepTitle({ kind: done.kind, need: done.act }), { name: done.name })}
        description={t("doneOn", { date: formatNearDay(done.day, i18n.language, today) })}
        trailing={
          done.last ? (
            <Button variant="ghost" size="small" label={t("toDoAgain")} onPress={() => void toDoAgain(done)} />
          ) : (
            <Icon name="chevron-right" size={20} color={colors["ink-2"]} />
          )
        }
        onPress={onOpen}
      />
    </View>
  );
}

// A task that was done: when, and the way to do it again.
function DoneRow({ task, today, onOpen, onToDoAgain }: { task: Task; today: string; onOpen: () => void; onToDoAgain: () => void }) {
  const { t, i18n } = useTranslation("tasks");
  const doneDay = task.completedAt ? dayOf(new Date(task.completedAt)) : task.dueOn;

  return (
    <View testID="task-row">
      <Row
        done
        leading={<Badge tone="ok" icon="check" />}
        title={task.title}
        description={task.noEligibleAnimals ? t("batch.noneLeft") : t("doneOn", { date: formatNearDay(doneDay, i18n.language, today) })}
        trailing={
          task.noEligibleAnimals || task.animals.total > 0 ? (
            <Icon name="chevron-right" size={20} color={colors["ink-2"]} />
          ) : (
            <Button variant="ghost" size="small" label={t("toDoAgain")} onPress={onToDoAgain} />
          )
        }
        onPress={onOpen}
      />
    </View>
  );
}

// One version of a task: its title, its day and the care it plans, whole.
function PlanVersion({ from, plan }: { from: string; plan: Pick<Task, "title" | "dueOn" | "health"> }) {
  const { t: tSheep, i18n } = useTranslation("sheep");
  const careWords = useCareWords();
  const day = (value: string) => formatCalendarDay(value, i18n.language);
  const { health } = plan;
  const parts = [plan.title, day(plan.dueOn)];
  if (health) {
    parts.push(careWords(health.kind, health.title));
    if (health.nextDueOn !== null) {
      parts.push(tSheep("health.next", { date: day(health.nextDueOn) }));
    }
    parts.push(
      health.withdrawalUntil !== null ? tSheep("health.doNotSellBefore", { date: day(health.withdrawalUntil) }) : tSheep("health.refused.noWithdrawal"),
    );
  }
  return (
    <View>
      <AppText variant="description" color="muted">
        {from}
      </AppText>
      <AppText>{parts.join(" · ")}</AppText>
    </View>
  );
}

// A task the server would not take as this phone has it: the card says so,
// in red, and offers to correct it or to give it up. When the farm has a
// version of it, someone else's as a rule, both are there to compare.
function RefusedTaskCard({ task, onCorrect, onGiveUp }: { task: Task; onCorrect: () => void; onGiveUp: () => void }) {
  const { t } = useTranslation("tasks");
  const { refused, accepted } = task;
  if (!refused) {
    return null;
  }
  const giveUp = refused.isNew ? "refused.remove" : accepted === "removed" ? "refused.removeHere" : accepted ? "refused.useFarm" : "refused.undo";

  return (
    <Card className="gap-3">
      <View className="flex-row items-center gap-3">
        <Badge tone="danger" icon="alert" />
        <View className="flex-1">
          <AppText variant="strong">{task.title}</AppText>
          <AppText variant="description" color="danger">
            {t(accepted === "removed" ? "refused.removedByFarm" : refused.removal ? "refused.removal" : "refused.notSaved")}
          </AppText>
        </View>
      </View>
      {accepted ? (
        <View className="gap-2">
          {refused.removal ? null : <PlanVersion from={t("refused.thisPhone")} plan={task} />}
          {accepted === "removed" ? null : <PlanVersion from={t("refused.farm")} plan={accepted} />}
          {refused.removal ? null : (
            <AppText variant="description" color="muted">
              {t("refused.keepMine")}
            </AppText>
          )}
        </View>
      ) : null}
      <View className="flex-row flex-wrap gap-2.5">
        {refused.removal ? null : <Button className="grow" variant="soft" size="small" icon="edit" label={t("refused.correct")} onPress={onCorrect} />}
        <Button className="grow" variant={refused.removal ? "soft" : "ghost"} size="small" label={t(giveUp)} onPress={onGiveUp} />
      </View>
    </Card>
  );
}
