import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { QuestionAtEnd } from "@/features/sheep/question-at-end";
import { SheepPicker } from "@/features/sheep/sheep-picker";
import type { FlockAnimal } from "@/features/sheep/sheep-records";
import { titleOf } from "@/features/sheep/sheep-words";
import { useFlock } from "@/features/sheep/use-flock";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayFromParts, dayOf, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { formatMoney } from "@/lib/i18n/format";
import { useGoBack } from "@/lib/navigation";
import {
  AboveKeyboard,
  AppText,
  BackHeader,
  Banner,
  BroughtIntoView,
  Button,
  Card,
  DateField,
  EmptyState,
  FieldGroup,
  FormScrollView,
  Row,
  Screen,
  ScreenPage,
  SegmentedControl,
  TextField,
  Thumb,
  type Segment,
  type TextFieldInput,
} from "@/lib/ui";

import { amountFrom, amountToType, CostField } from "./cost-field";
import { categoryOf, entryCategories, longestEntryNotes, type Category, type Entry, type MoneyKind, type SheepName } from "./finance-records";
import { iconOf, useCategoryWords } from "./finance-words";
import { OwnerOnly } from "./owner-only";
import { useEntry, useFinanceWriter } from "./use-finance";

// What an entry is for, as the choice names it: the whole farm, or one species.
type SpeciesChoice = "farm" | "sheep" | "poultry";

// What the form holds while someone types.
type Typed = {
  // Digits.
  amount: string;
  category: Category | null;
  day: DateParts;
  species: SpeciesChoice;
  sheep: SheepName | null;
  notes: string;
};

type Problems = {
  amount?: "amountRequired";
  category?: "categoryRequired";
  day?: "dayRequired" | "dayInvalid" | "dayInFuture";
  form?: "changed" | "unknown";
};

// The categories that have a place of their own in the app, where a cost counts by itself.
const hinted = ["feed", "care", "equipment", "fuel"] as const;

// An expense or an income that the owner types: a new one, with its side in the
// address (`kind`), or one that is corrected, with its id (`id`). How much, what
// it was for, the day, which is today unless another is typed, whom it is for,
// and notes. The animals that are bought and sold have their price on their own
// pages: the form leads there.
export function EntryFormScreen() {
  return (
    <OwnerOnly>
      <EntryPage />
    </OwnerOnly>
  );
}

function EntryPage() {
  const { t } = useTranslation("finance");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/farm/finance");
  const { farm } = useFarm();
  const { id, kind: askedKind, then } = useLocalSearchParams<{ id?: string | string[]; kind?: string | string[]; then?: string | string[] }>();
  const entryId = typeof id === "string" && id !== "" ? id : null;
  const entry = useEntry(entryId);
  const kind: MoneyKind = entry?.kind ?? (askedKind === "income" ? "income" : "expense");
  // The entry is being removed from this screen: it leaves the phone a moment
  // before the screen is left, and is then not "not found".
  const [removing, setRemoving] = useState(false);
  const [picking, setPicking] = useState<"about" | "sold" | "bought" | null>(null);
  const [today] = useState(() => dayOf(new Date()));
  const { animals } = useFlock();
  const [sheep, setSheep] = useState<SheepName | null>(null);

  const reading = entryId !== null && entry === undefined;
  const isGone = entryId !== null && (entry === null || entry?.termsId != null);
  const title = t(kind === "income" ? (entryId ? "entry.editIncome" : "entry.newIncome") : entryId ? "entry.editExpense" : "entry.newExpense");
  // Opened from the quick add sheet, a new entry ends on the page of the money, where it counts.
  const onDone = then === "finance" ? () => router.replace("/farm/finance") : goBack;

  const pick = (animal: FlockAnimal) => {
    setPicking(null);
    if (picking === "about") {
      setSheep({ id: animal.id, tag: animal.tag, name: animal.name });
    } else if (picking === "sold") {
      router.replace({ pathname: "/farm/finance/sold", params: { id: animal.id, kind: "sold" } });
    } else {
      router.replace({ pathname: "/farm/finance/bought", params: { id: animal.id, part: "purchase" } });
    }
  };

  return (
    <Screen>
      {/* Hidden, not removed, while a sheep is picked: what is typed is found again. */}
      <ScreenPage hidden={picking !== null}>
        <BackHeader title={title} subtitle={farm?.name} backLabel={tCommon("back")} onBack={goBack} />
        <SyncBanner />
        {reading || (isGone && removing) ? null : isGone ? (
          <EmptyState icon="wallet" title={t("entry.gone.title")} text={t("entry.gone.text")}>
            <Button variant="soft" label={t("entry.gone.back")} onPress={() => router.dismissTo("/farm/finance")} />
          </EmptyState>
        ) : (
          // The form keeps what is typed: a new reading does not take its place.
          <EntryForm
            key={entryId ?? "new"}
            kind={kind}
            editing={entry ?? undefined}
            picked={sheep}
            onPick={(what) => {
              Keyboard.dismiss();
              setPicking(what);
            }}
            onUnpicked={() => setSheep(null)}
            onRemoving={setRemoving}
            onDone={onDone}
          />
        )}
      </ScreenPage>
      {picking === null ? null : (
        <SheepPicker
          title={t("entry.pickSheep")}
          // Any animal can have cost something, but only one of the flock can be sold.
          animals={animals?.filter((animal) => animal.refused === null && (picking !== "sold" || animal.status === "alive"))}
          today={today}
          autoFocus
          emptyTitle={t("entry.nobody.title")}
          emptyText={t("entry.nobody.text")}
          onPick={pick}
          onClose={() => setPicking(null)}
        />
      )}
    </Screen>
  );
}

