import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, View } from "react-native";

import { usePeopleWords } from "@/features/farm/members/use-people";
import colors from "@/lib/theme/colors.json";
import { AppText, Badge, Button, Card, Icon } from "@/lib/ui";

import type { Fed } from "./feed-rounds";
import { useFeedWords } from "./feed-words";

// As many as show at once: the rest is one press away.
const shownFirst = 4;

// What was noted today, the last first: how much of what, for whom, and by whom, so that two
// people do not feed the same animals. It is a log: one entry says nothing of the rest of the
// flock, and nothing here is ever "done". A press on one corrects it.
export function FedToday({ feedings, onOpen }: { feedings: readonly Fed[]; onOpen: (id: string) => void }) {
  const { t } = useTranslation("feed");
  const { t: tSpecies } = useTranslation("species");
  const words = useFeedWords();
  const { nameOf } = usePeopleWords();
  const [all, setAll] = useState(false);
  const shown = all ? feedings : feedings.slice(0, shownFirst);

  return (
    <Card padding="none" testID="fed-today">
      <View className="flex-row items-center gap-3 px-3.5 py-2.5">
        <Badge tone="neutral" icon="sack" />
        <View className="flex-1">
          <AppText variant="strong" accessibilityRole="header">
            {t("fedToday")}
          </AppText>
          <AppText variant="description" color="muted">
            {feedings.length === 0 ? t("fedNothing") : t("fedCount", { count: feedings.length })}
          </AppText>
        </View>
      </View>
      {shown.map((feeding) => (
        <Pressable
          key={feeding.id}
          accessibilityRole="button"
          onPress={() => onOpen(feeding.id)}
          testID="feeding-of-today"
          className="min-h-12 flex-row items-center gap-3 border-t border-line px-3.5 py-2 active:opacity-80">
          <View className="flex-1">
            <AppText variant="body">{`${feeding.itemName} · ${words.quantity(feeding.quantity, feeding.unit)}`}</AppText>
            <AppText variant="description" color="muted">
              {[feeding.species ? tSpecies(feeding.species) : t("movement.forFarm"), nameOf(feeding.doneBy)].filter(Boolean).join(" · ")}
            </AppText>
          </View>
          <Icon name="edit" size={20} color={colors["ink-2"]} />
        </Pressable>
      ))}
      {feedings.length > shownFirst ? (
        <View className="border-t border-line">
          <Button variant="ghost" size="small" label={all ? t("fedFewer") : t("fedAll", { count: feedings.length })} onPress={() => setAll((open) => !open)} />
        </View>
      ) : null}
    </Card>
  );
}
