import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { ConflictComparison } from "@/features/farm/conflict-comparison";
import type { Fact } from "@/features/farm/conflict-words";
import { useFarm } from "@/features/farm/farm-context";
import { amountFrom, amountToType, CostField } from "@/features/farm/finance/cost-field";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayFromParts, dayOf, emptyDate, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { formatCalendarDay, formatMoney, formatNearDay } from "@/lib/i18n/format";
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
  Row,
  Screen,
  SegmentedControl,
  Sheet,
  TextField,
  useToast,
  type Segment,
} from "@/lib/ui";

import { holdsSeen, saleHoldsOn, type SaleHold } from "./health-records";
import { longestBuyer } from "./sale-terms";
import type { SheepLeaving, SheepProfile } from "./sheep-records";
import { titleOf } from "./sheep-words";
import { useSheepProfile, useSheepWriter } from "./use-flock";
import { useSheepHealth } from "./use-health";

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
  form?: "unknown" | "saleChanged";
};

// What the form starts with, or starts again with once somebody else has changed the sale.
const typedOf = (profile: SheepProfile, isSale: boolean): Typed => ({
  kind: profile.status !== "alive" ? profile.status : isSale ? "sold" : null,
  // Most often it is recorded the day it happens: today is there, to be changed.
  day: partsOfDay(profile.status === "alive" ? dayOf(new Date()) : profile.leftOn),
  price: amountToType(profile.salePrice),
  paidWhole: profile.saleTerms === undefined,
  received: amountToType(profile.saleTerms?.received || null),
  buyer: profile.saleTerms?.buyer ?? "",
  due: profile.saleTerms?.due ? partsOfDay(profile.saleTerms.due) : emptyDate,
});

// Recording that an animal was sold or died: it then leaves the flock and
// stays among the animals that are gone. Opened from the profile, with the
// animal's id in the address, or from the money of the farm, where it is known
// to be a sale (`kind`). A sale on a day on which the care of the animal holds it back is
// looked at before it is recorded. For an animal that is already gone, the same screen
// corrects what was recorded, reverses the sale, or takes a death back.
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
  const router = useRouter();
  const { farm } = useFarm();
  const { leave } = useSheepWriter();
  // The price of a sale is the owner's: a worker neither sees nor types one.
  const isOwner = farm?.role === "owner";
  const gone = profile.status !== "alive";
  // The animal as this form was opened with it, or as the person has looked at it since: only what
  // they change from there is written.
  const [opened, setOpened] = useState(profile);
  const openedSaleId = opened.saleId ?? null;
  const terms = profile.saleTerms;
  // The buyer has paid something since the day of the sale: that it was paid whole then cannot be said any more.
  const paidSince = terms !== undefined && terms.payments > 0;

  const [typed, setTyped] = useState<Typed>(() => typedOf(profile, isSale));
  const [problems, setProblems] = useState<Problems>({});
  const [saving, setSaving] = useState(false);
  // Somebody else changed the sale meanwhile: what was typed waits beside what there is by now.
  const [conflict, setConflict] = useState<"changed" | "paidSince" | null>(null);
  const [isKept, setKept] = useState(false);

  // What holds the animal back on the day that is typed, worked out anew with each change of it.
  // The day of a sale that is recorded already was looked at then.
  const { records } = useSheepHealth(profile.id);
  const typedDay = isEmptyDate(typed.day) ? null : dayFromParts(typed.day);
  const isNewDay = opened.status !== "sold" || opened.leftOn !== typedDay;
  const holds = typed.kind === "sold" && typedDay !== null && isNewDay && records ? saleHoldsOn(records, typedDay) : [];
  const [isReviewing, setReviewing] = useState(false);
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

  // `hasLooked` once the person has seen what holds the animal back, and says that it was sold all the same.
  const save = async (hasLooked = false) => {
    if (inFlight.current) {
      return;
    }
    const day = typedDay;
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
    if (holds.length > 0 && !hasLooked) {
      Keyboard.dismiss();
      setReviewing(true);
      return;
    }

    inFlight.current = true;
    setSaving(true);
    const result = await leave(profile.id, {
      expectedSaleId: openedSaleId,
      opened,
      kind: typed.kind,
      day,
      ...(holds.length > 0 ? { holdsSeen: holdsSeen(holds) } : {}),
      ...(isOwner ? { salePrice: price, terms: partly ? { received, buyer: typed.buyer, due } : null } : {}),
    });
    inFlight.current = false;
    setSaving(false);

    if (!result.ok) {
      Keyboard.dismiss();
      setKept(false);
      if (result.error === "dayBeforeBirth") {
        setProblems({ day: "dayBeforeBirth" });
      } else if (result.error === "hold") {
        // A care that came in the meantime: it is looked at as well.
        setReviewing(true);
      } else if (result.error === "changed" || result.error === "paidSince" || (result.error === "saleChanged" && openedSaleId !== (profile.saleId ?? null))) {
        setConflict(result.error === "paidSince" ? "paidSince" : "changed");
      } else {
        setProblems({ form: result.error === "saleChanged" ? "saleChanged" : "unknown" });
      }
      return;
    }
    onDone();
  };
  // The latest version was looked at: from here on the person answers to that one.
  const settle = (keepsMine: boolean) => {
    setOpened(profile);
    setConflict(null);
    setProblems({});
    setKept(keepsMine);
    if (!keepsMine) {
      setTyped(typedOf(profile, isSale));
    }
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
          {holds.length > 0 ? <HoldBanner hold={holds[0]} onPress={() => setReviewing(true)} /> : null}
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
        {problems.form === "saleChanged" ? (
          <Banner tone="danger" icon="alert" text={t("leave.saleChanged")} onPress={() => router.push("/")} />
        ) : problems.form ? (
          <Banner tone="danger" icon="alert" text={t("leave.errors.unknown")} />
        ) : null}
        {conflict ? (
          <SaleConflict cause={conflict} typed={typed} latest={profile} wasDeath={opened.status === "dead"} isOwner={isOwner} onSettle={settle} />
        ) : (
          <View className="gap-2 pt-1">
            {isKept ? <Banner tone="neutral" icon="info" text={t("leave.conflict.kept")} /> : null}
            <Button label={t(holds.length > 0 ? "leave.hold.review" : "leave.save")} loading={saving} onPress={() => void save()} />
            {holds.length > 0 ? (
              <AppText variant="description" color="muted" className="text-center">
                {t("leave.hold.already")}
              </AppText>
            ) : null}
          </View>
        )}
      </AboveKeyboard>
      {gone && !conflict ? <WayBack profile={profile} expectedSaleId={openedSaleId} isOwner={isOwner} onDone={onDone} /> : null}
      <HoldSheet
        visible={isReviewing && holds.length > 0}
        holds={holds}
        day={typedDay ?? ""}
        onClose={() => setReviewing(false)}
        onOpenCare={(recordId) => {
          setReviewing(false);
          router.push({ pathname: "/animals/sheep/health", params: { id: profile.id, record: recordId } });
        }}
        onRecord={() => {
          setReviewing(false);
          void save(true);
        }}
      />
    </FormScrollView>
  );
}

