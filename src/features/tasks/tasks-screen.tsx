import { useRouter, type Href } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { NothingYet } from "@/features/farm/nothing-yet";
import { SpeciesSwitcher } from "@/features/farm/species-switcher";
import { oncePaths, upkeepIcons, upkeepPaths, washingPaths } from "@/features/farm/upkeep/upkeep-paths";
import type { UpkeepDue } from "@/features/farm/upkeep/upkeep-records";
import { useFinishUpkeep } from "@/features/farm/upkeep/use-upkeep";
import type { WashingDue } from "@/features/farm/upkeep/washing-records";
import { useWashingWords } from "@/features/farm/upkeep/washing-words";
import { Bell } from "@/features/notifications/bell";
import { useIsAlone } from "@/features/notifications/use-alert";
import { useAskToClose } from "@/features/sheep/close-emergency";
import { useCareWords } from "@/features/sheep/sheep-health";
import { SyncBanner } from "@/features/sync/sync-banner";
import { useSync } from "@/features/sync/sync-context";
import { usePullToSync } from "@/features/sync/use-pull-to-sync";
import { dayOf } from "@/lib/calendar-date";
import { formatCalendarDay, formatNearDay, formatNumber } from "@/lib/i18n/format";
import { useOnScreenFocus, useCloseAboveWhenChanged } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { AppText, Badge, Button, Card, Chip, Icon, IconButton, Row, Screen, ScreenHeader, Tabs } from "@/lib/ui";

import { DoneList } from "./done-list";
import {
  attendBuckets,
  boardFor,
  countToDo,
  isChecklist,
  lastDayOfWeek,
  samePlan,
  toAttend,
  type Board,
  type BoardItem,
  type Bucket,
  type Standing,
  type Task,
} from "./task-records";
import { kindIcons, upkeepTitle, useDayChip, useNoteWords, usePlanWords } from "./task-words";
import { useBoard, useFinishTask } from "./use-tasks";

type List = "toDo" | "upcoming" | "done";

