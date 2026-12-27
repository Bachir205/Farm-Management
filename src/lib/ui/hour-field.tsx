import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, Modal, Pressable, ScrollView, Text, View } from "react-native";

import { formatClock, formatHour } from "@/lib/i18n/format";
import colors from "@/lib/theme/colors.json";

import { AppText } from "./app-text";
import { Button } from "./button";
import { FieldGroup } from "./field-group";
import { Icon } from "./icon";

export type HourFieldProps = {
  label: string;
  // Over the hours to choose from, when the label alone does not say what they are of.
  title?: string;
  optional?: boolean;
  // "15:00" on the clock of 24 hours, or null as long as there is none.
  value: string | null;
  onChange: (value: string) => void;
  // What the field says while it is empty, and the button that empties it. Without it an hour cannot be taken away.
  none?: string;
  onClear?: () => void;
  hint?: string;
  error?: string;
  testID?: string;
};

// An hour of the day, chosen from the 24 there are: nothing to type.
export function HourField({ label, title = label, optional = false, value, onChange, none, onClear, hint, error, testID }: HourFieldProps) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const said = value === null ? (none ?? "") : formatClock(value, i18n.language);

  return (
    <FieldGroup label={label} optional={optional} hint={hint} error={error}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title === label ? label : `${title}, ${label}`}: ${said || t("hour.choose")}`}
        onPress={() => {
          Keyboard.dismiss();
          setOpen(true);
        }}
        className={`min-h-[52px] flex-row items-center rounded-[14px] border bg-card pl-3.5 pr-1 active:opacity-80 ${error ? "border-danger" : "border-line-strong"}`}
        testID={testID}>
        <Text className={`flex-1 font-regular text-[16px] ${value === null ? "text-ink-2" : "text-ink"}`}>{said}</Text>
        <View className="h-11 w-11 items-center justify-center">
          <Icon name="clock" size={20} color={colors["ink-2"]} />
        </View>
      </Pressable>
      {open ? (
        <HourPicker title={title} selected={value} onSelect={onChange} none={onClear ? none : undefined} onClear={onClear} onClose={() => setOpen(false)} />
      ) : null}
    </FieldGroup>
  );
}

type HourPickerProps = {
  title: string;
  selected: string | null;
  onSelect: (hour: string) => void;
  none?: string;
  onClear?: () => void;
  onClose: () => void;
};

const hoursPerRow = 4;
const quarters = ["00", "15", "30", "45"];
const twoDigits = (number: number) => String(number).padStart(2, "0");

// The 24 hours, then the quarters of an hour, over the screen. "OK" takes what is in green.
function HourPicker({ title, selected, onSelect, none, onClear, onClose }: HourPickerProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const [hour, setHour] = useState(selected?.slice(0, 2) ?? "08");
  const [minutes, setMinutes] = useState(selected?.slice(3) ?? "00");
  const chosen = `${hour}:${minutes}`;
  // An hour that was written elsewhere can have other minutes: they stay among the choices.
  const choices = quarters.includes(minutes) ? quarters : [...quarters, minutes].sort();
  const rows = Array.from({ length: 24 / hoursPerRow }, (_, row) => Array.from({ length: hoursPerRow }, (_, place) => twoDigits(row * hoursPerRow + place)));

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View className="flex-1 items-center justify-center bg-ink/40 px-5 py-6">
        <Pressable accessible={false} className="absolute inset-0" onPress={onClose} />
        <View className="max-h-full w-full max-w-[360px] rounded-2xl border border-line bg-card" testID="hour-picker">
          <ScrollView contentContainerClassName="gap-2.5 p-4">
            <AppText variant="eyebrow" color="muted">
              {title}
            </AppText>
            <AppText variant="number" accessibilityLiveRegion="polite">
              {formatClock(chosen, language)}
            </AppText>
            <View className="gap-1">
              {rows.map((row) => (
                <View key={row[0]} className="flex-row gap-1">
                  {row.map((choice) => (
                    <Cell
                      key={choice}
                      label={formatHour(Number(choice), language)}
                      spoken={formatClock(`${choice}:00`, language)}
                      selected={choice === hour}
                      onPress={() => setHour(choice)}
                    />
                  ))}
                </View>
              ))}
            </View>
            <View className="flex-row gap-1 border-t border-line pt-2.5">
              {choices.map((choice) => (
                <Cell
                  key={choice}
                  label={`:${choice}`}
                  spoken={t("hour.minutes", { count: Number(choice) })}
                  selected={choice === minutes}
                  onPress={() => setMinutes(choice)}
                />
              ))}
            </View>
            <View className="flex-row flex-wrap items-center justify-between gap-2 pt-1">
              {onClear && none ? (
                <Button
                  variant="ghost"
                  size="small"
                  label={none}
                  onPress={() => {
                    onClear();
                    onClose();
                  }}
                />
              ) : (
                <Button variant="ghost" size="small" label={t("close")} onPress={onClose} />
              )}
              <Button
                size="small"
                label={t("hour.ok")}
                onPress={() => {
                  onSelect(chosen);
                  onClose();
                }}
              />
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function Cell({ label, spoken, selected, onPress }: { label: string; spoken: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spoken}
      aria-selected={selected}
      onPress={onPress}
      className="h-10 flex-1 items-center justify-center active:opacity-70">
      {selected ? <View className="absolute inset-0 rounded-full bg-primary" /> : null}
      <AppText variant={selected ? "strong" : "body"} color={selected ? "onPrimary" : "ink"} numberOfLines={1} maxFontSizeMultiplier={1.4}>
        {label}
      </AppText>
    </Pressable>
  );
}
