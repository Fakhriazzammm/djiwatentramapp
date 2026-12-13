/** Integrasi email yang putus atau macet: tanpa sambungan yang sehat, pengeluaran dari email berhenti tercatat.
 *  Penyapu ini mengingatkan sekali sehari (pagi–malam WIB) per inbox selama masalahnya belum beres. */
import { notifyUser, type PushPayload, type Sender } from "./push.js";
import { SCOPES } from "./google.js";

type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };
const WIB_MS = 7 * 3600_000;
const OPEN_HOUR = 8, CLOSE_HOUR = 20;
const STUCK_HOURS = 6;   // gagal terus selama ini = macet, bukan gangguan sesaat

/** Satu id per inbox per hari; dipakai juga oleh pemberitahuan saat polling gagal supaya keduanya tidak dobel. */
export const inboxAlertId = (accountId: string | null, now: Date) => `inbox-${accountId ?? "primary"}-${now.toISOString().slice(0, 10)}`;

export function inboxAlert(accountId: string | null, email: string | null, dead: boolean, now: Date): PushPayload {
  const who = email ? ` (${email})` : "";
  return {
    id: inboxAlertId(accountId, now), topic: "sistem", tone: "warn", label: "Integrasi email",
    title: dead ? "Sambungkan ulang email" : "Email gagal disinkronkan",
    message: dead
      ? `Akses email${who} terputus, jadi pengeluaran dari email tidak tercatat otomatis. Buka Integrasi untuk menyambungkan lagi.`
      : `Email${who} belum bisa dibaca lebih dari ${STUCK_HOURS} jam, jadi pengeluaran terbaru bisa terlewat. Buka Integrasi untuk memeriksanya.`,
    route: "/akun", at: now.toISOString(),
  };
}

export async function runInboxHealth(d: { db: Db; now?: Date; send?: Sender }): Promise<number> {
  const now = d.now ?? new Date();
  const hour = new Date(now.getTime() + WIB_MS).getUTCHours();
  if (hour < OPEN_HOUR || hour > CLOSE_HOUR) return 0;
  const stuck = `(x.last_error is not null and coalesce(x.last_polled_at, 'epoch') < now() - interval '${STUCK_HOURS} hours')`;
  const primary = (await d.db.query(
    `select x.user_id, c.email, (c.refresh_enc is null or not ($1 = any(c.granted_scopes))) as dead
       from finance.gmail_sync x left join finance.google_connections c on c.user_id = x.user_id
      where x.enabled and x.user_id not like 'itest-%' and (c.refresh_enc is null or not ($1 = any(c.granted_scopes)) or ${stuck})`, [SCOPES.gmail])).rows;
  const extra = (await d.db.query(
    `select x.id, x.user_id, x.email, (x.refresh_enc is null) as dead
       from finance.gmail_accounts x
      where x.enabled and x.email is not null and x.user_id not like 'itest-%' and (x.refresh_enc is null or ${stuck})`)).rows;
  let sent = 0;
  for (const r of primary) sent += await notifyUser(d.db, String(r.user_id), inboxAlert(null, r.email ?? null, Boolean(r.dead), now), d.send);
  for (const r of extra) sent += await notifyUser(d.db, String(r.user_id), inboxAlert(String(r.id), String(r.email), Boolean(r.dead), now), d.send);
  return sent;
}

/* ---- Google Spreadsheet, Drive (struk) dan Kalender: sama aturannya, satu pengingat per layanan per hari ---- */
const SERVICES = [
  { key: "sheets", off: "sheets", scope: SCOPES.drive, name: "Spreadsheet", used: "select user_id from finance.google_sheet_exports", what: "spreadsheet tidak ikut diperbarui" },
  { key: "drive", off: "receipts", scope: SCOPES.drive, name: "Google Drive", used: "select user_id from finance.google_drive_state", what: "struk tidak tersimpan ke Drive" },
  { key: "calendar", off: "calendar", scope: SCOPES.calendar, name: "Kalender", used: "select distinct user_id from finance.google_calendar_events", what: "tagihan tidak masuk ke Kalender" },
] as const;

function serviceAlert(key: string, name: string, title: string, message: string, now: Date): PushPayload {
  return { id: `google-${key}-${now.toISOString().slice(0, 10)}`, topic: "sistem", tone: "warn", label: `Integrasi ${name}`, title, message, route: "/akun", at: now.toISOString() };
}

export async function runGoogleHealth(d: { db: Db; now?: Date; send?: Sender }): Promise<number> {
  const now = d.now ?? new Date();
  const hour = new Date(now.getTime() + WIB_MS).getUTCHours();
  if (hour < OPEN_HOUR || hour > CLOSE_HOUR) return 0;
  const notTest = "c.user_id not like 'itest-%'";
  let sent = 0;
  for (const s of SERVICES) {
    const dead = (await d.db.query(
      `select c.user_id from finance.google_connections c where ${notTest} and c.user_id in (${s.used}) and not ($2 = any(c.off_features))
         and (c.refresh_enc is null or not ($1 = any(c.granted_scopes)))`, [s.scope, s.off])).rows;
    for (const r of dead) sent += await notifyUser(d.db, String(r.user_id), serviceAlert(s.key, s.name, "Sambungkan ulang Google", `Akses Google terputus, jadi ${s.what}. Buka Integrasi untuk menyambungkan lagi.`, now), d.send);
  }
  const stuck: { sql: string; key: string; name: string; title: (r: any) => string; message: (r: any) => string }[] = [
    { key: "sheets", name: "Spreadsheet", sql: `select e.user_id, e.status from finance.google_sheet_exports e join finance.google_connections c on c.user_id=e.user_id
        where ${notTest.replace("c.", "e.")} and c.refresh_enc is not null and not ('sheets' = any(c.off_features))
          and (e.status='missing' or (e.status='failed' and e.last_error is not null and coalesce(e.last_synced_at,'epoch') < now() - interval '${STUCK_HOURS} hours'))`,
      title: (r) => r.status === "missing" ? "Spreadsheet tidak ditemukan" : "Spreadsheet gagal diperbarui",
      message: (r) => r.status === "missing" ? "Spreadsheet-nya terhapus dari Google Drive, jadi tidak lagi diperbarui. Buka Integrasi untuk membuat ulang." : `Spreadsheet belum bisa diperbarui lebih dari ${STUCK_HOURS} jam. Buka Integrasi untuk memeriksanya.` },
    { key: "drive", name: "Google Drive", sql: `select s.user_id from finance.google_drive_state s join finance.google_connections c on c.user_id=s.user_id
        where ${notTest.replace("c.", "s.")} and c.refresh_enc is not null and not ('receipts' = any(c.off_features))
          and s.last_error is not null and coalesce(s.last_checked_at,'epoch') < now() - interval '${STUCK_HOURS} hours'`,
      title: () => "Google Drive gagal disinkronkan", message: () => `Struk belum bisa disinkronkan ke Drive lebih dari ${STUCK_HOURS} jam. Buka Integrasi untuk memeriksanya.` },
  ];
  for (const g of stuck) for (const r of (await d.db.query(g.sql)).rows) sent += await notifyUser(d.db, String(r.user_id), serviceAlert(g.key, g.name, g.title(r), g.message(r), now), d.send);
  return sent;
}
