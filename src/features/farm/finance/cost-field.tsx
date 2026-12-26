import { useTranslation } from "react-i18next";

import { TextField, type TextFieldProps } from "@/lib/ui";

import { highestCost } from "../feed/feed-records";

// As many digits as the highest amount has.
const digits = String(highestCost).length;

// Keeps what can be part of an amount while it is typed: digits. It is a whole number of the farm's money.
export const amountAsTyped = (text: string) => text.replace(/\D/g, "").slice(0, digits);
// The amount that was typed. Null for nothing typed.
export const amountFrom = (typed: string) => (typed === "" ? null : Number(typed));
export const amountToType = (amount: number | null | undefined) => (amount == null ? "" : String(amount));

type CostFieldProps = Pick<TextFieldProps, "error" | "hint" | "optional" | "placeholder" | "autoFocus" | "variant" | "trailing" | "ref"> & {
  // "Cost", unless the form says it otherwise.
  label?: string;
  value: string;
  onChange: (typed: string) => void;
};

// An amount of money, on the phone of the owner of the farm alone: what
// something cost, or what was received.
export function CostField({ label, value, onChange, optional = true, hint, placeholder, ...field }: CostFieldProps) {
  const { t } = useTranslation("finance");

  return (
    <TextField
      {...field}
      label={label ?? t("cost.label")}
      optional={optional}
      value={value}
      onChangeText={(typed) => onChange(amountAsTyped(typed))}
      placeholder={placeholder ?? t("cost.placeholder")}
      hint={hint ?? t("cost.hint")}
      keyboardType="number-pad"
      inputMode="numeric"
      autoCorrect={false}
      autoComplete="off"
      returnKeyType="done"
      maxLength={digits}
    />
  );
}
