import { useRouter, type Href } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { usePeopleWords } from "@/features/farm/members/use-people";
import { NothingYet } from "@/features/farm/nothing-yet";
import { SpeciesSwitcher } from "@/features/farm/species-switcher";
import { oncePaths, upkeepIcons, upkeepPaths, washingPaths } from "@/features/farm/upkeep/upkeep-paths";
import type { UpkeepDone, UpkeepDue } from "@/features/farm/upkeep/upkeep-records";
import { useFinishUpkeep, useUpkeepWriter } from "@/features/farm/upkeep/use-upkeep";
import type { WashingDone, WashingDue } from "@/features/farm/upkeep/washing-records";
import { useWashingWords } from "@/features/farm/upkeep/washing-words";
import { Bell } from "@/features/notifications/bell";
import { useCareWords } from "@/features/sheep/sheep-health";
import { useHealthWriter } from "@/features/sheep/use-health";
import { SyncBanner } from "@/features/sync/sync-banner";
import { useSync } from "@/features/sync/sync-context";
import { usePullToSync } from "@/features/sync/use-pull-to-sync";
import { dayOf } from "@/lib/calendar-date";
import { formatCalendarDay, formatNearDay, formatNumber } from "@/lib/i18n/format";
import { useOnScreenFocus, useCloseAboveWhenChanged } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { AppText, Badge, Button, Card, Chip, Icon, IconButton, Row, Screen, ScreenHeader, Tabs } from "@/lib/ui";

import { boardFor, countToDo, doneOf, isChecklist, samePlan, type Board, type BoardItem, type Bucket, type Standing, type Task } from "./task-records";
import { kindIcons, useDayChip, useDoneWords, usePlanWords } from "./task-words";
import { useBoard, useFinishTask, useTaskWriter } from "./use-tasks";

type List = "toDo" | "upcoming" | "done";