type EntryFormProps = {
  kind: MoneyKind;
  // The entry that is corrected. Without one the form enters a new one.
  editing?: Entry;
  // The sheep that was picked in the list, which takes the place of this form meanwhile.
  picked: SheepName | null;
  onPick: (what: "about" | "sold" | "bought") => void;
  onUnpicked: () => void;
  onRemoving: (removing: boolean) => void;
  onDone: () => void;
};

function EntryForm({ kind, editing, picked, onPick, onUnpicked, onRemoving, onDone }: EntryFormProps) {
  const { t, i18n } = useTranslation("finance");
  const { t: tSpecies } = useTranslation("species");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const categoryWords = useCategoryWords();
  const { add, correct, remove } = useFinanceWriter();

  // As this form was opened with it: only what the person changed from here is theirs to write.
  const [opened] = useState(editing);
  const [typed, setTyped] = useState<Omit<Typed, "sheep">>(() => ({
    amount: amountToType(editing?.amount),
    category: editing ? categoryOf(kind, editing.category) : null,
    // Most often it is noted the day it happens: today is there, to be changed.
    day: partsOfDay(editing ? editing.day : dayOf(new Date())),
    species: editing?.species ?? "farm",
    notes: editing?.notes ?? "",
  }));
  // The sheep of the entry, until it is taken off or another one is picked.
  const [keepsSheep, setKeepsSheep] = useState(true);
  const [problems, setProblems] = useState<Problems>({});
  // Which button is at work. The other one waits.
  const [saving, setSaving] = useState<"one" | "another" | null>(null);
  // What "Save and add another" has just saved, said under the header.
  const [saved, setSaved] = useState<{ words: string; times: number } | null>(null);
  // A second press that comes before the screen has drawn the first one must not save twice.
  const inFlight = useRef(false);
  const amountInput = useRef<TextFieldInput>(null);

  // After "Save and add another" the cursor goes back to the amount, once the
  // emptied form is drawn: the next one is typed without another press.
  const savedTimes = saved?.times ?? 0;
  useEffect(() => {
    if (savedTimes > 0) {
      amountInput.current?.focus();
    }
  }, [savedTimes]);

  const sheepId = picked?.id ?? (keepsSheep ? (editing?.sheepId ?? null) : null);
  const sheep = picked ?? (keepsSheep ? (editing?.sheep ?? null) : null);
  const categories: Segment<Category | "none">[] = (editing ? entryCategories[kind] : (["animals", ...entryCategories[kind]] as const)).map((category) => ({
    value: category,
    label: categoryWords(kind, category),
    icon: iconOf(category),
  }));
  const speciesSegments: Segment<SpeciesChoice>[] = [
    { value: "farm", label: t("entry.wholeFarm") },
    { value: "sheep", label: tSpecies("sheep"), icon: "sheep" },
    { value: "poultry", label: tSpecies("poultry"), icon: "egg", caption: tCommon("soon"), disabled: true },
  ];
  const hint = kind === "expense" ? hinted.find((category) => category === typed.category) : undefined;
  // The price of an animal has its own place.
  const isPrice = typed.category === "animals";

  // A message goes away as soon as the person changes what it was about.
  const type = (change: Partial<Omit<Typed, "sheep">>, solved: (keyof Problems)[]) => {
    setTyped((current) => ({ ...current, ...change }));
    setProblems((current) => {
      const left = { ...current };
      for (const problem of [...solved, "form" as const]) {
        delete left[problem];
      }
      return left;
    });
  };

  const save = async (andAnother: boolean) => {
    if (inFlight.current) {
      return;
    }
    const found: Problems = {};
    const amount = amountFrom(typed.amount);
    if (!amount) {
      found.amount = "amountRequired";
    }
    if (typed.category === null) {
      found.category = "categoryRequired";
    }
    const day = isEmptyDate(typed.day) ? null : dayFromParts(typed.day);
    if (day === null) {
      found.day = isEmptyDate(typed.day) ? "dayRequired" : "dayInvalid";
    } else if (day > dayOf(new Date())) {
      // Days written this way compare as texts.
      found.day = "dayInFuture";
    }
    if (!amount || typed.category === null || day === null || Object.keys(found).length > 0) {
      // The messages are at the start of the form: the keyboard would keep the screen on the field that has the cursor.
      Keyboard.dismiss();
      setProblems(found);
      return;
    }
    setProblems({});

    inFlight.current = true;
    setSaving(andAnother ? "another" : "one");
    const values = {
      amount,
      // A category that only a later version of the app knows stays as long as nobody chooses another one.
      category: opened && categoryOf(kind, opened.category) === typed.category ? opened.category : typed.category,
      day,
      species: typed.species === "farm" ? null : typed.species,
      sheepId: typed.species === "sheep" ? sheepId : null,
      notes: typed.notes,
    };
    const result = opened ? await correct(opened.id, { ...values, opened }) : await add(kind, values);
    inFlight.current = false;
    setSaving(null);

    if (!result.ok) {
      setProblems({ form: result.error === "changed" ? "changed" : "unknown" });
      return;
    }
    if (andAnother) {
      // The day stays: the entries of a day are often typed together.
      setSaved((before) => ({
        words: `${categoryWords(kind, values.category as Category)} ${formatMoney(amount, i18n.language)}`,
        times: (before?.times ?? 0) + 1,
      }));
      setTyped((current) => ({ ...current, amount: "", category: null, notes: "" }));
      return;
    }
    onDone();
  };

  return (
    <>
      {saved === null ? null : (
        // Under the header, outside the scrolling: it is in view wherever the form is.
        <View className="px-5 py-1.5">
          <Banner tone="neutral" icon="check-circle" text={t("entry.saved", { what: saved.words })} />
        </View>
      )}
      <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
        <AboveKeyboard className="gap-3">
          {/* The fields that can be wrong: a message that appears under one of them is scrolled into view with them. */}
          <BroughtIntoView when={Object.keys(problems).length > 0} className="gap-3">
            {isPrice ? null : (
              <CostField
                ref={amountInput}
                label={t("entry.amount")}
                optional={false}
                variant="number"
                value={typed.amount}
                onChange={(amount) => type({ amount }, ["amount"])}
                placeholder="0"
                hint=""
                // The one number this screen asks: the number keys are there when it opens.
                autoFocus={!editing}
                trailing={
                  <AppText variant="heading" color="muted" className="pr-2">
                    FCFA
                  </AppText>
                }
                error={problems.amount ? t(`entry.errors.${problems.amount}`) : undefined}
              />
            )}
            <FieldGroup
              label={t(kind === "income" ? "entry.incomeFrom" : "entry.expenseFor")}
              error={problems.category ? t(`entry.errors.${problems.category}`) : undefined}>
              <SegmentedControl
                twoColumns
                accessibilityLabel={t(kind === "income" ? "entry.incomeFrom" : "entry.expenseFor")}
                segments={categories}
                value={typed.category ?? "none"}
                onChange={(category) => {
                  if (category !== "none") {
                    type({ category }, ["category"]);
                  }
                }}
              />
            </FieldGroup>
            {hint ? (
              <AppText variant="description" color="muted">
                {t(`entry.hints.${hint}`)}
              </AppText>
            ) : null}
            {isPrice ? null : (
              <DateField
                label={t("entry.day")}
                value={typed.day}
                onChange={(day) => type({ day }, ["day"])}
                error={problems.day ? t(`entry.errors.${problems.day}`) : undefined}
              />
            )}
          </BroughtIntoView>
          {isPrice ? (
            <Card className="gap-3" testID="entry-price">
              <AppText variant="body">{t(kind === "income" ? "entry.soldText" : "entry.boughtText")}</AppText>
              {kind === "income" ? (
                <Button icon="sheep" label={t("entry.soldButton")} onPress={() => onPick("sold")} />
              ) : (
                <View className="gap-2.5">
                  <Button
                    icon="plus"
                    label={t("entry.boughtNew")}
                    onPress={() => router.replace({ pathname: "/animals/sheep/new", params: { part: "purchase" } }, { withAnchor: true })}
                  />
                  <Button variant="soft" icon="sheep" label={t("entry.boughtPick")} onPress={() => onPick("bought")} />
                </View>
              )}
            </Card>
          ) : (
            <>
              <FieldGroup label={t("entry.about")}>
                <SegmentedControl
                  accessibilityLabel={t("entry.about")}
                  segments={speciesSegments}
                  value={typed.species}
                  onChange={(species) => type({ species }, [])}
                />
              </FieldGroup>
              {typed.species !== "sheep" ? null : sheepId === null ? (
                <Button variant="soft" size="small" icon="sheep" label={t("entry.oneSheep")} onPress={() => onPick("about")} />
              ) : (
                <View className="gap-1">
                  <Row
                    leading={<Thumb icon="sheep" />}
                    title={sheep ? titleOf(sheep) : t("entry.sheepGone")}
                    description={t("entry.oneSheep")}
                    onPress={() => onPick("about")}
                  />
                  <Button
                    variant="ghost"
                    size="small"
                    icon="x"
                    label={t("entry.allSheep")}
                    onPress={() => {
                      setKeepsSheep(false);
                      onUnpicked();
                    }}
                  />
                </View>
              )}
              <TextField
                label={t("entry.notes")}
                optional
                value={typed.notes}
                onChangeText={(notes) => type({ notes }, [])}
                placeholder={t("entry.notesPlaceholder")}
                maxLength={longestEntryNotes}
                multiline
                autoCapitalize="sentences"
              />
              {problems.form ? <Banner tone="danger" icon="alert" text={t(`entry.errors.${problems.form}`)} /> : null}
              <View className="gap-1 pt-1">
                <Button label={t("entry.save")} loading={saving === "one"} disabled={saving === "another"} onPress={() => void save(false)} />
                {editing ? null : (
                  <Button
                    variant="ghost"
                    label={t("entry.saveAndAdd")}
                    loading={saving === "another"}
                    disabled={saving === "one"}
                    onPress={() => void save(true)}
                  />
                )}
              </View>
            </>
          )}
        </AboveKeyboard>
        {editing ? (
          <QuestionAtEnd
            action={t("entry.remove.action")}
            hint={t("entry.remove.hint")}
            question={t("entry.remove.question", { amount: formatMoney(editing.amount, i18n.language) })}
            text={t("entry.remove.text")}
            keep={t("entry.remove.keep")}
            confirm={t("entry.remove.confirm")}
            failed={t("entry.remove.failed")}
            icon="alert"
            onConfirm={async () => {
              onRemoving(true);
              if ((await remove(editing.id)).ok) {
                onDone();
                return true;
              }
              onRemoving(false);
              return false;
            }}
          />
        ) : null}
      </FormScrollView>
    </>
  );
}
