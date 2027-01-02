import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayFromParts, dayOf, emptyDate, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { decimalSignOf, formatCalendarDay, formatMoney } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import {
  AboveKeyboard,
  AppText,
  BackHeader,
  Banner,
  BroughtIntoView,
  Button,
  DateField,
  Disclosure,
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
  type TextFieldInput,
} from "@/lib/ui";

import { DeleteSheep } from "./delete-sheep";
import { NotedBefore } from "./noted-before";
import { SheepPicker } from "./sheep-picker";
import {
  highestPrice,
  largestCm,
  longestNotes,
  longestRemark,
  longestSheepText,
  longestTag,
  type FlockAnimal,
  type SheepEntry,
  type SheepEntryRead,
  type SheepParent,
  type SheepSex,
} from "./sheep-records";
import { titleOf } from "./sheep-words";
import { SheepPhoto } from "./sheep-camera-modal";
import type { Capture } from "./photo-storage";
import { useParentChoices, useSheepEntry, useSheepWriter } from "./use-flock";
// A measure is typed like a weight: up to three digits, a comma or a point, one decimal.
import { kilogramsFrom as numberFrom, weightAsTyped as numberAsTyped, weightToType as numberToType } from "./weight-records";

// One of the two parents as the form holds it: what the animal says (an id),
// and who that is when the phone can name it.
type ParentTyped = { id: string; named: SheepParent | null };

// What the form holds while someone types. No sex is chosen for a new animal:
// one that is there from the start would be saved without a look.
type Typed = {
  tag: string;
  sex: SheepSex | null;
  birth: DateParts;
  breed: string;
  name: string;
  sire: ParentTyped | null;
  dam: ParentTyped | null;
  colors: string;
  traits: string;
  height: string;
  bodyLength: string;
  width: string;
  purchase: DateParts;
  // Digits only, on the owner's phone.
  price: string;
  notes: string;
};

const nothingTyped: Typed = {
  tag: "",
  sex: null,
  birth: emptyDate,
  breed: "",
  name: "",
  sire: null,
  dam: null,
  colors: "",
  traits: "",
  height: "",
  bodyLength: "",
  width: "",
  purchase: emptyDate,
  price: "",
  notes: "",
};

type Measure = "height" | "bodyLength" | "width";
const measures: readonly Measure[] = ["height", "bodyLength", "width"];

// The parts of the form that stay closed until they are asked for.
type Section = "parents" | "measures" | "purchase" | "notes";

// What is wrong, field by field, and with the form as a whole.
type Problems = {
  tag?: "tagRequired" | "tagTaken";
  sex?: "sexRequired" | "sexFixed";
  birth?: "dateInvalid" | "dateInFuture" | "notedBefore" | "parentYounger";
  sire?: "sireUnfit";
  dam?: "damUnfit";
  height?: "measureInvalid" | "measureTooLarge";
  bodyLength?: "measureInvalid" | "measureTooLarge";
  width?: "measureInvalid" | "measureTooLarge";
  purchase?: "purchaseInvalid" | "purchaseInFuture" | "purchaseBeforeBirth";
  form?: "changed" | "refused" | "unknown";
};

// Which closed part holds each message: it is opened when the message appears.
const sectionOf: Partial<Record<keyof Problems, Section>> = {
  sire: "parents",
  dam: "parents",
  height: "measures",
  bodyLength: "measures",
  width: "measures",
  purchase: "purchase",
};

// As many digits as the highest price has.
const priceDigits = String(highestPrice).length;

// The animal that is corrected: what the phone has of it, why the server
// refused it if it did, and whether it has offspring.
type Editing = SheepEntryRead & { id: string };

const parentOf = (id: string | null, named: SheepParent | null): ParentTyped | null => (id === null ? null : { id, named });

