import { useTranslation } from "react-i18next";

import { weekDays } from "@/features/tasks/task-records";
import { useCountedDayChip } from "@/features/tasks/task-words";
import { formatCalendarDay, formatNearDay, formatNumber } from "@/lib/i18n/format";
import type { ChipProps } from "@/lib/ui";

import type { RefusedVersions } from "./refused-upkeep";
import {
  serviceSoonDays,
  supplyStateOf,
  washingNameOf,
  type FarmsVersion,
  type ItemVersion,
  type RecordVersion,
  type Upkeep,
  type UpkeepAct,
  type UpkeepKind,
  type UpkeepRecord,
} from "./upkeep-records";
import type { SheepWash, WashVersion } from "./washing-records";

// The kinds whose entries share one page, one log and one form of what is
// noted. A washing has its own: its sheep are ticked one by one.
export type PageKind = Exclude<UpkeepKind, "washing">;

// What a record is called: what is done of a tool is its service, what is done of a place its cleaning.
export const actName = (kind: PageKind, act: UpkeepAct) => (act !== "done" ? act : kind === "equipment" ? "service" : "cleaned");

// A quantity in the unit of its supply, as the language writes numbers: "12.5 L", "12,5 L".
export function useQuantityWords() {
  const { t, i18n } = useTranslation("upkeep");

  return (quantity: number, unit: string | null) => t("quantity", { quantity: formatNumber(quantity, i18n.language, 2), unit: unit ?? "" });
}

// How the state of a supply shows: an icon and words in its tone.
const supplyChips = {
  // Nobody has counted it, or somebody has to say first when some came in: that is no alarm.
  unknown: { tone: "neutral", icon: "info", label: "notCounted" },
  toPlace: { tone: "neutral", icon: "info", label: "toPlace" },
  empty: { tone: "danger", icon: "alert", label: "outOfStock" },
  low: { tone: "warn", icon: "trending-down", label: "lowStock" },
  ok: { tone: "ok", icon: "check-circle", label: "inStock" },
} as const;

// Where an entry stands: in a chip, and in the line of words of its row. Never by the colour alone.
export function useUpkeepState() {
  const { t, i18n } = useTranslation("upkeep");
  const { t: tFeed } = useTranslation("feed");
  const dueChip = useCountedDayChip();
  const quantityWords = useQuantityWords();

  return (upkeep: Upkeep, today: string): { chip: ChipProps; line: string } => {
    const { kind, problem, dueOn, daysLeft, lastDoneOn } = upkeep;
    const count = upkeep.everyDays ?? 0;
    const date = (day: string) => formatNearDay(day, i18n.language, today);
    // Nobody reported a fault, which is all that is known: it does not say that somebody looked at the tool.
    const noFault: ChipProps = { tone: "neutral", icon: "info", label: t("noFault") };

    const stock = supplyStateOf(upkeep);
    if (stock !== null) {
      const { tone, icon, label } = supplyChips[stock];
      // Of a supply that more was used of than bought, there is nothing left, not less.
      const line = stock === "unknown" ? tFeed("count.missing") : t("left", { quantity: quantityWords(Math.max(upkeep.stock ?? 0, 0), upkeep.unit) });
      return { chip: { tone, icon, label: t(label) }, line };
    }
    if (problem) {
      return { chip: { tone: "danger", icon: "alert", label: t("toRepair") }, line: problem.notes ?? t("reported", { date: date(problem.day) }) };
    }
    if (dueOn === null || daysLeft === null) {
      return { chip: noFault, line: t("noService") };
    }
    // The day itself is in the words beside the chip, which counts the days however far it is.
    const due = dueChip(dueOn, today);
    if (kind === "cleaning") {
      const doneToday = lastDoneOn === today;
      const when = doneToday || daysLeft > weekDays ? t("nextOn", { date: date(dueOn) }) : due.label;
      return { chip: doneToday ? { tone: "ok", icon: "check", label: t("doneToday") } : due, line: `${when} · ${t("every", { count })}` };
    }
    if (daysLeft <= serviceSoonDays) {
      // A service that is near has the tone of what is to do before its day comes.
      return { chip: { ...due, tone: daysLeft < 0 ? "danger" : "warn" }, line: t("serviceEvery", { count }) };
    }
    return { chip: noFault, line: t("nextService", { date: date(dueOn) }) };
  };
}

