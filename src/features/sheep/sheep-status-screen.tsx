import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { amountFrom, amountToType, CostField } from "@/features/farm/finance/cost-field";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayFromParts, dayOf, emptyDate, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { formatMoney } from "@/lib/i18n/format";
import { useGoBack } from "@/lib/navigation";
import {
  AboveKeyboard,
  AppText,
  BackHeader,
  Badge,
  Banner,
  BroughtIntoView,
  Button,
  Card,
  DateField,
  EmptyState,
  FieldGroup,
  FormScrollView,
  Screen,
  SegmentedControl,
  TextField,
  type Segment,
} from "@/lib/ui";

import { longestBuyer } from "./sale-terms";
import type { SheepLeaving, SheepProfile } from "./sheep-records";
import { titleOf } from "./sheep-words";
import { useSheepProfile, useSheepWriter } from "./use-flock";

type Kind = SheepLeaving["kind"];

// What the form holds while someone types. Nothing is chosen for an animal of
// the flock: sold and dead are not one more likely than the other.
type Typed = {
  kind: Kind | null;
  day: DateParts;
  // Digits only.
  price: string;
  // Whether the buyer paid the whole price on the day of the sale. If not, what
  // was received then, in digits, who owes the rest, and by which day they pay it.
  paidWhole: boolean;
  received: string;
  buyer: string;
  due: DateParts;
};

type Problems = {
  kind?: "kindRequired";
  day?: "dayRequired" | "dayInvalid" | "dayInFuture" | "dayBeforeBirth";
  price?: "priceRequired";
  received?: "receivedTooMuch";
  due?: "dueInvalid" | "dueBeforeSale";
  form?: "unknown" | "saleChanged" | "changed";
};

// Recording that an animal was sold or died: it then leaves the flock and
// stays among the animals that are gone. Opened from the profile, with the
// animal's id in the address, or from the money of the farm, where it is known
// to be a sale (`kind`). For an animal that is already gone, the same screen
// corrects what was recorded, or puts the animal back in the flock.
export function SheepStatusScreen() {
  const { t } = useTranslation("sheep");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/animals");
  const { id, kind } = useLocalSearchParams<{ id?: string | string[]; kind?: string | string[] }>();
  const sheepId = typeof id === "string" && id !== "" ? id : null;
  const { profile } = useSheepProfile(sheepId);

  return (
    <Screen>
      <BackHeader title={t("leave.title")} subtitle={profile ? titleOf(profile) : undefined} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {profile === undefined ? null : profile === null ? (
        <EmptyState icon="sheep" title={t("gone.title")} text={t("gone.text")}>
          <Button variant="soft" label={t("gone.back")} onPress={() => router.replace("/animals")} />
        </EmptyState>
      ) : (
        // The form keeps what is typed: a new reading of the animal does not take its place.
        <StatusForm key={profile.id} profile={profile} isSale={kind === "sold"} onDone={goBack} />
      )}
    </Screen>
  );
}

