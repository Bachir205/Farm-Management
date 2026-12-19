// Keep an opt-out behind the write already sent, but cancel any registration
// still waiting to start. The preference survives an offline removal.
type DeviceRow = { user_id: string; farm_id: string; device_id: string; token: string; language: string; platform: string };
export type RegistrationStore = {
  preference: (user: string) => string | null;
  save: (user: string, state: "removing" | null) => void;
  upsert: (row: DeviceRow) => Promise<void>;
  refreshOthers: (row: DeviceRow) => Promise<void>;
  remove: (user: string, device: string) => Promise<void>;
};

let pending = Promise.resolve();
function serialize(change: () => Promise<void>) {
  const result = pending.then(change);
  pending = result.catch(() => undefined);
  return result;
}

export function registerDevice(store: RegistrationStore, row: DeviceRow, current: () => boolean) {
  const active = () => current() && store.preference(row.user_id) === "on";
  return serialize(async () => {
    if (!active()) return;
    await store.upsert(row);
    if (active()) await store.refreshOthers(row);
  });
}

export function clearDevice(store: RegistrationStore, user: string, device: string | null) {
  store.save(user, "removing");
  return serialize(async () => {
    if (device) await store.remove(user, device);
    if (store.preference(user) === "removing") store.save(user, null);
  });
}
