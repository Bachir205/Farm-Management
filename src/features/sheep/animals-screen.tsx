import { useSheepPhotoUri } from "./use-sheep-photo-uri";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FlatList, KeyboardAvoidingView, ScrollView, useWindowDimensions, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { NothingYet } from "@/features/farm/nothing-yet";
import { RefusedChanges } from "@/features/farm/refused-changes";
import { SpeciesSwitcher } from "@/features/farm/species-switcher";
import { Bell } from "@/features/notifications/bell";
import { SyncBanner } from "@/features/sync/sync-banner";
import { useSync } from "@/features/sync/sync-context";
import { usePullToSync } from "@/features/sync/use-pull-to-sync";
import { dayOf } from "@/lib/calendar-date";
import { formatNumber } from "@/lib/i18n/format";
import { useCloseAboveWhenChanged, useOnScreenFocus } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import {
  ActionBar,
  AppText,
  Button,
  Chip,
  EmptyState,
  FilterChips,
  Icon,
  IconButton,
  Row,
  Screen,
  ScreenHeader,
  Tabs,
  TextField,
  Thumb,
  type ChipProps,
} from "@/lib/ui";

import type { Carrying, Mating } from "./breeding-records";
import type { HealthFlag } from "./health-records";
import { RefusedAnimal, RemoveQuestion } from "./refused-animal";
import { BreedingSection, useCarryingChip } from "./sheep-breeding";
import { useHealthChips } from "./sheep-health";
import { useHealthFlags } from "./use-health";
import { countFlock, searchFlock, type FlockAnimal, type FlockFilter } from "./sheep-records";
import { useLeftWords, useStageWords } from "./sheep-words";
import { useCarryingEwes, useMatings } from "./use-breeding";
import { useFlock } from "./use-flock";

const filters: readonly FlockFilter[] = ["all", "ewes", "rams", "lambs", "pregnant", "mated", "gone"];

// The sections of the tab, under the species switcher. The weighing is a
// session of its own, one animal after the other: its tab opens it above the
// list, which is found again on the way back.
type Section = "list" | "breeding" | "weighing";

// The space between two animals of the list.
function BetweenRows() {
  return <View className="h-2" />;
}

