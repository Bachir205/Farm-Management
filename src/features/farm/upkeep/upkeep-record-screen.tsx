import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, View } from "react-native";

import { useFarm } from "@/features/farm/farm-context";
import { BesideTheCount } from "@/features/farm/feed/beside-the-count";
import { largestQuantity, quantityAsTyped, quantityFrom, quantityToType } from "@/features/farm/feed/feed-quantities";
import { orderOf, placeOnDay, type Side } from "@/features/farm/feed/stock-counts";
import { amountFrom, amountToType, CostField } from "@/features/farm/finance/cost-field";
import type { Cost } from "@/features/farm/finance/cost-records";
import { useCost } from "@/features/farm/finance/use-finance";
import { useAlert, useSayAlert } from "@/features/notifications/use-alert";
import { QuestionAtEnd } from "@/features/sheep/question-at-end";
import { SyncBanner } from "@/features/sync/sync-banner";
import { dayFromParts, dayOf, isEmptyDate, partsOfDay, type DateParts } from "@/lib/calendar-date";
import { newId } from "@/lib/db/new-id";
import { decimalSignOf, formatNearDay, formatNumber } from "@/lib/i18n/format";
import { useGoBack } from "@/lib/navigation";
import {
  AboveKeyboard,
  AppText,
  BackHeader,
  Banner,
  BroughtIntoView,
  Button,
  Card,
  DateField,
  EmptyState,
  FormScrollView,
  Screen,
  SwitchRow,
  TextField,
} from "@/lib/ui";

import { SupplyCountCorrection } from "./supply-count-screen";
import { upkeepIcons, upkeepPaths } from "./upkeep-paths";
import { emptiesEssential, longestUpkeepNotes, type UpkeepAct, type UpkeepEntry, type UpkeepRecordEntry } from "./upkeep-records";
import { actName, useQuantityWords, type PageKind } from "./upkeep-words";
import { useUpkeepEntry, useUpkeepRecordEntry, useUpkeepWriter } from "./use-upkeep";

type Problems = {
  quantity?: "quantityRequired" | "quantityInvalid" | "quantityTooLarge";
  day?: "dayRequired" | "dayInvalid" | "dayInFuture" | "beforeProblem";
  side?: "sideRequired";
  form?: "changed" | "unknown";
};

// What can be noted of each kind of entry from its page. The first is what an address without a word means.
const askedActs: Record<PageKind, readonly UpkeepAct[]> = {
  equipment: ["done", "problem", "repair"],
  cleaning: ["done"],
  supply: ["usage", "purchase"],
};

