import { useHasSheep } from "@/features/sheep/use-flock";

import { useFarm } from "./farm-context";
import { useHasFeedItems } from "./feed/use-feed";
import { useMembers } from "./members/members-context";
import { setupProgressOf } from "./setup-steps";

export type { SetupStep, SetupStepKey } from "./setup-steps";

// How far a new farm is (see setup-steps.ts). Each step reads real data: the farm, its animals,
// its feed and its members.
export function useSetupProgress() {
  const { farm } = useFarm();
  const { members, invites } = useMembers();
  // Done as soon as an animal is entered on this phone, sent or not.
  const hasSheep = useHasSheep();
  // Done as soon as a kind of feed is entered on this phone, sent or not.
  const hasFeed = useHasFeedItems();

  return {
    ready: hasSheep !== undefined && hasFeed !== undefined,
    ...setupProgressOf({
      hasFarm: farm !== null,
      isOwner: farm?.role === "owner",
      hasSheep: hasSheep ?? false,
      hasFeed: hasFeed ?? false,
      // Done as soon as the owner has made a code for someone, used or not.
      workerInvited: members.some((member) => member.role === "worker") || invites.length > 0,
    }),
  };
}
