import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, View } from "react-native";

import colors from "@/lib/theme/colors.json";
import { AppText, Button, Card, Chip, Icon, Row, Thumb, type ChipProps } from "@/lib/ui";

import { firstChoices, generationsApart, sharedAbove, type Family, type FamilyAnimal, type MatingCheck, type MatingChoice } from "./family-records";
import { stageOf, type SheepSex } from "./sheep-records";
import { titleOf, useLeftWords, useStageWords } from "./sheep-words";

// The places of the tree a profile draws: the parents and the grandparents.
type TreePlace = "S" | "D" | "SS" | "SD" | "DS" | "DD";

// An animal as the tree and the cards of a family name it.
type Named = Pick<FamilyAnimal, "id" | "tag" | "name" | "sex" | "birthDay">;

type FamilyTreeProps = {
  animal: Named;
  family: Family;
  // Ages count from this day, in the server's words.
  today: string;
  // A press on an ancestor: its own profile opens.
  onOpen: (sheepId: string) => void;
};

// The tree of an animal in three columns: the animal, its parents, its
// grandparents, joined by lines. A place nobody is recorded for is drawn all
// the same, with a broken outline, so that what is missing can be seen; the
// parents of an unknown parent are not.
export function FamilyTree({ animal, family, today, onOpen }: FamilyTreeProps) {
  const { t } = useTranslation("sheep");
  const { ancestors } = family;
  const noParents = !ancestors.S && !ancestors.D;

  return (
    <View className="gap-1.5" testID="family-tree">
      <View className="flex-row">
        <AppText variant="caption" color="muted" className="flex-1" numberOfLines={1}>
          {t("family.columns.animal")}
        </AppText>
        <View className="w-4" />
        <View className="flex-[2] flex-row">
          <AppText variant="caption" color="muted" className="flex-1" numberOfLines={1}>
            {t("family.columns.parents")}
          </AppText>
          <View className="w-4" />
          <AppText variant="caption" color="muted" className="flex-1" numberOfLines={1}>
            {noParents ? "" : t("family.columns.grandparents")}
          </AppText>
        </View>
      </View>
      {/* The animal sits at the middle of its two parents, and each parent at the middle of its own. */}
      <View className="flex-row items-center">
        <View className="flex-1">
          <TreeNode animal={animal} today={today} />
        </View>
        <Fork />
        <View className="flex-[2]">
          <Branch place="S" ancestors={ancestors} today={today} onOpen={onOpen} alone={noParents} />
          <Branch place="D" ancestors={ancestors} today={today} onOpen={onOpen} alone={noParents} />
        </View>
      </View>
      {noParents ? (
        <AppText variant="description" color="muted">
          {t("family.noParents")}
        </AppText>
      ) : null}
    </View>
  );
}

type BranchProps = Pick<FamilyTreeProps, "today" | "onOpen"> & {
  place: "S" | "D";
  ancestors: Family["ancestors"];
  // Neither parent is known: the tree stops at their two places, and is no taller than them.
  alone: boolean;
};

// A parent with its own two parents at its right. The two branches of a tree
// are always as tall as each other, whoever is known: the lines that join
// them count on it. So the places above an unknown parent keep their room
// while the other parent is known.
function Branch({ place, ancestors, today, onOpen, alone }: BranchProps) {
  const parent = ancestors[place];

  return (
    <View className="flex-row items-center">
      {/* The room between two animals is inside their places, half above and half below: nothing lies between two halves. */}
      <View className="flex-1 py-1">
        <TreeNode place={place} animal={parent} today={today} onOpen={onOpen} />
      </View>
      {parent ? <Fork /> : <View className="w-4" />}
      <View className="flex-1">
        {alone
          ? null
          : (["S", "D"] as const).map((side) => (
              <View key={side} className="py-1">
                <TreeNode place={`${place}${side}`} animal={ancestors[`${place}${side}`]} today={today} onOpen={onOpen} keepsRoomOnly={!parent} />
              </View>
            ))}
      </View>
    </View>
  );
}

// The lines from an animal to its two parents: a short one from its side, then
// one that joins the middles of the two halves at its right, where they are.
function Fork() {
  return (
    <View className="w-4 self-stretch" aria-hidden>
      <View className="absolute left-0 right-2 top-1/2 -mt-px h-0.5 bg-line-strong" />
      <View className="absolute bottom-1/4 left-2 right-0 top-1/4 rounded-l-md border-y-2 border-l-2 border-line-strong" />
    </View>
  );
}

type TreeNodeProps = {
  // Where it is in the tree. None for the animal the tree is of.
  place?: TreePlace;
  // Nobody is recorded for this place when it is undefined.
  animal: Named | undefined;
  today: string;
  onOpen?: (sheepId: string) => void;
  // The place of a parent of somebody unknown: it keeps its room and shows nothing.
  keepsRoomOnly?: boolean;
};

const nodeClasses = "min-h-[50px] justify-center rounded-xl border px-2.5 py-1.5";

