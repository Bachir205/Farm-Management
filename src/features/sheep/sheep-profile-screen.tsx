import { SheepPhoto } from "./sheep-camera-modal";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { dueWordsIn, inOneLine } from "@/features/farm/finance/finance-words";
import { useSheepWashing } from "@/features/farm/upkeep/use-washing";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayOf } from "@/lib/calendar-date";
import { formatCalendarDay, formatMoney } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { ActionBar, AppText, BackHeader, Badge, Button, Chip, EmptyState, Icon, IconButton, Row, Screen, ScreenPage, Tabs, type ChipProps } from "@/lib/ui";

import { carryingFrom, openMatingOf, type Carrying, type Mating } from "./breeding-records";
import type { Family } from "./family-records";
import { RefusedAnimal, RemoveQuestion } from "./refused-animal";
import { BreedingRow, SheepBreeding, useCarryingChip } from "./sheep-breeding";
import { SheepDetailsCard } from "./sheep-details-card";
import { FamilyTree, MatingCard, Offspring, useTieChip } from "./sheep-family";
import { EmergencyCards, HealthRow, SheepHealth, WithdrawalBanner } from "./sheep-health";
import { SheepPicker } from "./sheep-picker";
import type { SheepProfile, SheepStatus } from "./sheep-records";
import { WashingRow } from "./sheep-washing";
import { titleOf, useLeftWords, useStageWords } from "./sheep-words";
import { useMatingsOf } from "./use-breeding";
import { useFamily, useMatingChoices } from "./use-family";
import { useSheepProfile } from "./use-flock";
import { useSheepHealth } from "./use-health";
import { WeightCard } from "./weight-card";

// How each status shows: never by its colour alone.
const statusChips: Record<SheepStatus, Pick<ChipProps, "tone" | "icon">> = {
  alive: { tone: "ok", icon: "check-circle" },
  sold: { tone: "neutral", icon: "tag" },
  dead: { tone: "neutral", icon: "minus-circle" },
};

// The sections of a profile: the overview, the health, the breeding and the family.
type Section = "overview" | "health" | "breeding" | "family";
const builtSections: readonly Section[] = ["overview", "health", "breeding", "family"];

