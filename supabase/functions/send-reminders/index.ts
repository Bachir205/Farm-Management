import { deliver, type Recipient } from "./delivery.ts";

// Deno supplies the runtime; no additional dependency in the mobile build.
declare const Deno: { env: { get: (key: string) => string | undefined }; serve: (callback: (request: Request) => Promise<Response>) => void };
const url = Deno.env.get("SUPABASE_URL");
const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const secret = Deno.env.get("CRON_SECRET");
const server = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
const reply = (status: number) => Response.json({ ok: false }, { status });

async function rpc(name: string, values: object) {
  const result = await fetch(`${url}/rest/v1/rpc/${name}`, { method: "POST", headers: server, body: JSON.stringify(values) });
  if (!result.ok) throw new Error("Reminder request failed");
}
async function send(rows: Recipient[]) {
  return deliver(
    rows,
    async (messages) => {
      const response = await fetch("https://exp.host/--/api/v2/push/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(messages),
      });
      if (!response.ok) throw new Error("Delivery failed");
      return (await response.json()).data;
    },
    (row) => rpc("retire_push_token", { registration: row.registration, invalid_token: row.token }),
  );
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
      const query = new URLSearchParams({ select: "registration:id,token,language", user_id: `eq.${user.id}`, farm_id: `eq.${body.farmId}` });
      if (typeof body.deviceId === "string") query.set("device_id", `eq.${body.deviceId}`);
      const result = await fetch(`${url}/rest/v1/push_tokens?${query}`, { headers });
      if (!result.ok) return reply(403);
      const report = await send(await result.json());
      return Response.json(report, { status: report.sent ? 200 : 422 });
    }
    if (body?.mode !== "daily" || !secret || request.headers.get("x-cron-secret") !== secret) return reply(401);

    // Read the delivery list before retiring stale registrations to keep offsets stable.
    const rows: Recipient[] = [];
    while (true) {
      const page = await fetch(`${url}/rest/v1/rpc/daily_reminders?order=registration&limit=500&offset=${rows.length}`, { headers: server });
      if (!page.ok) return reply(502);
      const data: Recipient[] = await page.json();
      if (!data.length) break;
      rows.push(...data);
    }
    return Response.json(await send(rows));
  } catch {
    return reply(502);
  }
});
