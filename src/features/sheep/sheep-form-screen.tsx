import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayFromParts, dayOf, emptyDate, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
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
  type TextFieldInput,
} from "@/lib/ui";

import { DeleteSheep } from "./delete-sheep";
import { longestSheepText, longestTag, type SheepEntry, type SheepEntryRead, type SheepSex } from "./sheep-records";
import { useSheepEntry, useSheepWriter } from "./use-flock";

// What the form holds while someone types. No sex is chosen for a new animal:
// one that is there from the start would be saved without a look.
type Typed = {
  tag: string;
  sex: SheepSex | null;
  birth: DateParts;
  breed: string;
  name: string;
};

const nothingTyped: Typed = { tag: "", sex: null, birth: emptyDate, breed: "", name: "" };

// What is wrong, field by field, and with the form as a whole.
type Problems = {
  tag?: "tagRequired" | "tagTaken";
  sex?: "sexRequired";
  birth?: "dateInvalid" | "dateInFuture";
  form?: "refused" | "unknown";
};

// The animal that is corrected: what the phone has of it, why the server
// refused it if it did, and whether it has offspring.
type Editing = SheepEntryRead & { id: string };

const typedOf = (entry: Editing): Typed => ({
  tag: entry.tag,
  sex: entry.sex,
  birth: partsOfDay(entry.birthDay),
  breed: entry.breed ?? "",
  name: entry.name ?? "",
});

// What the server said of the animal is shown when the form opens, where it can be put right.
const problemsOf = (entry: Editing): Problems => {
  if (entry.refused === null) {
    return {};
  }
  return entry.refused.reason === "tagTaken" ? { tag: "tagTaken" } : { form: "refused" };
};

// A new animal: its first fields. The rest (parents, measurements, purchase,
// notes, photo) joins the form with the features that use it.
export function NewSheepScreen() {
  const { t } = useTranslation("sheep");

  return (
    <FormFrame title={t("form.newTitle")}>
      <SheepForm />
    </FormFrame>
  );
}

// The same form on an animal that exists, opened with its id in the address:
// from the pencil of its profile, or from its card in the list when the server
// refused it. An animal entered by mistake is deleted at its end.
export function EditSheepScreen() {
  const { t } = useTranslation("sheep");
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const sheepId = typeof id === "string" && id !== "" ? id : null;
  const entry = useSheepEntry(sheepId);
  // The animal is being deleted from this screen: it leaves the phone's flock
  // a moment before the screen is left, and is then not "not found".
  const [deleting, setDeleting] = useState(false);

  return (
    <FormFrame title={t("form.editTitle")}>
      {entry === undefined || (entry === null && deleting) ? null : entry === null || sheepId === null ? (
        <EmptyState icon="sheep" title={t("gone.title")} text={t("gone.text")}>
          <Button variant="soft" label={t("gone.back")} onPress={() => router.replace("/animals")} />
        </EmptyState>
      ) : (
        // The form keeps what is typed: a new reading of the animal does not take its place.
        <SheepForm
          key={sheepId}
          editing={{ ...entry, id: sheepId }}
          onDeleting={setDeleting}
          // Its profile, under this form, has nothing left to show: back to the list.
          onDeleted={() => router.dismissTo("/animals")}
        />
      )}
    </FormFrame>
  );
}

