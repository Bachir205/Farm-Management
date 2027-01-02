import { useLocalSearchParams } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { SyncBanner } from "@/features/sync/sync-banner";
import { dayAfter, dayFromParts, dayOf, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { formatCalendarDay, formatNearDay } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import {
  AboveKeyboard,
  BackHeader,
  Banner,
  BroughtIntoView,
  Button,
  Chip,
  DateField,
  EmptyState,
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

import { gestationDays, longestBreedingNotes, type Mating, type MatingAnimal, type MatingStatus } from "./breeding-records";
import { QuestionAtEnd } from "./question-at-end";
import { useTieChip } from "./sheep-family";
import { SheepPicker } from "./sheep-picker";
import type { FlockAnimal } from "./sheep-records";
import { titleOf } from "./sheep-words";
import { useBreedingWriter, useMatingEntry } from "./use-breeding";
import { useMatingChoices } from "./use-family";
import { useFlock } from "./use-flock";

type Status = Exclude<MatingStatus, "lambed">;

// What the form holds while someone types.
type Typed = {
  ewe: MatingAnimal | null;
  ram: MatingAnimal | null;
  matedOn: DateParts;
  // Whether that day was typed here: it is then the person's own, and not worked out any more.
  dayTyped: boolean;
  expectedOn: DateParts;
  // Whether the expected day was typed by the person: it then no longer follows the mating.
  expectedTyped: boolean;
  status: Status;
  notes: string;
};

type Problems = {
  ewe?: "eweRequired" | "notAEwe";
  ram?: "notARam";
  matedOn?: "dayRequired" | "dayInvalid" | "dayInFuture" | "eweUnborn" | "ramUnborn";
  // The birth that the day of the mating is before.
  born?: string;
  expectedOn?: "expectedInvalid" | "expectedBeforeDay";
  form?: "changed" | "unknown";
};

const asMatingAnimal = (animal: Pick<FlockAnimal, "id" | "tag" | "name">): MatingAnimal => ({ id: animal.id, tag: animal.tag, name: animal.name });

// A mating: a new one, with the ewe or the ram in the address when it is
// opened from a profile (`ewe`, `ram`), or one that is corrected, with its id
// (`id`). The ewe, the ram with what the check over three generations says of
// the pair, the day, the lambing expected 150 days later unless another day is
// typed, what became of it, and notes.
export function MatingFormScreen() {
  const { t } = useTranslation("sheep");
  const { t: tCommon } = useTranslation("common");
  const goBack = useGoBack("/animals");
  const { id, ewe, ram } = useLocalSearchParams<{ id?: string | string[]; ewe?: string | string[]; ram?: string | string[] }>();
  const matingId = typeof id === "string" && id !== "" ? id : null;
  const presetEweId = typeof ewe === "string" && ewe !== "" ? ewe : null;
  const presetRamId = typeof ram === "string" && ram !== "" ? ram : null;
  const { animals } = useFlock();
  const entry = useMatingEntry(matingId);
  const [removing, setRemoving] = useState(false);

  const reading = animals === undefined || (matingId !== null && entry === undefined);
  const noSuchMating = matingId !== null && entry == null;

  return (
    <Screen>
      {reading || (noSuchMating && removing) ? (
        <BackHeader title={matingId ? t("breeding.form.editTitle") : t("breeding.form.newTitle")} backLabel={tCommon("back")} onBack={goBack} />
      ) : noSuchMating ? (
        <>
          <BackHeader title={t("breeding.form.editTitle")} backLabel={tCommon("back")} onBack={goBack} />
          <SyncBanner />
          <EmptyState icon="heart" title={t("breeding.form.gone.title")} text={t("breeding.form.gone.text")}>
            <Button variant="soft" label={tCommon("back")} onPress={goBack} />
          </EmptyState>
        </>
      ) : (
        <MatingForm
          key={matingId ?? "new"}
          animals={animals}
          editing={entry ?? undefined}
          presetEwe={animals.find((animal) => animal.id === presetEweId) ?? null}
          presetRam={animals.find((animal) => animal.id === presetRamId) ?? null}
          onRemoving={setRemoving}
          onDone={goBack}
          onBack={goBack}
        />
      )}
    </Screen>
  );
}

type MatingFormProps = {
  animals: readonly FlockAnimal[];
  editing?: Mating;
  presetEwe: FlockAnimal | null;
  presetRam: FlockAnimal | null;
  onRemoving: (removing: boolean) => void;
  onDone: () => void;
  onBack: () => void;
};

function MatingForm({ animals, editing, presetEwe, presetRam, onRemoving, onDone, onBack }: MatingFormProps) {
  const { t, i18n } = useTranslation("sheep");
  const { t: tCommon } = useTranslation("common");
  const { record, correct, remove } = useBreedingWriter();
  const tieChip = useTieChip();
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));

  // As this form was opened with it: only what the person changed from here is theirs to write.
  const [opened] = useState(editing);
  const [typed, setTyped] = useState<Typed>(() => {
    const matedOn = editing ? editing.matedOn : dayOf(new Date());
    return {
      ewe: editing ? editing.ewe : presetEwe ? asMatingAnimal(presetEwe) : null,
      ram: editing ? editing.ram : presetRam ? asMatingAnimal(presetRam) : null,
      matedOn: partsOfDay(matedOn),
      dayTyped: false,
      expectedOn: partsOfDay(editing ? editing.expectedOn : (dayAfter(matedOn, gestationDays) ?? matedOn)),
      expectedTyped: Boolean(editing),
      status: editing && editing.status !== "lambed" ? editing.status : "mated",
      notes: editing?.notes ?? "",
    };
  });
  const [problems, setProblems] = useState<Problems>({});
  const [saving, setSaving] = useState(false);
  // The list to pick the ewe or the ram from takes the place of the form.
  const [picking, setPicking] = useState<"ewe" | "ram" | null>(null);
  const inFlight = useRef(false);

  // The rams the ewe could be mated with, each with what the check says of the pair: read once a ewe is chosen.
  const choices = useMatingChoices(typed.ewe?.id ?? null, true);
  const checkOf = new Map(choices?.choices.map((choice) => [choice.mate.id, choice.check]));
  const ramCheck = typed.ram ? checkOf.get(typed.ram.id) : undefined;
  const living = animals.filter((animal) => animal.status === "alive" && animal.refused === null);
  const ewes = living.filter((animal) => animal.sex === "female");
  const rams = living.filter((animal) => animal.sex === "male");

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
  // The expected day follows the day of the mating until it is typed itself.
  const typeMatedOn = (matedOn: DateParts) => {
    const day = isEmptyDate(matedOn) ? null : dayFromParts(matedOn);
    const expected = !typed.expectedTyped && day ? dayAfter(day, gestationDays) : null;
    type({ matedOn, dayTyped: true, ...(expected ? { expectedOn: partsOfDay(expected) } : {}) }, ["matedOn", "expectedOn"]);
  };

  const statusSegments: Segment<Status>[] = (["mated", "pregnant", "failed"] as const).map((status) => ({
    value: status,
    label: t(`breeding.form.statuses.${status}`),
  }));

  const save = async () => {
    if (inFlight.current) {
      return;
    }
    const found: Problems = {};
    if (!typed.ewe) {
      found.ewe = "eweRequired";
    }
    const matedOn = isEmptyDate(typed.matedOn) ? null : dayFromParts(typed.matedOn);
    if (isEmptyDate(typed.matedOn)) {
      found.matedOn = "dayRequired";
    } else if (matedOn === null) {
      found.matedOn = "dayInvalid";
    } else if (matedOn > dayOf(new Date())) {
      found.matedOn = "dayInFuture";
    }
    const expectedOn = isEmptyDate(typed.expectedOn) ? null : dayFromParts(typed.expectedOn);
    if (expectedOn === null) {
      found.expectedOn = "expectedInvalid";
    } else if (matedOn !== null && expectedOn < matedOn) {
      found.expectedOn = "expectedBeforeDay";
    }
    if (!typed.ewe || matedOn === null || expectedOn === null || Object.keys(found).length > 0) {
      Keyboard.dismiss();
      setProblems(found);
      return;
    }
    setProblems({});
    inFlight.current = true;
    setSaving(true);
    const values = {
      ...{ ramId: typed.ram?.id ?? null, matedOn, saysTheDay: typed.dayTyped, expectedOn, status: typed.status },
      notes: typed.notes.trim() === "" ? null : typed.notes.trim(),
    };
    const result = opened ? await correct(opened.id, { ...values, opened }) : await record(typed.ewe.id, values);
    inFlight.current = false;
    setSaving(false);
    if (!result.ok) {
      Keyboard.dismiss();
      setProblems(
        result.error === "notAEwe"
          ? { ewe: "notAEwe" }
          : result.error === "notARam"
            ? { ram: "notARam" }
            : result.error === "eweUnborn" || result.error === "ramUnborn"
              ? { matedOn: result.error, born: result.born }
              : { form: result.error === "changed" ? "changed" : "unknown" },
      );
      return;
    }
    onDone();
  };

  const animalField = (which: "ewe" | "ram") => {
    const chosen = typed[which];
    return (
      <FieldGroup
        label={t(`breeding.form.${which}`)}
        optional={which === "ram"}
        hint={which === "ram" && !chosen ? t("breeding.form.ramOptional") : undefined}
        error={problems[which] ? t(`breeding.form.errors.${problems[which]}`) : undefined}>
        {chosen ? (
          <Row
            compact
            leading={<Thumb icon="sheep" />}
            title={titleOf(chosen)}
            trailing={
              // The ewe of a mating that is corrected stays: the mating is hers.
              editing && which === "ewe" ? undefined : (
                <IconButton icon="x" accessibilityLabel={t("breeding.form.clear")} onPress={() => type({ [which]: null }, [which, "matedOn"])} />
              )
            }
          />
        ) : (
          <Button
            variant="soft"
            size="small"
            icon="search"
            label={t(`breeding.form.${which === "ewe" ? "pickEwe" : "pickRam"}`)}
            onPress={() => setPicking(which)}
          />
        )}
        {/* What the check says of the pair, under the ram: in his card, between his name and the cross, it would take the room of the name. */}
        {which === "ram" && ramCheck ? (
          <View className="flex-row">
            <Chip {...tieChip(ramCheck, "male")} />
          </View>
        ) : null}
      </FieldGroup>
    );
  };

  return (
    <>
      <ScreenPage hidden={picking !== null}>
        <BackHeader
          title={editing ? t("breeding.form.editTitle") : t("breeding.form.newTitle")}
          subtitle={typed.ewe ? titleOf(typed.ewe) : undefined}
          backLabel={tCommon("back")}
          onBack={onBack}
        />
        <SyncBanner />
        <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
          <AboveKeyboard className="gap-3">
            <BroughtIntoView className="gap-3">
              {animalField("ewe")}
              {animalField("ram")}
              <DateField
                label={t("breeding.form.matedOn")}
                value={typed.matedOn}
                onChange={typeMatedOn}
                // A day that nobody saw says so, and one of which nobody can tell any more. Typed here, it is the person's own.
                hint={
                  opened && !typed.dayTyped && opened.dayIs !== "said"
                    ? t(opened.dayIs === "estimated" ? "breeding.form.dayEstimated" : "breeding.form.dayUnknown")
                    : undefined
                }
                error={
                  problems.matedOn
                    ? t(`breeding.form.errors.${problems.matedOn}`, { date: problems.born ? formatCalendarDay(problems.born, i18n.language) : "" })
                    : undefined
                }
              />
              <DateField
                label={t("breeding.form.expectedOn")}
                value={typed.expectedOn}
                onChange={(expectedOn) => type({ expectedOn, expectedTyped: true }, ["expectedOn"])}
                hint={t("breeding.form.expectedHint", { days: gestationDays })}
                error={problems.expectedOn ? t(`breeding.form.errors.${problems.expectedOn}`) : undefined}
              />
            </BroughtIntoView>
            <FieldGroup label={t("breeding.form.status")}>
              <SegmentedControl
                accessibilityLabel={t("breeding.form.status")}
                segments={statusSegments}
                value={typed.status}
                onChange={(status) => type({ status }, [])}
              />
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
            {problems.form ? <Banner tone="danger" icon="alert" text={t(`breeding.form.errors.${problems.form}`)} /> : null}
            <View className="pt-1">
              <Button label={t("breeding.form.save")} loading={saving} onPress={() => void save()} />
            </View>
          </AboveKeyboard>
          {editing ? (
            <QuestionAtEnd
              action={t("breeding.form.remove.action")}
              hint={t("breeding.form.remove.hint")}
              question={t("breeding.form.remove.question", { date: formatNearDay(editing.matedOn, i18n.language, today) })}
              text={t("breeding.form.remove.text")}
              keep={t("breeding.form.remove.keep")}
              confirm={t("breeding.form.remove.confirm")}
              failed={t("breeding.form.remove.failed")}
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
      </ScreenPage>
      {picking === null ? null : (
        <SheepPicker
          title={t(picking === "ewe" ? "breeding.form.pickEwe" : "breeding.form.pickRam")}
          subtitle={picking === "ram" && typed.ewe ? titleOf(typed.ewe) : undefined}
          animals={picking === "ewe" ? ewes : rams}
          today={today}
          chipOf={
            picking === "ram"
              ? (mate) => {
                  const check = checkOf.get(mate.id);
                  return check ? tieChip(check, "male") : undefined;
                }
              : undefined
          }
          none={{
            title: t(picking === "ewe" ? "breeding.form.noEwe.title" : "breeding.form.noRam.title"),
            text: t(picking === "ewe" ? "breeding.form.noEwe.text" : "breeding.form.noRam.text"),
          }}
          onPick={(animal) => {
            type({ [picking]: asMatingAnimal(animal) }, [picking, "matedOn"]);
            setPicking(null);
          }}
          onClose={() => setPicking(null)}
        />
      )}
    </>
  );
}
