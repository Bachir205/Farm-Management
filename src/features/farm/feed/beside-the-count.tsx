import { useTranslation } from "react-i18next";

import { formatNearDay } from "@/lib/i18n/format";
import { FieldGroup, SegmentedControl } from "@/lib/ui";

import { useFeedWords } from "./feed-words";
import type { LastCount, Place, Side } from "./stock-counts";

type BesideTheCountProps = {
  // The last count of the stock, of the very day that was chosen.
  count: Pick<LastCount, "day" | "onHand">;
  unit: string;
  today: string;
  // What is said so far. Nothing is chosen while nobody has.
  place: Place;
  onChange: (side: Exclude<Side, "unsaid">) => void;
  // Nothing was said, and it cannot be saved like that.
  isMissing: boolean;
  // In the place of how much was counted: which feeds were, of a round.
  hint?: string;
};

// Asked of what is noted for the day on which its stock was counted: what somebody saw had it
// already, or it came after that. Only a person can say it.
export function BesideTheCount({ count, unit, today, place, onChange, isMissing, hint }: BesideTheCountProps) {
  const { t, i18n } = useTranslation("feed");
  const words = useFeedWords();
  const label = t("count.place.label", { date: formatNearDay(count.day, i18n.language, today) });

  return (
    <FieldGroup
      label={label}
      hint={hint ?? (count.onHand === null ? undefined : t("count.place.hint", { quantity: words.quantity(count.onHand, unit) }))}
      error={isMissing ? t("count.place.required") : undefined}>
      <SegmentedControl<Place>
        accessibilityLabel={label}
        segments={[
          { value: "before", label: t("count.place.before") },
          { value: "after", label: t("count.place.after") },
        ]}
        value={place}
        onChange={(side) => onChange(side === "before" ? "before" : "after")}
      />
    </FieldGroup>
  );
}