// The Tasks tab: what is late, for today and for the next seven days, with what the
// app reminds of by itself; then what comes after them, and what was done.
export function TasksScreen() {
  const { t, i18n } = useTranslation("tasks");
  const { t: tTabs } = useTranslation("tabs");
  const router = useRouter();
  const { species, farm } = useFarm();
  useCloseAboveWhenChanged(farm ? `${farm.id}:${farm.role}` : null);
  const { syncNow } = useSync();
  const { refreshControl } = usePullToSync();
  const [today, setToday] = useState(() => dayOf(new Date()));
  const { board, giveUp } = useBoard(today);
  const finish = useFinishTask();
  const [list, setList] = useState<List>("toDo");

  useOnScreenFocus(() => {
    setToday(dayOf(new Date()));
    // Someone else may have entered or done a task since.
    void syncNow();
  });

  const shown = board ? boardFor(board, species) : undefined;
  // Of all that the first list holds: the next seven days are in it. The line over the title counts today alone.
  const toDoCount = shown ? toAttend(shown).length : 0;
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
    } else if (item.source === "count") {
      openElsewhere(countPathOf(item));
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
            <NothingYet
              icon="calendar"
              title={t("empty.upcoming.title", { date: formatNearDay(lastDayOfWeek(today), i18n.language, today) })}
              text={t("empty.upcoming.text")}>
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
          <DoneList board={shown} today={today} onOpenTask={openTask} onOpenUpkeep={openUpkeep} onOpenWashing={openWashing} />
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

// The first list: what the server refused first, then its parts, each with the days it is for.
function ToDo({ board, today, onOpenTask, onOpenReminder, onDone, onGiveUp }: ToDoProps) {
  const { t } = useTranslation("tasks");
  const router = useRouter();
  const nothing = toAttend(board).length === 0;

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
        attendBuckets.map((bucket) =>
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

// Where a stock is counted. Of several, where they are listed.
export function countPathOf({ stock, items }: Extract<BoardItem, { source: "count" }>): Href {
  const [first] = items;
  const { count, list } = stock === "feed" ? { count: "/farm/feed/count" as const, list: "/farm/feed" as const } : upkeepPaths.supply;
  return items.length === 1 && first ? { pathname: count, params: { id: first.id } } : list;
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
    case "count":
      return `count ${item.stock}`;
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
// One that was planned for the day on which a cleaning or a service comes back by itself
// is that one as well, and says how often it does.
export function TaskRow({ item, task, today, amongItsKind = false, onOpen, onDone }: TaskRowProps) {
  const { t } = useTranslation("tasks");
  const dayChip = useDayChip();
  const planWords = usePlanWords();
  const notes = useNoteWords().notesOn(task);
  const chip = dayChip(item, today);
  const plan = planWords.onRow(task);
  const often = task.turn ? [t("reminders.every", { count: task.turn.everyDays ?? 0 })] : [];
  const batch = task.animals.total > 0;
  // A checklist says how far it is, with its day as a chip; one thing to do
  // says its day in words, so that its Done button has the room of the row.
  const [first, ...rest] = batch
    ? [t("progress", { done: task.animals.done, total: task.animals.total }), task.health?.title ?? null, ...notes]
    : amongItsKind
      ? [chip.label, ...notes]
      : [
          item.bucket === "today" ? null : chip.label,
          ...(notes.length + plan.before.length + plan.after.length + often.length > 0 ? notes : [t(`kinds.${task.kind}`)]),
        ];
  const described = [first, ...plan.before, ...plan.after, ...often, ...rest].filter((part) => part !== null);

  return (
    <View testID="task-row">
      <Row
        leading={
          <Badge tone={chip.tone === "danger" || chip.tone === "warn" ? chip.tone : task.isImportant ? "warn" : "neutral"} icon={kindIcons[task.kind]} />
        }
        title={task.title}
        description={described.length > 0 ? described.join(" · ") : t(`kinds.${task.kind}`)}
        beside={
          batch ? (
            <Chip {...chip} />
          ) : (
            <Button
              className="ml-auto"
              variant="soft"
              size="small"
              icon="check"
              label={t("markDone")}
              accessibilityLabel={t("markDoneOf", { title: task.title })}
              onPress={onDone}
            />
          )
        }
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
  const { t: tFeed } = useTranslation("feed");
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
    // Once its day has passed someone has to look: the birth may only not have been noted.
    const isPast = item.bucket === "late";
    const date = formatNearDay(item.day, i18n.language, today);
    const isPossible = item.carrying === "unconfirmed";
    const when = isPast ? tSheep("breeding.passed", { date }) : t("reminders.lambingExpected", { date });
    return (
      <View testID="reminder-row">
        <Row
          leading={<Badge tone={isPast ? "warn" : badgeTone} icon="heart" />}
          title={t(isPossible ? "reminders.lambingPossible" : "reminders.lambing", { tag: item.ewe.tag })}
          description={isPossible ? `${when} · ${tSheep("breeding.unconfirmed")}` : when}
          beside={<Chip {...(isPast ? { tone: "warn", icon: "clock", label: tSheep("breeding.review") } : chip)} />}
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
          description={
            out || item.daysOfStock === null
              ? t("reminders.noStock")
              : item.daysOfStock === 0
                ? t("reminders.underOneDay")
                : t("reminders.daysOfStock", { count: item.daysOfStock })
          }
          beside={
            out ? undefined : item.daysOfStock === 0 ? (
              <Chip tone="warn" icon="clock" label={t("orderToday")} />
            ) : (
              <Chip tone="neutral" icon="calendar" label={t("before", { date: formatNearDay(item.day, i18n.language, today) })} />
            )
          }
          trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
          onPress={onOpen}
        />
      </View>
    );
  }
  if (item.source === "count") {
    // Nobody knows what is left of it, which is no alarm: it waits for somebody to count it.
    const [first] = item.items;
    const title =
      item.items.length === 1 && first ? t("reminders.count", { name: first.name }) : t(`reminders.counts.${item.stock}`, { count: item.items.length });
    return (
      <View testID="reminder-row">
        <Row
          leading={<Badge tone="neutral" icon={item.stock === "feed" ? "sack" : upkeepIcons.supply} />}
          title={title}
          description={tFeed("count.enter")}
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

// An animal that needs help now: its name, what is wrong with it, and the day that was
// reported. It stays there until someone closes that emergency, which is asked first; a press
// on the row opens its health.
function EmergencyRow({ item, today, onOpen }: { item: Extract<BoardItem, { source: "emergency" }>; today: string; onOpen: () => void }) {
  const { t, i18n } = useTranslation("tasks");
  const { t: tSheep } = useTranslation("sheep");
  const { t: tNotifications } = useTranslation("notifications");
  const askToClose = useAskToClose();
  const isAlone = useIsAlone();
  const reported = t("reminders.since", { date: formatNearDay(item.since, i18n.language, today) });
  const parts = [item.animal.name, item.title, reported, item.notSent && !isAlone ? tNotifications("alert.notSent") : null];

  return (
    <View testID="reminder-row">
      <Row
        leading={<Badge tone="danger" icon="alert" />}
        title={t("reminders.emergency", { tag: item.animal.tag })}
        description={parts.filter((part) => part !== null).join(" · ")}
        beside={
          item.isRefused ? undefined : (
            // On a line of its own: what is wrong with the animal is read whole, and not in a narrow column.
            <View className="w-full flex-row justify-end">
              <Button
                variant="soft"
                size="small"
                label={tSheep("health.emergency.close")}
                accessibilityLabel={tSheep("health.emergency.closeOf", { tag: item.animal.tag })}
                onPress={() => askToClose(item.recordId)}
              />
            </View>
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

type UpkeepToDo = Extract<BoardItem, { source: "upkeep"; need: "done" | "repair" }>;

// A cleaning or a service due, or a tool to repair: one thing to do, done in
// one press like a task that was entered. The next one is counted from then.
function UpkeepReminderRow({ item, today, onOpen }: { item: UpkeepToDo; today: string; onOpen: () => void }) {
  const { t, i18n } = useTranslation("tasks");
  const { t: tNotifications } = useTranslation("notifications");
  const isAlone = useIsAlone();
  const dayChip = useDayChip();
  const finish = useFinishUpkeep();
  const chip = dayChip(item, today);
  const isRepair = item.need === "repair";
  const title = t(upkeepTitle(item), { name: item.name });
  // Nothing is done twice on one day.
  const isOver = item.doneToday && !isRepair;
  const tone = isRepair ? "danger" : chip.tone === "danger" || chip.tone === "warn" ? chip.tone : "neutral";
  const parts = isRepair
    ? [item.problem?.notes ?? t("reminders.reported", { date: formatNearDay(item.problem?.day ?? today, i18n.language, today) })]
    : [item.bucket === "today" ? null : chip.label, t("reminders.every", { count: item.everyDays ?? 0 })];
  if (isRepair && item.problem?.isUrgent) {
    parts.unshift(chip.label);
    parts.push(item.problem.notSent && !isAlone ? tNotifications("alert.notSent") : null);
  }

  return (
    <View testID="reminder-row">
      <Row
        leading={<Badge tone={tone} icon={upkeepIcons[item.kind]} />}
        title={title}
        description={parts.filter((part) => part !== null).join(" · ")}
        beside={
          isOver ? undefined : (
            <Button
              className="ml-auto"
              variant="soft"
              size="small"
              icon={isRepair ? "wrench" : "check"}
              label={t(isRepair ? "markRepaired" : "markDone")}
              accessibilityLabel={t(isRepair ? "markRepairedOf" : "markDoneOf", { title })}
              onPress={() => void finish(item)}
            />
          )
        }
        trailing={isOver ? <Icon name="chevron-right" size={20} color={colors["ink-2"]} /> : undefined}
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
    parts.push(health.withdrawalUntil !== null ? tSheep("health.saleHold", { date: day(health.withdrawalUntil) }) : tSheep("health.refused.noWithdrawal"));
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
  const { notesOn } = useNoteWords();
  const { refused, accepted, farms } = task;
  if (!refused) {
    return null;
  }
  const isSame = !farms || samePlan(task, farms);
  // What is written beside it is there whole, on both sides, where they do not say the same: nothing else holds it.
  const isNotedAlike = !farms || farms.notes === task.notes;
  const noted = (version: Task) => (version.notes === null ? t("refused.noNotes") : t("refused.withNotes", { notes: notesOn(version).join(" · ") }));
  const others = (version: Task | null | undefined) =>
    !version ? [] : [...(isSame ? [] : planWords.whole(version)), ...(isNotedAlike ? [] : [noted(version)])];
  // One that was planned for a day on which the farm has it has no other version: what it says is all there is of it.
  const ofThisPhone = refused.planned && !accepted ? [...planWords.whole(task), ...(task.notes === null ? [] : [noted(task)])] : null;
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
                  : refused.notes
                    ? "refused.notesApart"
                    : refused.planned
                      ? "refused.planned"
                      : refused.removal
                        ? "refused.removal"
                        : "refused.notSaved",
            )}
          </AppText>
        </View>
      </View>
      {ofThisPhone ? <PlanVersion from={t("refused.thisPhone")} plan={task} others={ofThisPhone} /> : null}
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
