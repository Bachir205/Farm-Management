import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { SyncBanner } from "@/features/sync/sync-banner";
import { dayFromParts, dayOf, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { decimalSignOf, formatNearDay, formatNumber, formatSigned } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import {
  AboveKeyboard,
  AppText,
  BackHeader,
  Badge,
  Banner,
  BroughtIntoView,
  Button,
  Card,
  DateField,
  EmptyState,
  FormScrollView,
  Screen,
  TextField,
  type TextFieldInput,
} from "@/lib/ui";

import { QuestionAtEnd } from "./question-at-end";
import type { SheepProfile } from "./sheep-records";
import { titleOf } from "./sheep-words";
import { useSheepProfile } from "./use-flock";
import { useNoteWeight, useSheepWeights, useWeightEntry, useWeightWriter } from "./use-weights";
import { changeBetween, heaviestKg, isFarFrom, kilogramsFrom, weightAsTyped, weightToType, type WeightRecord } from "./weight-records";

// What the form holds while someone types.
type Typed = {
  // As typed, with the comma or the point of the keyboard.
  weight: string;
  day: DateParts;
};

type Problems = {
  weight?: "required" | "invalid" | "tooHeavy";
  day?: "dayRequired" | "dayInvalid" | "dayInFuture" | "dayBeforeBirth" | "dayTaken";
  form?: "changed" | "unknown";
};

type Editing = { id: string; day: string; kilograms: number };

// A weight of an animal: a new one, with the animal's id in the address, or
// one that is corrected, with its own id beside it (`weight`). One large field
// for the kilograms and the day of the weighing, which is today unless another
// is typed. Opened from the profile and from the list of the animal's weights.
export function WeightFormScreen() {
  const { t } = useTranslation("sheep");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/animals");
  const { id, weight } = useLocalSearchParams<{ id?: string | string[]; weight?: string | string[] }>();
  const sheepId = typeof id === "string" && id !== "" ? id : null;
  const weightId = typeof weight === "string" && weight !== "" ? weight : null;
  const { profile } = useSheepProfile(sheepId);
  const { weights } = useSheepWeights(sheepId);
  const entry = useWeightEntry(weightId);
  // The weight is being removed from this screen: it leaves the animal a moment
  // before the screen is left, and is then not "not found".
  const [removing, setRemoving] = useState(false);

  const reading = profile === undefined || weights === undefined || (weightId !== null && entry === undefined);
  // A weight of another animal than the one of the address is not this screen's.
  const noSuchWeight = weightId !== null && (entry == null || entry.sheepId !== sheepId);

  return (
    <Screen>
      <BackHeader
        title={weightId ? t("weights.editTitle") : t("weights.newTitle")}
        subtitle={profile ? titleOf(profile) : undefined}
        backLabel={tCommon("back")}
        onBack={goBack}
      />
      <SyncBanner />
      {reading || (noSuchWeight && removing) ? null : profile === null ? (
        <EmptyState icon="sheep" title={t("gone.title")} text={t("gone.text")}>
          <Button variant="soft" label={t("gone.back")} onPress={() => router.replace("/animals")} />
        </EmptyState>
      ) : noSuchWeight ? (
        <EmptyState icon="scale" title={t("weights.gone.title")} text={t("weights.gone.text")}>
          <Button variant="soft" label={tCommon("back")} onPress={goBack} />
        </EmptyState>
      ) : (
        // The form keeps what is typed: a new reading of the weights does not take its place.
        <WeightForm
          key={weightId ?? "new"}
          profile={profile}
          weights={weights}
          editing={entry ? { id: entry.id, day: entry.day, kilograms: entry.kilograms } : undefined}
          onRemoving={setRemoving}
          onDone={goBack}
        />
      )}
    </Screen>
  );
}

type WeightFormProps = {
  profile: SheepProfile;
  // Every weight of the animal, the latest first.
  weights: WeightRecord[];
  // The weight that is corrected. Without one the form notes a new weight.
  editing?: Editing;
  onRemoving: (removing: boolean) => void;
  onDone: () => void;
};

function WeightForm({ profile, weights, editing, onRemoving, onDone }: WeightFormProps) {
  const { t, i18n } = useTranslation("sheep");
  const { correct, remove } = useWeightWriter();
  const note = useNoteWeight();
  const language = i18n.language;
  // The sign a person of this language types between the kilograms and their tenths.
  const decimalSign = decimalSignOf(language);

  // As this form was opened with it: only what the person changed from here is theirs to write.
  const [opened] = useState(editing);
  const [typed, setTyped] = useState<Typed>(() => ({
    weight: editing ? weightToType(editing.kilograms, decimalSign) : "",
    // Most often a weight is noted at the scale: today is there, to be changed.
    day: partsOfDay(editing ? editing.day : dayOf(new Date())),
  }));
  const [problems, setProblems] = useState<Problems>({});
  const [saving, setSaving] = useState(false);
  // The question about a weight that is far from the nearest one. It is asked once.
  const [asking, setAsking] = useState(false);
  // The day the screen was opened, to write the days of this year without their year.
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  // A second press that comes before the screen has drawn the first one must not save twice.
  const inFlight = useRef(false);
  const weightInput = useRef<TextFieldInput>(null);

  const day = isEmptyDate(typed.day) ? null : dayFromParts(typed.day);
  const kilograms = kilogramsFrom(typed.weight);
  // The other weights of the animal, the latest first: the one of the chosen
  // day if there is one, the weighing before that day, which the change is
  // counted from, and failing that the first one after it. One the server
  // refused does not take its day.
  const others = weights.filter((weight) => weight.id !== editing?.id);
  const sameDay = day ? others.find((weight) => weight.day === day && weight.refused === null) : undefined;
  const before = day ? others.find((weight) => weight.day < day) : others[0];
  const after = day ? others.filter((weight) => weight.day > day).at(-1) : undefined;
  const nearest = before ?? after;

  // A message goes away as soon as the person changes what it was about.
  const type = (change: Partial<Typed>, solved: (keyof Problems)[]) => {
    setTyped((current) => ({ ...current, ...change }));
    setAsking(false);
    setProblems((current) => {
      const left = { ...current };
      for (const problem of [...solved, "form" as const]) {
        delete left[problem];
      }
      return left;
    });
  };

  const save = async (farIsMeant: boolean) => {
    if (inFlight.current) {
      return;
    }
    const found: Problems = {};
    if (typed.weight.trim() === "") {
      found.weight = "required";
    } else if (kilograms === null) {
      found.weight = "invalid";
    } else if (kilograms > heaviestKg) {
      found.weight = "tooHeavy";
    }
    if (isEmptyDate(typed.day)) {
      found.day = "dayRequired";
    } else if (day === null) {
      found.day = "dayInvalid";
    } else if (day > dayOf(new Date())) {
      // Days written this way compare as texts.
      found.day = "dayInFuture";
    } else if (profile.birthDay !== null && day < profile.birthDay) {
      found.day = "dayBeforeBirth";
    } else if (editing && sameDay) {
      found.day = "dayTaken";
    }
    if (kilograms === null || day === null || Object.keys(found).length > 0) {
      // The messages are at the start of the form: the keyboard would keep the screen on the field that has the cursor.
      Keyboard.dismiss();
      setAsking(false);
      setProblems(found);
      return;
    }
    setProblems({});
    if (!farIsMeant && nearest && isFarFrom(kilograms, nearest.kilograms)) {
      // The question takes the place of "Save", under the keyboard if it stayed open.
      Keyboard.dismiss();
      setAsking(true);
      return;
    }

    inFlight.current = true;
    setSaving(true);
    const result = opened ? await correct(opened.id, { day, kilograms, opened }) : await note(profile, { day, kilograms }, sameDay?.kilograms ?? null);
    inFlight.current = false;
    setSaving(false);

    if (!result.ok) {
      setAsking(false);
      if (result.error === "dayBeforeBirth" || result.error === "dayTaken") {
        Keyboard.dismiss();
        setProblems({ day: result.error });
      } else {
        setProblems({ form: result.error === "changed" ? "changed" : "unknown" });
      }
      return;
    }
    onDone();
  };

  const kg = (value: number) => t("weight", { weight: formatNumber(value, language) });
  // Under the field: what the weight typed changes, or the weight to compare it with.
  const weightHint =
    kilograms !== null && before
      ? t("weights.changeSince", {
          change: formatSigned(changeBetween(kilograms, before.kilograms), language),
          date: formatNearDay(before.day, language, today),
        })
      : nearest
        ? t(before ? "weights.previous" : "weights.next", { weight: kg(nearest.kilograms), date: formatNearDay(nearest.day, language, today) })
        : undefined;

  return (
    <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
      <AboveKeyboard className="gap-3">
        {/* What can be wrong: a message that appears under one of them is scrolled into view with both. */}
        <BroughtIntoView className="gap-3">
          <TextField
            ref={weightInput}
            label={t("weights.kilograms")}
            variant="number"
            value={typed.weight}
            onChangeText={(text) => type({ weight: weightAsTyped(text) }, ["weight"])}
            placeholder="0"
            keyboardType="decimal-pad"
            inputMode="decimal"
            // The one thing this screen asks: the number keys are there when it opens.
            autoFocus={!editing}
            autoCorrect={false}
            autoComplete="off"
            returnKeyType="done"
            maxLength={5}
            trailing={
              <AppText variant="heading" color="muted" className="pr-2">
                {t("weights.unit")}
              </AppText>
            }
            hint={weightHint}
            error={problems.weight ? t(`weights.errors.${problems.weight}`, { max: heaviestKg }) : undefined}
          />
          <DateField
            label={t("weights.day")}
            value={typed.day}
            onChange={(newDay) => type({ day: newDay }, ["day"])}
            // A second weight of a day corrects the first: said before it is saved.
            hint={!editing && sameDay ? t("weights.sameDay", { weight: kg(sameDay.kilograms) }) : undefined}
            error={problems.day ? t(`weights.errors.${problems.day}`) : undefined}
          />
        </BroughtIntoView>
        {problems.form ? <Banner tone="danger" icon="alert" text={t(`weights.errors.${problems.form}`)} /> : null}
        {asking && kilograms !== null && nearest ? (
          // The question is taller than the button it takes the place of: it must be in view.
          <BroughtIntoView>
            <Card className="gap-3">
              <View className="flex-row items-center gap-3">
                <Badge tone="warn" icon="alert" />
                <View className="flex-1">
                  <AppText variant="strong">{t("weights.far.question", { weight: kg(kilograms) })}</AppText>
                  <AppText variant="description" color="muted">
                    {t("weights.far.text", { weight: kg(nearest.kilograms), date: formatNearDay(nearest.day, language, today) })}
                  </AppText>
                </View>
              </View>
              <View className="flex-row flex-wrap gap-2.5">
                <Button
                  className="grow"
                  variant="soft"
                  label={t("weights.far.correct")}
                  disabled={saving}
                  onPress={() => {
                    setAsking(false);
                    weightInput.current?.focus();
                  }}
                />
                <Button className="grow" label={t("weights.far.confirm")} loading={saving} onPress={() => void save(true)} />
              </View>
            </Card>
          </BroughtIntoView>
        ) : (
          <View className="pt-1">
            <Button label={t("weights.save")} loading={saving} onPress={() => void save(false)} />
          </View>
        )}
      </AboveKeyboard>
      {editing ? (
        <QuestionAtEnd
          action={t("weights.remove.action")}
          hint={t("weights.remove.hint")}
          question={t("weights.remove.question", { date: formatNearDay(editing.day, language, today) })}
          text={t("weights.remove.text")}
          keep={t("weights.remove.keep")}
          confirm={t("weights.remove.confirm")}
          failed={t("weights.remove.failed")}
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
  );
}
