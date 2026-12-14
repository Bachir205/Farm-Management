import { useTranslation } from "react-i18next";

import { formatCalendarDay } from "@/lib/i18n/format";

import { stageOf, type FlockAnimal } from "./sheep-records";

// An animal as it is called everywhere: its tag number, then its name when it has one.
export const titleOf = (animal: Pick<FlockAnimal, "tag" | "name">) => (animal.name ? `#${animal.tag} · ${animal.name}` : `#${animal.tag}`);

// Gives the words for what an animal is called at its age and how old it is:
// "Ewe · 2 y 3 m", or "Ewe" alone when its birth is not known. `today` is a day
// in the server's words (see dayOf).
export function useStageWords() {
  const { t } = useTranslation("sheep");

  return (animal: Pick<FlockAnimal, "sex" | "birthDay">, today: string): string => {
    const { stage, age } = stageOf(animal, today);
    if (!age) {
      return t(`stages.${stage}`);
    }
    let ageWords: string;
    if (age.years > 0) {
      // Whole years, and the months after them when there are some.
      ageWords = [t("age.years", { value: age.years }), age.months > 0 ? t("age.months", { value: age.months }) : null]
        .filter((part) => part !== null)
        .join(" ");
    } else {
      // Not a year old: its months, and its days until the first month is whole.
      ageWords = age.months > 0 ? t("age.months", { value: age.months }) : t("age.days", { value: age.days });
    }
    return `${t(`stages.${stage}`)} · ${ageWords}`;
  };
}

// Gives the words for how an animal left the flock: "Sold Oct 1, 2026", or
// "Sold" alone when the day was not noted. Null for an animal that is alive.
export function useLeftWords() {
  const { t, i18n } = useTranslation("sheep");

  return (animal: Pick<FlockAnimal, "sex" | "status" | "leftOn">): string | null => {
    if (animal.status === "alive") {
      return null;
    }
    if (!animal.leftOn) {
      return t(`profile.status.${animal.sex}.${animal.status}`);
    }
    const date = formatCalendarDay(animal.leftOn, i18n.language);
    if (animal.status === "sold") {
      return t(animal.sex === "male" ? "left.soldMale" : "left.soldFemale", { date });
    }
    return t(animal.sex === "male" ? "left.diedMale" : "left.diedFemale", { date });
  };
}
