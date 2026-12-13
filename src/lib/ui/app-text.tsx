import { Text, type TextProps } from "react-native";

// Size and weight pairs of the design. React Native has no default font, so
// every text in the app goes through this component.
const variantClasses = {
  title: "font-bold text-title",
  subtitle: "font-bold text-subtitle",
  number: "font-bold text-number",
  heading: "font-bold text-heading",
  strong: "font-semibold text-body",
  body: "font-regular text-body",
  eyebrow: "font-medium text-description",
  description: "font-regular text-description",
  field: "font-semibold text-description",
  label: "font-semibold text-label",
  caption: "font-medium text-label",
  tab: "font-medium text-tab",
  // A short code to read out or copy, such as an invitation: large, bold and spaced out.
  code: "font-bold text-[20px] leading-[26px] tracking-[3.6px]",
} as const;

const colorClasses = {
  ink: "text-ink",
  muted: "text-ink-2",
  primary: "text-primary",
  warn: "text-warn",
  danger: "text-danger",
  onPrimary: "text-on-primary",
} as const;

export type AppTextProps = TextProps & {
  variant?: keyof typeof variantClasses;
  color?: keyof typeof colorClasses;
};

// className is for layout only (margins, alignment, flex). Size, weight and
// colour come from the two props, so they never fight with each other.
export function AppText({ variant = "body", color = "ink", className = "", ...props }: AppTextProps) {
  return <Text className={`${variantClasses[variant]} ${colorClasses[color]} ${className}`} {...props} />;
}
