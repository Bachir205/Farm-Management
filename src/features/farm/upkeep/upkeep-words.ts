import { useTranslation } from "react-i18next";

import { bucketOf, weekDays } from "@/features/tasks/task-records";
import { useDayChip } from "@/features/tasks/tasks-screen";
import { formatNearDay } from "@/lib/i18n/format";
import type { ChipProps } from "@/lib/ui";

import { serviceSoonDays, type Upkeep, type UpkeepAct, type UpkeepKind } from "./upkeep-records";

// What a record is called: what is done of a tool is its service, what is done of a place its cleaning.
export const actName = (kind: UpkeepKind, act: UpkeepAct) => (act !== "done" ? act : kind === "equipment" ? "service" : "cleaned");

// Where an entry stands: in a chip, and in the line of words of its row. Never by the colour alone.
export function useUpkeepState() {
  const { t, i18n } = useTranslation("upkeep");
  const dayChip = useDayChip();

  return (upkeep: Upkeep, today: string): { chip: ChipProps; line: string } => {
    const { kind, problem, dueOn, daysLeft, lastDoneOn } = upkeep;
    const count = upkeep.everyDays ?? 0;
    const date = (day: string) => formatNearDay(day, i18n.language, today);

    if (problem) {
      return { chip: { tone: "danger", icon: "alert", label: t("toRepair") }, line: problem.notes ?? t("reported", { date: date(problem.day) }) };
    }
    if (dueOn === null || daysLeft === null) {
      return { chip: { tone: "ok", icon: "check-circle", label: t("works") }, line: t("noService") };
    }
    const bucket = bucketOf(dueOn, today);
    // The day itself is in the words beside the chip, which counts the days however far it is.
    const due = dayChip({ day: dueOn, daysLeft, bucket: bucket === "upcoming" ? "week" : bucket }, today);
    if (kind === "cleaning") {
      const doneToday = lastDoneOn === today;
      const when = doneToday || daysLeft > weekDays ? t("nextOn", { date: date(dueOn) }) : due.label;
      return { chip: doneToday ? { tone: "ok", icon: "check", label: t("doneToday") } : due, line: `${when} · ${t("every", { count })}` };
    }
    if (daysLeft <= serviceSoonDays) {
      // A service that is near has the tone of what is to do before its day comes.
      return { chip: { ...due, tone: daysLeft < 0 ? "danger" : "warn" }, line: t("serviceEvery", { count }) };
    }
    return { chip: { tone: "ok", icon: "check-circle", label: t("works") }, line: t("nextService", { date: date(dueOn) }) };
  };
}