const typedOf = (entry: Editing, decimalSign: string): Typed => ({
  tag: entry.tag,
  // An animal that has to keep its sex shows that one, whatever was typed since (see sexToKeep).
  sex: entry.sexFixed ?? entry.sex,
  birth: partsOfDay(entry.birthDay),
  breed: entry.breed ?? "",
  name: entry.name ?? "",
  sire: parentOf(entry.sireId, entry.sire),
  dam: parentOf(entry.damId, entry.dam),
  colors: entry.colors ?? "",
  traits: entry.traits ?? "",
  height: entry.heightCm === null ? "" : numberToType(entry.heightCm, decimalSign),
  bodyLength: entry.bodyLengthCm === null ? "" : numberToType(entry.bodyLengthCm, decimalSign),
  width: entry.widthCm === null ? "" : numberToType(entry.widthCm, decimalSign),
  purchase: partsOfDay(entry.purchaseDay),
  price: entry.purchasePrice === null ? "" : String(entry.purchasePrice),
  notes: entry.notes ?? "",
});

// What the server said of the animal is shown when the form opens, where it can be put right.
const problemsOf = (entry: Editing): Problems => {
  if (entry.refused === null) {
    return {};
  }
  const { reason } = entry.refused;
  if (reason === "tagTaken") {
    return { tag: "tagTaken" };
  }
  // What stood in the way of its birth date can have been put right since: then it only has to be saved again.
  return entry.noted && (reason === "notedBefore" || reason === "parentYounger") ? { birth: reason } : { form: "refused" };
};

// A new animal: its first fields, then the parts that most entries leave
// closed (its parents, its measures, its purchase, notes). Its photo joins the
// form with the camera.
export function NewSheepScreen() {
  const { t } = useTranslation("sheep");
  const { part } = useLocalSearchParams<{ part?: string | string[] }>();

  return (
    <Screen>
      <SheepForm title={t("form.newTitle")} showsPurchase={part === "purchase"} />
    </Screen>
  );
}

// The same form on an animal that exists, opened with its id in the address:
// from the pencil of its profile, or from its card in the list when the server
// refused it. An animal entered by mistake is deleted at its end.
export function EditSheepScreen() {
  const { t } = useTranslation("sheep");
  const router = useRouter();
  const { id, part } = useLocalSearchParams<{ id?: string | string[]; part?: string | string[] }>();
  const sheepId = typeof id === "string" && id !== "" ? id : null;
  const entry = useSheepEntry(sheepId);
  // The animal is being deleted from this screen: it leaves the phone's flock
  // a moment before the screen is left, and is then not "not found".
  const [deleting, setDeleting] = useState(false);

  return (
    <Screen>
      {entry === undefined || (entry === null && deleting) ? (
        <FormHeader title={t("form.editTitle")} />
      ) : entry === null || sheepId === null ? (
        <>
          <FormHeader title={t("form.editTitle")} />
          <EmptyState icon="sheep" title={t("gone.title")} text={t("gone.text")}>
            <Button variant="soft" label={t("gone.back")} onPress={() => router.replace("/animals")} />
          </EmptyState>
        </>
      ) : (
        // The form keeps what is typed: a new reading of the animal does not take its place.
        <SheepForm
          key={sheepId}
          title={t("form.editTitle")}
          editing={{ ...entry, id: sheepId }}
          showsPurchase={part === "purchase"}
          onDeleting={setDeleting}
          // Its profile, under this form, has nothing left to show: back to the list.
          onDeleted={() => router.dismissTo("/animals")}
        />
      )}
    </Screen>
  );
}

function FormHeader({ title }: { title: string }) {
  const { t } = useTranslation("common");
  const { farm } = useFarm();
  const goBack = useGoBack("/animals");

  return (
    <>
      <BackHeader title={title} subtitle={farm?.name} backLabel={t("back")} onBack={goBack} />
      <SyncBanner />
    </>
  );
}

