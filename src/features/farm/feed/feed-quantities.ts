// A quantity of feed, of fuel, of anything a farm counts: how it is typed, how it is read,
// and how it is kept, to a hundredth of its unit.

// The largest quantity of one movement, in the unit of the item, to a hundredth.
export const largestQuantity = 999_999.99;

// To a hundredth, as the server keeps a quantity. Sums of hundredths drift in
// a computer's numbers: this puts them right.
export const toHundredths = (value: number) => Math.round(value * 100) / 100;

// Keeps what can be part of a quantity while it is typed: digits and one
// decimal sign, the comma of a French keyboard like the point of an English one.
// Up to six digits before it, and two after it unless more are asked for.
export function quantityAsTyped(text: string, decimals = 2): string {
  const kept = text.replace(/[^\d.,]/g, "");
  const sign = kept.search(/[.,]/);
  if (sign === -1) {
    return kept.slice(0, 6);
  }
  const whole = kept.slice(0, sign).slice(0, 6);
  const parts = kept
    .slice(sign + 1)
    .replace(/[.,]/g, "")
    .slice(0, decimals);
  // A sign typed first has a zero before it: ",5" is half a unit.
  return `${whole === "" ? "0" : whole}${kept[sign]}${parts}`;
}

// The quantity that was typed: "23,5" and "23.5" are the same. Null for what
// is not a quantity: nothing, letters, a second decimal sign, zero.
export function quantityFrom(typed: string, decimals = 2): number | null {
  const parts = /^(\d{1,6})(?:[.,](\d*))?$/.exec(typed.trim());
  if (!parts || (parts[2]?.length ?? 0) > decimals) {
    return null;
  }
  const quantity = Number(`${parts[1]}.${parts[2] || "0"}`);
  return quantity > 0 ? quantity : null;
}

// What was counted, as it was typed: nothing is a count too, once somebody says so ("0"). Null
// for what is no quantity.
export function countFrom(typed: string): number | null {
  return /^0+(?:[.,]0{0,2})?$/.test(typed.trim()) ? 0 : quantityFrom(typed);
}

// A quantity as a person types it again, with the decimal sign of their language.
export const quantityToType = (quantity: number, decimalSign: string) => String(quantity).replace(".", decimalSign);
