/** Gmail direct: fetches only mail from the listed bank / e-wallet senders and runs it through the same pipeline as forwarded mail.
 *  The message is taken raw from Gmail, so its DKIM signature can be verified exactly like mail that arrives by SMTP. */
import { notifyUser } from "./push.js";
import { googleReason, type Fetch, type GoogleCfg } from "./google.js";
import { mailboxIds, openMailbox, seenKey } from "./gmail-accounts.js";
import { ensureSource, processForUser, type Outcome, type PipelineDeps, type RawMail } from "./mail/pipeline.js";
import { ISSUERS } from "./mail/extract.js";
import { broadQuery } from "./mail/generic.js";
import type { MailCtx } from "./mail/smtp.js";
import type { Q, Tx } from "./sync.js";

const POLL_EVERY_MS = 5 * 60_000;
const BACKFILL_DAYS = 7;
const MAX_PER_POLL = 60;

export const senderQuery = () => `from:(${ISSUERS.flatMap((i) => i.domains).join(" OR ")})`;
export const gmailQuery = (since: Date, broad = false) => `${broad ? `(${senderQuery()}) OR (${broadQuery()})` : senderQuery()} after:${Math.floor(since.getTime() / 1000)}`;

export type PollDeps = { db: Tx; cfg: GoogleCfg; pipeline: PipelineDeps; toMail: (raw: Buffer, ctx: MailCtx) => Promise<RawMail>; f?: Fetch; now?: () => Date; test?: boolean };
export type PollResult = { ok: boolean; processed: number; outcomes: Record<string, number>; error?: string };

export async function enableGmail(db: Q, userId: string) {
  await ensureSource(db, userId);
  await db.query("insert into finance.gmail_sync(user_id,enabled,next_poll_at) values($1,true,now()) on conflict(user_id) do update set enabled=true, next_poll_at=now(), last_error=null", [userId]);
}
export async function disableGmail(db: Q, userId: string) {
  await db.query("delete from finance.gmail_sync where user_id=$1", [userId]);
  await db.query("delete from finance.gmail_seen where user_id=$1", [userId]);
}
export const pollSoon = (db: Q, userId: string) => db.query("update finance.gmail_sync set next_poll_at=now() where user_id=$1 and enabled", [userId]);

