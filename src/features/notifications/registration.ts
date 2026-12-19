import { randomUUID } from "expo-crypto";
import { supabase } from "@/lib/supabase/client";
import { clearDevice, type RegistrationStore } from "./registration-flow";

const deviceKey = "farm.push.device";
export const preference = (user: string) => `farm.push.${user}`;
export function deviceId() {
  const saved = localStorage.getItem(deviceKey);
  if (saved) return saved;
  const id = randomUUID();
  localStorage.setItem(deviceKey, id);
  return id;
}

export const registrations: RegistrationStore = {
  preference: (user) => localStorage.getItem(preference(user)),
  save(user, value) {
    if (value === null) localStorage.removeItem(preference(user));
    else localStorage.setItem(preference(user), value);
  },
  async upsert(row) {
    const { error } = await supabase.from("push_tokens").upsert(row, { onConflict: "user_id,farm_id,device_id" }).abortSignal(AbortSignal.timeout(10000));
    if (error) throw error;
  },
  async refreshOthers({ user_id, device_id, language, token, farm_id }) {
    const { error } = await supabase
      .from("push_tokens")
      .update({ language, token })
      .eq("user_id", user_id)
      .eq("device_id", device_id)
      .neq("farm_id", farm_id)
      .abortSignal(AbortSignal.timeout(10000));
    if (error) throw error;
  },
  async remove(user, id) {
    const { error } = await supabase.from("push_tokens").delete().eq("user_id", user).eq("device_id", id).abortSignal(AbortSignal.timeout(5000));
    if (error) throw error;
  },
};

export async function unregister(user: string) {
  await clearDevice(registrations, user, localStorage.getItem(deviceKey));
}
