export type PaymentDetails = { description: string; items: {name:string;qty:number|null;unitPrice:number|null;amount:number|null}[]; subtotal:number|null; discount:number|null; charges:{label:string;amount:number;included:boolean}[]; total:number|null; warnings:string[] };
/** Browser side of the Google and payment-e-mail integrations. Tokens never reach the browser; this only talks to /api/finance. */
export type InboundSource = { forwarding: boolean; address: string; enabled: boolean; mailCount: number; lastMailAt: string | null; trusted: number; forwardCode: string | null };
export type InboundSummary = { configured: boolean; broad?: boolean; broadFilter?: string; filter: string; source: InboundSource | null; review: number; importReady: number; autoRecent: number };
export type ReviewItem = {
  id: string; channel: string; status: "review" | "failed"; reason: string; confidence: number; createdAt: string;
  parsed: { settlement?: { gross: number; fee: number }; loanMail?: "reminder" | "receipt"; amount?: number; kind?: "out" | "in" | "tf"; transfer?: { from: string; to: string; toName?: string; amount: number; fee?: number }; direction?: string; merchant?: string; categoryId?: string; accountId?: string; accountHint?: string; at?: string; subject?: string; issuer?: string; details?: PaymentDetails; flags?: string[]; bill?: boolean; due?: string | null; generic?: boolean; suggest?: "in" | "out" | null; suggestFrom?: "hint" | "mail" | null };
};
export type GoogleStatus = {
  configured: boolean; connected: boolean; email: string | null; features: { calendar: boolean; drive: boolean; gmail: boolean }; /** Running now: granted by Google and not switched off. */ active: { calendar: boolean; sheets: boolean; receipts: boolean };
  gmail: { enabled: boolean; lastPolledAt: string | null; error: string | null; fetched: number } | null;
  calendar: { events: number }; drive: { folderId?: string | null; uploaded: number; failed: number; hold: string | null; lastCheckedAt: string | null };
  sheet: { url: string | null; status: string; lastSyncedAt: string | null; error: string | null; hold: string | null; pending: boolean; stats: Record<string, number> } | null;
  /** Extra Gmail inboxes (read-only), next to the main Google account. */ mailboxes?: Mailbox[];
};
export type Mailbox = { id: string; email: string; enabled: boolean; connected: boolean; lastPolledAt: string | null; error: string | null; fetched: number };
export type GoogleFeature = "calendar" | "drive" | "gmail";

export const GOOGLE_FEATURES = ["drive", "gmail", "calendar"] as const;

export function missingGoogleFeatures(
  google: { configured: boolean; features: GoogleStatus["features"]; gmail: { enabled: boolean } | null } | null,
): GoogleFeature[] {
  if (!google?.configured) return [];
  return GOOGLE_FEATURES.filter((feature) => !google.features[feature] || (feature === "gmail" && !google.gmail?.enabled));
}

