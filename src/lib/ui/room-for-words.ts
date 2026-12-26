// How much room words need, before they are drawn. A phone does not say it: it
// breaks a word in two when its place is narrower than the word, where a browser
// would keep it whole. So the letters are counted, each with about its width in
// Inter SemiBold, the font of titles and buttons, and rather a little over than
// under. The regular weight is narrower.

// The width of letters, in parts of the size of the text.
const letterWidths: readonly [letters: string, width: number][] = [
  ["iîïjlI'’", 0.3],
  [".,:;!()tfr1", 0.42],
  ["aàâcçeéèêëkoôsvxyz", 0.61],
  ["0123456789#&+", 0.67],
  ["mwM", 0.93],
  ["W%@", 1.03],
  // The spaces inside an amount.
  ["\u00a0", 0.26],
  ["\u202f", 0.17],
];
const widthOfLowerCase = 0.63;
const widthOfCapital = 0.77;

function widthOf(letter: string): number {
  const known = letterWidths.find(([letters]) => letters.includes(letter));
  if (known) {
    return known[1];
  }
  return letter === letter.toLowerCase() ? widthOfLowerCase : widthOfCapital;
}

const widthOfAll = (text: string) => [...text].reduce((sum, letter) => sum + widthOf(letter), 0);

// The room for the whole text on one line, in letters of this size.
export const roomForLine = (text: string, size: number) => Math.ceil(widthOfAll(text) * size);

// The room for its longest word: narrower than this, the word is broken in two.
// A line may end at a space or after a hyphen, the way a phone ends one. An
// amount is one word: the spaces after its digits never end a line ("85 000 FCFA").
export const roomForWords = (text: string, size: number) =>
  Math.ceil(Math.max(0, ...(text.match(/(?:\d[\u00a0\u202f]|[^\s-])+/g) ?? []).map(widthOfAll)) * size);
