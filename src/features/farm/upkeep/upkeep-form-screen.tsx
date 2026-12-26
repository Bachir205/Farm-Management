import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { amountFrom, amountToType, CostField } from "@/features/farm/finance/cost-field";
import type { Cost } from "@/features/farm/finance/cost-records";
import { useCost } from "@/features/farm/finance/use-finance";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayAfter, dayFromParts, dayOf, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { useGoBack } from "@/lib/navigation";
import {
  AboveKeyboard,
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

import { daysFrom, EveryField, type EveryProblem } from "./every-field";
import { SupplyForm } from "./supply-form";
import { UpkeepEntryEnd, type EntryFormProps } from "./upkeep-entry-end";
import { upkeepIcons, upkeepPaths } from "./upkeep-paths";
import { longestUpkeepName, longestUpkeepNotes, type Upkeep } from "./upkeep-records";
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
  // What it cost, in digits, and the day it was bought, on the owner's phone.
  price: string;
  boughtOn: DateParts;
  notes: string;
};

type Problems = {
  name?: "nameRequired";
  every?: EveryProblem;
  first?: "firstRequired" | "firstInvalid";
  boughtOn?: "dayRequired" | "dayInvalid" | "dayInFuture";
  form?: "changed" | "unknown";
};

// A tool or a supply: a new one, or one that is corrected, with its id in the
// address. The form that corrects one is also where the farm stops using it,
// and where one entered by mistake is deleted. What is cleaned has a form of
// its own (cleaning-form-screen.tsx).
export function UpkeepFormScreen({ kind }: { kind: "equipment" | "supply" }) {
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
  const price = useCost(kind === "equipment" ? itemId : null);
  // The entry is being deleted from this screen: it leaves the phone a moment
  // before the screen is left, and is then not "not found".
  const [removing, setRemoving] = useState(false);

  const reading = itemId !== null && (entry === undefined || price === undefined);
  const isGone = itemId !== null && entry === null;
  const form: EntryFormProps = {
    today,
    editing: entry ?? undefined,
    onRemoving: setRemoving,
    // A new entry ends on the list, wherever the form was opened from.
    onDone: itemId ? goBack : () => router.dismissTo(paths.list),
    // The page of the entry is under this form, and has nothing left to show.
    onRemoved: () => router.dismissTo(paths.list),
  };

  return (
    <Screen>
      <BackHeader title={t(itemId ? `${kind}.form.editTitle` : `${kind}.form.newTitle`)} subtitle={farm?.name} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {reading || (isGone && removing) ? null : isGone ? (
        <EmptyState icon={upkeepIcons[kind]} title={t(`${kind}.goneTitle`)} text={t("gone")}>
          <Button variant="soft" label={t(`${kind}.back`)} onPress={() => router.dismissTo(paths.list)} />
        </EmptyState>
      ) : kind === "supply" ? (
        // A form keeps what is typed: a new reading of the entry does not take its place.
        <SupplyForm key={itemId ?? "new"} {...form} />
      ) : (
        <ToolForm key={itemId ?? "new"} {...form} price={price ?? null} />
      )}
    </Screen>
  );
}

