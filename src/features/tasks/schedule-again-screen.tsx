import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { upkeepIcons, upkeepPaths } from "@/features/farm/upkeep/upkeep-paths";
import type { UpkeepEntry } from "@/features/farm/upkeep/upkeep-records";
import { useUpkeepEntry } from "@/features/farm/upkeep/use-upkeep";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayAfter, dayFromParts, dayOf, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { formatNearDay } from "@/lib/i18n/format";
import { useGoBack } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import {
  AboveKeyboard,
  BackHeader,
  Badge,
  Banner,
  BroughtIntoView,
  Button,
  DateField,
  EmptyState,
  FormScrollView,
  Icon,
  Row,
  Screen,
  TextField,
  useToast,
} from "@/lib/ui";

import { longestTaskNotes, tasksToDo } from "./task-records";
import { kindIcons, upkeepTitle, useNoteWords } from "./task-words";
import { useBoard, useTaskWriter } from "./use-tasks";

// `task` is the one that is there for that day already. Without one the entry comes back by itself then.
type Problems = { day?: "dayRequired" | "dayInvalid" | "dayInPast" | "dayPlanned"; task?: string | null; form?: "unknown" };

// A cleaning or a service that was done, planned for another day (`item`, and the `day` it was
// done on, in the address). What was noted of that day stays. One that comes back by itself has
// its next day already: the screen says so and leads there, and makes no second reminder of it.
// Nor of what somebody has planned like this for that day, in whatever language: it leads there too.
export function ScheduleAgainScreen() {
  const { t } = useTranslation("tasks");
  const { t: tUpkeep } = useTranslation("upkeep");
  const { t: tCommon } = useTranslation("common");
  const goBack = useGoBack("/tasks");
  const { item, day } = useLocalSearchParams<{ item?: string | string[]; day?: string | string[] }>();
  const [today] = useState(() => dayOf(new Date()));
  const entry = useUpkeepEntry(typeof item === "string" && item !== "" ? item : null, today);
  const doneOn = typeof day === "string" ? day : today;

  return (
    <Screen>
      <BackHeader title={t("again.action")} subtitle={entry?.name} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {entry === undefined ? null : entry === null ? (
        <EmptyState icon="tasks" title={t("gone.title")} text={tUpkeep("gone")}>
          <Button variant="soft" label={tCommon("back")} onPress={goBack} />
        </EmptyState>
      ) : (
        <ScheduleAgain key={entry.id} entry={entry} doneOn={doneOn} today={today} onDone={goBack} />
      )}
    </Screen>
  );
}

function ScheduleAgain({ entry, doneOn, today, onDone }: { entry: UpkeepEntry; doneOn: string; today: string; onDone: () => void }) {
  const { t, i18n } = useTranslation("tasks");
  const router = useRouter();
  const { board } = useBoard(today);
  const { create } = useTaskWriter();
  const { notesOn } = useNoteWords();
  const say = useToast();
  const [day, setDay] = useState<DateParts>(() => partsOfDay(dayAfter(today, 1) ?? today));
  const [notes, setNotes] = useState("");
  const [problems, setProblems] = useState<Problems>({});
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  const date = (value: string) => formatNearDay(value, i18n.language, today);
  const title = t(upkeepTitle({ kind: entry.kind, need: "done" }), { name: entry.name });
  const kept = entry.records.filter((record) => record.act === "done" && record.day === doneOn && record.refused === null).length;
  // The next time that comes by itself, and what somebody has planned of this very work already.
  const { dueOn, everyDays } = entry;
  const alike = board ? tasksToDo(board).filter(({ planned }) => planned?.item === entry.id && planned.act === "done") : [];

  const save = async () => {
    if (inFlight.current) {
      return;
    }
    const chosen = isEmptyDate(day) ? null : dayFromParts(day);
    const there = alike.find((task) => task.dueOn === chosen);
    const problem = isEmptyDate(day)
      ? "dayRequired"
      : chosen === null
        ? "dayInvalid"
        : chosen < dayOf(new Date())
          ? "dayInPast"
          : there || chosen === dueOn
            ? "dayPlanned"
            : undefined;
    if (problem || chosen === null) {
      Keyboard.dismiss();
      setProblems({ day: problem, task: there?.id });
      return;
    }
    setProblems({});
    inFlight.current = true;
    setSaving(true);
    const kind = entry.kind === "cleaning" ? "cleaning" : "maintenance";
    const result = await create(
      { title, kind, species: entry.species, dueOn: chosen, health: null, notes: notes.trim() || null, planned: { item: entry.id, act: "done" } },
      [],
    );
    inFlight.current = false;
    setSaving(false);
    if (!result.ok) {
      Keyboard.dismiss();
      // Somebody can have planned it since the board was read, or in the same moment.
      setProblems(result.error === "planned" ? { day: "dayPlanned", task: result.task } : { form: "unknown" });
      return;
    }
    say({ text: t("again.said", { title, date: date(chosen) }) });
    onDone();
  };

  const already = alike.find((task) => task.id === problems.task);

  return (
    <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
      <AboveKeyboard className="gap-3">
        {kept > 0 ? <Banner tone="neutral" icon="check-circle" text={t("again.kept", { count: kept, date: date(doneOn) })} /> : null}
        {dueOn !== null && everyDays !== null ? (
          <View testID="next-by-itself">
            <Row
              leading={<Badge tone="neutral" icon={upkeepIcons[entry.kind]} />}
              title={t("again.next", { date: date(dueOn) })}
              description={t("reminders.every", { count: everyDays })}
              trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
              onPress={() => router.push({ pathname: upkeepPaths[entry.kind].item, params: { id: entry.id } }, { withAnchor: true })}
            />
          </View>
        ) : null}
        <BroughtIntoView className="gap-3" when={problems.day !== undefined}>
          <DateField
            label={t(dueOn === null ? "again.day" : "again.otherDay")}
            value={day}
            onChange={(parts) => {
              setDay(parts);
              setProblems({});
            }}
            error={problems.day ? t(`again.errors.${problems.day}`) : undefined}
          />
          {already ? (
            <View testID="planned-already">
              <Row
                leading={<Badge tone="neutral" icon={kindIcons[already.kind]} />}
                title={already.title}
                description={[date(already.dueOn), ...notesOn(already)].join(" · ")}
                trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
                onPress={() => router.push({ pathname: "/tasks/edit", params: { id: already.id } })}
              />
            </View>
          ) : null}
        </BroughtIntoView>
        <TextField label={t("form.notes")} optional value={notes} onChangeText={setNotes} maxLength={longestTaskNotes} multiline autoCapitalize="sentences" />
        {problems.form ? <Banner tone="danger" icon="alert" text={t("again.errors.unknown")} /> : null}
        <View className="pt-1">
          <Button icon="plus" label={t("again.save")} loading={saving} onPress={() => void save()} />
        </View>
      </AboveKeyboard>
    </FormScrollView>
  );
}
