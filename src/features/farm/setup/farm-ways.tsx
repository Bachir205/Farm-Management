import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View } from "react-native";

import { AboveKeyboard, AppText, Badge, Banner, Button, Card, TextField, type IconName } from "@/lib/ui";

import { useFarm } from "../farm-context";
import { longestFarmName } from "../farm-records";
import { inviteCodeLength, toInviteCode } from "./invite-code";

// A problem with one field is shown under that field. The others are shown
// above the button of their card.
type NameProblem = "nameRequired";
type CodeProblem = "codeRequired" | "codeTooShort" | "invalidCode";
type RequestProblem = "offline" | "unknown";

type FarmWaysProps = {
  // Called once the farm is created or joined and the app is on it. The screen
  // of someone who had no farm gives none: the app leaves it by itself.
  onDone?: () => void;
};

// The two ways to get a farm, each a card with its own form: create one, which
// needs no connection, or join one with the code its owner gave, which does.
// They are the same for someone who has no farm yet and for someone who adds
// one to those they have. It goes inside a FormScrollView.
export function FarmWays({ onDone }: FarmWaysProps) {
  const { t } = useTranslation("farmSetup");
  const { createFarm, joinFarm } = useFarm();

  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  // Which of the two is under way. It stays so once one has succeeded: the screen is about to be left.
  const [sending, setSending] = useState<"create" | "join" | null>(null);
  const [nameProblem, setNameProblem] = useState<NameProblem | null>(null);
  const [codeProblem, setCodeProblem] = useState<CodeProblem | null>(null);
  // The phone could not save the farm. A farm needs no connection: it is saved here and sent later.
  const [notCreated, setNotCreated] = useState(false);
  const [joinProblem, setJoinProblem] = useState<RequestProblem | null>(null);

  const create = async () => {
    if (sending) {
      return;
    }
    const typedName = name.trim();
    setNotCreated(false);
    setNameProblem(typedName === "" ? "nameRequired" : null);
    if (typedName === "") {
      return;
    }

    setSending("create");
    const result = await createFarm(typedName);
    if (!result.ok) {
      setSending(null);
      setNotCreated(true);
      return;
    }
    onDone?.();
  };

  const join = async () => {
    if (sending) {
      return;
    }
    const codeCheck: CodeProblem | null =
      code === "" ? "codeRequired" : code.length < inviteCodeLength ? "codeTooShort" : null;
    setJoinProblem(null);
    setCodeProblem(codeCheck);
    if (codeCheck) {
      return;
    }

    setSending("join");
    const result = await joinFarm(code);
    if (!result.ok) {
      setSending(null);
      if (result.error === "invalidCode") {
        setCodeProblem("invalidCode");
      } else {
        setJoinProblem(result.error);
      }
      return;
    }
    onDone?.();
  };

  return (
    <>
      {/* Each card is a form of its own: with the keyboard open, the field being typed in and the button of its card stay in view. */}
      <AboveKeyboard>
        <Card className="gap-3">
          <OptionHead tone="ok" icon="home" title={t("create.title")} text={t("create.text")} />
          <TextField
            label={t("create.name")}
            value={name}
            onChangeText={(text) => {
              setName(text);
              setNameProblem(null);
              setNotCreated(false);
            }}
            placeholder={t("create.namePlaceholder")}
            error={nameProblem ? t(`errors.${nameProblem}`) : undefined}
            editable={!sending}
            maxLength={longestFarmName}
            autoCapitalize="words"
            autoCorrect={false}
            autoComplete="off"
            returnKeyType="done"
            onSubmitEditing={create}
          />
          {notCreated ? <RequestBanner problem="unknown" /> : null}
          <Button
            label={t("create.button")}
            loading={sending === "create"}
            disabled={sending === "join"}
            onPress={create}
          />
        </Card>
      </AboveKeyboard>

      <View className="flex-row items-center gap-3">
        <View className="h-px flex-1 bg-line-strong" />
        <AppText variant="field" color="muted">
          {t("or")}
        </AppText>
        <View className="h-px flex-1 bg-line-strong" />
      </View>

      <AboveKeyboard>
        <Card className="gap-3">
          <OptionHead tone="neutral" icon="users" title={t("join.title")} text={t("join.text")} />
          <TextField
            variant="code"
            label={t("join.code")}
            labelHidden
            value={code}
            onChangeText={(typed) => {
              setCode(toInviteCode(typed));
              setCodeProblem(null);
              setJoinProblem(null);
            }}
            placeholder={t("join.codePlaceholder")}
            error={codeProblem ? t(`errors.${codeProblem}`, { length: inviteCodeLength }) : undefined}
            editable={!sending}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="off"
            // On Android this keyboard has no word suggestions, which would
            // fight with a code, and it shows the digits above the letters.
            keyboardType={Platform.OS === "android" ? "visible-password" : "default"}
            returnKeyType="go"
            onSubmitEditing={join}
          />
          {joinProblem ? <RequestBanner problem={joinProblem} /> : null}
          <Button
            variant="soft"
            label={t("join.button")}
            loading={sending === "join"}
            disabled={sending === "create"}
            onPress={join}
          />
        </Card>
      </AboveKeyboard>
    </>
  );
}

// Head of a card: what this way of getting a farm is, and what it means.
function OptionHead({ tone, icon, title, text }: { tone: "ok" | "neutral"; icon: IconName; title: string; text: string }) {
  return (
    <View className="flex-row items-center gap-3">
      <Badge tone={tone} icon={icon} />
      <View className="flex-1">
        <AppText variant="strong">{title}</AppText>
        <AppText variant="description" color="muted">
          {text}
        </AppText>
      </View>
    </View>
  );
}

function RequestBanner({ problem }: { problem: RequestProblem }) {
  const { t } = useTranslation("farmSetup");

  return (
    <Banner
      tone={problem === "offline" ? "warn" : "danger"}
      icon={problem === "offline" ? "cloud-off" : "alert"}
      text={t(`errors.${problem}`)}
    />
  );
}
