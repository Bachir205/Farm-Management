// Whether this phone is written to, for each person who has signed in on it, and what the
// server holds of that. Without the network and without the phone itself, so that the tests
// can play every order of things.

// What someone has decided on this phone. It stays while they are signed out: back again,
// it rings again.
//   on        it rings for them
//   blocked   they wanted it to, and have since forbidden it in the settings of the phone
//   removing  it is not to ring any more, and the server has not heard it yet
// Without a word it does not ring: they never asked for it, or the server knows that it is over.
export type Decision = "on" | "blocked" | "removing";

// One row for each farm of the person (see push_tokens in 0010 and 0028).
export type Registration = {
  user_id: string;
  farm_id: string;
  device_id: string;
  token: string;
  platform: string;
  language: string;
  // What this app understands of what it is sent.
  app_level: number;
  time_zone: string | null;
  sound: boolean;
  vibration: boolean;
  // The reminders of tasks that this phone gives by itself, in this farm.
  own_reminders: string[];
};

export type Told = { text: string; at: number };

export type RegistrationStore = {
  decision: (user: string) => Decision | null;
  decide: (user: string, decision: Decision | null) => void;
  // Who the server may still hold this phone for, whoever is signed in now.
  holder: () => string | null;
  hold: (user: string | null) => void;
  // What the server was last told, and when: to say nothing twice.
  told: () => Told | null;
  noteTold: (told: Told | null) => void;
  // Each of these throws when the server could not be asked. A farm that does not take the
  // phone, as the person has just left it, answers "refused": it keeps nothing from the others.
  register: (row: Registration) => Promise<"taken" | "refused">;
  remove: (user: string, device: string) => Promise<void>;
  release: (device: string) => Promise<void>;
};

// Told again after half a day, also when nothing has changed: the server lets go of a phone
// that Google or Apple no longer finds, and that can be back.
export const tellAgainAfter = 12 * 60 * 60 * 1000;

// One thing at a time, in the order it was asked: a phone that is turned off while it is
// being registered is turned off in the end.
let pending: Promise<unknown> = Promise.resolve();
function serialize<Result>(change: () => Promise<Result>): Promise<Result> {
  const result = pending.then(change);
  pending = result.catch(() => undefined);
  return result;
}

// Registers the phone in all the farms of a person, the one they are in first. `current`
// says whether that is still wanted, as someone may be signing out in the meantime. What
// has changed goes again, and the same is not said twice.
export function registerPhone(store: RegistrationStore, rows: readonly Registration[], current: () => boolean, now = Date.now()): Promise<void> {
  const [first] = rows;
  if (!first) {
    return Promise.resolve();
  }
  const active = () => current() && store.decision(first.user_id) === "on";
  return serialize(async () => {
    const text = JSON.stringify(rows);
    const told = store.told();
    if (!active() || (told?.text === text && now >= told.at && now - told.at < tellAgainAfter)) {
      return;
    }
    store.hold(first.user_id);
    let everywhere = true;
    for (const row of rows) {
      if (!active()) {
        return;
      }
      everywhere = (await store.register(row)) === "taken" && everywhere;
    }
    // A farm that did not take it is asked again the next time: it may be new, and still on its way to the server.
    store.noteTold(everywhere ? { text, at: now } : null);
  });
}

async function takeAway(store: RegistrationStore, user: string, device: string | null): Promise<void> {
  store.noteTold(null);
  if (device) {
    await store.remove(user, device);
  }
  if (store.holder() === user) {
    store.hold(null);
  }
}

// The person wants nothing on this phone any more. It holds here at once, and without a
// connection the server hears of it the next time they are on this phone.
export function turnOff(store: RegistrationStore, user: string, device: string | null): Promise<void> {
  store.decide(user, "removing");
  return serialize(async () => {
    await takeAway(store, user, device);
    if (store.decision(user) === "removing") {
      store.decide(user, null);
    }
  });
}

// The person signs out: nothing of theirs comes to this phone until they are back.
export const leavePhone = (store: RegistrationStore, user: string, device: string | null): Promise<void> => serialize(() => takeAway(store, user, device));

// Somebody left without a connection, or their account was closed from elsewhere, and
// nobody is signed in: the phone itself stops listening. `forget` is the phone's own.
export function forgetToken(store: RegistrationStore, nobody: () => boolean, forget: () => Promise<void>): Promise<void> {
  return serialize(async () => {
    if (store.holder() && nobody()) {
      await forget();
      store.noteTold(null);
      store.hold(null);
    }
  });
}

// What has to be put right before the phone is registered, each time the app comes in
// front: an account that left without a connection, and a permission that the person has
// changed in the settings of the phone. What they decided stays: allowed again, it rings again.
export function bringInStep(store: RegistrationStore, user: string, device: string | null, allowed: boolean, current: () => boolean): Promise<void> {
  return serialize(async () => {
    if (!current()) {
      return;
    }
    const holder = store.holder();
    if (holder && holder !== user && device) {
      await store.release(device);
      store.hold(null);
      store.noteTold(null);
      if (store.decision(holder) === "removing") {
        store.decide(holder, null);
      }
    }
    const decision = store.decision(user);
    if (decision === "removing") {
      await takeAway(store, user, device);
      store.decide(user, null);
    } else if (decision === "on" && !allowed) {
      await takeAway(store, user, device);
      if (store.decision(user) === "on") {
        store.decide(user, "blocked");
      }
    } else if (decision === "blocked" && allowed) {
      store.decide(user, "on");
    }
  });
}
