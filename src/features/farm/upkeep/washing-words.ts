import { useTranslation } from "react-i18next";

import { useCountedDayChip } from "@/features/tasks/task-words";
import { formatNearDay } from "@/lib/i18n/format";
import type { ChipProps } from "@/lib/ui";

import { nameOf, type Washing, type WashingName } from "./washing-records";

// A washing in words: what it is called, how often it is, and where it stands.
export function useWashingWords() {
  const { t, i18n } = useTranslation("upkeep");
  const { t: tTasks } = useTranslation("tasks");
  const dueChip = useCountedDayChip();

  // In a list: the name it was given, or "Wash all sheep".
  const titleOf = ({ ownName, group, sheep }: WashingName) => ownName ?? t("washing.name", { sheep: t(`washing.sheep.${group}`, { count: sheep }) });
  // Its sheep alone, for its own page: "All sheep".
  const sheepOf = ({ group, sheep }: Pick<WashingName, "group" | "sheep">) => t(`washing.group.${group}`, { count: sheep });
  const oftenOf = (everyDays: number | null) => (everyDays === null ? t("washing.once") : t("every", { count: everyDays }));

  const stateOf = (washing: Washing, today: string): { chip: ChipProps; line: string } => {
    const { dueOn, everyDays, washed, total, time, lastDoneOn } = washing;
    const often = oftenOf(everyDays);
    const date = (day: string) => formatNearDay(day, i18n.language, today);
    if (dueOn === null) {
      return lastDoneOn !== null && everyDays === null
        ? { chip: { tone: "ok", icon: "check-circle", label: tTasks("doneOn", { date: date(lastDoneOn) }) }, line: t("washing.washed", { count: washed }) }
        : { chip: { tone: "neutral", icon: "info", label: often }, line: t("washing.nobody") };
    }
    if (lastDoneOn === today) {
      return { chip: { tone: "ok", icon: "check", label: t("doneToday") }, line: `${t("nextOn", { date: date(dueOn) })} · ${often}` };
    }
    // As long as the last time shows on its page, the next one has not begun.
    const progress = time === null && washed > 0 ? t("washing.progress", { washed, total }) : t("washing.group.picked", { count: washing.sheep });
    return { chip: dueChip(dueOn, today), line: `${progress} · ${often}` };
  };

  return { titleOf, titleOfWashing: (washing: Washing) => titleOf(nameOf(washing)), sheepOf, oftenOf, dueChip, stateOf };
}
