import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { countFrom, largestQuantity, quantityAsTyped, quantityFrom, quantityToType } from "@/features/farm/feed/feed-quantities";
import { longestUnit } from "@/features/farm/feed/feed-records";
import { amountFrom, CostField } from "@/features/farm/finance/cost-field";
import { useAlert, useSayAlert } from "@/features/notifications/use-alert";
import { decimalSignOf, formatNumber } from "@/lib/i18n/format";
import { AboveKeyboard, AppText, Banner, BroughtIntoView, Button, Card, FormScrollView, SwitchRow, TextField } from "@/lib/ui";

import { UpkeepEntryEnd, type EntryFormProps } from "./upkeep-entry-end";
import { longestUpkeepName, longestUpkeepNotes } from "./upkeep-records";
import { useUpkeepWriter } from "./use-upkeep";

// What the form holds while someone types.
type Typed = {
  name: string;
  unit: string;
  // Two quantities as typed, with the comma or the point of the keyboard: what
  // there is as the supply is entered, and what is left when it is time to buy.
  opening: string;
  low: string;
  // What it cost, in digits, on the owner's phone.
  cost: string;
  isEssential: boolean;
  notes: string;
};

type QuantityProblem = "quantityInvalid" | "quantityTooLarge";
type Problems = {
  name?: "nameRequired";
  unit?: "unitRequired";
  opening?: QuantityProblem | "quantityForCost";
  low?: QuantityProblem;
  form?: "changed" | "unknown";
};

// The units most farms count these in, offered under the field: a press fills it in.
const usualUnits = ["litres", "cans", "kilos"] as const;

// What is wrong with a quantity that may be left out. What is counted can be nothing.
function problemOf(typed: string, read = quantityFrom): QuantityProblem | undefined {
  if (typed.trim() === "") {
    return undefined;
  }
  const quantity = read(typed);
  return quantity === null ? "quantityInvalid" : quantity > largestQuantity ? "quantityTooLarge" : undefined;
}

