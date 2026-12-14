import type { Href } from "expo-router";

import { useHasSheep } from "@/features/sheep/use-flock";

import { useFarm } from "./farm-context";
import { useMembers } from "./members/members-context";

export type SetupStepKey = "farm" | "sheep" | "feed" | "worker";

export type SetupStep = {
  key: SetupStepKey;
  done: boolean;
  // The screen where the step is done, once that screen exists.
  href?: Href;
};

// The first steps of a new farm, shown on Home until they are all done.
// A step reads real data once its feature exists: the farm, its animals and
// its members do, feed items for "feed" will. Until then that one stays open.
export function useSetupProgress() {
  const { farm } = useFarm();
  const { members, invites } = useMembers();
  // Done as soon as an animal is entered on this phone, sent or not.
  const hasSheep = useHasSheep() ?? false;
  // Done as soon as the owner has made a code for someone, used or not.
  const workerInvited = members.some((member) => member.role === "worker") || invites.length > 0;

  const steps: SetupStep[] = [
    { key: "farm", done: farm !== null },
    // The form itself while there is no animal, the list once there is one.
    { key: "sheep", done: hasSheep, href: hasSheep ? "/animals" : "/animals/sheep/new" },
    { key: "feed", done: false },
    { key: "worker", done: workerInvited, href: "/farm/members" },
  ];

  return {
    steps,
    doneCount: steps.filter((step) => step.done).length,
    nextStep: steps.find((step) => !step.done)?.key,
  };
}