// One animal: who it is and what the phone knows of it, read from the phone's
// own database. The pencil opens the form that corrects it, where an animal
// entered by mistake is deleted. Under the head, the tabs of its sections. The
// overview: its weight and the curve of its weights, with the way to note one
// and to see them all, rows that lead to its health, its washing, its breeding
// and its family, what the closed parts of its form say of it, and a row that records
// that it was sold or died. The breeding: for a ewe the gestation under way and
// her matings and lambings, for a ram the matings he sired. The family: its
// tree, its offspring, and whom it can be mated with.
export function SheepProfileScreen() {
  const { t } = useTranslation("sheep");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const { farm } = useFarm();
  const goBack = useGoBack("/animals");
  const { id, tab } = useLocalSearchParams<{ id?: string | string[]; tab?: string | string[] }>();
  const sheepId = typeof id === "string" && id !== "" ? id : null;
  // The section is in the address: the profile of an ancestor opens on its family, and the tree is found again after a reload.
  const section: Section = typeof tab === "string" && (builtSections as readonly string[]).includes(tab) ? (tab as Section) : "overview";
  const { profile, giveUp } = useSheepProfile(sheepId);
  const family = useFamily(sheepId);
  const health = useSheepHealth(sheepId);
  const breeding = useMatingsOf(sheepId);
  // Only an animal of the flock is mated, and the check is only read where it shows.
  const mating = useMatingChoices(sheepId, section === "family" && profile?.status === "alive");
  // The list of all the animals it could be mated with takes the place of the profile while one is picked.
  const [pickingMate, setPickingMate] = useState(false);
  const [chosenMate, setChosenMate] = useState<string | null>(null);
  const tieChip = useTieChip();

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
  const recordHealth = () => {
    if (sheepId) {
      router.push({ pathname: "/animals/sheep/health", params: { id: sheepId } });
    }
  };
  const openHealthEvent = (recordId: string) => {
    if (sheepId) {
      router.push({ pathname: "/animals/sheep/health", params: { id: sheepId, record: recordId } });
    }
  };
  const openHealth = () => router.setParams({ tab: "health" });
  const openWashing = () => {
    if (sheepId) {
      router.push({ pathname: "/animals/sheep/washing", params: { id: sheepId } });
    }
  };
  const openPage = () => {
    if (sheepId) {
      router.push({ pathname: "/animals/sheep/page", params: { id: sheepId } });
    }
  };
  // An event is recorded for an animal of the flock: one that is gone keeps its events, to read and to correct.
  const canRecordHealth = profile != null && profile.status === "alive" && !profile.refused?.removal;
  const openBreeding = () => router.setParams({ tab: "breeding" });
  const recordMating = () => {
    if (sheepId && profile) {
      router.push({ pathname: "/animals/sheep/mating", params: profile.sex === "female" ? { ewe: sheepId } : { ram: sheepId } });
    }
  };
  const openMating = (matingId: string) => router.push({ pathname: "/animals/sheep/mating", params: { id: matingId } });
  const recordBirth = (mating: Mating | null) => {
    if (sheepId) {
      router.push({ pathname: "/animals/sheep/birth", params: mating ? { ewe: sheepId, mating: mating.id } : { ewe: sheepId } });
    }
  };
  // A ewe that carries, or that was mated and may, says so under her name, on every section.
  const open = profile?.sex === "female" && sheepId && breeding.matings ? openMatingOf(breeding.matings, sheepId) : null;
  // A relative opens as a profile of its own, on its family: the back arrow returns to this one.
  const openFamilyOf = (relativeId: string) => router.push({ pathname: "/animals/sheep/profile", params: { id: relativeId, tab: "family" } });
  // Ages and the days of this year count from today. The clock is read when the screen comes into view, not each time it is drawn.
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));
  const washing = useSheepWashing(sheepId, today);
  const checkOf = new Map(mating?.choices.map((choice) => [choice.mate.id, choice.check]));

  return (
    <Screen>
      {/* Hidden, not removed, while a mate is picked: the profile is found again scrolled where it was. */}
      <ScreenPage hidden={pickingMate}>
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
            <Identity profile={profile} today={today} carrying={open ? carryingFrom(open) : null} />
            {health.records && profile.status === "alive" ? <EmergencyCards records={health.records} today={today} /> : null}
            {health.records ? (
              <WithdrawalBanner records={health.records} today={today} status={profile.status} leftOn={profile.leftOn} onOpen={openHealth} />
            ) : null}
            <Tabs<Section>
              accessibilityLabel={t("profile.tabs.label")}
              value={section}
              onChange={(chosen) => router.setParams({ tab: chosen })}
              tabs={[
                { value: "overview", label: t("profile.tabs.overview") },
                { value: "health", label: t("profile.tabs.health") },
                { value: "breeding", label: t("profile.tabs.breeding") },
                { value: "family", label: t("profile.tabs.family") },
              ]}
            />
            {section === "health" ? (
              health.records ? (
                <SheepHealth
                  records={health.records}
                  today={today}
                  canRecord={canRecordHealth}
                  onOpen={openHealthEvent}
                  onRecord={recordHealth}
                  onGiveUp={(recordId) => void health.giveUp(recordId)}
                />
              ) : null
            ) : section === "breeding" ? (
              breeding.matings && sheepId ? (
                <SheepBreeding
                  sheepId={sheepId}
                  sex={profile.sex}
                  matings={breeding.matings}
                  today={today}
                  canRecord={canRecordHealth}
                  onOpen={openMating}
                  onRecordMating={recordMating}
                  onBirth={recordBirth}
                  onGiveUp={(matingId) => void breeding.giveUp(matingId)}
                />
              ) : null
            ) : section === "family" ? (
              family ? (
                <>
                  <FamilyTree animal={profile} family={family} today={today} onOpen={openFamilyOf} />
                  <Offspring offspring={family.offspring} today={today} onOpen={openFamilyOf} />
                  {profile.status === "alive" ? (
                    <MatingCard animal={profile} mating={mating} today={today} chosen={chosenMate} onSeeAll={() => setPickingMate(true)} />
                  ) : null}
                </>
              ) : null
            ) : (
              <>
                <WeightCard profile={profile} today={today} onAdd={addWeight} onOpenAll={openWeights} />
                <HealthRow records={health.records} today={today} inFlock={profile.status === "alive"} onOpen={openHealth} />
                <WashingRow washing={washing} today={today} onOpen={openWashing} />
                <BreedingRow matings={breeding.matings} sex={profile.sex} today={today} onOpen={openBreeding} />
                <FamilyRow family={family} onOpen={() => router.setParams({ tab: "family" })} />
                <SheepDetailsCard profile={profile} isOwner={farm?.role === "owner"} />
                {canEdit ? <PageRow onOpen={openPage} /> : null}
                {/* What the server refused is put right first: its card is the way out. */}
                {profile.refused ? null : <Leaving profile={profile} isOwner={farm?.role === "owner"} onOpen={openStatus} />}
                {farm?.role === "owner" ? <StillOwed profile={profile} today={today} /> : null}
              </>
            )}
          </ScrollView>
        )}
        {section === "health" && canRecordHealth && health.records && health.records.length > 0 ? (
          <ActionBar>
            <Button className="flex-1" icon="plus" label={t("health.record")} onPress={recordHealth} />
          </ActionBar>
        ) : section === "breeding" && canRecordHealth && breeding.matings && breeding.matings.length > 0 ? (
          <ActionBar>
            <Button sharesLine icon="plus" label={t("breeding.mating")} onPress={recordMating} />
            {profile?.sex === "female" && open === null ? (
              <Button sharesLine variant="soft" icon="plus" label={t("breeding.birth")} onPress={() => recordBirth(null)} />
            ) : null}
          </ActionBar>
        ) : null}
      </ScreenPage>
      {pickingMate && profile && mating ? (
        <SheepPicker
          title={t(profile.sex === "female" ? "family.mating.pickRam" : "family.mating.pickEwe")}
          subtitle={t("family.mating.pickFor", { animal: titleOf(profile) })}
          animals={mating.choices.map((choice) => choice.mate)}
          today={today}
          chipOf={(mate) => {
            const check = checkOf.get(mate.id);
            return check ? tieChip(check, mate.sex) : undefined;
          }}
          onPick={(mate) => {
            setChosenMate(mate.id);
            setPickingMate(false);
          }}
          onClose={() => setPickingMate(false)}
        />
      ) : null}
    </Screen>
  );
}

