import { View } from "react-native";

import { AppText, Badge, Card } from "@/lib/ui";

type SeparateNotesProps = { title: string; notes: readonly { name: string; text: string }[]; hint: string };

// Notes that belong to one task and that nobody has put together: one under the other, each whole and with whoever wrote it. They
// can say the opposite of each other, which the app does not judge: whoever reads them settles it, in the field under this.
export function SeparateNotes({ title, notes, hint }: SeparateNotesProps) {
  return (
    <View testID="separate-notes">
      <Card className="gap-3">
        <View className="flex-row items-center gap-3">
          <Badge tone="warn" icon="users" />
          <AppText variant="strong" className="flex-1">
            {title}
          </AppText>
        </View>
        {notes.map(({ name, text }, place) => (
          <View key={`${place} ${name}`} className="gap-0.5" testID="separate-note">
            <AppText variant="caption" color="muted">
              {name}
            </AppText>
            <AppText>{text}</AppText>
          </View>
        ))}
        <AppText variant="description" color="muted">
          {hint}
        </AppText>
      </Card>
    </View>
  );
}