// What this phone says of an entry, or of a record, beside what the farm has:
// two lines to compare, when someone else changed it too.
export function useRefusedVersions() {
  const { t, i18n } = useTranslation("upkeep");
  const { t: tSpecies } = useTranslation("species");
  const quantityWords = useQuantityWords();
  const inOneLine = (parts: (string | null)[]) => parts.filter((part) => part !== null).join(" · ");

  const itemWords = (kind: UpkeepKind, { name, everyDays, flockGroup, unit, lowStock, isEssential, notes }: ItemVersion) => {
    if (flockGroup !== null) {
      // How many are picked is not known of the farm's side: they are not counted.
      const sheep = flockGroup === "picked" ? t("washing.somePicked") : t(`washing.sheep.${flockGroup}`);
      const ownName = washingNameOf(name);
      const said = ownName === null ? [t("washing.name", { sheep })] : [ownName, sheep];
      return inOneLine([...said, everyDays === null ? t("washing.once") : t("every", { count: everyDays }), notes]);
    }
    const often = everyDays === null ? t("noService") : t("every", { count: everyDays });
    const reminder = lowStock === null ? t("reminderAtNothing") : t("reminderAt", { quantity: quantityWords(lowStock, unit) });
    return inOneLine(kind === "supply" ? [name, unit, reminder, isEssential ? t("supply.form.essential") : null, notes] : [name, often, notes]);
  };
  // Where the farm has these otherwise, both lines say them too: nobody is to choose between two that look the same.
  const otherWords = (upkeep: Upkeep, other: Upkeep) => [
    upkeep.species === other.species ? null : upkeep.species === null ? t("wholeFarm") : tSpecies(upkeep.species),
    upkeep.firstDueOn === other.firstDueOn ? null : t("refused.first", { date: formatCalendarDay(upkeep.firstDueOn, i18n.language) }),
  ];
  const versionsOfItem = (upkeep: Upkeep) => {
    const { farms } = upkeep;
    if (!farms || upkeep.accepted === "removed") {
      return compared(upkeep, upkeep.accepted, (version) => itemWords(upkeep.kind, version));
    }
    const wordsOf = (version: Upkeep, other: Upkeep) => inOneLine([itemWords(version.kind, version), ...otherWords(version, other)]);
    return compared(upkeep, upkeep.accepted && farms, (version) => wordsOf(version, version === farms ? upkeep : farms));
  };
  const recordWords = ({ day, quantity, notes, isUrgent }: RecordVersion, unit: string | null, today: string) =>
    inOneLine([isUrgent ? t("toRepairNow") : null, quantity === null ? null : quantityWords(quantity, unit), formatNearDay(day, i18n.language, today), notes]);

  return {
    versionsOfItem,
    versionsOfRecord: (record: UpkeepRecord, unit: string | null, today: string) =>
      compared(record, record.accepted, (version) => recordWords(version, unit, today)),
    versionsOfWash: (wash: SheepWash, today: string) =>
      compared<WashVersion>(wash, wash.accepted, (version) => recordWords({ ...version, quantity: null }, null, today)),
  };
}

function compared<Version>(mine: Version, farms: FarmsVersion<Version> | undefined, inWords: (version: Version) => string): RefusedVersions | null {
  if (farms === undefined) {
    return null;
  }
  const versions = { mine: inWords(mine), farms: farms === "removed" ? null : inWords(farms) };
  // Two lines that say the same would explain nothing: what differs is not among what they tell.
  return versions.mine === versions.farms ? null : versions;
}