// What was done, what broke, what was repaired, bought or used, on a day: a new
// line of the history, with its entry (`item`) and what it says (`act`) in the
// address, or one that is corrected, with its id (`id`). The quantity of what
// was bought or used, the day, which is today unless another is typed, what a
// service, a repair or a purchase cost on the owner's phone, and notes.
export function UpkeepRecordScreen({ kind }: { kind: PageKind }) {
  const { t } = useTranslation("upkeep");
  const { t: tFeed } = useTranslation("feed");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const paths = upkeepPaths[kind];
  const goBack = useGoBack(paths.list);
  const { id, item, act } = useLocalSearchParams<{ id?: string | string[]; item?: string | string[]; act?: string | string[] }>();
  const recordId = typeof id === "string" && id !== "" ? id : null;
  const itemId = typeof item === "string" && item !== "" ? item : null;
  const askedAct = askedActs[kind].find((one) => one === act) ?? askedActs[kind][0];
  const [today] = useState(() => dayOf(new Date()));
  const record = useUpkeepRecordEntry(recordId);
  // Of a record that is corrected too: when its supply was counted last says what the record changes of what is left.
  const entry = useUpkeepEntry(recordId === null ? itemId : record && kind === "supply" ? record.item.id : null, today);
  const cost = useCost(recordId);
  // The record is being removed from this screen: it leaves the phone a moment
  // before the screen is left, and is then not "not found".
  const [removing, setRemoving] = useState(false);
  // What the form asks for now: without a connection, the line over it says that nothing was sent.
  const [asksAlert, setAsksAlert] = useState(false);

  const isReading = entry === undefined || (recordId !== null && (record === undefined || cost === undefined));
  const about = recordId === null ? entry : record?.item;
  const isGone = !isReading && (about == null || about.kind !== kind);
  const name = actName(kind, record?.act ?? askedAct);

  return (
    <Screen>
      <BackHeader
        title={record?.isCount ? tFeed("count.editTitle") : t(`record.${name}.${recordId ? "editTitle" : "title"}`)}
        subtitle={about?.name}
        backLabel={tCommon("back")}
        onBack={goBack}
      />
      <SyncBanner alertWaits={asksAlert} />
      {isReading || (isGone && removing) ? null : isGone || !about ? (
        <EmptyState icon={upkeepIcons[kind]} title={t("record.gone.title")} text={t("record.gone.text")}>
          <Button variant="soft" label={t(`${kind}.back`)} onPress={() => router.dismissTo(paths.list)} />
        </EmptyState>
      ) : record?.isCount ? (
        <SupplyCountCorrection key={record.id} count={record} onRemoving={setRemoving} onDone={goBack} />
      ) : (
        // The form keeps what is typed: a new reading does not take its place.
        <RecordForm
          key={recordId ?? "new"}
          itemId={about.id}
          act={record?.act ?? askedAct}
          name={name}
          unit={about.unit}
          today={today}
          supply={entry ?? null}
          editing={record ?? undefined}
          cost={cost ?? null}
          onAsksAlert={setAsksAlert}
          onRemoving={setRemoving}
          onDone={goBack}
        />
      )}
    </Screen>
  );
}

type RecordFormProps = {
  itemId: string;
  act: UpkeepAct;
  name: ReturnType<typeof actName>;
  // Of a supply: how it is counted, and what is left of it since its last count, which helps to note what comes next.
  unit: string | null;
  today: string;
  supply: Pick<UpkeepEntry, "stock" | "count" | "isEssential" | "neverStocked"> | null;
  // The record that is corrected. Without one the form notes a new one.
  editing?: UpkeepRecordEntry;
  // What it cost, on the owner's phone.
  cost: Cost | null;
  onAsksAlert: (asks: boolean) => void;
  onRemoving: (removing: boolean) => void;
  onDone: () => void;
};

