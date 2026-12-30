// What is said of a sale, fact by fact: what the animal was sold for, what was received on
// the day of the sale, who owes the rest, and by which day it is to be paid. Two people who
// corrected different ones of them, each from the same version of the sale, are both right.
// So the name of a buyer never brings back a price that somebody has corrected since.
//
// The price and what was received of it are one fact: the debt is worked out from both, and
// what nobody has seen is not put together.
export type SaleFacts = {
  price: number | null;
  // Null when the buyer paid all of it on the day of the sale.
  received: number | null;
  buyer: string | null;
  due: string | null;
};

const facts: readonly (readonly (keyof SaleFacts)[])[] = [["price", "received"], ["buyer"], ["due"]];
const same = (one: SaleFacts, other: SaleFacts, names: readonly (keyof SaleFacts)[]) => names.every((name) => one[name] === other[name]);

// In how many of its facts a sale is said otherwise.
export const differences = (one: SaleFacts, other: SaleFacts): number => facts.filter((names) => !same(one, other, names)).length;

// The sale once both have had their word: `mine` and `theirs` were each made from `before`. It
// is `inQuestion` when they changed the same fact, and not to the same: a person chooses then
// between the two words on that one. What I left as it was says what they say of it, so that
// nobody who keeps mine brings something of before back with it.
function weighed(before: SaleFacts, mine: SaleFacts, theirs: SaleFacts): { said: SaleFacts; inQuestion: boolean } {
  const said = { ...theirs };
  let inQuestion = false;
  for (const names of facts) {
    if (same(mine, before, names) || same(mine, theirs, names)) {
      continue;
    }
    if (!same(theirs, before, names)) {
      inQuestion = true;
    }
    Object.assign(said, Object.fromEntries(names.map((name) => [name, mine[name]])));
  }
  return { said, inQuestion };
}

// The same for a form: null where a person has to look at it again.
export function bothSay(before: SaleFacts, mine: SaleFacts, theirs: SaleFacts): SaleFacts | null {
  const { said, inQuestion } = weighed(before, mine, theirs);
  return inQuestion ? null : said;
}

// The terms as they are written beside the price (see sale-terms.ts): the debt that later payments point to, and the sale.
type Terms = Record<string, unknown> & { id: string; sale: string };
function termsIn(text: unknown): Terms | null {
  try {
    const said: unknown = typeof text === "string" ? JSON.parse(text) : null;
    return typeof said === "object" && said !== null && "id" in said && "sale" in said ? (said as Terms) : null;
  } catch {
    return null;
  }
}

type SaleRow = Record<string, unknown>;
const factsOf = (row: SaleRow, terms: Terms | null): SaleFacts => ({
  price: typeof row.sale_price === "number" ? row.sale_price : null,
  received: typeof terms?.received === "number" ? terms.received : null,
  buyer: typeof terms?.buyer === "string" ? terms.buyer : null,
  due: typeof terms?.due === "string" ? terms.due : null,
});

// What a row of the prices says of its own sale. Terms that were agreed on for another sale say nothing of it.
export function saleIn(row: SaleRow): SaleFacts {
  const terms = termsIn(row.sale_terms);
  return factsOf(row, terms?.sale === row.sale_id ? terms : null);
}

// The same for the rows of one price that this phone and the server have, with what stood
// there before the phone's change. Null when it is not one sale with one debt in all three.
export type SaleWord = { sale_price: number | null; sale_terms: string; inQuestion: boolean };
export function bothRowsSay(before: SaleRow, mine: SaleRow, theirs: SaleRow): SaleWord | null {
  const rows = [before, mine, theirs];
  const terms = rows.map((row) => termsIn(row.sale_terms));
  const [first, own, farms] = terms;
  if (
    !first ||
    !own ||
    !farms ||
    rows.some((row, index) => row.sale_id !== mine.sale_id || terms[index]?.id !== own.id || terms[index]?.sale !== mine.sale_id)
  ) {
    return null;
  }
  const { said, inQuestion } = weighed(factsOf(before, first), factsOf(mine, own), factsOf(theirs, farms));
  const { price, received, buyer, due } = said;
  if (price === null || received === null || received >= price) {
    return null;
  }
  // Word for word as the farm has it, where the terms are the farm's.
  const isFarms = same(said, factsOf(theirs, farms), ["received", "buyer", "due"]);
  return { sale_price: price, sale_terms: isFarms ? String(theirs.sale_terms) : JSON.stringify({ ...farms, received, buyer, due }), inQuestion };
}
