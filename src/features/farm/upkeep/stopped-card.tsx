import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { formatNearDay } from "@/lib/i18n/format";
import { AppText, Badge, Banner, Button, Card } from "@/lib/ui";

import { upkeepIcons } from "./upkeep-paths";
import type { Upkeep } from "./upkeep-records";
import { useUpkeepWriter } from "./use-upkeep";

// Over the page of what the farm no longer uses, cleans or washes: since when, and the way to take it back.
export function StoppedCard({ entry, today }: { entry: Upkeep; today: string }) {
  const { t, i18n } = useTranslation("upkeep");
  const { resumeItem } = useUpkeepWriter();
  const [working, setWorking] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  // A second press that comes before the screen has drawn the first one must not count.
  const inFlight = useRef(false);

  const resume = async () => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setHasFailed(false);
    setWorking(true);
    // Taken back, this card is gone from the page.
    setHasFailed(!(await resumeItem(entry.id)).ok);
    inFlight.current = false;
    setWorking(false);
  };

  return (
    <Card className="gap-3" testID="upkeep-item-stopped">
      <View className="flex-row items-center gap-3">
        <Badge tone="neutral" icon={upkeepIcons[entry.kind]} />
        <View className="flex-1">
          <AppText variant="strong">{t(`${entry.kind}.stoppedSince`, { date: formatNearDay(entry.stoppedOn ?? today, i18n.language, today) })}</AppText>
          <AppText variant="description" color="muted">
            {t(`${entry.kind}.resume.text`)}
          </AppText>
        </View>
      </View>
      {hasFailed ? <Banner tone="danger" icon="alert" text={t("failed")} /> : null}
      <Button variant="soft" label={t(`${entry.kind}.resume.action`)} loading={working} onPress={() => void resume()} />
    </Card>
  );
}