// The Tasks tab: what is late, for today and for this week, with what the
// app reminds of by itself; then what comes later, and what was done.
export function TasksScreen() {
  const { t } = useTranslation("tasks");
  const { t: tTabs } = useTranslation("tabs");
  const router = useRouter();
  const { species, farm } = useFarm();
  useCloseAboveWhenChanged(farm ? `${farm.id}:${farm.role}` : null);
  const { syncNow } = useSync();
  const { refreshControl } = usePullToSync();
  const [today, setToday] = useState(() => dayOf(new Date()));
  const { board, giveUp } = useBoard(today);
  const { reopen } = useTaskWriter();
  const finish = useFinishTask();
  const [list, setList] = useState<List>("toDo");

  useOnScreenFocus(() => {
    setToday(dayOf(new Date()));
    // Someone else may have entered or done a task since.
    void syncNow();
  });

  const shown = board ? boardFor(board, species) : undefined;
  const toDoCount = shown ? countToDo(shown) + shown.week.length : 0;
  // A line is kept over the title while the phone's database is read, so the title does not move.
  const eyebrow = shown === undefined ? "\u00a0" : t("toDoToday", { count: countToDo(shown) });

  const openTask = (task: Task) => router.push({ pathname: isChecklist(task) ? oncePaths.tasks.checklist : oncePaths.tasks.form, params: { id: task.id } });
  // A reminder leads to what it is about, in another tab: that tab opens on it, its own screen behind.
  const openElsewhere = (href: Href) => router.push(href, { withAnchor: true });
  const openReminder = (item: BoardItem) => {
    if (item.source === "emergency") {
      openElsewhere({ pathname: "/animals/sheep/profile", params: { id: item.animal.id, tab: "health" } });
    } else if (item.source === "health") {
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
    } else if (item.source === "washing") {
      openWashing(item);
    }
  };
  const openUpkeep = ({ kind, itemId }: Pick<UpkeepDue, "kind" | "itemId">) => openElsewhere({ pathname: upkeepPaths[kind].item, params: { id: itemId } });
  // The sheep of a washing are ticked over this list, like those of a task.
  const openWashing = ({ itemId }: Pick<WashingDue, "itemId">) => router.push({ pathname: washingPaths.tasks.item, params: { id: itemId } });

  return (
    <Screen>
      <ScreenHeader
        eyebrow={eyebrow}
        title={tTabs("tasks")}
        trailing={
          <View className="flex-row items-center">
            <IconButton icon="plus" accessibilityLabel={t("add")} onPress={() => router.push("/tasks/new")} />
            <Bell />
          </View>
        }
      />
      <SyncBanner />
      <ScrollView contentContainerClassName="gap-3 px-5 pb-6 pt-1.5" refreshControl={refreshControl}>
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
          <ToDo board={shown} today={today} onOpenTask={openTask} onOpenReminder={openReminder} onDone={(task) => void finish(task)} onGiveUp={giveUp} />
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
              onDone={(task) => void finish(task)}
            />
          )
        ) : (
          <Done
            board={shown}
            today={today}
            onOpenTask={openTask}
            onToDoAgain={(task) => void reopen(task.id)}
            onOpenUpkeep={openUpkeep}
            onOpenWashing={openWashing}
          />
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
  const nothing = countToDo(board) + board.week.length === 0;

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
        (["urgent", "late", "today", "week"] as const).map((bucket) =>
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

export function reminderKey(item: BoardItem): string {
  switch (item.source) {
    case "emergency":
      return `emergency ${item.recordId}`;
    case "health":
      return `health ${item.care} ${item.title} ${item.day}`;
    case "lambing":
      return `lambing ${item.matingId}`;
    case "feed":
      return `feed ${item.itemId}`;
    case "upkeep":
      return `upkeep ${item.need} ${item.itemId}`;
    case "washing":
      return `washing ${item.itemId}`;
    case "task":
      return item.task.id;
  }
}

type TaskRowProps = {
  task: Task;
  item: Standing;
  today: string;
  // Among others of its kind, with no title over them that says for when they
  // are: the row says its day, today as well, and not what kind of task it is.
  amongItsKind?: boolean;
  onOpen: () => void;
  onDone: () => void;
};

// A task that was entered: its kind, how far it is, and the way to do it. A
// task for several animals opens its checklist; one thing to do is done in one press.
export function TaskRow({ item, task, today, amongItsKind = false, onOpen, onDone }: TaskRowProps) {
  const { t } = useTranslation("tasks");
  const dayChip = useDayChip();
  const planWords = usePlanWords();
  const chip = dayChip(item, today);
  const plan = planWords.onRow(task);
  const batch = task.animals.total > 0;
  // A checklist says how far it is, with its day as a chip; one thing to do
  // says its day in words, so that its Done button has the room of the row.
  const [first, ...rest] = batch
    ? [t("progress", { done: task.animals.done, total: task.animals.total }), task.health?.title ?? null, task.notes]
    : amongItsKind
      ? [chip.label, task.notes]
      : [item.bucket === "today" ? null : chip.label, task.notes ?? (plan.before.length + plan.after.length > 0 ? null : t(`kinds.${task.kind}`))];
  const described = [first, ...plan.before, ...plan.after, ...rest].filter((part) => part !== null);

  return (
    <View testID="task-row">
      <Row
        leading={
          <Badge tone={chip.tone === "danger" || chip.tone === "warn" ? chip.tone : task.isImportant ? "warn" : "neutral"} icon={kindIcons[task.kind]} />
        }
        title={task.title}
        description={described.length > 0 ? described.join(" · ") : t(`kinds.${task.kind}`)}
        beside={batch ? <Chip {...chip} /> : <Button className="ml-auto" variant="soft" size="small" icon="check" label={t("done")} onPress={onDone} />}
        trailing={batch ? <Icon name="chevron-right" size={20} color={colors["ink-2"]} /> : undefined}
        onPress={onOpen}
      />
    </View>
  );
}

// What the app reminds of: a vaccine or a product due, a lambing expected,
// a feed or a supply that runs out, a cleaning, a washing, a service or a
// repair. A press leads to what it is about.
export function ReminderRow({ item, today, onOpen }: { item: BoardItem; today: string; onOpen: () => void }) {
  const { t, i18n } = useTranslation("tasks");
  const { t: tSheep } = useTranslation("sheep");
  const { t: tUpkeep } = useTranslation("upkeep");
  const dayChip = useDayChip();
  const chip = dayChip(item, today);
  const badgeTone = chip.tone === "danger" || chip.tone === "warn" ? chip.tone : "neutral";

  if (item.source === "emergency") {
    return <EmergencyRow item={item} today={today} onOpen={onOpen} />;
  }
  if (item.source === "health") {
    const one = item.animals.length === 1 ? item.animals[0] : undefined;
    return (
      <View testID="reminder-row">
        <Row
          leading={<Badge tone={badgeTone} icon={item.care === "deworming" ? "pill" : "syringe"} />}
          title={t("reminders.health", { care: tSheep(`health.kinds.${item.care}`), title: item.title })}
          description={one ? t("reminders.healthForOne", { tag: one.tag }) : t("reminders.healthFor", { count: item.animals.length })}
          beside={<Chip {...chip} />}
          trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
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
          beside={<Chip {...chip} />}
          trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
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
          beside={out ? undefined : <Chip tone="neutral" icon="calendar" label={t("before", { date: formatNearDay(item.day, i18n.language, today) })} />}
          trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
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
  if (item.source === "washing") {
    return <WashingReminderRow item={item} today={today} onOpen={onOpen} />;
  }
  return item.source === "upkeep" ? <UpkeepReminderRow item={item} today={today} onOpen={onOpen} /> : null;
}

// An animal that needs help now: what is wrong with it and since when. It stays there
// until someone says that it is over; a press opens its health.
function EmergencyRow({ item, today, onOpen }: { item: Extract<BoardItem, { source: "emergency" }>; today: string; onOpen: () => void }) {
  const { t, i18n } = useTranslation("tasks");
  const { endEmergency } = useHealthWriter();
  const since = item.since === today ? null : t("reminders.since", { date: formatNearDay(item.since, i18n.language, today) });

  return (
    <View testID="reminder-row">
      <Row
        leading={<Badge tone="danger" icon="alert" />}
        title={t("reminders.emergency", { tag: item.animal.tag })}
        description={[item.title, since].filter((part) => part !== null).join(" · ")}
        beside={
          item.isRefused ? undefined : (
            <Button
              className="ml-auto"
              variant="soft"
              size="small"
              icon="check"
              label={t("reminders.emergencyOver")}
              onPress={() => void endEmergency(item.recordId)}
            />
          )
        }
        trailing={item.isRefused ? <Icon name="chevron-right" size={20} color={colors["ink-2"]} /> : undefined}
        onPress={onOpen}
      />
    </View>
  );
}

// Sheep to wash: how many of them are, and how often. A press opens the list of
// them, where they are ticked one by one or all together.
function WashingReminderRow({ item, today, onOpen }: { item: WashingDue & Standing; today: string; onOpen: () => void }) {
  const { t: tUpkeep } = useTranslation("upkeep");
  const { titleOf, oftenOf } = useWashingWords();
  const dayChip = useDayChip();
  const chip = dayChip(item, today);
  const sheep =
    item.washed > 0 ? tUpkeep("washing.progress", { washed: item.washed, total: item.total }) : tUpkeep("washing.group.picked", { count: item.total });

  return (
    <View testID="reminder-row">
      <Row
        leading={<Badge tone={chip.tone === "danger" || chip.tone === "warn" ? chip.tone : "neutral"} icon={upkeepIcons.washing} />}
        title={titleOf(item)}
        description={`${sheep} · ${oftenOf(item.everyDays)}`}
        beside={<Chip {...chip} />}
        trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
        onPress={onOpen}
      />
    </View>
  );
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
  const finish = useFinishUpkeep();
  const chip = dayChip(item, today);
  const isRepair = item.need === "repair";
  // Nothing is done twice on one day.
  const isOver = item.doneToday && !isRepair;
  const tone = isRepair ? "danger" : chip.tone === "danger" || chip.tone === "warn" ? chip.tone : "neutral";
  const parts = isRepair
    ? [item.problem?.notes ?? t("reminders.reported", { date: formatNearDay(item.problem?.day ?? today, i18n.language, today) })]
    : [item.bucket === "today" ? null : chip.label, t("reminders.every", { count: item.everyDays ?? 0 })];
  if (isRepair && item.problem?.isUrgent) {
    parts.unshift(chip.label);
  }

  return (
    <View testID="reminder-row">
      <Row
        leading={<Badge tone={tone} icon={upkeepIcons[item.kind]} />}
        title={t(upkeepTitle(item), { name: item.name })}
        description={parts.filter((part) => part !== null).join(" · ")}
        beside={
          isOver ? undefined : <Button className="ml-auto" variant="soft" size="small" icon="check" label={t("done")} onPress={() => void finish(item)} />
        }
        trailing={isOver ? <Icon name="chevron-right" size={20} color={colors["ink-2"]} /> : undefined}
        onPress={onOpen}
      />
    </View>
  );
}

type DoneProps = {
  board: Board;
  today: string;
  onOpenTask: (task: Task) => void;
  onToDoAgain: (task: Task) => void;
  onOpenUpkeep: (done: UpkeepDone) => void;
  onOpenWashing: (done: WashingDone) => void;
};

// The last list: what was done, the latest first, each with its day and whoever did it.
function Done({ board, today, onOpenTask, onToDoAgain, onOpenUpkeep, onOpenWashing }: DoneProps) {
  const { t } = useTranslation("tasks");
  const { byWords } = usePeopleWords();
  const doneWords = useDoneWords();
  const done = doneOf(board);

  if (done.length === 0) {
    return <NothingYet icon="check" title={t("empty.done.title")} text={t("empty.done.text")} />;
  }
  return (
    <View className="gap-2" testID="tasks-done">
      {done.map((item) => {
        const says = doneWords(item.day, byWords(item.source === "task" ? item.task.people : item.people), today);
        return item.source === "task" ? (
          <DoneRow key={item.task.id} task={item.task} says={says} onOpen={() => onOpenTask(item.task)} onToDoAgain={() => onToDoAgain(item.task)} />
        ) : item.source === "upkeep" ? (
          <UpkeepDoneRow key={`${item.act} ${item.itemId} ${item.day}`} done={item} says={says} onOpen={() => onOpenUpkeep(item)} />
        ) : (
          <WashingDoneRow key={`washing ${item.itemId} ${item.day}`} done={item} says={says} onOpen={() => onOpenWashing(item)} />
        );
      })}
    </View>
  );
}

// A cleaning, a service or a repair that was done: when and by whom, and the way to take it back while nothing was done since.
function UpkeepDoneRow({ done, says, onOpen }: { done: UpkeepDone; says: string; onOpen: () => void }) {
  const { t } = useTranslation("tasks");
  const { toDoAgain } = useUpkeepWriter();

  return (
    <View testID="task-row">
      <Row
        done
        leading={<Badge tone="ok" icon="check" />}
        title={t(upkeepTitle({ kind: done.kind, need: done.act }), { name: done.name })}
        description={says}
        beside={done.last ? <Button className="ml-auto" variant="ghost" size="small" label={t("toDoAgain")} onPress={() => void toDoAgain(done)} /> : undefined}
        trailing={done.last ? undefined : <Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
        onPress={onOpen}
      />
    </View>
  );
}

// A washing that was over: its page has the sheep, and is where one is taken back.
function WashingDoneRow({ done, says, onOpen }: { done: WashingDone; says: string; onOpen: () => void }) {
  const { titleOf } = useWashingWords();

  return (
    <View testID="task-row">
      <Row
        done
        leading={<Badge tone="ok" icon="check" />}
        title={titleOf(done)}
        description={says}
        trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
        onPress={onOpen}
      />
    </View>
  );
}

// A task that was done: when and by whom, and the way to do it again.
function DoneRow({ task, says, onOpen, onToDoAgain }: { task: Task; says: string; onOpen: () => void; onToDoAgain: () => void }) {
  const { t } = useTranslation("tasks");
  const hasList = isChecklist(task);

  return (
    <View testID="task-row">
      <Row
        done
        leading={<Badge tone="ok" icon="check" />}
        title={task.title}
        description={task.noEligibleAnimals ? t("batch.noneLeft") : says}
        beside={hasList ? undefined : <Button className="ml-auto" variant="ghost" size="small" label={t("toDoAgain")} onPress={onToDoAgain} />}
        trailing={hasList ? <Icon name="chevron-right" size={20} color={colors["ink-2"]} /> : undefined}
        onPress={onOpen}
      />
    </View>
  );
}

// One version of a task: its title, its day and the care it plans, whole, with what else
// is said of it where the two are not the same.
function PlanVersion({ from, plan, others }: { from: string; plan: Pick<Task, "title" | "dueOn" | "health">; others: readonly string[] }) {
  const { t: tSheep, i18n } = useTranslation("sheep");
  const careWords = useCareWords();
  const day = (value: string) => formatCalendarDay(value, i18n.language);
  const { health } = plan;
  const parts = [plan.title, day(plan.dueOn), ...others];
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
  const planWords = usePlanWords();
  const { refused, accepted, farms } = task;
  if (!refused) {
    return null;
  }
  const isSame = !farms || samePlan(task, farms);
  const others = (version: Task | null | undefined) => (isSame || !version ? [] : planWords.whole(version));
  const giveUp = refused.isNew ? "refused.remove" : accepted === "removed" ? "refused.removeHere" : accepted ? "refused.useFarm" : "refused.undo";

  return (
    <Card className="gap-3">
      <View className="flex-row items-center gap-3">
        <Badge tone="danger" icon="alert" />
        <View className="flex-1">
          <AppText variant="strong">{task.title}</AppText>
          <AppText variant="description" color="danger">
            {t(
              accepted === "removed"
                ? "refused.removedByFarm"
                : refused.begun
                  ? farms?.completedAt
                    ? "refused.doneMeanwhile"
                    : "refused.begun"
                  : refused.removal
                    ? "refused.removal"
                    : "refused.notSaved",
            )}
          </AppText>
        </View>
      </View>
      {accepted ? (
        <View className="gap-2">
          {refused.removal ? null : <PlanVersion from={t("refused.thisPhone")} plan={task} others={others(task)} />}
          {accepted === "removed" ? null : <PlanVersion from={t("refused.farm")} plan={accepted} others={others(farms)} />}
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