// A tool: its name, the days after which its service is due, if it has one, the
// day of the next one as long as it was never done, which animals it is for,
// what it cost and when it was bought on the owner's phone, and notes.
function ToolForm({ today, editing, price, onRemoving, onDone, onRemoved }: EntryFormProps & { price: Cost | null }) {
  const { t } = useTranslation("upkeep");
  const { t: tFinance } = useTranslation("finance");
  const { farm } = useFarm();
  // What a tool cost is the owner's: a worker neither sees nor types it.
  const isOwner = farm?.role === "owner";
  const { t: tSpecies } = useTranslation("species");
  const { t: tCommon } = useTranslation("common");
  const { createItem, correctItem } = useUpkeepWriter();

  // As this form was opened with it: only what the person changed from here is theirs to write.
  const [opened] = useState(editing);
  const [openedPrice] = useState(price);
  const [typed, setTyped] = useState<Typed>(() => ({
    name: editing?.name ?? "",
    price: amountToType(price?.amount),
    // Most often it is entered the day it is bought: today is there, to be changed.
    boughtOn: partsOfDay(price?.boughtOn ?? today),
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
  const asksFirst = !editing?.lastDoneOn && typed.every !== "";
  // Until the person says otherwise a service comes after its days.
  const first = typed.first ?? partsOfDay(dayAfter(today, everyDays ?? 0) ?? today);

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
    if (typed.every !== "" && everyDays === null) {
      found.every = "daysInvalid";
    }
    const firstDueOn = asksFirst ? dayFromParts(first) : (editing?.firstDueOn ?? today);
    if (firstDueOn === null) {
      found.first = isEmptyDate(first) ? "firstRequired" : "firstInvalid";
    }
    const amount = isOwner ? amountFrom(typed.price) : null;
    const boughtOn = dayFromParts(typed.boughtOn);
    if (amount !== null && (boughtOn === null || boughtOn > today)) {
      // Days written this way compare as texts.
      found.boughtOn = isEmptyDate(typed.boughtOn) ? "dayRequired" : boughtOn === null ? "dayInvalid" : "dayInFuture";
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
    const values = {
      ...{ name: typed.name, species: typed.species === "farm" ? null : typed.species, everyDays, firstDueOn, notes: typed.notes },
      ...(isOwner ? { price: amount === null || boughtOn === null ? { amount: null } : { amount, boughtOn } } : {}),
    };
    const result = opened ? await correctItem(opened.id, { ...values, opened, openedPrice }) : await createItem("equipment", values);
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
            label={t("equipment.form.name")}
            value={typed.name}
            onChangeText={(name) => type({ name }, ["name"])}
            placeholder={t("equipment.form.namePlaceholder")}
            // The first thing this screen asks: the keys are there when it opens.
            autoFocus={!editing}
            autoCapitalize="sentences"
            autoCorrect={false}
            autoComplete="off"
            maxLength={longestUpkeepName}
            returnKeyType="next"
            error={problems.name ? t(`form.errors.${problems.name}`) : undefined}
          />
          <EveryField
            label={t("equipment.form.every")}
            hint={t("equipment.form.everyHint")}
            optional
            of="service"
            value={typed.every}
            onChange={(every) => type({ every }, ["every", "first"])}
            problem={problems.every}
          />
          {asksFirst ? (
            <DateField
              label={t("equipment.form.first")}
              value={first}
              onChange={(day) => type({ first: day }, ["first"])}
              hint={t("equipment.form.firstHint")}
              error={problems.first ? t(`form.errors.${problems.first}`) : undefined}
            />
          ) : null}
        </BroughtIntoView>
        <FieldGroup label={t("species")}>
          <SegmentedControl accessibilityLabel={t("species")} segments={speciesSegments} value={typed.species} onChange={(species) => type({ species }, [])} />
        </FieldGroup>
        {isOwner ? (
          <BroughtIntoView when={problems.boughtOn !== undefined} className="gap-3">
            <CostField label={tFinance("cost.price")} value={typed.price} onChange={(typedPrice) => type({ price: typedPrice }, ["boughtOn"])} />
            {typed.price === "" ? null : (
              <DateField
                label={tFinance("cost.boughtOn")}
                value={typed.boughtOn}
                onChange={(boughtOn) => type({ boughtOn }, ["boughtOn"])}
                error={problems.boughtOn ? tFinance(`entry.errors.${problems.boughtOn}`) : undefined}
              />
            )}
          </BroughtIntoView>
        ) : null}
        <TextField
          label={t("notes")}
          optional
          value={typed.notes}
          onChangeText={(notes) => type({ notes }, [])}
          placeholder={t("equipment.form.notesPlaceholder")}
          maxLength={longestUpkeepNotes}
          multiline
          autoCapitalize="sentences"
        />
        {problems.form ? <Banner tone="danger" icon="alert" text={t(`form.errors.${problems.form}`)} /> : null}
        <View className="pt-1">
          <Button label={t("form.save")} loading={saving} onPress={() => void save()} />
        </View>
      </AboveKeyboard>
      {editing ? <UpkeepEntryEnd entry={editing} records={editing.records.length} onRemoving={onRemoving} onDone={onDone} onRemoved={onRemoved} /> : null}
    </FormScrollView>
  );
}
