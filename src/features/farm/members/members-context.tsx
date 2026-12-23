import { createContext, useContext, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";

import { useSync } from "@/features/sync/sync-context";
import { useDatabase } from "@/lib/db/database-context";
import { useLocalQuery } from "@/lib/db/use-local-query";
import type { RequestFailure } from "@/lib/supabase/request-tools";

import { useFarm } from "../farm-context";
import {
  membersTables,
  readMembers,
  removeMember as removeMemberOnPhone,
  renameMember as renameMemberOnPhone,
  undoMemberChange,
  type Member,
} from "./members-records";
import { cancelInvite as cancelInviteOnServer, createInvite, loadInvites, type Invite } from "./members-requests";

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
  // What the owner does with the codes. Both need a connection.
  invite: (memberName: string) => Promise<InviteResult>;
  cancelInvite: (inviteId: string) => Promise<MemberResult>;
  // What the owner does with a worker. Both are written on this phone, show at
  // once and are sent when there is a connection: they never wait for one.
  renameMember: (userId: string, name: string) => Promise<MemberResult>;
  removeMember: (userId: string) => Promise<MemberResult>;
  // Gives up a change to this person that the server has refused.
  undoChange: (userId: string) => Promise<void>;
};

const MembersContext = createContext<MembersContextValue | null>(null);

const noCodes = (farmId: string | null): Codes => ({ farmId, invites: [], notRead: false });

// Keeps the members of the current farm and its waiting codes for the screens
// inside the tabs: Home counts them for its first steps, the Farm tab shows how
// many people there are, and the members screen lists and changes them.
//
// The members are read from the phone's own database, which the sync keeps up
// to date: the list is there without a connection, and what the owner changes
// about a worker is written there first. The codes are asked of the server:
// they are made and used with a connection.
export function MembersProvider({ children }: { children: ReactNode }) {
  const database = useDatabase();
  const { farm } = useFarm();
  const { lastResult, syncNow, syncAfterChange } = useSync();
  const farmId = farm?.id ?? null;
  const isOwner = farm?.role === "owner";

  const people = useLocalQuery(membersTables, (local) => (farmId ? readMembers(local, farmId) : Promise.resolve([])), farmId ?? "no farm");

  const [codes, setCodes] = useState<Codes>(() => noCodes(farmId));
  if (codes.farmId !== farmId) {
    setCodes(noCodes(farmId));
  }
  const codesOnScreen = codes.farmId === farmId ? codes.invites : [];

  // Readings of the codes are numbered: only the answer of the last one started
  // is kept. An answer read before a change must not undo what the change put
  // on screen.
  const lastReading = useRef(0);

  // `onScreen` are the codes the screen shows. When the server no longer has
  // one of them, someone has just joined with it, perhaps after the sync under
  // way had read the members: another sync follows, or the new worker would be
  // missing until a screen asks again.
  const readCodes = async (ofFarm: string, onScreen: Invite[]): Promise<void> => {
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
    if (answer.ok && onScreen.some((code) => !answer.invites.some((invite) => invite.id === code.id))) {
      await syncAfterChange();
    }
  };

  const refresh = async (): Promise<void> => {
    if (farmId) {
      await Promise.all([syncNow(), isOwner ? readCodes(farmId, codesOnScreen) : undefined]);
    }
  };

  // The members come with the sync, which starts by itself. The codes are asked for here.
  const readCodesAtStart = useEffectEvent(() => {
    if (farmId && isOwner) {
      void readCodes(farmId, []);
    }
  });
  useEffect(() => {
    readCodesAtStart();
  }, [farmId, isOwner]);

  // After a change the screen shows its result at once, then the server is
  // asked again: someone may have joined or left in the meantime.
  const codesChanged = (ofFarm: string, change: (invites: Invite[]) => Invite[]) => {
    setCodes((known) => (known.farmId === ofFarm ? { ...known, invites: change(known.invites) } : known));
    void readCodes(ofFarm, change(codesOnScreen));
    void syncAfterChange();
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

  // A change to a worker: written on this phone, on screen when this ends,
  // and on its way to the server, which the caller does not wait for.
  const changeMember = async (change: (ofFarm: string) => Promise<boolean>): Promise<MemberResult> => {
    if (!farmId || !(await change(farmId))) {
      return { ok: false, error: "unknown" };
    }
    await people.reload();
    void syncAfterChange();
    return { ok: true };
  };

  const renameMember = (userId: string, name: string) => changeMember((ofFarm) => renameMemberOnPhone(database, ofFarm, userId, name));

  const removeMember = (userId: string) => changeMember((ofFarm) => removeMemberOnPhone(database, ofFarm, userId));

  const undoChange = async (userId: string): Promise<void> => {
    if (farmId) {
      await undoMemberChange(database, farmId, userId);
      await people.reload();
    }
  };

  return (
    <MembersContext.Provider
      value={{
        status: people.data ? "ready" : "loading",
        members: people.data ?? [],
        invites: codesOnScreen,
        outOfDate: (lastResult !== null && !lastResult.ok) || (codes.farmId === farmId && codes.notRead),
        refresh,
        invite,
        cancelInvite,
        renameMember,
        removeMember,
        undoChange,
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
