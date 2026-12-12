import { useTranslation } from "react-i18next";

import { NotBuiltScreen } from "@/features/shell/not-built-screen";

export default function AnimalsScreen() {
  const { t } = useTranslation("tabs");

  return <NotBuiltScreen title={t("animals")} icon="sheep" />;
}
