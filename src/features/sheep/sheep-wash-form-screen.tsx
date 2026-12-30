import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { longestUpkeepNotes } from "@/features/farm/upkeep/upkeep-records";
import { useSheepWash, useWashingWriter } from "@/features/farm/upkeep/use-washing";
import type { SheepWashEntry } from "@/features/farm/upkeep/washing-records";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayFromParts, dayOf, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { formatCalendarDay } from "@/lib/i18n/format";
import { useGoBack } from "@/lib/navigation";
import { AboveKeyboard, BackHeader, Banner, Button, DateField, EmptyState, FormScrollView, Screen, TextField } from "@/lib/ui";

import { QuestionAtEnd } from "./question-at-end";
import type { SheepProfile } from "./sheep-records";
import { titleOf } from "./sheep-words";
import { useSheepProfile } from "./use-flock";

type Problems = {
  day?: "dayRequired" | "dayInvalid" | "dayInFuture" | "dayBeforeBirth";
  form?: "changed" | "unknown";
};

// A wash of one animal: on a day that is not today, with the animal's id in the
// address, or one that is corrected or removed, with its own id beside it (`wash`).
export function SheepWashFormScreen() {
  const { t } = useTranslation("sheep");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const { id, wash } = useLocalSearchParams<{ id?: string | string[]; wash?: string | string[] }>();
  const sheepId = typeof id === "string" && id !== "" ? id : null;
  const washId = typeof wash === "string" && wash !== "" ? wash : null;
  const goBack = useGoBack(sheepId ? { pathname: "/animals/sheep/washing", params: { id: sheepId } } : "/animals");
  const { profile } = useSheepProfile(sheepId);
  const entry = useSheepWash(washId);
  // The wash is being removed from this screen: it leaves the animal a moment
  // before the screen is left, and is then not "not found".
  const [removing, setRemoving] = useState(false);

  const isReading = profile === undefined || (washId !== null && entry === undefined);
  // A wash of another animal than the one of the address is not this screen's.
  const noSuchWash = washId !== null && (entry == null || entry.sheepId !== sheepId);

  return (
    <Screen>
      <BackHeader
        title={t(washId ? "washing.form.editTitle" : "washing.form.newTitle")}
        subtitle={profile ? titleOf(profile) : undefined}
        backLabel={tCommon("back")}
        onBack={goBack}
      />
      <SyncBanner />
      {isReading || (noSuchWash && removing) ? null : profile === null ? (
        <EmptyState icon="sheep" title={t("gone.title")} text={t("gone.text")}>
          <Button variant="soft" label={t("gone.back")} onPress={() => router.replace("/animals")} />
        </EmptyState>
      ) : noSuchWash ? (
        <EmptyState icon="droplet" title={t("washing.gone.title")} text={t("washing.gone.text")}>
          <Button variant="soft" label={tCommon("back")} onPress={goBack} />
        </EmptyState>
      ) : (
        // The form keeps what is typed: a new reading does not take its place.
        <WashForm key={washId ?? "new"} profile={profile} editing={entry ?? undefined} onRemoving={setRemoving} onDone={goBack} />
      )}
    </Screen>
  );
}

type WashFormProps = {
  profile: SheepProfile;
  // The wash that is corrected. Without one the form notes a new one.
  editing?: SheepWashEntry;
  onRemoving: (removing: boolean) => void;
  onDone: () => void;
};

function WashForm({ profile, editing, onRemoving, onDone }: WashFormProps) {
  const { t, i18n } = useTranslation("sheep");
  const { note, correct, remove } = useWashingWriter();

  // As this form was opened with it: only what the person changed from here is theirs to write.
  const [opened] = useState(editing);
  // Today is there, to be changed: the month and the year most often stay.
  const [day, setDay] = useState<DateParts>(() => partsOfDay(editing?.day ?? dayOf(new Date())));
  const [notes, setNotes] = useState(editing?.notes ?? "");
  const [problems, setProblems] = useState<Problems>({});
  const [saving, setSaving] = useState(false);
  // A second press that comes before the screen has drawn the first one must not save twice.
  const inFlight = useRef(false);

  const save = async () => {
    if (inFlight.current) {
      return;
    }
    const typedDay = dayFromParts(day);
    // Days written this way compare as texts.
    const problem =
      typedDay === null
        ? isEmptyDate(day)
          ? "dayRequired"
          : "dayInvalid"
        : typedDay > dayOf(new Date())
          ? "dayInFuture"
          : profile.birthDay !== null && typedDay < profile.birthDay
            ? "dayBeforeBirth"
            : null;
    if (typedDay === null || problem !== null) {
      Keyboard.dismiss();
      setProblems(problem === null ? {} : { day: problem });
      return;
    }
    setProblems({});

    inFlight.current = true;
    setSaving(true);
    const version = { day: typedDay, notes };
    const result = opened ? await correct(opened.id, { ...version, opened: { day: opened.day, notes: opened.notes } }) : await note(profile.id, version);
    inFlight.current = false;
    setSaving(false);

    if (!result.ok) {
      Keyboard.dismiss();
      setProblems(result.error === "unborn" ? { day: "dayBeforeBirth" } : { form: result.error === "changed" ? "changed" : "unknown" });
      return;
    }
    onDone();
  };

  return (
    <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
      <AboveKeyboard className="gap-3">
        <DateField
          label={t("washing.form.day")}
          value={day}
          onChange={(changed) => {
            setDay(changed);
            setProblems({});
          }}
          error={
            problems.day
              ? t(`washing.form.errors.${problems.day}`, { date: profile.birthDay === null ? "" : formatCalendarDay(profile.birthDay, i18n.language) })
              : undefined
          }
        />
        <TextField
          label={t("washing.form.notes")}
          optional
          value={notes}
          onChangeText={(changed) => {
            setNotes(changed);
            // What was wrong with the day still is.
            setProblems((current) => ({ day: current.day }));
          }}
          placeholder={t("washing.form.notesPlaceholder")}
          maxLength={longestUpkeepNotes}
          multiline
          autoCapitalize="sentences"
        />
        {problems.form ? <Banner tone="danger" icon="alert" text={t(`washing.form.errors.${problems.form}`)} /> : null}
        <View className="pt-1">
          <Button label={t("washing.form.save")} loading={saving} onPress={() => void save()} />
        </View>
      </AboveKeyboard>
      {editing ? (
        <QuestionAtEnd
          action={t("washing.form.remove.action")}
          hint={t("washing.form.remove.hint")}
          question={t("washing.form.remove.question")}
          text={t("washing.form.remove.text")}
          keep={t("washing.form.remove.keep")}
          confirm={t("washing.form.remove.confirm")}
          failed={t("washing.form.remove.failed")}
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
  );
}
