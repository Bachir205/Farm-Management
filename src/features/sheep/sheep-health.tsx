import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { useIsAlone } from "@/features/notifications/use-alert";
import { formatCalendarDay, formatNearDay } from "@/lib/i18n/format";
import colors from "@/lib/theme/colors.json";
import { AppText, Badge, Banner, Button, Card, Chip, EmptyState, Icon, Row, type BadgeProps, type ChipProps } from "@/lib/ui";

import { useAskToClose } from "./close-emergency";
import {
  dueStatusOf,
  disputedWithdrawal,
  emergenciesOf,
  groupHealth,
  healthKinds,
  nextDueOf,
  questionKindOf,
  saleHoldsOn,
  standingCare,
  withdrawalOf,
  type AcceptedCare,
  type Due,
  type HealthFlag,
  type HealthGroup,
  type HealthKind,
  type HealthRecord,
  type RefusedHealth,
  type Withdrawal,
} from "./health-records";
import type { SheepStatus } from "./sheep-records";

// What one side of a question says was given: "Treatment · Oxytetracycline",
// or that the task plans no care.
export function useCareWords() {
  const { t } = useTranslation("sheep");
  return (kind: string | null | undefined, title: string | null | undefined) =>
    kind && title ? `${healthKinds.includes(kind as HealthKind) ? t(`health.kinds.${kind as HealthKind}`) : kind} · ${title}` : t("health.reviewNoCare");
}

// The chip of an event: what is due of its vaccine or product, or until when
// the animal must not be sold. Never by the colour alone.
export function useHealthChips() {
  const { t, i18n } = useTranslation("sheep");

  const dueChip = (due: Due): ChipProps => {
    if (due.status === "overdue") {
      return { tone: "danger", icon: "alert", label: t("health.overdue") };
    }
    if (due.status === "dueSoon") {
      return { tone: "warn", icon: "clock", label: due.daysLeft === 0 ? t("health.dueToday") : t("health.inDays", { count: due.daysLeft }) };
    }
    return { tone: "ok", icon: "check-circle", label: t("health.upToDate") };
  };
  // With its last day, on which the animal must not be sold either.
  const withdrawalChip = (withdrawal: Withdrawal, today: string): ChipProps => ({
    tone: "danger",
    icon: "alert",
    label: t("health.saleHold", { date: formatNearDay(withdrawal.until, i18n.language, today) }),
  });
  // The chip of a row of the flock, when the animal's health has something to say.
  const emergencyChip: ChipProps = { tone: "danger", icon: "alert", label: t("health.emergency.title") };
  const flagChip = (flag: HealthFlag): ChipProps => {
    switch (flag.kind) {
      case "withdrawal":
      case "review":
        return { tone: "danger", icon: "alert", label: t("health.doNotSell") };
      case "emergency":
        return emergencyChip;
      case "due":
        return { tone: "warn", icon: "syringe", label: t(flag.care === "deworming" ? "health.dewormingDue" : "health.vaccineDue") };
    }
  };

  return { dueChip, withdrawalChip, emergencyChip, flagChip };
}

// An animal that needs help now, under its head on every section of its profile: what is
// wrong with it, since when, whether the farm knows of it yet, and the way to close that
// emergency. Each open one has a card of its own, as each is closed by itself.
export function EmergencyCards({ records, today }: { records: readonly HealthRecord[]; today: string }) {
  const { t, i18n } = useTranslation("sheep");
  const { t: tNotifications } = useTranslation("notifications");
  const askToClose = useAskToClose();
  const isAlone = useIsAlone();

  return emergenciesOf(records).map((emergency) => (
    <Card key={emergency.id} className="gap-3 border-danger" testID="emergency">
      <View accessibilityRole="alert" className="flex-row items-center gap-3">
        <Badge tone="danger" icon="alert" />
        <View className="flex-1">
          <AppText variant="strong" color="danger">
            {t("health.emergency.since", { date: formatNearDay(emergency.day, i18n.language, today) })}
          </AppText>
          <AppText>{emergency.title}</AppText>
          {emergency.notSent && !isAlone ? (
            <View className="flex-row items-center gap-1.5 pt-0.5">
              <Icon name="cloud-off" size={16} color={colors["ink-2"]} />
              <AppText variant="description" color="muted" className="shrink">
                {tNotifications("alert.notSent")}
              </AppText>
            </View>
          ) : null}
        </View>
      </View>
      {/* What the server refused of it is put right first, on its card. */}
      {emergency.refused ? null : <Button variant="soft" size="small" label={t("health.emergency.close")} onPress={() => askToClose(emergency.id)} />}
    </Card>
  ));
}

