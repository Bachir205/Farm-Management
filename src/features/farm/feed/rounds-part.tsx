import { useTranslation } from "react-i18next";
import { Pressable, View } from "react-native";

import { AppText, Badge, Button, Card, Chip, GivingWay, IconButton, SectionTitle, usePressScale } from "@/lib/ui";

import type { RefusedFeed } from "./feed-records";
import { timesGiven, turnIn, type Fed, type FeedRound, type Given, type Portion, type RoundLine } from "./feed-rounds";
import { useFeedWords } from "./feed-words";

type RoundsPartProps = {
  rounds: readonly FeedRound[];
  // What yesterday had of the feeds that are in use.
  yesterday: readonly (Portion & Pick<RoundLine, "itemName" | "unit">)[];
  // What was given today, which says whether a round was given already.
  fed: readonly Fed[];
  today: string;
  onAdd: () => void;
  onGive: (roundId: string) => void;
  onRepeat: () => void;
  onEdit: (roundId: string) => void;
  onGiveUp: (roundId: string) => void;
};

// What is given together each day: a press opens all of it on one page, to be checked and saved
// at once. What yesterday had is the first of them, for a farm that keeps no round.
export function RoundsPart({ rounds, yesterday, fed, today, onAdd, onGive, onRepeat, onEdit, onGiveUp }: RoundsPartProps) {
  const { t } = useTranslation("feed");
  const words = useFeedWords();
  const inWords = (lines: readonly Pick<RoundLine, "itemName" | "unit" | "quantity">[]) =>
    lines.map((line) => `${line.itemName} ${words.quantity(line.quantity, line.unit)}`).join(" · ");

  return (
    <View className="gap-2.5" testID="feed-rounds">
      <SectionTitle title={t("rounds.title")}>
        <Button variant="ghost" size="small" icon="plus" label={t("rounds.add")} onPress={onAdd} />
      </SectionTitle>
      {rounds.length === 0 && yesterday.length === 0 ? (
        <AppText variant="description" color="muted">
          {t("rounds.empty")}
        </AppText>
      ) : null}
      {yesterday.length > 0 ? (
        <RoundCard name={t("rounds.yesterday")} what={inWords(yesterday)} given={timesGiven(yesterday.map(turnIn), fed, today)} onGive={onRepeat} />
      ) : null}
      {rounds.map((round) =>
        round.refused ? (
          <RefusedRoundCard key={round.id} name={round.name} refused={round.refused} onCorrect={() => onEdit(round.id)} onGiveUp={() => onGiveUp(round.id)} />
        ) : (
          <RoundCard
            key={round.id}
            name={round.name}
            what={inWords(round.lines)}
            given={timesGiven(
              round.lines.map((line) => line.id),
              fed,
              today,
            )}
            onGive={round.lines.length > 0 ? () => onGive(round.id) : undefined}
            onEdit={() => onEdit(round.id)}
          />
        ),
      )}
    </View>
  );
}

type RoundCardProps = {
  name: string;
  // "Hay 23 kg · Grain 6 kg".
  what: string;
  // How many times it was given today, and whether a part of it is still on its way here.
  given: Given;
  // Without it nothing of the round can be given: its feeds are no longer in use.
  onGive?: () => void;
  onEdit?: () => void;
};

function RoundCard({ name, what, given: { times, partly, short }, onGive, onEdit }: RoundCardProps) {
  const { t } = useTranslation("feed");
  const press = usePressScale();
  // As often as all of it was given.
  const complete = short ? short.complete : times;
  const title = (
    <View className="flex-row flex-wrap items-start gap-x-3 gap-y-1.5">
      <View className="min-w-[45%] flex-1">
        <AppText variant="strong">{name}</AppText>
        <AppText variant="description" color="muted">
          {what || t("rounds.noFeed")}
        </AppText>
      </View>
      {partly ? (
        // Never green: nobody knows yet whether all of it was given.
        <Chip tone="warn" icon="clock" label={t("rounds.partly")} />
      ) : complete > 0 ? (
        <Chip tone="ok" icon="check-circle" label={complete === 1 ? t("rounds.given") : t("rounds.givenTimes", { count: complete })} />
      ) : short ? (
        // Some of it was given, and the rest was left out: that round is not over.
        <Chip tone="neutral" icon="clock" label={t("rounds.givenSome", { given: short.given, of: short.of })} />
      ) : null}
    </View>
  );

  return (
    <GivingWay style={press.style}>
      <View className="rounded-2xl border border-line bg-card" testID="feed-round">
        {onGive ? (
          <Pressable accessibilityRole="button" onPress={onGive} {...press.handlers} className="rounded-t-2xl px-4 pb-1.5 pt-3.5 active:opacity-80">
            {title}
          </Pressable>
        ) : (
          <View className="px-4 pb-1.5 pt-3.5">{title}</View>
        )}
        <View className="flex-row items-center justify-end gap-1 px-2 pb-2">
          {onEdit ? <IconButton icon="edit" accessibilityLabel={t("rounds.edit", { name })} onPress={onEdit} /> : null}
          {onGive ? (
            <Button
              // Given already: it can be given again, and is no longer the thing to do.
              variant={complete > 0 || partly ? "ghost" : "soft"}
              size="small"
              icon="check"
              label={t("rounds.open")}
              accessibilityLabel={t("rounds.openOf", { name })}
              onPress={onGive}
            />
          ) : null}
        </View>
      </View>
    </GivingWay>
  );
}

// A round, or a line of it, that the server would not take as this phone has it.
function RefusedRoundCard({ name, refused, onCorrect, onGiveUp }: { name: string; refused: RefusedFeed; onCorrect: () => void; onGiveUp: () => void }) {
  const { t } = useTranslation("feed");

  return (
    <Card className="gap-3" testID="feed-round-refused">
      <View className="flex-row items-center gap-3">
        <Badge tone="danger" icon="alert" />
        <View className="flex-1">
          <AppText variant="strong">{name}</AppText>
          <AppText variant="description" color="danger">
            {t(refused.removal ? "refused.roundRemoval" : "refused.round")}
          </AppText>
        </View>
      </View>
      <View className="flex-row flex-wrap gap-2.5">
        {refused.removal ? null : <Button className="grow" variant="soft" size="small" icon="edit" label={t("refused.correct")} onPress={onCorrect} />}
        <Button
          className="grow"
          variant={refused.removal ? "soft" : "ghost"}
          size="small"
          label={t(refused.isNew ? "refused.remove" : "refused.undo")}
          onPress={onGiveUp}
        />
      </View>
    </Card>
  );
}
