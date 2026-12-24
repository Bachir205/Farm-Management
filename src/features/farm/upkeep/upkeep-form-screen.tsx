import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { QuestionAtEnd } from "@/features/sheep/question-at-end";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayAfter, dayFromParts, dayOf, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { useGoBack } from "@/lib/navigation";
import {
  AboveKeyboard,
  AppText,
  BackHeader,
  Banner,
  BroughtIntoView,
  Button,
  DateField,
  EmptyState,
  FieldGroup,
  FormScrollView,
  Screen,
  SegmentedControl,
  TextField,
  type Segment,
} from "@/lib/ui";

import { upkeepIcons, upkeepPaths } from "./upkeep-paths";
import { longestUpkeepName, longestUpkeepNotes, mostEveryDays, type Upkeep, type UpkeepEntry, type UpkeepKind } from "./upkeep-records";
import { useUpkeepEntry, useUpkeepWriter } from "./use-upkeep";

// Which animals an entry is for, as the choice names it: the whole farm, or one species.
type SpeciesChoice = "farm" | NonNullable<Upkeep["species"]>;

// What the form holds while someone types.
type Typed = {
  name: string;
  // As typed: digits. Empty for a tool without a regular service.
  every: string;
  // The day it is due first. Null as long as the person has not touched it: it then follows the days.
  first: DateParts | null;
  species: SpeciesChoice;
  notes: string;
};

type Problems = {
  name?: "nameRequired";
  every?: "daysRequired" | "daysInvalid";
  first?: "firstRequired" | "firstInvalid";
  form?: "changed" | "unknown";
};

// The numbers of days most farms go by, offered under the field: a press fills it in.
const usualDays = { week: 7, twoWeeks: 14, month: 30, threeMonths: 90, sixMonths: 180, year: 365 } as const;
const offered = { equipment: ["month", "threeMonths", "sixMonths", "year"], cleaning: ["week", "twoWeeks", "month"] } as const;

// The number of days that was typed. Null for what is not one.
function daysFrom(typed: string): number | null {
  const days = Number(typed);
  return typed.trim() !== "" && Number.isInteger(days) && days >= 1 && days <= mostEveryDays ? days : null;
}

// A tool, or something to clean: a new one, or one that is corrected, with
// its id in the address. Its name, the days after which it is due again, the
// day it is due first as long as it was never done, which animals it is for,
// and notes. The form that corrects one is also where the farm stops using or
// cleaning it, and where one entered by mistake is deleted.
export function UpkeepFormScreen({ kind }: { kind: UpkeepKind }) {
  const { t } = useTranslation("upkeep");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const paths = upkeepPaths[kind];
  const goBack = useGoBack(paths.list);
  const { farm } = useFarm();
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const itemId = typeof id === "string" && id !== "" ? id : null;
  const [today] = useState(() => dayOf(new Date()));
  const read = useUpkeepEntry(itemId, today);
  const entry = read && read.kind !== kind ? null : read;
  // The entry is being deleted from this screen: it leaves the phone a moment
  // before the screen is left, and is then not "not found".
  const [removing, setRemoving] = useState(false);

  const reading = itemId !== null && entry === undefined;
  const isGone = itemId !== null && entry === null;

  return (
    <Screen>
      <BackHeader title={t(itemId ? `${kind}.form.editTitle` : `${kind}.form.newTitle`)} subtitle={farm?.name} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {reading || (isGone && removing) ? null : isGone ? (
        <EmptyState icon={upkeepIcons[kind]} title={t(`${kind}.goneTitle`)} text={t("gone")}>
          <Button variant="soft" label={t(`${kind}.back`)} onPress={() => router.dismissTo(paths.list)} />
        </EmptyState>
      ) : (
        // The form keeps what is typed: a new reading of the entry does not take its place.
        <UpkeepForm
          key={itemId ?? "new"}
          kind={kind}
          today={today}
          editing={entry ?? undefined}
          onRemoving={setRemoving}
          // A new entry ends on the list, wherever the form was opened from.
          onDone={itemId ? goBack : () => router.dismissTo(paths.list)}
          // The page of the entry is under this form, and has nothing left to show.
          onRemoved={() => router.dismissTo(paths.list)}
        />
      )}
    </Screen>
  );
}

