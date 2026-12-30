import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { usePeopleWords } from "@/features/farm/members/use-people";
import { useSayDone } from "@/features/shell/use-say-done";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayFromParts, dayOf, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { decimalSignOf, formatNumber } from "@/lib/i18n/format";
import { useGoBack } from "@/lib/navigation";
import { AboveKeyboard, AppText, BackHeader, Banner, Button, Card, DateField, EmptyState, FormScrollView, IconButton, Screen, TextField } from "@/lib/ui";

import { amountOf, type AmountProblem } from "./feed-amounts";
import { largestQuantity, quantityAsTyped, quantityToType, toHundredths } from "./feed-quantities";
import type { FeedOverview } from "./feed-records";
import { timesGiven, turnIn, type Fed, type Portion, type RoundLine } from "./feed-rounds";
import { useFeedWords } from "./feed-words";
import { TooMuchQuestion, type TooMuch } from "./too-much";
import { useFedOn, useFeedOverview, useFeedRound, useFeedWriter, useYesterday } from "./use-feed";

// A line to give: what it is, and how much of it unless something else is typed.
type Line = Portion & Pick<RoundLine, "itemName" | "unit" | "pack">;

const asUnit = { measure: "unit", packSize: null, animals: 0 } as const;

// All that is given together on one page: the feeds of a round (`round` in the address), or
// what yesterday had. Each quantity is there already, to be changed or left out, with what is
// left of the feed after it. One press saves all of it.
export function FeedGiveScreen() {
  const { t } = useTranslation("feed");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/farm/feed");
  const { farm } = useFarm();
  const { round: asked } = useLocalSearchParams<{ round?: string | string[] }>();
  const roundId = typeof asked === "string" && asked !== "" ? asked : null;
  // The day the page was opened on: what yesterday had does not change under the finger at midnight.
  const [today] = useState(() => dayOf(new Date()));
  const round = useFeedRound(roundId);
  const yesterday = useYesterday(today);
  const overview = useFeedOverview(today);
  const fedToday = useFedOn(today);
  // It is on its way: what it gave is then no reason to say that it was given already.
  const [saved, setSaved] = useState(false);

  // The page comes with all it says: a line that came a moment later would move the rest under the finger.
  const reading = !overview || !fedToday || (roundId ? round === undefined : yesterday === undefined);
  const lines: Line[] = roundId ? (round?.lines ?? []).map((line) => ({ ...line, base: line.id, species: round?.species ?? null })) : (yesterday ?? []);

  return (
    <Screen>
      <BackHeader title={roundId ? (round?.name ?? "") : t("giving.yesterday")} subtitle={farm?.name} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {reading || saved ? null : lines.length === 0 ? (
        <EmptyState icon="sack" title={t("giving.empty.title")} text={t("giving.empty.text")}>
          <Button variant="soft" label={t("giving.empty.back")} onPress={() => router.replace("/farm/feed")} />
        </EmptyState>
      ) : (
        <GiveForm
          key={roundId ?? "yesterday"}
          name={roundId ? (round?.name ?? "") : t("giving.yesterday")}
          lines={lines}
          notes={round?.notes ?? null}
          today={today}
          overview={overview}
          fedToday={fedToday}
          onDone={() => {
            setSaved(true);
            goBack();
          }}
        />
      )}
    </Screen>
  );
}

type GiveFormProps = {
  // The round, or that it is what yesterday had.
  name: string;
  lines: readonly Line[];
  // What the round says of itself: water first, slowly.
  notes: string | null;
  today: string;
  // What is left of each feed, and what today had already.
  overview: FeedOverview;
  fedToday: readonly Fed[];
  onDone: () => void;
};

type DayProblem = "dayRequired" | "dayInvalid" | "dayInFuture";

