import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { QuestionAtEnd } from "@/features/sheep/question-at-end";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayOf } from "@/lib/calendar-date";
import { formatNearDay, formatNumber } from "@/lib/i18n/format";
import { useGoBack } from "@/lib/navigation";
import {
  AboveKeyboard,
  AppText,
  BackHeader,
  Badge,
  Banner,
  BroughtIntoView,
  Button,
  Card,
  Disclosure,
  EmptyState,
  FieldGroup,
  FormScrollView,
  Screen,
  SegmentedControl,
  TextField,
  type Segment,
} from "@/lib/ui";

import { largestQuantity, quantityAsTyped, quantityFrom } from "./feed-quantities";
import {
  highestCost,
  longestFeedName,
  longestFeedNotes,
  longestUnit,
  mostLowStockDays,
  usualLowStockDays,
  type FeedItemEntry,
  type FeedSpecies,
} from "./feed-records";
import { useFeedItemEntry, useFeedWriter } from "./use-feed";

// Which animals a kind of feed is for, as the choice names it: the whole farm, or one species.
type SpeciesChoice = "farm" | FeedSpecies;

// What the form holds while someone types.
type Typed = {
  name: string;
  unit: string;
  species: SpeciesChoice;
  // As typed: digits.
  lowStockDays: string;
  notes: string;
  // The stock there is as the item is entered, as typed, with the comma or the point of the keyboard, and what it cost.
  openingQuantity: string;
  openingCost: string;
};

type Problems = {
  name?: "nameRequired";
  unit?: "unitRequired";
  lowStockDays?: "lowStockRequired" | "lowStockInvalid";
  openingQuantity?: "quantityInvalid" | "quantityTooLarge";
  form?: "changed" | "unknown";
};

// The units most farms count in, offered under the field: a press fills it in.
const usualUnits = ["kg", "bags", "blocks"] as const;

// As many digits as the highest cost has.
const costDigits = String(highestCost).length;

// A kind of feed: a new one, or one that is corrected, with its id in the
// address. Its name, how it is counted, which animals it is for, the days of
// stock under which the app warns, and notes. A new one can start with the
// stock there is, which is written as a purchase of today. The form that
// corrects one is also where the farm stops using it, or uses it again, and
// where one entered by mistake is deleted.
export function FeedItemFormScreen() {
  const { t } = useTranslation("feed");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/farm/feed");
  const { farm } = useFarm();
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const itemId = typeof id === "string" && id !== "" ? id : null;
  const entry = useFeedItemEntry(itemId);
  // The item is being deleted from this screen: it leaves the phone a moment
  // before the screen is left, and is then not "not found".
  const [removing, setRemoving] = useState(false);

  const reading = itemId !== null && entry === undefined;
  const gone = itemId !== null && entry === null;

  return (
    <Screen>
      <BackHeader title={itemId ? t("item.editTitle") : t("item.newTitle")} subtitle={farm?.name} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {reading || (gone && removing) ? null : gone ? (
        <EmptyState icon="sack" title={t("item.gone.title")} text={t("item.gone.text")}>
          <Button variant="soft" label={t("item.gone.back")} onPress={() => router.replace("/farm/feed")} />
        </EmptyState>
      ) : (
        // The form keeps what is typed: a new reading of the item does not take its place.
        // A new kind of feed ends on the stock, wherever the form was opened from (Home, the Feed screen).
        <FeedItemForm
          key={itemId ?? "new"}
          editing={entry ?? undefined}
          onRemoving={setRemoving}
          onDone={itemId ? goBack : () => router.replace("/farm/feed")}
        />
      )}
    </Screen>
  );
}

type FeedItemFormProps = {
  // The item that is corrected. Without one the form enters a new kind of feed.
  editing?: FeedItemEntry;
  onRemoving: (removing: boolean) => void;
  onDone: () => void;
};