type WithdrawalBannerProps = {
  records: readonly HealthRecord[];
  today: string;
  // What became of the animal, and when.
  status: SheepStatus;
  leftOn: string | null;
  onOpen: () => void;
};

// The red banner of an animal that must not be sold yet, under its head on
// every section of its profile. A press opens the health section. One that was
// sold is no longer to be held back: that it was, on that day, is said in its place.
export function WithdrawalBanner({ records, today, status, leftOn, onOpen }: WithdrawalBannerProps) {
  const { t, i18n } = useTranslation("sheep");
  if (status !== "alive") {
    const [hold] = status === "sold" && leftOn !== null ? saleHoldsOn(records, leftOn) : [];
    if (!hold || leftOn === null) {
      return null;
    }
    const day = (value: string) => formatNearDay(value, i18n.language, today);
    const text =
      hold.isUnsure || hold.until === null
        ? t("leave.hold.soldUnsure", { sold: day(leftOn) })
        : t("leave.hold.sold", { sold: day(leftOn), date: day(hold.until) });
    return <Banner tone="warn" icon="alert" text={text} onPress={onOpen} />;
  }
  const withdrawal = withdrawalOf(records, today);
  if (standingCare(records).some(disputedWithdrawal)) {
    return (
      <Banner
        tone="danger"
        icon="alert"
        title={withdrawal ? t("health.saleHold", { date: formatNearDay(withdrawal.until, i18n.language, today) }) : t("health.doNotSell")}
        text={t("health.reviewHold")}
        onPress={onOpen}
      />
    );
  }
  if (!withdrawal) {
    return null;
  }
  return (
    <Banner
      tone="danger"
      icon="alert"
      title={t("health.saleHold", { date: formatNearDay(withdrawal.until, i18n.language, today) })}
      text={t("health.withdrawalAfter", { date: formatNearDay(withdrawal.day, i18n.language, today) })}
      onPress={onOpen}
    />
  );
}

type HealthRowProps = {
  records: readonly HealthRecord[] | undefined;
  today: string;
  // One that was sold or died needs no help and has no care to come.
  inFlock: boolean;
  onOpen: () => void;
};

// The row of the overview that leads to the health section. What somebody has to see to comes
// first: that the animal needs help now, and what is to be checked of its care. Then the day of
// the next care, or that no reminder is planned: never that the animal is well, which nobody noted.
export function HealthRow({ records, today, inFlock, onOpen }: HealthRowProps) {
  const { t, i18n } = useTranslation("sheep");
  const { dueChip } = useHealthChips();

  let description: string | undefined;
  let chip: ChipProps | undefined;
  let tone: BadgeProps["tone"] = "neutral";
  if (records) {
    const standing = standingCare(records);
    const isOpen = inFlock && emergenciesOf(records).length > 0;
    const isRefused = records.some((record) => record.refused);
    const toSeeTo = [
      isOpen ? t("health.emergency.open") : null,
      standing.some((record) => record.review) ? t("health.reviewTitle") : null,
      isRefused ? t("health.entryRefused") : null,
    ].filter((part) => part !== null);
    const due = inFlock ? nextDueOf(records, today) : null;
    if (toSeeTo.length > 0) {
      description = toSeeTo.join(" · ");
      tone = isOpen || isRefused || standing.some(disputedWithdrawal) ? "danger" : "warn";
    } else if (due) {
      description = t("health.entryDue", { title: due.record.title, date: formatNearDay(due.day, i18n.language, today) });
      // A day that is far says itself when it is.
      chip = due.status === "upToDate" ? undefined : dueChip(due);
      tone = chip?.tone === "danger" || chip?.tone === "warn" ? chip.tone : "neutral";
    } else {
      description = records.length > 0 ? t("health.entryNoReminder") : t("health.entryNone");
    }
  }
  return (
    <Row
      leading={<Badge tone={tone} icon="syringe" />}
      title={t("health.entry")}
      description={description}
      beside={chip ? <Chip {...chip} /> : undefined}
      trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
      onPress={onOpen}
    />
  );
}

