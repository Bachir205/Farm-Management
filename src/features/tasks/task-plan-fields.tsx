import { useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { useMembers } from "@/features/farm/members/members-context";
import { usePeopleWords } from "@/features/farm/members/use-people";
import { daysFrom, EveryField, type EveryProblem } from "@/features/farm/upkeep/every-field";
import { BroughtIntoView, Disclosure, FieldGroup, HourField, SegmentedControl, SwitchRow } from "@/lib/ui";

import { noPlan, type Task, type TaskPlan } from "./task-records";
import { usePlanWords, useReminderWords } from "./task-words";

// What the form holds of it while someone types.
export type TypedPlan = Omit<TaskPlan, "repeatDays"> & {
  // The days after which it comes back, as typed: digits, or null for once.
  every: string | null;
};

export const typedPlanOf = (task: Pick<Task, keyof TaskPlan> = noPlan): TypedPlan => {
  const { dueAt, remindBefore, repeatDays, isImportant, assignedTo } = task;
  return { dueAt, remindBefore, isImportant, assignedTo, every: repeatDays === null ? null : String(repeatDays) };
};

// What is wrong with the days after which it comes back, if it is asked to.
export const everyProblemOf = ({ every }: TypedPlan): EveryProblem | undefined =>
  every === null || daysFrom(every) !== null ? undefined : every === "" ? "daysRequired" : "daysInvalid";

export const planOf = ({ every, ...plan }: TypedPlan, canRepeat: boolean): TaskPlan => ({
  ...plan,
  repeatDays: every === null || !canRepeat ? null : daysFrom(every),
});

const hour = 60;
const day = 24 * hour;
// How long before, in minutes: before its hour or, for a task without one, before the hour
// of the morning summary of whoever is reminded.
const withHour = [0, 30, hour, 2 * hour, day];
const withoutHour = [0, day, 2 * day, 7 * day];
// The reminder that comes with an hour, until the person says otherwise.
const usualReminder = 30;

type TaskPlanFieldsProps = {
  value: TypedPlan;
  onChange: (change: Partial<TypedPlan>) => void;
  // Whether it can come back by itself: a cleaning and what is written on the health cards have their own way.
  canRepeat: boolean;
  problem?: EveryProblem;
};

// What most tasks do without, in a part of the form that stays closed: the hour, a
// reminder before it, who does it, whether it comes back, and whether it matters more.
export function TaskPlanFields({ value, onChange, canRepeat, problem }: TaskPlanFieldsProps) {
  const { t } = useTranslation("tasks", { keyPrefix: "form.plan" });
  const { members } = useMembers();
  const { nameOf } = usePeopleWords();
  const reminderWords = useReminderWords();
  const planWords = usePlanWords();
  const [open, setOpen] = useState(false);
  const { dueAt, remindBefore, every, isImportant, assignedTo } = value;
  const hasHour = dueAt !== null;

  const usual = hasHour ? withHour : withoutHour;
  // One that was chosen elsewhere stays among the choices.
  const choices = remindBefore === null || usual.includes(remindBefore) ? usual : [...usual, remindBefore].sort((one, other) => one - other);
  const chooseHour = (next: string) => onChange({ dueAt: next, ...(hasHour ? {} : { remindBefore: remindBefore ?? usualReminder }) });
  // Without an hour, half an hour before is before no hour: it is spoken of that day.
  const clearHour = () => onChange({ dueAt: null, remindBefore: remindBefore === null || remindBefore % day === 0 ? remindBefore : 0 });

  const said = planWords.whole(planOf(value, canRepeat));
  const everyone = "everyone";

  return (
    <Disclosure
      icon="bell"
      title={t("title")}
      description={said.length > 0 ? said.join(" · ") : t("hint")}
      open={open || problem !== undefined}
      onToggle={() => setOpen(!open)}>
      <BroughtIntoView when={problem !== undefined} className="gap-3">
        <HourField label={t("hour")} optional value={dueAt} onChange={chooseHour} none={t("noHour")} onClear={clearHour} testID="task-hour" />
        <FieldGroup label={t("reminder")} hint={!hasHour && remindBefore !== null ? t("reminderHint") : undefined}>
          <SegmentedControl
            twoColumns
            accessibilityLabel={t("reminder")}
            segments={[null, ...choices].map((minutes) => ({ value: String(minutes), label: reminderWords(minutes, hasHour) }))}
            value={String(remindBefore)}
            onChange={(chosen) => onChange({ remindBefore: chosen === "null" ? null : Number(chosen) })}
          />
        </FieldGroup>
        {/* A farm of one has nobody to choose from. */}
        {members.length > 1 ? (
          <FieldGroup label={t("who")}>
            <SegmentedControl
              twoColumns
              accessibilityLabel={t("who")}
              segments={[{ value: everyone, label: t("everyone") }, ...members.map(({ userId }) => ({ value: userId, label: nameOf(userId) ?? "" }))]}
              value={assignedTo ?? everyone}
              onChange={(chosen) => onChange({ assignedTo: chosen === everyone ? null : chosen })}
            />
          </FieldGroup>
        ) : null}
        {canRepeat ? <Repeat every={every} onChange={(next) => onChange({ every: next })} problem={problem} /> : null}
        <View>
          <SwitchRow title={t("important")} description={t("importantText")} value={isImportant} onChange={(next) => onChange({ isImportant: next })} />
        </View>
      </BroughtIntoView>
    </Disclosure>
  );
}

// Once, or again and again so many days after it is done.
function Repeat({ every, onChange, problem }: { every: string | null; onChange: (every: string | null) => void; problem?: EveryProblem }) {
  const { t } = useTranslation("tasks", { keyPrefix: "form.plan" });
  const { t: tUpkeep } = useTranslation("upkeep", { keyPrefix: "cleaning.form" });

  return (
    <>
      <FieldGroup label={tUpkeep("often")}>
        <SegmentedControl
          accessibilityLabel={tUpkeep("often")}
          segments={[
            { value: "once", label: tUpkeep("once") },
            { value: "regularly", label: tUpkeep("regularly") },
          ]}
          value={every === null ? "once" : "regularly"}
          onChange={(chosen) => onChange(chosen === "once" ? null : (every ?? ""))}
        />
      </FieldGroup>
      {every === null ? null : <EveryField label={t("every")} hint={t("everyHint")} of="task" value={every} onChange={onChange} problem={problem} />}
    </>
  );
}
