import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { SyncBanner } from "@/features/sync/sync-banner";
import { dayOf } from "@/lib/calendar-date";
import { formatNearDay, formatNumber, formatSigned } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus, usePhoneBackButton } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import {
  AboveKeyboard,
  AppText,
  BackHeader,
  Badge,
  Banner,
  BroughtIntoView,
  Button,
  Card,
  FormScrollView,
  Icon,
  Screen,
  TextField,
  type TextFieldInput,
} from "@/lib/ui";

import { SheepPicker } from "./sheep-picker";
import { titleOf, useStageWords } from "./sheep-words";
import { useFlock } from "./use-flock";
import { useNoteWeight, useWeighing } from "./use-weights";
import { changeBetween, heaviestKg, inSessionOrder, isFarFrom, kilogramsFrom, weightAsTyped, type WeighingAnimal } from "./weight-records";

// A weighing session: the flock goes over the scale one animal after the
// other, on the same day. The list has the animals still to weigh first, found
// by typing a tag number or a name; a press on one asks its weight, and "Save
// and choose next animal" comes back to the list with the cursor in the search, the
// weight that was saved over it. The next animal is chosen by the person, never by the app. What
// is weighed is counted from the weights of the day, so the session is found
// again as it was left, and a weight noted from a profile counts too. An
// animal that is done can be picked again: its weight of the day is corrected.
export function WeighingScreen() {
  const { t, i18n } = useTranslation("sheep");
  const goBack = useGoBack("/animals");
  // The day of the session: today, read when the screen comes into view.
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  const animals = useWeighing(today);
  // The animal on the scale.
  const [weighing, setWeighing] = useState<string | null>(null);
  // The one that was weighed last in this session. Its weight is read where it is kept: taken back, it is not said any more.
  const [lastWeighed, setLastWeighed] = useState<string | null>(null);
  const saved = lastWeighed === null ? undefined : animals?.find((animal) => animal.id === lastWeighed && animal.weighed !== null);
  // An animal that left the flock meanwhile (sold on another phone) is no longer on the scale.
  const current = weighing === null ? null : (animals?.find((animal) => animal.id === weighing) ?? null);
  const kg = (value: number) => t("weight", { weight: formatNumber(value, i18n.language) });

  return (
    <Screen>
      {current ? (
        <WeighOne
          key={current.id}
          animal={current}
          today={today}
          onSaved={() => {
            setLastWeighed(current.id);
            setWeighing(null);
          }}
          onClose={() => setWeighing(null)}
        />
      ) : (
        <SheepPicker
          title={t("weights.session.title")}
          subtitle={
            animals
              ? t("weights.session.progress", {
                  date: formatNearDay(today, i18n.language, today),
                  count: animals.filter((animal) => animal.weighed !== null).length,
                  total: animals.length,
                })
              : undefined
          }
          banner={
            <>
              <SyncBanner />
              {saved?.weighed ? (
                <View className="px-5 py-1.5" testID="last-weighed">
                  <Banner
                    tone="neutral"
                    icon="check-circle"
                    text={t("weights.session.last", { animal: titleOf(saved), weight: kg(saved.weighed.kilograms) })}
                  />
                </View>
              ) : null}
            </>
          }
          animals={animals ? inSessionOrder(animals) : undefined}
          today={today}
          // The next animal is found by typing its tag number: the keys are there.
          autoFocus
          trailingOf={(animal) => {
            const weighed = animal.weighed;
            if (!weighed) {
              return undefined;
            }
            const change = animal.before ? changeBetween(weighed.kilograms, animal.before.kilograms) : null;
            return (
              <View className="items-end">
                <View className="flex-row items-center gap-1.5">
                  <Icon name="check-circle" size={18} color={colors.primary} />
                  <AppText variant="strong">{kg(weighed.kilograms)}</AppText>
                </View>
                <AppText variant="description" color={change !== null && change > 0 ? "primary" : "muted"}>
                  {change === null ? t("weights.session.done") : t("weight", { weight: formatSigned(change, i18n.language) })}
                </AppText>
              </View>
            );
          }}
          onPick={(animal) => setWeighing(animal.id)}
          onClose={goBack}
        />
      )}
    </Screen>
  );
}

// The list to pick one animal of the flock from, for one weight: what the
// "Weight" of the quick add sheet opens. A press on an animal opens the form
// of a new weight in the place of this list.
export function PickToWeighScreen() {
  const { t } = useTranslation("sheep");
  const router = useRouter();
  const goBack = useGoBack("/animals");
  const { animals } = useFlock();
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));

  return (
    <Screen>
      <SheepPicker
        title={t("weights.session.pickTitle")}
        banner={<SyncBanner />}
        // A weight is noted for an animal of the flock that is not waiting for the server.
        animals={animals?.filter((animal) => animal.status === "alive" && animal.refused === null)}
        today={today}
        autoFocus
        onPick={(animal) => router.replace({ pathname: "/animals/sheep/weight", params: { id: animal.id } })}
        onClose={goBack}
      />
    </Screen>
  );
}

