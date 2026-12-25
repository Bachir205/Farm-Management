import { useTranslation } from "react-i18next";

import { formatNearDay } from "@/lib/i18n/format";
import type { ChipProps, IconName } from "@/lib/ui";

import { standsOn, type Standing, type TaskKind } from "./task-records";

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

  return ({ day, daysLeft, bucket }: Standing, today: string): ChipProps => {
    switch (bucket) {
      case "late":
        return { tone: "danger", icon: "alert", label: t("late", { count: -daysLeft }) };
      case "today":
        return { tone: "warn", icon: "clock", label: t("dueToday") };
      case "week":
        return { tone: "neutral", icon: "calendar", label: t("inDays", { count: daysLeft }) };
      default:
        return { tone: "neutral", icon: "calendar", label: t("on", { date: formatNearDay(day, i18n.language, today) }) };
    }
  };
}

// The same with the days counted however far it is, for an entry whose words say the day itself.
export function useCountedDayChip() {
  const dayChip = useDayChip();

  return (day: string, today: string): ChipProps => {
    const standing = standsOn(day, today);
    return dayChip(standing.bucket === "upcoming" ? { ...standing, bucket: "week" } : standing, today);
  };
}

// That something was done, on which day and by whom: "Done Dec 25 by Moussa".
export function useDoneWords() {
  const { t, i18n } = useTranslation("tasks");

  return (day: string, by: string | null, today: string): string => {
    const date = formatNearDay(day, i18n.language, today);
    return by === null ? t("doneOn", { date }) : t("doneOnBy", { date, by });
  };
}
