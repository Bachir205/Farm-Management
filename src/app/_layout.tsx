import "@/global.css";
import "@/lib/i18n";

// Each weight is imported from its own folder so that only these four font
// files are packed into the app, not the whole Inter family.
import { Inter_400Regular } from "@expo-google-fonts/inter/400Regular";
import { Inter_500Medium } from "@expo-google-fonts/inter/500Medium";
import { Inter_600SemiBold } from "@expo-google-fonts/inter/600SemiBold";
import { Inter_700Bold } from "@expo-google-fonts/inter/700Bold";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";

import { AuthProvider, useAuth } from "@/features/auth/auth-context";
import { FarmProvider } from "@/features/farm/farm-context";
import colors from "@/lib/theme/colors.json";

// Keep the splash screen until the first screen can be drawn as it will stay:
// in its own font, and knowing whether someone is signed in.
SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  return (
    <AuthProvider>
      <FarmProvider>
        <RootNavigator />
      </FarmProvider>
    </AuthProvider>
  );
}

function RootNavigator() {
  const { status } = useAuth();
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });
  // If the fonts cannot load, the app still opens with the system font.
  const ready = (fontsLoaded || fontError !== null) && status !== "loading";

  useEffect(() => {
    if (ready) {
      SplashScreen.hide();
    }
  }, [ready]);

  if (!ready) {
    return null;
  }

  const signedIn = status === "signedIn";

  return (
    <>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
        }}>
        {/* The app itself, for someone who is signed in. */}
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" />
        </Stack.Protected>
        {/* Anyone else lands on the sign-in screen, whatever address they asked for. */}
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="sign-in" />
        </Stack.Protected>
        {/* The other routes (dev/kit) are open to both. */}
      </Stack>
    </>
  );
}
