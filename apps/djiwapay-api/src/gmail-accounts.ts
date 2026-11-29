/** Extra Gmail inboxes. The main Google connection (google_connections) stays the "primary" inbox; every other address a person adds
 *  is a read-only Gmail grant of its own here, polled and imported exactly like the primary one. Tokens are encrypted like the primary's. */
import { createHash, randomBytes } from "node:crypto";
import { accessToken, decrypt, encrypt, SCOPES, type Fetch, type GoogleCfg } from "./google.js";
import type { Q } from "./sync.js";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
export const MAX_EXTRA = 5;
/** Marks the OAuth `state` of an extra inbox so the shared callback can tell it from the primary connection. */
export const EXTRA_STATE = ".mailbox";
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isAccountId = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/** An inbox to read: `id` null is the primary connection. `seenKey` keeps Gmail message ids of different inboxes apart. */
export type Mailbox = { id: string | null; email: string; token: string };
export const seenKey = (accountId: string | null, gmailId: string) => (accountId ? `${accountId}:${gmailId}` : gmailId);

export async function startExtra(db: Q, cfg: GoogleCfg, userId: string) {
  const live = Number((await db.query("select count(*)::int n from finance.gmail_accounts where user_id=$1 and refresh_enc is not null", [userId])).rows[0]?.n ?? 0);
  if (live >= MAX_EXTRA) throw new Error("TOO_MANY");
  await db.query("delete from finance.gmail_accounts where user_id=$1 and refresh_enc is null", [userId]);   // abandoned attempts
  const state = `${randomBytes(32).toString("base64url")}${EXTRA_STATE}`;
  await db.query("insert into finance.gmail_accounts(user_id,state_hash,state_expires_at,enabled) values($1,$2,now()+interval '10 minutes',false)", [userId, hash(state)]);
  const params = new URLSearchParams({ client_id: cfg.clientId, redirect_uri: cfg.redirectUri, response_type: "code", access_type: "offline", prompt: "select_account consent", scope: [SCOPES.email, SCOPES.gmail].join(" "), state });
  return `${AUTH_URL}?${params}`;
}

export async function finishExtra(db: Q, cfg: GoogleCfg, code: string, state: string, f: Fetch = fetch) {
  const pending = (await db.query("select id,user_id from finance.gmail_accounts where state_hash=$1 and state_expires_at > now()", [hash(state)])).rows[0];
  if (!pending) throw new Error("STATE_EXPIRED");
  const drop = () => db.query("delete from finance.gmail_accounts where id=$1 and refresh_enc is null", [pending.id]);
  const res = await f(TOKEN_URL, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: cfg.redirectUri, grant_type: "authorization_code" }) });
  if (!res.ok) { await drop(); throw new Error("GOOGLE_REJECTED"); }
  const t = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number; scope?: string };
  const scopes = String(t.scope ?? "").split(/\s+/).filter(Boolean);
  if (!scopes.includes(SCOPES.gmail)) { await drop(); throw new Error("NO_FEATURE_GRANTED"); }
  if (!t.refresh_token) { await drop(); throw new Error("NO_REFRESH_TOKEN"); }
  let email: string | null = null;
  try { const info = await f(USERINFO_URL, { headers: { authorization: `Bearer ${t.access_token}` } }); if (info.ok) email = ((await info.json()) as { email?: string }).email ?? null; } catch { /* checked below */ }
  if (!email) { await drop(); throw new Error("NO_EMAIL"); }
  const userId = pending.user_id as string;
  const primary = (await db.query("select email from finance.google_connections where user_id=$1 and refresh_enc is not null", [userId])).rows[0]?.email as string | undefined;
  const twin = (await db.query("select id from finance.gmail_accounts where user_id=$1 and lower(email)=lower($2) and id<>$3", [userId, email, pending.id])).rows[0];
  if ((primary && primary.toLowerCase() === email.toLowerCase()) || twin) { await drop(); throw new Error("ALREADY_CONNECTED"); }
  await db.query(`update finance.gmail_accounts set email=$2, access_enc=$3, refresh_enc=$4, expires_at=now()+($5 * interval '1 second'), granted_scopes=$6,
    enabled=true, next_poll_at=now(), state_hash=null, state_expires_at=null, updated_at=now() where id=$1`, [pending.id, email, encrypt(cfg.key, t.access_token), encrypt(cfg.key, t.refresh_token), t.expires_in ?? 3600, scopes]);
  return { userId, accountId: pending.id as string, email };
}

