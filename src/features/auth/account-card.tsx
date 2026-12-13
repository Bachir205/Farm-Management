import { useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { useSync } from "@/features/sync/sync-context";
import { useDatabase } from "@/lib/db/database-context";
import { countWaiting } from "@/lib/sync/local-changes";
import { AppText, Badge, BroughtIntoView, Button, Card, Row } from "@/lib/ui";

import { useAuth } from "./auth-context";

// Who is signed in on this phone, and the way out.
//
// Signing out removes what the phone holds of the account, and with it the
// changes that have not reached the server. So the card first tries to send
// them, and asks before it throws away what could not be sent.
export function AccountCard() {
  const { t } = useTranslation("auth");
  const database = useDatabase();
  const { user, signOut } = useAuth();
  const { syncAfterChange } = useSync();
  const [leaving, setLeaving] = useState(false);
  // How many changes would be lost, once the card has to ask.
  const [unsent, setUnsent] = useState<number | null>(null);

  if (!user) {
    return null;
  }

  // What waits on the phone. If the phone cannot say, nothing holds the way out.
  const readWaiting = () => countWaiting(database, user.id).catch(() => ({ waiting: 0, refused: 0 }));

  // The app goes back to the sign-in screen by itself once signOut is done.
  const leave = async () => {
    setLeaving(true);
    let left = await readWaiting();
    if (left.waiting > 0) {
      // One more try, in case the connection is back.
      await syncAfterChange();
      left = await readWaiting();
    }
    // A change the server has refused is lost too.
    const count = left.waiting + left.refused;
    if (count > 0) {
      setUnsent(count);
      setLeaving(false);
      return;
    }
    await signOut();
  };

  const leaveAnyway = () => {
    setLeaving(true);
    void signOut();
  };

  return (
    <View className="gap-2">
      <Row leading={<Badge tone="neutral" icon="users" />} title={user.email} description={t("account")} />
      {unsent === null ? (
        <Button variant="soft" label={t("signOut")} loading={leaving} onPress={leave} />
      ) : (
        // The question takes the place of the button, at the end of the screen: it must be in view.
        <BroughtIntoView>
          <Card className="gap-3">
            <View className="flex-row items-center gap-3">
              <Badge tone="danger" icon="alert" />
              <View className="flex-1">
                <AppText variant="strong">{t("unsent.title", { count: unsent })}</AppText>
                <AppText variant="description" color="muted">
                  {t("unsent.text")}
                </AppText>
              </View>
            </View>
            <View className="flex-row flex-wrap gap-2.5">
              <Button className="grow" variant="soft" label={t("unsent.stay")} disabled={leaving} onPress={() => setUnsent(null)} />
              <Button className="grow" variant="danger" label={t("unsent.leave")} loading={leaving} onPress={leaveAnyway} />
            </View>
          </Card>
        </BroughtIntoView>
      )}
    </View>
  );
}
