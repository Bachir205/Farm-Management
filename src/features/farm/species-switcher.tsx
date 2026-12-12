import { useTranslation } from "react-i18next";

import { SegmentedControl, type Segment } from "@/lib/ui";

import { useFarm, type SpeciesFilter } from "./farm-context";

// The same switcher on every screen. Farm-level screens include "All".
// A list of animals shows one species, so it has no "All".
export function SpeciesSwitcher({ includeAll }: { includeAll: boolean }) {
  const { t } = useTranslation("species");
  const { t: tCommon } = useTranslation("common");
  const { species, setSpecies } = useFarm();

  const segments: Segment<SpeciesFilter>[] = [
    { value: "sheep", label: t("sheep"), icon: "sheep" },
    { value: "poultry", label: t("poultry"), icon: "egg", caption: tCommon("soon"), disabled: true },
  ];
  if (includeAll) {
    segments.unshift({ value: "all", label: t("all") });
  }

  return (
    <SegmentedControl
      accessibilityLabel={t("label")}
      segments={segments}
      value={!includeAll && species === "all" ? "sheep" : species}
      onChange={setSpecies}
    />
  );
}