type SheepHealthProps = {
  records: readonly HealthRecord[];
  today: string;
  // Whether the animal is still in the flock: only then is an event recorded.
  canRecord: boolean;
  onOpen: (recordId: string) => void;
  onRecord: () => void;
  onGiveUp: (recordId: string) => void;
};

const groups: readonly HealthGroup[] = ["vaccines", "treatments", "vetVisits"];

// The health section of a profile: the events in three parts, each with what
// is due or until when the animal must not be sold, and the way to record one.
export function SheepHealth({ records, today, canRecord, onOpen, onRecord, onGiveUp }: SheepHealthProps) {
  const { t } = useTranslation("sheep");
  const grouped = groupHealth(records);

  if (records.length === 0) {
    return (
      <EmptyState icon="syringe" title={t("health.empty.title")} text={t("health.empty.text")}>
        {canRecord ? <Button icon="plus" label={t("health.record")} onPress={onRecord} /> : null}
      </EmptyState>
    );
  }
  return (
    <View className="gap-4">
      {groups.map((group) =>
        grouped[group].length === 0 ? null : (
          <View key={group} className="gap-2">
            <AppText variant="subtitle" accessibilityRole="header">
              {t(`health.groups.${group}`)}
            </AppText>
            {grouped[group].map((record) =>
              record.refused ? (
                <RefusedHealthCard
                  key={record.id}
                  record={record}
                  refused={record.refused}
                  onCorrect={() => onOpen(record.id)}
                  onGiveUp={() => onGiveUp(record.id)}
                />
              ) : (
                <HealthEvent key={record.id} record={record} records={records} today={today} onOpen={() => onOpen(record.id)} />
              ),
            )}
          </View>
        ),
      )}
    </View>
  );
}

// One event: its title, the day it was done or when the next is due, its
// notes, and its chip. A press opens it to be corrected.
function HealthEvent({ record, records, today, onOpen }: { record: HealthRecord; records: readonly HealthRecord[]; today: string; onOpen: () => void }) {
  const { t, i18n } = useTranslation("sheep");
  const { dueChip, withdrawalChip, emergencyChip } = useHealthChips();
  const careWords = useCareWords();
  const due = dueStatusOf(record, records, today);
  // What there is to check, in a sentence that names every product it is about.
  const review = record.review;
  const question = questionKindOf(record);
  const toCheck =
    !review || question === null
      ? ""
      : question === "answers"
        ? t("health.reviewEntryChoices")
        : question === "plan"
          ? t("health.reviewEntryPlan", { reported: careWords(review.wasKind, review.wasTitle), planned: careWords(review.nowKind, review.nowTitle) })
          : question === "dates"
            ? t("health.reviewEntry")
            : review.wasKind !== undefined
              ? t("health.reviewEntryReports", { other: careWords(review.wasKind, review.wasTitle) })
              : t("health.reviewEntryDay", { date: formatCalendarDay(review.wasDay ?? record.day, i18n.language) });
  const withdrawal =
    record.withdrawalUntil !== null && record.withdrawalUntil >= today ? { until: record.withdrawalUntil, day: record.day, title: record.title } : null;
  const chip = withdrawal ? withdrawalChip(withdrawal, today) : record.emergency === "open" ? emergencyChip : due ? dueChip(due) : undefined;
  const parts = [formatCalendarDay(record.day, i18n.language)];
  if (record.emergency === "over") {
    parts.push(t("health.emergency.was"));
  }
  if (due) {
    parts.push(t("health.next", { date: formatNearDay(due.day, i18n.language, today) }));
  } else if (record.notes) {
    parts.push(record.notes);
  }

  return (
    <View className="gap-1">
      {record.review ? (
        <Banner
          tone={disputedWithdrawal(record) ? "danger" : "warn"}
          icon="alert"
          title={t(record.review.wasKind !== undefined ? "health.reviewTitleCare" : "health.reviewTitle")}
          text={toCheck}
          onPress={onOpen}
        />
      ) : null}
      <Row
        title={record.title}
        description={parts.join(" · ")}
        beside={chip ? <Chip {...chip} /> : undefined}
        trailing={<Icon name="edit" size={20} color={colors["ink-2"]} />}
        onPress={onOpen}
      />
    </View>
  );
}

