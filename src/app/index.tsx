import Constants from "expo-constants";
import { Text, View } from "react-native";

// Placeholder start screen: it only proves that routing and styling work.
// The app name comes from app.json, so it is written in one place.
export default function StartScreen() {
  return (
    <View className="flex-1 items-center justify-center gap-4 bg-background">
      <View className="h-20 w-20 rounded-3xl bg-primary" />
      <Text className="text-2xl font-bold text-ink">{Constants.expoConfig?.name}</Text>
    </View>
  );
}
