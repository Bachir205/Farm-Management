import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { NothingYet } from "@/features/farm/nothing-yet";
import { formatNearDay } from "@/lib/i18n/format";
import colors from "@/lib/theme/colors.json";
import { AppText, Badge, Button, Card, Chip, EmptyState, Icon, ProgressBar, Row, StatCard, type ChipProps } from "@/lib/ui";

import {
  breedingSummary,
  carryingOf,
  gestationDays,
  gestationOf,
  isCarrying,
  upcomingLambings,
  type Gestation,
  type Mating,
  type RefusedMating,
} from "./breeding-records";
import type { SheepSex } from "./sheep-records";
import { titleOf } from "./sheep-words";

// The chip of a lambing to come: how far it is, never by the colour alone.
export function useLambingChip() {
  const { t } = useTranslation("sheep");

  return (gestation: Gestation): ChipProps => {
    switch (gestation.state) {
      case "overdue":
        return { tone: "danger", icon: "alert", label: t("breeding.overdue", { count: -gestation.daysLeft }) };
      case "dueToday":
        return { tone: "warn", icon: "clock", label: t("breeding.dueToday") };
      case "soon":
        return { tone: "warn", icon: "clock", label: t("breeding.inDays", { count: gestation.daysLeft }) };
      default:
        return { tone: "neutral", icon: "calendar", label: t("breeding.inDays", { count: gestation.daysLeft }) };
    }
  };
}

// What a mating says of itself in one line: when, and with which ram.
export function useMatingWords() {
  const { t, i18n } = useTranslation("sheep");
  return (mating: Mating, today: string) =>
    mating.ram
      ? t("breeding.matedWith", { date: formatNearDay(mating.matedOn, i18n.language, today), tag: mating.ram.tag })
      : t("breeding.matedOn", { date: formatNearDay(mating.matedOn, i18n.language, today) });
}

type LambingCardProps = {
  mating: Mating;
  today: string;
  // Whether the ewe is named on the card (the herd view), or the card is on her own profile.
  named: boolean;
  onOpen: () => void;
  onBirth: () => void;
};

// A lambing to come: the ewe, the mating, how far the gestation is on its bar,
// and the way to record the birth. A press opens the ewe's breeding.
export function LambingCard({ mating, today, named, onOpen, onBirth }: LambingCardProps) {
  const { t, i18n } = useTranslation("sheep");
  const lambingChip = useLambingChip();
  const matingWords = useMatingWords();
  const gestation = gestationOf(mating, today);
  const progress = t("breeding.progress", { day: gestation.day, total: gestationDays, date: formatNearDay(mating.expectedOn, i18n.language, today) });

  return (
    <Card className="gap-2.5" testID="lambing-card">
      <View className="flex-row flex-wrap items-start gap-x-3 gap-y-1.5">
        <View className="min-w-[45%] flex-1">
          <AppText variant="strong">{named ? titleOf(mating.ewe) : t("breeding.carrying")}</AppText>
          <AppText variant="description" color="muted">
            {matingWords(mating, today)}
          </AppText>
        </View>
        <Chip {...lambingChip(gestation)} />
      </View>
      <ProgressBar
        value={gestation.progress}
        tone={gestation.state === "overdue" ? "danger" : gestation.state === "later" ? "ok" : "warn"}
        accessibilityLabel={progress}
      />
      <AppText variant="description" color="muted">
        {progress}
      </AppText>
      <View className="flex-row flex-wrap gap-2.5">
        {named ? <Button className="grow" variant="soft" size="small" label={t("breeding.entry")} onPress={onOpen} /> : null}
        <Button className="grow" size="small" icon="sheep" label={t("breeding.recordBirth")} onPress={onBirth} />
      </View>
    </Card>
  );
}

type BreedingSectionProps = {
  matings: readonly Mating[];
  today: string;
  onOpenEwe: (eweId: string) => void;
  onBirth: (mating: Mating) => void;
  onHistory: () => void;
  onGiveUp: (matingId: string) => void;
};

