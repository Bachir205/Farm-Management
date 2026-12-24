import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { QuestionAtEnd } from "@/features/sheep/question-at-end";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayFromParts, dayOf, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { useGoBack } from "@/lib/navigation";
import { AboveKeyboard, BackHeader, Banner, BroughtIntoView, Button, DateField, EmptyState, FormScrollView, Screen, TextField } from "@/lib/ui";

import { upkeepIcons, upkeepPaths } from "./upkeep-paths";
import { longestUpkeepNotes, type UpkeepAct, type UpkeepKind, type UpkeepRecordEntry } from "./upkeep-records";
import { actName } from "./upkeep-words";
import { useUpkeepEntry, useUpkeepRecordEntry, useUpkeepWriter } from "./use-upkeep";

type Problems = {
  day?: "dayRequired" | "dayInvalid" | "dayInFuture" | "beforeProblem";
  form?: "changed" | "unknown";
};

// What was done, what broke or what was repaired, on a day: a new line of the
// history, with its entry (`item`) and what it says (`act`) in the address, or
// one that is corrected, with its id (`id`). The day, which is today unless
// another is typed, and notes.
export function UpkeepRecordScreen({ kind }: { kind: UpkeepKind }) {
  const { t } = useTranslation("upkeep");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const paths = upkeepPaths[kind];
  const goBack = useGoBack(paths.list);
  const { id, item, act } = useLocalSearchParams<{ id?: string | string[]; item?: string | string[]; act?: string | string[] }>();
  const recordId = typeof id === "string" && id !== "" ? id : null;
  const itemId = typeof item === "string" && item !== "" ? item : null;
  // A cleaning neither breaks nor is repaired.
  const askedAct: UpkeepAct = kind === "equipment" && (act === "problem" || act === "repair") ? act : "done";
  const [today] = useState(() => dayOf(new Date()));
  const record = useUpkeepRecordEntry(recordId);
  const entry = useUpkeepEntry(recordId === null ? itemId : null, today);
  // The record is being removed from this screen: it leaves the phone a moment
  // before the screen is left, and is then not "not found".
  const [removing, setRemoving] = useState(false);

  const isReading = recordId === null ? entry === undefined : record === undefined;
  const about = recordId === null ? entry : record?.item;
  const isGone = !isReading && (about == null || about.kind !== kind);
  const name = actName(kind, record?.act ?? askedAct);

  return (
    <Screen>
      <BackHeader title={t(`record.${name}.${recordId ? "editTitle" : "title"}`)} subtitle={about?.name} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {isReading || (isGone && removing) ? null : isGone || !about ? (
        <EmptyState icon={upkeepIcons[kind]} title={t("record.gone.title")} text={t("record.gone.text")}>
          <Button variant="soft" label={t(`${kind}.back`)} onPress={() => router.dismissTo(paths.list)} />
        </EmptyState>
      ) : (
        // The form keeps what is typed: a new reading does not take its place.
        <RecordForm
          key={recordId ?? "new"}
          itemId={about.id}
          act={record?.act ?? askedAct}
          name={name}
          editing={record ?? undefined}
          onRemoving={setRemoving}
          onDone={goBack}
        />
      )}
    </Screen>
  );
}

type RecordFormProps = {
  itemId: string;
  act: UpkeepAct;
  name: ReturnType<typeof actName>;
  // The record that is corrected. Without one the form notes a new one.
  editing?: UpkeepRecordEntry;
  onRemoving: (removing: boolean) => void;
  onDone: () => void;
};

function RecordForm({ itemId, act, name, editing, onRemoving, onDone }: RecordFormProps) {
  const { t } = useTranslation("upkeep");
  const { record, correctRecord, removeRecord } = useUpkeepWriter();

  // As this form was opened with it: only what the person changed from here is theirs to write.
  const [opened] = useState(editing);
  // Most often it is noted the day it is done: today is there, to be changed.
  const [day, setDay] = useState<DateParts>(() => partsOfDay(editing ? editing.day : dayOf(new Date())));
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
    const problem = isEmptyDate(day) ? "dayRequired" : typedDay === null ? "dayInvalid" : typedDay > dayOf(new Date()) ? "dayInFuture" : undefined;
    if (typedDay === null || problem) {
      Keyboard.dismiss();
      setProblems({ day: problem });
      return;
    }
    setProblems({});

    inFlight.current = true;
    setSaving(true);
    const values = { day: typedDay, notes };
    const result = opened ? await correctRecord(opened.id, { ...values, opened }) : await record(itemId, act, values);
    inFlight.current = false;
    setSaving(false);

    if (!result.ok) {
      Keyboard.dismiss();
      setProblems(result.error === "beforeProblem" ? { day: "beforeProblem" } : { form: result.error === "changed" ? "changed" : "unknown" });
      return;
    }
    onDone();
  };

  return (
    <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
      <AboveKeyboard className="gap-3">
        <BroughtIntoView>
          <DateField
            label={t("record.day")}
            value={day}
            onChange={(changed) => {
              setDay(changed);
              setProblems({});
            }}
            error={problems.day ? t(`record.errors.${problems.day}`) : undefined}
          />
        </BroughtIntoView>
        <TextField
          label={t(`record.${name}.notes`)}
          optional
          value={notes}
          onChangeText={(changed) => {
            setNotes(changed);
            // What was wrong with the day still is.
            setProblems((current) => ({ day: current.day }));
          }}
          placeholder={t(`record.${name}.notesPlaceholder`)}
          // The day is there already: what is wrong with a tool is the thing to say.
          autoFocus={!editing && act === "problem"}
          maxLength={longestUpkeepNotes}
          multiline
          autoCapitalize="sentences"
        />
        {problems.form ? <Banner tone="danger" icon="alert" text={t(`record.errors.${problems.form}`)} /> : null}
        <View className="pt-1">
          <Button label={t("record.save")} loading={saving} onPress={() => void save()} />
        </View>
      </AboveKeyboard>
      {editing ? (
        <QuestionAtEnd
          action={t("record.remove.action")}
          hint={t("record.remove.hint")}
          question={t("record.remove.question")}
          text={t("record.remove.text")}
          keep={t("record.remove.keep")}
          confirm={t("record.remove.confirm")}
          failed={t("record.remove.failed")}
          icon="alert"
          onConfirm={async () => {
            onRemoving(true);
            if ((await removeRecord(editing.id)).ok) {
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
