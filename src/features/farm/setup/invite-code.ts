// An invitation code is 10 capital letters and digits. The owner reads it out,
// or sends it in a message.
export const inviteCodeLength = 10;

// What was typed or pasted, as the code itself: small letters become capitals,
// and the spaces or dashes of a code copied from a message are dropped.
export function toInviteCode(typed: string) {
  return typed
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, inviteCodeLength);
}
