import { useTranslation } from "react-i18next";

import { titleOf } from "@/features/sheep/sheep-words";
import { formatMoney, formatNearDay } from "@/lib/i18n/format";
import type { ChipProps, IconName } from "@/lib/ui";

import type { Category, MoneyKind, MoneyLine } from "./finance-records";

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

// The word of a category, as the lists and the forms say it.
export function useCategoryWords() {
  const { t } = useTranslation("finance");

  return (kind: MoneyKind, category: Category): string =>
    kind === "income"
      ? t(`categories.income.${category === "milk" || category === "manure" || category === "mating" || category === "animals" ? category : "other"}`)
      : t(`categories.expense.${category === "milk" || category === "manure" || category === "mating" ? "other" : category}`);
}

// A profit or a loss, never by its colour alone. Nothing when both sides are even.
export function useResultChip() {
  const { t } = useTranslation("finance");

  return (result: number): ChipProps | null =>
    result > 0 ? { tone: "ok", icon: "trending-up", label: t("profit") } : result < 0 ? { tone: "danger", icon: "trending-down", label: t("loss") } : null;
}

// What a line of money is called, and what is said under it: "Ivermectin", over
// "Dec 4 · #0231 · Vet and medicine".
export function useLineWords() {
  const { t, i18n } = useTranslation("finance");
  const categoryWords = useCategoryWords();

  return (line: MoneyLine, today: string): { title: string; description: string } => {
    const category = categoryWords(line.kind, line.category);
    // The buyer of an animal is said under it: the line is about the sale.
    const isSale = line.source === "sold" || line.source === "payment";
    const title = line.source === "payment" ? t("laterPayment") : isSale || line.what === null ? category : line.what;
    const said = [
      formatNearDay(line.day, i18n.language, today),
      line.sheep ? titleOf(line.sheep) : null,
      title === line.what ? category : null,
      isSale ? line.what : null,
      line.notes,
    ];
    return { title, description: inOneLine(said) };
  };
}

export function useMoneyWords() {
  const { i18n } = useTranslation();

  return (amount: number) => formatMoney(amount, i18n.language);
}
