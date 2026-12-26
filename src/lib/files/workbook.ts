// An Excel file made on the phone: sheets with their texts, their numbers and
// their days. Such a file is a zip archive of a few XML texts, so it is written
// here in full, without a library: the archive holds them as they are, and
// every program that opens an .xlsx file reads that. Arithmetic and texts only:
// the tests run this file in Node, and it takes values from files named by their
// path with the ".ts" at the end.
import { daysBetween } from "../calendar-date.ts";
import { paperColors } from "./paper-colors.ts";
import { withoutControls } from "./texts.ts";

// What a cell holds. A day and an amount stay what they are, to sort and to add
// up: only the way they are shown is chosen here.
export type Cell =
  | null
  | string
  | number
  // In the server's words ("2026-12-14").
  | { day: string }
  // Whole francs. The heading of the column names the currency.
  | { money: number }
  // Kilograms, to a tenth.
  | { weight: number }
  // The total of a column of the table, under it. When someone hides rows with
  // the filter, the program counts what is left.
  | { sum: number };

export type SheetRow = {
  cells: readonly Cell[];
  // title: the name of the report. heading: the names of the columns, or a line over a group. strong: a total.
  look?: "title" | "heading" | "strong";
};

export type Sheet = {
  // At most 31 letters, without [ ] : * ? / \
  name: string;
  rows: readonly SheetRow[];
  // How wide each column is, in letters.
  widths: readonly number[];
  // The place of the row with the names of the columns, for a sheet that is one
  // long table, and how many rows it has. The names stay in view and are
  // printed on every page, and each one opens a filter.
  table?: { heading: number; rows: number };
};

// --- The XML texts -------------------------------------------------------------------

const xml = (text: string) => withoutControls(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const xmlFile = (content: string) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${content}`;

const spreadsheet = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const relationships = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const packages = "http://schemas.openxmlformats.org/package/2006";
const contents = "application/vnd.openxmlformats-officedocument.spreadsheetml";

// The name of a column: A, B, ... Z, AA.
export function columnName(index: number): string {
  let name = "";
  for (let left = index + 1; left > 0; left = Math.floor((left - 1) / 26)) {
    name = String.fromCharCode(65 + ((left - 1) % 26)) + name;
  }
  return name;
}

type Look = NonNullable<SheetRow["look"]> | "plain";
type Shown = "text" | "name" | "day" | "money" | "weight" | "number";

const looks: readonly Look[] = ["plain", "title", "heading", "strong"];
// `name` is the name of a column of numbers, which stands over them.
const shown: readonly Shown[] = ["text", "name", "day", "money", "weight", "number"];
// The formats of the file, by their number. A day reads the same in every
// language: day, month, year, as it is typed in the app.
const formats: Record<Shown, number> = { text: 0, name: 0, day: 164, money: 3, weight: 165, number: 0 };
// Numbers stand at the end of their column, a little away from the next one.
const atEnd = ' horizontal="right" indent="1"';
const sides: Record<Shown, string> = { text: "", name: atEnd, day: ' horizontal="left"', money: atEnd, weight: atEnd, number: atEnd };
const colorOf = (color: string) => `<color rgb="FF${color.slice(1)}"/>`;
const styleOf = (look: Look, as: Shown) => looks.indexOf(look) * shown.length + shown.indexOf(as);

const styles = xmlFile(
  `<styleSheet xmlns="${spreadsheet}">` +
    '<numFmts count="2"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="0.0"/></numFmts>' +
    '<fonts count="3"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font>' +
    '<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>' +
    `<font><b/><sz val="16"/>${colorOf(paperColors.primary)}<name val="Calibri"/><family val="2"/></font></fonts>` +
    // The first two are the ones every file has to begin with.
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
    `<fill><patternFill patternType="solid"><fgColor rgb="FF${paperColors.primarySoft.slice(1)}"/><bgColor indexed="64"/></patternFill></fill></fills>` +
    '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>' +
    `<border><left/><right/><top style="thin">${colorOf(paperColors.lineStrong)}</top><bottom/><diagonal/></border></borders>` +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="${looks.length * shown.length}">` +
    looks
      .flatMap((look) =>
        shown.map((as) => {
          const font = look === "title" ? 2 : look === "plain" ? 0 : 1;
          const fill = look === "heading" ? 2 : 0;
          const border = look === "strong" ? 1 : 0;
          // Long texts go on to a second line in their cell, except a title, which runs over the empty cells beside it.
          const wrap = look === "title" ? "" : ' wrapText="1"';
          return (
            `<xf numFmtId="${formats[as]}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" ` +
            `applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"${sides[as]}${wrap}/></xf>`
          );
        }),
      )
      .join("") +
    '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
);

