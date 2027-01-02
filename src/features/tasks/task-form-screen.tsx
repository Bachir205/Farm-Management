import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { CleaningForm, isTooLong, OftenField, type Often } from "@/features/farm/upkeep/cleaning-form";
import { daysFrom, EveryField, type EveryProblem } from "@/features/farm/upkeep/every-field";
import { oncePaths, upkeepIcons, upkeepPaths, type OpenedFrom } from "@/features/farm/upkeep/upkeep-paths";
import { longestUpkeepName } from "@/features/farm/upkeep/upkeep-records";
import { useWashingWriter } from "@/features/farm/upkeep/use-washing";
import { QuestionAtEnd } from "@/features/sheep/question-at-end";
import { SheepPicker } from "@/features/sheep/sheep-picker";
import { stageOf, type FlockAnimal } from "@/features/sheep/sheep-records";
import { useFlock } from "@/features/sheep/use-flock";
import { healthKinds, longestHealthTitle, type HealthKind } from "@/features/sheep/health-records";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayAfter, dayFromParts, dayOf, emptyDate, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { formatCalendarDay, formatNearDay } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import {
  AboveKeyboard,
  AppText,
  BackHeader,
  Badge,
  Banner,
  BroughtIntoView,
  Button,
  DateField,
  Disclosure,
  EmptyState,
  FieldGroup,
  FilterChips,
  FormScrollView,
  Icon,
  Row,
  Screen,
  ScreenPage,
  SegmentedControl,
  SwitchRow,
  TextField,
  type Segment,
} from "@/lib/ui";

import { everyProblemOf, planOf, TaskPlanFields, typedPlanOf, type TypedPlan } from "./task-plan-fields";
import {
  isChecklist,
  itemsOf,
  longestTaskNotes,
  longestTaskTitle,
  taskKinds,
  type TaskEntry,
  type TaskKind,
  type TaskSpecies,
  type TaskValues,
} from "./task-records";
import { SeparateNotes } from "./separate-notes";
import { useNoteWords } from "./task-words";
import { useBoard, useFinishTask, useTaskEntry, useTaskWriter } from "./use-tasks";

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
  plan: TypedPlan;
  notes: string;
};

type Problems = {
  title?: "titleRequired" | "nameTooLong";
  every?: EveryProblem;
  dueOn?: "dayRequired" | "dayInvalid" | "dayPlanned";
  healthTitle?: "healthTitleRequired";
  healthNextDueOn?: "nextInvalid";
  healthWithdrawalUntil?: "withdrawalInvalid";
  repeat?: EveryProblem;
  form?: "unknown" | "changed" | "begun";
};

type Group = "lambs" | "ewes" | "rams";