type Problem = "required" | "invalid" | "tooHeavy" | "unknown";

// One animal on the scale: its weight, in one large number. Under it, the
// weighing before and what the weight typed changes. "Save and choose next animal"
// notes it for the day of the session and gives the list back. When that fails,
// the animal and what was typed stay.
function WeighOne({ animal, today, onSaved, onClose }: { animal: WeighingAnimal; today: string; onSaved: () => void; onClose: () => void }) {
  const { t, i18n } = useTranslation("sheep");
  const { t: tCommon } = useTranslation("common");
  const language = i18n.language;
  const stageWords = useStageWords();
  const note = useNoteWeight();

  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);
  // The question about a weight that is far from the weighing before. It is asked once.
  const [asking, setAsking] = useState(false);
  // A second press that comes before the screen has drawn the first one must not save twice.
  const inFlight = useRef(false);
  const weightInput = useRef<TextFieldInput>(null);
  // The arrow of the header and the phone's back button lead to the list, with nothing noted.
  usePhoneBackButton(onClose);

  const kilograms = kilogramsFrom(typed);
  const before = animal.before;
  const kg = (value: number) => t("weight", { weight: formatNumber(value, language) });

  const type = (text: string) => {
    setTyped(weightAsTyped(text));
    setAsking(false);
    setProblem(null);
  };

  const save = async (farIsMeant: boolean) => {
    if (inFlight.current) {
      return;
    }
    const found: Problem | null = typed.trim() === "" ? "required" : kilograms === null ? "invalid" : kilograms > heaviestKg ? "tooHeavy" : null;
    if (kilograms === null || found !== null) {
      setAsking(false);
      setProblem(found);
      return;
    }
    setProblem(null);
    if (!farIsMeant && before && isFarFrom(kilograms, before.kilograms)) {
      // The question takes the place of the button, under the keyboard if it stayed open.
      Keyboard.dismiss();
      setAsking(true);
      return;
    }

    inFlight.current = true;
    setSaving(true);
    const result = await note(animal, { day: today, kilograms }, animal.weighed?.kilograms ?? null);
    inFlight.current = false;
    setSaving(false);

    if (!result.ok) {
      setAsking(false);
      setProblem("unknown");
      return;
    }
    onSaved();
  };

  // Under the field: what the weight typed changes, or the weighing to compare it with.
  const hint =
    kilograms !== null && before
      ? t("weights.changeSince", {
          change: formatSigned(changeBetween(kilograms, before.kilograms), language),
          date: formatNearDay(before.day, language, today),
        })
      : before
        ? t("weights.previous", { weight: kg(before.kilograms), date: formatNearDay(before.day, language, today) })
        : undefined;

  return (
    <>
      <BackHeader title={titleOf(animal)} subtitle={stageWords(animal, today)} backLabel={tCommon("back")} onBack={onClose} />
      <SyncBanner />
      <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
        <AboveKeyboard className="gap-3">
          <TextField
            ref={weightInput}
            label={t("weights.kilograms")}
            variant="number"
            value={typed}
            onChangeText={type}
            placeholder="0"
            keyboardType="decimal-pad"
            inputMode="decimal"
            // The one thing this step asks: the number keys are there when it opens.
            autoFocus
            autoCorrect={false}
            autoComplete="off"
            returnKeyType="done"
            maxLength={5}
            trailing={
              <AppText variant="heading" color="muted" className="pr-2">
                {t("weights.unit")}
              </AppText>
            }
            hint={hint}
            error={problem && problem !== "unknown" ? t(`weights.errors.${problem}`, { max: heaviestKg }) : undefined}
          />
          {animal.weighed ? (
            // Weighed already today: a second weight of the day corrects the first, said before it is saved.
            <AppText variant="description" color="muted">
              {t("weights.sameDay", { weight: kg(animal.weighed.kilograms) })}
            </AppText>
          ) : null}
          {problem === "unknown" ? <Banner tone="danger" icon="alert" text={t("weights.errors.unknown")} /> : null}
          {asking && kilograms !== null && before ? (
            // The question is taller than the button it takes the place of: it must be in view.
            <BroughtIntoView>
              <Card className="gap-3">
                <View className="flex-row items-center gap-3">
                  <Badge tone="warn" icon="alert" />
                  <View className="flex-1">
                    <AppText variant="strong">{t("weights.far.question", { weight: kg(kilograms) })}</AppText>
                    <AppText variant="description" color="muted">
                      {t("weights.far.text", { weight: kg(before.kilograms), date: formatNearDay(before.day, language, today) })}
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
              <Button icon="check" label={t("weights.session.saveNext")} loading={saving} onPress={() => void save(false)} />
            </View>
          )}
        </AboveKeyboard>
      </FormScrollView>
    </>
  );
}
