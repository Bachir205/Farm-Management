// The two sides of a refused amount in words, fact by fact, for the person who chooses
// between them. The tests run this file in Node: values come from files named by their
// path with the ".ts" at the end.
import type { TFunction } from "i18next";

import { formatCalendarDay, formatMoney } from "../../lib/i18n/format.ts";
import type { Conflict, Version } from "../../lib/sync/conflicts";
import { categoryOf } from "./finance/finance-records.ts";
import { categoryWordsIn } from "./finance/finance-words.ts";

export type ConflictWords = {
  language: string;
  t: TFunction<"sync">;
  tFinance: TFunction<"finance">;
  tSpecies: TFunction<"species">;
};

// One thing that both sides say something of: "Buyer", over "Fatou" and "Awa".
export type Fact = { label: string; mine: string; farm: string; differs: boolean };

type FactName = Exclude<keyof Version, "isRemoved" | "sheep" | "species"> | "about";
// In the order they are read. Whom an entry is for is one fact in two columns.
const factNames: readonly FactName[] = ["answer", "buyer", "amount", "received", "due", "soldOn", "bought", "category", "day", "about", "notes"];

export function factsOf(conflict: Conflict, { language, t, tFinance, tSpecies }: ConflictWords): Fact[] {
  const { mine, farm, type, entry, saleChanged } = conflict;
  if (!mine) {
    return [];
  }
  const kind = entry?.kind === "income" ? "income" : "expense";
  const day = (value: string) => formatCalendarDay(value, language);
  const money = (value: number) => formatMoney(value, language);

  // What one side says of a fact, in words. One that has nothing there, or that took it
  // back, says so once and then nothing more.
  const wordsOf = (side: "mine" | "farm", name: FactName, isFirst: boolean): string => {
    const said = side === "mine" ? mine : farm;
    if (!said || said.isRemoved) {
      return isFirst ? t(said ? "compare.removed" : "compare.nothing") : "";
    }
    switch (name) {
      case "about":
        return said.sheep ? `#${said.sheep}` : said.species === "sheep" || said.species === "poultry" ? tSpecies(said.species) : tFinance("entry.wholeFarm");
      case "answer":
        return said.answer ? t(`compare.answers.${said.answer}`) : t("compare.none");
      case "buyer":
        return said.buyer?.trim() || tFinance("owed.unnamed");
      case "amount":
      case "bought":
        return said[name] == null ? t("noAmount") : money(said[name]);
      case "received":
        return said.amount == null ? t("noAmount") : said.received == null ? t("compare.all") : money(said.received);
      case "due":
        return said.due ? day(said.due) : t(said.received == null ? "compare.none" : "noPayDay");
      case "soldOn":
        return said.soldOn ? day(said.soldOn) : t(side === "mine" ? "compare.otherSale" : "compare.notSold");
      case "category":
        return said.category ? categoryWordsIn(tFinance, kind, categoryOf(kind, said.category)) : t("compare.none");
      case "day":
        return said.day ? day(said.day) : t("compare.none");
      case "notes":
        return said.notes?.trim() || t("compare.none");
    }
  };
  // The value itself, to compare: two words can look alike.
  const valueOf = (said: Version | null | undefined, name: FactName) =>
    !said ? "nothing" : said.isRemoved ? "removed" : JSON.stringify(name === "about" ? [said.sheep, said.species] : (said[name] ?? null));
  const isNamed = (name: FactName) => [mine, farm].some((said) => (name === "about" ? said?.sheep !== undefined : said?.[name] !== undefined));
  // The notes are only there when they are part of the question, and the day to pay by when someone still owes something.
  const isAsked = (name: FactName) =>
    name === "notes"
      ? valueOf(mine, name) !== valueOf(farm, name)
      : name === "due"
        ? [mine, farm].some((said) => said?.received != null)
        : name === "buyer"
          ? [mine, farm].some((said) => said?.buyer || said?.received != null)
          : true;

  return factNames
    .filter((name) => isNamed(name) && isAsked(name))
    .map((name, place) => ({
      label: t(`compare.facts.${name === "amount" ? (type === "price" ? "price" : type === "feed" ? "cost" : "amount") : name}`),
      mine: wordsOf("mine", name, place === 0),
      farm: wordsOf("farm", name, place === 0),
      differs: (name === "soldOn" && Boolean(saleChanged)) || valueOf(mine, name) !== valueOf(farm, name),
    }));
}

// What each side says that the other does not, on one line. Nothing is said twice alike:
// where they do not differ, the server had another reason, and the first fact stands for them.
export function inShort(facts: readonly Fact[]): { phone: string; farm: string } {
  const different = facts.filter((fact) => fact.differs);
  const shown = different.length > 0 ? different : facts.slice(0, 1);
  const side = (name: "mine" | "farm") =>
    shown
      .map((fact) => fact[name])
      .filter(Boolean)
      .join(", ");
  return { phone: side("mine"), farm: side("farm") };
}
