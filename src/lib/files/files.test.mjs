// Checks the files that the app makes to be given away: that a workbook is read
// back as it was written, that nothing a person typed can break one or become a
// part of a page, and the names they get. Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createRequire } from "node:module";
import { crc32 as crcOfNode } from "node:zlib";

import { Html, html, pageOf, tableOf } from "./page.ts";
import { paperColors } from "./paper-colors.ts";
import { assertWellFormed, filesIn, sheetsIn, tablesOf, wordsOf } from "./testing/read-files.mjs";
import { fileNameOf, withoutControls } from "./texts.ts";
import { columnName, crc32, workbookOf } from "./workbook.ts";

const at = new Date(2026, 11, 26, 16, 47, 10);
const book = (...sheets) => workbookOf({ title: "Money", sheets, at });
const sheet = (rows, more = {}) => ({ name: "One", widths: [20, 20], rows, ...more });

describe("a workbook", () => {
  test("is read back as it was written: texts, numbers, days, amounts and weights", () => {
    const [first, second] = sheetsIn(
      book(
        sheet([
          { cells: ["Money report"], look: "title" },
          { cells: [] },
          { cells: ["Income", { money: 83000 }] },
          { cells: ["Result", { money: -141500 }], look: "strong" },
        ]),
        sheet([{ cells: ["Awa", 34, { weight: 54.5 }, { day: "2024-01-01" }, null, "last"] }], { name: "Two" }),
      ),
    );
    assert.equal(first.name, "One");
    assert.deepEqual(first.rows, [["Money report"], [], ["Income", 83000], ["Result", -141500]]);
    // 45292 is the first day of 2024 in every program that opens such a file.
    assert.deepEqual(second.rows, [["Awa", 34, 54.5, 45292, null, "last"]]);
    assert.equal(second.name, "Two");
  });

  test("a day is a day there too, and what is not one stays a text", () => {
    const [{ rows }] = sheetsIn(book(sheet([{ cells: [{ day: "1900-03-01" }, { day: "2026-12-26" }, { day: "unknown" }, { day: "2026-13-45x" }] }])));
    assert.deepEqual(rows, [[61, 46382, "unknown", "2026-13-45x"]]);
  });

  test("holds whatever someone typed, as it was typed", () => {
    const typed = ['<b> & "Awa" \'s', "=1+1", "deux\nlignes", " spaces ", "Ndèye 🐑 حليب", "&amp;", "]]>", "0231", "+221 77"];
    const [{ rows, name }] = sheetsIn(book(sheet([{ cells: typed }], { name: "Moutons & Cie" })));
    assert.deepEqual(rows, [typed]);
    assert.equal(name, "Moutons & Cie");
  });

  test("leaves out the signs that such a file cannot hold", () => {
    const [{ rows }] = sheetsIn(book(sheet([{ cells: ["a\u0000b\u0007c\u001fd\te", "\u0008"] }])));
    assert.deepEqual(rows, [["abcd\te", ""]]);
    assert.equal(withoutControls("un\u000bdeux"), "undeux");
  });

  test("a number that is none is left out, and does not break the file", () => {
    const [{ rows }] = sheetsIn(book(sheet([{ cells: ["a", Number.NaN, { money: Infinity }, "b"] }])));
    assert.deepEqual(rows, [["a", null, null, "b"]]);
  });

  test("a long table keeps its names in view, filters its rows, and sums what is shown", () => {
    const rows = [
      { cells: ["Day", "Income", "Expenses"], look: "heading" },
      { cells: [{ day: "2026-12-01" }, null, { money: 35000 }] },
      { cells: [{ day: "2026-12-12" }, { money: 80000 }, null] },
      { cells: ["Total", { sum: 80000 }, { sum: 35000 }], look: "strong" },
    ];
    const bytes = book(sheet(rows, { name: "L'argent", table: { heading: 0, rows: 2 } }));
    const [read] = sheetsIn(bytes);
    assert.equal(read.frozenRows, 1);
    // The total is not one of the rows that are sorted.
    assert.equal(read.filter, "A1:C3");
    assert.deepEqual(read.formulas, { B4: "SUBTOTAL(109,B2:B3)", C4: "SUBTOTAL(109,C2:C3)" });
    assert.deepEqual(read.rows[3], ["Total", 80000, 35000], "a program that works nothing out shows the sums too");
    const names = filesIn(bytes)["xl/workbook.xml"];
    assert.match(names, /_xlnm\._FilterDatabase" localSheetId="0" hidden="1">'L''argent'!\$A\$1:\$C\$3</);
    assert.match(names, /_xlnm\.Print_Titles" localSheetId="0">'L''argent'!\$1:\$1</);
  });

  test("an empty table has its names, no filter and no sum to work out", () => {
    const [read] = sheetsIn(
      book(
        sheet(
          [
            { cells: ["Day", "Income"], look: "heading" },
            { cells: ["Total", { sum: 0 }], look: "strong" },
          ],
          { table: { heading: 0, rows: 0 } },
        ),
      ),
    );
    assert.deepEqual([read.filter, read.formulas, read.frozenRows], [null, {}, 1]);
    assert.deepEqual(read.rows, [
      ["Day", "Income"],
      ["Total", 0],
    ]);
  });

  test("a text that comes back is held once", () => {
    const bytes = book(sheet(Array.from({ length: 500 }, () => ({ cells: ["Vaccination", "Sheep pox"] }))));
    assert.match(filesIn(bytes)["xl/sharedStrings.xml"], /count="1000" uniqueCount="2"/);
    assert.equal(sheetsIn(bytes)[0].rows.length, 500);
  });

  test("says what it is: the kinds of its files, the ties between them, its title and its moment", () => {
    const files = filesIn(book(sheet([]), sheet([], { name: "Two" })));
    assert.deepEqual(Object.keys(files), [
      "[Content_Types].xml",
      "_rels/.rels",
      "docProps/core.xml",
      "xl/workbook.xml",
      "xl/_rels/workbook.xml.rels",
      "xl/worksheets/sheet1.xml",
      "xl/worksheets/sheet2.xml",
      "xl/styles.xml",
      "xl/sharedStrings.xml",
    ]);
    const parts = [...files["[Content_Types].xml"].matchAll(/PartName="\/([^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual(
      parts.filter((part) => !(part in files)),
      [],
    );
    const ties = new Map([...files["xl/_rels/workbook.xml.rels"].matchAll(/Id="(\w+)"[^>]*Target="([^"]+)"/g)].map((match) => [match[1], match[2]]));
    assert.deepEqual(
      [...files["xl/workbook.xml"].matchAll(/r:id="(\w+)"/g)].map((match) => ties.get(match[1])),
      ["worksheets/sheet1.xml", "worksheets/sheet2.xml"],
    );
    assert.match(files["docProps/core.xml"], /<dc:title>Money<\/dc:title>/);
    assert.match(files["docProps/core.xml"], new RegExp(at.toISOString().slice(0, 19)));
  });

  test("the styles that the cells ask for are all there", () => {
    const files = filesIn(
      book(sheet([{ cells: ["Day", "Kg"], look: "heading" }, { cells: [{ day: "2026-12-01" }, { weight: 3.4 }] }, { cells: ["Total", 5], look: "strong" }])),
    );
    const count = Number(/<cellXfs count="(\d+)"/.exec(files["xl/styles.xml"])[1]);
    assert.equal([.../<cellXfs[\s\S]*<\/cellXfs>/.exec(files["xl/styles.xml"])[0].matchAll(/<xf /g)].length, count);
    const asked = [...files["xl/worksheets/sheet1.xml"].matchAll(/ s="(\d+)"/g)].map((match) => Number(match[1]));
    assert.ok(asked.length > 0 && asked.every((style) => style < count));
  });

  test("columns are named as every program names them", () => {
    assert.deepEqual([0, 25, 26, 51, 52, 701, 702].map(columnName), ["A", "Z", "AA", "AZ", "BA", "ZZ", "AAA"]);
  });

  test("the sum of a file is the one that archives use", () => {
    const bytes = new TextEncoder().encode("123456789");
    assert.equal(crc32(bytes), 0xcbf43926);
    const long = Uint8Array.from({ length: 5000 }, (_, index) => (index * 7919) % 256);
    assert.equal(crc32(long), crcOfNode(long));
    assert.equal(crc32(new Uint8Array()), 0);
  });
});

describe("a page", () => {
  test("shows what a person typed as text, whatever its signs", () => {
    const name = `<img src=x onerror="alert(1)"> & 'Awa'`;
    const { source } = html`<p title="${name}">${name}</p>`;
    assert.equal(source.includes("<img"), false);
    assertWellFormed(source);
    assert.equal(wordsOf(source), name);
  });

  test("takes only its own pieces as they are, alone or in a list", () => {
    const piece = html`<b>${"a<b"}</b>`;
    assert.ok(piece instanceof Html);
    assert.equal(html`<p>${piece}${[piece, " and ", 3]}</p>`.source, "<p><b>a&lt;b</b><b>a&lt;b</b> and 3</p>");
    // An object that only looks like a piece is none.
    assert.equal(html`${[{ source: "<i>" }].map((one) => one.source)}`.source, "&lt;i&gt;");
  });

  test("leaves out what there is not, but not a zero", () => {
    assert.equal(html`[${null}${undefined}${false}${""}${0}]`.source, "[0]");
  });

  test("the names of a table stand over its cells, and a group or a total takes the room beside it", () => {
    const columns = [{ title: "Day", width: 20 }, { title: "What" }, { title: "Income", end: true }];
    const { source } = tableOf(columns, [
      { cells: ["December", "", "80"], look: "group" },
      { cells: ["Dec 1", "", "80"] },
      { cells: ["Total", "", ""], look: "total" },
    ]);
    assertWellFormed(source.replaceAll("<col />", "").replace(/<col style="[^"]*" \/>/g, ""));
    assert.deepEqual(tablesOf(source), [[["Day", "What", "Income"], ["December", "80"], ["Dec 1", "", "80"], ["Total"]]]);
    assert.deepEqual(
      [...source.matchAll(/colspan="(\d)"/g)].map((match) => match[1]),
      ["2", "3"],
    );
  });

  test("runs nothing and fetches nothing, and says its language", () => {
    const page = pageOf({ language: "fr", title: "Rapport </title><script>", body: html`<p>${"bonjour"}</p>`, hasMargins: true });
    assert.match(page, /^<!doctype html><html lang="fr">/);
    assert.match(page, /default-src 'none'; style-src 'unsafe-inline'; img-src data:/);
    assert.equal(/<script/i.test(page), false);
    assert.equal(/https?:|url\(|@import/.test(page), false);
    assert.match(page, /<title>Rapport &lt;\/title&gt;&lt;script&gt;<\/title>/);
    assertWellFormed(page.replace(/<style>[\s\S]*<\/style>/, ""));
  });

  test("has its margins only where the phone reads them from the page", () => {
    const marginOf = (hasMargins) => /@page \{ size: A4; margin: ([^;]*);/.exec(pageOf({ language: "en", title: "", body: html``, hasMargins }))[1];
    assert.equal(marginOf(true), "14mm 13mm 16mm");
    assert.equal(marginOf(false), "0");
  });
});

test("the colours on paper are those of the app", () => {
  const colors = createRequire(import.meta.url)("../theme/colors.json");
  assert.deepEqual(paperColors, {
    ink: colors.ink,
    muted: colors["ink-2"],
    line: colors.line,
    lineStrong: colors["line-strong"],
    primary: colors.primary,
    primarySoft: colors["primary-soft"],
    neutralSoft: colors["neutral-soft"],
    warn: colors.warn,
    warnSoft: colors["warn-soft"],
    danger: colors.danger,
    dangerSoft: colors["danger-soft"],
  });
});

describe("the name of a file", () => {
  test("says the farm, what it is and its period, with the letters of the language", () => {
    assert.equal(fileNameOf(["Ferme du Baobab", "Rapport financier", "Décembre 2026"], "pdf"), "Ferme du Baobab - Rapport financier - Décembre 2026.pdf");
  });

  test("has no sign that a phone or a computer reads as something else", () => {
    const name = fileNameOf(['A/B\\C:D*E?F"G<H>I|J', "#0231 · 100% [x] {y} ~ `z`", "a\u0000b\nc"], "xlsx");
    assert.equal(name, "A B C D E F G H I J - 0231 · 100 x y z - ab c.xlsx");
    assert.equal(/[\\/:*?"<>|#%\u0000-\u001f]/.test(name), false);
  });

  test("is not hidden, not empty and not endless", () => {
    assert.equal(fileNameOf(["..secret..", "  "], "pdf"), "secret.pdf");
    assert.equal(fileNameOf(["###", ""], "pdf"), "file.pdf");
    const long = fileNameOf(["🐑".repeat(90), "b".repeat(90)], "pdf");
    assert.equal(long, `${"🐑".repeat(40)} - ${"b".repeat(40)}.pdf`);
  });
});
