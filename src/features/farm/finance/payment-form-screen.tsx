import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, ScrollView, View } from "react-native";

import { QuestionAtEnd } from "@/features/sheep/question-at-end";
import { titleOf } from "@/features/sheep/sheep-words";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayFromParts, dayOf, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { formatCalendarDay, formatMoney } from "@/lib/i18n/format";
import { useGoBack } from "@/lib/navigation";
import { AboveKeyboard, AppText, BackHeader, Banner, BroughtIntoView, Button, Card, DateField, EmptyState, FormScrollView, Screen, TextField } from "@/lib/ui";

import { amountFrom, amountToType, CostField } from "./cost-field";
import { debtsOf, longestEntryNotes, owedInAll, type FinanceResult, type LoosePayment, type Payment, type Sale } from "./finance-records";
import { inOneLine } from "./finance-words";
import { OwnerOnly } from "./owner-only";
import { useFinanceWriter, useSales } from "./use-finance";

type Problems = {
  amount?: "amountRequired" | "tooMuch";
  day?: "dayRequired" | "dayInvalid" | "dayInFuture" | "beforeSale";
  form?: "changed" | "unknown";
};

// What a buyer pays after the day of the sale: a new payment, for one sale (`sale`,
// the animal) or for all that a buyer owes (`of`, see debtsOf), or one that is
// corrected (`id`). One whose sale was taken back asks what it is now.
export function PaymentFormScreen() {
  return (
    <OwnerOnly>
      <PaymentPage />
    </OwnerOnly>
  );
}

function PaymentPage() {
  const { t } = useTranslation("finance");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const goBack = useGoBack("/farm/finance");
  const { id, sale: ofSale, of: ofBuyer } = useLocalSearchParams<{ id?: string | string[]; sale?: string | string[]; of?: string | string[] }>();
  const paymentId = typeof id === "string" && id !== "" ? id : null;
  const read = useSales();
  const [removing, setRemoving] = useState(false);

  const loose = read?.loose.find((payment) => payment.id === paymentId);
  const itsSale = read?.sales.find((sale) => sale.payments.some((payment) => payment.id === paymentId));
  const editing = itsSale?.payments.find((payment) => payment.id === paymentId);
  // The sales a new payment is for, the oldest first.
  const [first] = useState(() => ({ ofSale, ofBuyer }));
  const sales: readonly Sale[] = editing
    ? itsSale
      ? [itsSale]
      : []
    : ((first.ofSale
        ? read?.sales.filter((sale) => sale.sheep.id === first.ofSale && sale.owed > 0)
        : read && debtsOf(read.sales).find((debt) => debt.key === first.ofBuyer)?.sales) ?? []);
  const isGone = paymentId ? !editing && !loose : sales.length === 0;
  const buyer = sales[0]?.buyer?.trim();
  const subtitle = inOneLine([buyer, sales.length === 1 && titleOf(sales[0].sheep)]) || undefined;

  return (
    <Screen>
      <BackHeader title={t(paymentId ? "payment.editTitle" : "payment.title")} subtitle={subtitle} backLabel={tCommon("back")} onBack={goBack} />
      <SyncBanner />
      {!read || (isGone && removing) ? null : loose?.isChecking ? (
        <SaleNotHereYet payment={loose} />
      ) : loose ? (
        <WithoutItsSale
          payment={loose}
          owed={read.sales.find((sale) => sale.termsId === loose.currentTerms)?.owed ?? 0}
          onRemoving={setRemoving}
          onDone={goBack}
        />
      ) : isGone ? (
        <EmptyState icon="wallet" title={t(paymentId ? "payment.gone.title" : "sale.allPaid")} text={paymentId ? t("payment.gone.text") : undefined}>
          <Button variant="soft" label={t("payment.gone.back")} onPress={() => router.dismissTo("/farm/finance")} />
        </EmptyState>
      ) : (
        // The form keeps what is typed: a new reading does not take its place.
        <PaymentForm key={paymentId ?? "new"} sales={sales} editing={editing} onSaving={setRemoving} onDone={goBack} />
      )}
    </Screen>
  );
}

type PaymentFormProps = {
  sales: readonly Sale[];
  // The payment that is corrected. Without one the form notes a new one.
  editing?: Payment;
  // Once it is saved, the sales are no longer owed a moment before the screen is left.
  onSaving: (saving: boolean) => void;
  onDone: () => void;
};

