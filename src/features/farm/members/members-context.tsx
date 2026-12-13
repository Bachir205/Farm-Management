import { createContext, useContext, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";

import { useSync } from "@/features/sync/sync-context";
import { useDatabase } from "@/lib/db/database-context";
import { useLocalQuery } from "@/lib/db/use-local-query";
import type { RequestFailure } from "@/lib/supabase/request-tools";

import { useFarm } from "../farm-context";
import { membersTables, noteRemoved, readMembers, type Member } from "./members-records";
import {
  cancelInvite as cancelInviteOnServer,
  createInvite,
  loadInvites,
  removeMember as removeMemberOnServer,
  type Invite,
} from "./members-requests";

export type { Member } from "./members-records";
export type { Invite } from "./members-requests";

// Where the app is with the people of the farm.
//   loading  the phone's own database is being read: a moment
//   ready    the list is there
export type MembersStatus = "loading" | "ready";

type Codes = {
  // The farm these codes belong to. Another farm starts from nothing.
  farmId: string | null;
  // The codes that wait. Always empty for a worker: only the owner sees them.
  invites: Invite[];
  // The server could not give the codes the last time it was asked.
  notRead: boolean;
};

export type MemberResult = { ok: true } | RequestFailure;
export type InviteResult = { ok: true; invite: Invite; alreadyWaiting: boolean } | RequestFailure;

type MembersContextValue = {
  status: MembersStatus;
  // The people of the farm, as this phone knows them: with or without a connection.
  members: Member[];
  // The codes that wait, as the server gave them the last time: they need a connection.
  invites: Invite[];
  // The server could not be asked the last time: someone may have joined or left since.
  outOfDate: boolean;
  // Asks the server again. A screen calls it when it comes into view.
  refresh: () => Promise<void>;
  // The three things the owner does. Each needs a connection.
  invite: (memberName: string) => Promise<InviteResult>;
  cancelInvite: (inviteId: string) => Promise<MemberResult>;
  removeMember: (userId: string) => Promise<MemberResult>;
};

const MembersContext = createContext<MembersContextValue | null>(null);

const noCodes = (farmId: string | null): Codes => ({ farmId, invites: [], notRead: false });

// Keeps the members of the current farm and its waiting codes for the screens
// inside the tabs: Home counts them for its first steps, the Farm tab shows how
// many people there are, and the members screen lists and changes them.
//
// The members are read from the phone's own database, which the sync keeps up
// to date: the list is there without a connection. The codes are asked of the
// server, and so is every change the owner makes, for now.
export function MembersProvider({ children }: { children: ReactNode }) {
  const database = useDatabase();
  const { farm } = useFarm();
  const { lastResult, syncNow, syncAfterChange } = useSync();
  const farmId = farm?.id ?? null;
  const isOwner = farm?.role === "owner";

  const people = useLocalQuery(
    membersTables,
    (local) => (farmId ? readMembers(local, farmId) : Promise.resolve([])),
    farmId ?? "no farm",
  );

  const [codes, setCodes] = useState<Codes>(() => noCodes(farmId));
  if (codes.farmId !== farmId) {
    setCodes(noCodes(farmId));
  }

  // Readings of the codes are numbered: only the answer of the last one started
  // is kept. An answer read before a change must not undo what the change put
  // on screen.
  const lastReading = useRef(0);

  const readCodes = async (ofFarm: string): Promise<void> => {
    lastReading.current += 1;
    const reading = lastReading.current;
    const answer = await loadInvites(ofFarm);
    if (reading !== lastReading.current) {
      return;
    }
    setCodes((known) => {
      if (known.farmId !== ofFarm) {
        return known;
      }
      // Codes that were read before stay on screen when they cannot be read again.
      return answer.ok ? { farmId: ofFarm, invites: answer.invites, notRead: false } : { ...known, notRead: true };
    });
  };

  const refresh = async (): Promise<void> => {
    if (farmId) {
      await Promise.all([syncNow(), isOwner ? readCodes(farmId) : undefined]);
    }
  };

  // The members come with the sync, which starts by itself. The codes are asked for here.
  const readCodesAtStart = useEffectEvent(() => {
    if (farmId && isOwner) {
      void readCodes(farmId);
    }
  });
  useEffect(() => {
    readCodesAtStart();
  }, [farmId, isOwner]);

  // After a change the screen shows its result at once, then the server is
  // asked again: someone may have joined or left in the meantime.
  const codesChanged = (ofFarm: string, change: (invites: Invite[]) => Invite[]) => {
    setCodes((known) => (known.farmId === ofFarm ? { ...known, invites: change(known.invites) } : known));
    void readCodes(ofFarm);
    void syncNow();
  };

  const invite = async (memberName: string): Promise<InviteResult> => {
    if (!farmId) {
      return { ok: false, error: "unknown" };
    }
    const answer = await createInvite(farmId, memberName);
    if (answer.ok) {
      // The new code comes first, right under the form that made it.
      codesChanged(farmId, (invites) => [answer.invite, ...invites.filter((waiting) => waiting.id !== answer.invite.id)]);
    }
    return answer;
  };

  const cancelInvite = async (inviteId: string): Promise<MemberResult> => {
    if (!farmId) {
      return { ok: false, error: "unknown" };
    }
    const answer = await cancelInviteOnServer(inviteId);
    if (answer.ok) {
      codesChanged(farmId, (invites) => invites.filter((waiting) => waiting.id !== inviteId));
    }
    return answer;
  };

  const removeMember = async (userId: string): Promise<MemberResult> => {
    if (!farmId) {
      return { ok: false, error: "unknown" };
    }
    const answer = await removeMemberOnServer(farmId, userId);
    if (!answer.ok) {
      return answer;
    }
    // The server has accepted it: the phone's list says so at once, and the
    // next reading of the server brings the row as the server wrote it.
    await noteRemoved(database, farmId, userId, answer.removedAt);
    await people.reload();
    void syncAfterChange();
    return { ok: true };
  };

  return (
    <MembersContext.Provider
      value={{
        status: people.data ? "ready" : "loading",
        members: people.data ?? [],
        invites: codes.farmId === farmId ? codes.invites : [],
        outOfDate: (lastResult !== null && !lastResult.ok) || (codes.farmId === farmId && codes.notRead),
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
