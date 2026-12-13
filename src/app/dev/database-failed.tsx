import { Redirect, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { DatabaseFailedScreen } from "@/features/shell/database-failed-screen";

// Development only: the screen the app shows when it cannot open its database,
// which cannot be brought about on purpose. Open it at /dev/database-failed,
// or at /dev/database-failed?reason=tooNew for the data of a newer app.
export default function DatabaseFailedPreview() {
  const { reason } = useLocalSearchParams<{ reason?: string }>();
  const [retrying, setRetrying] = useState(false);

  if (!__DEV__) {
    return <Redirect href="/" />;
  }

  const tooNew = reason === "tooNew";
  return (
    <DatabaseFailedScreen
      failure={{
        reason: tooNew ? "tooNew" : "unknown",
        detail: tooNew ? "The database is at version 7, and this app only knows version 1." : "database or disk is full",
        retrying,
        tryAgain: () => {
          // Long enough to see the button turn.
          setRetrying(true);
          setTimeout(() => setRetrying(false), 4000);
        },
      }}
    />
  );
}
