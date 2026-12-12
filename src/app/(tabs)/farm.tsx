import { useTranslation } from "react-i18next";

import { AccountCard } from "@/features/auth/account-card";
import { NotBuiltScreen } from "@/features/shell/not-built-screen";

export default function FarmScreen() {
  const { t } = useTranslation("tabs");

  return (
    <NotBuiltScreen title={t("farm")} icon="grid">
      <AccountCard />
    </NotBuiltScreen>
  );
}
