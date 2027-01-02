import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";

import { useFarm } from "@/features/farm/farm-context";
import { NothingYet } from "@/features/farm/nothing-yet";
import { Button, EmptyState } from "@/lib/ui";

import { findAnimals, whyNobody } from "./sheep-records";
import { titleOf, useLeftWords } from "./sheep-words";
import { useFlock } from "./use-flock";

// The list of the farm's animals, from a list to choose from that does not have the one that is looked for.
function ViewAnimals({ variant }: { variant: "soft" | "ghost" }) {
  const { t } = useTranslation("sheep");
  const router = useRouter();

  return <Button variant={variant} label={t("picker.view")} onPress={() => router.push("/animals")} />;
}

// Nobody to choose from, and why: the farm has not arrived on this phone, it has no animal at
// all, all of them have left, those that are there wait to be put right, or none of them fits.
// Only a farm that is here whole and has none is offered a first one.
// `none` is what this list says of the last case, where it has words of its own for it.
export function NobodyToPick({ none }: { none?: { title: string; text: string } }) {
  const { t } = useTranslation("sheep");
  const router = useRouter();
  const { farmIsWhole } = useFarm();
  const { animals } = useFlock();

  if (animals === undefined) {
    return null;
  }
  const why = whyNobody(animals);
  if (why === "none") {
    return (
      <NothingYet icon="sheep" title={t("picker.first.title")} text={t("picker.first.text")}>
        {farmIsWhole ? <Button icon="plus" label={t("add")} onPress={() => router.push("/animals/sheep/new")} /> : null}
      </NothingYet>
    );
  }
  const said = why === "other" && none ? none : { title: t(`picker.${why}.title`), text: t(`picker.${why}.text`) };
  return (
    <NothingYet icon="sheep" {...said}>
      <ViewAnimals variant="soft" />
    </NothingYet>
  );
}

// The search found nobody among those that can be chosen. When the farm has the animal all the
// same, it says why it is not there: it left the flock, or its record is to be put right.
export function NotAmongThem({ typed, onClear }: { typed: string; onClear: () => void }) {
  const { t } = useTranslation("sheep");
  const leftWords = useLeftWords();
  const { animals } = useFlock();
  const [elsewhere] = findAnimals(animals ?? [], typed);
  const clear = <Button variant={elsewhere ? "ghost" : "soft"} label={t("search.clear")} onPress={onClear} />;

  if (!elsewhere) {
    return (
      <EmptyState title={t("picker.noMatch.title")} text={t("picker.noMatch.text")}>
        {clear}
      </EmptyState>
    );
  }
  return (
    <EmptyState
      title={t("picker.elsewhere.title", { animal: titleOf(elsewhere) })}
      text={leftWords(elsewhere) ?? t(elsewhere.refused ? "picker.elsewhere.toCorrect" : "picker.elsewhere.text")}>
      <ViewAnimals variant="soft" />
      {clear}
    </EmptyState>
  );
}
