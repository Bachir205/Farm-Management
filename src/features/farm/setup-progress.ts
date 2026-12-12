import { useFarm } from "./farm-context";

export type SetupStepKey = "farm" | "sheep" | "feed" | "worker";

export type SetupStep = {
  key: SetupStepKey;
  done: boolean;
};

// The first steps of a new farm, shown on Home until they are all done.
// Each step reads real data once its feature exists: animals for "sheep",
// feed items for "feed", members for "worker". Until then they are open.
export function useSetupProgress() {
  const { farm } = useFarm();

  const steps: SetupStep[] = [
    { key: "farm", done: farm !== null },
    { key: "sheep", done: false },
    { key: "feed", done: false },
    { key: "worker", done: false },
  ];

  return {
    steps,
    doneCount: steps.filter((step) => step.done).length,
    nextStep: steps.find((step) => !step.done)?.key,
  };
}
