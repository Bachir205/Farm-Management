import type { IconName } from "@/lib/ui";

import type { UpkeepKind } from "./upkeep-records";

// The screens of the equipment, of the cleaning and of the supplies are the same ones, under three addresses.
// The washings are listed with the cleaning, and have a page of their own.
export const upkeepPaths = {
  equipment: { list: "/farm/equipment", item: "/farm/equipment/item", form: "/farm/equipment/form", record: "/farm/equipment/record" },
  cleaning: { list: "/farm/cleaning", item: "/farm/cleaning/item", form: "/farm/cleaning/form", record: "/farm/cleaning/record" },
  washing: { list: "/farm/cleaning", item: "/farm/cleaning/washing", form: "/farm/cleaning/form", record: "/farm/cleaning/washing-day" },
  // The supplies are listed under the second tab of the equipment.
  supply: {
    list: { pathname: "/farm/equipment", params: { tab: "supply" } },
    item: "/farm/supplies/item",
    form: "/farm/supplies/form",
    record: "/farm/supplies/record",
    // Its first count.
    count: "/farm/supplies/count",
  },
} as const;

// Where a washing or a cleaning to do once is opened from. Someone who comes
// from the tasks stays among them, and goes back to what is left to do.
export type OpenedFrom = "farm" | "tasks";
export const washingPaths = {
  farm: { ...upkeepPaths.washing, home: "/farm/cleaning" },
  tasks: { item: "/tasks/washing", form: "/tasks/cleaning", record: "/tasks/washing-day", home: "/tasks" },
} as const;

// A cleaning to do once is a task.
export const oncePaths = {
  farm: { form: "/farm/cleaning/once", checklist: "/farm/cleaning/checklist", home: "/farm/cleaning" },
  tasks: { form: "/tasks/edit", checklist: "/tasks/batch", home: "/tasks" },
} as const;

export const upkeepIcons = { equipment: "wrench", cleaning: "droplet", washing: "sheep", supply: "fuel" } as const satisfies Record<UpkeepKind, IconName>;
