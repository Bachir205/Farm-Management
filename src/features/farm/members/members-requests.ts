import { supabase } from "@/lib/supabase/client";
import { requestFailure as failure, withPatience, type RequestFailure } from "@/lib/supabase/request-tools";

// The people of a farm are read from the phone's own database (see
// members-records.ts). What is here needs the server: the codes, which are
// made and used with a connection, and for now what the owner changes.

// A code that waits for the person it was made for.
export type Invite = {
  id: string;
  code: string;
  // Who the code is for, as the owner typed it.
  memberName: string;
  // The moment the code stops working.
  expiresAt: string;
};

export type InvitesAnswer = { ok: true; invites: Invite[] } | RequestFailure;
export type InviteAnswer = { ok: true; invite: Invite; alreadyWaiting: boolean } | RequestFailure;
export type DoneAnswer = { ok: true } | RequestFailure;
// `removedAt` is the moment the server was given for the removal.
export type RemovedAnswer = { ok: true; removedAt: string } | RequestFailure;

// Every request here is behind a screen someone is looking at, so none is sent
// again by itself when the connection drops: the answer "no connection" comes at once.

const inviteColumns = "id, code, member_name, expires_at";

type InviteRow = { id: string; code: string; member_name: string; expires_at: string };

const toInvite = (row: InviteRow): Invite => ({
  id: row.id,
  code: row.code,
  memberName: row.member_name,
  expiresAt: row.expires_at,
});

// The codes of this farm that can still be used, the newest first. The server
// only shows them to the owner.
export async function loadInvites(farmId: string): Promise<InvitesAnswer> {
  const limit = withPatience();
  const { data, error, status } = await supabase
    .from("farm_invites")
    .select(inviteColumns)
    .eq("farm_id", farmId)
    .is("accepted_at", null)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false })
    .abortSignal(limit.signal)
    .retry(false);
  limit.done();
  if (error) {
    return failure(status);
  }
  return { ok: true, invites: data.map(toInvite) };
}

const sameName = (first: string, second: string) => first.trim().toLocaleLowerCase() === second.trim().toLocaleLowerCase();

// Makes the code that lets this person join the farm as a worker. The code
// works once, for a week.
export async function createInvite(farmId: string, memberName: string): Promise<InviteAnswer> {
  // One code per person. On a bad connection the code may already exist: an
  // earlier try reached the server and only its answer was lost. Trying again
  // must not make a second one.
  const waiting = await loadInvites(farmId);
  if (!waiting.ok) {
    return waiting;
  }
  const alreadyThere = waiting.invites.find((invite) => sameName(invite.memberName, memberName));
  if (alreadyThere) {
    return { ok: true, invite: alreadyThere, alreadyWaiting: true };
  }

  const limit = withPatience();
  // The server makes the code and sets who created it.
  const { data, error, status } = await supabase
    .from("farm_invites")
    .insert({ farm_id: farmId, member_name: memberName })
    .select(inviteColumns)
    .abortSignal(limit.signal)
    .single();
  limit.done();
  if (error) {
    return failure(status);
  }
  return { ok: true, invite: toInvite(data), alreadyWaiting: false };
}

// Takes back a code nobody has used. A code that was used in the meantime is
// left alone: the list of members then shows who joined with it.
export async function cancelInvite(inviteId: string): Promise<DoneAnswer> {
  const limit = withPatience();
  const { error, status } = await supabase
    .from("farm_invites")
    .delete()
    .eq("id", inviteId)
    .is("accepted_at", null)
    .abortSignal(limit.signal);
  limit.done();
  return error ? failure(status) : { ok: true };
}

// Removes a worker from the farm. The row stays, marked as removed, so that
// the worker's phone learns about it. The server refuses this to anyone but
// the owner, and on the owner's own row.
export async function removeMember(farmId: string, userId: string): Promise<RemovedAnswer> {
  const removedAt = new Date().toISOString();
  const limit = withPatience();
  const { error, status } = await supabase
    .from("farm_members")
    .update({ deleted_at: removedAt })
    .eq("farm_id", farmId)
    .eq("user_id", userId)
    .is("deleted_at", null)
    .abortSignal(limit.signal);
  limit.done();
  return error ? failure(status) : { ok: true, removedAt };
}
