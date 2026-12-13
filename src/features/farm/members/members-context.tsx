import { createContext, useContext, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";

import type { RequestErrorCode, RequestFailure } from "@/lib/supabase/request-tools";

import { useFarm } from "../farm-context";
import {
  cancelInvite as cancelInviteOnServer,
  createInvite,
  loadMemberLists,
  removeMember as removeMemberOnServer,
  type Invite,
  type Member,
} from "./members-requests";

export type { Invite, Member } from "./members-requests";

// Where the app is with the people of the farm.
//   loading  the server has not answered yet
//   failed   the server could not be asked and there is nothing to show
//   ready    the lists are there
export type MembersStatus = "loading" | "failed" | "ready";

type MembersState = {
  // The farm these lists belong to. Another farm starts from nothing.
  farmId: string | null;
  status: MembersStatus;
  // Why the last reading failed, if it did.
  error: RequestErrorCode | null;
  members: Member[];
  // The codes that wait. Always empty for a worker: only the owner sees them.
  invites: Invite[];
  // The lists were read earlier, and reading them again failed since.
  outOfDate: boolean;
};

export type MemberResult = { ok: true } | RequestFailure;
export type InviteResult = { ok: true; invite: Invite; alreadyWaiting: boolean } | RequestFailure;

type MembersContextValue = Omit<MembersState, "farmId"> & {
  // Reads the lists again. A screen calls it when it comes into view.
  refresh: () => Promise<void>;
  // The three things the owner does. Each needs a connection.
  invite: (memberName: string) => Promise<InviteResult>;
  cancelInvite: (inviteId: string) => Promise<MemberResult>;
  removeMember: (userId: string) => Promise<MemberResult>;
};

const MembersContext = createContext<MembersContextValue | null>(null);

const nothingYet = (farmId: string | null): MembersState => ({
  farmId,
  status: "loading",
  error: null,
  members: [],
  invites: [],
  outOfDate: false,
});

// Keeps the members of the current farm and its waiting codes for the screens
// inside the tabs: Home counts them for its first steps, the Farm tab shows how
// many people there are, and the members screen lists and changes them. They
// are read from the server for now. Once the app has its own database, the
// members come from it and only the codes still need a connection.
export function MembersProvider({ children }: { children: ReactNode }) {
  const { farm } = useFarm();
  const farmId = farm?.id ?? null;
  const isOwner = farm?.role === "owner";

  const [state, setState] = useState<MembersState>(() => nothingYet(farmId));
  if (state.farmId !== farmId) {
    setState(nothingYet(farmId));
  }

  // The reading that is on its way, so that two screens asking together share one request.
  const underWay = useRef<{ farmId: string; withInvites: boolean; promise: Promise<void> } | null>(null);
  // Readings are numbered: only the answer of the last one started is kept. An
  // answer read before a change must not undo what the change put on screen.
  const lastReading = useRef(0);

  const read = (ofFarm: string, withInvites: boolean): Promise<void> => {
    lastReading.current += 1;
    const reading = lastReading.current;

    const promise = loadMemberLists(ofFarm, { withInvites })
      .then((answer) => {
        if (reading !== lastReading.current) {
          return;
        }
        setState((known) => {
          if (known.farmId !== ofFarm) {
            return known;
          }
          if (answer.ok) {
            return {
              farmId: ofFarm,
              status: "ready",
              error: null,
              members: answer.members,
              invites: answer.invites,
              outOfDate: false,
            };
          }
          // Lists that were read before stay on screen, marked as maybe out of date.
          return known.status === "ready"
            ? { ...known, error: answer.error, outOfDate: true }
            : { ...known, status: "failed", error: answer.error };
        });
      })
      .finally(() => {
        if (underWay.current?.promise === promise) {
          underWay.current = null;
        }
      });
    underWay.current = { farmId: ofFarm, withInvites, promise };
    return promise;
  };

  const refresh = (): Promise<void> => {
    if (!farmId) {
      return Promise.resolve();
    }
    const current = underWay.current;
    return current && current.farmId === farmId && current.withInvites === isOwner ? current.promise : read(farmId, isOwner);
  };

  const readAtStart = useEffectEvent(() => {
    void refresh();
  });
  useEffect(() => {
    readAtStart();
  }, [farmId, isOwner]);

  // After a change the screen shows its result at once, then the lists are read
  // again: someone may have joined or left in the meantime.
  const changed = (ofFarm: string, change: (known: MembersState) => MembersState) => {
    setState((known) => (known.farmId === ofFarm && known.status === "ready" ? change(known) : known));
    void read(ofFarm, isOwner);
  };

  const invite = async (memberName: string): Promise<InviteResult> => {
    if (!farmId) {
      return { ok: false, error: "unknown" };
    }
    const answer = await createInvite(farmId, memberName);
    if (answer.ok) {
      // The new code comes first, right under the form that made it.
      changed(farmId, (known) => ({
        ...known,
        invites: [answer.invite, ...known.invites.filter((waiting) => waiting.id !== answer.invite.id)],
      }));
    }
    return answer;
  };

  const cancelInvite = async (inviteId: string): Promise<MemberResult> => {
    if (!farmId) {
      return { ok: false, error: "unknown" };
    }
    const answer = await cancelInviteOnServer(inviteId);
    if (answer.ok) {
      changed(farmId, (known) => ({ ...known, invites: known.invites.filter((waiting) => waiting.id !== inviteId) }));
    }
    return answer;
  };

  const removeMember = async (userId: string): Promise<MemberResult> => {
    if (!farmId) {
      return { ok: false, error: "unknown" };
    }
    const answer = await removeMemberOnServer(farmId, userId);
    if (answer.ok) {
      changed(farmId, (known) => ({ ...known, members: known.members.filter((member) => member.userId !== userId) }));
    }
    return answer;
  };

  return (
    <MembersContext.Provider
      value={{
        status: state.status,
        error: state.error,
        members: state.members,
        invites: state.invites,
        outOfDate: state.outOfDate,
        refresh,
        invite,
        cancelInvite,
        removeMember,
      }}>
      {children}
    </MembersContext.Provider>
  );
}

// The people of the current farm, the codes that wait, and what the owner can do about both.
export function useMembers() {
  const value = useContext(MembersContext);
  if (!value) {
    throw new Error("useMembers must be used inside <MembersProvider>.");
  }
  return value;
}
