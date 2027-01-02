import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { SyncBanner } from "@/features/sync/sync-banner";
import { dayFromParts, dayOf, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { newId } from "@/lib/db/new-id";
import { formatCalendarDay, formatNearDay, formatNumber } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import {
  AboveKeyboard,
  AppText,
  BackHeader,
  Banner,
  BroughtIntoView,
  Button,
  Card,
  DateField,
  FieldGroup,
  FormScrollView,
  IconButton,
  Row,
  Screen,
  ScreenPage,
  SegmentedControl,
  TextField,
  Thumb,
  type Segment,
} from "@/lib/ui";

import { estimatedMatingDay, longestBreedingNotes, mostStillborn, openMatingOf, type LambProblem, type Mating, type MatingAnimal } from "./breeding-records";
import { SheepPicker } from "./sheep-picker";
import { longestSheepText, longestTag, type FlockAnimal, type SheepSex } from "./sheep-records";
import { titleOf } from "./sheep-words";
import { useBreedingWriter, useMatings } from "./use-breeding";
import { useFlock } from "./use-flock";
import { kilogramsFrom, weightAsTyped } from "./weight-records";

type LambTyped = {
  key: string;
  tag: string;
  sex: SheepSex | null;
  name: string;
  // As typed, with the comma or the point of the keyboard.
  weight: string;
};

type Typed = {
  ewe: MatingAnimal | null;
  // The mating she carried from when she was chosen. It stays the one of this
  // form when another phone records its birth meanwhile: the lambs would
  // otherwise be entered a second time, as those of no mating.
  matingId: string | null;
  ram: MatingAnimal | null;
  lambedOn: DateParts;
  stillborn: string;
  lambs: LambTyped[];
  notes: string;
};

type LambProblems = { tag?: "tagRequired" | "tagTaken" | "tagTwice"; sex?: "sexRequired"; weight?: "weightInvalid" };
type Problems = {
  ewe?: "eweRequired" | "notAEwe";
  ram?: "notARam";
  lambedOn?: "dayRequired" | "dayInvalid" | "dayInFuture" | "dayBeforeMating" | "eweUnborn" | "ramUnborn";
  // The birth of the ewe, or of the ram, that leaves no time for this lambing.
  born?: string;
  stillborn?: "stillbornInvalid";
  lambs?: "nothingBorn";
  form?: "alreadyLambed" | "unknown";
};

const asMatingAnimal = (animal: Pick<FlockAnimal, "id" | "tag" | "name">): MatingAnimal => ({ id: animal.id, tag: animal.tag, name: animal.name });
const newLamb = (): LambTyped => ({ key: newId(), tag: "", sex: null, name: "", weight: "" });

// A birth: the ewe, with the mating she carries from when one was recorded,
// the day, the lambs born dead, and the lambs born alive, each entered as an
// animal of the flock with its tag number, its sex, a name and its weight at
// birth. Opened from the herd view, from a ewe's profile (`ewe` and `mating`
// in the address) and from the quick add sheet.
export function BirthFormScreen() {
  const { t } = useTranslation("sheep");
  const { t: tCommon } = useTranslation("common");
  const goBack = useGoBack("/animals");
  const { ewe, mating } = useLocalSearchParams<{ ewe?: string | string[]; mating?: string | string[] }>();
  const presetEweId = typeof ewe === "string" && ewe !== "" ? ewe : null;
  const presetMatingId = typeof mating === "string" && mating !== "" ? mating : null;
  const { animals } = useFlock();
  const { matings } = useMatings();

  return (
    <Screen>
      {animals === undefined || matings === undefined ? (
        <BackHeader title={t("breeding.birthForm.title")} backLabel={tCommon("back")} onBack={goBack} />
      ) : (
        <BirthForm
          animals={animals}
          matings={matings}
          presetEwe={animals.find((animal) => animal.id === presetEweId) ?? null}
          presetMatingId={presetMatingId}
          onDone={goBack}
          onBack={goBack}
        />
      )}
    </Screen>
  );
}

type BirthFormProps = {
  animals: readonly FlockAnimal[];
  matings: readonly Mating[];
  presetEwe: FlockAnimal | null;
  presetMatingId: string | null;
  onDone: () => void;
  onBack: () => void;
};

function BirthForm({ animals, matings, presetEwe, presetMatingId, onDone, onBack }: BirthFormProps) {
  const { t, i18n } = useTranslation("sheep");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const { birth } = useBreedingWriter();
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));

  const [typed, setTyped] = useState<Typed>(() => ({
    ewe: presetEwe ? asMatingAnimal(presetEwe) : null,
    matingId: presetMatingId ?? (presetEwe ? (openMatingOf(matings, presetEwe.id)?.id ?? null) : null),
    ram: null,
    lambedOn: partsOfDay(dayOf(new Date())),
    stillborn: "0",
    lambs: [newLamb()],
    notes: "",
  }));
  const [problems, setProblems] = useState<Problems>({});
  const [lambProblems, setLambProblems] = useState<Record<string, LambProblems>>({});
  const [saving, setSaving] = useState(false);
  const [picking, setPicking] = useState<"ewe" | "ram" | null>(null);
  const inFlight = useRef(false);

  const living = animals.filter((animal) => animal.status === "alive" && animal.refused === null);
  const ewes = living.filter((animal) => animal.sex === "female");
  const rams = living.filter((animal) => animal.sex === "male");
  // The mating the ewe lambs from: the one she was chosen with, else the one the phone knows by now.
  const mating = typed.ewe ? (matings.find((one) => one.id === typed.matingId && one.ewe.id === typed.ewe?.id) ?? openMatingOf(matings, typed.ewe.id)) : null;
  const lambedDay = isEmptyDate(typed.lambedOn) ? null : dayFromParts(typed.lambedOn);
  const sexSegments: Segment<SheepSex | "none">[] = [
    { value: "female", label: t("stages.ewe"), icon: "female" },
    { value: "male", label: t("stages.ram"), icon: "male" },
  ];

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
  const typeLamb = (key: string, change: Partial<LambTyped>, solved: (keyof LambProblems)[]) => {
    setTyped((current) => ({ ...current, lambs: current.lambs.map((lamb) => (lamb.key === key ? { ...lamb, ...change } : lamb)) }));
    setLambProblems((current) => {
      const left = { ...current[key] };
      for (const problem of solved) {
        delete left[problem];
      }
      return { ...current, [key]: left };
    });
    setProblems((current) => {
      const { lambs: _lambs, form: _form, ...left } = current;
      return left;
    });
  };
  const addLamb = () => setTyped((current) => ({ ...current, lambs: [...current.lambs, newLamb()] }));
  const removeLamb = (key: string) => setTyped((current) => ({ ...current, lambs: current.lambs.filter((lamb) => lamb.key !== key) }));

  const save = async () => {
    if (inFlight.current) {
      return;
    }
    const found: Problems = {};
    const foundLambs: Record<string, LambProblems> = {};
    if (!typed.ewe) {
      found.ewe = "eweRequired";
    }
    const lambedOn = isEmptyDate(typed.lambedOn) ? null : dayFromParts(typed.lambedOn);
    if (isEmptyDate(typed.lambedOn)) {
      found.lambedOn = "dayRequired";
    } else if (lambedOn === null) {
      found.lambedOn = "dayInvalid";
    } else if (lambedOn > dayOf(new Date())) {
      found.lambedOn = "dayInFuture";
    } else if (mating && lambedOn < mating.matedOn) {
      found.lambedOn = "dayBeforeMating";
    }
    const stillborn = typed.stillborn.trim() === "" ? 0 : Number(typed.stillborn);
    if (!Number.isInteger(stillborn) || stillborn < 0 || stillborn > mostStillborn) {
      found.stillborn = "stillbornInvalid";
    }
    const tags = new Map<string, number>();
    for (const lamb of typed.lambs) {
      const tag = lamb.tag.trim().toLowerCase();
      tags.set(tag, (tags.get(tag) ?? 0) + 1);
    }
    for (const lamb of typed.lambs) {
      const problem: LambProblems = {};
      const tag = lamb.tag.trim();
      if (tag === "") {
        problem.tag = "tagRequired";
      } else if ((tags.get(tag.toLowerCase()) ?? 0) > 1) {
        problem.tag = "tagTwice";
      } else if (animals.some((animal) => animal.tag.toLowerCase() === tag.toLowerCase())) {
        problem.tag = "tagTaken";
      }
      if (lamb.sex === null) {
        problem.sex = "sexRequired";
      }
      if (lamb.weight.trim() !== "" && kilogramsFrom(lamb.weight) === null) {
        problem.weight = "weightInvalid";
      }
      if (Object.keys(problem).length > 0) {
        foundLambs[lamb.key] = problem;
      }
    }
    if (typed.lambs.length === 0 && stillborn === 0) {
      found.lambs = "nothingBorn";
    }
    if (!typed.ewe || lambedOn === null || Object.keys(found).length > 0 || Object.keys(foundLambs).length > 0) {
      Keyboard.dismiss();
      setProblems(found);
      setLambProblems(foundLambs);
      return;
    }
    setProblems({});
    setLambProblems({});
    inFlight.current = true;
    setSaving(true);
    const result = await birth({
      eweId: typed.ewe.id,
      matingId: mating?.id ?? null,
      ramId: mating ? mating.ramId : (typed.ram?.id ?? null),
      lambedOn,
      stillborn,
      notes: typed.notes.trim() === "" ? null : typed.notes.trim(),
      lambs: typed.lambs.map((lamb) => {
        const kilograms = kilogramsFrom(lamb.weight);
        return {
          id: newId(),
          tag: lamb.tag.trim(),
          sex: lamb.sex ?? "female",
          name: lamb.name.trim() === "" ? null : lamb.name.trim(),
          weight: kilograms === null ? null : { id: newId(), kilograms },
        };
      }),
    });
    inFlight.current = false;
    setSaving(false);
    if (!result.ok) {
      Keyboard.dismiss();
      if (result.error === "lamb") {
        const lamb = typed.lambs.find((candidate) => candidate.tag.trim() === result.tag);
        const reason: LambProblem = result.reason;
        if (lamb && reason === "tagTaken") {
          setLambProblems({ [lamb.key]: { tag: "tagTaken" } });
        } else {
          setProblems({ form: "unknown" });
        }
      } else if (result.error === "notAEwe") {
        setProblems({ ewe: "notAEwe" });
      } else if (result.error === "notARam") {
        setProblems({ ram: "notARam" });
      } else if (result.error === "eweUnborn" || result.error === "ramUnborn") {
        setProblems({ lambedOn: result.error, born: result.born });
      } else if (result.error === "nothingBorn") {
        setProblems({ lambs: "nothingBorn" });
      } else {
        setProblems({ form: result.error === "alreadyLambed" ? "alreadyLambed" : "unknown" });
      }
      return;
    }
    // The lambs are in the flock: the list shows them.
    if (presetEwe) {
      onDone();
    } else {
      router.replace("/animals");
    }
  };

  return (
    <>
      <ScreenPage hidden={picking !== null}>
        <BackHeader title={t("breeding.birthForm.title")} subtitle={typed.ewe ? titleOf(typed.ewe) : undefined} backLabel={tCommon("back")} onBack={onBack} />
        <SyncBanner />
        <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
          <AboveKeyboard className="gap-3">
            <BroughtIntoView className="gap-3">
              <FieldGroup
                label={t("breeding.birthForm.ewe")}
                hint={
                  mating
                    ? t("breeding.birthForm.fromMating", {
                        date: formatNearDay(mating.matedOn, i18n.language, today),
                        expected: formatNearDay(mating.expectedOn, i18n.language, today),
                      })
                    : undefined
                }
                error={problems.ewe ? t(`breeding.birthForm.errors.${problems.ewe}`) : undefined}>
                {typed.ewe ? (
                  <Row
                    compact
                    leading={<Thumb icon="sheep" />}
                    title={titleOf(typed.ewe)}
                    trailing={
                      presetEwe ? undefined : (
                        <IconButton
                          icon="x"
                          accessibilityLabel={t("breeding.form.clear")}
                          onPress={() => type({ ewe: null, matingId: null, ram: null }, ["ewe", "lambedOn"])}
                        />
                      )
                    }
                  />
                ) : (
                  <Button variant="soft" size="small" icon="search" label={t("breeding.form.pickEwe")} onPress={() => setPicking("ewe")} />
                )}
              </FieldGroup>
              {/* Without a recorded mating the ram is asked here: the lambs name him as their sire. */}
              {typed.ewe && !mating ? (
                <FieldGroup label={t("breeding.birthForm.ram")} optional error={problems.ram ? t(`breeding.birthForm.errors.${problems.ram}`) : undefined}>
                  {typed.ram ? (
                    <Row
                      compact
                      leading={<Thumb icon="sheep" />}
                      title={titleOf(typed.ram)}
                      trailing={<IconButton icon="x" accessibilityLabel={t("breeding.form.clear")} onPress={() => type({ ram: null }, ["ram", "lambedOn"])} />}
                    />
                  ) : (
                    <Button variant="soft" size="small" icon="search" label={t("breeding.form.pickRam")} onPress={() => setPicking("ram")} />
                  )}
                </FieldGroup>
              ) : null}
              <DateField
                label={t("breeding.birthForm.lambedOn")}
                value={typed.lambedOn}
                onChange={(lambedOn) => type({ lambedOn }, ["lambedOn"])}
                error={
                  problems.lambedOn
                    ? t(`breeding.birthForm.errors.${problems.lambedOn}`, { date: problems.born ? formatCalendarDay(problems.born, i18n.language) : "" })
                    : undefined
                }
              />
              {/* A mating is written with the birth then. Its day is worked out, and said before anything is saved. */}
              {typed.ewe && !mating ? (
                <Banner
                  tone="neutral"
                  icon="calendar"
                  title={t("breeding.birthForm.estimated.title")}
                  text={
                    lambedDay
                      ? t("breeding.birthForm.estimated.text", { date: formatNearDay(estimatedMatingDay(lambedDay), i18n.language, today) })
                      : t("breeding.birthForm.estimated.noDay")
                  }
                />
              ) : null}
              <TextField
                label={t("breeding.birthForm.stillborn")}
                value={typed.stillborn}
                onChangeText={(stillborn) => type({ stillborn: stillborn.replace(/\D/g, "").slice(0, 2) }, ["stillborn", "lambs"])}
                keyboardType="number-pad"
                inputMode="numeric"
                autoCorrect={false}
                autoComplete="off"
                returnKeyType="done"
                maxLength={2}
                hint={t("breeding.birthForm.stillbornHint")}
                error={problems.stillborn ? t(`breeding.birthForm.errors.${problems.stillborn}`, { max: mostStillborn }) : undefined}
              />
            </BroughtIntoView>
            <FieldGroup label={t("breeding.birthForm.lambs")} error={problems.lambs ? t(`breeding.birthForm.errors.${problems.lambs}`) : undefined}>
              <View className="gap-3">
                {typed.lambs.map((lamb, index) => {
                  const problem = lambProblems[lamb.key];
                  return (
                    <Card key={lamb.key} className="gap-3" testID="lamb-card">
                      <View className="flex-row items-center justify-between">
                        <AppText variant="strong">{t("breeding.birthForm.lamb", { number: index + 1 })}</AppText>
                        <IconButton icon="x" accessibilityLabel={t("breeding.birthForm.removeLamb")} onPress={() => removeLamb(lamb.key)} />
                      </View>
                      <BroughtIntoView className="gap-3">
                        <TextField
                          label={t("breeding.birthForm.tag")}
                          value={lamb.tag}
                          onChangeText={(tag) => typeLamb(lamb.key, { tag }, ["tag"])}
                          placeholder={t("breeding.birthForm.tagPlaceholder")}
                          autoCapitalize="characters"
                          autoCorrect={false}
                          autoComplete="off"
                          maxLength={longestTag}
                          returnKeyType="next"
                          error={problem?.tag ? t(`breeding.birthForm.errors.${problem.tag}`) : undefined}
                        />
                        <FieldGroup label={t("breeding.birthForm.sex")} error={problem?.sex ? t(`breeding.birthForm.errors.${problem.sex}`) : undefined}>
                          <SegmentedControl
                            accessibilityLabel={t("breeding.birthForm.sex")}
                            segments={sexSegments}
                            value={lamb.sex ?? "none"}
                            onChange={(sex) => {
                              if (sex !== "none") {
                                typeLamb(lamb.key, { sex }, ["sex"]);
                              }
                            }}
                          />
                        </FieldGroup>
                      </BroughtIntoView>
                      <TextField
                        label={t("breeding.birthForm.name")}
                        optional
                        value={lamb.name}
                        onChangeText={(name) => typeLamb(lamb.key, { name }, [])}
                        autoCapitalize="words"
                        autoCorrect={false}
                        autoComplete="off"
                        maxLength={longestSheepText}
                        returnKeyType="next"
                      />
                      <TextField
                        label={t("breeding.birthForm.weight")}
                        optional
                        value={lamb.weight}
                        onChangeText={(weight) => typeLamb(lamb.key, { weight: weightAsTyped(weight) }, ["weight"])}
                        placeholder={formatNumber(3.5, i18n.language)}
                        keyboardType="decimal-pad"
                        inputMode="decimal"
                        autoCorrect={false}
                        autoComplete="off"
                        returnKeyType="done"
                        maxLength={5}
                        trailing={
                          <AppText variant="field" color="muted" className="pr-2">
                            {t("weights.unit")}
                          </AppText>
                        }
                        error={problem?.weight ? t(`breeding.birthForm.errors.${problem.weight}`) : undefined}
                      />
                    </Card>
                  );
                })}
                <Button variant="soft" size="small" icon="plus" label={t("breeding.birthForm.addLamb")} onPress={addLamb} />
              </View>
            </FieldGroup>
            <TextField
              label={t("breeding.form.notes")}
              optional
              value={typed.notes}
              onChangeText={(notes) => type({ notes }, [])}
              placeholder={t("breeding.form.notesPlaceholder")}
              maxLength={longestBreedingNotes}
              multiline
              autoCapitalize="sentences"
            />
            {problems.form ? <Banner tone="danger" icon="alert" text={t(`breeding.birthForm.errors.${problems.form}`)} /> : null}
            <View className="pt-1">
              <Button label={t("breeding.birthForm.save")} loading={saving} onPress={() => void save()} />
            </View>
          </AboveKeyboard>
        </FormScrollView>
      </ScreenPage>
      {picking === null ? null : (
        <SheepPicker
          title={t(picking === "ewe" ? "breeding.form.pickEwe" : "breeding.form.pickRam")}
          animals={picking === "ewe" ? ewes : rams}
          today={today}
          none={{
            title: t(picking === "ewe" ? "breeding.form.noEwe.title" : "breeding.form.noRam.title"),
            text: t(picking === "ewe" ? "breeding.form.noEwe.text" : "breeding.form.noRam.text"),
          }}
          onPick={(animal) => {
            type(
              picking === "ewe"
                ? { ewe: asMatingAnimal(animal), matingId: openMatingOf(matings, animal.id)?.id ?? null, ram: null }
                : { ram: asMatingAnimal(animal) },
              [picking, "lambedOn"],
            );
            setPicking(null);
          }}
          onClose={() => setPicking(null)}
        />
      )}
    </>
  );
}
