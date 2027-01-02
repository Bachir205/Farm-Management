import { createContext, useContext, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { useSync } from "@/features/sync/sync-context";
import { dayOf } from "@/lib/calendar-date";
import { formatNearDay } from "@/lib/i18n/format";
import { AppText, Badge, Button, Row, Sheet, useToast } from "@/lib/ui";

import type { HealthResult, Incident } from "./health-records";
import { titleOf } from "./sheep-words";
import { useHealthWriter, useIncident } from "./use-health";

// What closes it, once the person has said yes: the form that also corrects the rest of the report
// saves all of it at once.
type Closing = () => Promise<HealthResult & { already?: true }>;

type Asked = {
  recordId: string;
  farmId: string | null;
  close?: Closing;
  isOpen: boolean;
  // What was in view as the question was answered: it stays there while the sheet goes away.
  seen: Incident | null;
};

const AskContext = createContext<(recordId: string, close?: Closing) => void>(() => undefined);

// Asks before an emergency is closed for the whole farm: the same question from the tasks, from
// Home, from the page of the animal and from the form of the report. Nothing is written before a yes.
export const useAskToClose = () => useContext(AskContext);

// Around the screens that can close one. The question is over all of them, so that it stays, and
// says so, when somebody else closes that emergency while it is open.
export function CloseEmergencyProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation("sheep");
  const { farm } = useFarm();
  const { isOffline } = useSync();
  const { endEmergency } = useHealthWriter();
  const say = useToast();
  const [asked, setAsked] = useState<Asked | null>(null);
  // A second press that comes before the sheet is gone must not answer twice.
  const isAnswered = useRef(false);

  const isOfThisFarm = asked !== null && asked.farmId === (farm?.id ?? null);
  const read = useIncident(isOfThisFarm ? asked.recordId : null);
  const incident = asked?.isOpen ? read : asked?.seen;

  const ask = (recordId: string, close?: Closing) => {
    isAnswered.current = false;
    setAsked({ recordId, farmId: farm?.id ?? null, close, isOpen: true, seen: null });
  };
  const leave = () => setAsked((known) => known && { ...known, isOpen: false, seen: read ?? null });

  const close = async () => {
    if (!asked || !incident || isAnswered.current) {
      return;
    }
    isAnswered.current = true;
    leave();
    const { tag } = incident.animal;
    const result = await (asked.close ?? (() => endEmergency(asked.recordId)))();
    if (result.ok) {
      say({ text: t(result.already ? "health.emergency.wasClosed" : isOffline ? "health.emergency.closedHere" : "health.emergency.closed", { tag }) });
    } else if (!asked.close) {
      // The form says by itself what is wrong.
      say({ text: t(result.error === "review" ? "health.emergency.toSettle" : "health.emergency.notClosed", { tag }), tone: "problem" });
    }
  };

  return (
    <AskContext.Provider value={ask}>
      {children}
      <CloseEmergencySheet
        visible={asked !== null && asked.isOpen && isOfThisFarm && incident !== undefined}
        incident={incident ?? null}
        onClose={leave}
        onConfirm={() => void close()}
      />
    </AskContext.Provider>
  );
}

type CloseEmergencySheetProps = {
  visible: boolean;
  // Null when the farm has no such report any more.
  incident: Incident | null;
  onClose: () => void;
  onConfirm: () => void;
};

// Whose emergency it is, what it is about and since when; what closing it does, and what it leaves.
function CloseEmergencySheet({ visible, incident, onClose, onConfirm }: CloseEmergencySheetProps) {
  const { t, i18n } = useTranslation("sheep");
  const { t: tCommon } = useTranslation("common");
  const tag = incident?.animal.tag ?? "";
  const state = incident?.state ?? "gone";
  const words = { open: ["title", "text"], over: ["overTitle", "overText"], gone: ["goneTitle", "goneText"] } as const;
  const [title, text] = words[state];

  return (
    <Sheet visible={visible} onClose={onClose} title={t(`health.emergency.question.${title}`, { tag })} closeLabel={tCommon("close")}>
      <View className="gap-3" testID="close-emergency">
        {incident && state !== "gone" ? (
          <Row
            leading={<Badge tone={state === "open" ? "danger" : "neutral"} icon="alert" />}
            title={titleOf(incident.animal)}
            description={[incident.title, t("health.emergency.reported", { date: formatNearDay(incident.day, i18n.language, dayOf(new Date())) })].join(" · ")}
          />
        ) : null}
        <AppText>{t(`health.emergency.question.${text}`)}</AppText>
        <View className="flex-row flex-wrap gap-2.5 pt-1">
          {state === "open" ? (
            <>
              <Button sharesLine variant="soft" label={t("health.emergency.question.cancel")} onPress={onClose} />
              <Button sharesLine label={t("health.emergency.question.confirm")} onPress={onConfirm} />
            </>
          ) : (
            <Button className="grow" variant="soft" label={tCommon("close")} onPress={onClose} />
          )}
        </View>
      </View>
    </Sheet>
  );
}
