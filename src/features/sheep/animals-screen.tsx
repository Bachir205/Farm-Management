import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FlatList, KeyboardAvoidingView, RefreshControl, View } from "react-native";

import { RefusedChanges } from "@/features/farm/refused-changes";
import { SpeciesSwitcher } from "@/features/farm/species-switcher";
import { SyncBanner } from "@/features/sync/sync-banner";
import { useSync } from "@/features/sync/sync-context";
import { dayOf } from "@/lib/calendar-date";
import { formatNumber } from "@/lib/i18n/format";
import { useOnScreenFocus } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import {
  AppText,
  Badge,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  IconButton,
  Row,
  Screen,
  ScreenHeader,
  TextField,
  Thumb,
} from "@/lib/ui";

import { countFlock, searchFlock, stageOf, type FlockAnimal, type FlockFilter } from "./sheep-records";
import { useFlock } from "./use-flock";

const filters: readonly FlockFilter[] = ["all", "ewes", "rams", "lambs"];

// An animal as it is called everywhere: its tag number, then its name when it has one.
const titleOf = (animal: Pick<FlockAnimal, "tag" | "name">) => (animal.name ? `#${animal.tag} · ${animal.name}` : `#${animal.tag}`);

// The space between two animals of the list.
function BetweenRows() {
  return <View className="h-2" />;
}

// The Animals tab: the flock of the farm, read from the phone's own database.
// An animal is found by its tag number or its name, or within its group. The
// sections for the whole flock (breeding, weighing) join it when they are built.
export function AnimalsScreen() {
  const { t } = useTranslation("sheep");
  const { t: tTabs } = useTranslation("tabs");
  const router = useRouter();
  const { syncNow } = useSync();
  const { animals, giveUp } = useFlock();

  const [filter, setFilter] = useState<FlockFilter>("all");
  const [typed, setTyped] = useState("");
  const [pulled, setPulled] = useState(false);
  // The animal the person is about to remove from the phone: one question at a time.
  const [asking, setAsking] = useState<string | null>(null);
  // Ages count from today. The clock is read when the screen comes into view, not each time it is drawn.
  const [today, setToday] = useState(() => dayOf(new Date()));

  useOnScreenFocus(() => {
    setToday(dayOf(new Date()));
    // Someone else may have entered an animal since.
    void syncNow();
  });

  const readAgain = async () => {
    setPulled(true);
    await syncNow();
    setPulled(false);
  };

  const flock = animals ?? [];
  // What the server refused waits for someone: it stays in view whatever is searched.
  const refused = flock.filter((animal) => animal.refused);
  const found = searchFlock(
    flock.filter((animal) => !animal.refused),
    filter,
    typed,
    today,
  );
  const counts = countFlock(flock, today);

  const showAll = () => {
    setTyped("");
    setFilter("all");
  };

  // The question before an animal is removed is taller than the card it takes
  // the place of: on a small phone its two buttons open under the bottom
  // navigation. The list brings it into view, its end a little above the edge.
  const list = useRef<FlatList<FlockAnimal>>(null);
  const showQuestion = (index: number) => {
    // One frame later: the list then knows the height the question has.
    requestAnimationFrame(() => {
      list.current?.scrollToIndex({ index, viewPosition: 1, viewOffset: -12 });
    });
  };

  // A line is kept for the count while the phone's database is read, so the title does not move.
  const eyebrow = animals === undefined ? "\u00a0" : flock.length === 0 ? t("none") : t("count", { count: flock.length });

  return (
    <Screen>
      <ScreenHeader eyebrow={eyebrow} title={tTabs("animals")} />
      <SyncBanner />
      {/* The list ends where the keyboard of the search starts, so its last animal can be reached. */}
      <KeyboardAvoidingView className="flex-1" behavior="padding">
        <FlatList
          ref={list}
          data={[...refused, ...found]}
          keyExtractor={(animal) => animal.id}
          // The animals in red are the first rows, which the list always has drawn.
          onScrollToIndexFailed={() => undefined}
          // A press on an animal or a group counts while the keyboard is open, and scrolling the list closes it.
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerClassName="px-5 pb-6 pt-1.5"
          refreshControl={
            <RefreshControl refreshing={pulled} onRefresh={readAgain} colors={[colors.primary]} tintColor={colors.primary} />
          }
          ItemSeparatorComponent={BetweenRows}
          ListHeaderComponent={
            <View className="gap-3 pb-3">
              <RefusedChanges inAnimals />
              <SpeciesSwitcher includeAll={false} />
              {flock.length > 0 ? (
                <>
                  <TextField
                    label={t("search.label")}
                    labelHidden
                    placeholder={t("search.label")}
                    value={typed}
                    onChangeText={setTyped}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="off"
                    returnKeyType="search"
                    trailing={
                      typed ? (
                        <IconButton icon="x" accessibilityLabel={t("search.clear")} onPress={() => setTyped("")} />
                      ) : (
                        <View className="h-12 w-12 items-center justify-center">
                          <Icon name="search" size={20} color={colors["ink-2"]} />
                        </View>
                      )
                    }
                  />
                  <FilterChips
                    accessibilityLabel={t("filters.label")}
                    filters={filters.map((value) => ({ value, label: t(`filters.${value}`), count: counts[value] }))}
                    value={filter}
                    onChange={setFilter}
                  />
                </>
              ) : null}
            </View>
          }
          renderItem={({ item: animal, index }) =>
            animal.refused === null ? (
              <Animal animal={animal} today={today} />
            ) : asking === animal.id ? (
              <RemoveQuestion
                animal={animal}
                onShown={() => showQuestion(index)}
                onKeep={() => setAsking(null)}
                onRemove={() => giveUp(animal.id)}
              />
            ) : (
              <RefusedAnimal
                animal={animal}
                refused={animal.refused}
                onCorrect={() => router.push({ pathname: "/animals/sheep/edit", params: { id: animal.id } })}
                onRemove={() => setAsking(animal.id)}
                onUndo={() => void giveUp(animal.id)}
              />
            )
          }
          ListFooterComponent={
            animals === undefined ? undefined : flock.length === 0 ? (
              <EmptyState icon="sheep" title={t("empty.title")} text={t("empty.text")}>
                <Button icon="plus" label={t("add")} onPress={() => router.push("/animals/sheep/new")} />
              </EmptyState>
            ) : found.length === 0 ? (
              // Without the large icon: on a small phone the keyboard of the search leaves
              // room for a few lines under the groups, and the words must be among them.
              <EmptyState title={t("noMatch.title")} text={typed.trim() ? t("noMatch.search") : t("noMatch.group")}>
                <Button variant="soft" label={t("noMatch.showAll")} onPress={showAll} />
              </EmptyState>
            ) : undefined
          }
        />
      </KeyboardAvoidingView>
    </Screen>
  );
}