// One animal of the tree: its tag number, then its name, or what it is called
// at its age when it has none, after the sign of its sex.
function TreeNode({ place, animal, today, onOpen, keepsRoomOnly = false }: TreeNodeProps) {
  const { t } = useTranslation("sheep");
  // The last step to a place says whose it is: a sire or a dam.
  const sex: SheepSex = animal ? animal.sex : place?.endsWith("D") ? "female" : "male";
  const own = place === undefined;

  if (keepsRoomOnly) {
    // The same two lines as the others, empty, so that it is as tall as they are with any size of text.
    return (
      <View className={`${nodeClasses} border-transparent`} aria-hidden importantForAccessibility="no-hide-descendants">
        <AppText variant="strong">{"\u00a0"}</AppText>
        <AppText variant="description">{"\u00a0"}</AppText>
      </View>
    );
  }

  const lines = (
    <>
      {/* The end of a tag number tells two animals apart, and "Unknown" is read from its start. */}
      <AppText variant="strong" color={own ? "onPrimary" : animal ? "ink" : "muted"} numberOfLines={1} ellipsizeMode={animal ? "head" : "tail"}>
        {animal ? `#${animal.tag}` : t(sex === "male" ? "family.unknownSire" : "family.unknownDam")}
      </AppText>
      <View className="flex-row items-center gap-1">
        <Icon name={sex} size={14} color={own ? colors["on-primary"] : colors["ink-2"]} />
        <AppText variant="description" color={own ? "onPrimary" : "muted"} className="flex-1" numberOfLines={1}>
          {animal ? (animal.name ?? t(`stages.${stageOf(animal, today).stage}`)) : t(sex === "male" ? "family.sire" : "family.dam")}
        </AppText>
      </View>
    </>
  );

  if (own) {
    return (
      <View className={`${nodeClasses} border-primary bg-primary`} testID="tree-own" accessible accessibilityLabel={animal ? titleOf(animal) : undefined}>
        {lines}
      </View>
    );
  }
  if (!animal) {
    return (
      <View
        className={`${nodeClasses} border-dashed border-line-strong`}
        testID={`tree-${place}`}
        accessible
        accessibilityLabel={t("family.placeUnknown", { place: t(`family.places.${place}`) })}>
        {lines}
      </View>
    );
  }
  return (
    <Pressable
      className={`${nodeClasses} border-line bg-card active:opacity-80`}
      testID={`tree-${place}`}
      accessibilityRole="button"
      accessibilityLabel={t("family.placeIs", { place: t(`family.places.${place}`), animal: titleOf(animal) })}
      onPress={() => onOpen?.(animal.id)}>
      {lines}
    </Pressable>
  );
}

// How many animals a card shows before it is asked for all of them.
const firstOffspring = 5;
const firstMates = 6;

type OffspringProps = { offspring: FamilyAnimal[]; today: string; onOpen: (sheepId: string) => void };

// The lambs the animal is the sire or the dam of, the oldest first. A press on
// one opens its profile. The first few are shown, and all of them when asked.
export function Offspring({ offspring, today, onOpen }: OffspringProps) {
  const { t } = useTranslation("sheep");
  const stageWords = useStageWords();
  const leftWords = useLeftWords();
  const [all, setAll] = useState(false);
  const shown = all ? offspring : offspring.slice(0, firstOffspring);

  return (
    <View className="gap-2" testID="family-offspring">
      <AppText variant="strong">{t("family.offspring.title", { count: offspring.length })}</AppText>
      {offspring.length === 0 ? (
        <AppText variant="description" color="muted">
          {t("family.offspring.none")}
        </AppText>
      ) : null}
      {shown.map((lamb) => (
        <Row
          key={lamb.id}
          compact
          leading={<Thumb icon="sheep" />}
          title={`#${lamb.tag}`}
          titleEnd={lamb.name ? `· ${lamb.name}` : undefined}
          shortenTitleAtStart
          // One that was sold or died says so, in place of its age.
          description={leftWords({ sex: lamb.sex, status: lamb.status, leftOn: null }) ?? stageWords(lamb, today)}
          trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
          onPress={() => onOpen(lamb.id)}
        />
      ))}
      {offspring.length > shown.length ? (
        <Button variant="ghost" label={t("family.offspring.showAll", { count: offspring.length })} onPress={() => setAll(true)} />
      ) : null}
    </View>
  );
}