function StatusForm({ profile, isSale, onDone }: { profile: SheepProfile; isSale: boolean; onDone: () => void }) {
  const { t, i18n } = useTranslation("sheep");
  const { farm } = useFarm();
  const { leave } = useSheepWriter();
  // The price of a sale is the owner's: a worker neither sees nor types one.
  const isOwner = farm?.role === "owner";
  const gone = profile.status !== "alive";
  // The animal as this form was opened with it: only what the person changes from here is written.
  const [opened] = useState(profile);
  const openedSaleId = opened.saleId ?? null;
  const terms = profile.saleTerms;
  // The buyer has paid something since the day of the sale: that it was paid whole then cannot be said any more.
  const paidSince = terms !== undefined && terms.payments > 0;

  const [typed, setTyped] = useState<Typed>(() => ({
    kind: profile.status !== "alive" ? profile.status : isSale ? "sold" : null,
    // Most often it is recorded the day it happens: today is there, to be changed.
    day: partsOfDay(profile.status === "alive" ? dayOf(new Date()) : profile.leftOn),
    price: amountToType(profile.salePrice),
    paidWhole: terms === undefined,
    received: amountToType(terms?.received || null),
    buyer: terms?.buyer ?? "",
    due: terms?.due ? partsOfDay(terms.due) : emptyDate,
  }));
  const [problems, setProblems] = useState<Problems>({});
  const [saving, setSaving] = useState(false);
  // A second press that comes before the screen has drawn the first one must not save twice.
  const inFlight = useRef(false);

  // A message goes away as soon as the person changes what it was about.
  const type = (change: Partial<Typed>, solved: (keyof Problems)[]) => {
    setTyped((current) => ({ ...current, ...change }));
    setProblems((current) => {
      const left = { ...current };
      for (const problem of [...solved, "form" as const]) {
        delete left[problem];
      }
      return left;
    });
  };

  const save = async () => {
    if (inFlight.current) {
      return;
    }
    const day = isEmptyDate(typed.day) ? null : dayFromParts(typed.day);
    const found: Problems = {};
    if (typed.kind === null) {
      found.kind = "kindRequired";
    }
    if (isEmptyDate(typed.day)) {
      found.day = "dayRequired";
    } else if (day === null) {
      found.day = "dayInvalid";
    } else if (day > dayOf(new Date())) {
      // Days written this way compare as texts.
      found.day = "dayInFuture";
    } else if (profile.birthDay !== null && day < profile.birthDay) {
      found.day = "dayBeforeBirth";
    }
    const price = amountFrom(typed.price);
    const received = amountFrom(typed.received) ?? 0;
    const partly = isOwner && typed.kind === "sold" && (paidSince || !typed.paidWhole);
    if (partly && !price) {
      found.price = "priceRequired";
    } else if (partly && price !== null && received >= price) {
      found.received = "receivedTooMuch";
    }
    const due = !partly || isEmptyDate(typed.due) ? null : dayFromParts(typed.due);
    if (partly && !isEmptyDate(typed.due) && due === null) {
      found.due = "dueInvalid";
    } else if (due !== null && day !== null && due < day) {
      found.due = "dueBeforeSale";
    }
    if (typed.kind === null || day === null || Object.keys(found).length > 0) {
      // The messages are at the start of the form: the keyboard would keep the screen on the field that has the cursor.
      Keyboard.dismiss();
      setProblems(found);
      return;
    }
    setProblems({});

    inFlight.current = true;
    setSaving(true);
    const result = await leave(profile.id, {
      expectedSaleId: openedSaleId,
      opened,
      kind: typed.kind,
      day,
      ...(isOwner ? { salePrice: price, terms: partly ? { received, buyer: typed.buyer, due } : null } : {}),
    });
    inFlight.current = false;
    setSaving(false);

    if (!result.ok) {
      if (result.error === "dayBeforeBirth") {
        Keyboard.dismiss();
        setProblems({ day: "dayBeforeBirth" });
      } else {
        setProblems({ form: result.error === "saleChanged" || result.error === "changed" ? result.error : "unknown" });
      }
      return;
    }
    onDone();
  };

  const kinds: Segment<Kind | "none">[] = [
    { value: "sold", label: t(`profile.status.${profile.sex}.sold`), icon: "tag" },
    { value: "dead", label: t(`profile.status.${profile.sex}.dead`), icon: "minus-circle" },
  ];

  return (
    <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
      <AboveKeyboard className="gap-3">
        {/* What can be wrong: a message that appears under one of them is scrolled into view with both. */}
        <BroughtIntoView className="gap-3">
          <FieldGroup label={t("leave.what")} error={problems.kind ? t(`leave.errors.${problems.kind}`) : undefined}>
            <SegmentedControl
              accessibilityLabel={t("leave.what")}
              segments={kinds}
              value={typed.kind ?? "none"}
              onChange={(kind) => {
                if (kind !== "none") {
                  type({ kind }, ["kind"]);
                }
              }}
            />
          </FieldGroup>
          <DateField
            label={typed.kind === "sold" ? t("leave.daySold") : typed.kind === "dead" ? t("leave.dayDead") : t("leave.day")}
            value={typed.day}
            onChange={(day) => type({ day }, ["day"])}
            error={problems.day ? t(`leave.errors.${problems.day}`) : undefined}
          />
        </BroughtIntoView>
        {isOwner && typed.kind === "sold" ? (
          <BroughtIntoView when={Boolean(problems.price || problems.received || problems.due)} className="gap-3">
            <CostField
              label={t("leave.price")}
              value={typed.price}
              onChange={(price) => type({ price }, ["price", "received"])}
              placeholder={t("leave.pricePlaceholder")}
              hint={t("leave.priceHint")}
              error={problems.price ? t(`leave.errors.${problems.price}`) : undefined}
            />
            {paidSince ? null : (
              <FieldGroup label={t("leave.paid")}>
                <SegmentedControl<"whole" | "part">
                  accessibilityLabel={t("leave.paid")}
                  segments={[
                    { value: "whole", label: t("leave.allPaid") },
                    { value: "part", label: t("leave.notAll") },
                  ]}
                  value={typed.paidWhole ? "whole" : "part"}
                  onChange={(paid) => type({ paidWhole: paid === "whole" }, ["price", "received"])}
                />
              </FieldGroup>
            )}
            {paidSince || !typed.paidWhole ? (
              <>
                <CostField
                  label={t("leave.received")}
                  value={typed.received}
                  onChange={(received) => type({ received }, ["received"])}
                  placeholder={t("leave.receivedPlaceholder")}
                  hint={[t("leave.receivedHint"), paidSince ? t("leave.paidSince", { amount: formatMoney(terms.paidSince, i18n.language) }) : null]
                    .filter(Boolean)
                    .join(" ")}
                  error={problems.received ? t(`leave.errors.${problems.received}`) : undefined}
                />
                <TextField
                  label={t("leave.buyer")}
                  optional
                  value={typed.buyer}
                  onChangeText={(buyer) => type({ buyer }, [])}
                  placeholder={t("leave.buyerPlaceholder")}
                  maxLength={longestBuyer}
                  autoCapitalize="words"
                  autoCorrect={false}
                  autoComplete="off"
                  returnKeyType="done"
                />
                <DateField
                  label={t("leave.due")}
                  optional
                  value={typed.due}
                  onChange={(due) => type({ due }, ["due"])}
                  hint={t("leave.dueHint")}
                  error={problems.due ? t(`leave.errors.${problems.due}`) : undefined}
                />
              </>
            ) : null}
          </BroughtIntoView>
        ) : null}
        {problems.form ? (
          <Banner tone="danger" icon="alert" text={t(problems.form === "saleChanged" ? "leave.saleChanged" : `leave.errors.${problems.form}`)} />
        ) : null}
        <View className="pt-1">
          <Button label={t("leave.save")} loading={saving} onPress={() => void save()} />
        </View>
      </AboveKeyboard>
      {gone ? <PutBack sheepId={profile.id} expectedSaleId={openedSaleId} tag={profile.tag} onDone={onDone} /> : null}
    </FormScrollView>
  );
}

