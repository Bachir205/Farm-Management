import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { AppText, Badge, Banner, BroughtIntoView, Button, Card } from "@/lib/ui";

import { useSheepWriter } from "./use-flock";

// A line and some room keep this part away from "Save": it is not one of the ways to end the form.
const endOfForm = "mt-6 border-t border-line-strong pt-4";

type DeleteSheepProps = {
  sheepId: string;
  tag: string;
  // The phone knows a lamb of this animal: it cannot be deleted, and says why instead of offering to.
  hasOffspring: boolean;
  // Told right before the animal is deleted, and again if that did not happen.
  onDeleting: (deleting: boolean) => void;
  // The animal is deleted: the screen has nothing left to show.
  onDeleted: () => void;
};

// The way to take an animal that was entered by mistake out of the farm, at
// the very end of the form that corrects it: far from every other press, and
// never in one. The question opens in the place of the button.
export function DeleteSheep({ sheepId, tag, hasOffspring, onDeleting, onDeleted }: DeleteSheepProps) {
  const { t } = useTranslation("sheep");
  const { remove } = useSheepWriter();
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [failed, setFailed] = useState<"hasOffspring" | "failed" | null>(null);
  // A second press that comes before the screen has drawn the first one must not count.
  const inFlight = useRef(false);

  if (hasOffspring || failed === "hasOffspring") {
    return (
      <View className={endOfForm}>
        <Banner tone="neutral" icon="info" text={t("remove.hasOffspring")} />
      </View>
    );
  }

  const ask = () => {
    // The question opens at the end of the form: the keyboard would be over it.
    Keyboard.dismiss();
    setFailed(null);
    setAsking(true);
  };

  const confirm = async () => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setDeleting(true);
    onDeleting(true);
    const result = await remove(sheepId);
    if (result.ok) {
      onDeleted();
      return;
    }
    inFlight.current = false;
    setDeleting(false);
    onDeleting(false);
    setAsking(false);
    setFailed(result.error === "hasOffspring" ? "hasOffspring" : "failed");
  };

  if (!asking) {
    return (
      <View className={`gap-1 ${endOfForm}`}>
        {failed ? <Banner tone="danger" icon="alert" text={t("remove.failed")} /> : null}
        <Button variant="ghost" label={t("remove.action")} onPress={ask} />
        <AppText variant="description" color="muted" className="text-center">
          {t("remove.hint")}
        </AppText>
      </View>
    );
  }
  return (
    // The question is taller than the button it takes the place of, at the end of the screen: it must be in view.
    <BroughtIntoView className={endOfForm}>
      <Card className="gap-3">
        <View className="flex-row items-center gap-3">
          <Badge tone="danger" icon="alert" />
          <View className="flex-1">
            <AppText variant="strong">{t("remove.question", { tag })}</AppText>
            <AppText variant="description" color="muted">
              {t("remove.text")}
            </AppText>
          </View>
        </View>
        <View className="flex-row flex-wrap gap-2.5">
          <Button className="grow" variant="soft" label={t("remove.keep")} disabled={deleting} onPress={() => setAsking(false)} />
          <Button className="grow" variant="danger" label={t("remove.confirm")} loading={deleting} onPress={confirm} />
        </View>
      </Card>
    </BroughtIntoView>
  );
}
