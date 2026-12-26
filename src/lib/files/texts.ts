// The texts that go into a file, and the names of files. Texts only: the tests
// run this file in Node.

// Without the control characters that no page and no workbook can hold: a text
// that someone pasted into the app may have one, and the file would not open.
export function withoutControls(text: string): string {
  let kept = "";
  for (const letter of text) {
    const code = letter.codePointAt(0) ?? 0;
    if (code >= 32 || code === 9 || code === 10 || code === 13) {
      kept += letter;
    }
  }
  return kept;
}

// The longest part of a file name. A name that is cut stays clear: the farm, what the file is, and its period each keep their beginning.
const longestPart = 40;

// The name of a file from what it is about: "Baobab Farm - Money report -
// December 2026.pdf". Letters with their accents and digits stay. A sign that a
// phone, a computer or an address reads as something else becomes a space.
export function fileNameOf(parts: readonly string[], extension: string): string {
  const said = parts
    .map((part) =>
      withoutControls(part)
        .replace(/[\s"#%&*/:<>?\\|{}[\]^`~]+/g, " ")
        .trim(),
    )
    .map((part) => Array.from(part).slice(0, longestPart).join("").trim())
    .filter((part) => part !== "")
    // A name that begins with a dot is a hidden file, and one that ends with a dot loses it on Windows.
    .join(" - ")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  return `${said === "" ? "file" : said}.${extension}`;
}