// The herd view of the Animals tab: three numbers, then the lambings to come,
// the nearest first, with the way to the whole history.
export function BreedingSection({ matings, today, onOpenEwe, onBirth, onHistory, onGiveUp }: BreedingSectionProps) {
  const { t } = useTranslation("sheep");
  const summary = breedingSummary(matings, today);
  const upcoming = upcomingLambings(matings);
  const refused = matings.filter((mating) => mating.refused);

  return (
    <View className="gap-3">
      <View className="flex-row gap-2.5">
        <StatCard value={String(summary.pregnant)} label={t("breeding.stats.pregnant")} />
        <StatCard value={String(summary.lambingSoon)} label={t("breeding.stats.lambingSoon")} />
        <StatCard value={String(summary.ramsInUse)} label={t("breeding.stats.ramsInUse")} />
      </View>
      {refused.map((mating) => (
        <RefusedMatingCard
          key={mating.id}
          mating={mating}
          refused={mating.refused as RefusedMating}
          today={today}
          onCorrect={() => onOpenEwe(mating.ewe.id)}
          onGiveUp={() => onGiveUp(mating.id)}
        />
      ))}
      <View className="flex-row items-center justify-between gap-2">
        <AppText variant="subtitle" accessibilityRole="header">
          {t("breeding.upcoming")}
        </AppText>
        <View className="-mr-3">
          <Button variant="ghost" size="small" label={t("breeding.history")} onPress={onHistory} />
        </View>
      </View>
      {upcoming.length === 0 ? (
        <NothingYet icon="heart" title={t("breeding.noUpcoming.title")} text={t("breeding.noUpcoming.text")} />
      ) : (
        upcoming.map((mating) => (
          <LambingCard key={mating.id} mating={mating} today={today} named onOpen={() => onOpenEwe(mating.ewe.id)} onBirth={() => onBirth(mating)} />
        ))
      )}
    </View>
  );
}

// The row of the overview that leads to the breeding of an animal, with what
// is recorded of it: the lambing due for a ewe that carries, else the matings.
export function BreedingRow({ matings, sex, today, onOpen }: { matings: readonly Mating[] | undefined; sex: SheepSex; today: string; onOpen: () => void }) {
  const { t, i18n } = useTranslation("sheep");
  const lambingChip = useLambingChip();

  let description: string | undefined;
  let chip: ChipProps | undefined;
  if (matings) {
    const carrying = sex === "female" ? carryingOf(matings, matings[0]?.ewe.id ?? "") : null;
    if (carrying) {
      const gestation = gestationOf(carrying, today);
      description = t("breeding.entryDue", { date: formatNearDay(carrying.expectedOn, i18n.language, today) });
      chip = lambingChip(gestation);
    } else {
      const lambed = matings.find((mating) => mating.status === "lambed" && mating.lambedOn !== null);
      description =
        sex === "female" && lambed?.lambedOn
          ? t("breeding.entryLambed", { date: formatNearDay(lambed.lambedOn, i18n.language, today) })
          : matings.length > 0
            ? t("breeding.entryMated", { count: matings.length })
            : t("breeding.entryNone");
    }
  }
  return (
    <Row
      leading={<Badge tone={chip?.tone === "danger" || chip?.tone === "warn" ? chip.tone : "neutral"} icon="heart" />}
      title={t("breeding.entry")}
      description={description}
      trailing={
        <View className="flex-row items-center gap-2">
          {chip ? <Chip {...chip} /> : null}
          <Icon name="chevron-right" size={20} color={colors["ink-2"]} />
        </View>
      }
      onPress={onOpen}
    />
  );
}

type SheepBreedingProps = {
  sheepId: string;
  sex: SheepSex;
  matings: readonly Mating[];
  today: string;
  // Whether the animal is in the flock: only then are a mating and a birth recorded.
  canRecord: boolean;
  onOpen: (matingId: string) => void;
  onRecordMating: () => void;
  onBirth: (mating: Mating | null) => void;
  onGiveUp: (matingId: string) => void;
};