export async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api/finance${path}`, { credentials: "include", ...init, headers: { Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}) } });
  if (res.status === 401) { const m = await import("../identity-adapter"); if (await m.recoverPaySession()) await new Promise<never>(() => {}); }
  const body = (await res.json().catch(() => ({}))) as T & { success?: boolean; error?: string };
  if (!res.ok || body.success === false) throw Object.assign(new Error(body.error || `HTTP ${res.status}`), { code: body.error, status: res.status });
  return body;
}

const AUTO_SEEN = "djiwa-auto-seen";
/** The "new from e-mail" notice goes away once the person has looked at it. */
export const markAutoSeen = () => { try { window.localStorage.setItem(AUTO_SEEN, new Date().toISOString()); } catch { /* storage blocked */ } };
export const readAutoSeen = () => { try { return window.localStorage.getItem(AUTO_SEEN); } catch { return null; } };
export const getInbound = () => { const s = readAutoSeen(); return call<InboundSummary & { success: true }>(`/inbound${s ? `?autoSince=${encodeURIComponent(s)}` : ""}`); };
/** Opt in (or out) of recognising money movements from senders outside the bank / e-wallet list. Everything found this way waits for a tap. */
export const setBroad = (enabled: boolean) => call<{ broad: boolean }>("/inbound/broad", { method: "POST", body: JSON.stringify({ enabled }) });
export const createSource = (rotate = false) => call<{ source: InboundSource }>("/inbound/source", { method: "POST", body: JSON.stringify({ rotate }) });
export const removeSource = (wipe: boolean) => call<object>(`/inbound/source${wipe ? "?wipe=1" : ""}`, { method: "DELETE" });
export const getReview = (offset=0) => call<{ items: ReviewItem[];total:number }>(`/inbound/review?offset=${offset}`);
export const bulkReview = (ids:string[],action:"approve"|"reject")=>call<{results:{id:string;ok:boolean}[]}>("/inbound/bulk",{method:"POST",body:JSON.stringify({ids,action})});
export const rereadItem = (id:string)=>call<{details:PaymentDetails}>(`/inbound/${encodeURIComponent(id)}/reread`,{method:"POST"});
export type ReviewEdits = { loanId?: string; amount?: number; kind?: "out" | "in"; categoryId?: string; accountId?: string; note?: string; /** Due date (YYYY-MM-DD) for a bill reminder. */ at?: string };
export const approveItem = (id: string, edits: ReviewEdits = {}) => call<{ entryId: string }>(`/inbound/${encodeURIComponent(id)}/approve`, { method: "POST", body: JSON.stringify(edits) });
export const rejectItem = (id: string) => call<object>(`/inbound/${encodeURIComponent(id)}/reject`, { method: "POST" });
export type Origin = { id: string; channel: string; senderDomain: string; status: string; issuer: string; subject: string; receivedAt: string; details?: PaymentDetails };
export const getOrigin = (id: string) => call<{ origin: Origin }>(`/inbound/${encodeURIComponent(id)}/origin`);

/** Entries read from an extra Gmail inbox: inbound message id -> inbox id. Anything else from mail is the main account. */
export const getMailboxMap = () => call<{ map: Record<string, string> }>("/mailbox-map");
export const getGoogle = () => call<GoogleStatus & { success: true }>("/google/status");
/** After Google's consent the browser lands on /integrasi; this remembers where the person was really headed. */
const AFTER_GOOGLE = "dpx-after-google";
export const rememberAfterGoogle = (path: string) => { try { sessionStorage.setItem(AFTER_GOOGLE, path); } catch { /* optional */ } };
export const takeAfterGoogle = () => { try { const p = sessionStorage.getItem(AFTER_GOOGLE); sessionStorage.removeItem(AFTER_GOOGLE); return p; } catch { return null; } };
export const connectGoogle = (features: GoogleFeature[]) => call<{ url: string }>("/google/connect", { method: "POST", body: JSON.stringify({ features }) });
export const confirmSheetDeletes = () => call<object>("/google/sheets/confirm", { method: "POST" });
export const confirmDriveRemovals = () => call<object>("/google/drive/confirm", { method: "POST" });
export type WalletCheck = { issuer: string; days: number; processed: number; outcomes: Record<string, number> };
/** Looks in Gmail again for one wallet's bank or e-wallet (last `days` days) and adds what was missed. */
export const checkWalletMail = (accountId: string, days = 30) => call<WalletCheck>("/google/gmail/wallet-check", { method: "POST", body: JSON.stringify({ accountId, days }) });
export const pollGmailNow = () => call<object>("/google/gmail/poll", { method: "POST" });
export type SwitchKey = "calendar" | "sheets" | "receipts";
export const featureOff = (key: SwitchKey) => call<object>(`/google/feature/${key}/off`, { method: "POST" });
export const featureOn = (key: SwitchKey) => call<object>(`/google/feature/${key}/on`, { method: "POST" });
export const gmailOff = () => call<object>("/google/gmail/off", { method: "POST" });
export const disconnectGoogle = () => call<object>("/google/disconnect", { method: "POST" });
export const syncGoogle = async (what: "calendar" | "drive" | "sheets") => {
  const result = await call<Record<string, unknown>>(what === "sheets" ? "/google/sheets/export" : `/google/${what}/sync`, { method: "POST" });
  if (result.ok === false) throw new Error("GOOGLE_SYNC_FAILED");
  return result;
};

/** What the review card needs to show a channel. */
export const CHANNEL_NAME: Record<string, string> = { bca: "BCA", blu: "blu", mandiri: "Mandiri", bri: "BRI", btn: "BTN", bni: "BNI", cimb: "CIMB Niaga", jago: "Jago", jenius: "Jenius", seabank: "SeaBank", gopay: "GoPay", ovo: "OVO", dana: "DANA", shopeepay: "ShopeePay", linkaja: "LinkAja", grab: "Grab", tokopedia: "Tokopedia", pln: "PLN", telkom: "Telkom", bpjs: "BPJS" };

/* ---- Import of old Gmail mail ---- */
export type ImportPreview = {
  sure: { count: number; income: number; expense: number }; check: { count: number; reasons?: { why: string; count: number }[] };
  months: { month: string; count: number; income: number; expense: number }[]; categories: { categoryId: string; count: number; total: number }[];
  /** Every bank in the scan, with what each would record: shown whole even when some are left out. */ issuers?: { id: string; sure: number; check: number; expense: number; income: number }[];
};
export type ImportState = {
  id: string; status: "scanning" | "ready" | "done" | "cancelled" | "undone" | "failed"; periodDays: number; scanned: number; staged: number; progress: number;
  /** Inbox read by this import (null = main Google account). */ accountId?: string | null; accountEmail?: string | null;
  error: string | null; committed: number; movedToReview: number; scanningTo: string | null; since: string | null; preview?: ImportPreview;
  /** Done imports: what became of the mail that went to the queue, judged now. */ live?: { pending: number; approved: number; rejected: number; uncategorized: number };
  lastSyncedAt?: string | null; issuers?: string[]; mode?: "period" | "since-last";
};
export type ImportItem = { id: string; channel: string; confidence: number; parsed: { merchant?: string; amount?: number; kind?: string; subject?: string; sample?: string; issuer?: string; at?: string } };
export type ImportStart = { /** Extra inbox to read; omitted = main Google account. */ accountId?: string | null; /** Start where the last finished import stopped. */ since?: "last"; /** Only these banks (issuer ids). */ issuers?: string[] };
export const startImport = (days: number, o: ImportStart = {}) => call<{ id: string }>("/google/gmail/import", { method: "POST", body: JSON.stringify({ days, ...o }) });
export const getImport = (exclude: string[] = []) => call<{ import: ImportState | null }>(`/google/gmail/import${exclude.length ? `?exclude=${encodeURIComponent(exclude.join(","))}` : ""}`);
export const getImportItems = (id: string) => call<{ items: ImportItem[] }>(`/google/gmail/import/${encodeURIComponent(id)}/items`);
export const commitImport = (id: string, exclude: string[] = []) => call<{ committed: number; movedToReview: number; transfers: number }>(`/google/gmail/import/${encodeURIComponent(id)}/commit`, { method: "POST", body: JSON.stringify({ exclude }) });
export const undoImport = (id: string) => call<{ removed: number }>(`/google/gmail/import/${encodeURIComponent(id)}/undo`, { method: "POST" });
export const cancelImport = () => call<object>("/google/gmail/import/cancel", { method: "POST" });

/* ---- Review queue grouped by shop ---- */
export type ReviewGroup = { key: string; name: string; kind: "out" | "in"; count: number; total: number; flagged: number; categoryId: string; firstAt: string | null; lastAt: string | null; sample: { at: string | null; amount: number }[] };
export type GroupResult = { approved: number; skipped: number; income: number; expense: number; months: { y: number; m: number; n: number; out: number; inc: number }[] };
export const getReviewGroups = () => call<{ groups: ReviewGroup[]; groupedItems: number; total: number }>("/inbound/groups");
export const approveReviewGroup = (key: string, categoryId: string, accountId?: string) => call<GroupResult>("/inbound/groups/approve", { method: "POST", body: JSON.stringify({ key, categoryId, accountId }) });
export const rejectReviewGroup = (key: string) => call<{ rejected: number }>("/inbound/groups/reject", { method: "POST", body: JSON.stringify({ key }) });

/** Apps Script alternative: a script the user pastes into their own Google account posts bank mail to a private URL. No Google permission for Djiwa Pay is involved. */
export type HookInfo = { available?: boolean; enabled: boolean; url?: string; script?: string; lastAt?: string | null; lastStatus?: string | null; lastReason?: string | null; received?: number; scriptVersion?: number; currentScriptVersion?: number };
export const getHook = () => call<HookInfo & { success: true }>("/inbound/hook");
export const createHook = (rotate = false) => call<HookInfo & { success: true }>("/inbound/hook", { method: "POST", body: JSON.stringify({ rotate }) });
export const removeHook = () => call<object>("/inbound/hook", { method: "DELETE" });

export type ResetResult = { epoch: number; removed: Record<string, number>; importId: string | null; importError: string | null };
/** Wipes all finance data on the server (not the account, wallet or Google link). `importDays` restarts the Gmail import; null skips it. */
export const resetFinanceData = (importDays: number | null) => call<ResetResult>("/reset", { method: "POST", body: JSON.stringify({ confirm: "RESET", ...(importDays === null ? {} : { importDays }) }) });

export const connectMailbox = () => call<{ url: string }>("/google/gmail/accounts/connect", { method: "POST" });
export const setMailbox = (id: string, act: "on" | "off" | "poll") => call<object>(`/google/gmail/accounts/${encodeURIComponent(id)}/${act}`, { method: "POST" });
export const removeMailbox = (id: string) => call<object>(`/google/gmail/accounts/${encodeURIComponent(id)}`, { method: "DELETE" });
/** Inboxes an import can read: the main Google account (id null) when its Gmail is on, then each extra inbox that is on. */
export const importSources = (g: GoogleStatus | null) => [...(g?.connected && g.features.gmail && g.gmail?.enabled ? [{ id: null as string | null, email: g.email ?? "Akun Google" }] : []), ...(g?.mailboxes ?? []).filter((m) => m.enabled && m.connected).map((m) => ({ id: m.id as string | null, email: m.email }))];
