import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FlatList, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { usePeopleWords } from "@/features/farm/members/use-people";
import { NothingYet } from "@/features/farm/nothing-yet";
import { SpeciesSwitcher } from "@/features/farm/species-switcher";
import { SyncBanner } from "@/features/sync/sync-banner";
import { formatCalendarDay, formatMoney, formatNumber } from "@/lib/i18n/format";
import { useGoBack } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { AppText, BackHeader, Badge, Button, Card, FilterChips, Icon, Row, Screen } from "@/lib/ui";

import { movementsFor, type FeedMovement, type MovementKind, type RefusedFeed } from "./feed-records";
import { useFeedMovements, useFeedWriter } from "./use-feed";

type KindFilter = MovementKind | "all";

// The space between two entries of the list.
function BetweenRows() {
  return <View className="h-2" />;
}

// Every purchase and feeding of the farm, the latest first: the history. A
// press on one opens the form that corrects it, where one recorded by
// mistake is removed. What a purchase cost shows on the owner's phone only.
export function FeedHistoryScreen() {
  const { t } = useTranslation("feed");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/farm/feed");
  const { farm, species } = useFarm();
  const movements = useFeedMovements();
  const { giveUpMovement } = useFeedWriter();
  const { nameOf, byWords } = usePeopleWords();
  const [kind, setKind] = useState<KindFilter>("all");

  const shown = movements ? movementsFor(movements, kind, species) : [];
  const edit = (movementId: string) => router.push({ pathname: "/farm/feed/movement", params: { id: movementId } });

  return (
    <Screen>
      <BackHeader title={t("historyScreen.title")} subtitle={farm?.name} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {movements === undefined ? null : (
        <FlatList
          className="flex-1"
          data={shown}
          keyExtractor={(movement) => movement.id}
          contentContainerClassName="pb-6 pt-1.5"
          ItemSeparatorComponent={BetweenRows}
          ListHeaderComponent={
            <View className="gap-3 px-5 pb-3">
              <SpeciesSwitcher includeAll />
              <FilterChips
                accessibilityLabel={t("historyScreen.filters.label")}
                filters={[
                  { value: "all", label: t("historyScreen.filters.all") },
                  { value: "usage", label: t("historyScreen.filters.feedings") },
                  { value: "purchase", label: t("historyScreen.filters.purchases") },
                ]}
                value={kind}
                onChange={setKind}
              />
            </View>
          }
          renderItem={({ item: movement }) => (
            <View className="px-5" testID="feed-movement">
              {movement.refused ? (
                <RefusedMovementCard
                  movement={movement}
                  by={movement.doneBy === null ? null : byWords([movement.doneBy])}
                  refused={movement.refused}
                  onCorrect={() => edit(movement.id)}
                  onGiveUp={() => void giveUpMovement(movement.id)}
                />
              ) : (
                <Movement movement={movement} who={nameOf(movement.doneBy)} isOwner={farm?.role === "owner"} onOpen={() => edit(movement.id)} />
              )}
            </View>
          )}
          ListEmptyComponent={<NothingYet icon="sack" title={t("historyScreen.empty.title")} text={t("historyScreen.empty.text")} />}
        />
      )}
    </Screen>
  );
}

// What a movement is called: "Feeding", "Feeding · Sheep", "Purchase", "Opening stock", "Stock count".
function useMovementWords() {
  const { t } = useTranslation("feed");
  const { t: tSpecies } = useTranslation("species");

  return (movement: FeedMovement) =>
    movement.isCount
      ? t(movement.isFirst ? "count.title" : "count.againTitle")
      : movement.kind === "purchase"
        ? t("purchase")
        : movement.species
          ? t("historyScreen.feedingFor", { species: tSpecies(movement.species) })
          : t("feeding");
}

// How much of it there was, was bought or was given. Of a count from which nobody can tell any more, that it is to say again.
function useMovementQuantity() {
  const { t, i18n } = useTranslation("feed");

  return (movement: FeedMovement) =>
    movement.isCount && movement.onHand === null
      ? t("count.toConfirm")
      : t("quantity", { quantity: formatNumber(movement.quantity, i18n.language, 2), unit: movement.unit });
}

// One entry: the feed and the quantity, then what it is, the day, whoever noted it,
// and on the owner's phone what a purchase cost.
function Movement({ movement, who, isOwner, onOpen }: { movement: FeedMovement; who: string | null; isOwner: boolean; onOpen: () => void }) {
  const { t, i18n } = useTranslation("feed");
  const words = useMovementWords();
  const quantity = useMovementQuantity();
  const parts = [
    movement.place === "unknown" ? t("count.place.inHistory") : null,
    words(movement),
    formatCalendarDay(movement.day, i18n.language),
    who,
    isOwner && movement.cost !== null ? formatMoney(movement.cost, i18n.language) : null,
  ];

  return (
    <Row
      leading={
        movement.place === "unknown" ? (
          <Badge tone="warn" icon="info" />
        ) : (
          <Badge tone={movement.kind === "purchase" ? "neutral" : "ok"} icon={movement.isCount || movement.kind === "usage" ? "check" : "sack"} />
        )
      }
      title={`${movement.itemName} · ${quantity(movement)}`}
      description={parts.filter(Boolean).join(" · ")}
      trailing={<Icon name="edit" size={20} color={colors["ink-2"]} />}
      onPress={onOpen}
    />
  );
}

// An entry the server would not take as this phone has it: the card says so,
// in red, and offers to correct it or to give it up. When somebody else noted the
// same feeding with another quantity, theirs stands beside it.
function RefusedMovementCard({
  movement,
  by,
  refused,
  onCorrect,
  onGiveUp,
}: {
  movement: FeedMovement;
  // Whoever noted what the farm has: "by Moussa".
  by: string | null;
  refused: RefusedFeed;
  onCorrect: () => void;
  onGiveUp: () => void;
}) {
  const { t, i18n } = useTranslation("feed");
  const words = useMovementWords();
  const inUnit = (quantity: number) => t("quantity", { quantity: formatNumber(quantity, i18n.language, 2), unit: movement.unit });
  const { quantity } = movement;
  const theirs = refused.removal || movement.farmHas == null || movement.farmHas === quantity ? null : inUnit(movement.farmHas);

  return (
    <Card className="gap-3">
      <View className="flex-row items-center gap-3">
        <Badge tone="danger" icon="alert" />
        <View className="flex-1">
          <AppText variant="strong">{`${movement.itemName} · ${inUnit(quantity)} · ${words(movement)}`}</AppText>
          <AppText variant="description" color="danger">
            {t(refused.removal ? "refused.movementRemoval" : "refused.movement")}
          </AppText>
          {theirs === null ? null : (
            <AppText variant="description">{by ? t("refused.farmHasBy", { quantity: theirs, by }) : t("refused.farmHas", { quantity: theirs })}</AppText>
          )}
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