// The days of a workbook are counted from this one.
const dayZero = "1899-12-30";

// Every text of the workbook once: the cells say which one they show. Written
// this way the previews of a phone show them too, which a text in its cell does
// not always do.
class SharedTexts {
  readonly places = new Map<string, number>();
  used = 0;

  placeOf(text: string): number {
    this.used += 1;
    const known = this.places.get(text);
    if (known !== undefined) {
      return known;
    }
    this.places.set(text, this.places.size);
    return this.places.size - 1;
  }
}

const isNumber = (cell: Cell) => typeof cell === "number" || (cell !== null && typeof cell === "object" && !("day" in cell));

function sheetXml(sheet: Sheet, texts: SharedTexts): string {
  const { rows, widths, table } = sheet;
  const widest = Math.max(widths.length, ...rows.map((row) => row.cells.length));
  const ofNumbers = new Set(rows.flatMap((row) => row.cells.flatMap((cell, column) => (isNumber(cell) ? [column] : []))));

  const cellXml = (cell: Cell, column: number, row: number, look: Look): string => {
    const place = `${columnName(column)}${row}`;
    const number = (value: number, as: Shown) => (Number.isFinite(value) ? `<c r="${place}" s="${styleOf(look, as)}"><v>${value}</v></c>` : "");
    const text = (value: string) =>
      `<c r="${place}" s="${styleOf(look, look === "heading" && ofNumbers.has(column) ? "name" : "text")}" t="s"><v>${texts.placeOf(value)}</v></c>`;
    if (cell === null || cell === "") {
      // A row of names or of totals has its colour and its line on every column.
      return look === "heading" || look === "strong" ? `<c r="${place}" s="${styleOf(look, "text")}"/>` : "";
    }
    if (typeof cell === "string") {
      return text(cell);
    }
    if (typeof cell === "number") {
      return number(cell, "number");
    }
    if ("day" in cell) {
      const days = daysBetween(dayZero, cell.day);
      return days === null ? text(cell.day) : number(days, "day");
    }
    if ("money" in cell) {
      return number(cell.money, "money");
    }
    if ("weight" in cell) {
      return number(cell.weight, "weight");
    }
    if (!table || table.rows === 0) {
      return number(cell.sum, "money");
    }
    // 109 is the sum of the rows that are not hidden.
    const range = `${columnName(column)}${table.heading + 2}:${columnName(column)}${table.heading + 1 + table.rows}`;
    return `<c r="${place}" s="${styleOf(look, "money")}"><f>SUBTOTAL(109,${range})</f><v>${cell.sum}</v></c>`;
  };

  const lines = rows.map(
    (row, index) => `<row r="${index + 1}">${row.cells.map((cell, column) => cellXml(cell, column, index + 1, row.look ?? "plain")).join("")}</row>`,
  );
  const last = `${columnName(Math.max(widest - 1, 0))}${Math.max(rows.length, 1)}`;
  const namesAt = table ? table.heading + 1 : null;
  const view =
    namesAt === null
      ? '<sheetView workbookViewId="0"/>'
      : `<sheetView workbookViewId="0"><pane ySplit="${namesAt}" topLeftCell="A${namesAt + 1}" activePane="bottomLeft" state="frozen"/>` +
        `<selection pane="bottomLeft" activeCell="A${namesAt + 1}" sqref="A${namesAt + 1}"/></sheetView>`;
  return xmlFile(
    `<worksheet xmlns="${spreadsheet}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${last}"/>` +
      `<sheetViews>${view}</sheetViews><sheetFormatPr defaultRowHeight="15"/>` +
      `<cols>${widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join("")}</cols>` +
      `<sheetData>${lines.join("")}</sheetData>` +
      (table && table.rows > 0 ? `<autoFilter ref="${filterOf(sheet, table, false)}"/>` : "") +
      '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>' +
      // On A4, as wide as the page and as many pages long as it takes.
      '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>' +
      "<headerFooter><oddFooter>&amp;R&amp;P / &amp;N</oddFooter></headerFooter></worksheet>",
  );
}

