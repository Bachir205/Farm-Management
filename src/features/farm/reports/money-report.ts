// The money of a month or of a year on paper, and as a workbook. For the owner
// of the farm: who sees it is theirs to choose. The tests run this file in Node:
// values come from files named by their path with the ".ts" at the end.
import { dayOf } from "../../../lib/calendar-date.ts";
import { figuresOf, html, noteOf, sectionOf, tableOf, type Html, type PageRow } from "../../../lib/files/page.ts";
import type { Sheet, SheetRow } from "../../../lib/files/workbook.ts";
import { formatCalendarDay, formatMoney, formatMonthTitle, formatNearDay, formatSigned, formatSignedMoney } from "../../../lib/i18n/format.ts";
import { titleOf } from "../../sheep/sheep-words.ts";
import { byCategory, monthOf, owedInAll, totalsOf, type MoneyKind, type MoneyLine, type MonthTotals, type Sale } from "../finance/finance-records.ts";
import { categoryWordsIn, detailsOfLine, inOneLine, missingWordsIn, partsOfLine, periodTitle, scopeWordsIn } from "../finance/finance-words.ts";
import type { MoneyReport } from "./report-records.ts";
import {
  amountIn,
  headOf,
  headRows,
  madeWords,
  nameFor,
  periodWords,
  refusedNote,
  type About,
  type ExcelContent,
  type PdfContent,
  type Words,
} from "./report-words.ts";

// Whether there is anything to say: an amount, a debt, or something to complete.
export const hasMoney = ({ lines, debts, missing }: MoneyReport) => lines.length > 0 || debts.length > 0 || missing.length > 0;

const salesOf = (report: MoneyReport) => report.debts.flatMap((debt) => debt.sales);
const namesOf = (about: About, period: string) => [about.words.t("money.title"), periodTitle(period, about.words.language)];
// Which days it is of, and that it is always of the whole farm, whatever species its owner was looking at.
const scopeOf = (about: About, period: string) => inOneLine([periodWords(about, period), scopeWordsIn(about.words.tFinance, "all")]);

// --- On paper ---------------------------------------------------------------------------

// One side of the money, category by category, the largest first.
function categories(lines: readonly MoneyLine[], kind: MoneyKind, { language, tFinance }: Words): Html {
  const sums = byCategory(lines, kind);
  const whole = sums.reduce((sum, one) => sum + one.amount, 0);
  return html`<div>
    <h2>${tFinance(kind === "income" ? "whereFrom" : "whereTo")}</h2>
    <table>
      <tbody>
        ${sums.map(
          ({ category, amount }) =>
            html`<tr>
              <td>
                ${categoryWordsIn(tFinance, kind, category)}
                <div class="bar ${kind === "income" ? "" : "spent"}"><i style="width: ${Math.round((amount / whole) * 100)}%"></i></div>
              </td>
              <td class="end strong">${formatMoney(amount, language)}</td>
            </tr>`,
        )}
      </tbody>
    </table>
  </div>`;
}

export function moneyPdf(report: MoneyReport, about: About): PdfContent {
  const { words } = about;
  const { language, t, tFinance } = words;
  const { lines, totals, months, debts, missing } = report;
  const today = dayOf(about.at);
  const body = html`
    ${headOf(about, t("money.title"), scopeOf(about, report.period), madeWords(about, report.unsettled))} ${refusedNote(report.unsettled, words)}
    <section>
      ${figuresOf([
        {
          // What came in less what went out. What buyers still owe is not in it, and stands below, on its own day.
          label: tFinance("cashFlow"),
          value: formatSignedMoney(totals.result, language),
          tone: totals.result > 0 ? "ok" : totals.result < 0 ? "danger" : undefined,
        },
        { label: tFinance("income"), value: formatMoney(totals.income, language) },
        { label: tFinance("expenses"), value: formatMoney(totals.expenses, language) },
      ])}
      ${missing.length > 0 && noteOf("warn", t("money.notWhole", { count: missing.length }))}
    </section>
    ${
      lines.length > 0 &&
      html`<section class="beside">
        ${totals.income > 0 && categories(lines, "income", words)} ${totals.expenses > 0 && categories(lines, "expense", words)}
      </section>`
    }
    ${months.length > 0 && sectionOf(tFinance("year.months"), monthByMonth(report, words))}
    ${missing.length > 0 && sectionOf(tFinance("missing.title"), toComplete(report, words, today))}
    ${
      debts.length > 0 &&
      sectionOf(
        t("money.debts", { date: formatCalendarDay(today, language) }),
        html`<p class="muted">${t("money.anyDate")}</p>
          ${stillOwed(report, words, today)}`,
      )
    }
    ${lines.length > 0 && sectionOf(`${tFinance("entries")} · ${periodTitle(report.period, language)}`, everyEntry(report, words))}
  `;
  return { name: nameFor(about, namesOf(about, report.period), "pdf"), title: namesOf(about, report.period).join(", "), body };
}

