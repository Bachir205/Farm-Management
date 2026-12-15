import type { Href } from "expo-router";

import { useHasSheep } from "@/features/sheep/use-flock";

import { useFarm } from "./farm-context";
import { useHasFeedItems } from "./feed/use-feed";
import { useMembers } from "./members/members-context";

export type SetupStepKey = "farm" | "sheep" | "feed" | "worker";

export type SetupStep = {
  key: SetupStepKey;
  done: boolean;
  // The screen where the step is done, once that screen exists.
  href?: Href;
};

// The first steps of a new farm, shown on Home until they are all done. Each
// step reads real data: the farm, its animals, its feed and its members.
export function useSetupProgress() {
  const { farm } = useFarm();
  const { members, invites } = useMembers();
  // Done as soon as an animal is entered on this phone, sent or not.
  const hasSheep = useHasSheep() ?? false;
  // Done as soon as a kind of feed is entered on this phone, sent or not.
  const hasFeed = useHasFeedItems() ?? false;
  // Done as soon as the owner has made a code for someone, used or not.
  const workerInvited = members.some((member) => member.role === "worker") || invites.length > 0;

  const steps: SetupStep[] = [
    { key: "farm", done: farm !== null },
    // The form itself while there is no animal, the list once there is one.
    { key: "sheep", done: hasSheep, href: hasSheep ? "/animals" : "/animals/sheep/new" },
    // The form of a kind of feed while there is none, the stock once there is one.
    { key: "feed", done: hasFeed, href: hasFeed ? "/farm/feed" : "/farm/feed/item" },
    { key: "worker", done: workerInvited, href: "/farm/members" },
  ];

  return {
    steps,
    doneCount: steps.filter((step) => step.done).length,
    nextStep: steps.find((step) => !step.done)?.key,
  };
}