// The rows a filter works on: the names of the columns and all of the table, without its total.
function filterOf(sheet: Sheet, table: NonNullable<Sheet["table"]>, fixed: boolean): string {
  const sign = fixed ? "$" : "";
  const last = columnName(sheet.rows[table.heading].cells.length - 1);
  return `${sign}A${sign}${table.heading + 1}:${sign}${last}${sign}${table.heading + 1 + table.rows}`;
}

// --- The archive ---------------------------------------------------------------------

const crcSteps = Uint32Array.from({ length: 256 }, (_, byte) => {
  let value = byte;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  }
  return value;
});

// The sum an archive keeps of each file, to tell whether it arrived whole.
export function crc32(bytes: Uint8Array): number {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value = crcSteps[(value ^ byte) & 0xff] ^ (value >>> 8);
  }
  return (value ^ 0xffffffff) >>> 0;
}

// The files in one zip archive, held as they are.
function zipOf(files: readonly { name: string; content: string }[], at: Date): Uint8Array {
  const encoder = new TextEncoder();
  const entries = files.map((file) => {
    const bytes = encoder.encode(file.content);
    return { name: encoder.encode(file.name), bytes, crc: crc32(bytes) };
  });
  const nameSizes = entries.reduce((sum, entry) => sum + entry.name.length, 0);
  const contentSizes = entries.reduce((sum, entry) => sum + entry.bytes.length, 0);
  const archive = new Uint8Array(contentSizes + nameSizes * 2 + entries.length * (30 + 46) + 22);
  const view = new DataView(archive.buffer);
  let place = 0;
  const short = (value: number) => {
    view.setUint16(place, value, true);
    place += 2;
  };
  const long = (value: number) => {
    view.setUint32(place, value, true);
    place += 4;
  };
  const put = (bytes: Uint8Array) => {
    archive.set(bytes, place);
    place += bytes.length;
  };
  // A moment as archives write it: to two seconds, and none before 1980.
  const time = (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1);
  const date = (Math.max(at.getFullYear() - 1980, 0) << 9) | ((at.getMonth() + 1) << 5) | at.getDate();
  // What both writings of an entry say of it: how to read it, when, its sum, its size twice (nothing is packed), and its name.
  const describe = (entry: (typeof entries)[number]) => {
    short(20);
    short(0);
    short(0);
    short(time);
    short(date);
    long(entry.crc);
    long(entry.bytes.length);
    long(entry.bytes.length);
    short(entry.name.length);
    short(0);
  };

  const starts = entries.map((entry) => {
    const start = place;
    long(0x04034b50);
    describe(entry);
    put(entry.name);
    put(entry.bytes);
    return start;
  });
  const listAt = place;
  entries.forEach((entry, index) => {
    long(0x02014b50);
    short(20);
    describe(entry);
    short(0);
    short(0);
    short(0);
    long(0);
    long(starts[index]);
    put(entry.name);
  });
  const listSize = place - listAt;
  long(0x06054b50);
  short(0);
  short(0);
  short(entries.length);
  short(entries.length);
  long(listSize);
  long(listAt);
  short(0);
  return archive;
}

