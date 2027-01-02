import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { NothingYet } from "@/features/farm/nothing-yet";
import { QuestionAtEnd } from "@/features/sheep/question-at-end";
import { usePeopleWords } from "@/features/farm/members/use-people";
import { useSayDone } from "@/features/shell/use-say-done";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayFromParts, dayOf, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { decimalSignOf, formatNearDay } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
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
  FilterChips,
  FormScrollView,
  Screen,
  SegmentedControl,
  TextField,
  type Segment,
  type TextFieldInput,
} from "@/lib/ui";

import { AmountField } from "./amount-field";
import { BesideTheCount } from "./beside-the-count";
import { amountOf, emptyAmount, measuredOf, type AmountProblem, type Measure, type TypedAmount } from "./feed-amounts";
import { CountCorrection } from "./feed-count-screen";
import type { FeedPack } from "./feed-packs";
import { quantityToType, toHundredths } from "./feed-quantities";
import type { GroupCounts } from "./feed-rations";
import { highestCost, longestFeedNotes, type FeedItem, type FeedMovement, type FeedOverview, type FeedSpecies, type MovementKind } from "./feed-records";
import type { Fed } from "./feed-rounds";
import { useFeedWords, useLoggedWords } from "./feed-words";
import { orderOf, placeOnDay, type Side } from "./stock-counts";
import { TooMuchQuestion } from "./too-much";
import { useFedOn, useFeedItems, useFeedMovementEntry, useFeedOverview, useFeedWriter, useGroupCounts, useLastGiven } from "./use-feed";

// Which animals a feeding is for, as the choice names it: the whole farm, or one species.
type SpeciesChoice = "farm" | FeedSpecies;

// What the form holds while someone types.
type Typed = {
  itemId: string | null;
  quantity: TypedAmount;
  day: DateParts;
  // Of the day on which the feed was counted: whether it was before that or after it.
  side: Side;
  species: SpeciesChoice;
  // Digits.
  cost: string;
  notes: string;
};

type Problems = {
  item?: "itemRequired";
  quantity?: AmountProblem;
  day?: "dayRequired" | "dayInvalid" | "dayInFuture";
  side?: "sideRequired";
  form?: "changed" | "unknown";
};

// As many digits as the highest cost has.
const costDigits = String(highestCost).length;

