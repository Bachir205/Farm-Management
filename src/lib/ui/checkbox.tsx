import { View } from "react-native";

import colors from "@/lib/theme/colors.json";

import { Icon } from "./icon";

// The box itself. The row around it is what gets pressed.
export function Checkbox({ checked }: { checked: boolean }) {
  return (
    <View
      className={`h-7 w-7 items-center justify-center rounded-[9px] border-2 ${
        checked ? "border-primary bg-primary" : "border-line-strong bg-card"
      }`}>
      {checked ? <Icon name="check" size={20} color={colors["on-primary"]} /> : null}
    </View>
  );
}