// The breeding section of a profile: for a ewe, the gestation under way with
// the way to record the birth, then her matings and lambings; for a ram, the
// matings he sired.
export function SheepBreeding({ sheepId, sex, matings, today, canRecord, onOpen, onRecordMating, onBirth, onGiveUp }: SheepBreedingProps) {
  const { t } = useTranslation("sheep");
  const carrying = sex === "female" ? carryingOf(matings, sheepId) : null;
  const others = matings.filter((mating) => mating.id !== carrying?.id);

  if (matings.length === 0) {
    const empty = sex === "female" ? t("breeding.sectionEmpty.title") : t("breeding.sectionEmptyRam.title");
    return (
      <EmptyState icon="heart" title={empty} text={sex === "female" ? t("breeding.sectionEmpty.text") : t("breeding.sectionEmptyRam.text")}>
        {canRecord ? <Button icon="plus" label={t("breeding.recordMating")} onPress={onRecordMating} /> : null}
      </EmptyState>
    );
  }
  return (
    <View className="gap-3">
      {carrying ? <LambingCard mating={carrying} today={today} named={false} onOpen={() => onOpen(carrying.id)} onBirth={() => onBirth(carrying)} /> : null}
      {others.length > 0 ? (
        <AppText variant="subtitle" accessibilityRole="header">
          {t("breeding.history")}
        </AppText>
      ) : null}
      {others.map((mating) =>
        mating.refused ? (
          <RefusedMatingCard
            key={mating.id}
            mating={mating}
            refused={mating.refused}
            today={today}
            onCorrect={() => onOpen(mating.id)}
            onGiveUp={() => onGiveUp(mating.id)}
          />
        ) : (
          <MatingRow key={mating.id} mating={mating} today={today} ofRam={sex === "male"} onOpen={() => onOpen(mating.id)} />
        ),
      )}
    </View>
  );
}

type MatingRowProps = {
  mating: Mating;
  today: string;
  // Whether the row is on the profile of the ram, which names the ewe instead.
  ofRam: boolean;
  // Whether the ewe is the title of the row (the history of the farm), or the
  // row is on her own profile and what became of the mating is.
  named?: boolean;
  onOpen: () => void;
};

// One mating of the history: what became of it, when, and the other animal.
export function MatingRow({ mating, today, ofRam, named = false, onOpen }: MatingRowProps) {
  const { t, i18n } = useTranslation("sheep");
  const matingWords = useMatingWords();
  const parts = [
    named ? t(`breeding.status.${mating.status}`) : null,
    ofRam ? t("breeding.matedOn", { date: formatNearDay(mating.matedOn, i18n.language, today) }) : matingWords(mating, today),
    ofRam ? t("breeding.withEwe", { tag: mating.ewe.tag }) : null,
    mating.status === "lambed" && mating.lambedOn ? t("breeding.lambedOn", { date: formatNearDay(mating.lambedOn, i18n.language, today) }) : null,
    mating.stillborn > 0 ? t("breeding.stillborn", { count: mating.stillborn }) : null,
  ].filter((part) => part !== null);
  const tone: ChipProps["tone"] = mating.status === "lambed" ? "ok" : mating.status === "failed" ? "neutral" : isCarrying(mating) ? "warn" : "neutral";

  return (
    <View testID="mating-row">
      <Row
        leading={<Badge tone={tone === "neutral" ? "neutral" : tone} icon={mating.status === "lambed" ? "sheep" : "heart"} />}
        title={named ? titleOf(mating.ewe) : t(`breeding.status.${mating.status}`)}
        description={parts.join(" · ")}
        trailing={<Icon name="edit" size={20} color={colors["ink-2"]} />}
        onPress={onOpen}
      />
    </View>
  );
}

// A mating the server would not take as this phone has it: the card says so,
// in red, and offers to correct it or to give it up.
export function RefusedMatingCard({
  mating,
  refused,
  today,
  onCorrect,
  onGiveUp,
}: {
  mating: Mating;
  refused: RefusedMating;
  today: string;
  onCorrect: () => void;
  onGiveUp: () => void;
}) {
  const { t } = useTranslation("sheep");
  const matingWords = useMatingWords();

  return (
    <Card className="gap-3">
      <View className="flex-row items-center gap-3">
        <Badge tone="danger" icon="alert" />
        <View className="flex-1">
          <AppText variant="strong">{`${titleOf(mating.ewe)} · ${matingWords(mating, today)}`}</AppText>
          <AppText variant="description" color="danger">
            {t(refused.removal ? "breeding.refused.removal" : "breeding.refused.notSaved")}
          </AppText>
        </View>
      </View>
      <View className="flex-row flex-wrap gap-2.5">
        {refused.removal ? null : <Button className="grow" variant="soft" size="small" icon="edit" label={t("refused.correct")} onPress={onCorrect} />}
        <Button
          className="grow"
          variant={refused.removal ? "soft" : "ghost"}
          size="small"
          label={t(refused.isNew ? "refused.remove" : "refused.undo")}
          onPress={onGiveUp}
        />
      </View>
    </Card>
  );
}
