import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { amountFrom, amountToType, CostField } from "@/features/farm/finance/cost-field";
import type { Cost } from "@/features/farm/finance/cost-records";
import { useAlert, useSayAlert } from "@/features/notifications/use-alert";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayFromParts, dayOf, emptyDate, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { newId } from "@/lib/db/new-id";
import { formatCalendarDay } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import {
  AboveKeyboard,
  AppText,
  BackHeader,
  Banner,
  BroughtIntoView,
  Button,
  Card,
  DateField,
  EmptyState,
  FieldGroup,
  FormScrollView,
  Screen,
  SegmentedControl,
  SwitchRow,
  TextField,
  type Segment,
  type TextFieldInput,
} from "@/lib/ui";

import { useAskToClose } from "./close-emergency";
import {
  healthKinds,
  longestHealthNotes,
  longestHealthTitle,
  questionKindOf,
  withdrawalDiffers,
  type HealthKind,
  type HealthRecord,
  type HealthResult,
} from "./health-records";
import { QuestionAtEnd } from "./question-at-end";
import { SheepPicker } from "./sheep-picker";
import { useCareWords } from "./sheep-health";
import type { SheepProfile } from "./sheep-records";
import { titleOf } from "./sheep-words";
import { useFlock, useSheepProfile } from "./use-flock";
import { useHealthCost, useHealthEntry, useHealthWriter } from "./use-health";

// What the form holds while someone types.
type Typed = {
  // The animal needs help now.
  isEmergency: boolean;
  kind: HealthKind;
  title: string;
  day: DateParts;
  nextDueOn: DateParts;
  withdrawalUntil: DateParts;
  // Digits, on the owner's phone.
  cost: string;
  notes: string;
};

type Problems = {
  title?: "titleRequired";
  day?: "dayRequired" | "dayInvalid" | "dayInFuture" | "dayBeforeBirth";
  nextDueOn?: "nextInvalid" | "nextBeforeDay";
  withdrawalUntil?: "withdrawalInvalid" | "withdrawalBeforeDay";
  form?: "unknown" | "review" | "changed";
};

// A health event of an animal: a new one, with the animal's id in the address,
// or one that is corrected, with its own id beside it (`record`). What was
// done, the vaccine or the product, the day, when the next is due, until when
// the animal must not be sold, what it cost on the owner's phone, and notes. Opened from the profile, from the
// quick add sheet once the animal is picked, and from the checklist that wrote
// the event (`overChecklist`), which is then the screen under this one. One that says that
// the animal needs help now (`emergency`) asks first what is wrong with it.
export function HealthFormScreen({ overChecklist = false }: { overChecklist?: boolean }) {
  const { t } = useTranslation("sheep");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/animals");
  const { id, record, emergency } = useLocalSearchParams<{ id?: string | string[]; record?: string | string[]; emergency?: string | string[] }>();
  const sheepId = typeof id === "string" && id !== "" ? id : null;
  const recordId = typeof record === "string" && record !== "" ? record : null;
  const { profile } = useSheepProfile(sheepId);
  const entry = useHealthEntry(recordId);
  const cost = useHealthCost(recordId);
  // The event is being removed from this screen: it leaves the animal a moment
  // before the screen is left, and is then not "not found".
  const [removing, setRemoving] = useState(false);
  // What the form asks for now: without a connection, the line over it says that nothing was sent.
  const [asksAlert, setAsksAlert] = useState(recordId === null && emergency !== undefined);

  const reading = profile === undefined || (recordId !== null && (entry === undefined || cost === undefined));
  // An event of another animal than the one of the address is not this screen's.
  const noSuchRecord = recordId !== null && (entry == null || entry.sheepId !== sheepId);

  return (
    <Screen>
      <BackHeader
        title={recordId ? t("health.editTitle") : t("health.newTitle")}
        subtitle={profile ? titleOf(profile) : undefined}
        backLabel={tCommon("back")}
        onBack={goBack}
      />
      <SyncBanner alertWaits={asksAlert} />
      {reading || (noSuchRecord && removing) ? null : profile === null ? (
        <EmptyState icon="sheep" title={t("gone.title")} text={t("gone.text")}>
          <Button variant="soft" label={t("gone.back")} onPress={() => router.replace("/animals")} />
        </EmptyState>
      ) : noSuchRecord ? (
        <EmptyState icon="syringe" title={t("health.gone.title")} text={t("health.gone.text")}>
          <Button variant="soft" label={tCommon("back")} onPress={goBack} />
        </EmptyState>
      ) : (
        // The form keeps what is typed: a new reading does not take its place.
        <HealthForm
          key={recordId ?? "new"}
          profile={profile}
          editing={entry ?? undefined}
          cost={cost ?? null}
          startsAsEmergency={recordId === null && emergency !== undefined}
          overChecklist={overChecklist}
          onAsksAlert={setAsksAlert}
          onRemoving={setRemoving}
          onDone={goBack}
        />
      )}
    </Screen>
  );
}