// A purchase, or what was given to the animals on a day: a new one, with its
// kind in the address (`kind`, and the feed in `item` when it is known), or
// one that is corrected, with its id (`id`). The feed, the quantity in its
// unit, the day, which is today unless another is typed, the animals of a
// feeding, what a purchase cost on the owner's phone, and notes.
export function FeedMovementFormScreen() {
  const { t } = useTranslation("feed");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/farm/feed");
  const { farm } = useFarm();
  const { id, kind, item, then } = useLocalSearchParams<{
    id?: string | string[];
    kind?: string | string[];
    item?: string | string[];
    then?: string | string[];
  }>();
  const movementId = typeof id === "string" && id !== "" ? id : null;
  const askedKind: MovementKind = kind === "purchase" ? "purchase" : "usage";
  const presetItemId = typeof item === "string" && item !== "" ? item : null;
  // Where a saved movement leads: back to the screen it was opened from, or to
  // the Feed screen (`then=feed`) when it was opened from the quick add sheet,
  // which has no screen of the feed under it.
  const onDone = then === "feed" ? () => router.replace("/farm/feed") : goBack;
  const items = useFeedItems();
  const entry = useFeedMovementEntry(movementId);
  // What is left and who is in the flock are of today, and so is what the form calls today.
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  const overview = useFeedOverview(today);
  const lastGiven = useLastGiven(today);
  const flock = useGroupCounts(today);
  // What the day the form opens with has already.
  const fedThen = useFedOn(entry?.day ?? today);
  // The movement is being removed from this screen: it leaves the phone a
  // moment before the screen is left, and is then not "not found".
  const [removing, setRemoving] = useState(false);

  // The form comes with all it says: a line that came a moment later would move the rest under the finger.
  const reading = !items || !overview || !lastGiven || !flock || !fedThen || (movementId !== null && entry === undefined);
  const noSuchMovement = movementId !== null && entry == null;
  const movementKind = entry?.kind ?? askedKind;
  const title = entry?.isCount
    ? t(entry.isFirst ? "count.editTitle" : "count.againEditTitle")
    : movementId
      ? t(movementKind === "purchase" ? "movement.editPurchaseTitle" : "movement.editFeedingTitle")
      : t(movementKind === "purchase" ? "movement.purchaseTitle" : "movement.feedingTitle");

  return (
    <Screen>
      <BackHeader title={title} subtitle={farm?.name} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {reading || (noSuchMovement && removing) ? null : noSuchMovement ? (
        <EmptyState icon="sack" title={t("movement.gone.title")} text={t("movement.gone.text")}>
          <Button variant="soft" label={t("movement.gone.back")} onPress={() => router.replace("/farm/feed/history")} />
        </EmptyState>
      ) : items.length === 0 && !entry ? (
        // Nothing to record a movement of yet: the feed comes first.
        <NothingYet icon="sack" title={t("movement.noItems.title")} text={t("movement.noItems.text")}>
          <Button icon="plus" label={t("movement.noItems.button")} onPress={() => router.replace("/farm/feed/item")} />
        </NothingYet>
      ) : entry?.isCount ? (
        <CountCorrection key={entry.id} count={entry} onRemoving={setRemoving} onDone={onDone} />
      ) : (
        // The form keeps what is typed: a new reading does not take its place.
        <MovementForm
          key={movementId ?? "new"}
          kind={movementKind}
          items={items}
          today={today}
          overview={overview}
          lastGiven={lastGiven}
          flock={flock}
          fedThen={fedThen}
          editing={entry ?? undefined}
          presetItemId={presetItemId}
          onRemoving={setRemoving}
          onDone={onDone}
        />
      )}
    </Screen>
  );
}

type MovementFormProps = {
  kind: MovementKind;
  // The kinds of feed to choose from, by name.
  items: FeedItem[];
  today: string;
  // What is left of each feed, how much of it was given the last time, and the flock, group by group.
  overview: FeedOverview;
  lastGiven: Record<string, number>;
  flock: GroupCounts;
  // What was given on the day the form opens with.
  fedThen: readonly Fed[];
  // The movement that is corrected. Without one the form records a new one.
  editing?: FeedMovement;
  presetItemId: string | null;
  onRemoving: (removing: boolean) => void;
  onDone: () => void;
};

// A feed as the form needs it: one that is gone from the choice is known by its movement alone.
type Choice = Pick<FeedItem, "id" | "name" | "unit"> & { pack: FeedPack | null; species: FeedSpecies | null };

