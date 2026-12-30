import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { formatCalendarDay, formatNumber } from "@/lib/i18n/format";
import { AppText, Card } from "@/lib/ui";

import type { Noted } from "./birth-day";
import { useCareWords } from "./sheep-health";

// As many as fit beside the field they are about. The rest is counted.
const listed = 5;

type NotedBeforeProps = {
  // What stands in the way, the first first. Not empty.
  noted: readonly Noted[];
  // The birth date it speaks against, in the server's words.
  birthDay: string;
};

// What was recorded of an animal before the birth date that is given to it, or the parent that
// was born after it, each with its day: the person sees what to put right.
export function NotedBefore({ noted, birthDay }: NotedBeforeProps) {
  const { t, i18n } = useTranslation("sheep");
  const careWords = useCareWords();
  const day = (date: string) => formatCalendarDay(date, i18n.language);

  const wordsOf = (one: Noted): string => {
    switch (one.kind) {
      case "weight":
        return t("before.weight", { weight: t("weight", { weight: formatNumber(one.kilograms, i18n.language) }) });
      case "health":
        return careWords(one.care, one.title);
      case "task":
        return t("before.task", { title: one.title });
      case "lamb":
      case "sire":
      case "dam":
        return t(`before.${one.kind}`, { tag: one.tag });
      default:
        return t(`before.${one.kind}`);
    }
  };
  const isOfParents = noted.every(({ kind }) => kind === "sire" || kind === "dam");
  const rest = noted.length - listed;

  return (
    <Card className="gap-2" testID="noted-before">
      <AppText variant="strong">{t(isOfParents ? "before.parents" : "before.title", { date: day(birthDay) })}</AppText>
      {noted.slice(0, listed).map((one, place) => (
        // On two lines where one is too short for both.
        <View key={place} className="flex-row flex-wrap justify-between gap-x-3">
          <AppText className="shrink">{wordsOf(one)}</AppText>
          <AppText color="muted">{day(one.day)}</AppText>
        </View>
      ))}
      {rest > 0 ? (
        <AppText variant="description" color="muted">
          {t("before.more", { count: rest })}
        </AppText>
      ) : null}
    </Card>
  );
}
