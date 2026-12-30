import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { AppText, Badge, Button, Card } from "@/lib/ui";

import type { RefusedUpkeep } from "./upkeep-records";

// What this phone says and what the farm has, each in one line. The farm has
// nothing when it was removed there.
export type RefusedVersions = { mine: string; farms: string | null };

type RefusedUpkeepCardProps = {
  // The entry, or what was noted of it and the day.
  title: string;
  about: "item" | "record";
  refused: RefusedUpkeep;
  // Both sides, when the farm has a version of its own.
  versions: RefusedVersions | null;
  onCorrect: () => void;
  onGiveUp: () => void;
};

// An entry, or a line of its history, that the server would not take as this
// phone has it: the card says so, in red, and offers to correct it or to give
// it up. When someone else changed it too, both versions are there to compare.
export function RefusedUpkeepCard({ title, about, refused, versions, onCorrect, onGiveUp }: RefusedUpkeepCardProps) {
  const { t } = useTranslation("upkeep");
  const goneThere = versions !== null && versions.farms === null;
  const words = goneThere
    ? "refused.removedByFarm"
    : about === "item"
      ? refused.removal
        ? "refused.itemRemoval"
        : refused.twice
          ? "refused.madeTwice"
          : "refused.item"
      : refused.removal
        ? "refused.recordRemoval"
        : refused.unborn
          ? "refused.unborn"
          : "refused.record";
  const giveUp = refused.isNew ? "refused.remove" : goneThere ? "refused.removeHere" : versions ? "refused.useFarm" : "refused.undo";

  return (
    <Card className="gap-3" testID="upkeep-refused">
      <View className="flex-row items-center gap-3">
        <Badge tone="danger" icon="alert" />
        <View className="flex-1">
          <AppText variant="strong">{title}</AppText>
          <AppText variant="description" color="danger">
            {t(words)}
          </AppText>
        </View>
      </View>
      {versions ? (
        <View className="gap-2">
          {refused.removal ? null : <Version from={t("refused.thisPhone")} says={versions.mine} />}
          {versions.farms === null ? null : <Version from={t("refused.farm")} says={versions.farms} />}
          {refused.removal ? null : (
            <AppText variant="description" color="muted">
              {t("refused.keepMine")}
            </AppText>
          )}
        </View>
      ) : null}
      {/* Side by side while both labels fit, one under the other when they do not. */}
      <View className="flex-row flex-wrap gap-2.5">
        {refused.removal ? null : <Button className="grow" variant="soft" size="small" icon="edit" label={t("refused.correct")} onPress={onCorrect} />}
        <Button className="grow" variant={refused.removal ? "soft" : "ghost"} size="small" label={t(giveUp)} onPress={onGiveUp} />
      </View>
    </Card>
  );
}

function Version({ from, says }: { from: string; says: string }) {
  return (
    <View>
      <AppText variant="description" color="muted">
        {from}
      </AppText>
      <AppText>{says}</AppText>
    </View>
  );
}
