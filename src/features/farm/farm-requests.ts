import { supabase } from "@/lib/supabase/client";

import type { Farm, FarmRole } from "./remembered-farm";

// What can go wrong when asking the server about farms, as the names the
// screens translate. The server's own messages are in English and are never shown.
export type FarmErrorCode = "offline" | "invalidCode" | "unknown";

type Failure = { ok: false; error: FarmErrorCode };
export type FarmsAnswer = { ok: true; farms: Farm[] } | Failure;
export type FarmAnswer = { ok: true; farm: Farm } | Failure;

// A request without an answer is given up after this long, so that nothing
// waits for ever on a bad connection.
const patience = 15000;

function withPatience() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), patience);
  return { signal: controller.signal, done: () => clearTimeout(timer) };
}

// Status 0: the request did not reach the server, or no answer came back in time.
const failure = (status: number): Failure => ({ ok: false, error: status === 0 ? "offline" : "unknown" });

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

// Creates the farm of this user, who becomes its owner.
export async function createFarm(userId: string, name: string): Promise<FarmAnswer> {
  // On a bad connection the farm may already exist: an earlier try reached the
  // server and only its answer was lost. Trying again must not make a second one.
  const existing = await loadMyFarms(userId, { retry: false });
  if (!existing.ok) {
    return existing;
  }
  const owned = existing.farms.find((farm) => farm.role === "owner");
  if (owned) {
    return { ok: true, farm: await renamed(owned, name) };
  }

  const limit = withPatience();
  // The server sets the owner (the signed-in user) and adds them to the members.
  const { data, error, status } = await supabase
    .from("farms")
    .insert({ name })
    .select("id, name")
    .abortSignal(limit.signal)
    .single();
  limit.done();
  if (error) {
    return failure(status);
  }
  return { ok: true, farm: { id: data.id, name: data.name, role: "owner" } };
}

// Gives the farm the name that was just typed, if it has another one. A farm
// that keeps its first name is not a failure: it can be renamed later.
async function renamed(farm: Farm, name: string): Promise<Farm> {
  if (farm.name === name) {
    return farm;
  }
  const limit = withPatience();
  const { error } = await supabase.from("farms").update({ name }).eq("id", farm.id).abortSignal(limit.signal);
  limit.done();
  return error ? farm : { ...farm, name };
}

// Joins the farm an invitation code belongs to. A code works once.
export async function joinFarm(userId: string, code: string): Promise<FarmAnswer> {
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
    // Joining is only offered to someone without a farm, so a farm found now is the one that try joined.
    const joinedEarlier = mine.farms.at(0);
    return joinedEarlier ? { ok: true, farm: joinedEarlier } : { ok: false, error: "invalidCode" };
  }
  const joined = mine.farms.find((farm) => farm.id === farmId);
  return joined ? { ok: true, farm: joined } : { ok: false, error: "unknown" };
}
