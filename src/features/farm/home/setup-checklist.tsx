import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import colors from "@/lib/theme/colors.json";
import { AppText, Badge, Banner, Card, Checkbox, Chip, Icon, ProgressBar, Row, type IconName } from "@/lib/ui";

import { useFarm } from "../farm-context";
import { useSetupProgress, type SetupStepKey } from "../setup-progress";

const stepIcons: Record<SetupStepKey, IconName> = {
  farm: "home",
  sheep: "tag",
  feed: "sack",
  worker: "users",
};

// What a new farm sees on Home: the few steps that make the app useful, and how many of those it
// needs are done. Inviting somebody is there too, and counts for nothing.
export function SetupChecklist() {
  const { t } = useTranslation("home");
  const router = useRouter();
  const { farm } = useFarm();
  const { steps, doneCount, total, nextStep } = useSetupProgress();
  const progressLabel = t("setup.progress", { count: doneCount, total });

  return (
    <>
      <Card>
        <View className="flex-row items-center justify-between gap-2">
          <AppText variant="strong" className="flex-1">
            {t("setup.title")}
          </AppText>
          <Chip tone="neutral" icon="check-circle" label={progressLabel} />
        </View>
        <View className="mb-1.5 mt-2.5">
          <ProgressBar value={doneCount / total} accessibilityLabel={progressLabel} />
        </View>
        <AppText variant="description" color="muted">
          {t("setup.hint")}
        </AppText>
      </Card>

      <View className="gap-2">
        {steps.map((step) => {
          const href = step.href;
          return (
            <Row
              key={step.key}
              done={step.done}
              leading={step.done ? <Checkbox checked /> : <Badge tone={step.key === nextStep ? "ok" : "neutral"} icon={stepIcons[step.key]} />}
              title={t(`setup.steps.${step.key}.title`)}
              description={step.key === "farm" && farm ? farm.name : t(`setup.steps.${step.key}.text`)}
              // A step whose screen exists opens it, and says so with an arrow.
              trailing={href ? <Icon name="chevron-right" size={20} color={colors["ink-2"]} /> : undefined}
              // A screen of another tab's pile, opened from here: `withAnchor` puts that
              // tab's own screen under it (the `anchor` of its layout), so that back and a
              // second press on the tab lead there. Without it the pile would hold the
              // screen alone, back would leave the tab, and the tab would have nothing to go back to.
              onPress={href ? () => router.push(href, { withAnchor: true }) : undefined}
            />
          );
        })}
      </View>

      <Banner tone="neutral" icon="info" text={t("setup.savedFirst")} />
    </>
  );
}
