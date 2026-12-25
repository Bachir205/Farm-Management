import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { AppText } from "./app-text";
import { BesideWords } from "./beside-words";
import { roomForLine, roomForWords } from "./room-for-words";

// Written after a title that is cut at its start. Android cuts such a text a
// little too long, and the edge then takes a piece of its last letter, the one
// that matters in a tag number: with these two spaces (the kind that is never
// dropped), what the edge takes is a space. Seen on the emulator at two text
// sizes: one space was not always enough. They are also what separates the
// two parts of a title.
const roomAfterLastLetter = "\u00a0\u00a0";

export type RowProps = {
  title: string;
  // A second part of the title, on the same line: the name after a tag number.
  // It has the room the first part leaves, and is cut at its end. The first
  // part is only cut when it is wider than the row by itself.
  titleEnd?: string;
  description?: string;
  // Usually a Badge or a thumbnail.
  leading?: ReactNode;
  // A Chip, or the buttons of the row: beside the words while they have their
  // room, else under them. In "trailing" it would take that room from them.
  beside?: ReactNode;
  // What stays at the end of the row and is narrow: an arrow, a value.
  trailing?: ReactNode;
  compact?: boolean;
  // A finished step: the title is greyed and struck through.
  done?: boolean;
  // A title that does not fit is cut at its start, on one line: the end of a
  // tag number is what tells two animals apart.
  shortenTitleAtStart?: boolean;
  onPress?: () => void;
};

// The sizes of the two lines: text-body and text-description.
const titleSize = 15;
const descriptionSize = 14;

// A list entry in its own card: what it is on the left, its status on the right.
export function Row({
  title,
  titleEnd,
  description,
  leading,
  beside,
  trailing,
  compact = false,
  done = false,
  shortenTitleAtStart = false,
  onPress,
}: RowProps) {
  const containerClasses = `flex-row items-center gap-3 rounded-2xl border border-line bg-card px-3 ${compact ? "min-h-14 py-[7px]" : "min-h-16 py-2.5"}`;
  const twoParts = titleEnd !== undefined;
  const onOneLine = shortenTitleAtStart || twoParts;
  const firstPart = (
    <AppText
      variant="strong"
      color={done ? "muted" : "ink"}
      // In two parts the first is as wide as its words, and never wider than the row.
      className={`${done ? "line-through" : ""} ${twoParts ? "max-w-full" : ""}`}
      numberOfLines={onOneLine ? 1 : undefined}
      ellipsizeMode={shortenTitleAtStart ? "head" : undefined}>
      {onOneLine ? `${title}${roomAfterLastLetter}` : title}
    </AppText>
  );
  const words = (
    <>
      {twoParts ? (
        // The second part takes what is left of the line, which can be nothing.
        <View className="flex-row">
          {firstPart}
          <AppText variant="strong" color={done ? "muted" : "ink"} className="flex-1" numberOfLines={1}>
            {titleEnd}
          </AppText>
        </View>
      ) : (
        firstPart
      )}
      {description ? (
        <AppText variant="description" color="muted">
          {description}
        </AppText>
      ) : null}
    </>
  );
  const content = (
    <>
      {leading}
      {beside ? (
        <BesideWords
          className="flex-1"
          severalLines
          room={Math.max(onOneLine ? roomForLine(title, titleSize) : roomForWords(title, titleSize), roomForWords(description ?? "", descriptionSize))}
          words={words}>
          {beside}
        </BesideWords>
      ) : (
        <View className="flex-1">{words}</View>
      )}
      {trailing}
    </>
  );

  if (!onPress) {
    return <View className={containerClasses}>{content}</View>;
  }
  return (
    <Pressable accessibilityRole="button" onPress={onPress} className={`${containerClasses} active:opacity-80`}>
      {content}
    </Pressable>
  );
}
