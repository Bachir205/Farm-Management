import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { formatCalendarDay, formatMoney, formatNumber } from "@/lib/i18n/format";
import { AppText, Card } from "@/lib/ui";

import type { SheepProfile } from "./sheep-records";
import { titleOf } from "./sheep-words";

// What the closed parts of the form say of an animal, on its profile: its
// parents, its colours and traits, its measures, its purchase and the notes
// kept of it. Only what was filled in is shown, and nothing at all when none
// of it was. What it cost is the owner's: a worker's phone holds no price,
// and shows none.
export function SheepDetailsCard({ profile, isOwner }: { profile: SheepProfile; isOwner: boolean }) {
  const { t, i18n } = useTranslation("sheep");
  const language = i18n.language;
  const inCm = (measure: number) => t("form.inCm", { value: formatNumber(measure, language) });

  const parents = [
    profile.sire ? t("form.sireIs", { animal: titleOf(profile.sire) }) : null,
    profile.dam ? t("form.damIs", { animal: titleOf(profile.dam) }) : null,
  ].filter((parent) => parent !== null);

  const lines: { name: string; label: string; value: string }[] = [];
  const say = (name: string, label: string, value: string | null) => {
    if (value !== null && value !== "") {
      lines.push({ name, label, value });
    }
  };
  say("parents", t("details.parents"), parents.join(" · "));
  say("colors", t("details.colors"), profile.colors);
  say("traits", t("details.traits"), profile.traits);
  say("height", t("details.height"), profile.heightCm === null ? null : inCm(profile.heightCm));
  say("bodyLength", t("details.bodyLength"), profile.bodyLengthCm === null ? null : inCm(profile.bodyLengthCm));
  say("width", t("details.width"), profile.widthCm === null ? null : inCm(profile.widthCm));
  say(
    "purchase",
    t("details.purchase"),
    profile.purchaseDay === null ? null : t(profile.sex === "male" ? "form.boughtMale" : "form.boughtFemale", { date: formatCalendarDay(profile.purchaseDay, language) }),
  );
  say("purchasePrice", t("details.purchasePrice"), isOwner && profile.purchasePrice !== null ? formatMoney(profile.purchasePrice, language) : null);
  say("notes", t("details.notes"), profile.notes);

  if (lines.length === 0) {
    return null;
  }
  return (
    <Card className="gap-2.5" testID="sheep-details">
      <AppText variant="strong">{t("details.title")}</AppText>
      {lines.map((line) => (
        <View key={line.name} className="gap-0.5">
          <AppText variant="caption" color="muted">
            {line.label}
          </AppText>
          <AppText variant="body">{line.value}</AppText>
        </View>
      ))}
    </Card>
  );
}
