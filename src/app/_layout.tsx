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
import { useEffect, useState } from "react";

import { AuthProvider, useAuth } from "@/features/auth/auth-context";
import { FarmProvider, useFarm } from "@/features/farm/farm-context";
import { NoticesProvider } from "@/features/notifications/notices-context";
import { NotificationsProvider } from "@/features/notifications/notifications-context";
import { DatabaseFailedScreen } from "@/features/shell/database-failed-screen";
import { SyncProvider } from "@/features/sync/sync-context";
import { DatabaseProvider } from "@/lib/db/database-context";
import colors from "@/lib/theme/colors.json";

// Keep the splash screen until the first screen can be drawn as it will stay:
// in its own font, with the phone's database open, and knowing whether someone
// is signed in and which farm the phone holds for them.
SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });
  // If the fonts cannot load, the app still opens with the system font.
  const fontsReady = fontsLoaded || fontError !== null;

  return (
    // The database comes first: the account stands on it, the sync fills it
    // for that account, and the farm is read from it.
    <DatabaseProvider whenFailed={(failure) => (fontsReady ? <DatabaseFailedScreen failure={failure} /> : null)}>
      <AuthProvider>
        <SyncProvider>
          <FarmProvider>
            <NotificationsProvider>
              <NoticesProvider>
                <RootNavigator fontsReady={fontsReady} />
              </NoticesProvider>
            </NotificationsProvider>
          </FarmProvider>
        </SyncProvider>
      </AuthProvider>
    </DatabaseProvider>
  );
}

function RootNavigator({ fontsReady }: { fontsReady: boolean }) {
  const { status } = useAuth();
  const { status: farmStatus } = useFarm();
  // "starting": the phone's database is being read for the farm, which takes
  // a moment. Waiting for it keeps someone who has a farm from seeing, when
  // the app opens, the screen of someone who has none.
  const ready = fontsReady && status !== "loading" && farmStatus !== "starting";
  // Once the app has been drawn it stays drawn: the same moment comes back
  // after each sign-in, and the screens then show that they are waiting.
  const [started, setStarted] = useState(false);
  if (ready && !started) {
    setStarted(true);
  }

  useEffect(() => {
    if (started) {
      SplashScreen.hide();
    }
  }, [started]);

  if (!started) {
    return null;
  }

  const signedIn = status === "signedIn";
  const hasFarm = signedIn && farmStatus === "ready";
  // Where this person belongs. Exactly one of the three is open at a time, and
  // the other two lead to it, whatever address was asked for. Without
  // `redirectTo` the router would pick the open route with the shortest name,
  // which can be a development screen.
  const place = !signedIn ? "sign-in" : hasFarm ? "(tabs)" : "farm-setup";

  return (
    <>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
        }}>
        {/* The app itself, for someone who is signed in and has a farm. What they are told is
            over the four tabs: closed, whoever opened it is where they were. */}
        <Stack.Protected guard={place === "(tabs)"} redirectTo={place}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="notifications/index" />
          <Stack.Screen name="notifications/settings" />
        </Stack.Protected>
        {/* Signed in without a farm yet: create one or join one. */}
        <Stack.Protected guard={place === "farm-setup"} redirectTo={place}>
          <Stack.Screen name="farm-setup" />
        </Stack.Protected>
        {/* Nobody is signed in. */}
        <Stack.Protected guard={place === "sign-in"} redirectTo={place}>
          <Stack.Screen name="sign-in" />
        </Stack.Protected>
        {/* The other routes (dev/kit) are open to everyone. */}
      </Stack>
    </>
  );
}
