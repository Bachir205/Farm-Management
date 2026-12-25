import { useTranslation } from "react-i18next";

import { usePeopleWords } from "@/features/farm/members/use-people";
import type { SheepWashing } from "@/features/farm/upkeep/washing-records";
import { useWashingWords } from "@/features/farm/upkeep/washing-words";
import { formatNearDay } from "@/lib/i18n/format";
import colors from "@/lib/theme/colors.json";
import { Badge, Chip, Icon, Row } from "@/lib/ui";

// The row of the overview that leads to the washing of the animal: when it was
// washed last and by whom, and how far the next wash is, when it is part of one.
export function WashingRow({ washing, today, onOpen }: { washing: SheepWashing | null | undefined; today: string; onOpen: () => void }) {
  const { t, i18n } = useTranslation("sheep");
  const { t: tUpkeep } = useTranslation("upkeep");
  const { byWords } = usePeopleWords();
  const { dueChip } = useWashingWords();

  // One that the server refused is settled first, on the page this row opens.
  const isRefused = washing?.washes.some((wash) => wash.refused !== null) ?? false;
  const last = washing?.last ?? null;
  const by = last?.by == null ? null : byWords([last.by]);
  const date = last === null ? "" : formatNearDay(last.day, i18n.language, today);
  const description = !washing
    ? undefined
    : isRefused
      ? tUpkeep("refused.record")
      : last === null
        ? t("washing.never")
        : by === null
          ? t("washing.last", { date })
          : t("washing.lastBy", { date, by });
  const chip = washing?.next ? dueChip(washing.next.day, today) : undefined;

  return (
    <Row
      leading={
        isRefused ? (
          <Badge tone="danger" icon="alert" />
        ) : (
          <Badge tone={chip?.tone === "danger" || chip?.tone === "warn" ? chip.tone : "neutral"} icon="droplet" />
        )
      }
      title={t("washing.entry")}
      description={description}
      beside={chip ? <Chip {...chip} /> : undefined}
      trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
      onPress={onOpen}
    />
  );
}
