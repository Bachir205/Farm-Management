import { useRouter, type Href } from "expo-router";
import { useTranslation } from "react-i18next";
import { useWindowDimensions, View } from "react-native";

import { countFlock } from "@/features/sheep/sheep-records";
import { usePregnantEwes } from "@/features/sheep/use-breeding";
import { useFlock } from "@/features/sheep/use-flock";
import { boardFor, type BoardItem, type Task } from "@/features/tasks/task-records";
import { reminderKey, ReminderRow, TaskRow } from "@/features/tasks/tasks-screen";
import { useBoard, useTaskWriter } from "@/features/tasks/use-tasks";
import { formatNumber } from "@/lib/i18n/format";
import { AppText, Button, StatCard } from "@/lib/ui";

import { useFarm } from "../farm-context";
import { NothingYet } from "../nothing-yet";
import { upkeepPaths } from "../upkeep/upkeep-paths";

// How many tasks and reminders Home shows before "See all" leads to the Tasks tab.
const shownLimit = 5;

// The first thing a farmer sees once there is data or setup is dismissed:
// key flock numbers and what needs attention today or this week.
export function HomeDashboard({ today }: { today: string }) {
  const { t, i18n } = useTranslation("home");
  const router = useRouter();
  const { species } = useFarm();
  const { animals } = useFlock();
  const pregnant = usePregnantEwes();
  const { board } = useBoard(today);
  const { width, fontScale } = useWindowDimensions();
  const narrow = width / fontScale < 356;
  // A card fills its cell along a row. Down a column it would have no height on a phone, though a browser gives it one.
  const cell = narrow ? "flex-row" : "flex-1 flex-row";
  const { complete } = useTaskWriter();

  // The places of the three numbers are kept while the phone's database is read: they do not start at 0.
  const counts = animals && pregnant ? countFlock(animals, today, pregnant) : null;
  const numberOf = (count: number | undefined) => (count === undefined ? "\u00a0" : formatNumber(count, i18n.language));
  const shown = board ? boardFor(board, species) : undefined;
  const toDo = shown ? [...shown.late, ...shown.today, ...shown.week] : [];
  const preview = toDo.slice(0, shownLimit);

  // Every destination lives in another tab's stack: `withAnchor` keeps that tab's
  // root screen underneath so Back works naturally.
  const openElsewhere = (href: Href) => router.push(href, { withAnchor: true });
  const openTask = (task: Task) =>
    openElsewhere(task.animals.total > 0 ? { pathname: "/tasks/batch", params: { id: task.id } } : { pathname: "/tasks/edit", params: { id: task.id } });
  const openReminder = (item: BoardItem) => {
    if (item.source === "health") {
      if (item.animals.length === 1) {
        openElsewhere({ pathname: "/animals/sheep/profile", params: { id: item.animals[0]?.id ?? "", tab: "health" } });
      } else {
        openElsewhere({ pathname: "/tasks/new", params: { care: item.care, title: item.title, day: item.day } });
      }
    } else if (item.source === "lambing") {
      openElsewhere({ pathname: "/animals/sheep/profile", params: { id: item.ewe.id, tab: "breeding" } });
    } else if (item.source === "feed") {
      openElsewhere("/farm/feed");
    } else if (item.source === "upkeep") {
      openElsewhere({ pathname: upkeepPaths[item.kind].item, params: { id: item.itemId } });
    }
  };

  return (
    <>
      <View className={narrow ? "gap-2" : "flex-row gap-2.5"} testID="home-stats">
        <View className={cell}>
          <StatCard value={numberOf(counts?.all)} label={t("dashboard.stats.sheep")} />
        </View>
        <View className={cell}>
          <StatCard value={numberOf(counts?.lambs)} label={t("dashboard.stats.lambs")} />
        </View>
        <View className={cell}>
          <StatCard value={numberOf(counts?.pregnant)} label={t("dashboard.stats.pregnant")} />
        </View>
      </View>

      <View className="gap-2" testID="home-today">
        <View className="flex-row flex-wrap items-center justify-between gap-2 pt-1">
          <AppText variant="subtitle" accessibilityRole="header">
            {t("dashboard.today")}
          </AppText>
          <Button
            variant="ghost"
            size="small"
            className="-mr-3"
            label={toDo.length > 0 ? t("dashboard.seeAllCount", { count: toDo.length }) : t("dashboard.seeAll")}
            onPress={() => openElsewhere("/tasks")}
          />
        </View>
        {shown === undefined ? null : preview.length === 0 ? (
          <NothingYet icon="check" title={t("dashboard.allCaughtUp.title")} text={t("dashboard.allCaughtUp.text")} />
        ) : (
          preview.map((item) =>
            item.source === "task" ? (
              <TaskRow
                key={item.task.id}
                item={item}
                task={item.task}
                today={today}
                onOpen={() => openTask(item.task)}
                onDone={() => void complete(item.task.id, true)}
              />
            ) : (
              <ReminderRow key={reminderKey(item)} item={item} today={today} onOpen={() => openReminder(item)} />
            ),
          )
        )}
      </View>
    </>
  );
}
