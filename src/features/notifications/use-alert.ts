import { useTranslation } from "react-i18next";

import { useFarm } from "@/features/farm/farm-context";
import { useMembers } from "@/features/farm/members/members-context";
import { useSync } from "@/features/sync/sync-context";
import { useDatabase } from "@/lib/db/database-context";
import { useToast } from "@/lib/ui";

import { alertOutcomeOf, alertStateOf, type AlertingTable, type AlertState } from "./alert-state";

// Whether an alert can go anywhere: somebody else is in the farm, as far as this phone has received it.
export function useIsAlone(): boolean {
  const { farmIsWhole } = useFarm();
  const { status, members } = useMembers();

  return farmIsWhole && status === "ready" && members.length <= 1;
}

// What a form says of the alert that it asks for, and what its button does then.
export function useAlert(asks: boolean) {
  const { t } = useTranslation("notifications");
  const { isOffline } = useSync();
  const isAlone = useIsAlone();
  const state = alertStateOf({ asks, isAlone, isOffline });

  return {
    state,
    // Under the switch: "An alert will be requested after sync. Delivery is not guaranteed."
    text: t(`alert.${state}`),
    // On the button, in place of its usual words.
    saveLabel: (usual: string) => (state === "on" ? t("alert.saveAndAsk") : state === "offline" ? t("alert.saveHere") : usual),
  };
}

// Says what became of the alert, once the record that asks for it is written: that it was asked
// for, as soon as the farm has the record, or that it was not sent.
export function useSayAlert() {
  const { t } = useTranslation("notifications");
  const database = useDatabase();
  const { isOffline, syncNow, syncAfterChange } = useSync();
  const say = useToast();

  return async (state: AlertState, table: AlertingTable, id: string): Promise<void> => {
    if (state === "off" || state === "alone") {
      return;
    }
    if (isOffline) {
      say({ text: t("alert.waits"), tone: "waits" });
    }
    // The run that began with this change. One that was under way before it is followed by another.
    for (const ask of [syncNow, syncAfterChange]) {
      const { ok } = await ask();
      const outcome = await alertOutcomeOf(database, table, id);
      if (outcome !== "waits") {
        return say({ text: t(`alert.${outcome}`), ...(outcome === "refused" ? { tone: "problem" } : {}) });
      }
      if (!ok) {
        break;
      }
    }
    if (!isOffline) {
      say({ text: t("alert.waits"), tone: "waits" });
    }
  };
}
