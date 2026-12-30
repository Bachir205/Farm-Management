import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { QuestionAtEnd } from "@/features/sheep/question-at-end";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayFromParts, dayOf, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { formatCalendarDay } from "@/lib/i18n/format";
import { useGoBack } from "@/lib/navigation";
import { AboveKeyboard, BackHeader, Banner, Button, DateField, EmptyState, FormScrollView, Screen, TextField } from "@/lib/ui";

import { upkeepIcons, washingPaths, type OpenedFrom } from "./upkeep-paths";
import { longestUpkeepNotes } from "./upkeep-records";
import { useLeftOn, useWashing, useWashingTimes, useWashingWriter } from "./use-washing";
import { nameOf, type WashingTime } from "./washing-records";
import { useWashingWords } from "./washing-words";

type Problems = {
  day?: "dayRequired" | "dayInvalid" | "dayInFuture" | "unborn";
  // The sheep that was washed too, and was born after the day that was typed.
  unborn?: { tag: string; born: string };
  form?: "changed" | "unknown";
};

// All the sheep of a washing (`item` in the address) washed on a day that is
// not today; or one of the last times it was over (`day`), whose day or notes
// are corrected, or that was noted by mistake and is removed with its washes.
export function WashingDayScreen({ place }: { place: OpenedFrom }) {
  const { t } = useTranslation("upkeep");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const { item, day } = useLocalSearchParams<{ item?: string | string[]; day?: string | string[] }>();
  const itemId = typeof item === "string" && item !== "" ? item : null;
  const askedDay = typeof day === "string" && day !== "" ? day : null;
  const { home, item: page } = washingPaths[place];
  const goBack = useGoBack(itemId ? { pathname: page, params: { id: itemId } } : home);
  const [today] = useState(() => dayOf(new Date()));
  const washing = useWashing(itemId, today);
  const times = useWashingTimes(askedDay === null ? null : itemId, today);
  const { sheepOf } = useWashingWords();
  // The time as this form was opened with it. It is known by its day, which is
  // what the form corrects: it is not looked for again.
  const [opened, setOpened] = useState<WashingTime | null>(null);
  const found = times?.find((time) => time.day === askedDay);
  if (found && opened === null) {
    setOpened(found);
  }
  const isGone = washing === null || (times !== undefined && !found && opened === null);

  return (
    <Screen>
      <BackHeader
        title={t(askedDay === null ? "washing.day.title" : "washing.day.editTitle")}
        subtitle={washing ? (washing.ownName ?? sheepOf(nameOf(washing))) : undefined}
        backLabel={tCommon("back")}
        onBack={goBack}
      />
      <SyncBanner />
      {isGone ? (
        <EmptyState icon={upkeepIcons.washing} title={t(washing === null ? "washing.goneTitle" : "record.gone.title")} text={t("gone")}>
          <Button variant="soft" label={tCommon("back")} onPress={() => (washing === null ? router.dismissTo(home) : goBack())} />
        </EmptyState>
      ) : !washing || (askedDay !== null && opened === null) ? null : (
        <DayForm itemId={washing.id} today={today} opened={opened} onDone={goBack} />
      )}
    </Screen>
  );
}

type DayFormProps = {
  itemId: string;
  today: string;
  // The time that is corrected. Without one the form notes a new one.
  opened: WashingTime | null;
  onDone: () => void;
};

function DayForm({ itemId, today, opened, onDone }: DayFormProps) {
  const { t, i18n } = useTranslation("upkeep");
  const { washAllOn, correctTime, removeTime } = useWashingWriter();
  // Today is there, to be changed: the month and the year most often stay.
  const [day, setDay] = useState<DateParts>(() => partsOfDay(opened?.day ?? today));
  const [notes, setNotes] = useState(opened?.notes ?? "");
  const [problems, setProblems] = useState<Problems>({});
  const [saving, setSaving] = useState(false);
  // A second press that comes before the screen has drawn the first one must not save twice.
  const inFlight = useRef(false);
  const typedDay = dayFromParts(day);
  // Days written this way compare as texts.
  const isFuture = typedDay !== null && typedDay > today;
  // How many are noted on the day that is typed: those that are left of a washing that is under way, or all of them.
  const left = useLeftOn(itemId, opened || isFuture ? null : typedDay, today);
  // The line is kept while a day is typed, so that what is under it does not move.
  const hint = opened ? t("washing.washed", { count: opened.sheep }) : left === undefined ? "\u00a0" : t("washing.day.who", { count: left });

  const save = async () => {
    if (inFlight.current) {
      return;
    }
    if (typedDay === null || isFuture) {
      Keyboard.dismiss();
      setProblems({ day: isEmptyDate(day) ? "dayRequired" : typedDay === null ? "dayInvalid" : "dayInFuture" });
      return;
    }
    setProblems({});

    inFlight.current = true;
    setSaving(true);
    const version = { day: typedDay, notes };
    const result = opened ? await correctTime(itemId, { ...version, opened: { day: opened.day, notes: opened.notes } }) : await washAllOn(itemId, version);
    inFlight.current = false;
    setSaving(false);

    if (!result.ok) {
      Keyboard.dismiss();
      setProblems(result.error === "unborn" ? { day: "unborn", unborn: result } : { form: result.error === "changed" ? "changed" : "unknown" });
      return;
    }
    onDone();
  };

  return (
    <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
      <AboveKeyboard className="gap-3">
        <DateField
          label={t("record.day")}
          value={day}
          onChange={(changed) => {
            setDay(changed);
            setProblems({});
          }}
          hint={hint}
          error={
            problems.day === "unborn" && problems.unborn
              ? t("record.errors.unborn", { tag: problems.unborn.tag, date: formatCalendarDay(problems.unborn.born, i18n.language) })
              : problems.day
                ? t(`record.errors.${problems.day}`)
                : undefined
          }
        />
        <TextField
          label={t("notes")}
          optional
          value={notes}
          onChangeText={(changed) => {
            setNotes(changed);
            // What was wrong with the day still is.
            setProblems((current) => ({ day: current.day, unborn: current.unborn }));
          }}
          placeholder={t("washing.form.notesPlaceholder")}
          maxLength={longestUpkeepNotes}
          multiline
          autoCapitalize="sentences"
        />
        {problems.form ? <Banner tone="danger" icon="alert" text={t(`record.errors.${problems.form}`)} /> : null}
        <View className="pt-1">
          <Button label={t("record.save")} loading={saving} onPress={() => void save()} />
        </View>
      </AboveKeyboard>
      {opened ? (
        <QuestionAtEnd
          action={t("washing.day.remove.action")}
          hint={t("washing.day.remove.hint")}
          question={t("washing.day.remove.question")}
          text={t("washing.day.remove.text", { count: opened.sheep })}
          keep={t("record.remove.keep")}
          confirm={t("record.remove.confirm")}
          failed={t("record.remove.failed")}
          icon="alert"
          onConfirm={async () => {
            const { ok } = await removeTime(itemId, opened.day);
            if (ok) {
              onDone();
            }
            return ok;
          }}
        />
      ) : null}
    </FormScrollView>
  );
}