// Under the day that is typed: until when the animal must not be sold, that day included, and
// which care says so. A press leads to all of it.
function HoldBanner({ hold, onPress }: { hold: SaleHold; onPress: () => void }) {
  const { t, i18n } = useTranslation("sheep");
  const today = dayOf(new Date());
  const date = formatNearDay(hold.day, i18n.language, today);

  return (
    <Banner
      tone="danger"
      icon="alert"
      title={hold.until === null ? t("health.doNotSell") : t("health.saleHold", { date: formatNearDay(hold.until, i18n.language, today) })}
      text={t(hold.isUnsure ? "leave.hold.unsure" : "leave.hold.check", { date, title: hold.title })}
      onPress={onPress}
    />
  );
}

type HoldSheetProps = {
  visible: boolean;
  holds: readonly SaleHold[];
  // The day of the sale that is typed.
  day: string;
  onClose: () => void;
  onOpenCare: (recordId: string) => void;
  onRecord: () => void;
};

// What holds the animal back on the day of the sale, care by care, before that sale is recorded.
// It is not made right by a press: only a sale that has taken place already is recorded, as such.
function HoldSheet({ visible, holds, day, onClose, onOpenCare, onRecord }: HoldSheetProps) {
  const { t, i18n } = useTranslation("sheep");
  const { t: tCommon } = useTranslation("common");
  const today = dayOf(new Date());
  const date = (value: string) => formatNearDay(value, i18n.language, today);

  return (
    <Sheet visible={visible} onClose={onClose} title={t("leave.hold.title")} closeLabel={tCommon("close")}>
      <View className="gap-3" testID="sale-hold">
        <AppText variant="strong">{t("leave.hold.soldOn", { date: day && formatCalendarDay(day, i18n.language) })}</AppText>
        {holds.map((hold) => (
          <Row
            key={hold.recordId}
            leading={<Badge tone="danger" icon="syringe" />}
            title={`${hold.title} · ${date(hold.day)}`}
            description={[hold.until === null ? null : t("health.saleHold", { date: date(hold.until) }), hold.isUnsure ? t("health.reviewTitle") : null]
              .filter((part) => part !== null)
              .join(" · ")}
            onPress={() => onOpenCare(hold.recordId)}
          />
        ))}
        <AppText>{t("leave.hold.text")}</AppText>
        <View className="gap-2 pt-1">
          <Button label={t("leave.hold.changeDay")} onPress={onClose} />
          <Button variant="danger" label={t("leave.hold.record")} onPress={onRecord} />
        </View>
      </View>
    </Sheet>
  );
}

