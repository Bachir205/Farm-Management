import type { Ref } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { decimalSignOf, formatNumber } from "@/lib/i18n/format";
import colors from "@/lib/theme/colors.json";
import { AppText, Button, FilterChips, Icon, SegmentedControl, TextField, type TextFieldInput } from "@/lib/ui";

import { amountAsTyped, amountIn, amountOf, type AmountProblem, type Measure, type Measured } from "./feed-amounts";
import type { FeedPack } from "./feed-packs";
import { largestQuantity, quantityAsTyped, quantityFrom, quantityToType, toHundredths } from "./feed-quantities";
import { eachOf, feedGroups, nobody, type FeedGroup, type GroupCounts } from "./feed-rations";
import type { MovementKind } from "./feed-records";
import { useFeedWords } from "./feed-words";

// What stands in the field, and how it is to be read.
export type TypedAmount = {
  // As typed, with the comma or the point of the keyboard.
  amount: string;
  measure: Measure;
  // For whom, when it is typed for each animal.
  group: FeedGroup;
  // What one pack holds this time, as typed. Null: what the feed says.
  packSize: string | null;
};

export const emptyAmount: TypedAmount = { amount: "", measure: "unit", group: "all", packSize: null };

export const measuredOf = ({ measure, group, packSize }: TypedAmount, pack: FeedPack | null, counts: GroupCounts = nobody): Measured => ({
  measure,
  packSize: packSize === null ? (pack?.size ?? null) : quantityFrom(packSize),
  animals: counts[group],
});

type AmountFieldProps = {
  kind: MovementKind;
  // The feed that was chosen. Null until there is one.
  feed: { unit: string; pack: FeedPack | null } | null;
  typed: TypedAmount;
  onType: (change: Partial<TypedAmount>) => void;
  // The flock, group by group. Null for a feed that is not for the sheep.
  counts: GroupCounts | null;
  // What is left of the feed without this entry. Null while it is not known.
  stock: number | null;
  // How much of it was given the last time.
  lastGiven?: number;
  problem?: AmountProblem;
  autoFocus?: boolean;
  inputRef?: Ref<TextFieldInput>;
};

// How much is bought or given: in the unit of the feed, in its packs, or for each animal, with
// what it comes to while it is typed. A press on one of the usual quantities fills it in.
export function AmountField({ kind, feed, typed, onType, counts, stock, lastGiven, problem, autoFocus = false, inputRef }: AmountFieldProps) {
  const { t, i18n } = useTranslation("feed");
  const words = useFeedWords();
  const decimalSign = decimalSignOf(i18n.language);
  const unit = feed?.unit ?? "?";
  const pack = feed?.pack ?? null;
  const measured = measuredOf(typed, pack, counts ?? nobody);
  const said = amountOf(typed.amount, measured);
  const quantity = "quantity" in said ? said.quantity : null;
  const canCountHeads = kind === "usage" && counts !== null && counts.all > 0;
  const forEach = typed.measure === "head";

  // The same quantity stays when it is counted another way, or for another group.
  const changeTo = (change: Partial<Pick<TypedAmount, "measure" | "group">>) => {
    const next = { ...typed, ...change };
    // So much for each ewe is what a person types: it stays when they look at the lambs.
    const amount = typed.measure === next.measure ? typed.amount : amountIn(typed.amount, measured, measuredOf(next, pack, counts ?? nobody), decimalSign);
    onType({ ...change, amount });
  };
  const fill = (measure: Measure, amount: number) => onType({ measure, amount: quantityToType(amount, decimalSign), packSize: null });

  const quick = [
    ...(lastGiven === undefined
      ? []
      : [{ key: "last", label: t("movement.quick.last", { quantity: words.quantity(lastGiven, unit) }), press: () => fill("unit", lastGiven) }]),
    ...(pack
      ? [
          { key: "half", label: t("movement.quick.half", { pack: words.onePack(pack) }), press: () => fill("pack", 0.5) },
          { key: "one", label: t("movement.quick.one", { pack: words.onePack(pack) }), press: () => fill("pack", 1) },
        ]
      : []),
  ];

  return (
    <View className="gap-3">
      {canCountHeads ? (
        <SegmentedControl
          accessibilityLabel={t("movement.way.label")}
          segments={[
            { value: "total", label: t("movement.way.total") },
            { value: "head", label: t("movement.way.head") },
          ]}
          value={forEach ? "head" : "total"}
          onChange={(way) => changeTo({ measure: way === "head" ? "head" : "unit" })}
        />
      ) : null}
      {forEach && counts ? (
        <View className="gap-1.5">
          <AppText variant="field">{t("movement.group")}</AppText>
          <FilterChips
            accessibilityLabel={t("movement.group")}
            filters={feedGroups.map((group) => ({ value: group, label: t(`movement.groups.${group}`), count: counts[group] }))}
            value={typed.group}
            onChange={(group) => changeTo({ group })}
          />
        </View>
      ) : pack ? (
        <SegmentedControl
          accessibilityLabel={t("movement.countIn")}
          segments={[
            { value: "pack", label: words.countedIn(pack) },
            { value: "unit", label: unit },
          ]}
          value={typed.measure}
          onChange={(measure) => changeTo({ measure: measure as Measure })}
        />
      ) : null}
      <View className="gap-2">
        <TextField
          ref={inputRef}
          label={t(forEach ? "movement.eachQuantity" : "movement.quantity")}
          variant="number"
          value={typed.amount}
          onChangeText={(text) => onType({ amount: amountAsTyped(text, typed.measure) })}
          placeholder="0"
          keyboardType="decimal-pad"
          inputMode="decimal"
          autoFocus={autoFocus}
          autoCorrect={false}
          autoComplete="off"
          returnKeyType="done"
          maxLength={10}
          trailing={
            <AppText variant="heading" color="muted" className="shrink pr-2">
              {typed.measure === "pack" && pack ? words.countedIn(pack) : unit}
            </AppText>
          }
          error={problem ? t(`movement.errors.${problem}`, { max: formatNumber(largestQuantity, i18n.language, 2) }) : undefined}
        />
        <AmountMeans kind={kind} unit={unit} pack={pack} typed={typed} measured={measured} quantity={quantity} counts={counts} stock={stock} />
        {kind === "usage" && feed && quick.length > 0 ? (
          <View className="flex-row flex-wrap gap-2" accessibilityLabel={t("movement.quick.label")}>
            {quick.map(({ key, label, press }) => (
              <Button key={key} variant="soft" size="small" label={label} onPress={press} />
            ))}
          </View>
        ) : null}
      </View>
      {kind === "purchase" && pack && typed.measure === "pack" ? (
        <TextField
          label={t("movement.packSize", { pack: words.onePack(pack) })}
          value={typed.packSize ?? quantityToType(pack.size, decimalSign)}
          onChangeText={(text) => onType({ packSize: quantityAsTyped(text) })}
          keyboardType="decimal-pad"
          inputMode="decimal"
          autoCorrect={false}
          autoComplete="off"
          returnKeyType="done"
          maxLength={9}
          hint={t("movement.packSizeHint")}
          trailing={
            <AppText variant="field" color="muted" className="shrink pr-2">
              {unit}
            </AppText>
          }
        />
      ) : null}
    </View>
  );
}

