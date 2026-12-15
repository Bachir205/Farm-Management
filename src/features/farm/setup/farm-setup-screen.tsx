import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Platform, View } from "react-native";

import { useAuth } from "@/features/auth/auth-context";
import { SyncBanner } from "@/features/sync/sync-banner";
import colors from "@/lib/theme/colors.json";
import {
  AboveKeyboard,
  AppText,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  FormScrollView,
  Screen,
  ScreenHeader,
  TextField,
  type IconName,
} from "@/lib/ui";

import { useFarm } from "../farm-context";
import { longestFarmName } from "../farm-records";
import { inviteCodeLength, toInviteCode } from "./invite-code";

// A problem with one field is shown under that field. The others are shown
// above the button of their card.
type NameProblem = "nameRequired";
type CodeProblem = "codeRequired" | "codeTooShort" | "invalidCode";
type RequestProblem = "offline" | "unknown";

// Where someone who is signed in and has no farm arrives: they create their
// farm, or join one with the code its owner gave them. Creating needs no
// connection once the server has said that this account has no farm: joining
// always does. Someone who is here because the owner of their farm took them
// out of it is told so first.
export function FarmSetupScreen() {
  const { status } = useFarm();

  if (status === "loading" || status === "starting") {
    return <Checking />;
  }
  if (status === "unknown") {
    return <NotChecked />;
  }
  return <SetupForms />;
}

// The server is being asked whether this account already has a farm.
function Checking() {
  const { t } = useTranslation("farmSetup");

  return (
    <Screen>
      {/* One thing for a screen reader, read with its words: without them Android only says "busy". */}
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={t("checking")}
        aria-busy
        className="flex-1 items-center justify-center gap-3">
        <ActivityIndicator size="large" color={colors.primary} accessible={false} importantForAccessibility="no" />
        <AppText variant="description" color="muted">
          {t("checking")}
        </AppText>
      </View>
    </Screen>
  );
}

// The server could not be asked. Offering to create a farm now could give a
// second farm to someone who already has one.
function NotChecked() {
  const { t } = useTranslation("farmSetup");
  const { checkAgain } = useFarm();

  return (
    <Screen>
      <View className="flex-1 justify-center gap-4 pb-8">
        <EmptyState icon="cloud-off" title={t("notChecked.title")} text={t("notChecked.text")}>
          <Button icon="refresh" label={t("notChecked.retry")} onPress={checkAgain} />
        </EmptyState>
        <View className="px-5">
          <Account />
        </View>
      </View>
    </Screen>
  );
}

function SetupForms() {
  const { t } = useTranslation("farmSetup");
  const { createFarm, joinFarm, wasRemoved } = useFarm();

  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  // Which of the two is under way. The app leaves this screen by itself when one succeeds.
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
    }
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
    }
  };

  return (
    <Screen>
      <ScreenHeader eyebrow={t("welcome")} title={t("title")} />
      <SyncBanner offlineText={t("offlineHint")} />
      <FormScrollView contentContainerClassName="gap-3 px-5 pb-8 pt-1.5">
        {/* Someone who had a farm yesterday is told why this screen is back, before being offered to start again. */}
        {wasRemoved ? <Banner tone="neutral" icon="info" title={t("removed.title")} text={t("removed.text")} /> : null}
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

        <Account />
      </FormScrollView>
    </Screen>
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

// Which account this is, and the way out: someone who signed in with the wrong
// email would otherwise be held on this screen.
function Account() {
  const { t } = useTranslation("farmSetup");
  const { t: tAuth } = useTranslation("auth");
  const { user, signOut } = useAuth();
  const [leaving, setLeaving] = useState(false);

  if (!user) {
    return null;
  }

  return (
    <View className="items-center pt-1">
      <AppText variant="description" color="muted">
        {t("signedInAs")}
      </AppText>
      {/* Never cut short: the end of an address is what tells two accounts apart. */}
      <AppText variant="field" className="text-center">
        {user.email}
      </AppText>
      <Button
        variant="ghost"
        size="small"
        label={tAuth("signOut")}
        loading={leaving}
        onPress={() => {
          // The app goes back to the sign-in screen by itself once this is done.
          setLeaving(true);
          void signOut();
        }}
      />
    </View>
  );
}
