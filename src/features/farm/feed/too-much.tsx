import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { AppText, Badge, BroughtIntoView, Button, Card } from "@/lib/ui";

import { useFeedWords } from "./feed-words";

export type TooMuch = { name: string; unit: string; left: number; quantity: number };

type TooMuchQuestionProps = {
  // The feeds of which more is given than what is left.
  feeds: readonly TooMuch[];
  saving: boolean;
  onChange: () => void;
  onConfirm: () => void;
};

// Asked before a feeding is saved that takes more than what is left: 150 was typed for 15, or a
// purchase was not noted yet. Both answers are right for someone: nothing is refused.
export function TooMuchQuestion({ feeds, saving, onChange, onConfirm }: TooMuchQuestionProps) {
  const { t } = useTranslation("feed");
  const words = useFeedWords();

  return (
    <BroughtIntoView>
      <Card className="gap-3" testID="too-much">
        <View className="flex-row items-start gap-3">
          <Badge tone="warn" icon="alert" />
          <View className="flex-1 gap-1">
            <AppText variant="strong">{t("movement.tooMuch.question")}</AppText>
            {feeds.map((feed) => (
              <AppText key={feed.name} variant="body">
                {t("movement.tooMuch.text", {
                  name: feed.name,
                  left: words.quantity(feed.left, feed.unit),
                  quantity: words.quantity(feed.quantity, feed.unit),
                })}
              </AppText>
            ))}
            <AppText variant="description" color="muted">
              {t("movement.tooMuch.hint")}
            </AppText>
          </View>
        </View>
        <View className="flex-row flex-wrap gap-2.5">
          <Button className="grow" variant="soft" label={t("movement.tooMuch.change")} disabled={saving} onPress={onChange} />
          <Button className="grow" label={t("movement.tooMuch.confirm")} loading={saving} onPress={onConfirm} />
        </View>
      </Card>
    </BroughtIntoView>
  );
}