// For what was recorded by mistake: the animal is alive again, in the flock.
// At the very end of the screen and never in one press, like deleting.
function PutBack({ sheepId, tag, expectedSaleId, onDone }: { sheepId: string; tag: string; expectedSaleId: string | null; onDone: () => void }) {
  const { t } = useTranslation("sheep");
  const { putBack } = useSheepWriter();
  const [asking, setAsking] = useState(false);
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState<"saleChanged" | "failed" | null>(null);
  const inFlight = useRef(false);

  const ask = () => {
    // The question opens at the end of the screen: the keyboard would be over it.
    Keyboard.dismiss();
    setFailed(null);
    setAsking(true);
  };

  const confirm = async () => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setWorking(true);
    const result = await putBack(sheepId, expectedSaleId);
    if (result.ok) {
      onDone();
      return;
    }
    inFlight.current = false;
    setWorking(false);
    setAsking(false);
    setFailed(result.error === "saleChanged" ? "saleChanged" : "failed");
  };

  if (!asking) {
    return (
      <View className="mt-6 gap-1 border-t border-line-strong pt-4">
        {failed ? <Banner tone="danger" icon="alert" text={t(failed === "saleChanged" ? "leave.saleChanged" : "leave.putBack.failed")} /> : null}
        <Button variant="ghost" label={t("leave.putBack.action")} onPress={ask} />
        <AppText variant="description" color="muted" className="text-center">
          {t("leave.putBack.hint")}
        </AppText>
      </View>
    );
  }
  return (
    // The question is taller than the button it takes the place of, at the end of the screen: it must be in view.
    <BroughtIntoView className="mt-6 border-t border-line-strong pt-4">
      <Card className="gap-3">
        <View className="flex-row items-center gap-3">
          <Badge tone="neutral" icon="sheep" />
          <View className="flex-1">
            <AppText variant="strong">{t("leave.putBack.question", { tag })}</AppText>
            <AppText variant="description" color="muted">
              {t("leave.putBack.text")}
            </AppText>
          </View>
        </View>
        <View className="flex-row flex-wrap gap-2.5">
          <Button className="grow" variant="soft" label={t("leave.putBack.keep")} disabled={working} onPress={() => setAsking(false)} />
          <Button className="grow" label={t("leave.putBack.confirm")} loading={working} onPress={confirm} />
        </View>
      </Card>
    </BroughtIntoView>
  );
}
