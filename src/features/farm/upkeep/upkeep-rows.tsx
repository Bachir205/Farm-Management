import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { usePlanWords } from "@/features/tasks/task-words";
import { formatNearDay } from "@/lib/i18n/format";
import colors from "@/lib/theme/colors.json";
import { AppText, Badge, Button, Chip, Icon, Row } from "@/lib/ui";

import { isWashing, type Regular } from "./cleaning-records";
import { RefusedUpkeepCard } from "./refused-upkeep";
import { upkeepIcons } from "./upkeep-paths";
import { useRefusedVersions, useUpkeepState } from "./upkeep-words";
import { useFinishUpkeep, useUpkeepWriter } from "./use-upkeep";
import { useWashingWords } from "./washing-words";

// The name of a tool, of a supply or of a place; and what a washing is called.
export function useEntryTitle() {
  const { titleOfWashing } = useWashingWords();

  return (entry: Regular) => (isWashing(entry) ? titleOfWashing(entry) : entry.name);
}

type EntryRowProps = {
  entry: Regular;
  today: string;
  onOpen: () => void;
  // Opens the form that corrects it.
  onCorrect: () => void;
};

// One entry of the upkeep in its list: where it stands, and how often it is due
// or what is left of it. A place to clean is noted for today in one press, until it
// was; the others have their state in a chip. What somebody planned for the very day on
// which it comes back is on this line, with its hour, whoever does it and the notes: there
// is one thing to do, and one press for it. One the server refused has its card, to be put right.
export function EntryRow({ entry, today, onOpen, onCorrect }: EntryRowProps) {
  const { t } = useTranslation("upkeep");
  const stateOf = useUpkeepState();
  const { stateOf: stateOfWashing } = useWashingWords();
  const titleOf = useEntryTitle();
  const { versionsOfItem } = useRefusedVersions();
  const { giveUpItem } = useUpkeepWriter();
  const planWords = usePlanWords();
  const finish = useFinishUpkeep();

  if (entry.refused) {
    return (
      <RefusedUpkeepCard
        title={titleOf(entry)}
        about="item"
        refused={entry.refused}
        versions={versionsOfItem(entry)}
        onCorrect={onCorrect}
        onGiveUp={() => void giveUpItem(entry.id)}
      />
    );
  }
  const { chip, line } = isWashing(entry) ? stateOfWashing(entry, today) : stateOf(entry, today);
  // Something of its history was refused: that comes first, and is settled on its page.
  const toCheck = entry.toReview > 0;
  const tone = toCheck ? "danger" : chip.tone === "danger" || chip.tone === "warn" ? chip.tone : "neutral";
  const asksForDone = entry.kind === "cleaning" && entry.lastDoneOn !== today && !toCheck;
  const described = [line, ...(entry.plan && entry.stoppedOn === null ? planWords.ofTurn(entry.plan) : [])].join(" · ");

  return (
    <View testID="upkeep-row">
      <Row
        leading={<Badge tone={tone} icon={toCheck ? "alert" : upkeepIcons[entry.kind]} />}
        title={titleOf(entry)}
        description={toCheck ? t("toCheck", { count: entry.toReview }) : described}
        beside={
          asksForDone ? (
            <Button
              className="ml-auto"
              variant="soft"
              size="small"
              icon="plus"
              label={t("logNow")}
              accessibilityLabel={t("logNowOf", { name: titleOf(entry) })}
              onPress={() => void finish({ itemId: entry.id, need: "done", name: titleOf(entry) })}
            />
          ) : toCheck ? undefined : (
            <Chip {...chip} />
          )
        }
        trailing={asksForDone ? undefined : <Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
        onPress={onOpen}
      />
    </View>
  );
}

type StoppedProps = { title: string; list: readonly Regular[]; today: string; onOpen: (entry: Regular) => void };

// What the farm stopped using, cleaning or washing, each with its day. A press
// opens one, to be taken back or looked at. Nothing when there is none.
export function Stopped({ title, list, today, onOpen }: StoppedProps) {
  const { t, i18n } = useTranslation("upkeep");
  const titleOf = useEntryTitle();

  if (list.length === 0) {
    return null;
  }
  return (
    <View className="gap-2.5 pt-2" testID="upkeep-stopped">
      <AppText variant="subtitle" accessibilityRole="header">
        {title}
      </AppText>
      {list.map((entry) => (
        <Row
          key={entry.id}
          leading={<Badge tone="neutral" icon={upkeepIcons[entry.kind]} />}
          title={titleOf(entry)}
          description={t(`${entry.kind}.stoppedSince`, { date: formatNearDay(entry.stoppedOn ?? today, i18n.language, today) })}
          trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
          onPress={() => onOpen(entry)}
        />
      ))}
    </View>
  );
}
