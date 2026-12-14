import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayOf } from "@/lib/calendar-date";
import { formatCalendarDay, formatMoney, formatNearDay, formatNumber, formatSigned } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { AppText, BackHeader, Badge, Button, Card, Chip, EmptyState, Icon, IconButton, Row, Screen, Tabs, Thumb, type ChipProps } from "@/lib/ui";

import { RefusedAnimal, RemoveQuestion } from "./refused-animal";
import type { SheepProfile, SheepStatus } from "./sheep-records";
import { titleOf, useLeftWords, useStageWords } from "./sheep-words";
import { useSheepProfile } from "./use-flock";

// How each status shows: never by its colour alone.
const statusChips: Record<SheepStatus, Pick<ChipProps, "tone" | "icon">> = {
  alive: { tone: "ok", icon: "check-circle" },
  sold: { tone: "neutral", icon: "tag" },
  dead: { tone: "neutral", icon: "minus-circle" },
};

// The sections of a profile. The overview is built: the others are named from
// the start, dimmed, and can be chosen once their feature exists.
type Section = "overview" | "health" | "breeding" | "family";

// One animal: who it is and what the phone knows of it, read from the phone's
// own database. The pencil opens the form that corrects it, where an animal
// entered by mistake is deleted. Under the head, the tabs of its sections, and
// the overview: its weight, with the way to note one and to see them all, and
// a row that records that it was sold or died.
export function SheepProfileScreen() {
  const { t } = useTranslation("sheep");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const { farm } = useFarm();
  const goBack = useGoBack("/animals");
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const sheepId = typeof id === "string" && id !== "" ? id : null;
  const { profile, giveUp } = useSheepProfile(sheepId);

  const edit = () => {
    if (sheepId) {
      router.push({ pathname: "/animals/sheep/edit", params: { id: sheepId } });
    }
  };
  // An animal that is deleted on this phone has no form: the server refused
  // the deletion, and the card on this screen puts it back.
  const canEdit = profile != null && !profile.refused?.removal;
  const openStatus = () => {
    if (sheepId) {
      router.push({ pathname: "/animals/sheep/status", params: { id: sheepId } });
    }
  };
  const addWeight = () => {
    if (sheepId) {
      router.push({ pathname: "/animals/sheep/weight", params: { id: sheepId } });
    }
  };
  const openWeights = () => {
    if (sheepId) {
      router.push({ pathname: "/animals/sheep/weights", params: { id: sheepId } });
    }
  };
  // Ages and the days of this year count from today. The clock is read when the screen comes into view, not each time it is drawn.
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  const soon = t("profile.tabs.soon");

  return (
    <Screen>
      <BackHeader
        title={t("profile.title")}
        subtitle={farm?.name}
        backLabel={tCommon("back")}
        onBack={goBack}
        trailing={canEdit ? <IconButton icon="edit" accessibilityLabel={t("profile.edit")} onPress={edit} /> : undefined}
      />
      <SyncBanner />
      {profile === undefined ? null : profile === null ? (
        <EmptyState icon="sheep" title={t("gone.title")} text={t("gone.text")}>
          <Button variant="soft" label={t("gone.back")} onPress={() => router.replace("/animals")} />
        </EmptyState>
      ) : (
        <ScrollView contentContainerClassName="gap-4 px-5 pb-6 pt-1.5">
          <Refusal profile={profile} onCorrect={edit} onGiveUp={giveUp} onGone={goBack} />
          <Identity profile={profile} today={today} />
          <Tabs<Section>
            accessibilityLabel={t("profile.tabs.label")}
            value="overview"
            // The other sections cannot be chosen yet.
            onChange={() => undefined}
            tabs={[
              { value: "overview", label: t("profile.tabs.overview") },
              { value: "health", label: t("profile.tabs.health"), soon },
              { value: "breeding", label: t("profile.tabs.breeding"), soon },
              { value: "family", label: t("profile.tabs.family"), soon },
            ]}
          />
          <Weights profile={profile} today={today} onAdd={addWeight} onOpenAll={openWeights} />
          {/* What the server refused is put right first: its card is the way out. */}
          {profile.refused ? null : <Leaving profile={profile} isOwner={farm?.role === "owner"} onOpen={openStatus} />}
        </ScrollView>
      )}
    </Screen>
  );
}

// Who the animal is: its tag number and its name, its breed, what it is called
// at its age, the day it was born, and what became of it.
function Identity({ profile, today }: { profile: SheepProfile; today: string }) {
  const { t, i18n } = useTranslation("sheep");
  const stageWords = useStageWords();

  const chip = statusChips[profile.status];

  return (
    <View className="flex-row items-center gap-3.5">
      <Thumb icon="sheep" size="large" />
      <View className="flex-1 gap-0.5">
        {/* On as many lines as it needs: nothing of a tag number is cut on its own screen. */}
        <AppText variant="number">{titleOf(profile)}</AppText>
        <AppText variant="description" color="muted">
          {profile.breed ? `${profile.breed} · ${stageWords(profile, today)}` : stageWords(profile, today)}
        </AppText>
        {profile.birthDay ? (
          <AppText variant="description" color="muted">
            {t(profile.sex === "male" ? "profile.bornMale" : "profile.bornFemale", { date: formatCalendarDay(profile.birthDay, i18n.language) })}
          </AppText>
        ) : null}
        <View className="flex-row flex-wrap gap-1.5 pt-1.5">
          <Chip tone={chip.tone} icon={chip.icon} label={t(`profile.status.${profile.sex}.${profile.status}`)} />
        </View>
      </View>
    </View>
  );
}