type SheepFormProps = {
  title: string;
  // The animal that is corrected. Without one the form enters a new animal.
  editing?: Editing;
  // Opened for what the animal cost, from the money of the farm: that part is
  // open, and in view when there is nothing to type before it.
  showsPurchase?: boolean;
  onDeleting?: (deleting: boolean) => void;
  onDeleted?: () => void;
};

function SheepForm({ title, editing, showsPurchase = false, onDeleting, onDeleted }: SheepFormProps) {
  const { t, i18n } = useTranslation("sheep");
  const language = i18n.language;
  const goBack = useGoBack("/animals");
  const { farm } = useFarm();
  // What an animal cost is the owner's: a worker neither sees nor types it.
  const isOwner = farm?.role === "owner";
  const { add, correct } = useSheepWriter();
  const decimalSign = decimalSignOf(language);

  // As this form was opened with it: only what the person changed from here is theirs to write.
  const [opened] = useState(editing);
  const [photo, setPhoto] = useState<Capture | null>();
  const [typed, setTyped] = useState<Typed>(() => (editing ? typedOf(editing, decimalSign) : nothingTyped));
  const [problems, setProblems] = useState<Problems>(() => (editing ? problemsOf(editing) : {}));
  // What speaks against the birth date that was given, with that date.
  const [against, setAgainst] = useState(() => (editing?.noted && editing.birthDay !== null ? { noted: editing.noted, birthDay: editing.birthDay } : null));
  const [open, setOpen] = useState<Record<Section, boolean>>({ parents: false, measures: false, purchase: showsPurchase && !editing, notes: false });
  // The parent that is being chosen: the list of the animals that can be one takes the place of the form.
  const [picking, setPicking] = useState<"sire" | "dam" | null>(null);
  // Ages in that list count from today, read when it opens.
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  const choices = useParentChoices(picking === null ? null : picking === "sire" ? "male" : "female", editing?.id ?? null);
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

  // Once the form is on the screen, as a press on that part would do it: what opens after that is scrolled into view.
  const goesToPurchase = showsPurchase && opened !== undefined;
  useEffect(() => {
    if (!goesToPurchase) {
      return undefined;
    }
    const opening = setTimeout(() => setOpen((current) => ({ ...current, purchase: true })), 300);
    return () => clearTimeout(opening);
  }, [goesToPurchase]);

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

  // Shows what is wrong, each message in its place: a closed part that holds one is opened.
  const show = (found: Problems) => {
    setProblems(found);
    const toOpen = Object.keys(found)
      .map((problem) => sectionOf[problem as keyof Problems])
      .filter((section) => section !== undefined);
    if (toOpen.length > 0) {
      setOpen((current) => ({ ...current, ...Object.fromEntries(toOpen.map((section) => [section, true])) }));
    }
  };

  const openPicker = (parent: "sire" | "dam") => {
    Keyboard.dismiss();
    setToday(dayOf(new Date()));
    setPicking(parent);
  };
  const pick = (animal: FlockAnimal) => {
    const chosen: ParentTyped = { id: animal.id, named: { id: animal.id, tag: animal.tag, name: animal.name } };
    type(picking === "sire" ? { sire: chosen } : { dam: chosen }, picking === "sire" ? ["sire", "birth"] : ["dam", "birth"]);
    setPicking(null);
  };

  const save = async (andAddAnother: boolean) => {
    if (inFlight.current) {
      return;
    }
    const tag = typed.tag.trim();
    const birthDay = isEmptyDate(typed.birth) ? null : dayFromParts(typed.birth);
    const purchaseDay = isEmptyDate(typed.purchase) ? null : dayFromParts(typed.purchase);
    const now = dayOf(new Date());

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
      } else if (birthDay > now) {
        // Days written this way compare as texts.
        found.birth = "dateInFuture";
      }
    }
    const centimetres: Record<Measure, number | null> = { height: null, bodyLength: null, width: null };
    for (const measure of measures) {
      if (typed[measure] !== "") {
        centimetres[measure] = numberFrom(typed[measure]);
        if (centimetres[measure] === null) {
          found[measure] = "measureInvalid";
        } else if (centimetres[measure] > largestCm) {
          found[measure] = "measureTooLarge";
        }
      }
    }
    if (!isEmptyDate(typed.purchase)) {
      if (purchaseDay === null) {
        found.purchase = "purchaseInvalid";
      } else if (purchaseDay > now) {
        found.purchase = "purchaseInFuture";
      } else if (birthDay !== null && purchaseDay < birthDay) {
        found.purchase = "purchaseBeforeBirth";
      }
    }
    if (typed.sex === null || Object.keys(found).length > 0) {
      // The messages are further up than "Save", and are scrolled to. The
      // keyboard closes first: with it open, the form would follow the cursor
      // and go back to the field that has it.
      Keyboard.dismiss();
      show(found);
      return;
    }
    setProblems({});

    inFlight.current = true;
    setSaving(andAddAnother ? "another" : "one");
    const sireId = typed.sire?.id ?? null;
    const damId = typed.dam?.id ?? null;
    const entry: SheepEntry = {
      tag,
      sex: typed.sex,
      birthDay,
      breed: typed.breed,
      name: typed.name,
      colors: typed.colors,
      traits: typed.traits,
      heightCm: centimetres.height,
      bodyLengthCm: centimetres.bodyLength,
      widthCm: centimetres.width,
      purchaseDay,
      notes: typed.notes,
      // The price is the owner's to say: a worker's form holds none, and says nothing of it.
      ...(isOwner ? { purchasePrice: typed.price === "" ? null : Number(typed.price) } : {}),
      // A parent is only said when it was chosen or removed here: one the
      // animal already has, which this phone may not even hold, stays as it is.
      ...(opened && sireId === opened.sireId ? {} : { sireId }),
      ...(opened && damId === opened.damId ? {} : { damId }),
    };
    const result = opened ? await correct(opened.id, { ...entry, opened }, photo) : await add(entry, photo);
    inFlight.current = false;
    setSaving(null);

    if (!result.ok) {
      Keyboard.dismiss();
      if (result.error === "tagTaken" || result.error === "sexFixed") {
        // Said under the field, at the start of the form.
        show(result.error === "tagTaken" ? { tag: "tagTaken" } : { sex: "sexFixed" });
      } else if (result.error === "sireUnfit" || result.error === "damUnfit") {
        show(result.error === "sireUnfit" ? { sire: "sireUnfit" } : { dam: "damUnfit" });
      } else if ((result.error === "notedBefore" || result.error === "parentYounger") && birthDay !== null) {
        setAgainst({ noted: result.noted, birthDay });
        show({ birth: result.error });
      } else {
        show({ form: result.error === "changed" ? "changed" : "unknown" });
      }
      return;
    }
    if (andAddAnother) {
      // An empty form for the next animal, its closed parts closed again.
      setPhoto(undefined);
      setTyped(nothingTyped);
      setOpen({ parents: false, measures: false, purchase: false, notes: false });
      setSaved((before) => ({ tag, times: (before?.times ?? 0) + 1 }));
      return;
    }
    goBack();
  };

  const sexFixed = editing?.sexFixed ?? null;
  const sexes: Segment<SheepSex | "none">[] = [
    { value: "female", label: t("stages.ewe"), icon: "female", disabled: sexFixed === "male" },
    { value: "male", label: t("stages.ram"), icon: "male", disabled: sexFixed === "female" },
  ];

  // What each closed part holds, said under its title: what was filled in, or what it is for.
  const nameOf = (parent: ParentTyped) => (parent.named ? titleOf(parent.named) : t("form.parentNotHere"));
  const parentsSaid = [
    typed.sire ? t("form.sireIs", { animal: nameOf(typed.sire) }) : null,
    typed.dam ? t("form.damIs", { animal: nameOf(typed.dam) }) : null,
  ].filter((part) => part !== null);
  const measuresSaid = [
    typed.colors.trim(),
    typed.traits.trim(),
    ...measures.map((measure) => (typed[measure] === "" ? "" : t("form.inCm", { value: typed[measure] }))),
  ].filter((part) => part !== "");
  const purchaseDay = isEmptyDate(typed.purchase) ? null : dayFromParts(typed.purchase);
  const purchaseSaid = [
    purchaseDay ? t(typed.sex === "male" ? "form.boughtMale" : "form.boughtFemale", { date: formatCalendarDay(purchaseDay, language) }) : null,
    isOwner && typed.price !== "" ? formatMoney(Number(typed.price), language) : null,
  ].filter((part) => part !== null);
  const notesSaid = typed.notes.trim().split("\n")[0];
  const toggle = (section: Section) => setOpen((current) => ({ ...current, [section]: !current[section] }));

  return (
    <>
      {/* Kept while a parent is chosen, out of sight: the form is found again as it was left, scrolled where it was. */}
      <ScreenPage hidden={picking !== null}>
        <FormHeader title={title} />
        {saved === null ? null : (
          // Under the header, outside the scrolling: it is in view wherever the form is.
          <View className="px-5 py-1.5">
            <Banner tone="neutral" icon="check-circle" text={t("form.saved", { tag: saved.tag })} />
          </View>
        )}
        <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
          <AboveKeyboard className="gap-3">
            <SheepPhoto path={editing?.photoPath} draft={photo} onDraft={setPhoto} />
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
              <FieldGroup
                label={t("form.sex")}
                hint={sexFixed ? t("form.sexFixed") : undefined}
                error={problems.sex ? t(`form.errors.${problems.sex}`) : undefined}>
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
              {against && (problems.birth === "notedBefore" || problems.birth === "parentYounger") ? <NotedBefore {...against} /> : null}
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

            {/* What most entries leave empty stays closed. What a press opens, and a message
                that appears in it, is scrolled into view. */}
            <View className="gap-2 pt-1">
              <Disclosure
                icon="tree"
                title={t("form.sections.parents")}
                description={parentsSaid.length > 0 ? parentsSaid.join(" · ") : t("form.sections.parentsHint")}
                open={open.parents}
                onToggle={() => toggle("parents")}>
                <BroughtIntoView className="gap-3">
                  {(["sire", "dam"] as const).map((parent) => {
                    const chosen = typed[parent];
                    return (
                      <FieldGroup key={parent} label={t(`form.${parent}`)} optional error={problems[parent] ? t(`form.errors.${problems[parent]}`) : undefined}>
                        {chosen ? (
                          <Row
                            compact
                            leading={<Thumb icon="sheep" />}
                            title={nameOf(chosen)}
                            trailing={
                              <IconButton
                                icon="x"
                                accessibilityLabel={t(parent === "sire" ? "form.removeSire" : "form.removeDam")}
                                onPress={() => type({ [parent]: null }, [parent, "birth"])}
                              />
                            }
                          />
                        ) : (
                          <Button
                            variant="soft"
                            size="small"
                            icon="search"
                            label={t(parent === "sire" ? "form.chooseSire" : "form.chooseDam")}
                            onPress={() => openPicker(parent)}
                          />
                        )}
                      </FieldGroup>
                    );
                  })}
                </BroughtIntoView>
              </Disclosure>

              <Disclosure
                icon="scale"
                title={t("form.sections.measures")}
                description={measuresSaid.length > 0 ? measuresSaid.join(" · ") : t("form.sections.measuresHint")}
                open={open.measures}
                onToggle={() => toggle("measures")}>
                <BroughtIntoView className="gap-3">
                  <TextField
                    label={t("form.colors")}
                    optional
                    value={typed.colors}
                    onChangeText={(colors) => type({ colors }, [])}
                    placeholder={t("form.colorsPlaceholder")}
                    maxLength={longestRemark}
                    autoCapitalize="sentences"
                    autoComplete="off"
                    returnKeyType="done"
                  />
                  <TextField
                    label={t("form.traits")}
                    optional
                    value={typed.traits}
                    onChangeText={(traits) => type({ traits }, [])}
                    placeholder={t("form.traitsPlaceholder")}
                    maxLength={longestRemark}
                    autoCapitalize="sentences"
                    autoComplete="off"
                    returnKeyType="done"
                  />
                  {measures.map((measure) => (
                    <TextField
                      key={measure}
                      label={t(`form.${measure}`)}
                      optional
                      value={typed[measure]}
                      onChangeText={(text) => type({ [measure]: numberAsTyped(text) }, [measure])}
                      error={problems[measure] ? t(`form.errors.${problems[measure]}`, { max: largestCm }) : undefined}
                      keyboardType="decimal-pad"
                      inputMode="decimal"
                      autoComplete="off"
                      returnKeyType="done"
                      trailing={
                        <AppText variant="body" color="muted" className="pr-2">
                          {t("form.cm")}
                        </AppText>
                      }
                    />
                  ))}
                </BroughtIntoView>
              </Disclosure>

              <Disclosure
                icon="wallet"
                title={t("form.sections.purchase")}
                description={
                  purchaseSaid.length > 0 ? purchaseSaid.join(" · ") : t(isOwner ? "form.sections.purchaseHint" : "form.sections.purchaseHintWorker")
                }
                open={open.purchase}
                onToggle={() => toggle("purchase")}>
                <BroughtIntoView className="gap-3">
                  <DateField
                    label={t("form.purchaseDate")}
                    optional
                    value={typed.purchase}
                    onChange={(purchase) => type({ purchase }, ["purchase"])}
                    error={problems.purchase ? t(`form.errors.${problems.purchase}`) : undefined}
                  />
                  {isOwner ? (
                    <TextField
                      label={t("form.purchasePrice")}
                      optional
                      value={typed.price}
                      // Digits only: a price is a whole number of the farm's money.
                      onChangeText={(price) => type({ price: price.replace(/\D/g, "").slice(0, priceDigits) }, [])}
                      placeholder={t("form.purchasePricePlaceholder")}
                      hint={t("form.purchasePriceHint")}
                      keyboardType="number-pad"
                      inputMode="numeric"
                      autoComplete="off"
                      returnKeyType="done"
                    />
                  ) : null}
                </BroughtIntoView>
              </Disclosure>

              <Disclosure
                icon="edit"
                title={t("form.sections.notes")}
                description={notesSaid !== "" ? notesSaid : t("form.sections.notesHint")}
                open={open.notes}
                onToggle={() => toggle("notes")}>
                <BroughtIntoView>
                  <TextField
                    label={t("form.notes")}
                    labelHidden
                    value={typed.notes}
                    onChangeText={(notes) => type({ notes }, [])}
                    placeholder={t("form.notesPlaceholder")}
                    maxLength={longestNotes}
                    multiline
                    autoCapitalize="sentences"
                  />
                </BroughtIntoView>
              </Disclosure>
            </View>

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
      </ScreenPage>
      {picking === null ? null : (
        <SheepPicker
          title={t(picking === "sire" ? "picker.sireTitle" : "picker.damTitle")}
          subtitle={typed.tag.trim() === "" ? undefined : `#${typed.tag.trim()}`}
          animals={choices}
          today={today}
          none={{
            title: t(picking === "sire" ? "picker.noSire.title" : "picker.noDam.title"),
            text: t(picking === "sire" ? "picker.noSire.text" : "picker.noDam.text"),
          }}
          onPick={pick}
          onClose={() => setPicking(null)}
        />
      )}
    </>
  );
}
