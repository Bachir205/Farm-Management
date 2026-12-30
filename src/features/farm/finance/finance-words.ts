// The words of the money. The screens take them from the hooks, and a report
// from the functions that are given `t`: the tests run those in Node, so values
// come from files named by their path with the ".ts" at the end.
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import type { ChipProps, IconName } from "@/lib/ui";

import { formatMoney, formatMonthTitle, formatNearDay } from "../../../lib/i18n/format.ts";
import { titleOf } from "../../sheep/sheep-words.ts";
import { isYear, type Category, type Missing, type MoneyKind, type MoneyLine } from "./finance-records.ts";

const icons: Record<Category, IconName> = {
  animals: "sheep",
  feed: "sack",
  care: "syringe",
  equipment: "wrench",
  fuel: "fuel",
  wages: "users",
  transport: "truck",
  rent: "home",
  other: "wallet",
  milk: "droplet",
  manure: "sack",
  mating: "heart",
};
export const iconOf = (category: Category): IconName => icons[category];

// What is said under a title, one thing after the other. The dot between two
// stays with what is before it: no line begins with one.
export const inOneLine = (said: readonly (string | null | undefined | false)[]) => said.filter(Boolean).join("\u00a0· ");

// A month or a year as a title says it: "December 2026", "2026".
export const periodTitle = (period: string, language: string) => (isYear(period) ? period : formatMonthTitle(period, language, true));

// The word of a category, as the lists and the forms say it.
export const categoryWordsIn = (t: TFunction<"finance">, kind: MoneyKind, category: Category): string =>
  kind === "income"
    ? t(`categories.income.${category === "milk" || category === "manure" || category === "mating" || category === "animals" ? category : "other"}`)
    : t(`categories.expense.${category === "milk" || category === "manure" || category === "mating" ? "other" : category}`);

export function useCategoryWords() {
  const { t } = useTranslation("finance");

  return (kind: MoneyKind, category: Category): string => categoryWordsIn(t, kind, category);
}

// A profit or a loss, never by its colour alone. Nothing when both sides are even.
export function useResultChip() {
  const { t } = useTranslation("finance");

  return (result: number): ChipProps | null =>
    result > 0 ? { tone: "ok", icon: "trending-up", label: t("profit") } : result < 0 ? { tone: "danger", icon: "trending-down", label: t("loss") } : null;
}

// What a line of money says: what it is called, its category, and who bought
// the animal of a sale. The buyer is not its title: the line is about the sale.
export function partsOfLine(t: TFunction<"finance">, line: MoneyLine): { title: string; category: string; buyer: string | null } {
  const category = categoryWordsIn(t, line.kind, line.category);
  const isSale = line.source === "sold" || line.source === "payment";
  const title = line.source === "payment" ? t("laterPayment") : isSale || line.what === null ? category : line.what;
  return { title, category, buyer: isSale ? line.what : null };
}

// What is said beside the title of a line, whatever its day: the animal, the
// category when the title does not say it, the buyer, the notes.
export function detailsOfLine(t: TFunction<"finance">, line: MoneyLine): string[] {
  const { title, category, buyer } = partsOfLine(t, line);
  return [line.sheep ? titleOf(line.sheep) : null, title === line.what ? category : null, buyer, line.notes].filter((part): part is string => Boolean(part));
}

// What the server refused of a line: the entry itself, which counts nowhere, or only what
// this phone said of it since, and the line says what the farm has. Nothing for the others.
export const refusalOfLine = (t: TFunction<"finance">, { refused, uncounted }: Pick<MoneyLine, "refused" | "uncounted">): string | null =>
  uncounted ? t("notCounted") : refused ? t("changeRefused") : null;

// What a line of money is called, and what is said under it: "Ivermectin", over
// "Dec 4 · #0231 · Vet and medicine".
export function useLineWords() {
  const { t, i18n } = useTranslation("finance");

  return (line: MoneyLine, today: string): { title: string; description: string } => ({
    title: partsOfLine(t, line).title,
    description: inOneLine([refusalOfLine(t, line), formatNearDay(line.day, i18n.language, today), ...detailsOfLine(t, line)]),
  });
}

// What there is to complete, and about what: "Hay", over "Bought on Dec 3. What did it cost?".
export function missingWordsIn(t: TFunction<"finance">, one: Missing, language: string, today: string): { title: string; text: string } {
  const title = "what" in one ? one.what : titleOf(one.sheep);
  const date = (day: string) => formatNearDay(day, language, today);
  switch (one.type) {
    case "feed":
    case "supply":
      return { title, text: t("missing.cost", { date: date(one.day) }) };
    case "bought":
    case "sold":
    case "outdated":
      return { title, text: t(`missing.${one.type}`, { date: date(one.day) }) };
    case "noDay":
    case "overpaid":
      return { title, text: t(`missing.${one.type}`, { amount: formatMoney(one.amount, language) }) };
    case "payment":
      return { title, text: t(one.payment.isChecking ? "missing.checking" : "missing.payment", { amount: formatMoney(one.payment.amount, language) }) };
  }
}

export function useMoneyWords() {
  const { i18n } = useTranslation();

  return (amount: number) => formatMoney(amount, i18n.language);
}
