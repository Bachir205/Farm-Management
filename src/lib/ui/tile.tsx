import { useWindowDimensions, View } from "react-native";

import colors from "@/lib/theme/colors.json";

import { AppText } from "./app-text";
import { Badge } from "./badge";
import { Icon } from "./icon";
import type { IconName } from "./icon-shapes";
import { PressableCard } from "./pressable-card";
import type { Tone } from "./tones";

// The status line is grey unless it says something good or something to act on.
const statusStyles = {
  neutral: { color: "muted", iconColor: colors["ink-2"] },
  ok: { color: "primary", iconColor: colors.primary },
  warn: { color: "warn", iconColor: colors.warn },
  danger: { color: "danger", iconColor: colors.danger },
} as const;

export type TileProps = {
  icon: IconName;
  // Colour of the round badge behind the icon.
  tone?: Tone;
  title: string;
  // One short line under the title: what there is to know before opening.
  status?: string;
  // Give an icon with "ok", "warn" and "danger": a status is never the colour alone.
  statusTone?: keyof typeof statusStyles;
  statusIcon?: IconName;
  // Without onPress the tile is dimmed and cannot be pressed: its screen does not exist yet.
  onPress?: () => void;
  // For layout only, for example "flex-1" in a row of two.
  className?: string;
};

// On a phone narrower than this, or with letters larger for its width, the words of the status need the room of its icon.
const narrowest = 340;

// A door to one part of the farm: an icon, a name and one line of news. Put two of them in a row.
// It gives way a little under the finger.
export function Tile({ icon, tone = "neutral", title, status, statusTone = "neutral", statusIcon, onPress, className = "" }: TileProps) {
  const statusStyle = statusStyles[statusTone];
  const { width, fontScale } = useWindowDimensions();
  const hasRoomForIcon = width / fontScale >= narrowest;

  return (
    <PressableCard
      aria-disabled={!onPress}
      disabled={!onPress}
      onPress={onPress}
      className={`${onPress ? "" : "opacity-50"} ${className}`}
      look="min-h-[116px] gap-1.5 rounded-2xl border border-line bg-card px-3.5 py-3">
      <Badge tone={tone} icon={icon} />
      <AppText variant="strong" className="mt-0.5" numberOfLines={1}>
        {title}
      </AppText>
      {status ? (
        <View className="flex-row gap-1">
          {statusIcon && hasRoomForIcon ? (
            <View className="pt-px">
              <Icon name={statusIcon} size={16} color={statusStyle.iconColor} />
            </View>
          ) : null}
          <AppText variant="label" color={statusStyle.color} className="flex-1">
            {status}
          </AppText>
        </View>
      ) : null}
    </PressableCard>
  );
}
