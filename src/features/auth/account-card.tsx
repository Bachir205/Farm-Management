import { useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { Badge, Button, Row } from "@/lib/ui";

import { useAuth } from "./auth-context";

// Who is signed in on this phone, and the way out.
export function AccountCard() {
  const { t } = useTranslation("auth");
  const { user, signOut } = useAuth();
  const [leaving, setLeaving] = useState(false);

  if (!user) {
    return null;
  }

  return (
    <View className="gap-2">
      <Row leading={<Badge tone="neutral" icon="users" />} title={user.email} description={t("account")} />
      <Button
        variant="soft"
        label={t("signOut")}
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
