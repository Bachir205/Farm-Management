import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { AppText, Button, TextField } from "@/lib/ui";

import { mostEveryDays } from "./upkeep-records";

// The numbers of days most farms go by, offered under the field: a press fills it in.
const usualDays = { day: 1, week: 7, twoWeeks: 14, month: 30, threeMonths: 90, sixMonths: 180, year: 365 } as const;
const offered = {
  service: ["month", "threeMonths", "sixMonths", "year"],
  cleaning: ["week", "twoWeeks", "month"],
  task: ["day", "week", "twoWeeks", "month"],
} as const;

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
  of: keyof typeof offered;
  // As typed: digits.
  value: string;
  onChange: (days: string) => void;
  problem?: EveryProblem;
};

// After how many days something is due again: the number, or one that is usual.
export function EveryField({ label, hint, optional = false, of, value, onChange, problem }: EveryFieldProps) {
  const { t } = useTranslation("upkeep");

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
        {offered[of].map((usual) => (
          <Button key={usual} variant="soft" size="small" label={t(`form.usual.${usual}`)} onPress={() => onChange(String(usualDays[usual]))} />
        ))}
      </View>
    </View>
  );
}
