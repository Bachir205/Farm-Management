import { useRef, useState, type ComponentRef } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, Pressable, Text, TextInput, useWindowDimensions, View } from "react-native";

import { dayFromParts, partsOfDay, type DateParts } from "@/lib/calendar-date";
import colors from "@/lib/theme/colors.json";

import { CalendarPicker } from "./calendar-picker";
import { FieldGroup } from "./field-group";
import { useFormScroll } from "./form-scroll-view";
import { Icon } from "./icon";

type Part = keyof DateParts;

// Day first, then month, then year: the order of both languages of the app.
// Each part has room for its widest words ("MM", "AAAA") at the normal text
// size, with some to spare, and grows with the text size of the phone: Android
// shows nothing at all of the words of an empty part that are a little too wide for it.
const parts: { part: Part; digits: number; width: number; next: Part | null }[] = [
  { part: "day", digits: 2, width: 44, next: "month" },
  { part: "month", digits: 2, width: 44, next: "year" },
  { part: "year", digits: 4, width: 60, next: null },
];

export type DateFieldProps = {
  label: string;
  // Shows "optional" beside the label.
  optional?: boolean;
  // What the three parts hold, as typed. `dayFromParts` says which day that is, if it is one.
  value: DateParts;
  onChange: (value: DateParts) => void;
  hint?: string;
  // What is wrong with the date. It takes the place of the hint and turns the border red.
  error?: string;
  editable?: boolean;
};

// A day typed as three numbers with the number keys. For a birth date of some
// years ago that is quicker than turning the pages of a calendar, and it needs
// nothing but the keyboard. The cursor moves on by itself when a part is full.
export function DateField({ label, optional = false, value, onChange, hint, error, editable = true }: DateFieldProps) {
  const { t } = useTranslation();
  const { fontScale } = useWindowDimensions();
  const [focusedPart, setFocusedPart] = useState<Part | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  // Inside a FormScrollView, the field says when it has the cursor, to be kept above the keyboard.
  const formScroll = useFormScroll();
  const wholeField = useRef<ComponentRef<typeof View>>(null);
  const inputs = useRef<Record<Part, ComponentRef<typeof TextInput> | null>>({ day: null, month: null, year: null });

  // The thicker border takes 1 px from the padding, so the numbers do not move.
  const thick = focusedPart !== null || Boolean(error);
  const borderColour = error ? "border-danger" : focusedPart ? "border-primary" : "border-line-strong";
  const borderClasses = thick ? `border-2 ${borderColour} px-[9px]` : `border ${borderColour} px-2.5`;

  const typeIn = (part: Part, digits: number, next: Part | null, text: string) => {
    const kept = text.replace(/\D/g, "").slice(0, digits);
    onChange({ ...value, [part]: kept });
    // A part that has just been filled hands the cursor to the next one.
    if (next && kept.length === digits && kept !== value[part]) {
      inputs.current[next]?.focus();
    }
  };

  // A press beside the numbers puts the cursor in the first part that is not full.
  const focusFirstOpenPart = () => {
    const open = parts.find(({ part, digits }) => value[part].length < digits) ?? parts[parts.length - 1];
    inputs.current[open.part]?.focus();
  };

  return (
    <FieldGroup label={label} optional={optional} hint={hint} error={error}>
      <View ref={wholeField}>
        <Pressable
          // The three parts are what a screen reader stops on, not the box around them.
          accessible={false}
          disabled={!editable}
          onPress={focusFirstOpenPart}
          className={`min-h-[52px] flex-row items-center rounded-[14px] bg-card ${borderClasses}`}>
          <View className="flex-1 flex-row items-center">
            {parts.map(({ part, digits, width, next }, index) => (
              <View key={part} className="flex-row items-center">
                {index > 0 ? <Text className="font-regular text-[16px] text-ink-2">/</Text> : null}
                <TextInput
                  ref={(input) => {
                    inputs.current[part] = input;
                  }}
                  accessibilityLabel={`${label}: ${t(`date.${part}`)}`}
                  placeholder={t(`date.${part}Short`)}
                  placeholderTextColor={colors["ink-2"]}
                  value={value[part]}
                  onChangeText={(text) => typeIn(part, digits, next, text)}
                  keyboardType="number-pad"
                  inputMode="numeric"
                  maxLength={digits}
                  editable={editable}
                  selectTextOnFocus
                  onFocus={() => {
                    setFocusedPart(part);
                    formScroll.fieldFocused(wholeField.current);
                  }}
                  onBlur={() => {
                    setFocusedPart((current) => (current === part ? null : current));
                    formScroll.fieldBlurred(wholeField.current);
                  }}
                  // The numbers start at the left of their part, never in its middle:
                  // Android keeps a drag that starts on a centred one-line input for the
                  // input itself, and the form under it could not be scrolled from there.
                  style={{ width: width * fontScale }}
                  className="py-0 pl-1.5 pr-1 font-regular text-[16px] text-ink web:outline-none"
                />
              </View>
            ))}
          </View>
          {editable ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${label}: ${t("date.openCalendar")}`}
              onPress={() => {
                Keyboard.dismiss();
                setCalendarOpen(true);
              }}
              className="h-11 w-11 items-center justify-center rounded-full active:opacity-70"
              testID="open-calendar">
              <Icon name="calendar" size={20} color={colors["ink-2"]} />
            </Pressable>
          ) : null}
        </Pressable>
      </View>
      {calendarOpen ? (
        <CalendarPicker selected={dayFromParts(value)} title={label} onSelect={(day) => onChange(partsOfDay(day))} onClose={() => setCalendarOpen(false)} />
      ) : null}
    </FieldGroup>
  );
}
