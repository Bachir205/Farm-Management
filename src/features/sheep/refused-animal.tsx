import { useState } from "react";
import { useTranslation } from "react-i18next";
import { View, type ViewProps } from "react-native";

import { AppText, Badge, Button, Card } from "@/lib/ui";

import type { FlockAnimal, RefusedSheep } from "./sheep-records";
import { titleOf } from "./sheep-words";

type RefusedAnimalProps = {
  animal: Pick<FlockAnimal, "tag" | "name">;
  refused: RefusedSheep;
  onCorrect: () => void;
  // For an animal the server never had: giving it up takes it off the phone, which asks first.
  onRemove: () => void;
  // For a change to an animal the server has: giving it up puts the animal back as the server has it.
  onUndo: () => void;
};

// An animal the server would not take as this phone has it: the card says why,
// in red, and offers to correct it or to give it up. It takes the place of the
// animal's row in the list, and comes first on its profile.
export function RefusedAnimal({ animal, refused, onCorrect, onRemove, onUndo }: RefusedAnimalProps) {
  const { t } = useTranslation("sheep");
  const reason =
    refused.reason === "tagTaken" ? "tagTaken" : refused.reason === "hasOffspring" ? "hasOffspring" : refused.isNew ? "notSaved" : "changeRefused";

  return (
    <Card className="gap-3">
      <View className="flex-row items-center gap-3">
        <Badge tone="danger" icon="alert" />
        <View className="flex-1">
          {/* On as many lines as it needs: this card must say which animal it is about. */}
          <AppText variant="strong">{titleOf(animal)}</AppText>
          <AppText variant="description" color="danger">
            {t(`refused.${reason}`)}
          </AppText>
        </View>
      </View>
      {/* Side by side while both labels fit, one under the other when they do not (large text, a longer language). */}
      <View className="flex-row flex-wrap gap-2.5">
        {/* An animal that is deleted on this phone has nothing to correct: the way out is to put it back. */}
        {refused.removal ? null : (
          <Button className="grow" variant="soft" size="small" icon="edit" label={t("refused.correct")} onPress={onCorrect} />
        )}
        {refused.isNew ? (
          <Button className="grow" variant="ghost" size="small" label={t("refused.remove")} onPress={onRemove} />
        ) : (
          <Button className="grow" variant={refused.removal ? "soft" : "ghost"} size="small" label={t("refused.undo")} onPress={onUndo} />
        )}
      </View>
    </Card>
  );
}

type RemoveQuestionProps = {
  animal: Pick<FlockAnimal, "tag">;
  // Told once the question is on the screen, with the height it has.
  onShown?: ViewProps["onLayout"];
  onKeep: () => void;
  onRemove: () => Promise<void>;
};

// Removing an animal that only this phone has asks once more, in place of its
// card: a second press on the same spot must not be enough to lose it.
export function RemoveQuestion({ animal, onShown, onKeep, onRemove }: RemoveQuestionProps) {
  const { t } = useTranslation("sheep");
  const [removing, setRemoving] = useState(false);

  const remove = async () => {
    if (removing) {
      return;
    }
    setRemoving(true);
    // The animal leaves the phone, and this question with it.
    await onRemove();
  };

  return (
    <Card className="gap-3" onLayout={onShown}>
      <View className="flex-row items-center gap-3">
        <Badge tone="danger" icon="alert" />
        <View className="flex-1">
          <AppText variant="strong">{t("refused.question", { tag: animal.tag })}</AppText>
          <AppText variant="description" color="muted">
            {t("refused.onlyHere")}
          </AppText>
        </View>
      </View>
      <View className="flex-row gap-2.5">
        <Button className="flex-1" variant="soft" label={t("refused.keep")} disabled={removing} onPress={onKeep} />
        <Button className="flex-1" variant="danger" label={t("refused.remove")} loading={removing} onPress={remove} />
      </View>
    </Card>
  );
}
