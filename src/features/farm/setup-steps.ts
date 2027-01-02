// The first steps of a new farm, optional suggestions on Home. Progress is that of the steps a
// farm cannot do without: inviting somebody is offered beside them, and whoever works alone is
// done without it. The tests run this file in Node.
import type { Href } from "expo-router";

export type SetupStepKey = "farm" | "sheep" | "feed" | "worker";

export type SetupStep = {
  key: SetupStepKey;
  done: boolean;
  isOptional?: true;
  // The screen where the step is done, once that screen exists.
  href?: Href;
};

export type SetupFacts = {
  hasFarm: boolean;
  isOwner: boolean;
  hasSheep: boolean;
  hasFeed: boolean;
  workerInvited: boolean;
};

export type SetupProgress = {
  steps: SetupStep[];
  // Of the required steps alone.
  doneCount: number;
  total: number;
  allDone: boolean;
  nextStep?: SetupStepKey;
};

export function setupProgressOf({ hasFarm, isOwner, hasSheep, hasFeed, workerInvited }: SetupFacts): SetupProgress {
  const steps: SetupStep[] = [
    { key: "farm", done: hasFarm },
    // The form itself while there is no animal, the list once there is one.
    { key: "sheep", done: hasSheep, href: hasSheep ? "/animals" : "/animals/sheep/new" },
    // The form of a kind of feed while there is none, the stock once there is one.
    { key: "feed", done: hasFeed, href: hasFeed ? "/farm/feed" : "/farm/feed/item" },
    ...(isOwner ? [{ key: "worker", done: workerInvited, isOptional: true, href: "/farm/members" } as const] : []),
  ];
  const required = steps.filter((step) => !step.isOptional);
  return {
    steps,
    doneCount: required.filter((step) => step.done).length,
    total: required.length,
    allDone: required.every((step) => step.done),
    nextStep: required.find((step) => !step.done)?.key,
  };
}
