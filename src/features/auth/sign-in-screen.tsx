import Constants from "expo-constants";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";

import colors from "@/lib/theme/colors.json";
import {
  AppText,
  Banner,
  Button,
  Icon,
  IconButton,
  Screen,
  SegmentedControl,
  TextField,
  type TextFieldInput,
} from "@/lib/ui";

import { useAuth } from "./auth-context";
import type { AuthErrorCode } from "./auth-errors";
import { LanguagePill } from "./language-pill";

type Mode = "signIn" | "createAccount";

// A problem with one field is shown under that field. The others are shown
// above the button.
type EmailProblem = "emailRequired" | "invalidEmail" | "emailTaken";
type PasswordProblem = "passwordRequired" | "weakPassword";
type FormProblem = Exclude<AuthErrorCode, EmailProblem | PasswordProblem>;

// The shortest password the Supabase project accepts (its default).
const minimumPasswordLength = 6;
// Something on each side of an @, and a dot after it.
const emailShape = /^\S+@\S+\.\S+$/;

// The first screen of someone who is not signed in: sign in, or create an account.
export function SignInScreen() {
  const { t } = useTranslation("auth");
  const { t: tCommon } = useTranslation("common");
  const { signIn, signUp } = useAuth();
  const passwordInput = useRef<TextFieldInput>(null);

  const [mode, setMode] = useState<Mode>("signIn");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordShown, setPasswordShown] = useState(false);
  const [sending, setSending] = useState(false);
  const [emailProblem, setEmailProblem] = useState<EmailProblem | null>(null);
  const [passwordProblem, setPasswordProblem] = useState<PasswordProblem | null>(null);
  const [formProblem, setFormProblem] = useState<FormProblem | null>(null);
  // Set when a new account still has to confirm its email before signing in.
  const [confirmationSentTo, setConfirmationSentTo] = useState<string | null>(null);

  const creating = mode === "createAccount";

  const changeMode = (nextMode: Mode) => {
    setMode(nextMode);
    setEmailProblem(null);
    setPasswordProblem(null);
    setFormProblem(null);
  };

  const showProblem = (problem: AuthErrorCode) => {
    if (problem === "invalidEmail" || problem === "emailTaken") {
      setEmailProblem(problem);
    } else if (problem === "weakPassword") {
      setPasswordProblem(problem);
    } else {
      setFormProblem(problem);
    }
  };

  const submit = async () => {
    if (sending) {
      return;
    }
    const typedEmail = email.trim();
    const emailCheck: EmailProblem | null =
      typedEmail === "" ? "emailRequired" : emailShape.test(typedEmail) ? null : "invalidEmail";
    const passwordCheck: PasswordProblem | null =
      password === "" ? "passwordRequired" : creating && password.length < minimumPasswordLength ? "weakPassword" : null;
    setEmailProblem(emailCheck);
    setPasswordProblem(passwordCheck);
    setFormProblem(null);
    setConfirmationSentTo(null);
    if (emailCheck || passwordCheck) {
      return;
    }

    setSending(true);
    const result = creating ? await signUp(typedEmail, password) : await signIn(typedEmail, password);
    setSending(false);
    if (!result.ok) {
      showProblem(result.error);
    } else if ("confirmEmail" in result && result.confirmEmail) {
      // The account waits for its email to be confirmed. Back to "Sign in".
      setConfirmationSentTo(typedEmail);
      setMode("signIn");
      setPassword("");
    }
    // Otherwise the user is signed in and the app leaves this screen by itself.
  };

  return (
    <Screen>
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerClassName="gap-3 px-5 pb-8 pt-1.5">
          <View className="items-end">
            <LanguagePill />
          </View>

          <View className="items-center gap-2 pb-1.5 pt-4">
            <View className="h-[72px] w-[72px] items-center justify-center rounded-[22px] bg-primary">
              <Icon name="sheep" size={40} color={colors["on-primary"]} />
            </View>
            <AppText variant="title" accessibilityRole="header" className="text-center">
              {Constants.expoConfig?.name ?? "Farm Management"}
            </AppText>
            <AppText variant="description" color="muted" className="text-center">
              {tCommon("tagline")}
            </AppText>
          </View>

          <SegmentedControl
            accessibilityLabel={t("modeLabel")}
            value={mode}
            onChange={changeMode}
            segments={[
              { value: "signIn", label: t("signIn") },
              { value: "createAccount", label: t("createAccount") },
            ]}
          />

          {confirmationSentTo ? (
            <Banner
              tone="neutral"
              icon="info"
              title={t("confirmEmail.title")}
              text={t("confirmEmail.text", { email: confirmationSentTo })}
            />
          ) : null}

          <TextField
            label={t("email")}
            value={email}
            onChangeText={(text) => {
              setEmail(text);
              setEmailProblem(null);
              setFormProblem(null);
            }}
            placeholder={t("emailPlaceholder")}
            error={emailProblem ? t(`errors.${emailProblem}`) : undefined}
            editable={!sending}
            keyboardType="email-address"
            inputMode="email"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="emailAddress"
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => passwordInput.current?.focus()}
          />
          <TextField
            ref={passwordInput}
            label={t("password")}
            value={password}
            onChangeText={(text) => {
              setPassword(text);
              setPasswordProblem(null);
              setFormProblem(null);
            }}
            hint={creating ? t("passwordHint", { length: minimumPasswordLength }) : undefined}
            error={passwordProblem ? t(`errors.${passwordProblem}`, { length: minimumPasswordLength }) : undefined}
            editable={!sending}
            secureTextEntry={!passwordShown}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete={creating ? "new-password" : "current-password"}
            textContentType={creating ? "newPassword" : "password"}
            returnKeyType="go"
            onSubmitEditing={submit}
            trailing={
              <IconButton
                icon={passwordShown ? "eye-off" : "eye"}
                accessibilityLabel={passwordShown ? t("hidePassword") : t("showPassword")}
                onPress={() => setPasswordShown((shown) => !shown)}
              />
            }
          />

          {formProblem ? (
            <Banner
              tone={formProblem === "offline" ? "warn" : "danger"}
              icon={formProblem === "offline" ? "cloud-off" : "alert"}
              text={t(`errors.${formProblem}`)}
            />
          ) : null}

          <Button label={creating ? t("createAccount") : t("signIn")} loading={sending} onPress={submit} />
          <AppText variant="description" color="muted" className="text-center">
            {t("offlineNote")}
          </AppText>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