// A task: a new one, or one that is corrected (`id` in the address). Its kind,
// what to do, the animals it is for, its day, for a task done animal by
// animal the animals (a group of the flock, or picked one by one), what each
// tick writes on the health cards, what most tasks do without (the hour, a reminder,
// who does it, whether it comes back), and notes. A reminder of a vaccine or a
// product due opens it with the animals it is due for (`care`, `title`, `day`).
// A new cleaning has the form of the page of the cleaning, where one that is to
// do once is corrected as well (`place`).
export function TaskFormScreen({ place }: { place: OpenedFrom }) {
  const { t } = useTranslation("tasks");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const { home } = oncePaths[place];
  const goBack = useGoBack(home);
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
  // The task is leaving the phone from this screen, removed or made regular: it
  // is gone a moment before the screen is left, and is then not "not found".
  const [leaving, setLeaving] = useState(false);
  // What was typed so far of a new task goes with the person to the form of a cleaning, and back.
  const [typedSoFar, setTypedSoFar] = useState<Typed | null>(null);

  const reading = animals === undefined || (taskId !== null && entry === undefined);
  const noSuchTask = taskId !== null && entry == null;
  // The list the form was opened from: what was under it can be gone with the task.
  const leave = () => router.dismissTo(home);
  const header = <BackHeader title={taskId ? t("form.editTitle") : t("form.newTitle")} backLabel={tCommon("back")} onBack={goBack} />;

  return (
    <Screen>
      {reading || (noSuchTask && leaving) ? (
        header
      ) : noSuchTask ? (
        <>
          {header}
          <SyncBanner />
          <EmptyState icon="tasks" title={t("gone.title")} text={t("gone.text")}>
            <Button variant="soft" label={tCommon("back")} onPress={goBack} />
          </EmptyState>
        </>
      ) : typedSoFar?.kind === "cleaning" ? (
        <CleaningForm
          head={
            <>
              {header}
              <SyncBanner />
            </>
          }
          today={dayOf(new Date())}
          usually="once"
          start={{ name: typedSoFar.title, day: typedSoFar.dueOn, notes: typedSoFar.notes, species: typedSoFar.species, plan: typedSoFar.plan }}
          before={({ name, day: dueOn, notes, species, plan }) => (
            <KindField value="cleaning" onChange={(kind) => setTypedSoFar({ ...typedSoFar, title: name, dueOn, notes, species, plan, kind })} />
          )}
          onDone={leave}
        />
      ) : (
        <TaskForm
          key={taskId ?? "new"}
          animals={animals}
          editing={entry ?? undefined}
          reminder={reminder}
          start={typedSoFar}
          onCleaning={setTypedSoFar}
          onLeaving={setLeaving}
          onDone={goBack}
          onLeave={leave}
          onBack={goBack}
        />
      )}
    </Screen>
  );
}

// The kinds of task. The first thing the form asks: a cleaning has questions of its own.
function KindField({ value, onChange }: { value: TaskKind; onChange: (kind: TaskKind) => void }) {
  const { t } = useTranslation("tasks");
  const filters = taskKinds.map((kind) => ({ value: kind, label: t(`kinds.${kind}`) }));

  return (
    <FieldGroup label={t("form.kind")}>
      <FilterChips accessibilityLabel={t("form.kind")} filters={filters} value={value} onChange={onChange} />
    </FieldGroup>
  );
}

type TaskFormProps = {
  animals: readonly FlockAnimal[];
  editing?: TaskEntry;
  reminder: { care: HealthKind; title: string; day: string } | null;
  // What was typed already, for someone who comes back from the form of a cleaning.
  start: Typed | null;
  // A new task is a cleaning: what was typed goes to the form of one.
  onCleaning: (typed: Typed) => void;
  onLeaving: (leaving: boolean) => void;
  onDone: () => void;
  // To the list: the task is new, or is no longer there.
  onLeave: () => void;
  onBack: () => void;
};

