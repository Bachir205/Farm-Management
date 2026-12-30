import { useRouter, type Href } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { formatSignedMoney } from "@/lib/i18n/format";
import { AppText, Badge, Button, Row } from "@/lib/ui";

import type { MoneyLine } from "./finance-records";
import { iconOf, useLineWords } from "./finance-words";

// How many lines a list shows before "Show all".
const shownFirst = 30;

// Where a line of money is corrected: at the place it was entered.
function placeOf(line: MoneyLine): Href {
  switch (line.source) {
    case "entry":
      return { pathname: "/farm/finance/entry", params: { id: line.id } };
    case "payment":
      return { pathname: "/farm/finance/payment", params: { id: line.id } };
    case "sold":
      return { pathname: "/farm/finance/sale", params: { id: line.id } };
    case "bought":
      return { pathname: "/farm/finance/bought", params: { id: line.id, part: "purchase" } };
    case "care":
      return { pathname: "/farm/finance/care", params: { id: line.sheep?.id ?? "", record: line.id } };
    case "feed":
      return { pathname: "/farm/feed/movement", params: { id: line.id } };
    case "upkeep":
      return { pathname: "/farm/equipment/record", params: { id: line.id } };
    case "supply":
      return { pathname: "/farm/supplies/record", params: { id: line.id } };
    case "tool":
      return { pathname: "/farm/equipment/form", params: { id: line.id } };
  }
}

// The lines of money themselves, the last one first, each with its amount and
// its sign. A press opens the place where it was entered. One that the server refused is
// there to be put right: it is grey, and says that it is not counted.
export function MoneyLines({ lines, today }: { lines: readonly MoneyLine[]; today: string }) {
  const { t, i18n } = useTranslation("finance");
  const router = useRouter();
  const lineWords = useLineWords();
  const [showsAll, setShowsAll] = useState(false);
  const shown = showsAll ? lines : lines.slice(0, shownFirst);

  return (
    <View className="gap-2" testID="money-lines">
      {shown.map((line) => (
        <Row
          key={`${line.source} ${line.id}`}
          compact
          leading={<Badge tone={line.refused ? "danger" : line.kind === "income" ? "ok" : "neutral"} icon={line.refused ? "alert" : iconOf(line.category)} />}
          {...lineWords(line, today)}
          beside={
            <AppText variant="strong" color={line.uncounted ? "muted" : line.kind === "income" ? "primary" : "ink"} className="ml-auto">
              {formatSignedMoney(line.kind === "income" ? line.amount : -line.amount, i18n.language)}
            </AppText>
          }
          onPress={() => router.push(placeOf(line))}
        />
      ))}
      {lines.length > shown.length ? <Button variant="ghost" label={t("showAll", { count: lines.length })} onPress={() => setShowsAll(true)} /> : null}
    </View>
  );
}
