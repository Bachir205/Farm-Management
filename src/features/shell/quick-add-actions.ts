import type { Href } from "expo-router";

import type { Species } from "@/features/farm/farm-context";
import type { IconName } from "@/lib/ui";

export type QuickActionKey = "weight" | "health" | "newSheep" | "mating" | "birth" | "weighSeveral" | "feeding" | "expense" | "income";

export type QuickAction = {
  key: QuickActionKey;
  icon: IconName;
  // The screen the action opens. An action without one is shown but cannot be
  // pressed yet: give it its href when its screen is built.
  href?: Href;
  // Money is the owner's business: a worker does not see these.
  ownerOnly?: true;
};

// What the + button offers for the species the user is looking at.
export const speciesActions: Record<Species, QuickAction[]> = {
  sheep: [
    // One weight: the animal is picked first.
    { key: "weight", icon: "scale", href: "/animals/sheep/weigh" },
    // A vaccination or a treatment: the animal is picked first.
    { key: "health", icon: "syringe", href: "/animals/sheep/care" },
    { key: "newSheep", icon: "tag", href: "/animals/sheep/new" },
    { key: "mating", icon: "heart", href: "/animals/sheep/mating" },
    { key: "birth", icon: "sheep", href: "/animals/sheep/birth" },
    // A weighing session: one animal after the other.
    { key: "weighSeveral", icon: "tasks", href: "/animals/sheep/weighing" },
  ],
  poultry: [],
};

// What it offers for the farm, whatever the species. "Feeding" records what
// was given today, once the farm has a kind of feed: before that it opens the
// Feed screen, which asks for one (see QuickAddPanel). Saved, the feeding
// leads to the Feed screen (`then=feed`), where it counts, and not back to the
// screen under the form (the Farm screen, which the pile puts under it).
export const farmActions: QuickAction[] = [
  { key: "feeding", icon: "sack", href: "/farm/feed/movement?kind=usage&then=feed" },
  // Saved, an amount leads to the page of the money, where it counts (`then=finance`).
  { key: "expense", icon: "minus-circle", href: "/farm/finance/entry?kind=expense&then=finance", ownerOnly: true },
  { key: "income", icon: "plus-circle", href: "/farm/finance/entry?kind=income&then=finance", ownerOnly: true },
];

// To report an animal in danger, picked first: under the rest, on a line of its own that is found in a hurry.
export const emergencyAction: Href = "/animals/sheep/care?emergency=yes";

// The Feed screen, for "Feeding" while the farm has no kind of feed yet.
export const feedingWithoutFeed: Href = "/farm/feed";
