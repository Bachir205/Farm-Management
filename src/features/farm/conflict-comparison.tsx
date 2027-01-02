import { useTranslation } from "react-i18next";
import { useWindowDimensions, View } from "react-native";

import { AppText } from "@/lib/ui";

import type { Fact } from "./conflict-words";

// Two columns of words need a screen this wide, at the usual size of the letters.
const narrowest = 360;

// An amount that is too long for its place goes on after the number, never inside a word.
const inLines = (said: string) => (said || "–").replace("\u00a0FCFA", " FCFA");

// What this phone says beside what the farm has, fact by fact. Where the two are not the
// same, both are framed and in bold: never by the colour alone. On a small screen, or with
// large letters, they stand under each other, and what is the same is said once.
// `titles` for two sides that are not this phone and the farm.
export function ConflictComparison({ facts, titles }: { facts: readonly Fact[]; titles?: { mine: string; farm: string } }) {
  const { t } = useTranslation("sync");
  const titleOf = (side: "mine" | "farm") => titles?.[side] ?? t(`compare.${side}`);
  const { width, fontScale } = useWindowDimensions();
  const isNarrow = width / fontScale < narrowest;

  return (
    <View className="gap-2.5" testID="conflict-comparison">
      {isNarrow ? null : (
        <View className="flex-row gap-2" aria-hidden>
          {(["mine", "farm"] as const).map((side) => (
            <AppText key={side} variant="strong" className="flex-1">
              {titleOf(side)}
            </AppText>
          ))}
        </View>
      )}
      {facts.map(({ label, mine, farm, differs }) => (
        <View
          key={label}
          accessible
          accessibilityLabel={[`${label}.`, `${titleOf("mine")}: ${mine}.`, `${titleOf("farm")}: ${farm}.`, differs && `${t("compare.differs")}.`]
            .filter(Boolean)
            .join(" ")}
          className="gap-1">
          <AppText variant="caption" color="muted">
            {label}
          </AppText>
          <View className={isNarrow ? "gap-1" : "flex-row gap-2"}>
            {(
              [
                ["mine", mine],
                ["farm", farm],
              ] as const
            )
              .filter(([side]) => side === "mine" || differs || !isNarrow)
              .map(([side, said]) => (
                <View
                  key={side}
                  className={`justify-center rounded-lg border px-2.5 py-1.5 ${isNarrow ? "" : "flex-1"} ${differs ? "border-line-strong bg-warn-soft" : "border-line bg-card"}`}>
                  {isNarrow && differs ? (
                    <AppText variant="caption" color="ink">
                      {titleOf(side)}
                    </AppText>
                  ) : null}
                  <AppText variant={differs ? "strong" : "body"} color={differs ? "ink" : "muted"}>
                    {inLines(said)}
                  </AppText>
                </View>
              ))}
          </View>
        </View>
      ))}
    </View>
  );
}