async function extraToken(db: Q, cfg: GoogleCfg, userId: string, id: string, f: Fetch): Promise<{ token: string; email: string } | null> {
  const c = (await db.query("select email,access_enc,refresh_enc,expires_at,granted_scopes from finance.gmail_accounts where user_id=$1 and id=$2", [userId, id])).rows[0];
  if (!c?.refresh_enc || !(c.granted_scopes as string[]).includes(SCOPES.gmail)) return null;
  if (c.access_enc && c.expires_at && new Date(c.expires_at).getTime() - Date.now() > 60_000) return { token: decrypt(cfg.key, c.access_enc), email: c.email };
  const res = await f(TOKEN_URL, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, refresh_token: decrypt(cfg.key, c.refresh_enc), grant_type: "refresh_token" }) });
  if (!res.ok) {
    if (res.status === 400 || res.status === 401) await db.query("update finance.gmail_accounts set access_enc=null, refresh_enc=null, expires_at=null, last_error='NOT_CONNECTED', updated_at=now() where id=$1", [id]);
    return null;
  }
  const t = (await res.json()) as { access_token: string; expires_in?: number };
  await db.query("update finance.gmail_accounts set access_enc=$2, expires_at=now()+($3 * interval '1 second'), updated_at=now() where id=$1", [id, encrypt(cfg.key, t.access_token), t.expires_in ?? 3600]);
  return { token: t.access_token, email: c.email };
}

/** A ready-to-read inbox, or a reason it cannot be read. */
export async function openMailbox(db: Q, cfg: GoogleCfg, userId: string, accountId: string | null, f: Fetch = fetch): Promise<Mailbox | { error: "NOT_CONNECTED" | "SCOPE_MISSING" }> {
  if (accountId) { const t = await extraToken(db, cfg, userId, accountId, f); return t ? { id: accountId, ...t } : { error: "NOT_CONNECTED" }; }
  const token = await accessToken(db, cfg, userId, f);
  if (!token) return { error: "NOT_CONNECTED" };
  const conn = (await db.query("select email,granted_scopes from finance.google_connections where user_id=$1", [userId])).rows[0];
  if (!conn || !(conn.granted_scopes as string[]).includes(SCOPES.gmail)) return { error: "SCOPE_MISSING" };
  return { id: null, email: String(conn.email ?? ""), token };
}

/** Every inbox of a person that is connected and switched on (primary first). */
export async function mailboxIds(db: Q, userId: string): Promise<(string | null)[]> {
  const primary = (await db.query("select 1 from finance.google_connections c join finance.gmail_sync g on g.user_id=c.user_id and g.enabled where c.user_id=$1 and c.refresh_enc is not null and $2 = any(c.granted_scopes)", [userId, SCOPES.gmail])).rows.length > 0;
  const extra = (await db.query("select id from finance.gmail_accounts where user_id=$1 and enabled and refresh_enc is not null order by created_at", [userId])).rows.map((r) => r.id as string);
  return [...(primary ? [null] : []), ...extra];
}

export async function listExtra(db: Q, userId: string) {
  return (await db.query("select id,email,enabled,refresh_enc is not null as connected,last_polled_at,last_error,fetched_count,created_at from finance.gmail_accounts where user_id=$1 and email is not null order by created_at", [userId])).rows.map((r) => ({
    id: r.id as string, email: r.email as string, enabled: Boolean(r.enabled), connected: Boolean(r.connected),
    lastPolledAt: r.last_polled_at ? new Date(r.last_polled_at).toISOString() : null, error: (r.last_error as string | null) ?? null, fetched: Number(r.fetched_count),
  }));
}

export async function setExtraEnabled(db: Q, userId: string, id: string, on: boolean) {
  return (await db.query("update finance.gmail_accounts set enabled=$3, next_poll_at=now(), last_error=null, updated_at=now() where user_id=$1 and id=$2 and refresh_enc is not null returning id", [userId, id, on])).rows.length > 0;
}

/** Revokes the grant and forgets the inbox. Records already made from its mail stay. */
export async function removeExtra(db: Q, cfg: GoogleCfg | null, userId: string, id: string, f: Fetch = fetch) {
  const row = (await db.query("delete from finance.gmail_accounts where user_id=$1 and id=$2 returning refresh_enc", [userId, id])).rows[0];
  if (!row) return false;
  if (row.refresh_enc && cfg) { try { await f(REVOKE_URL, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: decrypt(cfg.key, row.refresh_enc) }) }); } catch { /* best effort */ } }
  await db.query("delete from finance.gmail_seen where user_id=$1 and gmail_id like $2", [userId, `${id}:%`]);
  await db.query("delete from finance.inbound_messages where user_id=$1 and status in ('staged','ignored') and import_id in (select id from finance.gmail_import where user_id=$1 and account_id=$2 and status in ('scanning','ready'))", [userId, id]);
  await db.query("update finance.gmail_import set status='cancelled', finished_at=now() where user_id=$1 and account_id=$2 and status in ('scanning','ready')", [userId, id]);
  return true;
}
