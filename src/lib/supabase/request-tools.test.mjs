// Checks that no request waits for ever, with the real client of the app's
// server and a server on this computer that takes requests and never answers.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";

import { createClient } from "@supabase/supabase-js";

import { toAuthErrorCode } from "../../features/auth/auth-errors.ts";
import { fetchWithPatience, requestFailure } from "./request-tools.ts";

// Long enough for a busy computer to open the connection before the limit: the server has to see each request.
const limits = { usual: 1500, upload: 4000 };
const taken = [];
let server;
let supabase;

before(async () => {
  server = createServer((request) => {
    taken.push(`${request.method} ${request.url.split("?")[0]}`);
    request.resume();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  supabase = createClient(`http://127.0.0.1:${server.address().port}`, "sample-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: fetchWithPatience(limits) },
  });
});
after(() => {
  server.closeAllConnections();
  server.close();
});

// What a request ends with, and how long it took. One that is still waiting well after the limit is a failure.
async function ended(request) {
  const start = Date.now();
  let timer;
  const forEver = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("still waiting")), 12000);
  });
  try {
    return { answer: await Promise.race([request, forEver]), after: Date.now() - start };
  } finally {
    clearTimeout(timer);
  }
}

test("signing in and creating an account say there is no connection when no answer comes", async () => {
  const person = { email: "awa@example.test", password: "a sample password" };
  for (const request of [() => supabase.auth.signInWithPassword(person), () => supabase.auth.signUp(person)]) {
    const { answer } = await ended(request());
    assert.equal(toAuthErrorCode(answer.error), "offline");
  }
  assert.deepEqual(taken.splice(0), ["POST /auth/v1/token", "POST /auth/v1/signup"]);
});

test("a picture on its way has longer than the rest, and ends too: it does not hold the sync", async () => {
  const pictures = supabase.storage.from("sheep-photos");
  const upload = await ended(pictures.upload("farm/sheep.jpg", new Uint8Array(2000).buffer, { contentType: "image/jpeg" }));
  assert.ok(upload.answer.error);
  assert.ok(upload.after >= limits.upload - 50, `${upload.after} ms`);
  const address = await ended(pictures.createSignedUrl("farm/sheep.jpg", 60));
  assert.ok(address.answer.error);
  assert.ok(address.after < limits.upload, `${address.after} ms`);
});

test("a request with a limit of its own keeps it", async () => {
  const { answer, after: waited } = await ended(supabase.from("farms").select("id").abortSignal(AbortSignal.timeout(2500)).retry(false));
  assert.equal(answer.status, 0);
  assert.ok(waited >= 2450, `${waited} ms`);
});

test("a phone that reached nothing is told apart from a server that answers with an error, or not in time", async () => {
  // As the readings of the sync ask, with a limit of their own (see fetchPageFromServer).
  const readFrom = async (client, limit) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limit);
    const { answer } = await ended(client.from("farms").select("id").abortSignal(controller.signal).retry(false));
    clearTimeout(timer);
    return requestFailure(answer.status, controller.signal.aborted);
  };
  const clientOf = (port) => createClient(`http://127.0.0.1:${port}`, "sample-key", { auth: { persistSession: false, autoRefreshToken: false } });

  assert.deepEqual(await readFrom(supabase, 700), { ok: false, error: "offline", gaveUp: true });

  const failing = createServer((_, response) => {
    response.writeHead(503, { "content-type": "application/json" });
    response.end('{"message":"busy"}');
  });
  await new Promise((resolve) => failing.listen(0, "127.0.0.1", resolve));
  const { port } = failing.address();
  assert.deepEqual(await readFrom(clientOf(port), 8000), { ok: false, error: "unknown" });

  // Nothing listens there any more.
  failing.closeAllConnections();
  await new Promise((resolve) => failing.close(resolve));
  assert.deepEqual(await readFrom(clientOf(port), 8000), { ok: false, error: "offline" });
});
