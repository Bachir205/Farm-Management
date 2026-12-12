import colors from "@/lib/theme/colors.json";

// The four status kinds of the design. A status always shows an icon and a
// label in its tone, never the colour alone.
export type Tone = "ok" | "warn" | "danger" | "neutral";

export const toneStyles: Record<Tone, { fill: string; text: string; iconColor: string }> = {
  ok: { fill: "bg-primary-soft", text: "text-primary", iconColor: colors.primary },
  warn: { fill: "bg-warn-soft", text: "text-warn", iconColor: colors.warn },
  danger: { fill: "bg-danger-soft", text: "text-danger", iconColor: colors.danger },
  neutral: { fill: "bg-neutral-soft", text: "text-ink", iconColor: colors.ink },
};
