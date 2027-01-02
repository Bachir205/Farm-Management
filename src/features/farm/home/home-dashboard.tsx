import { useRouter, type Href } from "expo-router";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { countFlock } from "@/features/sheep/sheep-records";
import { titleOf } from "@/features/sheep/sheep-words";
import { useCarryingEwes } from "@/features/sheep/use-breeding";
import { useFlock } from "@/features/sheep/use-flock";
import { attendBuckets, boardFor, countToDo, isChecklist, toAttend, type BoardItem, type Task } from "@/features/tasks/task-records";
import { countPathOf, reminderKey, ReminderRow, TaskRow } from "@/features/tasks/tasks-screen";
import { useBoard, useFinishTask } from "@/features/tasks/use-tasks";
import { formatNumber } from "@/lib/i18n/format";
import colors from "@/lib/theme/colors.json";
import { AppText, Badge, Button, Icon, Row, StatCards } from "@/lib/ui";

import { useFarm } from "../farm-context";
import { monthOf, totalsOf } from "../finance/finance-records";
import { MoneyCard } from "../finance/money-card";
import { inOneLine } from "../finance/finance-words";
import { useMissing, useMoneyOf } from "../finance/use-finance";
import { NothingYet } from "../nothing-yet";
import { oncePaths, upkeepPaths, washingPaths } from "../upkeep/upkeep-paths";

// How many tasks and reminders Home shows before "See all" leads to the Tasks tab.
const shownLimit = 5;
// How many of the ewes that were only mated are named by their tags.
const namedLimit = 4;

