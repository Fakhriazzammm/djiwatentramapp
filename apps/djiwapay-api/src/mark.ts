/** Mark talks (Fish voice agent). The server mints a short-lived session token so the Fish API key never reaches the browser. Capped per person per day. */
import type { Hono } from "hono";
import { reserveCall } from "./categorize.js";
import type { Q } from "./sync.js";

export const MARK_DAILY_LIMIT = 20;
type Fetch = typeof fetch;
export type MarkDeps = { db: Q; key?: string; agentId?: string; limit?: number; fetch?: Fetch };

const text = (v: unknown, max: number) => String(v ?? "").slice(0, max);

export function registerMarkRoutes(app: Hono, d: MarkDeps, uid: (c: any) => string, json: (c: any, body: unknown, status?: number) => Response) {
  app.post("/api/finance/mark/session", async (c) => {
    if (!d.key || !d.agentId) return json(c, { success: false, error: "VOICE_UNAVAILABLE" }, 503);
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const userId = uid(c);
    // Own counter row ("mark:" prefix) so talking never eats the categorize allowance.
    if (!(await reserveCall(d.db, `mark:${userId}`, d.limit ?? MARK_DAILY_LIMIT))) return json(c, { success: false, error: "LIMIT" }, 429);
    const tz = "Asia/Jakarta", at = new Date();
    const r = await (d.fetch ?? fetch)("https://api.fish.audio/v1/agent/sessions", {
      method: "POST", headers: { Authorization: `Bearer ${d.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ agent_id: d.agentId, end_user_id: userId, timezone: tz, dynamic_variables: {
        user_name: text(b.name, 60) || "kamu", facts: text(b.facts, 3000) || "tidak ada data",
        now: new Intl.DateTimeFormat("id-ID", { timeZone: tz, dateStyle: "full", timeStyle: "short" }).format(at),
        today: new Intl.DateTimeFormat("sv-SE", { timeZone: tz }).format(at),
      } }),
    }).catch(() => null);
    if (!r?.ok) return json(c, { success: false, error: "VOICE_FAILED" }, 502);
    return json(c, { success: true, session: await r.json() });
  });
}