/** `accountId` null polls the primary Google connection; otherwise one of the extra inboxes. */
export async function pollGmail(d: PollDeps, userId: string, accountId: string | null = null): Promise<PollResult> {
  const f = d.f ?? fetch, now = (d.now ?? (() => new Date()))();
  const outcomes: Record<string, number> = {};
  const done = async (error: string | null, processed: number, advance: boolean): Promise<PollResult> => {
    // Sambungan Google yang mati tidak bisa memperbaiki dirinya sendiri: beri tahu orangnya sekali sehari.
    if (error && /NOT_CONNECTED|GMAIL_401|GMAIL_403|FORBIDDEN/i.test(error)) void notifyUser(d.db, userId, { id: `reauth-${new Date(now).toISOString().slice(0, 10)}`, topic: "sistem", tone: "warn", label: "Integrasi email", title: "Sambungkan ulang email", message: "Akses email berhenti, jadi catatan otomatis tidak jalan. Buka Integrasi untuk menyambungkan lagi.", route: "/akun", at: new Date().toISOString() });
    await d.db.query(`update finance.${accountId ? "gmail_accounts" : "gmail_sync"} set last_error=$2, fetched_count=fetched_count+$3, next_poll_at=now()+($4 * interval '1 millisecond'), last_polled_at=case when $5 then now() else last_polled_at end where user_id=$1 ${accountId ? "and id=$6" : ""}`, [userId, error, processed, error ? POLL_EVERY_MS * 2 : POLL_EVERY_MS, advance, ...(accountId ? [accountId] : [])]);
    return { ok: !error, processed, outcomes, ...(error ? { error } : {}) };
  };
  const state = (await (accountId ? d.db.query("select last_polled_at from finance.gmail_accounts where user_id=$1 and id=$2 and enabled", [userId, accountId]) : d.db.query("select last_polled_at from finance.gmail_sync where user_id=$1 and enabled", [userId]))).rows[0];
  if (!state) return { ok: false, processed: 0, outcomes, error: "DISABLED" };
  const box = await openMailbox(d.db, d.cfg, userId, accountId, f);
  if ("error" in box) return done(box.error, 0, false);
  const token = box.token, conn = { email: box.email };
  const since = state.last_polled_at ? new Date(new Date(state.last_polled_at).getTime() - 15 * 60_000) : new Date(now.getTime() - BACKFILL_DAYS * 86400_000);
  const auth = { authorization: `Bearer ${token}` };
  const broad = (await d.db.query("select broad from finance.inbound_sources where user_id=$1", [userId])).rows[0]?.broad === true;

  const ids: string[] = [];
  let page: string | undefined;
  for (let i = 0; i < 3 && ids.length < MAX_PER_POLL; i++) {
    const res = await f(`https://gmail.googleapis.com/gmail/v1/users/me/messages?${new URLSearchParams({ q: gmailQuery(since, broad), maxResults: "30", ...(page ? { pageToken: page } : {}) })}`, { headers: auth });
    if (res.status === 403 || res.status === 401) return done(res.status === 403 ? `GMAIL_FORBIDDEN:${await googleReason(res)}` : "NOT_CONNECTED", 0, false);
    if (!res.ok) return done(`GMAIL_${res.status}`, 0, false);
    const j = (await res.json()) as { messages?: { id: string }[]; nextPageToken?: string };
    ids.push(...(j.messages ?? []).map((m) => m.id));
    page = j.nextPageToken;
    if (!page) break;
  }

  const trusted = Number((await ensureSource(d.db, userId)).trusted_count ?? 0);
  let processed = 0;
  for (const id of ids.slice(0, MAX_PER_POLL)) {
    if ((await d.db.query("select 1 from finance.gmail_seen where user_id=$1 and gmail_id=$2", [userId, seenKey(accountId, id)])).rows.length) continue;
    const res = await f(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=raw`, { headers: auth });
    if (res.status === 404) { await d.db.query("insert into finance.gmail_seen(user_id,gmail_id) values($1,$2) on conflict do nothing", [userId, seenKey(accountId, id)]); continue; }
    if (!res.ok) return done(`GMAIL_${res.status}`, processed, false);
    const { raw } = (await res.json()) as { raw?: string };
    if (!raw) continue;
    try {
      const mail = await d.toMail(Buffer.from(raw, "base64url"), { ip: "", helo: "", sender: "", host: "gmail", recipients: [String(conn.email ?? "")], trustGoogleVerdict: true });
      const out: Outcome = await processForUser(d.pipeline, userId, trusted, mail, { mailboxId: accountId });
      outcomes[out.status] = (outcomes[out.status] ?? 0) + 1;
      processed++;
    } catch (e) { return done(`PARSE_${(e instanceof Error ? e.message : "error").slice(0, 60)}`, processed, false); }
    await d.db.query("insert into finance.gmail_seen(user_id,gmail_id) values($1,$2) on conflict do nothing", [userId, seenKey(accountId, id)]);
  }
  await d.db.query("delete from finance.gmail_seen where seen_at < now() - interval '30 days'");
  return done(null, processed, true);
}

/** One scheduler tick: polls the few users whose turn has come. */
export async function runDue(d: PollDeps, limit = 5) {
  const due = await d.db.query(`select g.user_id from finance.gmail_sync g join finance.google_connections c on c.user_id=g.user_id
    where g.enabled and g.next_poll_at <= now() and c.refresh_enc is not null ${d.test ? "" : "and g.user_id not like 'itest-%'"} order by g.next_poll_at limit $1`, [limit]);
  const out: Record<string, PollResult> = {};
  for (const r of due.rows) { try { out[r.user_id] = await pollGmail(d, r.user_id as string); } catch (e) { console.error("gmail poll", e instanceof Error ? e.message : e); } }
  const extra = await d.db.query(`select id,user_id from finance.gmail_accounts where enabled and refresh_enc is not null and next_poll_at <= now() ${d.test ? "" : "and user_id not like 'itest-%'"} order by next_poll_at limit $1`, [limit]);
  for (const r of extra.rows) { try { out[`${r.user_id}:${r.id}`] = await pollGmail(d, r.user_id as string, r.id as string); } catch (e) { console.error("gmail poll extra", e instanceof Error ? e.message : e); } }
  return out;
}

/** Looks again, right now, for the mail of one bank or e-wallet over the last `days` days. It never moves the regular poll's cursor
 *  and does not trust the "already seen" list: the pipeline itself drops what was recorded, so only what was missed is added. */
/** Every connected inbox of the person; reports the first inbox's error only when none could be read. */
export async function checkIssuerMail(d: PollDeps, userId: string, domains: string[], days: number): Promise<PollResult> {
  const ids = await mailboxIds(d.db, userId);
  if (!ids.length) ids.push(null);
  let total: PollResult | null = null, firstError: PollResult | null = null;
  for (const id of ids) {
    const r = await checkOne(d, userId, id, domains, days);
    if (!r.ok) { firstError ??= r; continue; }
    if (!total) total = r; else { total.processed += r.processed; for (const [k, v] of Object.entries(r.outcomes)) total.outcomes[k] = (total.outcomes[k] ?? 0) + v; }
  }
  return total ?? firstError!;
}
async function checkOne(d: PollDeps, userId: string, accountId: string | null, domains: string[], days: number): Promise<PollResult> {
  const f = d.f ?? fetch, outcomes: Record<string, number> = {};
  const fail = (error: string): PollResult => ({ ok: false, processed: 0, outcomes, error });
  if (!domains.length) return fail("NO_ISSUER");
  const box = await openMailbox(d.db, d.cfg, userId, accountId, f);
  if ("error" in box) return fail(box.error);
  const token = box.token, conn = { email: box.email };
  const auth = { authorization: `Bearer ${token}` }, since = Math.floor(((d.now ?? (() => new Date()))().getTime() - days * 86400_000) / 1000);
  const ids: string[] = []; let page: string | undefined;
  for (let i = 0; i < 4 && ids.length < 100; i++) {
    const res = await f(`https://gmail.googleapis.com/gmail/v1/users/me/messages?${new URLSearchParams({ q: `from:(${domains.join(" OR ")}) after:${since}`, maxResults: "50", ...(page ? { pageToken: page } : {}) })}`, { headers: auth });
    if (res.status === 401 || res.status === 403) return fail(res.status === 403 ? `GMAIL_FORBIDDEN:${await googleReason(res)}` : "NOT_CONNECTED");
    if (!res.ok) return fail(`GMAIL_${res.status}`);
    const j = (await res.json()) as { messages?: { id: string }[]; nextPageToken?: string };
    ids.push(...(j.messages ?? []).map((m) => m.id)); page = j.nextPageToken; if (!page) break;
  }
  const trusted = Number((await ensureSource(d.db, userId)).trusted_count ?? 0);
  let processed = 0;
  for (const id of ids.slice(0, 100)) {
    const res = await f(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=raw`, { headers: auth });
    if (!res.ok) continue;
    const { raw } = (await res.json()) as { raw?: string }; if (!raw) continue;
    try {
      const mail = await d.toMail(Buffer.from(raw, "base64url"), { ip: "", helo: "", sender: "", host: "gmail", recipients: [String(conn.email ?? "")], trustGoogleVerdict: true });
      const out: Outcome = await processForUser(d.pipeline, userId, trusted, mail);
      outcomes[out.status] = (outcomes[out.status] ?? 0) + 1; processed++;
    } catch { outcomes.failed = (outcomes.failed ?? 0) + 1; }
  }
  return { ok: true, processed, outcomes };
}