function monthByMonth({ months, totals }: MoneyReport, { language, t }: Words): Html {
  const inColumn = (amount: number) => amountIn(amount, language);
  const signed = (amount: number) => formatSigned(amount, language, 0);
  return tableOf(
    [
      { title: t("money.month") },
      { title: t("money.income"), end: true, width: 22 },
      { title: t("money.expenses"), end: true, width: 22 },
      { title: t("money.result"), end: true, width: 22 },
    ],
    [
      ...months.map(({ month, income, expenses, result }) => ({
        cells: [
          formatMonthTitle(month, language, false),
          inColumn(income),
          inColumn(expenses),
          html`<span class="${result < 0 && "danger"}">${signed(result)}</span>`,
        ],
      })),
      { cells: [t("page.total"), inColumn(totals.income), inColumn(totals.expenses), signed(totals.result)], look: "total" },
    ],
  );
}

// By when each is to be paid: only a day that was agreed on makes it due, or late.
function stillOwed(report: MoneyReport, { language, t, tFinance }: Words, today: string): Html {
  const inColumn = (amount: number) => amountIn(amount, language);
  const sales = salesOf(report);
  const dueOf = ({ due }: Sale) => {
    if (due === undefined) {
      return tFinance("owed.parts.undated");
    }
    const day = formatCalendarDay(due, language);
    return due > today ? day : html`<span class="${due < today && "danger"}">${day} · ${due < today ? t("money.late") : tFinance("owed.parts.today")}</span>`;
  };
  return tableOf(
    [
      { title: t("money.buyer") },
      { title: t("money.sheep") },
      { title: t("money.soldOn"), width: 13 },
      { title: t("money.due"), width: 17 },
      { title: t("money.price"), end: true, width: 14 },
      { title: t("money.received"), end: true, width: 14 },
      { title: t("money.owed"), end: true, width: 14 },
    ],
    [
      ...sales.map((sale) => ({
        cells: [
          sale.buyer?.trim() || tFinance("owed.unnamed"),
          titleOf(sale.sheep),
          formatCalendarDay(sale.day, language),
          dueOf(sale),
          inColumn(sale.price ?? 0),
          inColumn((sale.price ?? 0) - sale.owed),
          html`<strong>${inColumn(sale.owed)}</strong>`,
        ],
      })),
      { cells: [t("page.total"), "", "", "", "", "", inColumn(owedInAll(sales))], look: "total" },
    ],
  );
}

const toComplete = ({ missing }: MoneyReport, { language, tFinance }: Words, today: string): Html => html`
  <ul>
    ${missing.map((one) => {
      const { title, text } = missingWordsIn(tFinance, one, language, today);
      return html`<li><strong>${title}</strong> · ${text}</li>`;
    })}
  </ul>
`;

// Every line, the first day first. Those of a year stand under their month, with what it brought in and cost.
function everyEntry({ lines, months, totals }: MoneyReport, { language, t, tFinance }: Words): Html {
  const inColumn = (amount: number) => (amount === 0 ? "" : amountIn(amount, language));
  const rowOf = (line: MoneyLine): PageRow => ({
    cells: [
      // The month is said over them.
      formatNearDay(line.day, language, line.day),
      partsOfLine(tFinance, line).title,
      html`<span class="muted">${inOneLine(detailsOfLine(tFinance, line))}</span>`,
      inColumn(line.kind === "income" ? line.amount : 0),
      inColumn(line.kind === "expense" ? line.amount : 0),
    ],
  });
  const ofMonth = ({ month, income, expenses }: MonthTotals): PageRow[] => {
    const own = lines.filter((line) => monthOf(line.day) === month);
    return own.length === 0
      ? []
      : [{ cells: [formatMonthTitle(month, language, true), "", "", inColumn(income), inColumn(expenses)], look: "group" }, ...own.map(rowOf)];
  };
  return tableOf(
    [
      { title: t("page.day"), width: 11 },
      { title: t("page.what"), width: 27 },
      { title: t("page.details") },
      { title: t("money.income"), end: true, width: 16 },
      { title: t("money.expenses"), end: true, width: 16 },
    ],
    [
      ...(months.length === 0 ? lines.map(rowOf) : months.flatMap(ofMonth)),
      { cells: [t("page.total"), "", "", amountIn(totals.income, language), amountIn(totals.expenses, language)], look: "total" },
    ],
  );
}

// --- As a workbook -----------------------------------------------------------------------