// One version of a care, whole: what was given, its day and its two dates. Its
// notes are there as well when they are what differs, and so is whether it was an emergency.
function CareVersion({ from, care, saysEmergency }: { from: string; care: AcceptedCare; saysEmergency: boolean }) {
  const { t, i18n } = useTranslation("sheep");
  const careWords = useCareWords();
  const day = (value: string) => formatCalendarDay(value, i18n.language);
  const parts = [careWords(care.kind, care.title), day(care.day)];
  if (care.nextDueOn !== null) {
    parts.push(t("health.next", { date: day(care.nextDueOn) }));
  }
  parts.push(care.withdrawalUntil !== null ? t("health.saleHold", { date: day(care.withdrawalUntil) }) : t("health.refused.noWithdrawal"));
  if (saysEmergency) {
    parts.push(t(care.emergency === "open" ? "health.emergency.title" : care.emergency === "over" ? "health.emergency.was" : "health.emergency.none"));
  }
  return (
    <View>
      <AppText variant="description" color="muted">
        {from}
      </AppText>
      <AppText>{parts.join(" · ")}</AppText>
      {care.notes === undefined ? null : <AppText>{t("health.refused.notes", { notes: care.notes ?? t("health.notSet") })}</AppText>}
    </View>
  );
}

// An event the server would not take as this phone has it: the card says so,
// in red, and offers to correct it or to give it up. When the farm has a
// version of it, someone else's as a rule, both are there to compare.
function RefusedHealthCard({
  record,
  refused,
  onCorrect,
  onGiveUp,
}: {
  record: HealthRecord;
  refused: RefusedHealth;
  onCorrect: () => void;
  onGiveUp: () => void;
}) {
  const { t, i18n } = useTranslation("sheep");
  const { accepted } = record;
  const reason = refused.otherDose
    ? "health.refused.otherDose"
    : accepted === "removed"
      ? "health.refused.removedByFarm"
      : refused.removal
        ? refused.reported
          ? "health.refused.reported"
          : "health.refused.removal"
        : refused.unborn
          ? "refused.unborn"
          : "health.refused.notSaved";
  // The notes of this phone are shown beside other ones of the farm, and when they would go with an event that was removed.
  const notes = accepted === "removed" ? (record.notes ?? undefined) : accepted?.notes === undefined ? undefined : record.notes;
  const giveUp = refused.isNew ? "refused.remove" : accepted === "removed" ? "health.refused.removeHere" : accepted ? "health.refused.useFarm" : "refused.undo";
  const saysEmergency = accepted !== undefined && accepted !== "removed" && accepted.emergency !== record.emergency;

  return (
    <Card className="gap-3">
      <View className="flex-row items-center gap-3">
        <Badge tone="danger" icon="alert" />
        <View className="flex-1">
          <AppText variant="strong">{`${record.title} · ${formatCalendarDay(record.day, i18n.language)}`}</AppText>
          <AppText variant="description" color="danger">
            {t(reason)}
          </AppText>
          {refused.otherDose && record.notes ? <AppText selectable>{record.notes}</AppText> : null}
        </View>
      </View>
      {accepted ? (
        <View className="gap-2">
          {refused.removal ? null : (
            <CareVersion
              from={t("health.refused.thisPhone")}
              care={{ ...record, notes }}
              saysEmergency={saysEmergency || (accepted === "removed" && record.emergency !== undefined)}
            />
          )}
          {accepted === "removed" ? null : <CareVersion from={t("health.refused.farm")} care={accepted} saysEmergency={saysEmergency} />}
          {refused.removal ? null : (
            <AppText variant="description" color="muted">
              {t("health.refused.keepMine")}
            </AppText>
          )}
        </View>
      ) : null}
      {/* Side by side while both labels fit, one under the other when they do not. */}
      <View className="flex-row flex-wrap gap-2.5">
        {refused.removal || refused.otherDose ? null : (
          <Button className="grow" variant="soft" size="small" icon="edit" label={t("refused.correct")} onPress={onCorrect} />
        )}
        <Button className="grow" variant={refused.removal ? "soft" : "ghost"} size="small" label={t(giveUp)} onPress={onGiveUp} />
      </View>
    </Card>
  );
}
