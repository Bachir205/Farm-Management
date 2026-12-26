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
import { AppText, BackHeader, Badge, Button, Card, Chip, EmptyState, Row, Screen } from "@/lib/ui";

import type { AnimalMoney } from "./finance-records";
import { useResultChip } from "./finance-words";
import { MoneyLines } from "./money-lines";
import { OwnerOnly } from "./owner-only";
import { useAllMoney, useMoneyByAnimal } from "./use-finance";

// How many animals a list shows before "Show all".
const shownFirst = 30;

// What each animal cost and brought in: those that left, the last one first,
// then those of the flock, with what they cost so far. The feed is not in it.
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
      <AppText variant="description" color="muted">
        {t("animals.feedNote")}
      </AppText>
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
        const unknown = animal.status === "sold" && animal.sold === null;
        return (
          <Row
            key={animal.sheep.id}
            compact
            leading={<Badge tone={animal.owed > 0 ? "warn" : "neutral"} icon={animal.owed > 0 ? "clock" : "sheep"} />}
            title={titleOf(animal.sheep)}
            description={
              [
                leftWords({ sex: animal.sex, status: animal.status, leftOn: animal.leftOn }),
                unknown && t("animals.priceUnknown"),
                animal.owed > 0 && `${t("sale.left")} ${formatMoney(animal.owed, i18n.language)}`,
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
  const resultChip = useResultChip();
  const leftWords = useLeftWords();
  const [today, setToday] = useState(() => dayOf(new Date()));
  useOnScreenFocus(() => setToday(dayOf(new Date())));

  const animal = animals?.find((one) => one.sheep.id === id);
  const chip = animal && animal.status !== "alive" ? resultChip(animal.result) : null;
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
            <View className="flex-row flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <AppText variant="number" testID="money-result">
                {formatSignedMoney(animal.result, i18n.language)}
              </AppText>
              {chip ? <Chip {...chip} /> : null}
            </View>
            <AppText variant="description" color="muted">
              {leftWords({ sex: animal.sex, status: animal.status, leftOn: animal.leftOn }) ?? t("animals.flock")}
            </AppText>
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
                <AppText variant="description" color="warn">
                  {t("owed.leftOf", { left: formatMoney(animal.owed, i18n.language), price: formatMoney(animal.sold, i18n.language) })}
                </AppText>
              ) : null}
              {animal.status === "sold" && animal.sold === null ? (
                <AppText variant="description" color="danger">
                  {t("animals.priceUnknown")}
                </AppText>
              ) : null}
            </View>
          </Card>
          <AppText variant="description" color="muted">
            {t("animals.feedNote")}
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