function FeedItemForm({ editing, onRemoving, onDone }: FeedItemFormProps) {
  const { t, i18n } = useTranslation("feed");
  const { t: tSpecies } = useTranslation("species");
  const { t: tCommon } = useTranslation("common");
  const { farm } = useFarm();
  // What the stock cost is the owner's: a worker neither sees nor types it.
  const isOwner = farm?.role === "owner";
  const { createItem, correctItem, stopItem, removeItem } = useFeedWriter();

  // As this form was opened with it: only what the person changed from here is theirs to write.
  const [opened] = useState(editing);
  const [typed, setTyped] = useState<Typed>(() => ({
    name: editing?.name ?? "",
    unit: editing?.unit ?? "",
    species: editing?.species ?? "farm",
    lowStockDays: String(editing?.lowStockDays ?? usualLowStockDays),
    notes: editing?.notes ?? "",
    openingQuantity: "",
    openingCost: "",
  }));
  const [problems, setProblems] = useState<Problems>({});
  const [saving, setSaving] = useState(false);
  // The stock there is stays closed: most kinds of feed are entered before anything is bought.
  const [openingShown, setOpeningShown] = useState(false);
  // A second press that comes before the screen has drawn the first one must not save twice.
  const inFlight = useRef(false);

  const unitWords = typed.unit.trim() || "?";
  const speciesSegments: Segment<SpeciesChoice>[] = [
    { value: "farm", label: t("item.forFarm") },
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
    if (typed.unit.trim() === "") {
      found.unit = "unitRequired";
    }
    const lowStockDays = Number(typed.lowStockDays);
    if (typed.lowStockDays.trim() === "") {
      found.lowStockDays = "lowStockRequired";
    } else if (!Number.isInteger(lowStockDays) || lowStockDays < 1 || lowStockDays > mostLowStockDays) {
      found.lowStockDays = "lowStockInvalid";
    }
    const openingQuantity = typed.openingQuantity.trim() === "" ? null : quantityFrom(typed.openingQuantity);
    if (typed.openingQuantity.trim() !== "" && openingQuantity === null) {
      found.openingQuantity = "quantityInvalid";
    } else if (openingQuantity !== null && openingQuantity > largestQuantity) {
      found.openingQuantity = "quantityTooLarge";
    }
    if (Object.keys(found).length > 0) {
      // The messages can be at the start of the form: the keyboard would keep the screen on the field that has the cursor.
      Keyboard.dismiss();
      setProblems(found);
      if (found.openingQuantity) {
        setOpeningShown(true);
      }
      return;
    }
    setProblems({});

    inFlight.current = true;
    setSaving(true);
    const values = {
      name: typed.name,
      unit: typed.unit,
      species: typed.species === "farm" ? null : typed.species,
      lowStockDays,
      notes: typed.notes,
    };
    const result = opened
      ? await correctItem(opened.id, { ...values, opened })
      : await createItem(
          values,
          openingQuantity === null
            ? undefined
            : { quantity: openingQuantity, day: dayOf(new Date()), cost: isOwner && typed.openingCost !== "" ? Number(typed.openingCost) : null },
        );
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
        {editing?.stoppedOn ? <NoLongerUsed itemId={editing.id} since={editing.stoppedOn} onResumed={onDone} /> : null}
        {/* The fields that can be wrong: a message that appears under one of them is scrolled into view with them. */}
        <BroughtIntoView className="gap-3">
          <TextField
            label={t("item.name")}
            value={typed.name}
            onChangeText={(name) => type({ name }, ["name"])}
            placeholder={t("item.namePlaceholder")}
            // The first thing this screen asks: the keys are there when it opens.
            autoFocus={!editing}
            autoCapitalize="sentences"
            autoCorrect={false}
            autoComplete="off"
            maxLength={longestFeedName}
            returnKeyType="next"
            error={problems.name ? t(`item.errors.${problems.name}`) : undefined}
          />
          <View className="gap-2">
            <TextField
              label={t("item.unit")}
              value={typed.unit}
              onChangeText={(unit) => type({ unit }, ["unit"])}
              placeholder={t("item.unitPlaceholder")}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              maxLength={longestUnit}
              returnKeyType="next"
              hint={t("item.unitHint")}
              error={problems.unit ? t(`item.errors.${problems.unit}`) : undefined}
            />
            <View className="flex-row flex-wrap gap-2">
              {usualUnits.map((unit) => (
                <Button
                  key={unit}
                  variant="soft"
                  size="small"
                  label={t(`item.units.${unit}`)}
                  onPress={() => type({ unit: t(`item.units.${unit}`) }, ["unit"])}
                />
              ))}
            </View>
          </View>
          <FieldGroup label={t("item.species")}>
            <SegmentedControl
              accessibilityLabel={t("item.species")}
              segments={speciesSegments}
              value={typed.species}
              onChange={(species) => type({ species }, [])}
            />
          </FieldGroup>
          <TextField
            label={t("item.lowStockDays")}
            value={typed.lowStockDays}
            // Digits only: a number of whole days.
            onChangeText={(days) => type({ lowStockDays: days.replace(/\D/g, "").slice(0, 3) }, ["lowStockDays"])}
            keyboardType="number-pad"
            inputMode="numeric"
            autoCorrect={false}
            autoComplete="off"
            returnKeyType="done"
            maxLength={3}
            trailing={
              <AppText variant="field" color="muted" className="pr-2">
                {t("item.lowStockUnit")}
              </AppText>
            }
            hint={t("item.lowStockHint")}
            error={problems.lowStockDays ? t(`item.errors.${problems.lowStockDays}`, { max: mostLowStockDays }) : undefined}
          />
        </BroughtIntoView>
        <TextField
          label={t("item.notes")}
          optional
          value={typed.notes}
          onChangeText={(notes) => type({ notes }, [])}
          placeholder={t("item.notesPlaceholder")}
          maxLength={longestFeedNotes}
          multiline
          autoCapitalize="sentences"
        />
        {editing ? null : (
          <Disclosure
            icon="sack"
            title={t("item.opening")}
            description={t("item.openingText")}
            open={openingShown}
            onToggle={() => setOpeningShown((shown) => !shown)}>
            <BroughtIntoView className="gap-3">
              <TextField
                label={t("item.openingQuantity")}
                optional
                variant="number"
                value={typed.openingQuantity}
                onChangeText={(quantity) => type({ openingQuantity: quantityAsTyped(quantity) }, ["openingQuantity"])}
                placeholder="0"
                keyboardType="decimal-pad"
                inputMode="decimal"
                autoCorrect={false}
                autoComplete="off"
                returnKeyType="done"
                maxLength={9}
                trailing={
                  <AppText variant="heading" color="muted" className="pr-2">
                    {unitWords}
                  </AppText>
                }
                error={
                  problems.openingQuantity ? t(`item.errors.${problems.openingQuantity}`, { max: formatNumber(largestQuantity, i18n.language, 2) }) : undefined
                }
              />
              {isOwner ? (
                <TextField
                  label={t("item.openingCost")}
                  optional
                  value={typed.openingCost}
                  // Digits only: a cost is a whole number of the farm's money.
                  onChangeText={(cost) => type({ openingCost: cost.replace(/\D/g, "").slice(0, costDigits) }, [])}
                  placeholder={t("item.costPlaceholder")}
                  hint={t("item.costHint")}
                  keyboardType="number-pad"
                  inputMode="numeric"
                  autoCorrect={false}
                  autoComplete="off"
                  returnKeyType="done"
                  maxLength={costDigits}
                />
              ) : null}
            </BroughtIntoView>
          </Disclosure>
        )}
        {problems.form ? <Banner tone="danger" icon="alert" text={t(`item.errors.${problems.form}`)} /> : null}
        <View className="pt-1">
          <Button label={t("item.save")} loading={saving} onPress={() => void save()} />
        </View>
      </AboveKeyboard>
      {editing && editing.stoppedOn === null ? (
        <QuestionAtEnd
          action={t("item.stop.action")}
          hint={t("item.stop.hint")}
          question={t("item.stop.question", { name: editing.name })}
          text={t(isOwner ? "item.stop.ownerText" : "item.stop.text")}
          keep={t("item.stop.keep")}
          confirm={t("item.stop.confirm")}
          failed={t("item.stop.failed")}
          icon="sack"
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
          action={t("item.remove.action")}
          hint={t("item.remove.hint")}
          question={t("item.remove.question", { name: editing.name })}
          text={t("item.remove.text", { count: editing.movements })}
          keep={t("item.remove.keep")}
          confirm={t("item.remove.confirm")}
          failed={t("item.remove.failed")}
          icon="alert"
          onConfirm={async () => {
            onRemoving(true);
            if ((await removeItem(editing.id)).ok) {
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

// Over the form of a kind of feed the farm no longer uses: since when, and the way back into the stock.
function NoLongerUsed({ itemId, since, onResumed }: { itemId: string; since: string; onResumed: () => void }) {
  const { t, i18n } = useTranslation("feed");
  const { resumeItem } = useFeedWriter();
  const [working, setWorking] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  // A second press that comes before the screen has drawn the first one must not count.
  const inFlight = useRef(false);

  const resume = async () => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setHasFailed(false);
    setWorking(true);
    if ((await resumeItem(itemId)).ok) {
      onResumed();
      return;
    }
    inFlight.current = false;
    setWorking(false);
    setHasFailed(true);
  };

  return (
    <Card className="gap-3" testID="feed-item-stopped">
      <View className="flex-row items-center gap-3">
        <Badge tone="neutral" icon="sack" />
        <View className="flex-1">
          <AppText variant="strong">{t("stoppedSince", { date: formatNearDay(since, i18n.language, dayOf(new Date())) })}</AppText>
          <AppText variant="description" color="muted">
            {t("item.stopped.text")}
          </AppText>
        </View>
      </View>
      {hasFailed ? <Banner tone="danger" icon="alert" text={t("item.stopped.failed")} /> : null}
      <Button variant="soft" label={t("item.stopped.action")} loading={working} onPress={() => void resume()} />
    </Card>
  );
}