// The first thing a farmer sees once there is data or setup is dismissed:
// key flock numbers, what needs attention today or this week, and for the owner
// what is left of the money of this month.
export function HomeDashboard({ today }: { today: string }) {
  const { t, i18n } = useTranslation("home");
  const { t: tFinance } = useTranslation("finance");
  const { t: tTasks } = useTranslation("tasks");
  const { t: tSheep } = useTranslation("sheep");
  const router = useRouter();
  const { species } = useFarm();
  const { animals } = useFlock();
  const carrying = useCarryingEwes();
  const { board } = useBoard(today);
  const finish = useFinishTask();
  // Nothing for a worker: their phone holds no money.
  const money = useMoneyOf(monthOf(today));
  const missing = useMissing(monthOf(today));

  // The places of the three numbers are kept while the phone's database is read: they do not start at 0.
  const counts = animals && carrying ? countFlock(animals, today, carrying) : null;
  // Those that were mated and that nobody has said to carry: not among the pregnant ones, and to look at.
  const unconfirmed = (animals ?? []).filter((animal) => animal.status === "alive" && carrying?.[animal.id] === "unconfirmed");
  const [firstUnconfirmed] = unconfirmed;
  const numberOf = (count: number | undefined) => (count === undefined ? "\u00a0" : formatNumber(count, i18n.language));
  const shown = board ? boardFor(board, species) : undefined;
  const toDo = shown ? toAttend(shown) : [];
  const preview = toDo.slice(0, shownLimit);
  // Under the title of its days, as in the Tasks tab: what is for tomorrow is not for today.
  const parts = attendBuckets.map((bucket) => ({ bucket, items: preview.filter((item) => item.bucket === bucket) })).filter(({ items }) => items.length > 0);

  // Every destination lives in another tab's stack: `withAnchor` keeps that tab's
  // root screen underneath so Back works naturally.
  const openElsewhere = (href: Href) => router.push(href, { withAnchor: true });
  const openUnconfirmed = () =>
    openElsewhere(
      unconfirmed.length === 1 && firstUnconfirmed
        ? { pathname: "/animals/sheep/profile", params: { id: firstUnconfirmed.id, tab: "breeding" } }
        : { pathname: "/animals", params: { section: "breeding" } },
    );
  const openTask = (task: Task) => openElsewhere({ pathname: isChecklist(task) ? oncePaths.tasks.checklist : oncePaths.tasks.form, params: { id: task.id } });
  const openReminder = (item: BoardItem) => {
    if (item.source === "emergency") {
      openElsewhere({ pathname: "/animals/sheep/profile", params: { id: item.animal.id, tab: "health" } });
    } else if (item.source === "health") {
      if (item.animals.length === 1) {
        openElsewhere({ pathname: "/animals/sheep/profile", params: { id: item.animals[0]?.id ?? "", tab: "health" } });
      } else {
        openElsewhere({ pathname: "/tasks/new", params: { care: item.care, title: item.title, day: item.day } });
      }
    } else if (item.source === "lambing") {
      openElsewhere({ pathname: "/animals/sheep/profile", params: { id: item.ewe.id, tab: "breeding" } });
    } else if (item.source === "feed") {
      openElsewhere("/farm/feed");
    } else if (item.source === "count") {
      openElsewhere(countPathOf(item));
    } else if (item.source === "upkeep") {
      openElsewhere({ pathname: upkeepPaths[item.kind].item, params: { id: item.itemId } });
    } else if (item.source === "washing") {
      openElsewhere({ pathname: washingPaths.tasks.item, params: { id: item.itemId } });
    }
  };

  return (
    <>
      <StatCards
        testID="home-stats"
        stats={[
          { value: numberOf(counts?.all), label: t("dashboard.stats.sheep") },
          { value: numberOf(counts?.lambs), label: t("dashboard.stats.lambs") },
          { value: numberOf(counts?.pregnant), label: t("dashboard.stats.pregnant") },
        ]}
      />
      {firstUnconfirmed ? (
        <View testID="home-unconfirmed">
          <Row
            compact
            leading={<Badge tone="neutral" icon="heart" />}
            title={tSheep("breeding.unconfirmedCount", { count: unconfirmed.length })}
            description={
              unconfirmed.length === 1
                ? titleOf(firstUnconfirmed)
                : `${unconfirmed
                    .slice(0, namedLimit)
                    .map(({ tag }) => `#${tag}`)
                    .join(", ")}${unconfirmed.length > namedLimit ? "…" : ""}`
            }
            trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
            onPress={openUnconfirmed}
          />
        </View>
      ) : null}

      <View className="gap-2" testID="home-today">
        <View className="flex-row flex-wrap items-center justify-between gap-2 pt-1">
          <AppText variant="subtitle" accessibilityRole="header">
            {t("dashboard.toAttend")}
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
          <>
            {countToDo(shown) === 0 ? (
              <AppText color="muted" testID="home-nothing-today">
                {tTasks("toDoToday", { count: 0 })}
              </AppText>
            ) : null}
            {parts.map(({ bucket, items }) => (
              <View key={bucket} className="gap-2" testID={`home-${bucket}`}>
                <AppText variant="field" color="muted" accessibilityRole="header">
                  {tTasks(`sections.${bucket}`)}
                </AppText>
                {items.map((item) =>
                  item.source === "task" ? (
                    <TaskRow
                      key={item.task.id}
                      item={item}
                      task={item.task}
                      today={today}
                      onOpen={() => openTask(item.task)}
                      onDone={() => void finish(item.task)}
                    />
                  ) : (
                    <ReminderRow key={reminderKey(item)} item={item} today={today} onOpen={() => openReminder(item)} />
                  ),
                )}
              </View>
            ))}
          </>
        )}
      </View>
      {/* Always of the whole farm, whatever species is looked at, and it says so. */}
      {money ? (
        <MoneyCard
          title={inOneLine([tFinance("thisMonth"), tFinance("scope.farm")])}
          totals={totalsOf(money)}
          note={missing && missing.length > 0 ? tFinance("missing.entry", { count: missing.length }) : undefined}
          onPress={() => openElsewhere("/farm/finance")}
        />
      ) : null}
    </>
  );
}
