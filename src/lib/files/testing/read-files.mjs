// For the tests: what is in the files that the app makes, read back without the
// code that wrote them.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { crc32 } from "node:zlib";

const plain = (text) => text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&amp;", "&");

// The files in a workbook, by their name. The archive is read as a program
// reads it, from the list at its end, and every sum and every size is checked.
export function filesIn(workbook) {
  const bytes = Buffer.from(workbook.buffer, workbook.byteOffset, workbook.byteLength);
  const end = bytes.length - 22;
  assert.equal(bytes.readUInt32LE(end), 0x06054b50, "the archive ends with the place of its list");
  const count = bytes.readUInt16LE(end + 10);
  let place = bytes.readUInt32LE(end + 16);
  assert.equal(place + bytes.readUInt32LE(end + 12), end, "the list stands right before the end");
  const files = {};
  for (let index = 0; index < count; index += 1) {
    assert.equal(bytes.readUInt32LE(place), 0x02014b50);
    const said = { packed: bytes.readUInt16LE(place + 10), sum: bytes.readUInt32LE(place + 16), size: bytes.readUInt32LE(place + 24) };
    const nameSize = bytes.readUInt16LE(place + 28);
    const name = bytes.toString("utf8", place + 46, place + 46 + nameSize);
    const start = bytes.readUInt32LE(place + 42);
    assert.equal(bytes.readUInt32LE(start), 0x04034b50, `${name} is where the list says`);
    assert.equal(bytes.toString("utf8", start + 30, start + 30 + bytes.readUInt16LE(start + 26)), name);
    const from = start + 30 + nameSize;
    const content = bytes.subarray(from, from + said.size);
    assert.equal(said.packed, 0, `${name} is held as it is`);
    assert.equal(crc32(content), said.sum, `${name} arrived whole`);
    assert.equal(bytes.readUInt32LE(start + 14), said.sum);
    assert.equal(bytes.readUInt32LE(start + 18), said.size);
    files[name] = content.toString("utf8");
    place += 46 + nameSize;
  }
  return files;
}

// Whether every element that is opened is closed, in its order, and no sign stands where it cannot.
export function assertWellFormed(text, name = "the text") {
  const open = [];
  const body = text.replace(/^<\?xml[^>]*\?>\s*/, "").replace(/^<!doctype html>/i, "");
  for (const [whole, closes, element, attributes, empty] of body.matchAll(
    /<(\/?)([a-zA-Z][\w:.-]*)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>|<|&(?!(?:amp|lt|gt|quot|#39);)/g,
  )) {
    assert.ok(element, `${name} has a sign out of place: ${whole}`);
    if (closes) {
      assert.equal(open.pop(), element, `${name} closes its elements in order`);
      assert.equal(attributes, "");
    } else if (!empty) {
      open.push(element);
    }
  }
  assert.deepEqual(open, [], `${name} closes every element`);
}

const attributeOf = (element, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(element)?.[1];

// The sheets of a workbook: their names, their rows as the values of the cells
// (a text, a number, or null), the sum a cell works out, and what stays in view.
export function sheetsIn(workbook) {
  const files = filesIn(workbook);
  for (const [name, content] of Object.entries(files)) {
    assertWellFormed(content, name);
  }
  const texts = [...files["xl/sharedStrings.xml"].matchAll(/<si><t[^>]*>([\s\S]*?)<\/t><\/si>/g)].map((match) => plain(match[1]));
  return [...files["xl/workbook.xml"].matchAll(/<sheet ([^>]*)\/>/g)].map(([, sheet], index) => {
    const content = files[`xl/worksheets/sheet${index + 1}.xml`];
    const formulas = {};
    const rows = [...content.matchAll(/<row r="(\d+)">([\s\S]*?)<\/row>/g)].map(([, row, cells], rowIndex) => {
      assert.equal(Number(row), rowIndex + 1);
      const values = [];
      for (const [, head, inside] of cells.matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const at = attributeOf(` ${head}`, "r");
        const column = [...at.replace(/\d+/, "")].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
        assert.equal(at.replace(/[A-Z]+/, ""), row);
        while (values.length < column) {
          values.push(null);
        }
        const value = /<v>([^<]*)<\/v>/.exec(inside ?? "")?.[1];
        const formula = /<f>([^<]*)<\/f>/.exec(inside ?? "")?.[1];
        if (formula) {
          formulas[at] = formula;
        }
        values.push(value === undefined ? null : attributeOf(` ${head}`, "t") === "s" ? texts[Number(value)] : Number(value));
      }
      return values;
    });
    return {
      name: plain(attributeOf(` ${sheet}`, "name")),
      rows,
      formulas,
      filter: /<autoFilter ref="([^"]*)"/.exec(content)?.[1] ?? null,
      frozenRows: Number(/ySplit="(\d+)"[^>]* state="frozen"/.exec(content)?.[1] ?? 0),
    };
  });
}

// The words of a page as a person reads them, without its styles.
export const wordsOf = (page) =>
  plain(
    page
      .replace(/<style>[\s\S]*?<\/style>/, "")
      .replace(/<title>[\s\S]*?<\/title>/, "")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();

// The rows of the tables of a page: each one the words of its cells.
export const tablesOf = (page) =>
  [...page.matchAll(/<table>([\s\S]*?)<\/table>/g)].map(([, table]) =>
    [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(([, row]) => [...row.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map(([, cell]) => wordsOf(cell))),
  );
