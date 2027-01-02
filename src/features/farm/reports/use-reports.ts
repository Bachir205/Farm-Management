import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useAuth } from "@/features/auth/auth-context";
import { useFarm } from "@/features/farm/farm-context";
import { dayOf } from "@/lib/calendar-date";
import { useDatabase } from "@/lib/db/database-context";
import { useLocalQuery } from "@/lib/db/use-local-query";
import { goesOutByItself, makeFile, type FileContent, type FileKind, type MadeFile } from "@/lib/files/made-files";
import { workbookOf } from "@/lib/files/workbook";
import { useIsInView } from "@/lib/navigation";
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
// also when the same comes back, and also when it is ready only then. So is the press that it was
// being made for: `press` is the one that the screen waits for, and each press is another one.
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

  // `stands` is asked of this very press once all of it is put together, and by the file itself in the
  // last moment (see makeFile): a browser hands it over at once.
  const make = async (
    kind: FileKind,
    content: () => FileContent | Promise<FileContent>,
    stands: (press: object) => Promise<boolean> = () => Promise.resolve(true),
  ) => {
    const press = {};
    const isWanted = () => stands(press);
    const ends = (end: Partial<Making<Report>>) => setLast((latest) => (latest.press === press ? { ...nothing, said: report ?? null, ...end } : latest));
    setLast({ ...nothing, said: report ?? null, making: kind, press });
    // The button shows that it is busy first: a long report takes the phone a moment, in which it draws nothing.
    await new Promise((resolve) => setTimeout(resolve, 50));
    try {
      const made = await content();
      const file = (await isWanted()) ? await makeFile(made, isWanted) : "stale";
      ends(file === "stale" ? { isOutdated: true } : { file, note: made.note ?? null });
    } catch {
      ends({ failed: true });
    }
  };
  const letGo = (isChanged: boolean) => setLast({ ...nothing, isOutdated: isChanged });

  // Of a report that is not there, or that is being read, nothing is ready, and there is nothing to make again.
  return { ...now, file: report == null ? null : now.file, isOutdated: report != null && now.isOutdated, make, letGo };
}

// The same, with what is asked before a file leaves the app: whether it is the one that the screen
// waits for, or has there, and whether the farm still says the same to this person. Somebody can choose
// another reader, go back and forth, ask anew or leave the screen while a file is made, and while the
// farm is read once more: so the screen is asked before that, and after it again.
export function useReport<Report>({ report, about, readNow }: Source<Report>, reader = "") {
  const { make, letGo, ...shown } = useReportFile(`${about} ${reader}`, report);
  const { press, file, said } = shown;
  const isInView = useIsInView();
  // What is on the screen by now, for what was asked for on what was there before: written down as it is
  // drawn, and not a moment later. Nothing once the screen is gone.
  const latest = useRef<{ press: object | null; file: MadeFile | null; said: Report | null; letGo: (isChanged: boolean) => void } | null>(null);
  useLayoutEffect(() => {
    latest.current = { press, file, said, letGo };
  });
  useLayoutEffect(
    () => () => {
      latest.current = null;
    },
    [],
  );
  const isStill = async (isOnScreen: () => boolean, was: Report | null | undefined): Promise<boolean> => {
    if (was == null || !isOnScreen()) {
      return false;
    }
    const now = await readNow();
    return now !== null && isSameReport(was, now) && isOnScreen();
  };

  return {
    ...shown,
    make: (kind: FileKind, content: () => FileContent | Promise<FileContent>) =>
      make(kind, content, async (asked) => {
        const isAsked = () => latest.current?.press === asked;
        // What goes out by itself would open over the screen that is in front by then. It is not made for
        // that one, and whoever comes back here asks for it again: the farm has not changed.
        const isHidden = () => goesOutByItself && !isInView();
        const stands = await isStill(() => isAsked() && !isHidden(), report);
        if (isAsked() && isHidden()) {
          latest.current?.letGo(false);
        }
        return stands;
      }),
    stands: async (ready: MadeFile): Promise<boolean> => {
      const isShown = () => latest.current?.file === ready;
      const stands = await isStill(isShown, latest.current?.said);
      if (!stands && isShown()) {
        latest.current?.letGo(true);
      }
      return stands;
    },
  };
}