// How the answer of a check shows at the end of a row: never by its colour
// alone. Neutral for no known shared ancestor, red for close relatives,
// orange for an ancestor further up that both have. `mateSex` is the sex of
// the animal the row is of: the word for what it is to the other follows it.
export function useTieChip() {
  const { t } = useTranslation("sheep");

  return (check: MatingCheck, mateSex: SheepSex): ChipProps => {
    const apart = generationsApart(check);
    const close = (label: string): ChipProps => ({ tone: "danger", icon: "alert", label });
    switch (check.tie) {
      case "safe":
        return check.finding === "noKnown"
          ? { tone: "neutral", icon: "tree", label: t("family.mating.safe") }
          : { tone: "warn", icon: "alert", label: t("family.mating.incomplete") };
      case "sire":
        return close(t("family.mating.ram.sire"));
      case "dam":
        return close(t("family.mating.ewe.dam"));
      case "ancestor":
        if (mateSex === "male") {
          return close(apart === 2 ? t("family.mating.ram.grandsire") : t("family.mating.ram.greatGrandsire"));
        }
        return close(apart === 2 ? t("family.mating.ewe.granddam") : t("family.mating.ewe.greatGranddam"));
      case "offspring":
        return close(mateSex === "male" ? t("family.mating.ram.son") : t("family.mating.ewe.daughter"));
      case "descendant":
        if (mateSex === "male") {
          return close(apart === 2 ? t("family.mating.ram.grandson") : t("family.mating.ram.greatGrandson"));
        }
        return close(apart === 2 ? t("family.mating.ewe.granddaughter") : t("family.mating.ewe.greatGranddaughter"));
      case "sameParents":
        return close(t("family.mating.sameParents"));
      case "sameSire":
        return close(t("family.mating.sameSire"));
      case "sameDam":
        return close(t("family.mating.sameDam"));
      case "sharedAncestor":
        return { tone: "warn", icon: "alert", label: t("family.mating.sharedAncestor") };
    }
  };
}

// How many shared ancestors are named under one answer before the rest is counted.
const mostNamed = 3;

type MatingCardProps = {
  animal: Pick<Named, "id" | "tag" | "sex">;
  // What the check found for each animal it could be mated with. Undefined while it is read.
  mating: { choices: MatingChoice[]; named: Record<string, FamilyAnimal> } | null | undefined;
  today: string;
  // The animal that was picked in the list of all of them.
  chosen: string | null;
  onSeeAll: () => void;
};

// Whom the animal can be mated with: the animals of the other sex, each with
// what the check over three generations says of the pair, and under it who
// the two share. A long list shows its start, and leads to all of it.
export function MatingCard({ animal, mating, today, chosen, onSeeAll }: MatingCardProps) {
  const { t } = useTranslation("sheep");
  const stageWords = useStageWords();
  const tieChip = useTieChip();
  const forEwe = animal.sex === "female";
  const choices = mating?.choices ?? [];
  const shown = firstChoices(choices, firstMates, chosen);

  // What an animal that both have is to one of them, by how far up it is.
  const relation = (ancestor: FamilyAnimal, generations: number) =>
    t(`family.mating.relations.${ancestor.sex}.${generations === 1 ? "parent" : generations === 2 ? "grandparent" : "greatGrandparent"}`);

  return (
    <Card padding="none" testID="family-mating">
      <View className="gap-0.5 px-4 py-3.5">
        <AppText variant="strong">{t(forEwe ? "family.mating.titleForEwe" : "family.mating.titleForRam")}</AppText>
        <AppText variant="description" color="muted">
          {mating && choices.length === 0 ? t(forEwe ? "family.mating.noRam" : "family.mating.noEwe") : t("family.mating.text")}
        </AppText>
      </View>
      {shown.map(({ mate, check }) => {
        const shared = sharedAbove(check);
        return (
          <View key={mate.id} className="gap-1.5 border-t border-line px-4 py-3" testID="mating-choice">
            {/* A long answer goes under the animal instead of squeezing its tag number. */}
            <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1.5">
              <View className="min-w-[40%] flex-1 flex-row items-center gap-2">
                <Icon name={mate.sex} size={18} color={colors["ink-2"]} />
                <View className="flex-1">
                  <AppText variant="strong" numberOfLines={1} ellipsizeMode="head">
                    {titleOf(mate)}
                  </AppText>
                  <AppText variant="description" color="muted">
                    {stageWords(mate, today)}
                  </AppText>
                </View>
              </View>
              <Chip {...tieChip(check, mate.sex)} />
            </View>
            {shared.slice(0, mostNamed).map((tie) => {
              const ancestor = mating?.named[tie.sheepId];
              if (!ancestor) {
                return null;
              }
              return (
                <AppText key={tie.sheepId} variant="description" color="muted">
                  {tie.aboveFirst === tie.aboveSecond
                    ? t("family.mating.ofBoth", { ancestor: titleOf(ancestor), relation: relation(ancestor, tie.aboveFirst) })
                    : t("family.mating.ofEach", {
                        ancestor: titleOf(ancestor),
                        first: relation(ancestor, tie.aboveFirst),
                        one: `#${animal.tag}`,
                        second: relation(ancestor, tie.aboveSecond),
                        other: `#${mate.tag}`,
                      })}
                </AppText>
              );
            })}
            {shared.length > mostNamed ? (
              <AppText variant="description" color="muted">
                {t("family.mating.more", { count: shared.length - mostNamed })}
              </AppText>
            ) : null}
          </View>
        );
      })}
      {choices.length > firstMates ? (
        <View className="border-t border-line px-4 py-3">
          <Button variant="soft" label={t(forEwe ? "family.mating.allRams" : "family.mating.allEwes", { count: choices.length })} onPress={onSeeAll} />
        </View>
      ) : null}
    </Card>
  );
}
