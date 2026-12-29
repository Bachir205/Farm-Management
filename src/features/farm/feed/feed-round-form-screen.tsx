import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { NothingYet } from "@/features/farm/nothing-yet";
import { QuestionAtEnd } from "@/features/sheep/question-at-end";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayOf } from "@/lib/calendar-date";
import { decimalSignOf, formatNumber } from "@/lib/i18n/format";
import { useGoBack } from "@/lib/navigation";
import {
  AboveKeyboard,
  AppText,
  BackHeader,
  Banner,
  BroughtIntoView,
  Button,
  Card,
  EmptyState,
  FieldGroup,
  FormScrollView,
  IconButton,
  Screen,
  SegmentedControl,
  TextField,
  type Segment,
} from "@/lib/ui";

import { amountOf, type AmountProblem } from "./feed-amounts";
import { packsIn } from "./feed-packs";
import { largestQuantity, quantityAsTyped, quantityToType } from "./feed-quantities";
import { longestFeedNotes, type FeedItem, type FeedSpecies } from "./feed-records";
import { longestRoundName, type FeedRound } from "./feed-rounds";
import { useFeedWords } from "./feed-words";
import { useFeedItems, useFeedRound, useFeedWriter, useLastGiven } from "./use-feed";

type SpeciesChoice = "farm" | FeedSpecies;

type TypedLine = { itemId: string; name: string; unit: string; quantity: string };

type Problems = {
  name?: "nameRequired";
  lines?: "linesRequired";
  // By the feed of the line.
  quantities?: Record<string, AmountProblem>;
  form?: "changed" | "unknown";
};

const asUnit = { measure: "unit", packSize: null, animals: 0 } as const;

// A round: a new one, or one that is corrected, with its id in the address (`id`). Its name,
// which animals it is for, and the feeds that are given in it, each with how much, in the order
// in which they are given.
export function FeedRoundFormScreen() {
  const { t } = useTranslation("feed");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/farm/feed");
  const { farm } = useFarm();
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const roundId = typeof id === "string" && id !== "" ? id : null;
  const round = useFeedRound(roundId);
  const items = useFeedItems();
  // What was given of each feed the last time. It is there before the form is: a feed can be pressed at once.
  const [today] = useState(() => dayOf(new Date()));
  const lastGiven = useLastGiven(today);
  // The round is being deleted from this screen: it leaves the phone a moment
  // before the screen is left, and is then not "not found".
  const [removing, setRemoving] = useState(false);

  const reading = items === undefined || lastGiven === undefined || (roundId !== null && round === undefined);
  const gone = roundId !== null && round === null;

  return (
    <Screen>
      <BackHeader title={t(roundId ? "round.editTitle" : "round.newTitle")} subtitle={farm?.name} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {reading || (gone && removing) ? null : gone ? (
        <EmptyState icon="sack" title={t("round.gone.title")} text={t("round.gone.text")}>
          <Button variant="soft" label={t("round.gone.back")} onPress={() => router.replace("/farm/feed")} />
        </EmptyState>
      ) : items.length === 0 && !round ? (
        <NothingYet icon="sack" title={t("movement.noItems.title")} text={t("movement.noItems.text")}>
          <Button icon="plus" label={t("movement.noItems.button")} onPress={() => router.replace("/farm/feed/item")} />
        </NothingYet>
      ) : (
        <RoundForm key={roundId ?? "new"} editing={round ?? undefined} items={items} lastGiven={lastGiven} onRemoving={setRemoving} onDone={goBack} />
      )}
    </Screen>
  );
}

type RoundFormProps = {
  editing?: FeedRound;
  // The kinds of feed to choose from, by name.
  items: readonly FeedItem[];
  // How much of each was given the last time, by the feed: what a line starts with.
  lastGiven: Readonly<Record<string, number>>;
  onRemoving: (removing: boolean) => void;
  onDone: () => void;
};