// The row of the overview that leads to the family, with what is recorded of
// it: the tag numbers of the parents and how many offspring.
function FamilyRow({ family, onOpen }: { family: Family | null | undefined; onOpen: () => void }) {
  const { t } = useTranslation("sheep");

  let description: string | undefined;
  if (family) {
    const { S: sire, D: dam } = family.ancestors;
    const known = [
      sire ? t("form.sireIs", { animal: `#${sire.tag}` }) : null,
      dam ? t("form.damIs", { animal: `#${dam.tag}` }) : null,
      family.offspring.length > 0 ? t("family.offspringCount", { count: family.offspring.length }) : null,
    ].filter((part) => part !== null);
    description = known.length > 0 ? known.join(" · ") : t("family.entryNone");
  }
  return (
    <Row
      leading={<Badge tone="neutral" icon="tree" />}
      title={t("family.entry")}
      description={description}
      trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
      onPress={onOpen}
    />
  );
}

// The row of the overview that leads to the page to give of the animal, for whoever buys it or for the vet.
function PageRow({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation("reports");

  return (
    <Row
      leading={<Badge tone="neutral" icon="file" />}
      title={t("sheep.entry")}
      description={t("sheep.entryText")}
      trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
      onPress={onOpen}
    />
  );
}

// Who the animal is: its tag number and its name, its breed, what it is called
// at its age, the day it was born, what became of it, and what is known of her gestation.
function Identity({ profile, today, carrying }: { profile: SheepProfile; today: string; carrying: Carrying | null }) {
  const { t, i18n } = useTranslation("sheep");
  const stageWords = useStageWords();
  const carryingChip = useCarryingChip();

  const chip = statusChips[profile.status];

  return (
    <View className="flex-row items-center gap-3.5">
      <SheepPhoto path={profile.photoPath} id={profile.id} />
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
          {carrying ? <Chip {...carryingChip(carrying)} /> : null}
        </View>
      </View>
    </View>
  );
}

// How the animal leaves the flock, or left it: the way to record that it was
// sold or died, and afterwards the day it happened, with what it was sold for
// on the owner's phone. A worker's phone holds no price and shows none.
function Leaving({ profile, isOwner, onOpen }: { profile: SheepProfile; isOwner: boolean; onOpen: () => void }) {
  const { t, i18n } = useTranslation("sheep");
  const leftWords = useLeftWords();
  const left = leftWords(profile);

  const description =
    left !== null && profile.status === "sold" && isOwner
      ? profile.salePrice === null
        ? t("leave.noPrice")
        : formatMoney(profile.salePrice, i18n.language)
      : undefined;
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

// What the buyer still owes of its price, on the owner's phone, with the way to
// the sale and its payments. Nothing once all of it is paid.
function StillOwed({ profile, today }: { profile: SheepProfile; today: string }) {
  const { t, i18n } = useTranslation("sheep");
  const { t: tFinance } = useTranslation("finance");
  const router = useRouter();
  const { salePrice, saleTerms: terms } = profile;
  const owed = terms && salePrice !== null ? salePrice - terms.received - terms.paidSince : 0;

  if (!terms || owed <= 0) {
    return null;
  }
  return (
    <Row
      leading={<Badge tone="warn" icon="clock" />}
      title={t("leave.stillOwed", { amount: formatMoney(owed, i18n.language) })}
      // By when, in the words of Finance: a day without an agreement is no day on which it is due.
      description={inOneLine([terms.buyer, profile.leftOn && dueWordsIn(tFinance, { day: profile.leftOn, due: terms.due }, i18n.language, today)])}
      trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
      // The Farm tab's own screen goes under the screen opened (see setup-checklist.tsx).
      onPress={() => router.push({ pathname: "/farm/finance/sale", params: { id: profile.id } }, { withAnchor: true })}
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
