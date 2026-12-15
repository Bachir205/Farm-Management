import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Modal, Pressable, ScrollView, View } from "react-native";

import { dayOf, monthGrid, shiftMonth } from "@/lib/calendar-date";
import colors from "@/lib/theme/colors.json";

import { AppText } from "./app-text";
import { Button } from "./button";
import { Icon } from "./icon";
import { IconButton } from "./icon-button";

export type CalendarPickerProps = {
  // Currently selected day in "YYYY-MM-DD", or null when empty/incomplete.
  selected: string | null;
  // Field label shown at the top of the picker.
  title: string;
  onSelect: (day: string) => void;
  onClose: () => void;
};

// Monday..Sunday labels for the active language (2026-01-05 is a Monday).
function weekdayLabels(language: string): string[] {
  const formatter = new Intl.DateTimeFormat(language, { weekday: "short", timeZone: "UTC" });
  return Array.from({ length: 7 }, (_, index) => formatter.format(new Date(Date.UTC(2026, 0, 5 + index))).replace(/\.$/, ""));
}

function monthTitle(year: number, month: number, language: string): string {
  const formatted = new Intl.DateTimeFormat(language, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1)));
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

function initialYearMonth(selected: string | null, today: string): { year: number; month: number } {
  const source = selected ?? today;
  const parts = /^(\d{4})-(\d{2})-\d{2}$/.exec(source);
  if (parts) {
    return { year: Number(parts[1]), month: Number(parts[2]) };
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

// A lightweight modal calendar used on demand from DateField: works identically
// on Android, iOS, and Web without adding a native picker dependency.
export function CalendarPicker({ selected, title, onSelect, onClose }: CalendarPickerProps) {
  const { t, i18n } = useTranslation();
  const today = dayOf(new Date());
  const todayYear = Number(today.slice(0, 4));
  const [view, setView] = useState(() => initialYearMonth(selected, today));
  const [pickingYear, setPickingYear] = useState(false);

  const weekdays = weekdayLabels(i18n.language);
  const cells = monthGrid(view.year, view.month);
  const weeks: (string | null)[][] = [];
  for (let start = 0; start < cells.length; start += 7) {
    weeks.push(cells.slice(start, start + 7));
  }

  // Span 15 years back (covers sheep birth dates) through 5 years ahead (future due dates).
  const years = Array.from({ length: 21 }, (_, index) => todayYear - 15 + index);

  const pick = (day: string) => {
    onSelect(day);
    onClose();
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View className="flex-1 items-center justify-center bg-ink/40 px-5">
        <Pressable accessible={false} className="absolute inset-0" onPress={onClose} />
        <View className="w-full max-w-[360px] gap-3 rounded-2xl border border-line bg-card p-4" testID="calendar-picker">
          <AppText variant="eyebrow" color="muted">
            {title}
          </AppText>

          <View className="flex-row items-center justify-between">
            <IconButton
              icon="chevron-left"
              accessibilityLabel={t("date.previousMonth")}
              onPress={() => setView((current) => shiftMonth(current.year, current.month, -1))}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("date.chooseYear")}
              onPress={() => setPickingYear((open) => !open)}
              className="min-h-11 flex-row items-center gap-1 rounded-full px-3 active:opacity-70">
              <AppText variant="strong">{monthTitle(view.year, view.month, i18n.language)}</AppText>
              <Icon name="chevron-down" size={16} color={colors["ink-2"]} />
            </Pressable>
            <IconButton
              icon="chevron-right"
              accessibilityLabel={t("date.nextMonth")}
              onPress={() => setView((current) => shiftMonth(current.year, current.month, 1))}
            />
          </View>

          {pickingYear ? (
            <ScrollView className="max-h-[240px]" contentContainerClassName="flex-row flex-wrap gap-2 py-1">
              {years.map((year) => {
                const active = year === view.year;
                return (
                  <Pressable
                    key={year}
                    accessibilityRole="button"
                    aria-selected={active}
                    onPress={() => {
                      setView((current) => ({ year, month: current.month }));
                      setPickingYear(false);
                    }}
                    className="h-11 w-[22.5%] items-center justify-center active:opacity-70">
                    {active ? <View className="absolute inset-0 rounded-full bg-primary" /> : null}
                    <AppText variant="strong" color={active ? "onPrimary" : "ink"}>
                      {String(year)}
                    </AppText>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : (
            <View className="gap-1">
              <View className="flex-row">
                {weekdays.map((dayName, index) => (
                  <View key={index} className="flex-1 items-center py-1">
                    <AppText variant="caption" color="muted">
                      {dayName}
                    </AppText>
                  </View>
                ))}
              </View>
              {weeks.map((week, weekIndex) => (
                <View key={weekIndex} className="flex-row">
                  {week.map((day, dayIndex) => {
                    if (day === null) {
                      return <View key={dayIndex} className="h-10 flex-1" />;
                    }
                    const isSelected = day === selected;
                    const isToday = day === today;
                    const dayNumber = String(Number(day.slice(8, 10)));
                    return (
                      <Pressable
                        key={day}
                        accessibilityRole="button"
                        accessibilityLabel={day}
                        aria-selected={isSelected}
                        onPress={() => pick(day)}
                        className="h-10 flex-1 items-center justify-center active:opacity-70">
                        {isSelected ? (
                          <View className="absolute inset-x-1 inset-y-0.5 rounded-full bg-primary" />
                        ) : isToday ? (
                          <View className="absolute inset-x-1 inset-y-0.5 rounded-full border border-primary" />
                        ) : null}
                        <AppText variant={isSelected || isToday ? "strong" : "body"} color={isSelected ? "onPrimary" : isToday ? "primary" : "ink"}>
                          {dayNumber}
                        </AppText>
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </View>
          )}

          <View className="flex-row items-center justify-between pt-1">
            <Button variant="soft" size="small" label={t("date.today")} onPress={() => pick(today)} />
            <Button variant="ghost" size="small" label={t("close")} onPress={onClose} />
          </View>
        </View>
      </View>
    </Modal>
  );
}
