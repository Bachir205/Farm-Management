import type { Href } from "expo-router";

import type { Species } from "@/features/farm/farm-context";
import type { IconName } from "@/lib/ui";

export type QuickActionKey =
  | "weight"
  | "health"
  | "newSheep"
  | "mating"
  | "birth"
  | "weighSeveral"
  | "feeding"
  | "expense"
  | "income";

export type QuickAction = {
  key: QuickActionKey;
  icon: IconName;
  // The screen the action opens. An action without one is shown but cannot be
  // pressed yet: give it its href when its screen is built.
  href?: Href;
};

// What the + button offers for the species the user is looking at.
export const speciesActions: Record<Species, QuickAction[]> = {
  sheep: [
    // One weight: the animal is picked first.
    { key: "weight", icon: "scale", href: "/animals/sheep/weigh" },
    { key: "health", icon: "syringe" },
    { key: "newSheep", icon: "tag", href: "/animals/sheep/new" },
    { key: "mating", icon: "heart" },
    { key: "birth", icon: "sheep" },
    // A weighing session: one animal after the other.
    { key: "weighSeveral", icon: "tasks", href: "/animals/sheep/weighing" },
  ],
  poultry: [],
};

// What it offers for the farm, whatever the species.
export const farmActions: QuickAction[] = [
  { key: "feeding", icon: "sack" },
  { key: "expense", icon: "minus-circle" },
  { key: "income", icon: "plus-circle" },
];