type AmountMeansProps = Pick<AmountFieldProps, "kind" | "counts" | "stock"> & {
  unit: string;
  pack: FeedPack | null;
  typed: TypedAmount;
  measured: Measured;
  // In the unit of the feed. Null while what is typed is none.
  quantity: number | null;
};

// What the number that is being typed comes to: in the unit of the feed, for each animal, and
// for what is left.
function AmountMeans({ kind, unit, pack, typed, measured, quantity, counts, stock }: AmountMeansProps) {
  const { t, i18n } = useTranslation("feed");
  const words = useFeedWords();
  const amount = quantityFrom(typed.amount, 3);
  const each = quantity !== null && kind === "usage" && typed.measure !== "head" && counts ? eachOf(quantity, counts.all) : null;
  const after = quantity === null || stock === null ? null : toHundredths(kind === "usage" ? stock - quantity : stock + quantity);
  // Down to a gram when it is little, as for minerals.
  const small = (value: number) => t("quantity", { quantity: formatNumber(value, i18n.language, value < 0.1 ? 3 : 2), unit });
  const lines = [
    quantity !== null && amount !== null && typed.measure === "pack" && pack
      ? t("movement.comesTo", { amount: words.packs(amount, pack), quantity: words.quantity(quantity, unit) })
      : null,
    quantity !== null && amount !== null && typed.measure === "head"
      ? t("movement.eachComesTo", { each: small(amount), count: measured.animals, quantity: words.quantity(quantity, unit) })
      : null,
    each !== null && counts ? t("movement.average", { quantity: small(each), count: counts.all }) : null,
  ].filter((line) => line !== null);

  return (
    <View className="gap-1" testID="amount-means">
      {lines.map((line) => (
        <AppText key={line} variant="description" color="muted">
          {line}
        </AppText>
      ))}
      {stock === null ? null : after === null ? (
        <AppText variant="description" color="muted">
          {t("movement.left", { quantity: words.both(stock, unit, pack) })}
        </AppText>
      ) : (
        <View className="flex-row items-center gap-1.5">
          {after < 0 && kind === "usage" ? <Icon name="alert" size={16} color={colors.warn} /> : null}
          <AppText variant="description" color={after < 0 && kind === "usage" ? "warn" : "ink"} className="shrink">
            {t(kind === "usage" ? "movement.leaves" : "movement.brings", { before: words.quantity(stock, unit), after: words.quantity(after, unit) })}
          </AppText>
        </View>
      )}
    </View>
  );
}
