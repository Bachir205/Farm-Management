import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";

import { NothingYet } from "@/features/farm/nothing-yet";
import { titleOf, useLeftWords } from "@/features/sheep/sheep-words";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayOf } from "@/lib/calendar-date";
import { formatMoney, formatSignedMoney } from "@/lib/i18n/format";
import { useGoBack, useOnScreenFocus } from "@/lib/navigation";
import { AppText, BackHeader, Badge, Button, Card, EmptyState, Row, Screen } from "@/lib/ui";

import type { AnimalMoney } from "./finance-records";
import { MoneyLines } from "./money-lines";
import { OwnerOnly } from "./owner-only";
import { useAllMoney, useMoneyByAnimal } from "./use-finance";

// How many animals a list shows before "Show all".
const shownFirst = 30;

// What each animal cost and brought in: the estimated margin of those that left, the last one
// first, then those of the flock, with what they cost so far. The feed is not in it, and what a
// buyer still owes is: both are said beside the amounts.
export function AnimalsMoney() {
  const { t } = useTranslation("finance");
  const animals = useMoneyByAnimal();

  if (animals == null) {
    return null;
  }
  if (animals.length === 0) {
    return <NothingYet icon="sheep" title={t("animals.empty.title")} text={t("animals.empty.text")} />;
  }
  return (
    <>
      <View className="gap-0.5">
        <AppText variant="subtitle" accessibilityRole="header">
          {t("animals.margin")}
        </AppText>
        <AppText variant="description" color="muted">
          {t("animals.marginText")}
        </AppText>
      </View>
      <Animals title={t("animals.gone")} animals={animals.filter((animal) => animal.status !== "alive")} />
      <Animals title={t("animals.flock")} animals={animals.filter((animal) => animal.status === "alive")} />
    </>
  );
}

function Animals({ title, animals }: { title: string; animals: readonly AnimalMoney[] }) {
  const { t, i18n } = useTranslation("finance");
  const router = useRouter();
  const [showsAll, setShowsAll] = useState(false);
  const leftWords = useLeftWords();
  const shown = showsAll ? animals : animals.slice(0, shownFirst);

  if (animals.length === 0) {
    return null;
  }
  return (
    <View className="gap-2" testID="money-animals">
      <AppText variant="subtitle" accessibilityRole="header" className="pt-1">
        {title}
      </AppText>
      {shown.map((animal) => {
        // Sold without its price: nobody knows what is left of it.
        const unknown = animal.missing.includes("sold");
        return (
          <Row
            key={animal.sheep.id}
            compact
            leading={<Badge tone={animal.owed > 0 ? "warn" : "neutral"} icon={animal.owed > 0 ? "clock" : "sheep"} />}
            title={titleOf(animal.sheep)}
            description={
              [
                leftWords({ sex: animal.sex, status: animal.status, leftOn: animal.leftOn }),
                ...animal.missing.map((price) => t(`animals.missing.${price}`)),
                animal.owed > 0 && t("animals.includesOwed", { amount: formatMoney(animal.owed, i18n.language) }),
              ]
                .filter(Boolean)
                .join("\n") || undefined
            }
            beside={
              unknown ? undefined : (
                <AppText variant="strong" color={animal.result > 0 ? "primary" : animal.status === "alive" ? "ink" : "danger"} className="ml-auto">
                  {formatSignedMoney(animal.result, i18n.language)}
                </AppText>
              )
            }
            onPress={() => router.push({ pathname: "/farm/finance/animal", params: { id: animal.sheep.id } })}
          />
        );
      })}
      {animals.length > shown.length ? <Button variant="ghost" label={t("showAll", { count: animals.length })} onPress={() => setShowsAll(true)} /> : null}
    </View>
  );
}

