import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { AppText, Button, TextField } from "@/lib/ui";

import { mostEveryDays, usualDays } from "./upkeep-records";

// Exact weeks have a word of their own. Every other number is said in days.
const weeks: Partial<Record<number, "week" | "twoWeeks">> = { 7: "week", 14: "twoWeeks" };

export type EveryProblem = "daysRequired" | "daysInvalid";

// The number of days that was typed. Null for what is not one.
export function daysFrom(typed: string): number | null {
  const days = Number(typed);
  return typed.trim() !== "" && Number.isInteger(days) && days >= 1 && days <= mostEveryDays ? days : null;
}

type EveryFieldProps = {
  label: string;
  hint: string;
  optional?: boolean;
  // Which numbers are offered.
  of: keyof typeof usualDays;
  // As typed: digits.
  value: string;
  onChange: (days: string) => void;
  problem?: EveryProblem;
};

// After how many days something is due again: the number, or one that is usual (see usualDays):
// a press fills it in.
export function EveryField({ label, hint, optional = false, of, value, onChange, problem }: EveryFieldProps) {
  const { t } = useTranslation("upkeep");
  const wordsOf = (days: number) => {
    const inWeeks = weeks[days];
    return inWeeks ? t(`form.usual.${inWeeks}`) : t("form.usual.days", { count: days });
  };

  return (
    <View className="gap-2">
      <TextField
        label={label}
        optional={optional}
        value={value}
        // Digits only: a number of whole days.
        onChangeText={(typed) => onChange(typed.replace(/\D/g, "").slice(0, 3))}
        keyboardType="number-pad"
        inputMode="numeric"
        autoCorrect={false}
        autoComplete="off"
        returnKeyType="done"
        maxLength={3}
        trailing={
          <AppText variant="field" color="muted" className="pr-2">
            {t("form.daysUnit")}
          </AppText>
        }
        hint={hint}
        error={problem ? t(`form.errors.${problem}`, { max: mostEveryDays }) : undefined}
      />
      <View className="flex-row flex-wrap gap-2">
        {usualDays[of].map((days) => (
          <Button key={days} variant="soft" size="small" label={wordsOf(days)} onPress={() => onChange(String(days))} />
        ))}
      </View>
    </View>
  );
}
