import Constants from "expo-constants";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";

// Placeholder start screen: it only proves that routing, styling, the font and
// the translations work. The app name comes from app.json, so it is written in one place.
export default function StartScreen() {
  const { t } = useTranslation();

  return (
    <View className="flex-1 items-center justify-center gap-2 bg-background px-5">
      <View className="mb-2 h-20 w-20 rounded-3xl bg-primary" />
      <Text className="font-bold text-title text-ink">{Constants.expoConfig?.name}</Text>
      <Text className="text-center font-regular text-description text-ink-2">{t("tagline")}</Text>
    </View>
  );
}
