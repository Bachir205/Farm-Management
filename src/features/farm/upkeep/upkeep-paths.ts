import type { IconName } from "@/lib/ui";

import type { UpkeepKind } from "./upkeep-records";

// The screens of the equipment and those of the cleaning are the same ones, under two addresses.
export const upkeepPaths = {
  equipment: { list: "/farm/equipment", item: "/farm/equipment/item", form: "/farm/equipment/form", record: "/farm/equipment/record" },
  cleaning: { list: "/farm/cleaning", item: "/farm/cleaning/item", form: "/farm/cleaning/form", record: "/farm/cleaning/record" },
} as const;

export const upkeepIcons = { equipment: "wrench", cleaning: "droplet" } as const satisfies Record<UpkeepKind, IconName>;
