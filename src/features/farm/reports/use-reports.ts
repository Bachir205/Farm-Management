import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { useAuth } from "@/features/auth/auth-context";
import { useFarm } from "@/features/farm/farm-context";
import { dayOf } from "@/lib/calendar-date";
import { useLocalQuery } from "@/lib/db/use-local-query";
import { makeFile, type FileContent, type FileKind, type MadeFile } from "@/lib/files/made-files";
import { workbookOf } from "@/lib/files/workbook";
import { lastSyncOf, lastSyncTables } from "@/lib/sync/sync";

import { financeTables } from "../finance/finance-records";
import { flockReportTables, isSameReport, readFlockReport, readMoneyReport, readSheepReport, sheepReportTables } from "./report-records";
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

type Making<Report> = {
  // What the file is about: the month, or the animal and its reader.
  about: string;
  // What the report said when the file was made, and so does the file.
  said: Report | null | undefined;
  making: FileKind | null;
  failed: boolean;
  file: MadeFile | null;
};

// The file of a screen: whether it is being made, and the one that is ready.
// `of` names what is on the screen, and for whom: a file about something else, or in
// another language, is let go. So is one that no longer says what the report says by now,
// as this phone or another one has noted something since: nobody gives it away by mistake.
export function useReportFile<Report>(of: string, report: Report | null | undefined) {
  const { i18n } = useTranslation();
  const about = `${of} ${i18n.language}`;
  const nothing: Making<Report> = { about, said: null, making: null, failed: false, file: null };
  const [last, setLast] = useState(nothing);
  const { said, making, failed, file } = last.about === about ? last : nothing;
  // While the report is being read again nothing is known of it.
  const isOutdated = useMemo(() => file !== null && report != null && !isSameReport(said, report), [file, said, report]);

  const make = async (kind: FileKind, content: () => FileContent | Promise<FileContent>) => {
    const ends = (end: Partial<Making<Report>>) => setLast((latest) => (latest.about === about ? { ...nothing, said: report, ...end } : latest));
    setLast({ ...nothing, making: kind });
    // The button shows that it is busy first: a long report takes the phone a moment, in which it draws nothing.
    await new Promise((resolve) => setTimeout(resolve, 50));
    try {
      ends({ file: await makeFile(await content()) });
    } catch {
      ends({ failed: true });
    }
  };

  return { making, failed, file: isOutdated ? null : file, isOutdated, make };
}
