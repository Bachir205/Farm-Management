import { useTranslation } from "react-i18next";

import { useToast } from "@/lib/ui";

// For what is noted in a press or two: says for a moment, over the bottom navigation, that it
// was, with the way to take it back while the person still has it in mind. What cannot be taken
// back so has no `undo`. An undo is of that press: what somebody else noted as well stays
// (`stays`), and the person is told why it is still there.
export function useSayDone() {
  const { t } = useTranslation("common");
  const say = useToast();

  return (text: string, undo?: () => Promise<{ ok: boolean; stays?: true }>) => {
    const takeBack = async () => {
      const { ok, stays }: { ok: boolean; stays?: true } = await (undo?.() ?? { ok: false });
      say({ text: t(!ok ? "undo.failed" : stays ? "undo.stays" : "undo.done"), ...(ok ? {} : { tone: "problem" }) });
    };
    say(undo ? { text, action: { label: t("undo.action"), onPress: () => void takeBack() } } : { text });
  };
}