function TaskForm({ animals, editing, reminder, start, onCleaning, onLeaving, onDone, onLeave, onBack }: TaskFormProps) {
  const { t, i18n } = useTranslation("tasks");
  const { t: tCommon } = useTranslation("common");
  const { t: tSheep } = useTranslation("sheep");
  const { t: tSpecies } = useTranslation("species");
  const { t: tUpkeep } = useTranslation("upkeep");
  const router = useRouter();
  const { create, correct, remove } = useTaskWriter();
  const finish = useFinishTask();
  const { nameOf } = useNoteWords();
  const { makeRegular } = useWashingWriter();
  // The task as this form was opened with it: what the person has in view.
  const [opened] = useState(editing);
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  // The animals a reminder is for: read from the board, which groups them.
  const { board } = useBoard(today);
  const reminded = reminder
    ? ((board ? itemsOf(board) : []).find(
        (item) => item.source === "health" && item.care === reminder.care && item.title === reminder.title && item.day === reminder.day,
      ) ?? null)
    : null;

  const [typed, setTyped] = useState<Typed>(
    () =>
      start ?? {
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
        plan: typedPlanOf(editing),
        notes: editing?.notes ?? "",
      },
  );
  // The animals of the reminder come once the board is read: they fill the form the first time.
  const [filledFromReminder, setFilledFromReminder] = useState(start !== null);
  if (reminded && reminded.source === "health" && !filledFromReminder) {
    setFilledFromReminder(true);
    setTyped((current) => ({ ...current, animals: reminded.animals.map((animal) => animal.id) }));
  }
  const [asOpened] = useState(typed);
  const [problems, setProblems] = useState<Problems>({});
  const [saving, setSaving] = useState(false);
  const [animalsOpen, setAnimalsOpen] = useState(reminder !== null || typed.animals.length > 0);
  // Whether its part is open says nothing of the switch in it: opened and closed, it changes nothing.
  const [healthOpen, setHealthOpen] = useState(typed.writesHealth);
  const [picking, setPicking] = useState(false);
  const inFlight = useRef(false);

  const living = animals.filter((animal) => animal.status === "alive" && animal.refused === null);
  const chosen = new Set(typed.animals);

  // A cleaning that was to do once can be made regular from here: the days after
  // which it comes back and, of one that is done, the day of the next one.
  const [often, setOften] = useState<Often>("once");
  const [every, setEvery] = useState("");
  const [nextDay, setNextDay] = useState<DateParts | null>(null);
  const isDone = opened?.completedAt != null;
  const isForSheep = opened !== undefined && isChecklist(opened);
  // The sheep of its list, which is washed as a group from then on.
  const itsSheep = opened?.list.filter((animal) => living.some((one) => one.id === animal.sheepId)).map((animal) => animal.sheepId) ?? [];
  // Not while its list is half ticked: what was done of it would be done again.
  const isHalfTicked = !isDone && (opened?.animals.done ?? 0) > 0;
  const isSettled = opened !== undefined && opened.refused === null;
  // Planned for the day on which its entry comes back by itself: that is where it is said how often.
  const { turn } = opened ?? {};
  const canComeBack = isSettled && !turn && typed.kind === "cleaning" && !isHalfTicked && (!isForSheep || itsSheep.length > 0);
  const isRegular = canComeBack && often === "regularly";
  // A notification opens the task here: it is done from here too, as long as nothing was typed that would be lost.
  const canBeDone = isSettled && !isDone && !isForSheep && typed === asOpened && often === "once";
  // What is written on the health cards says itself when it is due again.
  const canRepeat = typed.kind !== "cleaning" && !(typed.kind === "health" && typed.writesHealth) && !(turn && opened?.repeatDays === null);
  const regularWords = isForSheep ? "washing.form" : "cleaning.form";
  // Of one that is done the next time follows its days, until the person says otherwise.
  const lastDay = opened?.completedAt ? dayOf(new Date(opened.completedAt)) : null;
  const following = lastDay === null ? null : dayAfter(lastDay, daysFrom(every) ?? 0);
  const dayField = isRegular && isDone ? (nextDay ?? partsOfDay(following !== null && following > today ? following : today)) : typed.dueOn;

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

  const chooseKind = (kind: TaskKind) => {
    if (kind === "cleaning" && !editing) {
      onCleaning({ ...typed, kind });
    } else {
      type({ kind }, ["title"]);
    }
  };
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
    } else if (isRegular && isTooLong(typed.title)) {
      found.title = "nameTooLong";
    }
    const everyDays = isRegular ? daysFrom(every) : null;
    if (isRegular && everyDays === null) {
      found.every = every === "" ? "daysRequired" : "daysInvalid";
    }
    const dueOn = isEmptyDate(dayField) ? null : dayFromParts(dayField);
    if (isEmptyDate(dayField)) {
      found.dueOn = "dayRequired";
    } else if (dueOn === null) {
      found.dueOn = "dayInvalid";
    }
    const repeat = canRepeat ? everyProblemOf(typed.plan) : undefined;
    if (repeat) {
      found.repeat = repeat;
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
      if (found.healthTitle || found.healthNextDueOn || found.healthWithdrawalUntil) {
        // What is wrong is in view, also where that part was closed again.
        setHealthOpen(true);
      }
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
      plan: planOf(typed.plan, canRepeat),
      notes: typed.notes.trim() === "" ? null : typed.notes.trim(),
    };
    // Made regular, the task that was to do is replaced.
    onLeaving(isRegular);
    const result =
      isRegular && opened
        ? await makeRegular(opened, {
            flockGroup: isForSheep ? "picked" : null,
            name: typed.title,
            species: typed.species,
            everyDays,
            day: dueOn,
            picked: itsSheep,
            notes: values.notes,
          })
        : editing
          ? await correct(editing.id, { ...values, opened })
          : await create(values, typed.animals);
    inFlight.current = false;
    setSaving(false);
    if (!result.ok) {
      Keyboard.dismiss();
      onLeaving(false);
      setProblems(result.error === "planned" ? { dueOn: "dayPlanned" } : { form: result.error === "notHere" ? "unknown" : result.error });
      return;
    }
    if (editing && !isRegular) {
      onDone();
    } else {
      // On the list it was opened from: a new task is there, and one that was made regular has its next day.
      onLeave();
    }
  };

  // What several people wrote beside it stays in view, each note by itself, while somebody puts them together.
  const { notesBy, farms } = opened ?? {};
  const separate = notesBy
    ? {
        title: t("form.separate.title", { count: notesBy.length }),
        notes: notesBy.map(({ by, text }) => ({ name: nameOf(by), text })),
        hint: t("form.separate.text"),
      }
    : opened?.refused?.notes
      ? {
          title: t("form.apart.title"),
          notes: [
            { name: t("refused.thisPhone"), text: opened.notes ?? "" },
            { name: t("refused.farm"), text: farms?.notes ?? "" },
          ],
          hint: t("form.apart.text"),
        }
      : null;
  const animalsSaid = typed.animals.length === 0 ? t("form.animalsNone") : t("form.animalsCount", { count: typed.animals.length });
  const healthSaid = !typed.writesHealth
    ? t("form.healthOff")
    : typed.healthTitle.trim() === ""
      ? t("form.healthOn")
      : t("form.healthOnFor", { care: `${tSheep(`health.kinds.${typed.healthKind}`)} · ${typed.healthTitle.trim()}` });
  // Said back as it counts, with its last day.
  const heldUntil = dayFromParts(typed.healthWithdrawalUntil);
  // Only a tick writes on a card: a task with nobody to tick writes nowhere, whatever the switch says.
  const hasNobody = opened ? !isChecklist(opened) : typed.animals.length === 0;

  return (
    <>
      <ScreenPage hidden={picking}>
        <BackHeader title={editing ? t("form.editTitle") : t("form.newTitle")} backLabel={tCommon("back")} onBack={onBack} />
        <SyncBanner />
        <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
          <AboveKeyboard className="gap-3">
            {canBeDone ? (
              <Button
                variant="soft"
                icon="check"
                label={t("form.markDone")}
                onPress={async () => {
                  if ((await finish(opened)).ok) {
                    onDone();
                  }
                }}
              />
            ) : null}
            {turn && opened ? (
              <View testID="own-turn">
                <Row
                  leading={<Badge tone="neutral" icon={upkeepIcons[turn.kind]} />}
                  title={t(turn.kind === "cleaning" ? "form.turn.cleaning" : "form.turn.service", { name: turn.name })}
                  description={`${t("reminders.every", { count: turn.everyDays ?? 0 })} · ${t("form.turn.stays", { date: formatNearDay(opened.dueOn, i18n.language, today) })}`}
                  trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
                  onPress={() => router.push({ pathname: upkeepPaths[turn.kind].item, params: { id: turn.itemId } }, { withAnchor: true })}
                />
              </View>
            ) : null}
            <KindField value={typed.kind} onChange={chooseKind} />
            {/* A cleaning is also asked how often, and then the days: the form stays where the choice was pressed. */}
            <BroughtIntoView when={Object.keys(problems).length > 0} className="gap-3">
              <TextField
                label={t("form.title")}
                value={typed.title}
                onChangeText={(title) => type({ title }, ["title"])}
                placeholder={t("form.titlePlaceholder")}
                autoCapitalize="sentences"
                autoCorrect={false}
                autoComplete="off"
                maxLength={longestTaskTitle}
                returnKeyType="next"
                error={
                  problems.title === "nameTooLong"
                    ? tUpkeep("form.errors.nameTooLong", { max: longestUpkeepName })
                    : problems.title
                      ? t(`form.errors.${problems.title}`)
                      : undefined
                }
              />
              <FieldGroup label={t("form.species")}>
                <SegmentedControl
                  accessibilityLabel={t("form.species")}
                  segments={speciesSegments}
                  value={typed.species ?? "all"}
                  onChange={(species) => type({ species: species === "all" ? null : species }, [])}
                />
              </FieldGroup>
              {canComeBack ? (
                <OftenField
                  value={often}
                  onChange={(chosenOften) => {
                    setOften(chosenOften);
                    type({}, ["title", "every", "dueOn"]);
                  }}
                  hint={isRegular ? tUpkeep(isDone ? "cleaning.form.regularDoneHint" : "cleaning.form.regularHint") : undefined}
                />
              ) : null}
              {isRegular ? (
                <EveryField
                  label={tUpkeep(`${regularWords}.every`)}
                  hint={tUpkeep(`${regularWords}.everyHint`)}
                  of="cleaning"
                  value={every}
                  onChange={(days) => {
                    setEvery(days);
                    type({}, ["every", "dueOn"]);
                  }}
                  problem={problems.every}
                />
              ) : null}
              <DateField
                label={isRegular ? tUpkeep(`${regularWords}.first`) : t("form.dueOn")}
                value={dayField}
                onChange={(day) => {
                  if (isRegular && isDone) {
                    setNextDay(day);
                  }
                  type(isRegular && isDone ? {} : { dueOn: day }, ["dueOn"]);
                }}
                hint={isRegular ? tUpkeep(`${regularWords}.firstHint`) : undefined}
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
              <Disclosure icon="syringe" title={t("form.health")} description={healthSaid} open={healthOpen} onToggle={() => setHealthOpen((open) => !open)}>
                <SwitchRow
                  title={t("form.healthSwitch")}
                  description={t(
                    typed.writesHealth ? "form.healthHint" : (opened?.animals.done ?? 0) > 0 && opened?.health ? "form.healthKept" : "form.healthNone",
                  )}
                  value={typed.writesHealth}
                  onChange={(writesHealth) => type({ writesHealth }, ["healthTitle", "healthNextDueOn", "healthWithdrawalUntil"])}
                  testID="task-writes-health"
                />
                {typed.writesHealth && hasNobody ? <Banner tone="warn" icon="info" text={t(opened ? "form.healthNobodyLeft" : "form.healthNobody")} /> : null}
                {typed.writesHealth ? (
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
                      onChangeText={(healthTitle) => type({ healthTitle }, ["healthTitle"])}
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
                      hint={heldUntil === null ? undefined : tSheep("health.saleHold", { date: formatCalendarDay(heldUntil, i18n.language) })}
                      error={problems.healthWithdrawalUntil ? t(`form.errors.${problems.healthWithdrawalUntil}`) : undefined}
                    />
                  </BroughtIntoView>
                ) : null}
              </Disclosure>
            ) : null}
            {/* Made regular, it is no longer a task: none of this is said of an entry that comes again. */}
            {isRegular ? null : (
              <TaskPlanFields
                value={typed.plan}
                onChange={(plan) => type({ plan: { ...typed.plan, ...plan } }, ["repeat"])}
                canRepeat={canRepeat}
                problem={problems.repeat}
              />
            )}
            {separate ? <SeparateNotes {...separate} /> : null}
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
                onLeaving(true);
                if ((await remove(editing.id)).ok) {
                  // The task is gone: its checklist, under this form, has nothing to show.
                  onLeave();
                  return true;
                }
                onLeaving(false);
                return false;
              }}
            />
          ) : null}
        </FormScrollView>
      </ScreenPage>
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
          chipOf={(animal) => (chosen.has(animal.id) ? { tone: "ok", icon: "check", label: t("form.chosen") } : undefined)}
          onPick={toggleAnimal}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </>
  );
}
