// The words of an animal that several places say: its title, its age, how it
// left the flock. The screens take them from the hooks. A report has no screen:
// it takes them from the functions that are given `t`, and the tests run those
// in Node, so values come from files named by their path with the ".ts" at the end.
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import type { Age } from "../../lib/calendar-date.ts";
import { formatCalendarDay } from "../../lib/i18n/format.ts";
import { stageOf, type FlockAnimal } from "./sheep-records.ts";

// An animal as it is called everywhere: its tag number, then its name when it has one.
export const titleOf = (animal: Pick<FlockAnimal, "tag" | "name">) => (animal.name ? `#${animal.tag} · ${animal.name}` : `#${animal.tag}`);

// How old something is: "2 y 3 m", "5 m", or "12 d" until its first month is whole.
export function ageWordsIn(t: TFunction<"sheep">, age: Age): string {
  if (age.years > 0) {
    // Whole years, and the months after them when there are some.
    return [t("age.years", { value: age.years }), age.months > 0 ? t("age.months", { value: age.months }) : null].filter((part) => part !== null).join(" ");
  }
  return age.months > 0 ? t("age.months", { value: age.months }) : t("age.days", { value: age.days });
}

// Gives the words for what an animal is called at its age and how old it is:
// "Ewe · 2 y 3 m", or "Ewe" alone when its birth is not known. `today` is a day
// in the server's words (see dayOf).
export function stageWordsIn(t: TFunction<"sheep">, animal: Pick<FlockAnimal, "sex" | "birthDay">, today: string): string {
  const { stage, age } = stageOf(animal, today);
  return age ? `${t(`stages.${stage}`)} · ${ageWordsIn(t, age)}` : t(`stages.${stage}`);
}

export function useStageWords() {
  const { t } = useTranslation("sheep");

  return (animal: Pick<FlockAnimal, "sex" | "birthDay">, today: string): string => stageWordsIn(t, animal, today);
}

// Gives the words for how an animal left the flock: "Sold Oct 1, 2026", or
// "Sold" alone when the day was not noted. Null for an animal that is alive.
export function leftWordsIn(t: TFunction<"sheep">, animal: Pick<FlockAnimal, "sex" | "status" | "leftOn">, language: string): string | null {
  if (animal.status === "alive") {
    return null;
  }
  if (!animal.leftOn) {
    return t(`profile.status.${animal.sex}.${animal.status}`);
  }
  const date = formatCalendarDay(animal.leftOn, language);
  if (animal.status === "sold") {
    return t(animal.sex === "male" ? "left.soldMale" : "left.soldFemale", { date });
  }
  return t(animal.sex === "male" ? "left.diedMale" : "left.diedFemale", { date });
}

export function useLeftWords() {
  const { t, i18n } = useTranslation("sheep");

  return (animal: Pick<FlockAnimal, "sex" | "status" | "leftOn">): string | null => leftWordsIn(t, animal, i18n.language);
}