function RoundForm({ editing, items, lastGiven, onRemoving, onDone }: RoundFormProps) {
  const { t, i18n } = useTranslation("feed");
  const { t: tSpecies } = useTranslation("species");
  const { t: tCommon } = useTranslation("common");
  const words = useFeedWords();
  const { keepRound, correctRound, removeRound } = useFeedWriter();
  const decimalSign = decimalSignOf(i18n.language);

  // As this form was opened with it: only what the person changed from here is theirs to write.
  const [opened] = useState(editing);
  const [name, setName] = useState(editing?.name ?? "");
  const [species, setSpecies] = useState<SpeciesChoice>(editing?.species ?? "farm");
  const [notes, setNotes] = useState(editing?.notes ?? "");
  const [lines, setLines] = useState<TypedLine[]>(() =>
    (editing?.lines ?? []).map((line) => ({
      itemId: line.itemId,
      name: line.itemName,
      unit: line.unit,
      quantity: quantityToType(line.quantity, decimalSign),
    })),
  );
  const [problems, setProblems] = useState<Problems>({});
  const [saving, setSaving] = useState(false);
  // A second press that comes before the screen has drawn the first one must not save twice.
  const inFlight = useRef(false);

  const speciesSegments: Segment<SpeciesChoice>[] = [
    { value: "farm", label: t("item.forFarm") },
    { value: "sheep", label: tSpecies("sheep"), icon: "sheep" },
    { value: "poultry", label: tSpecies("poultry"), icon: "egg", caption: tCommon("soon"), disabled: true },
  ];
  const left = items.filter((item) => !lines.some((line) => line.itemId === item.id));

  const solved = (...solvedNow: (keyof Problems)[]) =>
    setProblems((current) =>
      Object.fromEntries(Object.entries(current).filter(([problem]) => problem !== "form" && !solvedNow.includes(problem as keyof Problems))),
    );

  const add = (item: FeedItem) => {
    // A feed that was never given has none.
    const last: number | undefined = lastGiven[item.id];
    setLines((current) => [
      ...current,
      { itemId: item.id, name: item.name, unit: item.unit, quantity: last === undefined ? "" : quantityToType(last, decimalSign) },
    ]);
    solved("lines");
  };
  const move = (place: number, by: 1 | -1) =>
    setLines((current) => {
      const next = [...current];
      [next[place], next[place + by]] = [next[place + by], next[place]];
      return next;
    });

  const save = async () => {
    if (inFlight.current) {
      return;
    }
    const amounts = lines.map((line) => ({ itemId: line.itemId, said: amountOf(line.quantity, asUnit) }));
    const quantities = Object.fromEntries(amounts.flatMap(({ itemId, said }) => ("problem" in said ? [[itemId, said.problem]] : [])));
    const found: Problems = {
      ...(name.trim() === "" ? { name: "nameRequired" } : {}),
      ...(lines.length === 0 ? { lines: "linesRequired" } : {}),
      ...(Object.keys(quantities).length > 0 ? { quantities } : {}),
    };
    setProblems(found);
    if (Object.keys(found).length > 0) {
      Keyboard.dismiss();
      return;
    }
    inFlight.current = true;
    setSaving(true);
    const values = {
      name,
      species: species === "farm" ? null : species,
      notes,
      lines: amounts.flatMap(({ itemId, said }) => ("quantity" in said ? [{ itemId, quantity: said.quantity }] : [])),
    };
    const result = opened ? await correctRound(opened.id, { ...values, opened }) : await keepRound(values);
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
        <BroughtIntoView className="gap-3" when={Object.keys(problems).length > 0}>
          <TextField
            label={t("round.name")}
            value={name}
            onChangeText={(text) => {
              setName(text);
              solved("name");
            }}
            placeholder={t("round.namePlaceholder")}
            autoFocus={!editing}
            autoCapitalize="sentences"
            autoCorrect={false}
            autoComplete="off"
            maxLength={longestRoundName}
            returnKeyType="done"
            error={problems.name ? t(`round.errors.${problems.name}`) : undefined}
          />
          <FieldGroup label={t("round.lines")} error={problems.lines ? t(`round.errors.${problems.lines}`) : undefined}>
            <View className="gap-2.5">
              {lines.length > 1 ? (
                <AppText variant="description" color="muted">
                  {t("round.linesHint")}
                </AppText>
              ) : null}
              {lines.map((line, place) => {
                const pack = items.find((item) => item.id === line.itemId)?.pack ?? null;
                const said = amountOf(line.quantity, asUnit);
                return (
                  <Card key={line.itemId} padding="tight" className="gap-1" testID="round-line">
                    {/* The buttons go under a name that would have no room beside them. */}
                    <View className="flex-row flex-wrap items-center">
                      <View className="min-w-[45%] flex-1">
                        <AppText variant="strong">{line.name}</AppText>
                      </View>
                      <View className="ml-auto flex-row">
                        <IconButton
                          icon="chevron-up"
                          accessibilityLabel={t("round.up", { name: line.name })}
                          disabled={place === 0}
                          onPress={() => move(place, -1)}
                        />
                        <IconButton
                          icon="chevron-down"
                          accessibilityLabel={t("round.down", { name: line.name })}
                          disabled={place === lines.length - 1}
                          onPress={() => move(place, 1)}
                        />
                        <IconButton
                          icon="x"
                          accessibilityLabel={t("round.takeOut", { name: line.name })}
                          onPress={() => setLines((current) => current.filter((each) => each.itemId !== line.itemId))}
                        />
                      </View>
                    </View>
                    <TextField
                      label={`${line.name}, ${t("movement.quantity")}`}
                      labelHidden
                      value={line.quantity}
                      onChangeText={(text) => {
                        setLines((current) => current.map((each) => (each.itemId === line.itemId ? { ...each, quantity: quantityAsTyped(text) } : each)));
                        solved("quantities");
                      }}
                      placeholder="0"
                      keyboardType="decimal-pad"
                      inputMode="decimal"
                      autoCorrect={false}
                      autoComplete="off"
                      returnKeyType="done"
                      maxLength={9}
                      trailing={
                        <AppText variant="field" color="muted" className="shrink pr-2">
                          {line.unit}
                        </AppText>
                      }
                      hint={pack && "quantity" in said ? words.packs(packsIn(said.quantity, pack), pack) : undefined}
                      error={
                        problems.quantities?.[line.itemId]
                          ? t(`movement.errors.${problems.quantities[line.itemId]}`, { max: formatNumber(largestQuantity, i18n.language, 2) })
                          : undefined
                      }
                    />
                  </Card>
                );
              })}
              {left.length > 0 ? (
                <View className="gap-1.5">
                  <AppText variant="description" color="muted">
                    {t("round.add")}
                  </AppText>
                  <View className="flex-row flex-wrap gap-2">
                    {left.map((item) => (
                      <Button key={item.id} variant="soft" size="small" icon="plus" label={item.name} onPress={() => add(item)} />
                    ))}
                  </View>
                </View>
              ) : null}
            </View>
          </FieldGroup>
        </BroughtIntoView>
        <FieldGroup label={t("round.species")}>
          <SegmentedControl accessibilityLabel={t("round.species")} segments={speciesSegments} value={species} onChange={setSpecies} />
        </FieldGroup>
        <TextField
          label={t("round.notes")}
          optional
          value={notes}
          onChangeText={setNotes}
          placeholder={t("round.notesPlaceholder")}
          maxLength={longestFeedNotes}
          multiline
          autoCapitalize="sentences"
        />
        {problems.form ? <Banner tone="danger" icon="alert" text={t(`round.errors.${problems.form}`)} /> : null}
        <View className="pt-1">
          <Button label={t("round.save")} loading={saving} onPress={() => void save()} />
        </View>
      </AboveKeyboard>
      {editing ? (
        <QuestionAtEnd
          action={t("round.remove.action")}
          hint={t("round.remove.hint")}
          question={t("round.remove.question", { name: editing.name })}
          text={t("round.remove.text")}
          keep={t("round.remove.keep")}
          confirm={t("round.remove.confirm")}
          failed={t("round.remove.failed")}
          icon="alert"
          onConfirm={async () => {
            onRemoving(true);
            if ((await removeRound(editing.id)).ok) {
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
