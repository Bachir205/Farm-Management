// A page to print, written as HTML, which the phone turns into a PDF. What goes
// into a page with `html` is always text: a name such as "<b>" shows as it was
// typed, and nothing that a person entered can become a part of the page itself.
// Texts only: the tests run this file in Node.
import { paperColors } from "./paper-colors.ts";
import { withoutControls } from "./texts.ts";

// A piece of a page that is written already. Only `html` makes one.
export class Html {
  readonly source: string;

  constructor(source: string) {
    this.source = source;
  }
}

export type Content = Html | string | number | null | undefined | false | readonly Content[];

const signs: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escaped = (text: string) => withoutControls(text).replace(/[&<>"']/g, (sign) => signs[sign]);

function written(content: Content): string {
  if (content === null || content === undefined || content === false) {
    return "";
  }
  if (content instanceof Html) {
    return content.source;
  }
  return typeof content === "object" ? content.map(written).join("") : escaped(String(content));
}

// A piece of a page: html`<p>${name}</p>`.
export const html = (texts: TemplateStringsArray, ...contents: Content[]): Html =>
  new Html(texts.map((text, place) => `${text}${place < contents.length ? written(contents[place]) : ""}`).join(""));

export type PageColumn = {
  title: string;
  // Amounts and weights stand at the end of their column, one under the other.
  end?: boolean;
  // The part of the page it takes, in hundredths. The columns without one share the rest.
  width?: number;
};

export type PageRow = {
  cells: readonly Content[];
  // group: a line over the rows of a month. total: the last line.
  look?: "group" | "total";
};

// The cells of a row. The words that head a group or a total take the room of the empty cells after them.
function cellsOf({ cells, look }: PageRow, columns: readonly PageColumn[]): Html[] {
  const end = look ? cells.findIndex((cell, place) => place > 0 && cell !== "") : 1;
  const span = end === -1 ? cells.length : end;
  return cells.flatMap((cell, place) =>
    place > 0 && place < span ? [] : [html`<td class="${columns[place]?.end && "end"}" ${place === 0 && span > 1 && html` colspan="${span}"`}>${cell}</td>`],
  );
}

// A table. The names of its columns are printed again on every page it goes on to.
export const tableOf = (columns: readonly PageColumn[], rows: readonly PageRow[]): Html => html`
  <table>
    <colgroup>
      ${columns.map((column) => (column.width === undefined ? html`<col />` : html`<col style="width: ${column.width}%" />`))}
    </colgroup>
    <thead>
      <tr>
        ${columns.map((column) => html`<th class="${column.end ? "end" : ""}">${column.title}</th>`)}
      </tr>
    </thead>
    <tbody>
      ${rows.map(
        (row) =>
          html`<tr class="${row.look ?? ""}">
            ${cellsOf(row, columns)}
          </tr>`,
      )}
    </tbody>
  </table>
`;

// A part of the page, under its title.
export const sectionOf = (title: string, content: Content): Html =>
  html`<section>
    <h2>${title}</h2>
    ${content}
  </section>`;

// Key numbers side by side. The first one of a report about money is its result, and stands out.
export type Figure = { label: string; value: string; tone?: "ok" | "danger" };
export const figuresOf = (figures: readonly Figure[]): Html => html`
  <div class="figures">
    ${figures.map(
      (figure) =>
        html`<div class="figure ${figure.tone ?? ""}">
          <span>${figure.label}</span>
          <strong>${figure.value}</strong>
        </div>`,
    )}
  </div>
`;

// A few words in a frame, for what must not be missed.
export const noteOf = (tone: "warn" | "danger", content: Content): Html => html`<p class="note ${tone}">${content}</p>`;

export type Page = {
  // "fr" or "en": how the words of a long text are cut.
  language: string;
  title: string;
  body: Html;
  // Some phones take the margins of the page from the page itself, others are told them beside it.
  hasMargins: boolean;
};

// The margins of a sheet of paper, in millimetres.
export const pageMargins = { top: 14, side: 13, bottom: 16 };

const { ink, muted, line, lineStrong, primary, primarySoft, neutralSoft, warn, warnSoft, danger, dangerSoft } = paperColors;
// The phone cuts the last hair of the width: the boxes with numbers end just before it.
const styleOf = (hasMargins: boolean) => `
@page { size: A4; margin: ${hasMargins ? `${pageMargins.top}mm ${pageMargins.side}mm ${pageMargins.bottom}mm` : "0"};
  @bottom-right { content: counter(page) " / " counter(pages); font: 8pt sans-serif; color: ${muted}; } }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; -webkit-text-size-adjust: 100%; }
body { margin: 0; color: ${ink}; font: 9.5pt/1.4 -apple-system, Roboto, "Segoe UI", Arial, sans-serif; overflow-wrap: break-word; }
h1, h2, p, ul { margin: 0; }
header { display: flex; justify-content: space-between; align-items: flex-end; gap: 8mm; padding-bottom: 3mm; border-bottom: 1.5pt solid ${primary}; }
header .farm { color: ${primary}; font-size: 11pt; font-weight: 600; }
header h1 { font-size: 19pt; line-height: 1.2; font-weight: 700; }
header .period { font-size: 11.5pt; }
header .made { flex: 0 1 62mm; text-align: right; font-size: 8pt; color: ${muted}; }
section { margin-top: 6mm; }
h2 { font-size: 12.5pt; line-height: 1.3; font-weight: 700; margin-bottom: 2mm; break-after: avoid; }
table { width: 100%; table-layout: fixed; border-collapse: collapse; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th { background: ${primarySoft}; text-align: left; font-size: 8.5pt; font-weight: 600; padding: 1.4mm 1.8mm; vertical-align: bottom; }
td { padding: 1.3mm 1.8mm; border-bottom: 0.5pt solid ${line}; vertical-align: top; }
.end { text-align: right; font-variant-numeric: tabular-nums; }
td.end { white-space: nowrap; }
tr.group td { background: ${neutralSoft}; font-weight: 600; break-after: avoid; }
tr.total { break-before: avoid; }
tr.total td { border-top: 1pt solid ${lineStrong}; border-bottom: 0; font-weight: 700; }
.muted { color: ${muted}; }
.danger { color: ${danger}; }
.under { display: block; }
.below { margin-top: 4mm; }
.strong { font-weight: 600; }
.figures { display: flex; flex-wrap: wrap; gap: 3mm; padding-right: 0.75pt; break-inside: avoid; }
.figure { flex: 1 1 24mm; border: 0.75pt solid ${lineStrong}; border-radius: 2.5mm; padding: 2mm 3mm; }
.figure span { display: block; font-size: 8.5pt; color: ${muted}; }
.figure strong { display: block; font-size: 13pt; line-height: 1.3; white-space: nowrap; }
.figure.ok, .figure.danger { flex-grow: 1.4; }
.figure.ok { background: ${primarySoft}; border-color: ${primarySoft}; }
.figure.ok strong { color: ${primary}; }
.figure.danger { background: ${dangerSoft}; border-color: ${dangerSoft}; }
.figure.danger strong { color: ${danger}; }
.figure.ok span, .figure.danger span { color: ${ink}; }
.note { margin-top: 4mm; border-radius: 2mm; padding: 2mm 3mm; font-weight: 600; break-inside: avoid; }
.note.warn { background: ${warnSoft}; color: ${warn}; }
.note.danger { background: ${dangerSoft}; color: ${danger}; }
.beside { display: flex; gap: 8mm; }
.beside > * { flex: 1 1 0; min-width: 0; }
.bar { height: 1.2mm; margin-top: 0.8mm; border-radius: 1mm; background: ${neutralSoft}; }
.bar i { display: block; height: 100%; border-radius: 1mm; background: ${primary}; }
.bar.spent i { background: ${warn}; }
ul { padding-left: 5mm; }
li { margin-bottom: 1mm; break-inside: avoid; }
.who { display: flex; gap: 7mm; align-items: flex-start; margin-top: 5mm; }
.who img { width: 62mm; height: 62mm; object-fit: cover; border-radius: 3mm; }
.who .said { flex: 1 1 0; min-width: 0; }
.facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 1mm 5mm; margin: 0; }
.facts dt { color: ${muted}; }
.facts dd { margin: 0; font-weight: 600; }
svg { display: block; width: 100%; }
`;

// The whole page. It runs nothing and fetches nothing: all it shows is in it.
export const pageOf = ({ language, title, body, hasMargins }: Page): string =>
  `<!doctype html>${
    html`<html lang="${language}">
      <head>
        <meta charset="utf-8" />
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:" />
        <meta name="viewport" content="width=device-width" />
        <title>${title}</title>
        <style>
          ${new Html(styleOf(hasMargins))}
        </style>
      </head>
      <body>
        ${body}
      </body>
    </html>`.source
  }`;