function PaymentForm({ sales, editing, onSaving, onDone }: PaymentFormProps) {
  const { t, i18n } = useTranslation("finance");
  const { pay, correctPayment, remove } = useFinanceWriter();
  const money = (amount: number) => formatMoney(amount, i18n.language);

  // As this form was opened with it: only what the person changed from here is theirs to write.
  const [opened] = useState(editing);
  const [amount, setAmount] = useState(() => amountToType(editing?.amount));
  const [day, setDay] = useState<DateParts>(() => partsOfDay(editing ? editing.day : dayOf(new Date())));
  const [notes, setNotes] = useState(editing?.notes ?? "");
  const [problems, setProblems] = useState<Problems>({});
  const [saving, setSaving] = useState(false);
  // A second press that comes before the screen has drawn the first one must not save twice.
  const inFlight = useRef(false);

  // What this payment can be at most: what is owed, with what it has paid of it already.
  const most = owedInAll(sales) + (opened?.amount ?? 0);

  const save = async () => {
    if (inFlight.current) {
      return;
    }
    const found: Problems = {};
    const typedAmount = amountFrom(amount);
    if (!typedAmount) {
      found.amount = "amountRequired";
    } else if (typedAmount > most) {
      found.amount = "tooMuch";
    }
    const typedDay = isEmptyDate(day) ? null : dayFromParts(day);
    if (typedDay === null) {
      found.day = isEmptyDate(day) ? "dayRequired" : "dayInvalid";
    } else if (typedDay > dayOf(new Date())) {
      // Days written this way compare as texts.
      found.day = "dayInFuture";
    } else if (sales.some((sale) => typedDay < sale.day)) {
      found.day = "beforeSale";
    }
    if (!typedAmount || typedDay === null || Object.keys(found).length > 0) {
      Keyboard.dismiss();
      setProblems(found);
      return;
    }
    setProblems({});

    inFlight.current = true;
    setSaving(true);
    onSaving(true);
    const values = { amount: typedAmount, day: typedDay, notes };
    const result: FinanceResult = opened ? await correctPayment(opened.id, { ...values, opened }) : await pay(sales, values);
    inFlight.current = false;
    setSaving(false);

    if (!result.ok) {
      onSaving(false);
      Keyboard.dismiss();
      setProblems(
        result.error === "tooMuch"
          ? { amount: "tooMuch" }
          : result.error === "beforeSale"
            ? { day: "beforeSale" }
            : { form: result.error === "changed" ? "changed" : "unknown" },
      );
      return;
    }
    onDone();
  };

  return (
    <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
      <AboveKeyboard className="gap-3">
        <BroughtIntoView when={Object.keys(problems).length > 0} className="gap-3">
          <View className="gap-2">
            <CostField
              label={t("payment.amount")}
              optional={false}
              variant="number"
              value={amount}
              onChange={(typed) => {
                setAmount(typed);
                setProblems((current) => ({ day: current.day }));
              }}
              placeholder="0"
              hint={sales.length > 1 ? t("payment.oldestFirst") : ""}
              // The one number this screen asks: the number keys are there when it opens.
              autoFocus={!editing}
              trailing={
                <AppText variant="heading" color="muted" className="pr-2">
                  FCFA
                </AppText>
              }
              error={problems.amount ? t(`payment.errors.${problems.amount}`, { amount: money(most) }) : undefined}
            />
            {most > 0 ? (
              <Button
                variant="soft"
                size="small"
                className="self-start"
                label={t("payment.all", { amount: money(most) })}
                onPress={() => {
                  setAmount(amountToType(most));
                  setProblems((current) => ({ day: current.day }));
                }}
              />
            ) : null}
          </View>
          <DateField
            label={t("payment.day")}
            value={day}
            onChange={(changed) => {
              setDay(changed);
              setProblems((current) => ({ amount: current.amount }));
            }}
            error={problems.day ? t(`payment.errors.${problems.day}`) : undefined}
          />
        </BroughtIntoView>
        <TextField
          label={t("payment.notes")}
          optional
          value={notes}
          onChangeText={(changed) => {
            setNotes(changed);
            setProblems((current) => ({ day: current.day, amount: current.amount }));
          }}
          placeholder={t("payment.notesPlaceholder")}
          maxLength={longestEntryNotes}
          multiline
          autoCapitalize="sentences"
        />
        {problems.form ? <Banner tone="danger" icon="alert" text={t(`payment.errors.${problems.form}`)} /> : null}
        <View className="pt-1">
          <Button label={t("payment.save")} loading={saving} onPress={() => void save()} />
        </View>
      </AboveKeyboard>
      {editing ? <RemovePayment payment={editing} onRemoving={onSaving} onRemove={remove} onDone={onDone} /> : null}
    </FormScrollView>
  );
}

type RemovePaymentProps = {
  payment: Payment;
  onRemoving: (removing: boolean) => void;
  onRemove: (id: string) => Promise<FinanceResult>;
  onDone: () => void;
};