// Fuel, oil, or anything else that the farm buys and uses up: its name, how it
// is counted, what is left of it when the app reminds to buy, and notes. A new
// one can start with what there is of it, which was counted today, or bought
// when the owner says what it cost.
export function SupplyForm({ today, editing, onRemoving, onDone, onRemoved }: EntryFormProps) {
  const { t, i18n } = useTranslation("upkeep");
  const { t: tFinance } = useTranslation("finance");
  const { t: tNotifications } = useTranslation("notifications");
  const { farm } = useFarm();
  const { createItem, correctItem } = useUpkeepWriter();
  const language = i18n.language;

  // As this form was opened with it: only what the person changed from here is theirs to write.
  const [opened] = useState(editing);
  const [typed, setTyped] = useState<Typed>(() => ({
    name: editing?.name ?? "",
    unit: editing?.unit ?? "",
    opening: "",
    cost: "",
    low: editing?.lowStock == null ? "" : quantityToType(editing.lowStock, decimalSignOf(language)),
    isEssential: editing?.isEssential ?? false,
    notes: editing?.notes ?? "",
  }));
  const [problems, setProblems] = useState<Problems>({});
  const [saving, setSaving] = useState(false);
  // A second press that comes before the screen has drawn the first one must not save twice.
  const inFlight = useRef(false);

  // Said of a supply that is out already, it asks for the alert at once. Of the others it only
  // says what is to happen once somebody records that nothing is left.
  const isOut = opened?.stock != null && opened.stock <= 0 && !opened.neverStocked && opened.stoppedOn === null;
  const alert = useAlert(typed.isEssential && isOut && !opened.isEssential);
  const sayAlert = useSayAlert();

  // What there is as the supply is entered can have been paid for: the owner says how much, and of how much of it.
  const asksCost = farm?.role === "owner" && !editing;
  const hasCost = asksCost && typed.cost !== "";
  const opening = countFrom(typed.opening);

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
    const openingProblem = hasCost && !opening ? "quantityForCost" : problemOf(typed.opening, countFrom);
    const found: Problems = {
      ...(typed.name.trim() === "" ? { name: "nameRequired" } : {}),
      ...(typed.unit.trim() === "" ? { unit: "unitRequired" } : {}),
      ...(openingProblem ? { opening: openingProblem } : {}),
      ...(problemOf(typed.low) ? { low: problemOf(typed.low) } : {}),
    };
    if (Object.keys(found).length > 0) {
      // The messages are at the start of the form: the keyboard would keep the screen on the field that has the cursor.
      Keyboard.dismiss();
      setProblems(found);
      return;
    }
    setProblems({});

    inFlight.current = true;
    setSaving(true);
    const values = {
      name: typed.name,
      species: editing?.species ?? null,
      everyDays: null,
      firstDueOn: editing?.firstDueOn ?? today,
      unit: typed.unit,
      lowStock: quantityFrom(typed.low),
      isEssential: typed.isEssential,
      notes: typed.notes,
    };
    const inStock = opening === null ? null : { quantity: opening, ...(hasCost ? { cost: { amount: amountFrom(typed.cost) } } : {}) };
    const result = opened
      ? await correctItem(opened.id, { ...values, opened: { ...opened, isEssential: opened.isEssential ?? false } })
      : await createItem("supply", { ...values, inStock });
    inFlight.current = false;
    setSaving(false);

    if (!result.ok) {
      setProblems({ form: result.error === "changed" ? "changed" : "unknown" });
      return;
    }
    if (opened) {
      void sayAlert(alert.state, "upkeep_items", opened.id);
    }
    onDone();
  };

  const quantityField = (name: "opening" | "low", label: string, hint: string) => {
    const problem = problems[name];
    return (
      <TextField
        label={label}
        optional
        value={typed[name]}
        onChangeText={(text) => type({ [name]: quantityAsTyped(text) }, [name])}
        keyboardType="decimal-pad"
        inputMode="decimal"
        autoCorrect={false}
        autoComplete="off"
        returnKeyType="done"
        maxLength={9}
        trailing={
          <AppText variant="field" color="muted" className="max-w-[45%] pr-2" numberOfLines={1}>
            {typed.unit.trim()}
          </AppText>
        }
        hint={hint}
        error={problem ? t(`form.errors.${problem}`, { max: formatNumber(largestQuantity, language, 2) }) : undefined}
      />
    );
  };

  return (
    <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
      <AboveKeyboard className="gap-3">
        {/* The fields that can be wrong: a message that appears under one of them is scrolled into view with them. */}
        <BroughtIntoView className="gap-3">
          <TextField
            label={t("supply.form.name")}
            value={typed.name}
            onChangeText={(name) => type({ name }, ["name"])}
            placeholder={t("supply.form.namePlaceholder")}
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
              label={t("supply.form.unit")}
              value={typed.unit}
              onChangeText={(unit) => type({ unit }, ["unit"])}
              placeholder={t("supply.form.unitPlaceholder")}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              maxLength={longestUnit}
              returnKeyType="next"
              hint={t("supply.form.unitHint")}
              error={problems.unit ? t(`form.errors.${problems.unit}`) : undefined}
            />
            <View className="flex-row flex-wrap gap-2">
              {usualUnits.map((unit) => (
                <Button
                  key={unit}
                  variant="soft"
                  size="small"
                  label={t(`supply.form.units.${unit}`)}
                  onPress={() => type({ unit: t(`supply.form.units.${unit}`) }, ["unit"])}
                />
              ))}
            </View>
          </View>
          {editing ? null : quantityField("opening", t("supply.form.opening"), t(hasCost ? "supply.form.openingBought" : "supply.form.openingHint"))}
          {asksCost ? <CostField label={tFinance("cost.opening")} value={typed.cost} onChange={(cost) => type({ cost }, ["opening"])} /> : null}
          {quantityField("low", t("supply.form.low"), t("supply.form.lowHint"))}
        </BroughtIntoView>
        <Card padding="tight">
          <SwitchRow
            title={t("supply.form.essential")}
            description={alert.state === "off" ? tNotifications(typed.isEssential ? "alert.shortage" : "alert.noShortage") : alert.text}
            value={typed.isEssential}
            onChange={(isEssential) => type({ isEssential }, [])}
          />
        </Card>
        <TextField
          label={t("notes")}
          optional
          value={typed.notes}
          onChangeText={(notes) => type({ notes }, [])}
          placeholder={t("supply.form.notesPlaceholder")}
          maxLength={longestUpkeepNotes}
          multiline
          autoCapitalize="sentences"
        />
        {problems.form ? <Banner tone="danger" icon="alert" text={t(`form.errors.${problems.form}`)} /> : null}
        <View className="pt-1">
          <Button label={alert.saveLabel(t("form.save"))} loading={saving} onPress={() => void save()} />
        </View>
      </AboveKeyboard>
      {editing ? <UpkeepEntryEnd entry={editing} records={editing.records.length} onRemoving={onRemoving} onDone={onDone} onRemoved={onRemoved} /> : null}
    </FormScrollView>
  );
}
