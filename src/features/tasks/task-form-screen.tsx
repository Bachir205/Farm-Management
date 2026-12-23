import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { QuestionAtEnd } from "@/features/sheep/question-at-end";
import { SheepPicker } from "@/features/sheep/sheep-picker";
import { stageOf, type FlockAnimal } from "@/features/sheep/sheep-records";
import { useFlock } from "@/features/sheep/use-flock";
import { healthKinds, longestHealthTitle, type HealthKind } from "@/features/sheep/health-records";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayFromParts, dayOf, emptyDate, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import {
  AboveKeyboard,
  AppText,
  BackHeader,
  Banner,
  BroughtIntoView,
  Button,
  Chip,
  DateField,
  Disclosure,
  EmptyState,
  FieldGroup,
  FilterChips,
  FormScrollView,
  Screen,
  SegmentedControl,
  TextField,
  type Segment,
} from "@/lib/ui";

import { longestTaskNotes, longestTaskTitle, taskKinds, type TaskEntry, type TaskKind, type TaskSpecies, type TaskValues } from "./task-records";
import { useBoard, useTaskEntry, useTaskWriter } from "./use-tasks";

type Typed = {
  title: string;
  kind: TaskKind;
  species: TaskSpecies | null;
  dueOn: DateParts;
  // The animals of the task, by their id: for a new task alone.
  animals: string[];
  // Whether the task writes on the health cards, and what.
  writesHealth: boolean;
  healthKind: HealthKind;
  healthTitle: string;
  healthNextDueOn: DateParts;
  healthWithdrawalUntil: DateParts;
  notes: string;
};

type Problems = {
  title?: "titleRequired";
  dueOn?: "dayRequired" | "dayInvalid";
  healthTitle?: "healthTitleRequired";
  healthNextDueOn?: "nextInvalid";
  healthWithdrawalUntil?: "withdrawalInvalid";
  form?: "unknown" | "changed";
};

type Group = "lambs" | "ewes" | "rams";

// A task: a new one, or one that is corrected (`id` in the address). What to
// do, its kind, the animals it is for, its day, for a task done animal by
// animal the animals (a group of the flock, or picked one by one), what each
// tick writes on the health cards, and notes. A reminder of a vaccine or a
// product due opens it with the animals it is due for (`care`, `title`, `day`).
export function TaskFormScreen() {
  const { t } = useTranslation("tasks");
  const { t: tCommon } = useTranslation("common");
  const goBack = useGoBack("/tasks");
  const { id, care, title, day } = useLocalSearchParams<{
    id?: string | string[];
    care?: string | string[];
    title?: string | string[];
    day?: string | string[];
  }>();
  const taskId = typeof id === "string" && id !== "" ? id : null;
  const reminder =
    typeof care === "string" && healthKinds.includes(care as HealthKind) && typeof title === "string" && typeof day === "string"
      ? { care: care as HealthKind, title, day }
      : null;
  const { animals } = useFlock();
  const entry = useTaskEntry(taskId);
  const [removing, setRemoving] = useState(false);

  const reading = animals === undefined || (taskId !== null && entry === undefined);
  const noSuchTask = taskId !== null && entry == null;

  return (
    <Screen>
      {reading || (noSuchTask && removing) ? (
        <BackHeader title={taskId ? t("form.editTitle") : t("form.newTitle")} backLabel={tCommon("back")} onBack={goBack} />
      ) : noSuchTask ? (
        <>
          <BackHeader title={t("form.editTitle")} backLabel={tCommon("back")} onBack={goBack} />
          <SyncBanner />
          <EmptyState icon="tasks" title={t("gone.title")} text={t("gone.text")}>
            <Button variant="soft" label={tCommon("back")} onPress={goBack} />
          </EmptyState>
        </>
      ) : (
        <TaskForm
          key={taskId ?? "new"}
          animals={animals}
          editing={entry ?? undefined}
          reminder={reminder}
          onRemoving={setRemoving}
          onDone={goBack}
          onBack={goBack}
        />
      )}
    </Screen>
  );
}

type TaskFormProps = {
  animals: readonly FlockAnimal[];
  editing?: TaskEntry;
  reminder: { care: HealthKind; title: string; day: string } | null;
  onRemoving: (removing: boolean) => void;
  onDone: () => void;
  onBack: () => void;
};

