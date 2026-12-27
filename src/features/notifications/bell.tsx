import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";

import { IconButton } from "@/lib/ui";

import { centerPath } from "./notice-paths";
import { useNotices } from "./notices-context";

// More than this is "a lot": the badge stays as small as the bell.
const mostSaid = 99;

// The bell at the end of the header of each tab, with how many things are not read: in red
// when one of them is urgent, which its words say too.
export function Bell() {
  const { t } = useTranslation("notifications");
  const router = useRouter();
  const { unread, isUrgent } = useNotices();

  return (
    // The bell is drawn where the cards under it end, and the room for a finger goes past them.
    <View className="-mr-3" testID="bell">
      <IconButton icon="bell" accessibilityLabel={t(isUrgent ? "bellUrgent" : "bell", { count: unread })} onPress={() => router.push(centerPath)} />
      {unread > 0 ? (
        <View
          // The bell itself says the number, and takes the press.
          aria-hidden
          style={{ pointerEvents: "none" }}
          className={`absolute right-0.5 top-0.5 h-[18px] min-w-[18px] items-center justify-center rounded-full px-[5px] ${isUrgent ? "bg-danger" : "bg-warn"}`}>
          <Text className="font-bold text-[11px] leading-[14px] text-on-primary" maxFontSizeMultiplier={1.2}>
            {unread > mostSaid ? `${mostSaid}+` : unread}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
