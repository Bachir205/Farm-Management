import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { canSaveFile, openFile, printFile, saveFile, sendFile, type Given, type MadeFile } from "@/lib/files/made-files";
import { AppText, Badge, Banner, BroughtIntoView, Button, Card } from "@/lib/ui";

type Said = "saved" | "noApp" | "failed";

// A second press within this many milliseconds is the same one: the phone takes
// a moment to put its own window over the app.
const samePress = 1000;

// The report that was made, and what can be done with it. The phone's own
// windows take over from here: the apps to send it with, the printers, the
// folders. What came of it is said under the card: with large letters the card
// alone fills a small phone, and its end would stay below the screen.
//
// `stands` is asked right before any of them gets it. Of a file that no longer says what the farm
// says, or that is not this person's to give any more, nothing leaves the app: the card goes, and
// the screen says why (see useReport).
export function ReadyFile({ file, note, stands }: { file: MadeFile; note: string | null; stands: () => Promise<boolean> }) {
  const { t } = useTranslation("reports");
  const [said, setSaid] = useState<Said | null>(null);
  const lastPress = useRef(0);

  const pressed = (give: (file: MadeFile, stands: () => Promise<boolean>) => Promise<Given>, whenGiven: Said | null) => async () => {
    const now = Date.now();
    if (now - lastPress.current < samePress) {
      return;
    }
    lastPress.current = now;
    setSaid(null);
    const ended = await give(file, stands).catch(() => "failed" as const);
    setSaid(ended === "given" ? whenGiven : ended === "noApp" || ended === "failed" ? ended : null);
  };
  const send = pressed(sendFile, null);
  const open = pressed(openFile, null);
  const print = pressed(printFile, null);
  const save = pressed(saveFile, "saved");

  return (
    <>
      <BroughtIntoView testID="ready-file">
        <Card className="gap-3">
          <View className="flex-row items-center gap-3">
            <Badge tone="ok" icon="check" />
            <View className="flex-1">
              <AppText variant="strong">{file.name}</AppText>
              <AppText variant="description" color="muted">
                {t("file.ready")}
              </AppText>
            </View>
          </View>
          {note ? <Banner tone="warn" icon="alert" text={note} /> : null}
          <View className="flex-row flex-wrap gap-2.5">
            {/* It is looked at first, and then it goes to somebody. */}
            <Button sharesLine size="small" icon="eye" label={t("file.open")} onPress={open} />
            <Button sharesLine size="small" variant="soft" icon="share" label={t("file.send")} onPress={send} />
            {file.kind === "pdf" ? <Button sharesLine size="small" variant="soft" icon="printer" label={t("file.print")} onPress={print} /> : null}
            {canSaveFile ? <Button sharesLine size="small" variant="soft" icon="download" label={t("file.save")} onPress={save} /> : null}
          </View>
        </Card>
      </BroughtIntoView>
      {said ? (
        <BroughtIntoView testID="file-answer">
          <Banner tone={said === "saved" ? "neutral" : "warn"} icon={said === "saved" ? "check" : "alert"} text={t(`file.${said}`)} />
        </BroughtIntoView>
      ) : null}
    </>
  );
}