export function moneyExcel(report: MoneyReport, about: About): ExcelContent {
  const { language, t, tFinance, tSpecies } = about.words;
  const { lines, totals, months, missing } = report;
  const sales = salesOf(report);
  const heading = (...cells: string[]): SheetRow => ({ cells, look: "heading" });
  const money = (amount: number) => ({ money: amount });

  const summary: Sheet = {
    name: t("page.summary"),
    widths: [38, 18, 18, 18],
    rows: [
      ...headRows(about, t("money.title"), scopeOf(about, report.period), report.unsettled),
      { cells: [tFinance("income"), money(totals.income)] },
      { cells: [tFinance("expenses"), money(totals.expenses)] },
      { cells: [tFinance("cashFlow"), money(totals.result)], look: "strong" },
      ...(missing.length > 0 ? [{ cells: [tFinance("missing.entry", { count: missing.length })] }] : []),
      ...(["income", "expense"] as const).flatMap((kind): SheetRow[] =>
        totalsOf(lines)[kind === "income" ? "income" : "expenses"] === 0
          ? []
          : [
              { cells: [] },
              heading(tFinance(kind === "income" ? "whereFrom" : "whereTo"), t("money.amount")),
              ...byCategory(lines, kind).map(({ category, amount }) => ({ cells: [categoryWordsIn(tFinance, kind, category), money(amount)] })),
            ],
      ),
      ...(months.length === 0
        ? []
        : [
            { cells: [] },
            heading(tFinance("year.months"), t("money.income"), t("money.expenses"), t("money.result")),
            ...months.map((month) => ({
              cells: [formatMonthTitle(month.month, language, false), money(month.income), money(month.expenses), money(month.result)],
            })),
          ]),
      // What is owed is of the day the workbook is made, and not of its period.
      ...(sales.length === 0
        ? []
        : [
            { cells: [] },
            heading(tFinance("asOf", { date: formatCalendarDay(dayOf(about.at), language) }), t("money.amount")),
            { cells: [tFinance("owed.title"), money(owedInAll(sales))] },
            { cells: [t("money.anyDate")] },
          ]),
    ],
  };
  const table = (name: string, widths: number[], names: string[], rows: SheetRow[], total: SheetRow | null): Sheet => ({
    name,
    widths,
    rows: [heading(...names), ...rows, ...(total && rows.length > 0 ? [total] : [])],
    table: { heading: 0, rows: rows.length },
  });

  return {
    name: nameFor(about, namesOf(about, report.period), "xlsx"),
    title: namesOf(about, report.period).join(", "),
    at: about.at,
    sheets: [
      summary,
      table(
        t("money.sheets.entries"),
        [12, 14, 26, 28, 22, 22, 36, 17, 17],
        [
          ...[t("page.day"), t("money.side"), t("money.category"), t("page.what"), t("money.about"), t("money.buyer"), t("page.notes")],
          ...[t("money.income"), t("money.expenses")],
        ],
        lines.map((line) => {
          const { title, category, buyer } = partsOfLine(tFinance, line);
          const whom = line.sheep ? titleOf(line.sheep) : line.species === null ? tFinance("entry.wholeFarm") : tSpecies(line.species);
          return {
            cells: [
              ...[{ day: line.day }, tFinance(line.kind === "income" ? "add.income" : "add.expense"), category, title, whom, buyer, line.notes],
              ...(line.kind === "income" ? [money(line.amount), null] : [null, money(line.amount)]),
            ],
          };
        }),
        { cells: [t("page.total"), null, null, null, null, null, null, { sum: totals.income }, { sum: totals.expenses }], look: "strong" },
      ),
      ...(sales.length === 0
        ? []
        : [
            table(
              t("money.sheets.debts", { date: formatCalendarDay(dayOf(about.at), language) }),
              [26, 26, 13, 24, 17, 17, 21],
              [t("money.buyer"), t("money.sheep"), t("money.soldOn"), t("money.due"), t("money.price"), t("money.received"), t("money.owed")],
              sales.map((sale) => ({
                cells: [
                  ...[sale.buyer?.trim() || tFinance("owed.unnamed"), titleOf(sale.sheep), { day: sale.day }],
                  sale.due === undefined ? tFinance("owed.parts.undated") : { day: sale.due },
                  ...[money(sale.price ?? 0), money((sale.price ?? 0) - sale.owed), money(sale.owed)],
                ],
              })),
              { cells: [t("page.total"), null, null, null, null, null, { sum: owedInAll(sales) }], look: "strong" },
            ),
          ]),
      ...(missing.length === 0
        ? []
        : [
            table(
              t("money.sheets.missing"),
              [30, 70],
              [t("page.what"), tFinance("missing.title")],
              missing.map((one) => {
                const { title, text } = missingWordsIn(tFinance, one, language, dayOf(about.at));
                return { cells: [title, text] };
              }),
              null,
            ),
          ]),
    ],
  };
}
