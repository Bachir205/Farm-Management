import { useTranslation } from "react-i18next";

import { formatNearDay, formatNumber, formatPrice, formatSigned } from "@/lib/i18n/format";

import { isKnownPack, packsIn, type FeedPack } from "./feed-packs";

// What is said of the feedings of the day that a form is about: they were noted already, a part
// of them is not on this phone yet, or how much it was, by whom where that is known. And the
// button that adds another one. "Today" is said of today alone, whatever day it was before.
export function useLoggedWords(day: string, today: string) {
  const { t, i18n } = useTranslation("feed");
  const date = formatNearDay(day, i18n.language, today);
  const whenBy = (by: string | null) => (day === today ? (by ? "todayBy" : "today") : by ? "onBy" : "on");
  const when = day === today ? "today" : "on";

  return {
    already: (by: string | null) => `${t(`logged.already.${whenBy(by)}`, { date, by })} ${t(`logged.again.${when}`)}`,
    partly: (by: string | null) => t(`logged.partly.${whenBy(by)}`, { date, by }),
    amount: (quantity: string, by: string | null) => t(`logged.amount.${whenBy(by)}`, { date, by, quantity }),
    another: t(`logged.another.${when}`, { date }),
    // Said once it is saved.
    noted: (name: string, quantity: string) => (day === today ? t("noted", { name, quantity }) : t("notedOn", { name, quantity, date })),
    roundNoted: (name: string, count: number) => (day === today ? t("roundNoted", { name, count }) : t("roundNotedOn", { name, count, date })),
  };
}

// How the feed is written on every screen: a quantity in its unit, in its packs, or both, and
// what one of them costs.
export function useFeedWords() {
  const { t, i18n } = useTranslation("feed");
  const language = i18n.language;

  // A stock goes under zero when a purchase was not noted: it is written with the minus sign.
  const quantity = (value: number, unit: string) =>
    t("quantity", { quantity: value < 0 ? formatSigned(value, language, 2) : formatNumber(value, language, 2), unit });
  // "14.7 bags", in the words of the language when it has them.
  const packs = (count: number, { unit }: Pick<FeedPack, "unit">) => {
    const number = formatNumber(count, language, 2);
    return isKnownPack(unit) ? t(`packs.${unit}`, { count, number }) : t("packs.own", { number, word: unit });
  };
  const onePack = ({ unit }: Pick<FeedPack, "unit">) => (isKnownPack(unit) ? t(`onePack.${unit}`) : unit);

  return {
    quantity,
    packs,
    // The word for one of them ("bag"), and for the choice to count in them ("Bags").
    onePack,
    countedIn: ({ unit }: Pick<FeedPack, "unit">) => (isKnownPack(unit) ? t(`countedIn.${unit}`) : unit),
    // "735 kg (14.7 bags)", or the quantity alone for a feed without packs.
    both: (value: number, unit: string, pack: FeedPack | null) =>
      pack ? t("inPacks", { quantity: quantity(value, unit), packs: packs(packsIn(value, pack), pack) }) : quantity(value, unit),
    // "300 FCFA / kg · 15,000 FCFA / bag", from the price of one unit.
    prices: (perUnit: number, unit: string, pack: FeedPack | null) =>
      [
        t("pricePer", { price: formatPrice(perUnit, language), unit }),
        ...(pack ? [t("pricePer", { price: formatPrice(perUnit * pack.size, language), unit: onePack(pack) })] : []),
      ].join(" · "),
  };
}
