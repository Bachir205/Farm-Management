import type { IconName } from "@/lib/ui";

import type { UpkeepKind } from "./upkeep-records";

// The screens of the equipment, of the cleaning and of the supplies are the same ones, under three addresses.
export const upkeepPaths = {
  equipment: { list: "/farm/equipment", item: "/farm/equipment/item", form: "/farm/equipment/form", record: "/farm/equipment/record" },
  cleaning: { list: "/farm/cleaning", item: "/farm/cleaning/item", form: "/farm/cleaning/form", record: "/farm/cleaning/record" },
  // The supplies are listed under the second tab of the equipment.
  supply: {
    list: { pathname: "/farm/equipment", params: { tab: "supply" } },
    item: "/farm/supplies/item",
    form: "/farm/supplies/form",
    record: "/farm/supplies/record",
  },
} as const;

export const upkeepIcons = { equipment: "wrench", cleaning: "droplet", supply: "fuel" } as const satisfies Record<UpkeepKind, IconName>;