type SaleConflictProps = {
  cause: "changed" | "paidSince";
  typed: Typed;
  // The animal as this phone has it by now.
  latest: SheepProfile;
  wasDeath: boolean;
  isOwner: boolean;
  onSettle: (keepsMine: boolean) => void;
};

// What was typed beside the latest version, once somebody else has changed it: nothing was saved,
// and nothing that was typed is lost. The person says which of the two they go on with.
function SaleConflict({ cause, typed, latest, wasDeath, isOwner, onSettle }: SaleConflictProps) {
  const { t, i18n } = useTranslation("sheep");
  const { t: tSync } = useTranslation("sync");
  const facts = useSaleFacts();
  const isDeath = wasDeath && latest.status !== "sold";

  return (
    <BroughtIntoView className="gap-3">
      <View testID="sale-conflict" className="gap-3">
        <Banner
          tone="danger"
          icon="alert"
          title={t(cause === "paidSince" ? "leave.conflict.paidSince" : isDeath ? "leave.conflict.changedDeath" : "leave.conflict.changed")}
          text={t("leave.conflict.text")}
        />
        <Card>
          <ConflictComparison
            titles={{ mine: t("leave.conflict.mine"), farm: t("leave.conflict.latest") }}
            facts={facts(typed, latest, isOwner, i18n.language, tSync("compare.none"))}
          />
        </Card>
        <View className="flex-row flex-wrap gap-2.5">
          <Button className="grow" variant="soft" label={t("leave.conflict.keepMine")} onPress={() => onSettle(true)} />
          <Button className="grow" label={t("leave.conflict.takeLatest")} onPress={() => onSettle(false)} />
        </View>
      </View>
    </BroughtIntoView>
  );
}

// The two versions of a sale, or of a death, fact by fact. Of a worker's phone, without a word of money.
function useSaleFacts() {
  const { t } = useTranslation("sheep");
  const { t: tSync } = useTranslation("sync");

  return (typed: Typed, latest: SheepProfile, isOwner: boolean, language: string, none: string): Fact[] => {
    const day = (value: string | null) => (value === null ? none : formatCalendarDay(value, language));
    const money = (amount: number | null) => (amount === null ? none : formatMoney(amount, language));
    const status = (kind: Kind | "alive" | null) =>
      kind === null ? none : kind === "alive" ? t("leave.conflict.inFlock") : t(`profile.status.${latest.sex}.${kind}`);
    const fact = (label: string, mine: string, farm: string): Fact => ({ label, mine, farm, differs: mine !== farm });
    const facts = [
      fact(t("leave.conflict.status"), status(typed.kind), status(latest.status)),
      fact(t("leave.day"), day(isEmptyDate(typed.day) ? null : dayFromParts(typed.day)), day(latest.leftOn)),
    ];
    if (!isOwner || (typed.kind !== "sold" && latest.status !== "sold")) {
      return facts;
    }
    const isPart = typed.kind === "sold" && !typed.paidWhole;
    const terms = latest.saleTerms;
    const received = (whole: boolean, amount: number | null) => (whole ? t("leave.allPaid") : money(amount ?? 0));
    return [
      ...facts,
      fact(t("leave.price"), money(typed.kind === "sold" ? amountFrom(typed.price) : null), money(latest.salePrice)),
      fact(t("leave.received"), received(!isPart, amountFrom(typed.received)), received(!terms, terms?.received ?? null)),
      ...(terms && terms.payments > 0 ? [fact(tSync("compare.facts.paidSince"), none, money(terms.paidSince))] : []),
      ...(isPart || terms
        ? [
            fact(t("leave.buyer"), (isPart && typed.buyer.trim()) || none, terms?.buyer ?? none),
            fact(t("leave.due"), day(isPart && !isEmptyDate(typed.due) ? dayFromParts(typed.due) : null), day(terms?.due ?? null)),
          ]
        : []),
    ];
  };
}