type UpkeepFormProps = {
  kind: UpkeepKind;
  today: string;
  // The entry that is corrected. Without one the form enters a new one.
  editing?: UpkeepEntry;
  onRemoving: (removing: boolean) => void;
  onDone: () => void;
  onRemoved: () => void;
};

function UpkeepForm({ kind, today, editing, onRemoving, onDone, onRemoved }: UpkeepFormProps) {
  const { t } = useTranslation("upkeep");
  const { t: tSpecies } = useTranslation("species");
  const { t: tCommon } = useTranslation("common");
  const { createItem, correctItem, stopItem, removeItem } = useUpkeepWriter();

  // As this form was opened with it: only what the person changed from here is theirs to write.
  const [opened] = useState(editing);
  const [typed, setTyped] = useState<Typed>(() => ({
    name: editing?.name ?? "",
    every: editing?.everyDays == null ? "" : String(editing.everyDays),
    first: editing?.everyDays == null ? null : partsOfDay(editing.firstDueOn),
    species: editing?.species ?? "farm",
    notes: editing?.notes ?? "",
  }));
  const [problems, setProblems] = useState<Problems>({});
  const [saving, setSaving] = useState(false);
  // A second press that comes before the screen has drawn the first one must not save twice.
  const inFlight = useRef(false);

  const everyDays = daysFrom(typed.every);
  // Once it was done, the next day is counted from there: there is none to ask for.
  const asksFirst = !editing?.lastDoneOn && (kind === "cleaning" || typed.every !== "");
  // Until the person says otherwise a cleaning starts today, and a service comes after its days.
  const usualFirst = kind === "cleaning" ? today : (dayAfter(today, everyDays ?? 0) ?? today);
  const first = typed.first ?? partsOfDay(usualFirst);

  const speciesSegments: Segment<SpeciesChoice>[] = [
    { value: "farm", label: t("wholeFarm") },
    { value: "sheep", label: tSpecies("sheep"), icon: "sheep" },
    { value: "poultry", label: tSpecies("poultry"), icon: "egg", caption: tCommon("soon"), disabled: true },
  ];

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

  const save = async () => {
    if (inFlight.current) {
      return;
    }
    const found: Problems = {};
    if (typed.name.trim() === "") {
      found.name = "nameRequired";
    }
    if (typed.every === "" ? kind === "cleaning" : everyDays === null) {
      found.every = typed.every === "" ? "daysRequired" : "daysInvalid";
    }
    const firstDueOn = asksFirst ? dayFromParts(first) : (editing?.firstDueOn ?? today);
    if (firstDueOn === null) {
      found.first = isEmptyDate(first) ? "firstRequired" : "firstInvalid";
    }
    if (firstDueOn === null || Object.keys(found).length > 0) {
      // The messages are at the start of the form: the keyboard would keep the screen on the field that has the cursor.
      Keyboard.dismiss();
      setProblems(found);
      return;
    }
    setProblems({});

    inFlight.current = true;
    setSaving(true);
    const values = { name: typed.name, species: typed.species === "farm" ? null : typed.species, everyDays, firstDueOn, notes: typed.notes };
    const result = opened ? await correctItem(opened.id, { ...values, opened }) : await createItem(kind, values);
    inFlight.current = false;
    setSaving(false);

    if (!result.ok) {
      setProblems({ form: result.error === "changed" ? "changed" : "unknown" });
      return;
    }
    onDone();
  };

  return (
    <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
      <AboveKeyboard className="gap-3">
        {/* The fields that can be wrong: a message that appears under one of them is scrolled into view with them. */}
        <BroughtIntoView className="gap-3">
          <TextField
            label={t(`${kind}.form.name`)}
            value={typed.name}
            onChangeText={(name) => type({ name }, ["name"])}
            placeholder={t(`${kind}.form.namePlaceholder`)}
            // The first thing this screen asks: the keys are there when it opens.
            autoFocus={!editing}
            autoCapitalize="sentences"
            autoCorrect={false}
            autoComplete="off"
            maxLength={longestUpkeepName}
            returnKeyType="next"
            error={problems.name ? t(`form.errors.${problems.name}`) : undefined}
          />
          <View className="gap-2">
            <TextField
              label={t(`${kind}.form.every`)}
              optional={kind === "equipment"}
              value={typed.every}
              // Digits only: a number of whole days.
              onChangeText={(every) => type({ every: every.replace(/\D/g, "").slice(0, 3) }, ["every", "first"])}
              keyboardType="number-pad"
              inputMode="numeric"
              autoCorrect={false}
              autoComplete="off"
              returnKeyType="done"
              maxLength={3}
              trailing={
                <AppText variant="field" color="muted" className="pr-2">
                  {t("form.daysUnit")}
                </AppText>
              }
              hint={t(`${kind}.form.everyHint`)}
              error={problems.every ? t(`form.errors.${problems.every}`, { max: mostEveryDays }) : undefined}
            />
            <View className="flex-row flex-wrap gap-2">
              {offered[kind].map((usual) => (
                <Button
                  key={usual}
                  variant="soft"
                  size="small"
                  label={t(`form.usual.${usual}`)}
                  onPress={() => type({ every: String(usualDays[usual]) }, ["every", "first"])}
                />
              ))}
            </View>
          </View>
          {asksFirst ? (
            <DateField
              label={t(`${kind}.form.first`)}
              value={first}
              onChange={(day) => type({ first: day }, ["first"])}
              hint={t(`${kind}.form.firstHint`)}
              error={problems.first ? t(`form.errors.${problems.first}`) : undefined}
            />
          ) : null}
        </BroughtIntoView>
        <FieldGroup label={t("species")}>
          <SegmentedControl accessibilityLabel={t("species")} segments={speciesSegments} value={typed.species} onChange={(species) => type({ species }, [])} />
        </FieldGroup>
        <TextField
          label={t("notes")}
          optional
          value={typed.notes}
          onChangeText={(notes) => type({ notes }, [])}
          placeholder={t(`${kind}.form.notesPlaceholder`)}
          maxLength={longestUpkeepNotes}
          multiline
          autoCapitalize="sentences"
        />
        {problems.form ? <Banner tone="danger" icon="alert" text={t(`form.errors.${problems.form}`)} /> : null}
        <View className="pt-1">
          <Button label={t("form.save")} loading={saving} onPress={() => void save()} />
        </View>
      </AboveKeyboard>
      {editing && editing.stoppedOn === null ? (
        <QuestionAtEnd
          action={t(`${kind}.form.stop.action`)}
          hint={t(`${kind}.form.stop.hint`)}
          question={t(`${kind}.form.stop.question`, { name: editing.name })}
          text={t(`${kind}.form.stop.text`)}
          keep={t(`${kind}.form.stop.keep`)}
          confirm={t(`${kind}.form.stop.confirm`)}
          failed={t("failed")}
          icon={upkeepIcons[kind]}
          tone="warn"
          onConfirm={async () => {
            const { ok } = await stopItem(editing.id);
            if (ok) {
              onDone();
            }
            return ok;
          }}
        />
      ) : null}
      {editing ? (
        <QuestionAtEnd
          action={t(`${kind}.form.remove.action`)}
          hint={t(`${kind}.form.remove.hint`)}
          question={t("form.remove.question", { name: editing.name })}
          text={t("form.remove.text", { count: editing.records.length })}
          keep={t("form.remove.keep")}
          confirm={t("form.remove.confirm")}
          failed={t("failed")}
          icon="alert"
          onConfirm={async () => {
            onRemoving(true);
            if ((await removeItem(editing.id)).ok) {
              onRemoved();
              return true;
            }
            onRemoving(false);
            return false;
          }}
        />
      ) : null}
    </FormScrollView>
  );
}
