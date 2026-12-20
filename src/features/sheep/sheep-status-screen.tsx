import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayFromParts, dayOf, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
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

import { highestPrice, type SheepLeaving, type SheepProfile } from "./sheep-records";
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
};

type Problems = {
  kind?: "kindRequired";
  day?: "dayRequired" | "dayInvalid" | "dayInFuture" | "dayBeforeBirth";
  form?: "unknown" | "saleChanged";
};

// As many digits as the highest price has.
const priceDigits = String(highestPrice).length;

// Recording that an animal was sold or died: it then leaves the flock and
// stays among the animals that are gone. Opened from the profile, with the
// animal's id in the address. For an animal that is already gone, the same
// screen corrects what was recorded, or puts the animal back in the flock.
export function SheepStatusScreen() {
  const { t } = useTranslation("sheep");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/animals");
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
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
        <StatusForm key={profile.id} profile={profile} onDone={goBack} />
      )}
    </Screen>
  );
}

function StatusForm({ profile, onDone }: { profile: SheepProfile; onDone: () => void }) {
  const { t } = useTranslation("sheep");
  const { farm } = useFarm();
  const { leave } = useSheepWriter();
  // The price of a sale is the owner's: a worker neither sees nor types one.
  const isOwner = farm?.role === "owner";
  const gone = profile.status !== "alive";
  const [openedSaleId] = useState(profile.saleId ?? null);

  const [typed, setTyped] = useState<Typed>(() => ({
    kind: profile.status === "alive" ? null : profile.status,
    // Most often it is recorded the day it happens: today is there, to be changed.
    day: partsOfDay(profile.status === "alive" ? dayOf(new Date()) : profile.leftOn),
    price: profile.salePrice === null ? "" : String(profile.salePrice),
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
      kind: typed.kind,
      day,
      salePrice: isOwner ? (typed.price === "" ? null : Number(typed.price)) : undefined,
    });
    inFlight.current = false;
    setSaving(false);

    if (!result.ok) {
      if (result.error === "dayBeforeBirth") {
        Keyboard.dismiss();
        setProblems({ day: "dayBeforeBirth" });
      } else {
        setProblems({ form: result.error === "saleChanged" ? "saleChanged" : "unknown" });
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
          <TextField
            label={t("leave.price")}
            optional
            value={typed.price}
            // Digits only: a price is a whole number of the farm's money.
            onChangeText={(price) => type({ price: price.replace(/\D/g, "").slice(0, priceDigits) }, [])}
            placeholder={t("leave.pricePlaceholder")}
            hint={t("leave.priceHint")}
            keyboardType="number-pad"
            autoCorrect={false}
            autoComplete="off"
            returnKeyType="done"
          />
        ) : null}
        {problems.form ? <Banner tone="danger" icon="alert" text={t(problems.form === "saleChanged" ? "leave.saleChanged" : "leave.errors.unknown")} /> : null}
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
