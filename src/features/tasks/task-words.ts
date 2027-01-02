import { useTranslation } from "react-i18next";

import { useAuth } from "@/features/auth/auth-context";
import { useMembers } from "@/features/farm/members/members-context";
import type { PlanNotes } from "@/features/farm/upkeep/planned-work";
import type { UpkeepDone, UpkeepDue } from "@/features/farm/upkeep/upkeep-records";
import { formatClock, formatNearDay } from "@/lib/i18n/format";
import type { ChipProps, IconName } from "@/lib/ui";

import { standsOn, type Standing, type TaskKind, type TaskPlan } from "./task-records";

// The icon of each kind of task.
export const kindIcons: Record<TaskKind, IconName> = {
  health: "syringe",
  breeding: "heart",
  feed: "sack",
  cleaning: "droplet",
  maintenance: "wrench",
  general: "tasks",
};

// What a cleaning, a service or a repair is called among the tasks: "Clean: Shelter A".
export const upkeepTitle = ({ kind, need }: { kind: UpkeepDue["kind"]; need: UpkeepDone["act"] }) =>
  need === "repair" ? "reminders.repair" : kind === "cleaning" ? "reminders.clean" : "reminders.service";

// The chip of a day: how late it is, that it is today or tomorrow, or how far it is.
export function useDayChip() {
  const { t, i18n } = useTranslation("tasks");

  return ({ day, daysLeft, bucket }: Standing, today: string): ChipProps => {
    switch (bucket) {
      case "urgent":
        return { tone: "danger", icon: "alert", label: t("urgent") };
      case "late":
        return { tone: "danger", icon: "alert", label: t("late", { count: -daysLeft }) };
      case "today":
        return { tone: "warn", icon: "clock", label: t("dueToday") };
      case "week":
        return { tone: "neutral", icon: "calendar", label: daysLeft === 1 ? t("tomorrow") : t("inDays", { count: daysLeft }) };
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

const hour = 60;
const day = 24 * hour;

// A reminder in words: "30 min before", "The day before", "That day".
export function useReminderWords() {
  const { t } = useTranslation("tasks", { keyPrefix: "form.plan.reminders" });

  return (minutes: number | null, hasHour: boolean): string => {
    if (minutes === null) {
      return t("none");
    }
    if (minutes === 0) {
      return t(hasHour ? "atHour" : "sameDay");
    }
    return minutes % day === 0
      ? t("days", { count: minutes / day })
      : minutes % hour === 0
        ? t("hours", { count: minutes / hour })
        : t("minutes", { count: minutes });
  };
}

// What is written beside a task. What several people wrote, each without seeing the note of the others, is said of each of
// them by name: nobody is to read two notes as one.
export function useNoteWords() {
  const { t } = useTranslation("tasks");
  const { t: tPeople } = useTranslation("members");
  const { user } = useAuth();
  const { members } = useMembers();

  const nameOf = (person: string | null): string => {
    const member = members.find(({ userId }) => userId === person);
    return !member ? t("undoEntries.someone") : member.userId === user?.id ? tPeople("people.you") : (member.name ?? tPeople(`people.${member.role}`));
  };
  const notesOn = ({ notes, notesBy }: PlanNotes): string[] =>
    notesBy ? notesBy.map(({ by, text }) => t("noteOf", { name: nameOf(by), notes: text })) : notes === null ? [] : [notes];
  return { nameOf, notesOn };
}

// What else is said of a task: that it matters, its hour, whom it is for, how often it comes back, its reminder.
export function usePlanWords() {
  const { t, i18n } = useTranslation("tasks");
  const { t: tPeople } = useTranslation("members");
  const { user } = useAuth();
  // They are all in the farm still: a task of someone who has left is everyone's.
  const { members } = useMembers();
  const reminderWords = useReminderWords();
  const { notesOn } = useNoteWords();
  const kept = (parts: (string | null)[]) => parts.filter((part) => part !== null);

  const whoseOf = (person: string | null): string | null => {
    const member = members.find(({ userId }) => userId === person);
    return !member ? null : member.userId === user?.id ? t("forYou") : t("forPerson", { name: member.name ?? tPeople("did.owner") });
  };
  const partsOf = ({ isImportant, dueAt, remindBefore, assignedTo, repeatDays }: TaskPlan) => ({
    important: isImportant ? t("important") : null,
    hour: dueAt === null ? null : formatClock(dueAt, i18n.language),
    whose: whoseOf(assignedTo),
    often: repeatDays === null ? null : t("reminders.every", { count: repeatDays }),
    reminder: remindBefore === null ? null : t("form.plan.reminded", { when: reminderWords(remindBefore, dueAt !== null) }),
  });

  return {
    // On its row: what one looks for first goes before the rest.
    onRow: (plan: TaskPlan): { before: string[]; after: string[] } => {
      const { important, hour: at, whose, often } = partsOf(plan);
      return { before: kept([important, at, whose]), after: kept([often]) };
    },
    // All of it.
    whole: (plan: TaskPlan): string[] => {
      const { important, hour: at, whose, often, reminder } = partsOf(plan);
      return kept([at, reminder, whose, often, important]);
    },
    // Of one that was planned for the day on which a cleaning or a service comes back by itself, on the line of that one.
    ofTurn: (plan: TaskPlan & PlanNotes): string[] => {
      const { important, hour: at, whose } = partsOf(plan);
      return [...kept([important, at, whose]), ...notesOn(plan)];
    },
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