// One animal of the flock: what it is called at its age, how old it is, and its last weight.
function Animal({ animal, today }: { animal: FlockAnimal; today: string }) {
  const { t, i18n } = useTranslation("sheep");
  const { stage, age } = stageOf(animal, today);

  let ageWords: string | null = null;
  if (age) {
    if (age.years > 0) {
      // Whole years, and the months after them when there are some.
      ageWords = [t("age.years", { value: age.years }), age.months > 0 ? t("age.months", { value: age.months }) : null]
        .filter((part) => part !== null)
        .join(" ");
    } else {
      // Not a year old: its months, and its days until the first month is whole.
      ageWords = age.months > 0 ? t("age.months", { value: age.months }) : t("age.days", { value: age.days });
    }
  }

  return (
    <Row
      leading={<Thumb icon="sheep" />}
      // The tag number keeps its place on the line: a long name is cut before it.
      title={`#${animal.tag}`}
      titleEnd={animal.name ? `· ${animal.name}` : undefined}
      shortenTitleAtStart
      description={ageWords ? `${t(`stages.${stage}`)} · ${ageWords}` : t(`stages.${stage}`)}
      trailing={
        animal.lastWeightKg === null ? undefined : (
          <AppText variant="strong">{t("weight", { weight: formatNumber(animal.lastWeightKg, i18n.language) })}</AppText>
        )
      }
    />
  );
}

type RefusedAnimalProps = {
  animal: FlockAnimal;
  refused: NonNullable<FlockAnimal["refused"]>;
  onCorrect: () => void;
  // For an animal the server never had: giving it up takes it off the phone, which asks first.
  onRemove: () => void;
  // For a change to an animal the server has: giving it up puts the animal back as the server has it.
  onUndo: () => void;
};

// An animal the server would not take as this phone has it: the row says why,
// in red, and offers to correct it or to give it up.
function RefusedAnimal({ animal, refused, onCorrect, onRemove, onUndo }: RefusedAnimalProps) {
  const { t } = useTranslation("sheep");
  const reason = refused.reason === "tagTaken" ? "tagTaken" : refused.isNew ? "notSaved" : "changeRefused";

  return (
    <Card className="gap-3">
      <View className="flex-row items-center gap-3">
        <Badge tone="danger" icon="alert" />
        <View className="flex-1">
          {/* On as many lines as it needs: this card must say which animal it is about. */}
          <AppText variant="strong">{titleOf(animal)}</AppText>
          <AppText variant="description" color="danger">
            {t(`refused.${reason}`)}
          </AppText>
        </View>
      </View>
      {/* Side by side while both labels fit, one under the other when they do not (large text, a longer language). */}
      <View className="flex-row flex-wrap gap-2.5">
        <Button className="grow" variant="soft" size="small" icon="edit" label={t("refused.correct")} onPress={onCorrect} />
        {refused.isNew ? (
          <Button className="grow" variant="ghost" size="small" label={t("refused.remove")} onPress={onRemove} />
        ) : (
          <Button className="grow" variant="ghost" size="small" label={t("refused.undo")} onPress={onUndo} />
        )}
      </View>
    </Card>
  );
}

type RemoveQuestionProps = {
  animal: FlockAnimal;
  // Told once the question is on the screen, with the height it has.
  onShown: () => void;
  onKeep: () => void;
  onRemove: () => Promise<void>;
};

// Removing an animal that only this phone has asks once more, in place of its
// row: a second press on the same spot must not be enough to lose it.
function RemoveQuestion({ animal, onShown, onKeep, onRemove }: RemoveQuestionProps) {
  const { t } = useTranslation("sheep");
  const [removing, setRemoving] = useState(false);

  const remove = async () => {
    if (removing) {
      return;
    }
    setRemoving(true);
    // The animal leaves the list, and this question with it.
    await onRemove();
  };

  return (
    <Card className="gap-3" onLayout={onShown}>
      <View className="flex-row items-center gap-3">
        <Badge tone="danger" icon="alert" />
        <View className="flex-1">
          <AppText variant="strong">{t("refused.question", { tag: animal.tag })}</AppText>
          <AppText variant="description" color="muted">
            {t("refused.onlyHere")}
          </AppText>
        </View>
      </View>
      <View className="flex-row gap-2.5">
        <Button className="flex-1" variant="soft" label={t("refused.keep")} disabled={removing} onPress={onKeep} />
        <Button className="flex-1" variant="danger" label={t("refused.remove")} loading={removing} onPress={remove} />
      </View>
    </Card>
  );
}
