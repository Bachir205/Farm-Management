import { useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { countFlock, type FlockAnimal } from "@/features/sheep/sheep-records";
import { SheepPicker } from "@/features/sheep/sheep-picker";
import { useFlock } from "@/features/sheep/use-flock";
import { planOf, TaskPlanFields, typedPlanOf, type TypedPlan } from "@/features/tasks/task-plan-fields";
import { longestTaskTitle } from "@/features/tasks/task-records";
import { dayFromParts, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { newId } from "@/lib/db/new-id";
import {
  AboveKeyboard,
  AppText,
  Banner,
  BroughtIntoView,
  Button,
  DateField,
  FieldGroup,
  FilterChips,
  FormScrollView,
  ScreenPage,
  SegmentedControl,
  TextField,
  type Segment,
} from "@/lib/ui";

import { daysFrom, EveryField, type EveryProblem } from "./every-field";
import { UpkeepEntryEnd } from "./upkeep-entry-end";
import { flockGroups, longestUpkeepName, longestUpkeepNotes, washingNameOf, type FlockGroup, type Upkeep, type UpkeepEntry } from "./upkeep-records";
import { useUpkeepWriter } from "./use-upkeep";
import { useWashingWriter } from "./use-washing";
import type { WashingEntry } from "./washing-records";

type What = "place" | "sheep";
export type Often = "once" | "regularly";
// Which animals a place is for, as the choice names it: the whole farm, or one species.
type SpeciesChoice = "farm" | NonNullable<Upkeep["species"]>;

// What the form holds while someone types.
type Typed = {
  what: What;
  name: string;
  group: FlockGroup;
  picked: string[];
  often: Often;
  // As typed: digits.
  every: string;
  day: DateParts;
  species: SpeciesChoice;
  // Of a place to clean once, which is a task.
  plan: TypedPlan;
  notes: string;
};

type Problems = {
  name?: "nameRequired" | "nameTooLong";
  picked?: "pickRequired";
  every?: EveryProblem;
  day?: "firstRequired" | "firstInvalid";
  form?: "changed" | "unknown";
};

// What another form has asked already, when a cleaning is entered from there.
export type CleaningStart = Pick<Typed, "name" | "day" | "notes" | "plan"> & { species: Upkeep["species"] };

type CleaningFormProps = {
  // The head of the screen: it is away with the form while sheep are picked, which has a head of its own.
  head: ReactNode;
  today: string;
  // The place or the washing that is corrected. Without one the form enters a new one.
  editing?: UpkeepEntry | WashingEntry;
  start?: CleaningStart;
  // Before the first field, given what is typed by then: the kinds of task, among the tasks.
  before?: (typed: CleaningStart) => ReactNode;
  // What a new one is unless the person says otherwise.
  usually?: Often;
  onRemoving?: (removing: boolean) => void;
  onDone: () => void;
  onRemoved?: () => void;
};

const isWashingEntry = (entry: UpkeepEntry | WashingEntry | undefined): entry is WashingEntry => entry?.kind === "washing";

// A place to clean once is a task, whose title is longer than the name of what comes again.
export const isTooLong = (name: string) => [...name.trim()].length > longestUpkeepName;

// Something to clean, or the sheep to wash, once or regularly: the same form on
// the page of the cleaning and among the tasks. A place has its name and the
// animals it is for; of the sheep it asks which ones, a group of the flock or
// some that are picked. One that is corrected keeps what it is for.
export function CleaningForm({ head, today, editing, start, before, usually = "regularly", onRemoving, onDone, onRemoved }: CleaningFormProps) {
  const { t } = useTranslation("upkeep");
  const { t: tTasks } = useTranslation("tasks");
  const { t: tSpecies } = useTranslation("species");
  const { t: tCommon } = useTranslation("common");
  const { animals } = useFlock();
  const { correctItem } = useUpkeepWriter();
  const { create } = useWashingWriter();

  // As this form was opened with it: only what the person changed from here is theirs to write.
  const [opened] = useState(editing);
  const washing = isWashingEntry(opened) ? opened : undefined;
  const [typed, setTyped] = useState<Typed>(() => ({
    what: washing ? "sheep" : "place",
    name: washing ? (washingNameOf(washing.name) ?? "") : (opened?.name ?? start?.name ?? ""),
    group: washing?.flockGroup ?? "all",
    picked: washing?.picked ?? [],
    often: opened ? (opened.everyDays === null ? "once" : "regularly") : usually,
    every: opened?.everyDays == null ? "" : String(opened.everyDays),
    day: opened ? partsOfDay(opened.firstDueOn) : (start?.day ?? partsOfDay(today)),
    species: (opened ? opened.species : start?.species) ?? "farm",
    plan: start?.plan ?? typedPlanOf(),
    notes: opened?.notes ?? start?.notes ?? "",
  }));
  const [problems, setProblems] = useState<Problems>({});
  const [saving, setSaving] = useState(false);
  const [picking, setPicking] = useState(false);
  // A second press that comes before the screen has drawn the first one must not save twice.
  const inFlight = useRef(false);

  const isSheep = typed.what === "sheep";
  const isRegular = typed.often === "regularly";
  // What is cleaned regularly comes back; one that was to do once can still be made to.
  const asksOften = !opened || opened.everyDays === null;
  // Once it was done, the next day is counted from there: there is none to ask for.
  const asksDay = !opened?.lastDoneOn;
  const words = isSheep ? "washing.form" : "cleaning.form";
  const isTask = !isSheep && !isRegular;
  const living = (animals ?? []).filter((animal) => animal.status === "alive" && animal.refused === null);
  const counts = countFlock(living, today);
  const chosen = new Set(typed.picked);
  // One that was sold since stays picked, and is not spoken of: it is there again if it comes back.
  const pickedNow = living.filter((animal) => chosen.has(animal.id)).length;

  // A message goes away as soon as the person changes what it was about.
  const type = (change: Partial<Typed>, solved: (keyof Problems)[]) => {
    setTyped((current) => ({ ...current, ...change }));
    setProblems((current) => {
      const left = { ...current };
      for (const problem of [...solved, "form" as const]) {
        delete left[problem];
      }
      return left;
    });
  };
  const chooseGroup = (group: FlockGroup) => {
    type({ group }, ["picked"]);
    if (group === "picked" && pickedNow === 0) {
      Keyboard.dismiss();
      setPicking(true);
    }
  };
  const togglePick = ({ id }: Pick<FlockAnimal, "id">) =>
    type({ picked: chosen.has(id) ? typed.picked.filter((picked) => picked !== id) : [...typed.picked, id] }, ["picked"]);

  const save = async () => {
    if (inFlight.current) {
      return;
    }
    const everyDays = isRegular ? daysFrom(typed.every) : null;
    const day = asksDay ? dayFromParts(typed.day) : (opened?.firstDueOn ?? today);
    const found: Problems = {
      ...(!isSheep && typed.name.trim() === "" ? { name: "nameRequired" } : !isTask && isTooLong(typed.name) ? { name: "nameTooLong" } : {}),
      ...(isSheep && typed.group === "picked" && pickedNow === 0 ? { picked: "pickRequired" } : {}),
      ...(isRegular && everyDays === null ? { every: typed.every === "" ? "daysRequired" : "daysInvalid" } : {}),
      ...(day === null ? { day: isEmptyDate(typed.day) ? "firstRequired" : "firstInvalid" } : {}),
    };
    if (day === null || Object.keys(found).length > 0) {
      // The messages are at the start of the form: the keyboard would keep the screen on the field that has the cursor.
      Keyboard.dismiss();
      setProblems(found);
      return;
    }
    setProblems({});

    inFlight.current = true;
    setSaving(true);
    const flockGroup = isSheep ? typed.group : null;
    const species = isSheep ? ("sheep" as const) : typed.species === "farm" ? null : typed.species;
    const values = { name: typed.name, species, flockGroup, everyDays, notes: typed.notes };
    const picked = typed.group === "picked" ? typed.picked : [];
    const pickedBefore = washing?.picked ?? [];
    const result = opened
      ? await correctItem(opened.id, {
          ...values,
          firstDueOn: day,
          opened,
          ...(washing && typed.group === "picked"
            ? {
                picks: {
                  added: picked.filter((id) => !pickedBefore.includes(id)).map((sheepId) => ({ id: newId(), sheepId })),
                  removed: pickedBefore.filter((id) => !picked.includes(id)),
                },
              }
            : {}),
        })
      : await create({ ...values, day, picked, ...(isTask ? { plan: planOf(typed.plan, false) } : {}) });
    inFlight.current = false;
    setSaving(false);

    if (!result.ok) {
      setProblems({ form: result.error === "changed" ? "changed" : "unknown" });
      return;
    }
    onDone();
  };

  const whatSegments: Segment<What>[] = [
    { value: "place", label: t("cleaning.form.place"), icon: "droplet" },
    { value: "sheep", label: t("cleaning.form.sheep"), icon: "sheep" },
  ];
  const speciesSegments: Segment<SpeciesChoice>[] = [
    { value: "farm", label: t("wholeFarm") },
    { value: "sheep", label: tSpecies("sheep"), icon: "sheep" },
    { value: "poultry", label: tSpecies("poultry"), icon: "egg", caption: tCommon("soon"), disabled: true },
  ];
  // What was typed as a task can be too long by now: it stays, to be shortened.
  const mostLetters = isTask ? longestTaskTitle : Math.max(longestUpkeepName, typed.name.length);
  const nameError = problems.name ? t(`form.errors.${problems.name}`, { max: longestUpkeepName }) : undefined;
  const groupFilters = flockGroups.map((group) => ({
    value: group,
    label: t(`washing.form.groups.${group}`),
    count: !animals || (group === "picked" && pickedNow === 0) ? undefined : group === "picked" ? pickedNow : counts[group],
  }));

  return (
    <>
      {/* Hidden, not removed, while sheep are picked: what is typed stays. */}
      <ScreenPage hidden={picking}>
        {head}
        <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
          <AboveKeyboard className="gap-3">
            {before?.({ name: typed.name, day: typed.day, notes: typed.notes, plan: typed.plan, species: typed.species === "farm" ? null : typed.species })}
            {opened ? null : (
              <FieldGroup label={t("cleaning.form.what")}>
                <SegmentedControl
                  accessibilityLabel={t("cleaning.form.what")}
                  segments={whatSegments}
                  value={typed.what}
                  onChange={(what) => type({ what }, ["name", "picked"])}
                />
              </FieldGroup>
            )}
            {/* The fields that can be wrong: a message that appears under one of them is scrolled into view with them.
                They also change with what is chosen, and a choice stays under the finger. */}
            <BroughtIntoView when={Object.keys(problems).length > 0} className="gap-3">
              {isSheep ? (
                <>
                  <FieldGroup
                    label={t("washing.form.which")}
                    hint={t("washing.form.careHint")}
                    error={problems.picked ? t(`form.errors.${problems.picked}`) : undefined}>
                    <View className="gap-2">
                      <FilterChips accessibilityLabel={t("washing.form.which")} filters={groupFilters} value={typed.group} onChange={chooseGroup} />
                      {typed.group === "picked" ? (
                        <View className="flex-row flex-wrap items-center gap-x-3 gap-y-2">
                          <AppText variant="strong" testID="cleaning-picked">
                            {/* The place of the count is kept while the flock is read. */}
                            {animals ? t("washing.group.picked", { count: pickedNow }) : "\u00a0"}
                          </AppText>
                          <Button
                            className="ml-auto"
                            variant="soft"
                            size="small"
                            icon="search"
                            label={t("washing.form.pick")}
                            onPress={() => setPicking(true)}
                          />
                        </View>
                      ) : null}
                    </View>
                  </FieldGroup>
                  <TextField
                    label={t("washing.form.name")}
                    optional
                    value={typed.name}
                    onChangeText={(name) => type({ name }, ["name"])}
                    placeholder={t("washing.form.namePlaceholder")}
                    autoCapitalize="sentences"
                    autoCorrect={false}
                    autoComplete="off"
                    maxLength={mostLetters}
                    returnKeyType="next"
                    error={nameError}
                  />
                </>
              ) : (
                <TextField
                  label={t("cleaning.form.name")}
                  value={typed.name}
                  onChangeText={(name) => type({ name }, ["name"])}
                  placeholder={t("cleaning.form.namePlaceholder")}
                  autoCapitalize="sentences"
                  autoCorrect={false}
                  autoComplete="off"
                  maxLength={mostLetters}
                  returnKeyType="next"
                  error={nameError}
                />
              )}
              {asksOften ? <OftenField value={typed.often} onChange={(often) => type({ often }, ["every", "day"])} /> : null}
              {isRegular ? (
                <EveryField
                  label={t(`${words}.every`)}
                  hint={t(`${words}.everyHint`)}
                  of="cleaning"
                  value={typed.every}
                  onChange={(every) => type({ every }, ["every"])}
                  problem={problems.every}
                />
              ) : null}
              {asksDay ? (
                <DateField
                  label={isRegular ? t(`${words}.first`) : t("cleaning.form.day")}
                  value={typed.day}
                  onChange={(day) => type({ day }, ["day"])}
                  hint={isRegular ? t(`${words}.firstHint`) : t("cleaning.form.onceHint")}
                  error={problems.day ? t(`form.errors.${problems.day}`) : undefined}
                />
              ) : null}
            </BroughtIntoView>
            {isSheep ? null : (
              <FieldGroup label={t("species")}>
                <SegmentedControl
                  accessibilityLabel={t("species")}
                  segments={speciesSegments}
                  value={typed.species}
                  onChange={(species) => type({ species }, [])}
                />
              </FieldGroup>
            )}
            {isTask && !opened ? (
              <TaskPlanFields value={typed.plan} onChange={(plan) => type({ plan: { ...typed.plan, ...plan } }, [])} canRepeat={false} />
            ) : null}
            <TextField
              label={t("notes")}
              optional
              value={typed.notes}
              onChangeText={(notes) => type({ notes }, [])}
              placeholder={t(`${words}.notesPlaceholder`)}
              maxLength={longestUpkeepNotes}
              multiline
              autoCapitalize="sentences"
            />
            {problems.form ? <Banner tone="danger" icon="alert" text={t(`form.errors.${problems.form}`)} /> : null}
            <View className="pt-1">
              <Button label={t("form.save")} loading={saving} onPress={() => void save()} />
            </View>
          </AboveKeyboard>
          {opened && onRemoving && onRemoved ? (
            <UpkeepEntryEnd
              entry={opened}
              records={"records" in opened ? opened.records.length : 0}
              onRemoving={onRemoving}
              onDone={onDone}
              onRemoved={onRemoved}
            />
          ) : null}
        </FormScrollView>
      </ScreenPage>
      {picking ? (
        <SheepPicker
          title={tTasks("form.pickTitle")}
          subtitle={tTasks("form.pickChosen", { count: pickedNow })}
          banner={
            <View className="px-5 pb-1.5">
              <Button variant="soft" size="small" icon="check" label={tTasks("form.pickDone")} onPress={() => setPicking(false)} />
            </View>
          }
          animals={animals ? living : undefined}
          today={today}
          chipOf={(animal) => (chosen.has(animal.id) ? { tone: "ok", icon: "check", label: tTasks("form.chosen") } : undefined)}
          emptyTitle={tTasks("form.pickEmpty.title")}
          emptyText={tTasks("form.pickEmpty.text")}
          onPick={togglePick}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </>
  );
}

// Once, or again and again. The task to do once that is made regular asks the same.
export function OftenField({ value, onChange, hint }: { value: Often; onChange: (often: Often) => void; hint?: string }) {
  const { t } = useTranslation("upkeep");
  const segments: Segment<Often>[] = [
    { value: "once", label: t("cleaning.form.once") },
    { value: "regularly", label: t("cleaning.form.regularly") },
  ];

  return (
    <FieldGroup label={t("cleaning.form.often")} hint={hint}>
      <SegmentedControl accessibilityLabel={t("cleaning.form.often")} segments={segments} value={value} onChange={onChange} />
    </FieldGroup>
  );
}
