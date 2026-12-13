// What every request to the server shares, whatever the feature that sends it.

// What can go wrong with any request, as the names the screens translate. The
// server's own messages are in English and are never shown.
//   offline  the request did not reach the server, or no answer came back in time
//   unknown  the server answered with an error
export type RequestErrorCode = "offline" | "unknown";

export type RequestFailure = { ok: false; error: RequestErrorCode };

// A request without an answer is given up after this long, so that nothing
// waits for ever on a bad connection.
const patience = 15000;

// Gives the signal that ends a request after that time. Call `done` once the answer is there.
export function withPatience() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), patience);
  return { signal: controller.signal, done: () => clearTimeout(timer) };
}

// The failure a request ended with, from the status of its answer. Status 0 is
// what supabase-js reports when there was no answer at all.
export const requestFailure = (status: number): RequestFailure => ({
  ok: false,
  error: status === 0 ? "offline" : "unknown",
});
