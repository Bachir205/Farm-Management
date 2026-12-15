import { randomUUID } from "expo-crypto";
import { supabase } from "@/lib/supabase/client";

const deviceKey = "farm.push.device";
export const preference = (user: string) => `farm.push.${user}`;
export function deviceId() {
  const saved = localStorage.getItem(deviceKey);
  if (saved) return saved;
  const id = randomUUID();
  localStorage.setItem(deviceKey, id);
  return id;
}

// Keep opt-out behind any registration already being sent.
let pending = Promise.resolve();
export function serialize(change: () => Promise<void>) {
  const result = pending.then(change);
  pending = result.catch(() => undefined);
  return result;
}

export async function unregister(user: string) {
  const id = localStorage.getItem(deviceKey);
  if (!id) return;
  localStorage.setItem(preference(user), "removing");
  await serialize(async () => {
    const { error } = await supabase.from("push_tokens").delete().eq("user_id", user).eq("device_id", id).abortSignal(AbortSignal.timeout(5000));
    if (error) throw error;
    localStorage.removeItem(preference(user));
  });
}
