import { Pressable } from "react-native";

import { AppText } from "./app-text";
import { BesideWords } from "./beside-words";
import { Checkbox } from "./checkbox";
import { roomForLine, roomForWords } from "./room-for-words";

export type CheckRowProps = {
  // On one line, cut at its end.
  title: string;
  description?: string;
  checked: boolean;
  // What is said of it once it is ticked: who did it, and when.
  done?: string;
  // What a press does, read by screen readers with whether it is ticked.
  accessibilityLabel: string;
  disabled?: boolean;
  onPress: () => void;
  testID?: string;
};

// The sizes of the two lines: text-body and text-description.
const titleSize = 15;
const descriptionSize = 14;
// Longer than this, the title is cut: it does not push what stands beside it.
const longestTitle = 12;

// A line of a checklist, ticked with a press and unticked with another. Who
// ticked it, and when, stands beside the words while both have their room, else
// under them.
export function CheckRow({ title, description, checked, done, accessibilityLabel, disabled = false, onPress, testID }: CheckRowProps) {
  const words = (
    <>
      <AppText variant="strong" numberOfLines={1}>
        {title}
      </AppText>
      {description ? (
        <AppText variant="description" color="muted">
          {description}
        </AppText>
      ) : null}
    </>
  );

  return (
    <Pressable
      accessibilityRole="checkbox"
      aria-checked={checked}
      accessibilityLabel={accessibilityLabel}
      disabled={disabled}
      onPress={onPress}
      className="min-h-14 flex-row items-center gap-3 rounded-2xl border border-line bg-card px-3 py-[7px] active:opacity-80"
      testID={testID}>
      <Checkbox checked={checked} />
      <BesideWords
        className="flex-1"
        severalLines
        room={Math.max(roomForLine(title.slice(0, longestTitle), titleSize), roomForWords(description ?? "", descriptionSize))}
        words={words}>
        {done ? (
          <AppText variant="description" color="muted" className="max-w-full">
            {done}
          </AppText>
        ) : null}
      </BesideWords>
    </Pressable>
  );
}
