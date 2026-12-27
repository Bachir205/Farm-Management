import { deliver, type Recipient } from "./delivery.ts";
import { channelOf } from "./messages.ts";
import { run, type Answer, type Expo, type Server } from "./run.ts";

// Deno supplies the runtime; no additional dependency in the mobile build.
declare const Deno: { env: { get: (key: string) => string | undefined }; serve: (callback: (request: Request) => Promise<Response>) => void };
const url = Deno.env.get("SUPABASE_URL");
const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const secret = Deno.env.get("CRON_SECRET");
const server = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
const reply = (status: number) => Response.json({ ok: false }, { status });

// A run ends before whoever called it gives up waiting (see private.call_sender), and
// what is left goes in the next one. One request to Expo waits less than that.
const longestRun = 45000;
const longestRequest = 10000;

async function rpc(name: string, values: object) {
  const result = await fetch(`${url}/rest/v1/rpc/${name}`, { method: "POST", headers: server, body: JSON.stringify(values) });
  if (!result.ok) throw new Error("Reminder request failed");
  return result;
}
const rows = async (name: string, values: object) => (await rpc(name, values)).json();

// Expo asks for a token of its own only where the project says so.
const expoToken = Deno.env.get("EXPO_ACCESS_TOKEN");
async function askExpo(path: string, body: unknown): Promise<Answer> {
  const response = await fetch(`https://exp.host/--/api/v2/push/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(expoToken ? { Authorization: `Bearer ${expoToken}` } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(longestRequest),
  });
  const wait = Number(response.headers.get("retry-after"));
  return { status: response.status, body: await response.json().catch(() => null), ...(wait > 0 ? { retryAfter: wait } : {}) };
}

const database: Server = {
  claim: (most) => rows("claim_notification_deliveries", { most }),
  settle: async (results) => void (await rpc("settle_notification_deliveries", { results })),
  claimReceipts: (most) => rows("claim_notification_receipts", { most }),
  settleReceipts: async (results) => void (await rpc("settle_notification_receipts", { results })),
};
const expo: Expo = { send: (messages) => askExpo("send", messages), receipts: (ids) => askExpo("getReceipts", { ids }) };

async function send(recipients: Recipient[]) {
  return deliver(
    recipients,
    async (messages) => {
      const answer = await askExpo("send", messages);
      if (answer.status !== 200) throw new Error("Delivery failed");
      return (answer.body as { data: [] }).data;
    },
    async (row) => void (await rpc("retire_push_token", { registration: row.registration, invalid_token: row.token })),
  );
}

// The phones of whoever asks for a test message, with the caller's own right to read
// them. What a phone wants to hear is asked for too: a database of before that has no
// such columns, and is asked again without them.
async function registrationsOf(headers: Record<string, string>, userId: string, farmId: string, deviceId: unknown): Promise<Recipient[] | null> {
  for (const more of [",sound,vibration,app_level", ""]) {
    const query = new URLSearchParams({ select: `registration:id,token,language${more}`, user_id: `eq.${userId}`, farm_id: `eq.${farmId}` });
    if (typeof deviceId === "string") query.set("device_id", `eq.${deviceId}`);
    const result = await fetch(`${url}/rest/v1/push_tokens?${query}`, { headers });
    if (result.ok) {
      const found: (Recipient & { sound?: boolean; vibration?: boolean; app_level?: number })[] = await result.json();
      return found.map(({ sound = true, vibration = true, app_level = 1, ...row }) => ({
        ...row,
        channel: channelOf({ priority: "normal", sound, vibration, app_level }),
        silent: !sound,
      }));
    }
    if (result.status !== 400) return null;
  }
  return null;
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return reply(405);
  try {
    const body = await request.json().catch(() => null);
    if (body?.mode === "test") {
      const Authorization = request.headers.get("Authorization");
      if (!Authorization?.startsWith("Bearer ")) return reply(401);
      const headers = { apikey: Deno.env.get("SUPABASE_ANON_KEY")!, Authorization };
      const auth = await fetch(`${url}/auth/v1/user`, { headers });
      if (!auth.ok) return reply(401);
      const user = await auth.json();
      if (!user.id || typeof body.farmId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.farmId)) return reply(400);
      // Keep the caller's JWT on this query so RLS also enforces current membership.
      const found = await registrationsOf(headers, user.id, body.farmId, body.deviceId);
      if (!found) return reply(403);
      const report = await send(found);
      return Response.json(report, { status: report.sent ? 200 : 422 });
    }
    if (!secret || request.headers.get("x-cron-secret") !== secret) return reply(401);

    // What the database has written down to send (0028_notifications.sql).
    if (body?.mode === "run") return Response.json(await run(database, expo, { until: Date.now() + longestRun }));

    // The summary of before that, which nothing calls any more once 0029 is applied. It
    // stays as the way back.
    if (body?.mode !== "daily") return reply(401);
    // Read the delivery list before retiring stale registrations to keep offsets stable.
    const recipients: Recipient[] = [];
    while (true) {
      const page = await fetch(`${url}/rest/v1/rpc/daily_reminders?order=registration&limit=500&offset=${recipients.length}`, { headers: server });
      if (!page.ok) return reply(502);
      const data: Recipient[] = await page.json();
      if (!data.length) break;
      recipients.push(...data);
    }
    return Response.json(await send(recipients));
  } catch {
    return reply(502);
  }
});
