import Constants from "expo-constants";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { AppText } from "@/lib/ui";

// Placeholder start screen: it only proves that routing, styling, the font and
// the translations work. The app name comes from app.json, so it is written in one place.
export default function StartScreen() {
  const { t } = useTranslation();

  return (
    <View className="flex-1 items-center justify-center gap-2 bg-background px-5">
      <View className="mb-2 h-20 w-20 rounded-3xl bg-primary" />
      <AppText variant="title">{Constants.expoConfig?.name}</AppText>
      <AppText variant="description" color="muted" className="text-center">
        {t("tagline")}
      </AppText>
    </View>
  );
}
