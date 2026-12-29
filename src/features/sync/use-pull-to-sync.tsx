import { useState } from "react";
import { RefreshControl } from "react-native";

import colors from "@/lib/theme/colors.json";

import { useSync } from "./sync-context";

// How long the circle turns at most, in milliseconds. A run on a slow connection goes on
// after it, and the line under the header says so.
const longest = 8000;

// For a screen whose list is pulled down to have what is new: what waits on this phone is
// sent, and what others did is read. The list stays as it is meanwhile, to be read and
// pressed, with or without a connection. A screen that shows more than what the phone
// keeps asks for the rest with `alsoRead`.
export function usePullToSync(alsoRead?: () => Promise<unknown>) {
  const { syncAfterChange } = useSync();
  const [pulled, setPulled] = useState(false);

  const readAgain = async () => {
    setPulled(true);
    // Not the run that may be under way: it can have passed the feeding that someone has just
    // said they noted, which is what this person looks for.
    const read = Promise.all([syncAfterChange(), alsoRead?.()]);
    await Promise.race([read, new Promise((resolve) => setTimeout(resolve, longest))]);
    setPulled(false);
  };

  return {
    readAgain,
    refreshControl: <RefreshControl refreshing={pulled} onRefresh={() => void readAgain()} colors={[colors.primary]} tintColor={colors.primary} />,
  };
}