function GiveForm({ name, lines: read, notes, today, overview, fedToday, onDone }: GiveFormProps) {
  const { t, i18n } = useTranslation("feed");
  const words = useFeedWords();
  const { byWords } = usePeopleWords();
  const { give, takeBack } = useFeedWriter();
  const sayDone = useSayDone();
  const decimalSign = decimalSignOf(i18n.language);
  // The lines as the page was opened with them: someone who corrects the round meanwhile moves nothing under the finger.
  const [lines] = useState(read);
  const [typed, setTyped] = useState<Record<string, string>>(() =>
    Object.fromEntries(lines.map((line) => [line.base, quantityToType(line.quantity, decimalSign)])),
  );
  const [leftOut, setLeftOut] = useState<Record<string, true>>({});
  const [day, setDay] = useState<DateParts>(() => partsOfDay(today));
  const [problems, setProblems] = useState<Record<string, AmountProblem>>({});
  const [dayProblem, setDayProblem] = useState<DayProblem | null>(null);
  const [formProblem, setFormProblem] = useState<"nothing" | "unknown" | null>(null);
  const [asked, setAsked] = useState(false);
  const [saving, setSaving] = useState(false);
  // A second press that comes before the screen has drawn the first one must not save twice.
  const inFlight = useRef(false);

  const chosenDay = isEmptyDate(day) ? null : dayFromParts(day);
  const thatDay = useFedOn(chosenDay ?? today);
  const fed = thatDay ?? ((chosenDay ?? today) === today ? fedToday : []);
  const given = timesGiven(lines.map(turnIn), fed, chosenDay ?? today);
  const by = given.by === null ? null : byWords([given.by]);
  // Somebody gave it, and some of what they gave has not reached this phone.
  const partlyBy = given.partly?.by ? byWords([given.partly.by]) : null;

  // A feed can be on two lines, as yesterday had it twice: what is left goes from one to the next.
  const stockOf = (itemId: string) => [...overview.stocks, ...overview.stopped].find((stock) => stock.item.id === itemId)?.stock ?? null;
  const taken = new Map<string, number>();
  const rows = lines.map((line) => {
    const out = leftOut[line.base] === true;
    const amount = amountOf(typed[line.base] ?? "", asUnit);
    const before = taken.get(line.itemId) ?? 0;
    const stock = stockOf(line.itemId);
    const quantity = !out && "quantity" in amount ? amount.quantity : 0;
    taken.set(line.itemId, toHundredths(before + quantity));
    return { line, out, amount, quantity, left: stock === null ? null : toHundredths(stock - before) };
  });
  const tooMuch: TooMuch[] = [...taken].flatMap(([itemId, quantity]) => {
    const stock = stockOf(itemId);
    const line = lines.find((each) => each.itemId === itemId);
    return line && stock !== null && quantity > Math.max(stock, 0) ? [{ name: line.itemName, unit: line.unit, left: Math.max(stock, 0), quantity }] : [];
  });

  const changed = () => {
    setAsked(false);
    setFormProblem(null);
  };

  const save = async (confirmed = false) => {
    if (inFlight.current) {
      return;
    }
    const kept = rows.filter((row) => !row.out);
    const wrong = Object.fromEntries(kept.flatMap(({ line, amount }) => ("problem" in amount ? [[line.base, amount.problem]] : [])));
    const wrongDay = isEmptyDate(day) ? "dayRequired" : chosenDay === null ? "dayInvalid" : chosenDay > dayOf(new Date()) ? "dayInFuture" : null;
    setProblems(wrong);
    setDayProblem(wrongDay);
    setFormProblem(kept.length === 0 ? "nothing" : null);
    if (Object.keys(wrong).length > 0 || wrongDay !== null || chosenDay === null || kept.length === 0) {
      Keyboard.dismiss();
      return;
    }
    if (!confirmed && tooMuch.length > 0) {
      Keyboard.dismiss();
      setAsked(true);
      return;
    }
    inFlight.current = true;
    setSaving(true);
    const result = await give(
      kept.map(({ line: { base, turn, itemId, species }, quantity }) => ({ base, turn, itemId, quantity, species })),
      chosenDay,
    );
    inFlight.current = false;
    setSaving(false);
    setAsked(false);
    if (!result.ok) {
      setFormProblem("unknown");
      return;
    }
    sayDone(t("roundNoted", { name, count: result.ids.length }), () => takeBack(result));
    onDone();
  };

  return (
    <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
      <AboveKeyboard className="gap-3">
        {given.partly ? (
          <Banner tone="warn" icon="clock" text={partlyBy ? t("giving.partlyBy", { by: partlyBy }) : t("giving.partly")} />
        ) : given.times > 0 ? (
          <Banner tone="warn" icon="alert" text={by ? t("giving.alreadyBy", { by }) : t("giving.already")} />
        ) : (
          <AppText variant="description" color="muted">
            {notes ?? t("giving.check")}
          </AppText>
        )}
        {rows.map(({ line, out, quantity, left }) =>
          out ? (
            <Card key={line.base} padding="tight" className="flex-row flex-wrap items-center gap-x-3 gap-y-1" testID="give-line-out">
              <View className="min-w-[45%] flex-1">
                <AppText variant="strong" color="muted">
                  {line.itemName}
                </AppText>
                <AppText variant="description" color="muted">
                  {t("giving.leftOut")}
                </AppText>
              </View>
              <Button
                variant="ghost"
                size="small"
                label={t("giving.putBack")}
                accessibilityLabel={t("giving.putBackOf", { name: line.itemName })}
                onPress={() => {
                  setLeftOut(({ [line.base]: _back, ...others }) => others);
                  changed();
                }}
              />
            </Card>
          ) : (
            <View key={line.base} className="flex-row items-start gap-1" testID="give-line">
              <View className="flex-1">
                <TextField
                  label={line.itemName}
                  value={typed[line.base] ?? ""}
                  onChangeText={(text) => {
                    setTyped((current) => ({ ...current, [line.base]: quantityAsTyped(text) }));
                    setProblems(({ [line.base]: _solved, ...others }) => others);
                    changed();
                  }}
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
                  hint={[
                    left === null
                      ? null
                      : t("movement.leaves", { before: words.quantity(left, line.unit), after: words.quantity(toHundredths(left - quantity), line.unit) }),
                    todayOf(line, fed, words.quantity, (already) => t("giving.today", { quantity: already })),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  error={
                    problems[line.base] ? t(`movement.errors.${problems[line.base]}`, { max: formatNumber(largestQuantity, i18n.language, 2) }) : undefined
                  }
                />
              </View>
              {/* Beside the field, under its label: the line that is not given this time. */}
              <View className="pt-7">
                <IconButton
                  icon="x"
                  accessibilityLabel={t("giving.leaveOut", { name: line.itemName })}
                  onPress={() => {
                    setLeftOut((current) => ({ ...current, [line.base]: true }));
                    changed();
                  }}
                />
              </View>
            </View>
          ),
        )}
        <DateField
          label={t("movement.day")}
          value={day}
          onChange={(next) => {
            setDay(next);
            setDayProblem(null);
            changed();
          }}
          error={dayProblem ? t(`movement.errors.${dayProblem}`) : undefined}
        />
        {formProblem ? <Banner tone="danger" icon="alert" text={t(`giving.errors.${formProblem}`)} /> : null}
        {asked ? (
          <TooMuchQuestion feeds={tooMuch} saving={saving} onChange={() => setAsked(false)} onConfirm={() => void save(true)} />
        ) : (
          <View className="pt-1">
            <Button icon="check" label={t("giving.saveAll")} loading={saving} onPress={() => void save()} />
          </View>
        )}
      </AboveKeyboard>
    </FormScrollView>
  );
}

// What the day already has of the feed of a line, from any round or by itself.
function todayOf(
  line: Line,
  fed: readonly { itemId: string; quantity: number }[],
  inWords: (quantity: number, unit: string) => string,
  say: (quantity: string) => string,
): string | null {
  const already = toHundredths(fed.filter((one) => one.itemId === line.itemId).reduce((sum, one) => sum + one.quantity, 0));
  return already > 0 ? say(inWords(already, line.unit)) : null;
}