function TaskForm({ animals, editing, reminder, onRemoving, onDone, onBack }: TaskFormProps) {
  const { t } = useTranslation("tasks");
  const { t: tCommon } = useTranslation("common");
  const { t: tSheep } = useTranslation("sheep");
  const { t: tSpecies } = useTranslation("species");
  const router = useRouter();
  const { create, correct, remove } = useTaskWriter();
  // The task as this form was opened with it: what the person has in view.
  const [opened] = useState(editing);
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  // The animals a reminder is for: read from the board, which groups them.
  const { board } = useBoard(today);
  const reminded = reminder
    ? (board?.late
        .concat(board.today, board.week, board.upcoming)
        .find((item) => item.source === "health" && item.care === reminder.care && item.title === reminder.title && item.day === reminder.day) ?? null)
    : null;

  const [typed, setTyped] = useState<Typed>(() => ({
    title: editing ? editing.title : reminder ? t("form.titleFromHealth", { care: tSheep(`health.kinds.${reminder.care}`), title: reminder.title }) : "",
    kind: editing ? editing.kind : reminder ? "health" : "general",
    species: editing ? editing.species : reminder ? "sheep" : null,
    dueOn: partsOfDay(editing ? editing.dueOn : reminder ? reminder.day : dayOf(new Date())),
    animals: [],
    writesHealth: editing ? editing.health !== null : reminder !== null,
    healthKind: editing?.health?.kind ?? reminder?.care ?? "vaccination",
    healthTitle: editing?.health?.title ?? reminder?.title ?? "",
    healthNextDueOn: editing?.health?.nextDueOn ? partsOfDay(editing.health.nextDueOn) : emptyDate,
    healthWithdrawalUntil: editing?.health?.withdrawalUntil ? partsOfDay(editing.health.withdrawalUntil) : emptyDate,
    notes: editing?.notes ?? "",
  }));
  // The animals of the reminder come once the board is read: they fill the form the first time.
  const [filledFromReminder, setFilledFromReminder] = useState(false);
  if (reminded && reminded.source === "health" && !filledFromReminder) {
    setFilledFromReminder(true);
    setTyped((current) => ({ ...current, animals: reminded.animals.map((animal) => animal.id) }));
  }
  const [problems, setProblems] = useState<Problems>({});
  const [saving, setSaving] = useState(false);
  const [animalsOpen, setAnimalsOpen] = useState(reminder !== null);
  const [healthOpen, setHealthOpen] = useState(editing?.health !== null && editing?.health !== undefined);
  const [picking, setPicking] = useState(false);
  const inFlight = useRef(false);

  const living = animals.filter((animal) => animal.status === "alive" && animal.refused === null);
  const chosen = new Set(typed.animals);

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
  const chooseGroup = (group: Group | "clear") => {
    if (group === "clear") {
      type({ animals: [] }, []);
      return;
    }
    const ids = living
      .filter((animal) => {
        const { stage } = stageOf(animal, today);
        return group === "lambs" ? stage === "eweLamb" || stage === "ramLamb" : group === "ewes" ? stage === "ewe" : stage === "ram";
      })
      .map((animal) => animal.id);
    type({ animals: ids }, []);
  };
  const toggleAnimal = (animal: FlockAnimal) => {
    type({ animals: chosen.has(animal.id) ? typed.animals.filter((id) => id !== animal.id) : [...typed.animals, animal.id] }, []);
  };

  const kindFilters = taskKinds.map((kind) => ({ value: kind, label: t(`kinds.${kind}`) }));
  const speciesSegments: Segment<"all" | "sheep" | "poultry">[] = [
    { value: "all", label: t("form.speciesAll") },
    { value: "sheep", label: tSpecies("sheep"), icon: "sheep" },
    { value: "poultry", label: tSpecies("poultry"), icon: "egg", caption: tCommon("soon"), disabled: true },
  ];
  const healthSegments: Segment<HealthKind>[] = healthKinds.map((kind) => ({ value: kind, label: tSheep(`health.kinds.${kind}`) }));

  const save = async () => {
    if (inFlight.current) {
      return;
    }
    const found: Problems = {};
    if (typed.title.trim() === "") {
      found.title = "titleRequired";
    }
    const dueOn = isEmptyDate(typed.dueOn) ? null : dayFromParts(typed.dueOn);
    if (isEmptyDate(typed.dueOn)) {
      found.dueOn = "dayRequired";
    } else if (dueOn === null) {
      found.dueOn = "dayInvalid";
    }
    const writesHealth = typed.kind === "health" && typed.writesHealth;
    let nextDueOn: string | null = null;
    let withdrawalUntil: string | null = null;
    if (writesHealth) {
      if (typed.healthTitle.trim() === "") {
        found.healthTitle = "healthTitleRequired";
      }
      if (!isEmptyDate(typed.healthNextDueOn)) {
        nextDueOn = dayFromParts(typed.healthNextDueOn);
        if (nextDueOn === null) {
          found.healthNextDueOn = "nextInvalid";
        }
      }
      if (!isEmptyDate(typed.healthWithdrawalUntil)) {
        withdrawalUntil = dayFromParts(typed.healthWithdrawalUntil);
        if (withdrawalUntil === null) {
          found.healthWithdrawalUntil = "withdrawalInvalid";
        }
      }
    }
    if (dueOn === null || Object.keys(found).length > 0) {
      Keyboard.dismiss();
      setProblems(found);
      return;
    }
    setProblems({});
    inFlight.current = true;
    setSaving(true);
    const values: TaskValues = {
      title: typed.title,
      kind: typed.kind,
      species: typed.species,
      dueOn,
      health: writesHealth ? { kind: typed.healthKind, title: typed.healthTitle, nextDueOn, withdrawalUntil } : null,
      notes: typed.notes.trim() === "" ? null : typed.notes.trim(),
    };
    const result = editing ? await correct(editing.id, { ...values, opened }) : await create(values, typed.animals);
    inFlight.current = false;
    setSaving(false);
    if (!result.ok) {
      Keyboard.dismiss();
      setProblems({ form: result.error === "changed" ? "changed" : "unknown" });
      return;
    }
    if (editing) {
      onDone();
    } else {
      // The task is on the board: the tab shows it.
      router.replace("/tasks");
    }
  };

  const animalsSaid = typed.animals.length === 0 ? t("form.animalsNone") : t("form.animalsCount", { count: typed.animals.length });
  const healthSaid =
    typed.writesHealth && typed.healthTitle.trim() !== ""
      ? `${tSheep(`health.kinds.${typed.healthKind}`)} · ${typed.healthTitle.trim()}`
      : t("form.healthHint");

  return (
    <>
      <View className={picking ? "hidden" : "flex-1"}>
        <BackHeader title={editing ? t("form.editTitle") : t("form.newTitle")} backLabel={tCommon("back")} onBack={onBack} />
        <SyncBanner />
        <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
          <AboveKeyboard className="gap-3">
            <BroughtIntoView className="gap-3">
              <TextField
                label={t("form.title")}
                value={typed.title}
                onChangeText={(title) => type({ title }, ["title"])}
                placeholder={t("form.titlePlaceholder")}
                // The first thing this screen asks: the keys are there when it opens.
                autoFocus={!editing && !reminder}
                autoCapitalize="sentences"
                autoCorrect={false}
                autoComplete="off"
                maxLength={longestTaskTitle}
                returnKeyType="next"
                error={problems.title ? t(`form.errors.${problems.title}`) : undefined}
              />
              <FieldGroup label={t("form.kind")}>
                <FilterChips accessibilityLabel={t("form.kind")} filters={kindFilters} value={typed.kind} onChange={(kind) => type({ kind }, [])} />
              </FieldGroup>
              <FieldGroup label={t("form.species")}>
                <SegmentedControl
                  accessibilityLabel={t("form.species")}
                  segments={speciesSegments}
                  value={typed.species ?? "all"}
                  onChange={(species) => type({ species: species === "all" ? null : species }, [])}
                />
              </FieldGroup>
              <DateField
                label={t("form.dueOn")}
                value={typed.dueOn}
                onChange={(dueOn) => type({ dueOn }, ["dueOn"])}
                error={problems.dueOn ? t(`form.errors.${problems.dueOn}`) : undefined}
              />
            </BroughtIntoView>
            {editing ? null : (
              <Disclosure icon="sheep" title={t("form.animals")} description={animalsSaid} open={animalsOpen} onToggle={() => setAnimalsOpen((open) => !open)}>
                <View className="gap-3">
                  <AppText variant="description" color="muted">
                    {t("form.animalsHint")}
                  </AppText>
                  <View className="flex-row flex-wrap gap-2">
                    {(["lambs", "ewes", "rams"] as const).map((group) => (
                      <Button key={group} variant="soft" size="small" label={t(`form.groups.${group}`)} onPress={() => chooseGroup(group)} />
                    ))}
                    <Button variant="soft" size="small" icon="search" label={t("form.pick")} onPress={() => setPicking(true)} />
                    {typed.animals.length > 0 ? (
                      <Button variant="ghost" size="small" label={t("form.groups.clear")} onPress={() => chooseGroup("clear")} />
                    ) : null}
                  </View>
                  <AppText variant="strong" testID="task-animals-count">
                    {animalsSaid}
                  </AppText>
                </View>
              </Disclosure>
            )}
            {typed.kind === "health" ? (
              <Disclosure
                icon="syringe"
                title={t("form.health")}
                description={healthSaid}
                open={healthOpen || typed.writesHealth}
                onToggle={() => {
                  setHealthOpen((open) => !open);
                  if (!typed.writesHealth) {
                    type({ writesHealth: true }, []);
                  }
                }}>
                <BroughtIntoView className="gap-3">
                  <FieldGroup label={t("form.healthKind")}>
                    {/* The four kinds in view inside the card, as on the form of a health event: a row that scrolls runs past its edges. */}
                    <SegmentedControl
                      twoColumns
                      accessibilityLabel={t("form.healthKind")}
                      segments={healthSegments}
                      value={typed.healthKind}
                      onChange={(healthKind) => type({ healthKind }, [])}
                    />
                  </FieldGroup>
                  <TextField
                    label={t("form.healthTitle")}
                    value={typed.healthTitle}
                    onChangeText={(healthTitle) => type({ healthTitle, writesHealth: true }, ["healthTitle"])}
                    placeholder={t("form.healthTitlePlaceholder")}
                    autoCapitalize="sentences"
                    autoCorrect={false}
                    autoComplete="off"
                    maxLength={longestHealthTitle}
                    returnKeyType="next"
                    error={problems.healthTitle ? t(`form.errors.${problems.healthTitle}`) : undefined}
                  />
                  <DateField
                    label={t("form.healthNextDueOn")}
                    optional
                    value={typed.healthNextDueOn}
                    onChange={(healthNextDueOn) => type({ healthNextDueOn }, ["healthNextDueOn"])}
                    error={problems.healthNextDueOn ? t(`form.errors.${problems.healthNextDueOn}`) : undefined}
                  />
                  <DateField
                    label={t("form.healthWithdrawalUntil")}
                    optional
                    value={typed.healthWithdrawalUntil}
                    onChange={(healthWithdrawalUntil) => type({ healthWithdrawalUntil }, ["healthWithdrawalUntil"])}
                    error={problems.healthWithdrawalUntil ? t(`form.errors.${problems.healthWithdrawalUntil}`) : undefined}
                  />
                  {typed.writesHealth ? (
                    <Button variant="ghost" size="small" label={t("form.healthOff")} onPress={() => type({ writesHealth: false }, ["healthTitle"])} />
                  ) : null}
                </BroughtIntoView>
              </Disclosure>
            ) : null}
            <TextField
              label={t("form.notes")}
              optional
              value={typed.notes}
              onChangeText={(notes) => type({ notes }, [])}
              placeholder={t("form.notesPlaceholder")}
              maxLength={longestTaskNotes}
              multiline
              autoCapitalize="sentences"
            />
            {problems.form ? <Banner tone="danger" icon="alert" text={t(`form.errors.${problems.form}`)} /> : null}
            <View className="pt-1">
              <Button label={t("form.save")} loading={saving} onPress={() => void save()} />
            </View>
          </AboveKeyboard>
          {editing ? (
            <QuestionAtEnd
              action={t("form.remove.action")}
              hint={t("form.remove.hint")}
              question={t("form.remove.question", { title: editing.title })}
              text={t("form.remove.text")}
              keep={t("form.remove.keep")}
              confirm={t("form.remove.confirm")}
              failed={t("form.remove.failed")}
              icon="alert"
              onConfirm={async () => {
                onRemoving(true);
                if ((await remove(editing.id)).ok) {
                  // The task is gone: its checklist, under this form, has nothing to show.
                  router.replace("/tasks");
                  return true;
                }
                onRemoving(false);
                return false;
              }}
            />
          ) : null}
        </FormScrollView>
      </View>
      {picking ? (
        <SheepPicker
          title={t("form.pickTitle")}
          subtitle={t("form.pickChosen", { count: typed.animals.length })}
          banner={
            <View className="px-5 pb-1.5">
              <Button variant="soft" size="small" icon="check" label={t("form.pickDone")} onPress={() => setPicking(false)} />
            </View>
          }
          animals={living}
          today={today}
          trailingOf={(animal) => (chosen.has(animal.id) ? <Chip tone="ok" icon="check" label={t("form.chosen")} /> : undefined)}
          emptyTitle={t("form.pickEmpty.title")}
          emptyText={t("form.pickEmpty.text")}
          onPick={toggleAnimal}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </>
  );
}