// What the amount of an animal is. It is an estimate at best, and says so when a price is not known.
const resultWords = ({ status, missing }: AnimalMoney) =>
  status === "alive" ? ("animals.costSoFar" as const) : missing.length > 0 ? ("animals.marginPart" as const) : ("animals.marginOf" as const);

// One animal: what was got for it and what was taken off, then the entries behind it.
export function AnimalMoneyScreen() {
  return (
    <OwnerOnly>
      <OneAnimal />
    </OwnerOnly>
  );
}

function OneAnimal() {
  const { t, i18n } = useTranslation("finance");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/farm/finance");
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const animals = useMoneyByAnimal();
  const lines = useAllMoney();
  const leftWords = useLeftWords();
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));

  const animal = animals?.find((one) => one.sheep.id === id);
  const parts: [string, number | null][] = animal
    ? [
        [t("animals.sold"), animal.sold],
        [t("animals.got"), animal.got || null],
        [t("animals.bought"), animal.bought === null ? null : -animal.bought],
        [t("animals.care"), animal.care ? -animal.care : null],
        [t("animals.spent"), animal.spent ? -animal.spent : null],
      ]
    : [];

  return (
    <Screen>
      <BackHeader title={animal ? titleOf(animal.sheep) : t("views.animals")} subtitle={t("animals.title")} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {animals == null || lines == null ? null : !animal ? (
        <EmptyState icon="sheep" title={t("animals.empty.title")} text={t("animals.empty.text")}>
          <Button variant="soft" label={t("entry.gone.back")} onPress={() => router.dismissTo("/farm/finance")} />
        </EmptyState>
      ) : (
        <ScrollView contentContainerClassName="gap-3 px-5 pb-6 pt-1.5">
          <Card className="gap-2.5" testID="money-animal">
            <View className="gap-0.5">
              <AppText variant="caption" color="muted" testID="money-what">
                {t(resultWords(animal))}
              </AppText>
              <AppText variant="number" testID="money-result">
                {animal.missing.includes("sold") ? t("animals.unknown") : formatSignedMoney(animal.result, i18n.language)}
              </AppText>
              <AppText variant="description" color="muted">
                {leftWords({ sex: animal.sex, status: animal.status, leftOn: animal.leftOn }) ?? t("animals.inFlock")}
              </AppText>
            </View>
            <View className="gap-1.5 border-t border-line pt-2">
              {parts.map(([label, amount]) =>
                amount === null ? null : (
                  <View key={label} className="flex-row flex-wrap items-baseline justify-between gap-x-3">
                    <AppText variant="body">{label}</AppText>
                    <AppText variant="strong" className="ml-auto">
                      {formatSignedMoney(amount, i18n.language)}
                    </AppText>
                  </View>
                ),
              )}
              {animal.owed > 0 && animal.sold !== null ? (
                <View testID="money-owed">
                  <AppText variant="strong" color="warn">
                    {t("animals.includesOwed", { amount: formatMoney(animal.owed, i18n.language) })}
                  </AppText>
                  <AppText variant="description" color="muted">
                    {t("animals.onlyReceived", { amount: formatMoney(animal.sold - animal.owed, i18n.language) })}
                  </AppText>
                </View>
              ) : null}
              {animal.missing.map((price) => (
                <AppText key={price} variant="description" color="danger">
                  {t(`animals.missing.${price}`)}
                </AppText>
              ))}
            </View>
          </Card>
          <AppText variant="description" color="muted">
            {t("animals.directOnly")}
          </AppText>
          <AppText variant="subtitle" accessibilityRole="header" className="pt-1">
            {t("entries")}
          </AppText>
          <MoneyLines lines={lines.filter((line) => line.sheep?.id === animal.sheep.id)} today={today} />
          <Button
            variant="ghost"
            label={t("animals.open")}
            onPress={() => router.push({ pathname: "/animals/sheep/profile", params: { id: animal.sheep.id } }, { withAnchor: true })}
          />
        </ScrollView>
      )}
    </Screen>
  );
}