type HealthFormProps = {
  profile: SheepProfile;
  // The event that is corrected. Without one the form records a new event.
  editing?: HealthRecord;
  // What it cost, on the owner's phone, and whether that has to wait for the server.
  cost: { cost: Cost | null; waits: boolean } | null;
  startsAsEmergency: boolean;
  overChecklist: boolean;
  onAsksAlert: (asks: boolean) => void;
  onRemoving: (removing: boolean) => void;
  onDone: () => void;
};

function HealthForm({ profile, editing, cost, startsAsEmergency, overChecklist, onAsksAlert, onRemoving, onDone }: HealthFormProps) {
  const { t, i18n } = useTranslation("sheep");
  const { t: tFinance } = useTranslation("finance");
  const { t: tNotifications } = useTranslation("notifications");
  const router = useRouter();
  const { farm } = useFarm();
  // What a treatment cost is the owner's: a worker neither sees nor types it.
  const isOwner = farm?.role === "owner";
  const checklistId = editing?.checklistId;
  // The event as this form was opened with it: what the person has in view.
  const [opened] = useState(editing);
  const [openedCost] = useState(cost?.cost ?? null);
  const saysCost = isOwner && !cost?.waits;
  const openedReview = opened?.review;
  const review = editing?.review;
  const date = (day: string | null) => (day ? formatCalendarDay(day, i18n.language) : t("health.notSet"));
  const careWords = useCareWords();
  // The question is about more than two dates: another care, or another day.
  const otherCare = review?.wasKind !== undefined || review?.wasDay !== undefined;
  // Which two sides the question puts beside each other: its title and its advice say so.
  const question = editing ? questionKindOf(editing) : null;
  const sidesWords = {
    plan: "health.reviewReported",
    reports: "health.reviewOtherReport",
    answers: "health.reviewChoices",
    dates: "health.reviewDates",
  } as const;
  const adviceWords = {
    plan: "health.reviewCareHelp",
    reports: "health.reviewReportsHelp",
    answers: "health.reviewChoicesHelp",
    dates: "health.reviewHelp",
  } as const;
  const { record, correct, remove } = useHealthWriter();

  const [typed, setTyped] = useState<Typed>(() => ({
    isEmergency: editing ? editing.emergency === "open" : startsAsEmergency,
    kind: editing?.kind ?? (startsAsEmergency ? "treatment" : "vaccination"),
    title: editing?.title ?? "",
    // Most often an event is recorded the day it is done: today is there, to be changed.
    day: partsOfDay(editing ? editing.day : dayOf(new Date())),
    nextDueOn: editing?.nextDueOn ? partsOfDay(editing.nextDueOn) : emptyDate,
    withdrawalUntil: editing?.withdrawalUntil ? partsOfDay(editing.withdrawalUntil) : emptyDate,
    cost: amountToType(cost?.cost?.amount),
    notes: editing?.notes ?? "",
  }));
  const [problems, setProblems] = useState<Problems>({});
  const [saving, setSaving] = useState<"one" | "another" | null>(null);
  // What "Save and add another" saved, said under the title.
  const [saved, setSaved] = useState<{ words: string; times: number } | null>(null);
  // A second press that comes before the screen has drawn the first one must not save twice.
  const inFlight = useRef(false);
  const titleInput = useRef<TextFieldInput>(null);

  // One that the farm knows of already was asked for then: correcting it asks nobody again.
  const isKnown = opened?.emergency === "open" && !opened.notSent;
  const alert = useAlert(typed.isEmergency && !isKnown);
  const sayAlert = useSayAlert();
  // Switched off, an open emergency is closed with the save, and that is asked first as everywhere.
  const closes = opened?.emergency === "open" && !typed.isEmergency;
  const askToClose = useAskToClose();
  const emergencyWords = closes
    ? t("health.emergency.closesOnSave")
    : typed.isEmergency && isKnown
      ? t("health.emergency.stillOpen")
      : opened?.emergency === "over" && !typed.isEmergency
        ? t("health.emergency.was")
        : alert.text;

  // After "Save and add another" the cursor goes back to the title, once the
  // emptied form is drawn: the next event is typed without another press.
  const savedTimes = saved?.times ?? 0;
  useEffect(() => {
    if (savedTimes > 0) {
      titleInput.current?.focus();
    }
  }, [savedTimes]);

  // Said back as it counts, with its last day.
  const heldUntil = dayFromParts(typed.withdrawalUntil);

  const kindSegments: Segment<HealthKind>[] = healthKinds.map((kind) => ({ value: kind, label: t(`health.kinds.${kind}`) }));

  // A message goes away as soon as the person changes what it was about.
  const type = (change: Partial<Typed>, solved: (keyof Problems)[]) => {
    setTyped((current) => ({ ...current, ...change }));
    setProblems((current) => {
      const left = { ...current };
      for (const problem of [...solved, "form" as const]) {
        delete left[problem];
      }
      return left;
    });
  };

  // `isAsked` once the person has said that the emergency is to be closed.
  const save = async (andAnother: boolean, isAsked = false): Promise<HealthResult> => {
    const notSaved = { ok: false, error: "review" } as const;
    if (inFlight.current) {
      return notSaved;
    }
    const found: Problems = {};
    const title = typed.title.trim();
    if (title === "") {
      found.title = "titleRequired";
    }
    const day = isEmptyDate(typed.day) ? null : dayFromParts(typed.day);
    if (isEmptyDate(typed.day)) {
      found.day = "dayRequired";
    } else if (day === null) {
      found.day = "dayInvalid";
    } else if (day > dayOf(new Date())) {
      // Days written this way compare as texts.
      found.day = "dayInFuture";
    } else if (profile.birthDay !== null && day < profile.birthDay) {
      found.day = "dayBeforeBirth";
    }
    const nextDueOn = isEmptyDate(typed.nextDueOn) ? null : dayFromParts(typed.nextDueOn);
    if (!isEmptyDate(typed.nextDueOn) && nextDueOn === null) {
      found.nextDueOn = "nextInvalid";
    } else if (nextDueOn !== null && day !== null && nextDueOn < day) {
      found.nextDueOn = "nextBeforeDay";
    }
    const withdrawalUntil = isEmptyDate(typed.withdrawalUntil) ? null : dayFromParts(typed.withdrawalUntil);
    if (!isEmptyDate(typed.withdrawalUntil) && withdrawalUntil === null) {
      found.withdrawalUntil = "withdrawalInvalid";
    } else if (withdrawalUntil !== null && day !== null && withdrawalUntil < day) {
      found.withdrawalUntil = "withdrawalBeforeDay";
    }
    if (day === null || Object.keys(found).length > 0) {
      // The messages are at the start of the form: the keyboard would keep the screen on the field that has the cursor.
      Keyboard.dismiss();
      setProblems(found);
      return notSaved;
    }
    if (JSON.stringify(review) !== JSON.stringify(openedReview)) {
      setProblems({ form: "review" });
      return notSaved;
    }
    setProblems({});
    if (editing && closes && !isAsked) {
      Keyboard.dismiss();
      askToClose(editing.id, () => save(andAnother, true));
      return notSaved;
    }

    inFlight.current = true;
    setSaving(andAnother ? "another" : "one");
    const values = {
      ...{ kind: typed.kind, title, day, nextDueOn, withdrawalUntil, notes: typed.notes.trim() === "" ? null : typed.notes.trim() },
      isEmergency: typed.isEmergency,
      ...(saysCost ? { cost: { amount: amountFrom(typed.cost) }, openedCost } : {}),
    };
    const id = editing?.id ?? newId();
    const result = editing ? await correct(editing.id, { ...values, confirmReview: openedReview, opened }) : await record(profile.id, values, id);
    inFlight.current = false;
    setSaving(null);

    if (!result.ok) {
      if (result.error === "dayBeforeBirth") {
        Keyboard.dismiss();
        setProblems({ day: result.error });
      } else {
        setProblems({ form: result.error === "review" || result.error === "changed" ? result.error : "unknown" });
      }
      return result;
    }
    void sayAlert(alert.state, "sheep_health_records", id);
    if (andAnother) {
      // The kind and the day stay: the next event of the round is often the same but for its title.
      setTyped((current) => ({ ...current, isEmergency: false, title: "", nextDueOn: emptyDate, withdrawalUntil: emptyDate, cost: "", notes: "" }));
      setSaved((before) => ({ words: title, times: (before?.times ?? 0) + 1 }));
      onAsksAlert(false);
      return result;
    }
    onDone();
    return result;
  };

  return (
    <>
      {saved === null ? null : (
        // Under the header, outside the scrolling: it is in view wherever the form is.
        <View className="px-5 py-1.5">
          <Banner tone="neutral" icon="check-circle" text={t("health.saved", { what: saved.words })} />
        </View>
      )}
      <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
        <AboveKeyboard className="gap-3">
          {/* Keep the safety notice in the same scroll block as the fields.
              Scrolling straight to the fields would hide the dates on entry. */}
          <BroughtIntoView className="gap-3">
            {review ? (
              <Banner
                tone={withdrawalDiffers(review) ? "danger" : "warn"}
                icon="alert"
                // What was reported beside the task, two reports, two answers or two pairs of dates: the words say which.
                title={t(sidesWords[question ?? "dates"])}
                text={[
                  ...(review.wasKind !== undefined
                    ? [`${t("health.kind")}: ${careWords(review.wasKind, review.wasTitle)} → ${careWords(review.nowKind, review.nowTitle)}`]
                    : []),
                  ...(review.wasDay && review.nowDay ? [`${t("health.day")}: ${date(review.wasDay)} → ${date(review.nowDay)}`] : []),
                  `${t("health.withdrawalUntil")}: ${date(review.wasUntil)} → ${date(review.nowUntil)}`,
                  `${t("health.nextDueOn")}: ${date(review.wasDue)} → ${date(review.nowDue)}`,
                  ...(review.more ?? []).map((side) =>
                    [
                      `${t("health.reviewAlso")} — ${side.kind ? `${careWords(side.kind, side.title)} · ` : ""}${side.day ? `${date(side.day)} · ` : ""}`,
                      `${t("health.withdrawalUntil")}: ${date(side.until)} · ${t("health.nextDueOn")}: ${date(side.due)}`,
                    ].join(""),
                  ),
                  t(adviceWords[question ?? "dates"]),
                ].join("\n")}
              />
            ) : null}
            {/* An animal of the flock can need help now. Pressed, what is wrong with it is the thing to say. */}
            {profile.status === "alive" ? (
              <Card padding="tight">
                <SwitchRow
                  title={t("health.emergency.title")}
                  description={emergencyWords}
                  value={typed.isEmergency}
                  onChange={(isEmergency) => {
                    type({ isEmergency, ...(isEmergency && !editing && typed.title === "" ? { kind: "treatment" as const } : {}) }, []);
                    onAsksAlert(isEmergency && !isKnown);
                  }}
                />
                {alert.state === "on" ? (
                  <AppText variant="description" className="pb-1 pt-0.5">
                    {tNotifications("alert.call")}
                  </AppText>
                ) : null}
              </Card>
            ) : null}
            <FieldGroup label={t("health.kind")}>
              <SegmentedControl
                twoColumns
                accessibilityLabel={t("health.kind")}
                segments={kindSegments}
                value={typed.kind}
                onChange={(kind) => type({ kind }, [])}
              />
            </FieldGroup>
            <TextField
              ref={titleInput}
              label={t(typed.isEmergency ? "health.emergency.what" : "health.title")}
              value={typed.title}
              onChangeText={(title) => type({ title }, ["title"])}
              placeholder={t(typed.isEmergency ? "health.emergency.whatPlaceholder" : "health.titlePlaceholder")}
              // The first thing this screen asks: the keys are there when it opens.
              autoFocus={!editing}
              autoCapitalize="sentences"
              autoCorrect={false}
              autoComplete="off"
              maxLength={longestHealthTitle}
              returnKeyType="next"
              error={problems.title ? t(`health.errors.${problems.title}`) : undefined}
            />
            <DateField
              label={t("health.day")}
              value={typed.day}
              onChange={(day) => type({ day }, ["day"])}
              error={problems.day ? t(`health.errors.${problems.day}`) : undefined}
            />
            <DateField
              label={t("health.nextDueOn")}
              optional
              value={typed.nextDueOn}
              onChange={(nextDueOn) => type({ nextDueOn }, ["nextDueOn"])}
              hint={t("health.nextDueHint")}
              error={problems.nextDueOn ? t(`health.errors.${problems.nextDueOn}`) : undefined}
            />
            <DateField
              label={t("health.withdrawalUntil")}
              optional
              value={typed.withdrawalUntil}
              onChange={(withdrawalUntil) => type({ withdrawalUntil }, ["withdrawalUntil"])}
              hint={heldUntil === null ? t("health.withdrawalHint") : t("health.saleHold", { date: formatCalendarDay(heldUntil, i18n.language) })}
              error={problems.withdrawalUntil ? t(`health.errors.${problems.withdrawalUntil}`) : undefined}
            />
          </BroughtIntoView>
          {saysCost ? (
            <CostField value={typed.cost} onChange={(cost) => type({ cost }, [])} />
          ) : isOwner ? (
            <AppText variant="description" color="muted">
              {tFinance("cost.waits")}
            </AppText>
          ) : null}
          <TextField
            label={t("health.notes")}
            optional
            value={typed.notes}
            onChangeText={(notes) => type({ notes }, [])}
            placeholder={t("health.notesPlaceholder")}
            maxLength={longestHealthNotes}
            multiline
            autoCapitalize="sentences"
          />
          {problems.form ? (
            <Banner tone="danger" icon="alert" text={t(problems.form === "review" ? "health.reviewChanged" : `health.errors.${problems.form}`)} />
          ) : null}
          <View className="gap-1 pt-1">
            <Button
              label={review ? t(otherCare ? "health.confirmCare" : "health.confirmDates") : alert.saveLabel(t("health.save"))}
              loading={saving === "one"}
              disabled={saving === "another"}
              onPress={() => void save(false)}
            />
            {editing ? null : (
              <Button
                variant="ghost"
                label={t("health.saveAndAdd")}
                loading={saving === "another"}
                disabled={saving === "one"}
                onPress={() => void save(true)}
              />
            )}
          </View>
        </AboveKeyboard>
        {checklistId ? (
          <View className="pt-4 gap-2">
            <Banner tone="neutral" icon="tasks" text={t("health.linkedCare")} />
            <Button
              variant="soft"
              label={t("health.openChecklist")}
              disabled={saving !== null}
              onPress={() => (overChecklist ? onDone() : router.push({ pathname: "/tasks/batch", params: { id: checklistId } }, { withAnchor: true }))}
            />
          </View>
        ) : editing ? (
          <QuestionAtEnd
            action={t("health.remove.action")}
            hint={t("health.remove.hint")}
            question={t("health.remove.question", { title: editing.title })}
            text={t("health.remove.text")}
            keep={t("health.remove.keep")}
            confirm={t("health.remove.confirm")}
            failed={t("health.remove.failed")}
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
    </>
  );
}

// The list to pick one animal of the flock from, for a health event: what the
// "Vaccine or treatment" of the quick add sheet opens, and its "Emergency"
// (`emergency` in the address). A press on an animal opens the form of a new
// event in the place of this list.
export function PickForHealthScreen() {
  const { t } = useTranslation("sheep");
  const router = useRouter();
  const goBack = useGoBack("/animals");
  const { emergency } = useLocalSearchParams<{ emergency?: string | string[] }>();
  const { animals } = useFlock();
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));

  return (
    <Screen>
      <SheepPicker
        title={t(emergency === undefined ? "health.pickTitle" : "health.emergency.report")}
        banner={<SyncBanner />}
        // Whoever comes here in a hurry is not to believe that somebody has been told.
        note={emergency === undefined ? undefined : t("health.emergency.pickText")}
        // An event is recorded for an animal of the flock that is not waiting for the server.
        animals={animals?.filter((animal) => animal.status === "alive" && animal.refused === null)}
        today={today}
        autoFocus
        onPick={(animal) =>
          router.replace({ pathname: "/animals/sheep/health", params: { id: animal.id, ...(emergency === undefined ? {} : { emergency: "yes" }) } })
        }
        onClose={goBack}
      />
    </Screen>
  );
}