// The Animals tab: the flock of the farm, read from the phone's own database.
// An animal is found by its tag number or its name, or within its group, and a
// press on it opens its profile. Beside the list, the breeding of the herd:
// the ewes that carry, the lambings to come, and the way to record a mating
// or a birth.
export function AnimalsScreen() {
  const { t } = useTranslation("sheep");
  const { t: tTabs } = useTranslation("tabs");
  const router = useRouter();
  const { syncNow } = useSync();
  const { refreshControl } = usePullToSync();
  const { animals, giveUp } = useFlock();

  const [section, setSection] = useState<Section>("list");
  const [filter, setFilter] = useState<FlockFilter>("all");
  const [typed, setTyped] = useState("");
  // The animal the person is about to remove from the phone: one question at a time.
  const [asking, setAsking] = useState<string | null>(null);
  // Ages count from today. The clock is read when the screen comes into view, not each time it is drawn.
  const [today, setToday] = useState(() => dayOf(new Date()));
  // What the health of each animal has to say, read beside the flock.
  const healthFlags = useHealthFlags(today);
  // The ewes that carry and those that may, for their groups and their chip, and the matings of the herd for its breeding.
  const carrying = useCarryingEwes();
  const breeding = useMatings();
  // The rows are drawn again when what the health or the breeding says changes, not only when the animals do.
  const rowsSay = useMemo(() => ({ healthFlags, carrying }), [healthFlags, carrying]);

  // The app can be opened on another farm of the same person. The tab then
  // starts again on the list of that farm: what was searched, the group that
  // was chosen and every screen opened above the list were about the other one.
  const { farm, farmIsWhole } = useFarm();
  const farmId = farm?.id ?? null;
  const [listedFarm, setListedFarm] = useState(farmId);
  if (listedFarm !== farmId) {
    setListedFarm(farmId);
    setSection("list");
    setFilter("all");
    setTyped("");
    setAsking(null);
  }
  useCloseAboveWhenChanged(farmId);
  // Several lambings expected lead here, to the breeding (`section` in the address). Where the person goes from there is theirs.
  const { section: asked } = useLocalSearchParams<{ section?: string | string[] }>();
  const [lastAsked, setLastAsked] = useState<typeof asked>();
  if (asked !== lastAsked) {
    setLastAsked(asked);
    if (asked === "breeding") {
      setSection("breeding");
    }
  }

  useOnScreenFocus(() => {
    setToday(dayOf(new Date()));
    // Someone else may have entered an animal since.
    void syncNow();
  });

  const flock = animals ?? [];
  // What the server refused waits for someone: it stays in view whatever is searched.
  const refused = flock.filter((animal) => animal.refused);
  const others = flock.filter((animal) => !animal.refused);
  const found = searchFlock(others, filter, typed, today, carrying);
  const counts = countFlock(flock, today, carrying);
  // Without a search or a group the list is the flock. Nothing found there is no failed search:
  // the animals that wait to be put right stand above.
  const looksForNothing = filter === "all" && typed.trim() === "";
  // A search of the flock that finds nothing says so when the animal is among those that are gone.
  const foundAmongGone = filter !== "gone" && typed.trim() !== "" && found.length === 0 ? searchFlock(others, "gone", typed, today, carrying).length : 0;

  const chooseSection = (chosen: Section) => {
    if (asked !== undefined) {
      // The address has had its say, and can have it again later.
      router.setParams({ section: undefined });
    }
    if (chosen === "weighing") {
      router.push("/animals/sheep/weighing");
    } else {
      setSection(chosen);
    }
  };
  const openProfile = (sheepId: string, tab?: "breeding") =>
    router.push({ pathname: "/animals/sheep/profile", params: tab ? { id: sheepId, tab } : { id: sheepId } });
  const recordBirth = (mating: Mating) => router.push({ pathname: "/animals/sheep/birth", params: { ewe: mating.ewe.id, mating: mating.id } });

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

  // The flock is the animals that are alive: those that were sold or died have their own group.
  // A line is kept for the count while the phone's database is read, so the title does not move. "No animals yet" waits for the whole farm.
  const isKnown = animals !== undefined && (flock.length > 0 || farmIsWhole);
  const eyebrow = !isKnown ? "\u00a0" : flock.length === 0 ? t("none") : t("count", { count: counts.all });
  const sections = (
    <Tabs<Section>
      accessibilityLabel={t("sections.label")}
      value={section}
      onChange={chooseSection}
      tabs={[
        { value: "list", label: t("sections.list") },
        { value: "breeding", label: t("sections.breeding") },
        { value: "weighing", label: t("sections.weighing") },
      ]}
    />
  );

  if (section === "breeding") {
    return (
      <Screen>
        <ScreenHeader eyebrow={eyebrow} title={tTabs("animals")} trailing={<Bell />} />
        <SyncBanner />
        <ScrollView contentContainerClassName="gap-3 px-5 pb-6 pt-1.5" refreshControl={refreshControl}>
          <RefusedChanges inAnimals />
          <SpeciesSwitcher includeAll={false} />
          {sections}
          {breeding.matings ? (
            <BreedingSection
              matings={breeding.matings}
              today={today}
              onOpenEwe={(eweId) => openProfile(eweId, "breeding")}
              onReview={(matingId) => router.push({ pathname: "/animals/sheep/mating", params: { id: matingId } })}
              onBirth={recordBirth}
              onHistory={() => router.push("/animals/breeding")}
              onGiveUp={(matingId) => void breeding.giveUp(matingId)}
            />
          ) : null}
        </ScrollView>
        <ActionBar>
          <Button sharesLine icon="plus" label={t("breeding.mating")} onPress={() => router.push("/animals/sheep/mating")} />
          <Button sharesLine variant="soft" icon="plus" label={t("breeding.birth")} onPress={() => router.push("/animals/sheep/birth")} />
        </ActionBar>
      </Screen>
    );
  }

  return (
    <Screen>
      <ScreenHeader eyebrow={eyebrow} title={tTabs("animals")} trailing={<Bell />} />
      <SyncBanner />
      {/* The list ends where the keyboard of the search starts, so its last animal can be reached. */}
      <KeyboardAvoidingView className="flex-1" behavior="padding">
        <FlatList
          ref={list}
          data={[...refused, ...found]}
          extraData={rowsSay}
          keyExtractor={(animal) => animal.id}
          // The animals in red are the first rows, which the list always has drawn.
          onScrollToIndexFailed={() => undefined}
          // A press on an animal or a group counts while the keyboard is open, and scrolling the list closes it.
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerClassName="px-5 pb-6 pt-1.5"
          refreshControl={refreshControl}
          ItemSeparatorComponent={BetweenRows}
          ListHeaderComponent={
            <View className="gap-3 pb-3">
              <RefusedChanges inAnimals />
              <SpeciesSwitcher includeAll={false} />
              {sections}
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
              <Animal
                animal={animal}
                today={today}
                health={healthFlags?.[animal.id] ?? null}
                carrying={carrying?.[animal.id] ?? null}
                onOpen={() => openProfile(animal.id)}
              />
            ) : asking === animal.id ? (
              <RemoveQuestion animal={animal} onShown={() => showQuestion(index)} onKeep={() => setAsking(null)} onRemove={() => giveUp(animal.id)} />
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
              // Only a farm that is here whole and has none is asked for its first animal.
              <NothingYet icon="sheep" title={t("empty.title")} text={t("empty.text")}>
                {farmIsWhole ? <Button icon="plus" label={t("add")} onPress={() => router.push("/animals/sheep/new")} /> : null}
              </NothingYet>
            ) : counts.all === 0 && looksForNothing && refused.length === 0 ? (
              // Every animal of the farm was sold or died: the flock is empty, and they are a press away.
              // Their group is the last of the row, which a narrow phone cuts or hides: a button leads to it.
              <EmptyState icon="sheep" title={t("allGone.title")} text={t("allGone.text")}>
                <Button icon="plus" label={t("add")} onPress={() => router.push("/animals/sheep/new")} />
                <Button variant="soft" label={t("allGone.show")} onPress={() => setFilter("gone")} />
              </EmptyState>
            ) : found.length === 0 && !looksForNothing ? (
              // Without the large icon: on a small phone the keyboard of the search leaves
              // room for a few lines under the groups, and the words must be among them.
              <EmptyState title={t("noMatch.title")} text={typed.trim() ? t("noMatch.search") : t("noMatch.group")}>
                {foundAmongGone > 0 ? (
                  // The search is kept: the group shows what it found there.
                  <Button label={t("noMatch.amongGone", { found: foundAmongGone })} onPress={() => setFilter("gone")} />
                ) : null}
                <Button variant="soft" label={t("noMatch.showAll")} onPress={showAll} />
              </EmptyState>
            ) : undefined
          }
        />
      </KeyboardAvoidingView>
    </Screen>
  );
}