function RecordForm({ itemId, act, name, unit, today, supply, editing, cost, onAsksAlert, onRemoving, onDone }: RecordFormProps) {
  const { t, i18n } = useTranslation("upkeep");
  const { t: tFeed } = useTranslation("feed");
  const { t: tNotifications } = useTranslation("notifications");
  const quantityWords = useQuantityWords();
  const { record, correctRecord, removeRecord } = useUpkeepWriter();
  // What is bought or used has a quantity: the rest is a day and a few words.
  const asksQuantity = act === "purchase" || act === "usage";
  const { farm } = useFarm();
  // What it cost is the owner's to say, of a service, of a repair and of a purchase.
  const asksCost = farm?.role === "owner" && (name === "service" || act === "repair" || act === "purchase");

  // As this form was opened with it: only what the person changed from here is theirs to write.
  const [opened] = useState(editing);
  // Most often it is noted the day it is done: today is there, to be changed.
  const [day, setDay] = useState<DateParts>(() => partsOfDay(editing ? editing.day : dayOf(new Date())));
  // As typed, with the comma or the point of the keyboard.
  const [quantity, setQuantity] = useState(() => (editing?.quantity == null ? "" : quantityToType(editing.quantity, decimalSignOf(i18n.language))));
  const [notes, setNotes] = useState(editing?.notes ?? "");
  // Of the day on which the supply was counted: whether it was before that or after it.
  const [side, setSide] = useState<Side>(editing?.place === "before" || editing?.place === "after" ? editing.place : "unsaid");
  // Of a problem alone.
  const [isUrgent, setUrgent] = useState(editing?.isUrgent ?? false);
  const [openedCost] = useState(cost);
  // Digits.
  const [typedCost, setTypedCost] = useState(() => amountToType(cost?.amount));
  const [problems, setProblems] = useState<Problems>({});
  const [saving, setSaving] = useState(false);
  // A second press that comes before the screen has drawn the first one must not save twice.
  const inFlight = useRef(false);

  const chosenDay = isEmptyDate(day) ? null : dayFromParts(day);
  const lastCount = supply?.count ?? null;
  // What was counted had it already, or it changes what is left. A record that nobody could place asks for an answer.
  const isUnplaced = editing?.place === "unknown" && chosenDay === editing.day;
  const beside = placeOnDay(lastCount, chosenDay, { side, today: isUnplaced ? "" : today });
  const left = editing ? null : (supply?.stock ?? null);
  // An urgent breakdown is asked for once: correcting it asks nobody again. And so is a supply
  // that the farm cannot do without, with the record that says that none of it is left.
  const isKnown = opened?.isUrgent === true;
  const usesUp = (typed: string) => act === "usage" && !editing && beside.place === "after" && supply !== null && emptiesEssential(supply, quantityFrom(typed));
  const isShortage = usesUp(quantity);
  const alert = useAlert((act === "problem" && isUrgent && !isKnown) || isShortage);
  const sayAlert = useSayAlert();
  const shortageWords = { off: null, on: "alert.nothingLeft", offline: "alert.nothingLeftOffline", alone: "alert.nothingLeftAlone" } as const;
  const shortage = isShortage ? shortageWords[alert.state] : null;

  const save = async () => {
    if (inFlight.current) {
      return;
    }
    const found: Problems = {};
    const typedDay = dayFromParts(day);
    // Days written this way compare as texts.
    if (typedDay === null || typedDay > dayOf(new Date())) {
      found.day = isEmptyDate(day) ? "dayRequired" : typedDay === null ? "dayInvalid" : "dayInFuture";
    }
    const typedQuantity = asksQuantity ? quantityFrom(quantity) : null;
    if (asksQuantity && (typedQuantity === null || typedQuantity > largestQuantity)) {
      found.quantity = quantity.trim() === "" ? "quantityRequired" : typedQuantity === null ? "quantityInvalid" : "quantityTooLarge";
    }
    if (asksQuantity && beside.asks && beside.place === "unknown") {
      found.side = "sideRequired";
    }
    if (typedDay === null || Object.keys(found).length > 0) {
      Keyboard.dismiss();
      setProblems(found);
      return;
    }
    setProblems({});

    inFlight.current = true;
    setSaving(true);
    // A correction says where it belongs only when that is another place, or another day.
    const isWhereItWas = opened !== undefined && typedDay === opened.day && (!beside.asks || beside.place === opened.place);
    const values = {
      day: typedDay,
      quantity: typedQuantity,
      ...(asksQuantity && !isWhereItWas ? { order: orderOf(beside, typedDay, today) } : {}),
      notes,
      ...(act === "problem" ? { isUrgent } : {}),
      ...(asksCost ? { cost: { amount: amountFrom(typedCost) } } : {}),
    };
    const seen = opened && { ...opened, ...(act === "problem" ? { isUrgent: opened.isUrgent ?? false } : {}) };
    const id = seen?.id ?? newId();
    const result = seen ? await correctRecord(seen.id, { ...values, opened: seen, openedCost }) : await record(itemId, act, values, id);
    inFlight.current = false;
    setSaving(false);

    if (!result.ok) {
      Keyboard.dismiss();
      setProblems(result.error === "beforeProblem" ? { day: "beforeProblem" } : { form: result.error === "changed" ? "changed" : "unknown" });
      return;
    }
    void sayAlert(alert.state, "upkeep_records", id);
    onDone();
  };

  return (
    <FormScrollView aboveTabBar contentContainerClassName="px-5 pb-6 pt-1.5">
      <AboveKeyboard className="gap-3">
        <BroughtIntoView className="gap-3">
          {asksQuantity ? (
            <TextField
              label={t("record.quantity")}
              variant="number"
              value={quantity}
              onChangeText={(typed) => {
                const next = quantityAsTyped(typed);
                setQuantity(next);
                setProblems((current) => ({ day: current.day }));
                onAsksAlert(usesUp(next));
              }}
              placeholder="0"
              keyboardType="decimal-pad"
              inputMode="decimal"
              // The one thing to say: the number keys are there when it opens.
              autoFocus={!editing}
              autoCorrect={false}
              autoComplete="off"
              returnKeyType="done"
              maxLength={9}
              trailing={
                <AppText variant="heading" color="muted" className="max-w-[45%] pr-2" numberOfLines={1}>
                  {unit}
                </AppText>
              }
              hint={
                left === null
                  ? undefined
                  : beside.place === "before" && lastCount
                    ? tFeed("count.place.keeps", {
                        left: quantityWords(Math.max(left, 0), unit),
                        date: formatNearDay(lastCount.day, i18n.language, today),
                      })
                    : t("left", { quantity: quantityWords(Math.max(left, 0), unit) })
              }
              error={problems.quantity ? t(`record.errors.${problems.quantity}`, { max: formatNumber(largestQuantity, i18n.language, 2) }) : undefined}
            />
          ) : null}
          {shortage ? <Banner tone="warn" icon="alert" text={tNotifications(shortage)} /> : null}
          <DateField
            label={t("record.day")}
            value={day}
            onChange={(changed) => {
              setDay(changed);
              setSide("unsaid");
              setProblems((current) => ({ quantity: current.quantity }));
            }}
            error={problems.day ? t(`record.errors.${problems.day}`) : undefined}
          />
          {asksQuantity && beside.asks && lastCount ? (
            <BesideTheCount
              count={lastCount}
              unit={unit ?? ""}
              today={today}
              place={beside.place}
              onChange={(said) => {
                setSide(said);
                setProblems(({ side: _said, ...others }) => others);
              }}
              isMissing={problems.side !== undefined}
            />
          ) : null}
        </BroughtIntoView>
        {asksCost ? <CostField value={typedCost} onChange={setTypedCost} /> : null}
        <TextField
          label={t(`record.${name}.notes`)}
          optional
          value={notes}
          onChangeText={(changed) => {
            setNotes(changed);
            // What was wrong with the day or the quantity still is.
            setProblems((current) => ({ day: current.day, quantity: current.quantity }));
          }}
          placeholder={t(`record.${name}.notesPlaceholder`)}
          // The day is there already: what is wrong with a tool is the thing to say.
          autoFocus={!editing && act === "problem"}
          maxLength={longestUpkeepNotes}
          multiline
          autoCapitalize="sentences"
        />
        {act === "problem" ? (
          <Card padding="tight">
            <SwitchRow
              title={t("record.urgent")}
              description={isUrgent && isKnown ? t("record.urgentStill") : alert.text}
              value={isUrgent}
              onChange={(urgent) => {
                setUrgent(urgent);
                onAsksAlert(urgent && !isKnown);
              }}
            />
            {alert.state === "on" ? (
              <AppText variant="description" className="pb-1 pt-0.5">
                {tNotifications("alert.call")}
              </AppText>
            ) : null}
          </Card>
        ) : null}
        {problems.form ? <Banner tone="danger" icon="alert" text={t(`record.errors.${problems.form}`)} /> : null}
        <View className="pt-1">
          <Button label={alert.saveLabel(t("record.save"))} loading={saving} onPress={() => void save()} />
        </View>
      </AboveKeyboard>
      {editing ? (
        <QuestionAtEnd
          action={t("record.remove.action")}
          hint={t("record.remove.hint")}
          question={t("record.remove.question")}
          text={t(asksQuantity ? "record.remove.stockText" : "record.remove.text")}
          keep={t("record.remove.keep")}
          confirm={t("record.remove.confirm")}
          failed={t("record.remove.failed")}
          icon="alert"
          onConfirm={async () => {
            onRemoving(true);
            if ((await removeRecord(editing.id)).ok) {
              onDone();
              return true;
            }
            onRemoving(false);
            return false;
          }}
        />
      ) : null}
    </FormScrollView>
  );
}
