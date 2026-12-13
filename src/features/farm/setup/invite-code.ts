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

// The code as it is shown and shared: two groups of five, easier to read out
// and to copy by hand. The field that takes a code drops the space.
export function spacedInviteCode(code: string) {
  const half = inviteCodeLength / 2;
  return `${code.slice(0, half)} ${code.slice(half)}`;
}