// --- The workbook ----------------------------------------------------------------------

export type Workbook = {
  // What the program that opens it shows as its title.
  title: string;
  sheets: readonly Sheet[];
  // The moment it was made.
  at: Date;
};

// The bytes of the .xlsx file.
export function workbookOf({ title, sheets, at }: Workbook): Uint8Array {
  const texts = new SharedTexts();
  const pages = sheets.map((sheet, index) => ({ name: `xl/worksheets/sheet${index + 1}.xml`, content: sheetXml(sheet, texts) }));
  const names = sheets.flatMap((sheet, index) => {
    const { table } = sheet;
    if (!table) {
      return [];
    }
    const quoted = `'${xml(sheet.name.replaceAll("'", "''"))}'`;
    const row = table.heading + 1;
    return [
      ...(table.rows > 0
        ? [`<definedName name="_xlnm._FilterDatabase" localSheetId="${index}" hidden="1">${quoted}!${filterOf(sheet, table, true)}</definedName>`]
        : []),
      `<definedName name="_xlnm.Print_Titles" localSheetId="${index}">${quoted}!$${row}:$${row}</definedName>`,
    ];
  });

  return zipOf(
    [
      {
        name: "[Content_Types].xml",
        content: xmlFile(
          `<Types xmlns="${packages}/content-types">` +
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
            '<Default Extension="xml" ContentType="application/xml"/>' +
            `<Override PartName="/xl/workbook.xml" ContentType="${contents}.sheet.main+xml"/>` +
            pages.map((page) => `<Override PartName="/${page.name}" ContentType="${contents}.worksheet+xml"/>`).join("") +
            `<Override PartName="/xl/styles.xml" ContentType="${contents}.styles+xml"/>` +
            `<Override PartName="/xl/sharedStrings.xml" ContentType="${contents}.sharedStrings+xml"/>` +
            '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>',
        ),
      },
      {
        name: "_rels/.rels",
        content: xmlFile(
          `<Relationships xmlns="${packages}/relationships">` +
            `<Relationship Id="rId1" Type="${relationships}/officeDocument" Target="xl/workbook.xml"/>` +
            `<Relationship Id="rId2" Type="${packages}/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
        ),
      },
      {
        name: "docProps/core.xml",
        content: xmlFile(
          `<cp:coreProperties xmlns:cp="${packages}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" ` +
            'xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
            `<dc:title>${xml(title)}</dc:title><dc:creator>Farm Management</dc:creator>` +
            `<dcterms:created xsi:type="dcterms:W3CDTF">${at.toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`,
        ),
      },
      {
        name: "xl/workbook.xml",
        content: xmlFile(
          `<workbook xmlns="${spreadsheet}" xmlns:r="${relationships}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>` +
            sheets.map((sheet, index) => `<sheet name="${xml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join("") +
            `</sheets>${names.length > 0 ? `<definedNames>${names.join("")}</definedNames>` : ""}</workbook>`,
        ),
      },
      {
        name: "xl/_rels/workbook.xml.rels",
        content: xmlFile(
          `<Relationships xmlns="${packages}/relationships">` +
            sheets
              .map((_, index) => `<Relationship Id="rId${index + 1}" Type="${relationships}/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`)
              .join("") +
            `<Relationship Id="rId${sheets.length + 1}" Type="${relationships}/styles" Target="styles.xml"/>` +
            `<Relationship Id="rId${sheets.length + 2}" Type="${relationships}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
        ),
      },
      ...pages,
      { name: "xl/styles.xml", content: styles },
      {
        name: "xl/sharedStrings.xml",
        content: xmlFile(
          `<sst xmlns="${spreadsheet}" count="${texts.used}" uniqueCount="${texts.places.size}">` +
            [...texts.places.keys()].map((text) => `<si><t xml:space="preserve">${xml(text)}</t></si>`).join("") +
            "</sst>",
        ),
      },
    ],
    at,
  );
}
