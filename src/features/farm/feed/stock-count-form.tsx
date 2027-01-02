import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { QuestionAtEnd } from "@/features/sheep/question-at-end";
import { useSayDone } from "@/features/shell/use-say-done";
import { dayFromParts, dayOf, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { decimalSignOf, formatNumber } from "@/lib/i18n/format";
import { AboveKeyboard, AppText, Banner, BroughtIntoView, Button, DateField, FormScrollView, TextField } from "@/lib/ui";

import { countFrom, largestQuantity, quantityAsTyped, quantityToType, toHundredths } from "./feed-quantities";
import { useFeedWords } from "./feed-words";
import type { InItsDay, Place } from "./stock-counts";

type Problems = {
  quantity?: "quantityRequired" | "quantityInvalid" | "quantityTooLarge";
  day?: "dayRequired" | "dayInvalid" | "dayInFuture";
  form?: "known" | "changed" | "unknown";
};

// A count that was noted, for the form that corrects it.
type Correction = {
  // Nothing where nobody can tell any more how much it was: the person says it again.
  onHand: number | null;
  day: string;
  // It has a moment in its day: what was used after it on that day comes off it.
  hasMoment: boolean;
  // Another count came after it, or some was bought since: what is left now is not what was counted here less what was used.
  isNotTheLast: boolean;
  // Takes it away, for good. The screen is told before: the count leaves the phone a moment before the screen is left.
  onRemove: () => Promise<{ ok: boolean }>;
  onRemoving: (removing: boolean) => void;
};

type StockCountFormProps = {
  // The feed or the supply, and how it is counted.
  name: string;
  unit: string;
  // What was used of it, when, and whether that was after the last count: it comes off that one.
  used: readonly { day: string; quantity: number; place?: Place }[];
  // Something is known of this stock already: somebody looks at it once more.
  isAgain: boolean;
  onSave: (onHand: number, day: string, order?: InItsDay) => Promise<{ ok: true } | { ok: false; error: string }>;
  onDone: () => void;
} & (
  | {
      // Takes the count back, right after it was noted.
      onUndo: () => Promise<{ ok: boolean }>;
      // The form of a purchase, for whoever has just bought it: that says what there is too, with what it cost.
      onBought?: () => void;
      editing?: undefined;
    }
  | { editing: Correction; onUndo?: undefined; onBought?: undefined }
);

// A count of a stock: how much of it there is, on a day. It is no purchase, and nothing at all can
// be counted too, which a button of its own says. Until somebody has done this first, what is left
// is not known, and nobody is alarmed about it. Whoever does it again says what they see, whatever
// was noted before. With `editing`, a count that was noted is corrected, or taken away.
export function StockCountForm({ name, unit, used, isAgain, onSave, onUndo, onBought, onDone, editing }: StockCountFormProps) {
  const { t, i18n } = useTranslation("feed");
  const words = useFeedWords();
  const sayDone = useSayDone();
  // As the form was opened with it: a reading that comes later does not take the place of what is typed.
  const [typed, setTyped] = useState(() => (editing?.onHand == null ? "" : quantityToType(editing.onHand, decimalSignOf(i18n.language))));
  const [day, setDay] = useState<DateParts>(() => partsOfDay(editing?.day ?? dayOf(new Date())));
  const [problems, setProblems] = useState<Problems>({});
  const [saving, setSaving] = useState<"count" | "nothing" | null>(null);
  // A second press that comes before the screen has drawn the first one must not save twice.
  const inFlight = useRef(false);

  const onHand = countFrom(typed);
  const today = dayOf(new Date());
  const countedOn = isEmptyDate(day) ? null : dayFromParts(day);
  // On the day it was noted for, it stays where it is there. For another day it is of now, or of the end of that day.
  const isItsDay = editing !== undefined && countedOn === editing.day;
  const isEndOfDay = countedOn !== null && (isItsDay ? !editing.hasMoment : countedOn < today);
  const since =
    countedOn === null
      ? 0
      : toHundredths(
          used
            .filter((usage) => usage.day > countedOn || (isItsDay && usage.day === countedOn && usage.place === "after"))
            .reduce((sum, usage) => sum + usage.quantity, 0),
        );

  const save = async (which: "count" | "nothing") => {
    if (inFlight.current) {
      return;
    }
    const quantity = which === "nothing" ? 0 : onHand;
    const found: Problems = {};
    if (quantity === null) {
      found.quantity = typed.trim() === "" ? "quantityRequired" : "quantityInvalid";
    } else if (quantity > largestQuantity) {
      found.quantity = "quantityTooLarge";
    }
    if (isEmptyDate(day)) {
      found.day = "dayRequired";
    } else if (countedOn === null) {
      found.day = "dayInvalid";
    } else if (countedOn > dayOf(new Date())) {
      found.day = "dayInFuture";
    }
    if (quantity === null || countedOn === null || Object.keys(found).length > 0) {
      Keyboard.dismiss();
      setProblems(found);
      return;
    }
    setProblems({});
    inFlight.current = true;
    setSaving(which);
    const result = await onSave(quantity, countedOn, isItsDay ? undefined : countedOn < dayOf(new Date()) ? "unknown" : "now");
    inFlight.current = false;
    setSaving(null);
    if (!result.ok) {
      Keyboard.dismiss();
      setProblems({ form: result.error === "known" || result.error === "changed" ? result.error : "unknown" });
      return;
    }
    if (onUndo) {
      sayDone(t(isAgain ? "count.againSaved" : "count.saved", { name, quantity: words.quantity(quantity, unit) }), onUndo);
    }
    onDone();
  };

  return (
    <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
      <AboveKeyboard className="gap-3">
        <View className="gap-0.5">
          <AppText variant="subtitle" accessibilityRole="header">
            {t(editing ? "count.counted" : isAgain ? "count.now" : "count.first")}
          </AppText>
          <AppText color="muted">{t(isAgain && !editing ? "count.againText" : "count.text")}</AppText>
        </View>
        {editing?.onHand === null ? <Banner tone="warn" icon="info" text={t("count.toConfirmText")} /> : null}
        <BroughtIntoView className="gap-3" when={Object.keys(problems).length > 0}>
          <TextField
            label={t("count.quantity")}
            variant="number"
            value={typed}
            onChangeText={(quantity) => {
              setTyped(quantityAsTyped(quantity));
              setProblems(({ day: dayProblem }) => (dayProblem ? { day: dayProblem } : {}));
            }}
            placeholder={t("count.placeholder")}
            keyboardType="decimal-pad"
            inputMode="decimal"
            autoFocus={!editing}
            autoCorrect={false}
            autoComplete="off"
            returnKeyType="done"
            maxLength={9}
            trailing={
              <AppText variant="heading" color="muted" className="shrink pr-2">
                {unit}
              </AppText>
            }
            error={problems.quantity ? t(`count.errors.${problems.quantity}`, { max: formatNumber(largestQuantity, i18n.language, 2) }) : undefined}
          />
          <DateField
            label={t("count.day")}
            value={day}
            onChange={(parts) => {
              setDay(parts);
              setProblems(({ quantity }) => (quantity ? { quantity } : {}));
            }}
            error={problems.day ? t(`count.errors.${problems.day}`) : undefined}
          />
        </BroughtIntoView>
        {isEndOfDay ? (
          <AppText variant="description" color="muted" testID="count-end-of-day">
            {t("count.endOfDay")}
          </AppText>
        ) : null}
        {onHand !== null && since > 0 && !editing?.isNotTheLast ? (
          <AppText variant="description" color="muted" testID="count-leaves">
            {t("count.leaves", { used: words.quantity(since, unit), left: words.quantity(toHundredths(onHand - since), unit) })}
          </AppText>
        ) : null}
        <Banner tone="neutral" icon="info" text={t("count.noPurchase")} />
        {problems.form ? <Banner tone={problems.form === "unknown" ? "danger" : "warn"} icon="alert" text={t(`count.errors.${problems.form}`)} /> : null}
        <View className="gap-2.5 pt-1">
          <Button
            label={t(editing ? "movement.save" : isAgain ? "count.againSave" : "count.save")}
            loading={saving === "count"}
            disabled={saving === "nothing"}
            onPress={() => void save("count")}
          />
          {/* Beside a quantity that was typed, it would say something else than the field does. */}
          {!editing && (typed.trim() === "" || onHand === 0) ? (
            <Button
              variant="soft"
              label={t("count.nothing")}
              loading={saving === "nothing"}
              disabled={saving === "count"}
              onPress={() => void save("nothing")}
            />
          ) : null}
          {onBought ? <Button variant="ghost" label={t("count.bought")} disabled={saving !== null} onPress={onBought} /> : null}
        </View>
      </AboveKeyboard>
      {editing ? (
        <QuestionAtEnd
          action={t("count.remove.action")}
          hint={t("movement.remove.hint")}
          question={t(isAgain ? "count.remove.againQuestion" : "count.remove.question", { name })}
          text={t(isAgain ? "count.remove.againText" : "count.remove.text")}
          keep={t("movement.remove.keep")}
          confirm={t("movement.remove.confirm")}
          failed={t("movement.remove.failed")}
          icon="alert"
          onConfirm={async () => {
            editing.onRemoving(true);
            if ((await editing.onRemove()).ok) {
              onDone();
              return true;
            }
            editing.onRemoving(false);
            return false;
          }}
        />
      ) : null}
    </FormScrollView>
  );
}