function RemovePayment({ payment, onRemoving, onRemove, onDone }: RemovePaymentProps) {
  const { t, i18n } = useTranslation("finance");

  return (
    <QuestionAtEnd
      action={t("payment.remove.action")}
      hint={t("payment.remove.hint")}
      question={t("payment.remove.question", { amount: formatMoney(payment.amount, i18n.language) })}
      text={t("payment.remove.text")}
      keep={t("payment.remove.keep")}
      confirm={t("payment.remove.confirm")}
      failed={t("payment.remove.failed")}
      icon="alert"
      onConfirm={async () => {
        onRemoving(true);
        if ((await onRemove(payment.id)).ok) {
          onDone();
          return true;
        }
        onRemoving(false);
        return false;
      }}
    />
  );
}

// A payment whose sale this phone has not read yet: it may only be on its way. There is
// nothing to say of it before the phone has, so nothing is asked.
function SaleNotHereYet({ payment }: { payment: LoosePayment }) {
  const { t, i18n } = useTranslation("finance");

  return (
    <ScrollView contentContainerClassName="gap-3 px-5 pb-6 pt-1.5">
      <Card className="gap-3" testID="payment-to-check">
        <AppText variant="strong">{t("payment.checking.title", { tag: payment.sheep.tag })}</AppText>
        <AppText variant="body">
          {t("payment.checking.text", { amount: formatMoney(payment.amount, i18n.language), date: formatCalendarDay(payment.day, i18n.language) })}
        </AppText>
        <Banner tone="neutral" icon="clock" text={t("payment.checking.wait")} />
      </Card>
    </ScrollView>
  );
}

// A payment whose sale was taken back. It counts nowhere until the owner says
// what it is: an income all the same, for the sale the animal has now, or
// nothing, as the money was given back.
type WithoutItsSaleProps = {
  payment: LoosePayment;
  // What is owed of the sale the animal has now.
  owed: number;
  onRemoving: (removing: boolean) => void;
  onDone: () => void;
};

function WithoutItsSale({ payment, owed, onRemoving, onDone }: WithoutItsSaleProps) {
  const { t, i18n } = useTranslation("finance");
  const { settle, remove } = useFinanceWriter();
  const [busy, setBusy] = useState<"sale" | "income" | "remove" | null>(null);
  const [problem, setProblem] = useState<Exclude<FinanceResult, { ok: true }>["error"] | null>(null);

  const run = async (what: "sale" | "income" | "remove", work: () => Promise<FinanceResult>) => {
    if (busy) {
      return;
    }
    setBusy(what);
    setProblem(null);
    onRemoving(true);
    const result = await work();
    if (result.ok) {
      onDone();
      return;
    }
    onRemoving(false);
    setBusy(null);
    setProblem(result.error);
  };
  const { currentTerms } = payment;

  return (
    <ScrollView contentContainerClassName="gap-3 px-5 pb-6 pt-1.5">
      <Card className="gap-3" testID="loose-payment">
        <AppText variant="strong">{t("payment.loose.title", { tag: payment.sheep.tag })}</AppText>
        <AppText variant="body">
          {t("payment.loose.text", { amount: formatMoney(payment.amount, i18n.language), date: formatCalendarDay(payment.day, i18n.language) })}
        </AppText>
        {payment.notes ? (
          <AppText variant="description" color="muted">
            {payment.notes}
          </AppText>
        ) : null}
        {problem ? (
          <Banner
            tone="danger"
            icon="alert"
            text={t(`payment.errors.${problem === "notHere" ? "unknown" : problem}`, { amount: formatMoney(owed, i18n.language) })}
          />
        ) : null}
        {currentTerms ? (
          <Button
            label={t("payment.loose.forSale")}
            loading={busy === "sale"}
            disabled={busy !== null && busy !== "sale"}
            onPress={() => void run("sale", () => settle(payment.id, currentTerms))}
          />
        ) : null}
        <Button
          variant={currentTerms ? "soft" : "primary"}
          label={t("payment.loose.asIncome")}
          loading={busy === "income"}
          disabled={busy !== null && busy !== "income"}
          onPress={() => void run("income", () => settle(payment.id, null))}
        />
        <View className="gap-1 border-t border-line pt-3">
          <Button
            variant="danger"
            label={t("payment.remove.action")}
            loading={busy === "remove"}
            disabled={busy !== null && busy !== "remove"}
            onPress={() => void run("remove", () => remove(payment.id))}
          />
          <AppText variant="description" color="muted" className="text-center">
            {t("payment.loose.removeText")}
          </AppText>
        </View>
      </Card>
    </ScrollView>
  );
}
