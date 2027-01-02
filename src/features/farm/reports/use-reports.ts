import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useAuth } from "@/features/auth/auth-context";
import { useFarm } from "@/features/farm/farm-context";
import { dayOf } from "@/lib/calendar-date";
import { useDatabase } from "@/lib/db/database-context";
import { useLocalQuery } from "@/lib/db/use-local-query";
import { makeFile, type FileContent, type FileKind, type MadeFile } from "@/lib/files/made-files";
import { workbookOf } from "@/lib/files/workbook";
import { lastSyncOf, lastSyncTables } from "@/lib/sync/sync";

import { financeTables } from "../finance/finance-records";
import { flockReportTables, isSameReport, sheepReportTables } from "./report-records";
import { aboutOf, readReport, readReportNow, type Asked, type Kind, type Reports } from "./report-source";
import { wordsIn, type About, type ExcelContent, type PdfContent } from "./report-words";

const tablesOf: Record<Kind, readonly string[]> = { money: financeTables, flock: flockReportTables, sheep: sheepReportTables };

export type Source<Report> = {
  // What the report will say, read from the phone's own database and kept up to date. Undefined for
  // the moment the first reading takes. The money is null for anyone but the owner of the farm, and
  // an animal that is not there is null too.
  report: Report | null | undefined;
  // What it is about, and for whom it is read.
  about: string;
  // Reads it once more, with what the person may see by now: null where that is nothing.
  readNow: () => Promise<Report | null>;
};

// The report of a screen. `which` is the month or the year, or the animal: null where there is none.
export function useReportOf<Of extends Kind>(of: Of, which: string | null, today: string): Source<Reports[Of]> {
  const database = useDatabase();
  const { user } = useAuth();
  const { farm } = useFarm();
  const asked: Asked<Of> | null = user && farm && which !== null ? { person: user.id, farm, of, which, today } : null;
  const about = asked ? aboutOf(asked) : "nothing";
  const { data: report } = useLocalQuery(tablesOf[of], (local) => (asked ? readReport(local, asked) : Promise.resolve(null)), about);

  return { report, about, readNow: async () => (asked ? readReportNow(database, asked, dayOf(new Date())) : null) };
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
  // What the file is about: the farm, whoever reads it there, the month or the animal, its reader, the language.
  about: string;
  // What the report said when the file was made, and so does the file.
  said: Report | null;
  // The file that is being made, and the press that it is made for.
  making: FileKind | null;
  press: object | null;
  failed: boolean;
  file: MadeFile | null;
  // What there is to know of the file that is ready.
  note: string | null;
  // There was one, and the farm says something else by now.
  isOutdated: boolean;
};

// The file of a screen: whether it is being made, and the one that is ready.
// `of` names what is on the screen, and for whom. A file stands for as long as the screen shows what
// it was made of. About something else, in another language, or once the report is gone or says
// something else, as this phone or another one has noted something since, it is let go: for good,
// also when the same comes back, and also when it is ready only then.
export function useReportFile<Report>(of: string, report: Report | null | undefined) {
  const { i18n } = useTranslation();
  const about = `${of} ${i18n.language}`;
  const nothing: Making<Report> = { about, said: null, making: null, press: null, failed: false, file: null, note: null, isOutdated: false };
  const [last, setLast] = useState(nothing);
  const saysTheSame = useMemo(() => report != null && last.said !== null && isSameReport(last.said, report), [last.said, report]);
  const isHeld = last.making !== null || last.file !== null;
  const isAbout = last.about === about;
  const now = isAbout && (!isHeld || saysTheSame) ? last : { ...nothing, isOutdated: isAbout };
  if (now !== last) {
    setLast(now);
  }

  // `stands` is asked once all of it is put together, right before the file is made: a browser hands it over at once.
  const make = async (kind: FileKind, content: () => FileContent | Promise<FileContent>, stands: () => Promise<boolean> = () => Promise.resolve(true)) => {
    const press = {};
    const ends = (end: Partial<Making<Report>>) => setLast((latest) => (latest.press === press ? { ...nothing, said: report ?? null, ...end } : latest));
    setLast({ ...nothing, said: report ?? null, making: kind, press });
    // The button shows that it is busy first: a long report takes the phone a moment, in which it draws nothing.
    await new Promise((resolve) => setTimeout(resolve, 50));
    try {
      const made = await content();
      ends((await stands()) ? { file: await makeFile(made), note: made.note ?? null } : { isOutdated: true });
    } catch {
      ends({ failed: true });
    }
  };
  const letGo = () => setLast({ ...nothing, isOutdated: true });

  // Of a report that is not there, or that is being read, nothing is ready, and there is nothing to make again.
  return { ...now, file: report == null ? null : now.file, isOutdated: report != null && now.isOutdated, make, letGo };
}

// The same, with what is asked before a file leaves the app: whether it is the one on the screen,
// and whether the farm still says the same to this person. Where it does not, the file is let go.
export function useReport<Report>({ report, about, readNow }: Source<Report>, reader = "") {
  const { make, letGo, ...shown } = useReportFile(`${about} ${reader}`, report);
  // What is on the screen by now, for a press that was made on what was there before.
  const latest = useRef({ shown, letGo });
  useEffect(() => {
    latest.current = { shown, letGo };
  });
  const isStill = async (said: Report | null | undefined): Promise<boolean> => {
    const now = await readNow();
    return said != null && now !== null && isSameReport(said, now);
  };

  return {
    ...shown,
    make: (kind: FileKind, content: () => FileContent | Promise<FileContent>) => make(kind, content, () => isStill(report)),
    stands: async (file: MadeFile): Promise<boolean> => {
      const isShown = () => latest.current.shown.file === file;
      if (isShown() && (await isStill(latest.current.shown.said)) && isShown()) {
        return true;
      }
      if (isShown()) {
        latest.current.letGo();
      }
      return false;
    },
  };
}
