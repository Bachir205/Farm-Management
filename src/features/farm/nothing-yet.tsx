import { useTranslation } from "react-i18next";

import { EmptyState, type EmptyStateProps } from "@/lib/ui";

import { useFarm } from "./farm-context";

// What a list of the farm shows when it has nothing. That the farm has none is
// only known once this phone has received all of it: until then the list says
// so, in place of its usual words. "Add your first sheep" would have the
// animals entered a second time. What can be added can still be added.
export function NothingYet({ icon, title, text, children }: EmptyStateProps) {
  const { t } = useTranslation("sync");
  const { farmIsWhole } = useFarm();

  return (
    <EmptyState icon={farmIsWhole ? icon : "clock"} title={farmIsWhole ? title : t("nothingHere.title")} text={farmIsWhole ? text : t("nothingHere.text")}>
      {children}
    </EmptyState>
  );
}