type WayBackProps = {
  profile: SheepProfile;
  expectedSaleId: string | null;
  isOwner: boolean;
  onDone: () => void;
};

// For what was recorded by mistake, at the very end of the screen and never in one press: a sale
// that is reversed, or a death that is taken back. The two are not the same thing, and are asked in
// their own words. Of a sale the owner also reads what becomes of its price and of its payments.
function WayBack({ profile, expectedSaleId, isOwner, onDone }: WayBackProps) {
  const { t, i18n } = useTranslation("sheep");
  const router = useRouter();
  const say = useToast();
  const { putBack } = useSheepWriter();
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState<"saleChanged" | "failed" | null>(null);
  const inFlight = useRef(false);

  const isSale = profile.status === "sold";
  const about = isSale ? "leave.reverse" : "leave.undoDeath";
  const animal = titleOf(profile);
  const terms = isOwner ? profile.saleTerms : undefined;
  const money = (amount: number) => formatMoney(amount, i18n.language);
  // What was received on the day of the sale. Of one that was paid whole, all of it.
  const received = !isOwner || profile.salePrice === null ? 0 : terms ? terms.received : profile.salePrice;
  const paidSince = terms && terms.payments > 0 ? { amount: money(terms.paidSince), count: terms.payments } : null;

  const confirm = async () => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setAsking(false);
    const result = await putBack(profile.id, expectedSaleId);
    inFlight.current = false;
    if (!result.ok) {
      setFailed(result.error === "saleChanged" ? "saleChanged" : "failed");
      return;
    }
    say(
      isSale && paidSince
        ? {
            text: t("leave.reverse.doneToReview", { amount: paidSince.amount }),
            action: { label: t("leave.reverse.openReview"), onPress: () => router.push("/farm/finance/missing", { withAnchor: true }) },
          }
        : { text: t(`${about}.done`, { animal }) },
    );
    onDone();
  };

  return (
    <View className="mt-6 gap-1 border-t border-line-strong pt-4">
      {failed ? (
        <Banner
          tone="danger"
          icon="alert"
          text={t(failed === "saleChanged" ? "leave.saleChanged" : `${about}.failed`)}
          onPress={failed === "saleChanged" ? () => router.push("/") : undefined}
        />
      ) : null}
      <Button
        variant="ghost"
        label={t(`${about}.action`, { tag: profile.tag })}
        onPress={() => {
          Keyboard.dismiss();
          setFailed(null);
          setAsking(true);
        }}
      />
      <AppText variant="description" color="muted" className="text-center">
        {t(`${about}.hint`)}
      </AppText>
      <WayBackSheet
        visible={asking}
        title={t(`${about}.question`, { tag: profile.tag })}
        keep={t(`${about}.keep`)}
        confirm={t(`${about}.confirm`)}
        onClose={() => setAsking(false)}
        onConfirm={() => void confirm()}>
        <AppText>{t(`${about}.text`, { animal, date: profile.leftOn === null ? "" : formatCalendarDay(profile.leftOn, i18n.language) })}</AppText>
        {isSale && isOwner ? (
          <AppText>
            {[
              profile.salePrice === null ? t("leave.reverse.noPrice") : t("leave.reverse.price", { price: money(profile.salePrice) }),
              received > 0 ? t("leave.reverse.received", { amount: money(received) }) : null,
            ]
              .filter((part) => part !== null)
              .join(" ")}
          </AppText>
        ) : null}
        {isSale && paidSince ? (
          <Banner tone="warn" icon="alert" title={t("leave.reverse.toReviewTitle")} text={t("leave.reverse.toReview", paidSince)} />
        ) : null}
      </WayBackSheet>
    </View>
  );
}

type WayBackSheetProps = {
  visible: boolean;
  title: string;
  keep: string;
  confirm: string;
  onClose: () => void;
  onConfirm: () => void;
  children: ReactNode;
};

function WayBackSheet({ visible, title, keep, confirm, onClose, onConfirm, children }: WayBackSheetProps) {
  const { t: tCommon } = useTranslation("common");

  return (
    <Sheet visible={visible} onClose={onClose} title={title} closeLabel={tCommon("close")}>
      <View className="gap-3" testID="way-back">
        {children}
        <View className="flex-row flex-wrap gap-2.5 pt-1">
          <Button className="grow" label={keep} onPress={onClose} />
          <Button className="grow" variant="danger" label={confirm} onPress={onConfirm} />
        </View>
      </View>
    </Sheet>
  );
}
