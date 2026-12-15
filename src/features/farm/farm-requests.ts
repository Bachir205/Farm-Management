import { supabase } from "@/lib/supabase/client";
import { requestFailure as failure, withPatience, type RequestErrorCode } from "@/lib/supabase/request-tools";

import type { Farm, FarmRole } from "./farm-records";

// What can go wrong when asking the server about farms, as the names the
// screens translate: what can go wrong with any request, and a code that is refused.
export type FarmErrorCode = RequestErrorCode | "invalidCode";

type Failure = { ok: false; error: FarmErrorCode };
export type FarmsAnswer = { ok: true; farms: Farm[] } | Failure;
export type FarmAnswer = { ok: true; farm: Farm } | Failure;

// The code Postgres gives to an error raised by a function of ours.
const raisedByFunction = "P0001";

// The farms of this user that still exist, the oldest membership first.
// With `retry` the request is sent a few more times when the connection drops:
// right for a check nobody is waiting on, too slow behind a button.
export async function loadMyFarms(userId: string, { retry }: { retry: boolean }): Promise<FarmsAnswer> {
  const limit = withPatience();
  const { data, error, status } = await supabase
    .from("farm_members")
    .select("role, farms!inner(id, name, deleted_at)")
    .eq("user_id", userId)
    .is("deleted_at", null)
    .order("created_at", { ascending: true })
    .abortSignal(limit.signal)
    .retry(retry);
  limit.done();
  if (error) {
    return failure(status);
  }

  const farms = data
    // A farm its owner has deleted is still readable by its members, so that their phones learn about it.
    .filter((membership) => membership.farms.deleted_at === null)
    .map((membership): Farm => {
      const role: FarmRole = membership.role === "owner" ? "owner" : "worker";
      return { id: membership.farms.id, name: membership.farms.name, role };
    });
  return { ok: true, farms };
}

// A farm is not created here: it is written on the phone under an id made
// there, and the sync sends it (see createFarm in farm-records.ts). Joining a
// farm is the server's to decide, so it is asked.

// Joins the farm an invitation code belongs to. A code works once. `alreadyIn`
// names the farms this person was in before, as the phone knows them: someone
// who has a farm can join another.
export async function joinFarm(userId: string, code: string, alreadyIn: readonly string[] = []): Promise<FarmAnswer> {
  const limit = withPatience();
  const { data: farmId, error, status } = await supabase
    .rpc("accept_farm_invite", { p_code: code })
    .abortSignal(limit.signal);
  limit.done();

  if (error && error.code !== raisedByFunction) {
    return failure(status);
  }
  // Either way the list of memberships decides. An accepted code is used up,
  // and the farm's name comes with that list. A refused code (the function
  // raises one error for a code that does not exist, has expired or was already
  // used) may have been used by this user's own earlier try, whose answer was lost.
  const mine = await loadMyFarms(userId, { retry: !error });
  if (!mine.ok) {
    return mine;
  }
  if (error) {
    // A farm they were not in before is the one that earlier try joined. The
    // farms they had already say nothing about this code.
    const joinedEarlier = mine.farms.find((farm) => !alreadyIn.includes(farm.id));
    return joinedEarlier ? { ok: true, farm: joinedEarlier } : { ok: false, error: "invalidCode" };
  }
  const joined = mine.farms.find((farm) => farm.id === farmId);
  return joined ? { ok: true, farm: joined } : { ok: false, error: "unknown" };
}
