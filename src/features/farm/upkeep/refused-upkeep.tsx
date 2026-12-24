import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { AppText, Badge, Button, Card } from "@/lib/ui";

import type { RefusedUpkeep } from "./upkeep-records";

type RefusedUpkeepCardProps = {
  // The entry, or what was noted of it and the day.
  title: string;
  about: "item" | "record";
  refused: RefusedUpkeep;
  onCorrect: () => void;
  onGiveUp: () => void;
};

// An entry, or a line of its history, that the server would not take as this
// phone has it: the card says so, in red, and offers to correct it or to give it up.
export function RefusedUpkeepCard({ title, about, refused, onCorrect, onGiveUp }: RefusedUpkeepCardProps) {
  const { t } = useTranslation("upkeep");
  const words = about === "item" ? (refused.removal ? "refused.itemRemoval" : "refused.item") : refused.removal ? "refused.recordRemoval" : "refused.record";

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
      {/* Side by side while both labels fit, one under the other when they do not. */}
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