// On a phone narrower than this, or with letters larger for its width, the longest chip does not fit beside a name.
const narrowest = 375;

type AnimalProps = {
  animal: FlockAnimal;
  today: string;
  health: HealthFlag | null;
  carrying: Carrying | null;
  onOpen: () => void;
};

// One animal of the flock: what it is called at its age, how old it is, its
// last weight, and what its health and its breeding have to say (it must not
// be sold yet, a vaccination is due, she carries, or was mated and may). A press
// opens its profile.
function Animal({ animal, today, health, carrying, onOpen }: AnimalProps) {
  const { t, i18n } = useTranslation("sheep");
  const stageWords = useStageWords();
  const leftWords = useLeftWords();
  const { flagChip } = useHealthChips();
  const carryingChip = useCarryingChip();
  const { width, fontScale } = useWindowDimensions();
  // The weight stands over the chip, at the end of the row. On a narrow phone the two go under the name, on one line.
  const isNarrow = width / fontScale < narrowest;
  const photoUri = useSheepPhotoUri(animal.photoPath);
  // An animal that was sold or died says so, with the day, in place of its age and its weight.
  const left = leftWords(animal);
  const chips: ChipProps[] = [];
  if (left === null && health) {
    chips.push(flagChip(health));
  }
  // That she carries comes after what the health says, and not at all while she must not be sold.
  if (left === null && carrying && health?.kind !== "withdrawal" && health?.kind !== "review") {
    chips.push(carryingChip(carrying));
  }

  return (
    <Row
      leading={<Thumb icon="sheep" photoUri={photoUri} />}
      // The tag number keeps its place on the line: a long name is cut before it.
      title={`#${animal.tag}`}
      titleEnd={animal.name ? `· ${animal.name}` : undefined}
      shortenTitleAtStart
      description={left ?? stageWords(animal, today)}
      beside={
        (left !== null || animal.lastWeightKg === null) && chips.length === 0 ? undefined : (
          <View className={`ml-auto gap-x-2 gap-y-1 ${isNarrow ? "shrink flex-row flex-wrap items-center justify-end" : "items-end"}`}>
            {left !== null || animal.lastWeightKg === null ? null : (
              <AppText variant="strong">{t("weight", { weight: formatNumber(animal.lastWeightKg, i18n.language) })}</AppText>
            )}
            {chips.map((chip) => (
              <Chip key={chip.label} {...chip} />
            ))}
          </View>
        )
      }
      onPress={onOpen}
    />
  );
}
