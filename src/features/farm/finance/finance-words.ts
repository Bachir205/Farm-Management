// The words of the money. The screens take them from the hooks, and a report
// from the functions that are given `t`: the tests run those in Node, so values
// come from files named by their path with the ".ts" at the end.
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import type { IconName } from "@/lib/ui";

import { formatMoney, formatMonthTitle, formatNearDay } from "../../../lib/i18n/format.ts";
import { titleOf } from "../../sheep/sheep-words.ts";
import type { FeedFilter } from "../feed/feed-records.ts";
import { followUpOn, isYear, type Balance, type Category, type Missing, type MoneyKind, type MoneyLine, type Sale } from "./finance-records.ts";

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

// What an amount is of: all of the farm, or one species alone. It stands beside every total, as
// what is of no species counts only in the first.
export const scopeWordsIn = (t: TFunction<"finance">, species: FeedFilter): string => t(species === "all" ? "scope.farm" : `scope.${species}`);

// What the money of a month or of a year is called: what came in less what went out, which is
// neither a profit nor a loss, with what it is of.
export const cashFlowWordsIn = (t: TFunction<"finance">, species: FeedFilter): string => inOneLine([t("cashFlow"), scopeWordsIn(t, species)]);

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

// By when what is left of a sale is to be paid. Only a day that was agreed on makes it due or
// late. Without one it is suggested to ask, from a month after the sale on.
export function dueWordsIn(t: TFunction<"finance">, sale: Pick<Sale, "day" | "due">, language: string, today: string): string {
  const date = (day: string) => formatNearDay(day, language, today);
  if (sale.due === undefined) {
    const followUp = followUpOn(sale);
    return followUp <= today ? t("owed.followUp") : t("owed.noDay", { date: date(followUp) });
  }
  return sale.due === today ? t("owed.dueToday") : t(sale.due < today ? "owed.wasDue" : "owed.dueBy", { date: date(sale.due) });
}

// What is left to pay, part by part, what presses most first: each with its own amount, and
// never the first day beside all of it. What is late of several days is said in all, and the
// oldest of them by itself, in `note`.
export type BalancePart = { key: string; when: "late" | "today" | "coming" | "undated"; label: string; amount: number; note?: string };
export function balancePartsIn(t: TFunction<"finance">, balance: Balance, language: string, today: string): BalancePart[] {
  const date = (day: string) => formatNearDay(day, language, today);
  const oldest = { date: date(balance.since ?? today) };
  const late = balance.lateDays > 1 ? { label: t("owed.parts.lateInAll"), note: t("owed.parts.oldest", oldest) } : { label: t("owed.parts.late", oldest) };
  const parts: BalancePart[] = [
    { key: "today", when: "today", label: t("owed.parts.today"), amount: balance.today },
    { key: "late", when: "late", amount: balance.late, ...late },
    ...balance.coming.map(({ day, amount }): BalancePart => ({ key: day, when: "coming", label: t("owed.parts.on", { date: date(day) }), amount })),
    { key: "undated", when: "undated", label: t("owed.parts.undated"), amount: balance.undated },
  ];
  return parts.filter(({ amount }) => amount > 0);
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
