import type { ReactNode } from "react";
import { View } from "react-native";

import { AppText } from "./app-text";
import { BesideWords } from "./beside-words";
import { roomForWords } from "./room-for-words";

// The size of text-subtitle.
const titleSize = 20;

export type SectionTitleProps = {
  title: string;
  // Ghost buttons at the end of the line: what can be done with the whole part.
  children: ReactNode;
};

// The title of a part of a screen, with its buttons at the end of the line.
export function SectionTitle({ title, children }: SectionTitleProps) {
  return (
    <BesideWords
      room={roomForWords(title, titleSize)}
      words={
        <AppText variant="subtitle" accessibilityRole="header">
          {title}
        </AppText>
      }>
      {/* At the end of the line, its own or the title's. The words of the last button, not its edge, end where the cards under it do. */}
      <View className="-mr-3 ml-auto flex-row flex-wrap">{children}</View>
    </BesideWords>
  );
}
