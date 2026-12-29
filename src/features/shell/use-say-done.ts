import { useTranslation } from "react-i18next";

import { useToast } from "@/lib/ui";

// For what is noted in a press or two: says for a moment, over the bottom navigation, that it
// was, with the way to take it back while the person still has it in mind. What cannot be taken
// back so has no `undo`.
export function useSayDone() {
  const { t } = useTranslation("common");
  const say = useToast();

  return (text: string, undo?: () => Promise<{ ok: boolean }>) => {
    const takeBack = async () => {
      const { ok } = await (undo?.() ?? { ok: false });
      say({ text: t(ok ? "undo.done" : "undo.failed") });
    };
    say(undo ? { text, action: { label: t("undo.action"), onPress: () => void takeBack() } } : { text });
  };
}