type WeightsProps = {
  profile: SheepProfile;
  today: string;
  onAdd: () => void;
  onOpenAll: () => void;
};

// The weight of the animal: the last one noted with the day it was weighed and
// the change since the weighing before, the way to note a new one, and the way
// to all of them. An animal that is gone keeps its weights to read: a new one
// is noted for an animal of the flock. The curve joins this card when it is built.
function Weights({ profile, today, onAdd, onOpenAll }: WeightsProps) {
  const { t, i18n } = useTranslation("sheep");
  const weight = profile.lastWeight;
  // An animal that is deleted on this phone waits to be put back: nothing is noted for it meanwhile.
  const canAdd = profile.status === "alive" && !profile.refused?.removal;
  const change = weight?.change ?? null;
  const gained = change !== null && change.kilograms > 0;

  if (!weight && !canAdd) {
    return null;
  }
  return (
    <Card className="gap-3">
      {weight ? (
        <View className="gap-1">
          <View className="flex-row flex-wrap items-baseline justify-between gap-x-3">
            <View className="flex-row items-baseline gap-2">
              <AppText variant="number">{t("weight", { weight: formatNumber(weight.kilograms, i18n.language) })}</AppText>
              <AppText variant="description" color="muted">
                {t("profile.weight")}
              </AppText>
            </View>
            <AppText variant="description" color="muted">
              {formatCalendarDay(weight.day, i18n.language)}
            </AppText>
          </View>
          {change ? (
            // A gain is green and goes up, a loss is grey and goes down: never the colour alone.
            <View className="flex-row items-center gap-1">
              {change.kilograms === 0 ? null : (
                <Icon name={gained ? "trending-up" : "trending-down"} size={16} color={gained ? colors.primary : colors["ink-2"]} />
              )}
              <AppText variant="description" color={gained ? "primary" : "muted"} className="flex-1">
                {t("weights.changeSince", {
                  change: formatSigned(change.kilograms, i18n.language),
                  date: formatNearDay(change.since, i18n.language, today),
                })}
              </AppText>
            </View>
          ) : null}
        </View>
      ) : (
        <AppText variant="strong">{t("weights.none")}</AppText>
      )}
      {/* Side by side while both labels fit, one under the other when they do not (a small phone, large text). */}
      <View className="flex-row flex-wrap gap-2.5">
        {canAdd ? <Button className="grow" variant="soft" size="small" icon="plus" label={t("weights.add")} onPress={onAdd} /> : null}
        {profile.weighings > 0 ? (
          <Button className="grow" variant="ghost" size="small" label={t("weights.all", { count: profile.weighings })} onPress={onOpenAll} />
        ) : null}
      </View>
    </Card>
  );
}

// How the animal leaves the flock, or left it: the way to record that it was
// sold or died, and afterwards the day it happened, with what it was sold for
// on the owner's phone. A worker's phone holds no price and shows none.
function Leaving({ profile, isOwner, onOpen }: { profile: SheepProfile; isOwner: boolean; onOpen: () => void }) {
  const { t, i18n } = useTranslation("sheep");
  const leftWords = useLeftWords();
  const left = leftWords(profile);

  let description: string | undefined = t("leave.entryText");
  if (left !== null) {
    description = profile.status === "sold" && isOwner ? (profile.salePrice === null ? t("leave.noPrice") : formatMoney(profile.salePrice, i18n.language)) : undefined;
  }
  return (
    <Row
      leading={<Badge tone="neutral" icon={profile.status === "dead" ? "minus-circle" : "tag"} />}
      title={left ?? t("leave.entry")}
      description={description}
      trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
      onPress={onOpen}
    />
  );
}

type RefusalProps = {
  profile: SheepProfile;
  onCorrect: () => void;
  onGiveUp: () => Promise<void>;
  // Called once an animal the server never had has left the phone: this screen has nothing left to show.
  onGone: () => void;
};

// What the server refused about this animal, first on its screen, with the
// same ways out as in the list.
function Refusal({ profile, onCorrect, onGiveUp, onGone }: RefusalProps) {
  // Removing an animal that only this phone has asks first, in place of the card.
  const [asking, setAsking] = useState(false);

  if (!profile.refused) {
    return null;
  }
  if (asking) {
    return (
      <RemoveQuestion
        animal={profile}
        onKeep={() => setAsking(false)}
        onRemove={async () => {
          await onGiveUp();
          onGone();
        }}
      />
    );
  }
  return <RefusedAnimal animal={profile} refused={profile.refused} onCorrect={onCorrect} onRemove={() => setAsking(true)} onUndo={() => void onGiveUp()} />;
}
