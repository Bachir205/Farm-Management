import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useAuth } from "@/features/auth/auth-context";
import { useFarm } from "@/features/farm/farm-context";
import { dayOf } from "@/lib/calendar-date";
import { useLocalQuery } from "@/lib/db/use-local-query";
import { makeFile, type FileContent, type FileKind, type MadeFile } from "@/lib/files/made-files";
import { workbookOf } from "@/lib/files/workbook";
import { lastSyncOf, lastSyncTables } from "@/lib/sync/sync";

import { financeTables } from "../finance/finance-records";
import { flockReportTables, readFlockReport, readMoneyReport, readSheepReport, sheepReportTables } from "./report-records";
import { wordsIn, type About, type ExcelContent, type PdfContent } from "./report-words";

// What a report will say, read from the phone's own database and kept up to
// date. Undefined for the moment the first reading takes. The money is null for
// anyone but the owner of the farm, and an animal that is not there is null too.
export function useMoneyReport(period: string, today: string) {
  const { farm } = useFarm();
  const farmId = farm?.role === "owner" ? farm.id : null;

  return useLocalQuery(
    financeTables,
    (local) => (farmId ? readMoneyReport(local, farmId, period, today) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${period} ${today}`,
  ).data;
}

export function useFlockReport(month: string, today: string) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    flockReportTables,
    (local) => (farmId ? readFlockReport(local, farmId, month, today) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${month} ${today}`,
  ).data;
}

export function useSheepReport(sheepId: string | null, today: string) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;

  return useLocalQuery(
    sheepReportTables,
    (local) => (farmId && sheepId ? readSheepReport(local, farmId, sheepId, today) : Promise.resolve(null)),
    `${farmId ?? "no farm"} ${sheepId ?? "no animal"} ${today}`,
  ).data;
}

// What every report says of itself, at the moment it is made.
export function useAbout(): () => About {
  const { farm } = useFarm();
  const { user } = useAuth();
  const { i18n } = useTranslation();
  const userId = user?.id ?? null;
  const lastSync = useLocalQuery(lastSyncTables, (local) => (userId ? lastSyncOf(local, userId) : Promise.resolve(null)), userId ?? "nobody").data ?? null;

  return () => {
    const at = new Date();
    const wasBefore = lastSync !== null && dayOf(new Date(lastSync)) < dayOf(at);
    return { farm: farm?.name ?? "", at, heard: wasBefore ? lastSync : null, words: wordsIn(i18n) };
  };
}

export const asPdf = ({ name, title, body }: PdfContent, { words }: About): FileContent => ({ kind: "pdf", name, title, body, language: words.language });
export const asExcel = ({ name, ...workbook }: ExcelContent): FileContent => ({ kind: "xlsx", name, bytes: workbookOf(workbook) });

type Making = {
  // What the file is about: the month, or the animal and its reader.
  about: string;
  making: FileKind | null;
  failed: boolean;
  file: MadeFile | null;
};

// The file of a screen: whether it is being made, and the one that is ready.
// `about` names what is on the screen: a file about something else is let go.
export function useReportFile(about: string) {
  const nothing: Making = { about, making: null, failed: false, file: null };
  const [last, setLast] = useState(nothing);
  const current = last.about === about ? last : nothing;

  const make = async (kind: FileKind, content: () => FileContent | Promise<FileContent>) => {
    const ends = (end: Partial<Making>) => setLast((latest) => (latest.about === about ? { ...nothing, ...end } : latest));
    setLast({ ...nothing, making: kind });
    // The button shows that it is busy first: a long report takes the phone a moment, in which it draws nothing.
    await new Promise((resolve) => setTimeout(resolve, 50));
    try {
      ends({ file: await makeFile(await content()) });
    } catch {
      ends({ failed: true });
    }
  };

  return { making: current.making, failed: current.failed, file: current.file, make };
}
