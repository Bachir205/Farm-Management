// What every request to the server shares, whatever the feature that sends it.

// What can go wrong with any request, as the names the screens translate. The
// server's own messages are in English and are never shown.
//   offline  the request did not reach the server, or no answer came back in time
//   unknown  the server answered with an error
export type RequestErrorCode = "offline" | "unknown";

//
// `gaveUp` is there when this phone stopped waiting for an answer. The connection may be there, and
// slow: nobody is told then that this phone has none.
export type RequestFailure = { ok: false; error: RequestErrorCode; gaveUp?: true };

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
export const requestFailure = (status: number, gaveUp = false): RequestFailure => ({
  ok: false,
  error: status === 0 ? "offline" : "unknown",
  ...(status === 0 && gaveUp ? { gaveUp } : {}),
});

// The `fetch` of the client of the server: every request it sends is given up
// after a time, the reading of its answer included. A phone can hold a request
// on a connection that is no longer there, and without this the screen, or the
// whole sync, waits with it. A picture going up has longer. A request that
// brings its own signal keeps it. The limit is left running once the answer is
// read: ending a request that is over does nothing.
export const fetchWithPatience =
  (limits = { usual: patience, upload: 120000 }): typeof fetch =>
  (input, init) => {
    if (init?.signal) {
      return fetch(input, init);
    }
    const controller = new AbortController();
    const isUpload = init?.body !== undefined && init.body !== null && typeof init.body !== "string";
    setTimeout(() => controller.abort(), isUpload ? limits.upload : limits.usual);
    return fetch(input, { ...init, signal: controller.signal });
  };