function MovementForm({ kind, items, today, overview, lastGiven, flock, fedThen, editing, presetItemId, onRemoving, onDone }: MovementFormProps) {
  const { t, i18n } = useTranslation("feed");
  const { t: tSpecies } = useTranslation("species");
  const { t: tCommon } = useTranslation("common");
  const words = useFeedWords();
  const { farm } = useFarm();
  // What a purchase cost is the owner's: a worker neither sees nor types it.
  const isOwner = farm?.role === "owner";
  const { fedOn, record, takeBack, correctMovement, removeMovement } = useFeedWriter();
  const sayDone = useSayDone();
  // The sign a person of this language types between the units and their hundredths.
  const decimalSign = decimalSignOf(i18n.language);
  // A movement that is corrected keeps its feed, even one that is gone from the choice.
  const choices: Choice[] =
    editing && !items.some((item) => item.id === editing.itemId)
      ? [...items, { id: editing.itemId, name: editing.itemName, unit: editing.unit, pack: null, species: editing.species }]
      : items;
  // A purchase is most often said in bags, and a feeding as it was weighed.
  const measureFor = (item: Choice | undefined, before: Measure): Measure =>
    before === "head" ? "head" : item?.pack ? (kind === "purchase" ? "pack" : before) : "unit";

  // As this form was opened with it: only what the person changed from here is theirs to write.
  const [opened] = useState(editing);
  const [typed, setTyped] = useState<Typed>(() => {
    const firstItem = editing?.itemId ?? presetItemId ?? (items.length === 1 ? items[0].id : null);
    const chosen = choices.find((item) => item.id === firstItem);
    return {
      itemId: firstItem,
      quantity: editing
        ? { ...emptyAmount, amount: quantityToType(editing.quantity, decimalSign) }
        : { ...emptyAmount, measure: measureFor(chosen, emptyAmount.measure) },
      // Most often a feeding is noted the day it is given: today is there, to be changed.
      day: partsOfDay(editing ? editing.day : today),
      side: editing?.place === "before" || editing?.place === "after" ? editing.place : "unsaid",
      species: editing ? (editing.species ?? "farm") : (chosen?.species ?? "farm"),
      cost: editing?.cost == null ? "" : String(editing.cost),
      notes: editing?.notes ?? "",
    };
  });
  const [problems, setProblems] = useState<Problems>({});
  // Which button is at work. The other one waits.
  const [saving, setSaving] = useState<"one" | "another" | null>(null);
  // The button that was pressed for more than what is left: a question stands in the place of both.
  const [asked, setAsked] = useState<"one" | "another" | null>(null);
  // What "Save and add another" has just saved, said under the header.
  const [saved, setSaved] = useState<{ words: string; times: number } | null>(null);
  // A second press that comes before the screen has drawn the first one must not save twice.
  const inFlight = useRef(false);
  const quantityInput = useRef<TextFieldInput>(null);

  // After "Save and add another" the cursor goes back to the quantity, once the
  // emptied form is drawn: the next quantity is typed without another press.
  const savedTimes = saved?.times ?? 0;
  useEffect(() => {
    if (savedTimes > 0) {
      quantityInput.current?.focus();
    }
  }, [savedTimes]);

  const chosenItem = choices.find((item) => item.id === typed.itemId) ?? null;
  const pack = chosenItem?.pack ?? null;
  const unitWords = chosenItem?.unit ?? "?";
  const forSheep = kind === "usage" && chosenItem?.species !== "poultry" && typed.species !== "poultry";
  // What is said beside the fields is of the day that was chosen. While it is typed, nothing is.
  const chosenDay = isEmptyDate(typed.day) ? null : dayFromParts(typed.day);
  const isPast = chosenDay !== null && chosenDay < today;
  const measured = measuredOf(typed.quantity, pack, flock, isPast);
  const amount = amountOf(typed.quantity.amount, measured);
  // What that day has of the feed already, but for the feeding that is corrected here.
  const thatDay = useFedOn(chosenDay ?? today) ?? (chosenDay === (editing?.day ?? today) ? fedThen : undefined);
  const ofThisFeed = (fed: readonly Fed[]) => fed.filter((one) => one.itemId === typed.itemId && one.id !== editing?.id);
  const others = kind === "usage" && chosenDay !== null ? ofThisFeed(thatDay ?? []) : [];
  const logged = useLoggedWords(chosenDay ?? today, today);
  const { byWords } = usePeopleWords();
  const givers = [...new Set(others.map((one) => one.doneBy))].filter((by) => by !== null);
  const loggedAlready = toHundredths(others.reduce((sum, one) => sum + one.quantity, 0));
  // What is left without this entry, which already counts when it is corrected.
  const stocked = [...overview.stocks, ...overview.stopped].find((stock) => stock.item.id === typed.itemId);
  const counted = !editing || editing.place !== "after" ? 0 : editing.refused ? (editing.farmHas ?? 0) : editing.quantity;
  const left = stocked?.stock == null ? null : toHundredths(stocked.stock + (kind === "usage" ? counted : -counted));
  // What was counted had it already, or it changes what is left. An entry that nobody could place asks for an answer.
  const lastCount = stocked?.count ?? null;
  const isUnplaced = editing?.place === "unknown" && chosenDay === editing.day;
  const beside = placeOnDay(lastCount, chosenDay, { side: typed.side, today: isUnplaced ? "" : today });
  const speciesSegments: Segment<SpeciesChoice>[] = [
    { value: "farm", label: t("movement.forFarm") },
    { value: "sheep", label: tSpecies("sheep"), icon: "sheep" },
    { value: "poultry", label: tSpecies("poultry"), icon: "egg", caption: tCommon("soon"), disabled: true },
  ];

  // A message goes away as soon as the person changes what it was about, and so does a question about the quantity.
  const type = (change: Partial<Typed>, solved: (keyof Problems)[]) => {
    setTyped((current) => ({ ...current, ...change }));
    setAsked(null);
    setProblems((current) => {
      const left = { ...current };
      for (const problem of [...solved, "form" as const]) {
        delete left[problem];
      }
      return left;
    });
  };

  const chooseItem = (itemId: string) => {
    const item = choices.find((candidate) => candidate.id === itemId);
    const measure = measureFor(item, typed.quantity.measure);
    // The animals of a feeding follow the feed that was chosen, until they are chosen themselves. A number that was
    // typed for the packs of another feed says nothing of this one.
    type(
      {
        itemId,
        side: editing ? typed.side : "unsaid",
        species: editing ? typed.species : (item?.species ?? "farm"),
        quantity: { ...typed.quantity, measure, packSize: null, amount: measure === typed.quantity.measure ? typed.quantity.amount : "" },
      },
      ["item", "quantity", "side"],
    );
  };

  const save = async (andAnother: boolean, confirmed = false) => {
    if (inFlight.current) {
      return;
    }
    const found: Problems = {};
    if (typed.itemId === null) {
      found.item = "itemRequired";
    }
    if ("problem" in amount) {
      found.quantity = amount.problem;
    }
    const day = isEmptyDate(typed.day) ? null : dayFromParts(typed.day);
    if (isEmptyDate(typed.day)) {
      found.day = "dayRequired";
    } else if (day === null) {
      found.day = "dayInvalid";
    } else if (day > dayOf(new Date())) {
      // Days written this way compare as texts.
      found.day = "dayInFuture";
    }
    if (beside.asks && beside.place === "unknown") {
      found.side = "sideRequired";
    }
    if (typed.itemId === null || "problem" in amount || day === null || Object.keys(found).length > 0) {
      // The messages are at the start of the form: the keyboard would keep the screen on the field that has the cursor.
      Keyboard.dismiss();
      setProblems(found);
      return;
    }
    setProblems({});
    const { quantity } = amount;
    // What that day has is read a moment after the day was chosen, and a press that comes before waits for it. When
    // the feed was given that day already nothing is saved: the screen says so now, and the button is another one.
    if (kind === "usage" && !opened && thatDay === undefined) {
      inFlight.current = true;
      setSaving(andAnother ? "another" : "one");
      const already = await fedOn(day);
      inFlight.current = false;
      setSaving(null);
      if (ofThisFeed(already).length > 0) {
        return;
      }
    }
    // More than what is left is asked about, but not when a correction makes it less, nor of what was gone before the last count.
    if (kind === "usage" && !confirmed && beside.place === "after" && left !== null && quantity > Math.max(left, 0) && quantity > (opened?.quantity ?? 0)) {
      Keyboard.dismiss();
      setAsked(andAnother ? "another" : "one");
      return;
    }

    inFlight.current = true;
    setSaving(andAnother ? "another" : "one");
    // A correction says where it belongs only when that is another place, or another day.
    const isWhereItWas = opened !== undefined && day === opened.day && (!beside.asks || beside.place === opened.place);
    const values = {
      quantity,
      day,
      ...(isWhereItWas ? {} : { order: orderOf(beside, day, today) }),
      // So much for each ewe is for the sheep, whatever the feed is for.
      species: typed.quantity.measure === "head" ? ("sheep" as const) : typed.species === "farm" ? null : typed.species,
      notes: typed.notes,
      cost: kind === "purchase" && isOwner ? (typed.cost === "" ? null : Number(typed.cost)) : undefined,
    };
    const noted = opened ? null : await record(typed.itemId, kind, values);
    const result = opened ? await correctMovement(opened.id, { ...values, opened }) : noted;
    inFlight.current = false;
    setSaving(null);
    setAsked(null);

    if (!result?.ok) {
      setProblems({ form: result?.error === "changed" ? "changed" : "unknown" });
      return;
    }
    if (andAnother) {
      // The feed, the day, the animals and the way to count stay: the next entry is often the same but for its quantity.
      setTyped((current) => ({ ...current, quantity: { ...current.quantity, amount: "", heads: "", packSize: null }, cost: "", notes: "" }));
      setSaved((before) => ({ words: `${chosenItem?.name ?? ""} ${words.quantity(quantity, unitWords)}`, times: (before?.times ?? 0) + 1 }));
      return;
    }
    if (noted?.ok) {
      sayDone(logged.noted(chosenItem?.name ?? "", words.quantity(quantity, unitWords)), () => takeBack(noted));
    }
    onDone();
  };

  const whatItIs = editing ? `${editing.itemName} ${words.quantity(editing.quantity, editing.unit)}` : "";
  // What one kilogram and one bag come to, while the cost of a purchase is typed.
  const price = "quantity" in amount && Number(typed.cost) > 0 ? Number(typed.cost) / amount.quantity : null;

  return (
    <>
      {saved === null ? null : (
        // Under the header, outside the scrolling: it is in view wherever the form is.
        <View className="px-5 py-1.5">
          <Banner tone="neutral" icon="check-circle" text={t("movement.saved", { what: saved.words })} />
        </View>
      )}
      <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
        <AboveKeyboard className="gap-3">
          {/* The fields that can be wrong: a message that appears under one of them is scrolled into view with them. */}
          <BroughtIntoView className="gap-3" when={Object.keys(problems).length > 0}>
            <FieldGroup label={t("movement.item")} error={problems.item ? t(`movement.errors.${problems.item}`) : undefined}>
              <FilterChips
                accessibilityLabel={t("movement.chooseItem")}
                filters={choices.map((item) => ({ value: item.id, label: item.name }))}
                value={typed.itemId ?? ""}
                onChange={chooseItem}
              />
            </FieldGroup>
            {/* The day comes before the quantity: who was fed, and what was noted already, are of that day. */}
            <View className="gap-1.5">
              <DateField
                label={t("movement.day")}
                value={typed.day}
                // How many were fed was said of the day before this one, and so was where it was beside the count.
                onChange={(day) => type({ day, side: "unsaid", quantity: { ...typed.quantity, heads: "" } }, ["day", "side"])}
                error={problems.day ? t(`movement.errors.${problems.day}`) : undefined}
              />
              {others.length > 0 ? (
                <AppText variant="description" testID="logged-already">
                  {logged.amount(words.quantity(loggedAlready, unitWords), byWords(givers))}
                </AppText>
              ) : null}
            </View>
            {beside.asks && lastCount ? (
              <BesideTheCount
                count={lastCount}
                unit={unitWords}
                today={today}
                place={beside.place}
                onChange={(side) => type({ side }, ["side"])}
                isMissing={problems.side !== undefined}
              />
            ) : null}
            <AmountField
              kind={kind}
              feed={chosenItem}
              typed={typed.quantity}
              onType={(change) => type({ quantity: { ...typed.quantity, ...change } }, ["quantity"])}
              counts={forSheep ? flock : null}
              pastDay={isPast ? formatNearDay(chosenDay, i18n.language, today) : null}
              stock={left}
              keeps={
                beside.place === "before" && lastCount && left !== null
                  ? t("count.place.keeps", { left: words.quantity(left, unitWords), date: formatNearDay(lastCount.day, i18n.language, today) })
                  : beside.place === "unknown" && left !== null
                    ? t("movement.left", { quantity: words.both(left, unitWords, pack) })
                    : null
              }
              lastGiven={editing || typed.itemId === null ? undefined : lastGiven[typed.itemId]}
              problem={problems.quantity}
              // The one number this screen asks: the number keys are there when it opens, once the feed is known.
              autoFocus={!editing && typed.itemId !== null}
              inputRef={quantityInput}
            />
          </BroughtIntoView>
          {kind === "usage" && typed.quantity.measure !== "head" ? (
            <FieldGroup label={t("movement.species")}>
              <SegmentedControl
                accessibilityLabel={t("movement.species")}
                segments={speciesSegments}
                value={typed.species}
                onChange={(species) => type({ species }, [])}
              />
            </FieldGroup>
          ) : null}
          {kind === "purchase" && isOwner ? (
            <TextField
              label={t("movement.cost")}
              optional
              value={typed.cost}
              // Digits only: a cost is a whole number of the farm's money.
              onChangeText={(cost) => type({ cost: cost.replace(/\D/g, "").slice(0, costDigits) }, [])}
              placeholder={t("movement.costPlaceholder")}
              hint={
                price === null
                  ? t("movement.costHint")
                  : t("movement.priceOfIt", { prices: words.prices(price, unitWords, pack && { ...pack, size: measured.packSize ?? pack.size }) })
              }
              keyboardType="number-pad"
              inputMode="numeric"
              autoCorrect={false}
              autoComplete="off"
              returnKeyType="done"
              maxLength={costDigits}
            />
          ) : null}
          <TextField
            label={t("movement.notes")}
            optional
            value={typed.notes}
            onChangeText={(notes) => type({ notes }, [])}
            placeholder={t("movement.notesPlaceholder")}
            maxLength={longestFeedNotes}
            multiline
            autoCapitalize="sentences"
          />
          {problems.form ? <Banner tone="danger" icon="alert" text={t(`movement.errors.${problems.form}`)} /> : null}
          {asked && chosenItem && "quantity" in amount ? (
            <TooMuchQuestion
              feeds={[{ name: chosenItem.name, unit: chosenItem.unit, left: Math.max(left ?? 0, 0), quantity: amount.quantity }]}
              saving={saving !== null}
              onChange={() => {
                setAsked(null);
                quantityInput.current?.focus();
              }}
              onConfirm={() => void save(asked === "another", true)}
            />
          ) : (
            <View className="gap-1 pt-1">
              {/* A second feeding of a day is one more, and a correction is none: the button says which it is. */}
              <Button
                label={!editing && others.length > 0 ? logged.another : t("movement.save")}
                loading={saving === "one"}
                disabled={saving === "another"}
                onPress={() => void save(false)}
              />
              {editing ? null : (
                <Button
                  variant="ghost"
                  label={t("movement.saveAndAdd")}
                  loading={saving === "another"}
                  disabled={saving === "one"}
                  onPress={() => void save(true)}
                />
              )}
            </View>
          )}
        </AboveKeyboard>
        {editing ? (
          <QuestionAtEnd
            action={t("movement.remove.action")}
            hint={t("movement.remove.hint")}
            question={t("movement.remove.question", { what: whatItIs })}
            text={t("movement.remove.text")}
            keep={t("movement.remove.keep")}
            confirm={t("movement.remove.confirm")}
            failed={t("movement.remove.failed")}
            icon="alert"
            onConfirm={async () => {
              onRemoving(true);
              if ((await removeMovement(editing.id)).ok) {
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
