import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { NothingYet } from "@/features/farm/nothing-yet";
import { formatNearDay } from "@/lib/i18n/format";
import colors from "@/lib/theme/colors.json";
import { AppText, Badge, Button, Card, Chip, EmptyState, Icon, ProgressBar, Row, SectionTitle, StatCards, type ChipProps } from "@/lib/ui";

import {
  breedingSummary,
  carryingFrom,
  gestationOf,
  openMatingOf,
  upcomingLambings,
  type Carrying,
  type Gestation,
  type Mating,
  type RefusedMating,
} from "./breeding-records";
import type { SheepSex } from "./sheep-records";
import { titleOf } from "./sheep-words";

// The chip of a lambing to come: how far it is, never by the colour alone. Once its day has
// passed, someone has to look: the birth may only not have been noted.
export function useLambingChip() {
  const { t } = useTranslation("sheep");

  return (gestation: Gestation): ChipProps => {
    switch (gestation.state) {
      case "overdue":
        return { tone: "warn", icon: "clock", label: t("breeding.review") };
      case "dueToday":
        return { tone: "warn", icon: "clock", label: t("breeding.dueToday") };
      case "soon":
        return { tone: "warn", icon: "clock", label: t("breeding.inDays", { count: gestation.daysLeft }) };
      default:
        return { tone: "neutral", icon: "calendar", label: t("breeding.inDays", { count: gestation.daysLeft }) };
    }
  };
}

// The chip of a ewe that carries, and of one that was only mated: nobody has said that she does.
export function useCarryingChip() {
  const { t } = useTranslation("sheep");

  return (carrying: Carrying): ChipProps =>
    carrying === "confirmed"
      ? { tone: "ok", icon: "heart", label: t("breeding.pregnant") }
      : { tone: "neutral", icon: "heart", label: t("breeding.unconfirmed") };
}

// What a mating says of itself in one line: when, and with which ram. A day that was worked
// out from the birth says so wherever it is shown.
export function useMatingWords() {
  const { t, i18n } = useTranslation("sheep");

  return (mating: Mating, today: string, ram = mating.ram): string => {
    const date = formatNearDay(mating.matedOn, i18n.language, today);
    if (mating.dayIs === "estimated") {
      return ram ? t("breeding.estimatedWith", { date, tag: ram.tag }) : t("breeding.estimatedOn", { date });
    }
    return ram ? t("breeding.matedWith", { date, tag: ram.tag }) : t("breeding.matedOn", { date });
  };
}

// The day of a lambing in words, as far as anyone knows: expected from a ewe that carries,
// possible from one that was only mated, and passed without a birth on record. That the ewe
// has not lambed is not said: nobody has noted it, which is all the app knows.
export function useLambingWords() {
  const { t, i18n } = useTranslation("sheep");

  return (mating: Mating, today: string): string => {
    const date = formatNearDay(mating.expectedOn, i18n.language, today);
    if (gestationOf(mating, today).state === "overdue") {
      return t("breeding.passed", { date });
    }
    return t(carryingFrom(mating) === "confirmed" ? "breeding.expected" : "breeding.possible", { date });
  };
}

type LambingCardProps = {
  mating: Mating;
  today: string;
  // Whether the ewe is named on the card (the herd view), or the card is on her own profile.
  named: boolean;
  // To the breeding of the ewe, from the herd view.
  onOpenEwe?: () => void;
  // To the mating, where a person says what became of it.
  onReview: () => void;
  onBirth: () => void;
};

// A lambing to come: the ewe, the mating, the day it is expected, and the way to record the
// birth. Of a ewe that carries, a bar says how far the gestation is. Of one that was only
// mated, the first thing to say is whether she does.
export function LambingCard({ mating, today, named, onOpenEwe, onReview, onBirth }: LambingCardProps) {
  const { t } = useTranslation("sheep");
  const lambingChip = useLambingChip();
  const lambingWords = useLambingWords();
  const matingWords = useMatingWords();
  const gestation = gestationOf(mating, today);
  const isConfirmed = carryingFrom(mating) === "confirmed";
  const expected = lambingWords(mating, today);

  return (
    <Card className="gap-2.5" testID="lambing-card">
      <View className="flex-row flex-wrap items-start gap-x-3 gap-y-1.5">
        <View className="min-w-[45%] flex-1">
          <AppText variant="strong">{named ? titleOf(mating.ewe) : t(isConfirmed ? "breeding.carrying" : "breeding.unconfirmed")}</AppText>
          <AppText variant="description" color="muted">
            {named && !isConfirmed ? `${t("breeding.unconfirmed")} · ${matingWords(mating, today)}` : matingWords(mating, today)}
          </AppText>
        </View>
        <Chip {...lambingChip(gestation)} />
      </View>
      {isConfirmed ? (
        <ProgressBar value={gestation.progress} tone={gestation.state === "later" ? "ok" : "warn"} accessibilityLabel={t("breeding.gestation")} />
      ) : null}
      <AppText variant="description" color="muted">
        {expected}
      </AppText>
      {isConfirmed ? (
        <View className="flex-row flex-wrap gap-2.5">
          {named ? (
            <Button className="grow" variant="soft" size="small" label={t("breeding.entry")} onPress={onOpenEwe} />
          ) : (
            <Button className="grow" variant="soft" size="small" icon="edit" label={t("breeding.form.editTitle")} onPress={onReview} />
          )}
          <Button className="grow" size="small" icon="sheep" label={t("breeding.recordBirth")} onPress={onBirth} />
        </View>
      ) : (
        <View className="flex-row flex-wrap gap-2.5">
          <Button className="grow" variant="soft" size="small" icon="sheep" label={t("breeding.recordBirth")} onPress={onBirth} />
          <Button className="grow" size="small" icon="heart" label={t("breeding.reviewStatus")} onPress={onReview} />
        </View>
      )}
    </Card>
  );
}

