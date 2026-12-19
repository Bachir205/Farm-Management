import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { useSync } from "@/features/sync/sync-context";
import { useDatabase } from "@/lib/db/database-context";
import { checkBeforeSignOut } from "@/lib/sync/local-changes";
import { AppText, Badge, BroughtIntoView, Button, Card, Row } from "@/lib/ui";

import { useAuth } from "./auth-context";

// Who is signed in on this phone, and the way out.
//
// Signing out removes what the phone holds of the account, and with it the
// changes that have not reached the server. So the card first tries to send
// them, and asks before it throws away what could not be sent.
export function AccountCard() {
  const { t } = useTranslation("auth");
  const { user } = useAuth();
  if (!user) return null;
  return (
    <View className="gap-2">
      <Row leading={<Badge tone="neutral" icon="users" />} title={user.email} description={t("account")} />
      <SignOutButton />
    </View>
  );
}

// The setup screen is also reachable with work saved on this phone.
export function SignOutButton({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation("auth");
  const database = useDatabase();
  const { user, signOut } = useAuth();
  const { syncAfterChange } = useSync();
  const [leaving, setLeaving] = useState(false);
  // How many changes would be lost, once the card has to ask.
  const [unsent, setUnsent] = useState<number | "unknown" | null>(null);
  const checking = useRef(false);

  if (!user) {
    return null;
  }

  const leave = async (discard: boolean) => {
    if (checking.current) return;
    checking.current = true;
    setLeaving(true);
    try {
      const count = await checkBeforeSignOut(database, user.id, discard ? async () => undefined : syncAfterChange);
      if (count === "unknown" || (count > 0 && (!discard || count !== unsent))) {
        setUnsent(count);
        return;
      }
      await signOut(discard && count > 0);
    } finally {
      setLeaving(false);
      checking.current = false;
    }
  };

  return (
    <View className="self-stretch">
      {unsent === null ? (
        <Button
          variant={compact ? "ghost" : "soft"}
          size={compact ? "small" : undefined}
          label={t("signOut")}
          loading={leaving}
          onPress={() => void leave(false)}
        />
      ) : (
        // The question takes the place of the button, at the end of the screen: it must be in view.
        <BroughtIntoView>
          <Card className="gap-3">
            <View className="flex-row items-center gap-3">
              <Badge tone="danger" icon="alert" />
              <View className="flex-1">
                <AppText variant="strong">{unsent === "unknown" ? t("unsent.unknown") : t("unsent.title", { count: unsent })}</AppText>
                <AppText variant="description" color="muted">
                  {t(unsent === "unknown" ? "unsent.cannotCheck" : "unsent.text")}
                </AppText>
              </View>
            </View>
            <View className="flex-row flex-wrap gap-2.5">
              <Button className="grow" variant="soft" label={t("unsent.stay")} disabled={leaving} onPress={() => setUnsent(null)} />
              {unsent !== "unknown" ? (
                <Button className="grow" variant="danger" label={t("unsent.leave")} loading={leaving} onPress={() => void leave(true)} />
              ) : null}
            </View>
          </Card>
        </BroughtIntoView>
      )}
    </View>
  );
}
