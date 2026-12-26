import { useRef, useState, type ComponentRef, type ReactNode, type Ref } from "react";
import { useTranslation } from "react-i18next";
import { TextInput, View, type TextInputProps } from "react-native";

import colors from "@/lib/theme/colors.json";

import { AppText } from "./app-text";
import { useFormScroll, useMessageInView } from "./form-scroll-view";
import { Icon } from "./icon";

// What a ref to a TextField points at: the input itself, to give it the cursor.
export type TextFieldInput = ComponentRef<typeof TextInput>;

// "code" is for a short code typed one character at a time: large, bold and
// spaced out. It starts at the left like any other text: on Android a one-line
// input whose text is centred keeps every drag that starts on it, and the
// screen under it could not be scrolled from there.
//
// "number" is for the one number a screen asks, such as a weight: larger
// still, in a taller field, with its unit as `trailing`.
const inputClasses = {
  text: "font-regular text-[16px]",
  code: "font-bold text-[20px] tracking-[3.6px]",
  number: "font-bold text-[30px]",
} as const;

const heightClasses = {
  text: "min-h-[52px]",
  code: "min-h-[52px]",
  number: "min-h-[68px]",
} as const;

export type TextFieldProps = Omit<TextInputProps, "style"> & {
  label: string;
  // The label is not shown, only read out by a screen reader: for a field whose
  // card already says what to type.
  labelHidden?: boolean;
  variant?: keyof typeof inputClasses;
  // Shows "optional" beside the label.
  optional?: boolean;
  hint?: string;
  // What is wrong with the value. It takes the place of the hint and turns the border red.
  error?: string;
  // A button inside the field, for example an IconButton to scan a tag.
  trailing?: ReactNode;
  // To move the cursor into this field from another one.
  ref?: Ref<TextFieldInput>;
};

// Label above, 52 px field (68 px for a number). The border turns green and thicker while typing.
// With `multiline` the field starts four lines tall and grows with what is
// typed: it never scrolls by itself, so a drag on it scrolls the form.
export function TextField({
  label,
  labelHidden = false,
  variant = "text",
  optional = false,
  hint,
  error,
  trailing,
  ref,
  onFocus,
  onBlur,
  ...inputProps
}: TextFieldProps) {
  const { t } = useTranslation();
  const [focused, setFocused] = useState(false);
  // Inside a FormScrollView, the field says when it has the cursor, to be kept above the keyboard.
  const formScroll = useFormScroll();
  const wholeField = useRef<ComponentRef<typeof View>>(null);
  useMessageInView(wholeField, Boolean(error));

  // The thicker border takes 1 px from the padding, so the text does not move.
  const thick = focused || Boolean(error);
  const borderColour = error ? "border-danger" : focused ? "border-primary" : "border-line-strong";
  const borderClasses = thick ? `border-2 ${borderColour} pl-[13px]` : `border ${borderColour} pl-3.5`;
  const rightPaddingClasses = trailing ? (thick ? "pr-[5px]" : "pr-1.5") : thick ? "pr-[13px]" : "pr-3.5";
  const severalLines = inputProps.multiline === true;

  return (
    <View ref={wholeField} className="gap-1.5">
      {labelHidden ? null : (
        <View className="flex-row flex-wrap items-baseline gap-x-1.5">
          <AppText variant="field">{label}</AppText>
          {optional ? (
            <AppText variant="caption" color="muted">
              {t("optional")}
            </AppText>
          ) : null}
        </View>
      )}
      <View
        className={`flex-row gap-2.5 rounded-[14px] bg-card ${severalLines ? "min-h-[104px] items-start" : `items-center ${heightClasses[variant]}`} ${borderClasses} ${rightPaddingClasses}`}>
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          placeholderTextColor={colors["ink-2"]}
          // Android writes a text of several lines in the middle of its field unless it is told.
          textAlignVertical={severalLines ? "top" : undefined}
          // "min-w-0" and the last two classes only matter in a browser. There an input
          // is never narrower than some twenty of its characters unless it is told so:
          // with large characters it pushed what follows it out of the field. The
          // field's border already shows the focus, so the browser's own ring is
          // removed, and so is the "show password" button that Edge adds by itself.
          className={`min-w-0 flex-1 text-ink web:outline-none [&::-ms-reveal]:hidden ${severalLines ? "min-h-[100px] py-3" : "py-0"} ${inputClasses[variant]}`}
          onFocus={(event) => {
            setFocused(true);
            formScroll.fieldFocused(wholeField.current);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            formScroll.fieldBlurred(wholeField.current);
            onBlur?.(event);
          }}
          {...inputProps}
        />
        {trailing}
      </View>
      {error ? (
        // An icon with the text: the red alone would not say "error" to everyone.
        <View accessibilityRole="alert" className="flex-row gap-1.5">
          <View className="pt-0.5">
            <Icon name="alert" size={16} color={colors.danger} />
          </View>
          <AppText variant="description" color="danger" className="flex-1">
            {error}
          </AppText>
        </View>
      ) : hint ? (
        <AppText variant="description" color="muted">
          {hint}
        </AppText>
      ) : null}
    </View>
  );
}