type BreedingSectionProps = {
  matings: readonly Mating[];
  today: string;
  onOpenEwe: (eweId: string) => void;
  onReview: (matingId: string) => void;
  onBirth: (mating: Mating) => void;
  onHistory: () => void;
  onGiveUp: (matingId: string) => void;
};

// The herd view of the Animals tab: its numbers, then the lambings to come, the nearest
// first, with the way to the whole history. The ewes that carry and those that were only
// mated are counted apart.
export function BreedingSection({ matings, today, onOpenEwe, onReview, onBirth, onHistory, onGiveUp }: BreedingSectionProps) {
  const { t } = useTranslation("sheep");
  const summary = breedingSummary(matings, today);
  const upcoming = upcomingLambings(matings);
  const refused = matings.filter((mating) => mating.refused);

  return (
    <View className="gap-3">
      <View className="gap-2.5" testID="breeding-stats">
        <StatCards
          stats={[
            { value: String(summary.confirmed), label: t("breeding.stats.confirmed") },
            { value: String(summary.unconfirmed), label: t("breeding.stats.unconfirmed") },
          ]}
        />
        <StatCards
          stats={[
            { value: String(summary.lambingSoon), label: t("breeding.stats.lambingSoon") },
            { value: String(summary.ramsInUse), label: t("breeding.stats.ramsInUse") },
          ]}
        />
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
      <SectionTitle title={t("breeding.upcoming")}>
        <Button variant="ghost" size="small" label={t("breeding.history")} onPress={onHistory} />
      </SectionTitle>
      {upcoming.length === 0 ? (
        <NothingYet icon="heart" title={t("breeding.noUpcoming.title")} text={t("breeding.noUpcoming.text")} />
      ) : (
        upcoming.map((mating) => (
          <LambingCard
            key={mating.id}
            mating={mating}
            today={today}
            named
            onOpenEwe={() => onOpenEwe(mating.ewe.id)}
            onReview={() => onReview(mating.id)}
            onBirth={() => onBirth(mating)}
          />
        ))
      )}
    </View>
  );
}

// The row of the overview that leads to the breeding of an animal, with what is recorded of
// it: the lambing expected of a ewe that was mated, else the matings.
export function BreedingRow({ matings, sex, today, onOpen }: { matings: readonly Mating[] | undefined; sex: SheepSex; today: string; onOpen: () => void }) {
  const { t, i18n } = useTranslation("sheep");
  const lambingChip = useLambingChip();
  const carryingChip = useCarryingChip();
  const lambingWords = useLambingWords();

  let description: string | undefined;
  let chip: ChipProps | undefined;
  if (matings) {
    const open = sex === "female" ? openMatingOf(matings, matings[0]?.ewe.id ?? "") : null;
    if (open) {
      const gestation = gestationOf(open, today);
      description = lambingWords(open, today);
      chip = carryingFrom(open) === "unconfirmed" && gestation.state !== "overdue" ? carryingChip("unconfirmed") : lambingChip(gestation);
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
      beside={chip ? <Chip {...chip} /> : undefined}
      trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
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

// The breeding section of a profile: for a ewe, the mating that waits for its lambing with the
// way to say what became of it, then her matings and lambings; for a ram, the matings he sired.
export function SheepBreeding({ sheepId, sex, matings, today, canRecord, onOpen, onRecordMating, onBirth, onGiveUp }: SheepBreedingProps) {
  const { t } = useTranslation("sheep");
  const open = sex === "female" ? openMatingOf(matings, sheepId) : null;
  const others = matings.filter((mating) => mating.id !== open?.id);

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
      {open ? <LambingCard mating={open} today={today} named={false} onReview={() => onOpen(open.id)} onBirth={() => onBirth(open)} /> : null}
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
    ofRam ? matingWords(mating, today, null) : matingWords(mating, today),
    ofRam ? t("breeding.withEwe", { tag: mating.ewe.tag }) : null,
    mating.status === "lambed" && mating.lambedOn ? t("breeding.lambedOn", { date: formatNearDay(mating.lambedOn, i18n.language, today) }) : null,
    mating.stillborn > 0 ? t("breeding.stillborn", { count: mating.stillborn }) : null,
  ].filter((part) => part !== null);
  const tone: ChipProps["tone"] = mating.status === "lambed" || mating.status === "pregnant" ? "ok" : "neutral";

  return (
    <View testID="mating-row">
      <Row
        leading={<Badge tone={tone} icon={mating.status === "lambed" ? "sheep" : "heart"} />}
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
            {t(refused.removal ? "breeding.refused.removal" : refused.unborn ? "breeding.refused.unborn" : "breeding.refused.notSaved")}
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