function FormFrame({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useTranslation("common");
  const { farm } = useFarm();
  const goBack = useGoBack("/animals");

  return (
    <Screen>
      <BackHeader title={title} subtitle={farm?.name} backLabel={t("back")} onBack={goBack} />
      <SyncBanner />
      {children}
    </Screen>
  );
}

type SheepFormProps = {
  // The animal that is corrected. Without one the form enters a new animal.
  editing?: Editing;
  onDeleting?: (deleting: boolean) => void;
  onDeleted?: () => void;
};

function SheepForm({ editing, onDeleting, onDeleted }: SheepFormProps) {
  const { t } = useTranslation("sheep");
  const goBack = useGoBack("/animals");
  const { add, correct } = useSheepWriter();

  const [typed, setTyped] = useState<Typed>(() => (editing ? typedOf(editing) : nothingTyped));
  const [problems, setProblems] = useState<Problems>(() => (editing ? problemsOf(editing) : {}));
  // Which button is at work. The animal is written on the phone, which takes a
  // moment: the fields stay as they are, and the other button waits.
  const [saving, setSaving] = useState<"one" | "another" | null>(null);
  // What "Save and add another" has just saved: its tag number, and how many animals so far.
  const [saved, setSaved] = useState<{ tag: string; times: number } | null>(null);
  // A second press that comes before the screen has drawn the first one must not save twice.
  const inFlight = useRef(false);
  const tagInput = useRef<TextFieldInput>(null);
  const nameInput = useRef<TextFieldInput>(null);

  // After "Save and add another" the cursor goes back to the first field, once
  // the emptied form is drawn: the next animal is typed without another press.
  const savedTimes = saved?.times ?? 0;
  useEffect(() => {
    if (savedTimes > 0) {
      tagInput.current?.focus();
    }
  }, [savedTimes]);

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

  const save = async (andAddAnother: boolean) => {
    if (inFlight.current) {
      return;
    }
    const tag = typed.tag.trim();
    const birthDay = isEmptyDate(typed.birth) ? null : dayFromParts(typed.birth);

    const found: Problems = {};
    if (tag === "") {
      found.tag = "tagRequired";
    }
    if (typed.sex === null) {
      found.sex = "sexRequired";
    }
    if (!isEmptyDate(typed.birth)) {
      if (birthDay === null) {
        found.birth = "dateInvalid";
      } else if (birthDay > dayOf(new Date())) {
        // Days written this way compare as texts.
        found.birth = "dateInFuture";
      }
    }
    if (typed.sex === null || Object.keys(found).length > 0) {
      // The messages are at the start of the form, which is scrolled to. The
      // keyboard closes first: with it open, the form would follow the cursor
      // and go back to the field that has it.
      Keyboard.dismiss();
      setProblems(found);
      return;
    }
    setProblems({});

    inFlight.current = true;
    setSaving(andAddAnother ? "another" : "one");
    const entry: SheepEntry = { tag, sex: typed.sex, birthDay, breed: typed.breed, name: typed.name };
    const result = editing ? await correct(editing.id, entry) : await add(entry);
    inFlight.current = false;
    setSaving(null);

    if (!result.ok) {
      if (result.error === "tagTaken") {
        // Said under the tag number, at the start of the form.
        Keyboard.dismiss();
        setProblems({ tag: "tagTaken" });
      } else {
        setProblems({ form: "unknown" });
      }
      return;
    }
    if (andAddAnother) {
      // An empty form for the next animal.
      setTyped(nothingTyped);
      setSaved((before) => ({ tag, times: (before?.times ?? 0) + 1 }));
      return;
    }
    goBack();
  };

  const sexes: Segment<SheepSex | "none">[] = [
    { value: "female", label: t("stages.ewe"), icon: "female" },
    { value: "male", label: t("stages.ram"), icon: "male" },
  ];

  return (
    <>
      {saved === null ? null : (
        // Under the header, outside the scrolling: it is in view wherever the form is.
        <View className="px-5 py-1.5">
          <Banner tone="neutral" icon="check-circle" text={t("form.saved", { tag: saved.tag })} />
        </View>
      )}
      <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
        <AboveKeyboard className="gap-3">
          {/* The fields that can be wrong. A message that appears under one of them is scrolled
              into view with the three: "Save" is at the other end of the form. */}
          <BroughtIntoView className="gap-3">
            <TextField
              ref={tagInput}
              label={t("form.tag")}
              value={typed.tag}
              onChangeText={(tag) => type({ tag }, ["tag"])}
              placeholder={t("form.tagPlaceholder")}
              error={problems.tag ? t(`form.errors.${problems.tag}`) : undefined}
              maxLength={longestTag}
              autoCapitalize="characters"
              autoCorrect={false}
              autoComplete="off"
              returnKeyType="done"
            />
            <FieldGroup label={t("form.sex")} error={problems.sex ? t(`form.errors.${problems.sex}`) : undefined}>
              <SegmentedControl
                accessibilityLabel={t("form.sex")}
                segments={sexes}
                value={typed.sex ?? "none"}
                onChange={(sex) => {
                  if (sex !== "none") {
                    type({ sex }, ["sex"]);
                  }
                }}
              />
            </FieldGroup>
            <DateField
              label={t("form.birthDate")}
              optional
              value={typed.birth}
              onChange={(birth) => type({ birth }, ["birth"])}
              error={problems.birth ? t(`form.errors.${problems.birth}`) : undefined}
            />
          </BroughtIntoView>
          <TextField
            label={t("form.breed")}
            optional
            value={typed.breed}
            onChangeText={(breed) => type({ breed }, [])}
            placeholder={t("form.breedPlaceholder")}
            maxLength={longestSheepText}
            autoCapitalize="words"
            autoCorrect={false}
            autoComplete="off"
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => nameInput.current?.focus()}
          />
          <TextField
            ref={nameInput}
            label={t("form.name")}
            optional
            value={typed.name}
            onChangeText={(name) => type({ name }, [])}
            placeholder={t("form.namePlaceholder")}
            maxLength={longestSheepText}
            autoCapitalize="words"
            autoCorrect={false}
            autoComplete="off"
            returnKeyType="done"
          />
          {problems.form ? <Banner tone="danger" icon="alert" text={t(`form.errors.${problems.form}`)} /> : null}
          <View className="gap-1 pt-1">
            <Button label={t("form.save")} loading={saving === "one"} disabled={saving === "another"} onPress={() => void save(false)} />
            {editing ? null : (
              <Button
                variant="ghost"
                label={t("form.saveAndAdd")}
                loading={saving === "another"}
                disabled={saving === "one"}
                onPress={() => void save(true)}
              />
            )}
          </View>
        </AboveKeyboard>
        {/* An animal the server refused is given up from its card, in the list and on its profile. */}
        {editing && editing.refused === null && onDeleting && onDeleted ? (
          <DeleteSheep sheepId={editing.id} tag={editing.tag} hasOffspring={editing.hasOffspring} onDeleting={onDeleting} onDeleted={onDeleted} />
        ) : null}
      </FormScrollView>
    </>
  );
}
