// What the reports have in common when they are written down: the language they
// are in, the farm they are about, the moment they were made, and how a day and
// an amount are said. The tests run this file in Node: values come from files
// named by their path with the ".ts" at the end.
import type { i18n, TFunction } from "i18next";

import { dayOf } from "../../../lib/calendar-date.ts";
import type { Workbook } from "../../../lib/files/workbook.ts";
import { fileNameOf } from "../../../lib/files/texts.ts";
import { html, type Html } from "../../../lib/files/page.ts";
import { formatCalendarDay, formatNumber, formatTime } from "../../../lib/i18n/format.ts";
import { periodTitle } from "../finance/finance-words.ts";

export type Words = {
  language: string;
  t: TFunction<"reports">;
  tFinance: TFunction<"finance">;
  tSheep: TFunction<"sheep">;
  tSpecies: TFunction<"species">;
};

export function wordsIn(i18n: i18n): Words {
  const language = i18n.language;
  return {
    language,
    t: i18n.getFixedT(language, "reports"),
    tFinance: i18n.getFixedT(language, "finance"),
    tSheep: i18n.getFixedT(language, "sheep"),
    tSpecies: i18n.getFixedT(language, "species"),
  };
}

// What a report says of itself, whatever it is about.
export type About = {
  farm: string;
  // The moment it is made, by the phone's clock.
  at: Date;
  // The last time this phone was in step with the farm, when that was on a day
  // before: what the other phones noted since is not in the report.
  heard: string | null;
  words: Words;
};

// A report that is ready to be written into a file: the page of a PDF, or the sheets of a workbook.
export type PdfContent = { name: string; title: string; body: Html };
export type ExcelContent = { name: string } & Workbook;

// The month or the year of a report, and that it is not over yet: "December 2026, so far".
export function periodWords({ at, words }: About, period: string): string {
  const title = periodTitle(period, words.language);
  return dayOf(at).startsWith(period) ? words.t("soFar", { period: title }) : title;
}

export const nameFor = ({ farm }: About, parts: readonly string[], extension: "pdf" | "xlsx") => fileNameOf([farm, ...parts], extension);

// When it was made and, when it matters, until when the other phones were heard.
export function madeWords({ at, heard, words: { language, t } }: About): string[] {
  const moment = (date: Date) => ({ date: formatCalendarDay(dayOf(date), language), time: formatTime(date.toISOString(), language) });
  return [t("page.made", moment(at)), ...(heard === null ? [] : [t("page.heard", moment(new Date(heard)))])];
}

// The head of the first page.
export const headOf = (about: About, title: string, period: string, made: readonly string[] = madeWords(about)): Html => html`
  <header>
    <div>
      <p class="farm">${about.farm}</p>
      <h1>${title}</h1>
      <p class="period">${period}</p>
    </div>
    <div class="made">${made.map((line) => html`<p>${line}</p>`)}</div>
  </header>
`;

// The first rows of a workbook say the same.
export const headRows = (about: About, title: string, period: string): Workbook["sheets"][number]["rows"] => [
  { cells: [title], look: "title" },
  { cells: [about.farm] },
  { cells: [period] },
  ...madeWords(about).map((line) => ({ cells: [line] })),
  { cells: [] },
];

// An amount in a table, whose column names the currency: "85,000".
export const amountIn = (amount: number, language: string) => formatNumber(amount, language, 0);
