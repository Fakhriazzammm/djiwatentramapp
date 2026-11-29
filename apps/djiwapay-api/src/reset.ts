import { unlink } from "node:fs/promises";
import { join } from "node:path";
import { lockLoanChanges } from "./loans/reconcile.js";
import type { Q, Tx } from "./sync.js";

/**
 * Starts a person's finance over: every record, plan, receipt, rule the app learned and every e-mail it read is removed,
 * so connected mail can be imported again from scratch. Kept: the login and personal data (auth server), the Djiwa Pay wallet
 * (separate service), the Google connection, the forwarding address and phone hook, push subscriptions and daily quotas.
 * A Google Sheet already exported is left untouched in the person's Drive and is no longer synced (a new one is made on the next export).
 */
export const RESET_CONFIRM = "RESET";

// Order matters only for readability: there are no foreign keys between these tables.
const WIPE = [
  "entries", "accounts", "categories", "budgets", "goals", "debts", "loans", "bills", "assets", "receipts", "asset_stickers",
  "merchant_rules", "payee_meta", "discovery_decisions", "account_alias", "sender_hints", "ai_category_cache",
  "stock_trades", "stock_prices", "stock_settings", "topup_fix_backup",
  "inbound_messages", "inbound_skips", "gmail_seen", "mailbox_seen",
  "sheet_rows", "google_sheet_exports", "google_drive_files", "google_drive_state",
] as const;

export type ResetResult = { epoch: number; removed: Record<string, number>; files: string[] };

export async function resetFinance(db: Tx, userId: string): Promise<ResetResult> {
  return db.tx(async (q: Q) => {
    await lockLoanChanges(q, userId);   // the same per-person lock the sync and the mail pipeline take for loans
    const files = [
      ...(await q.query("select image_path p from finance.receipts where user_id=$1 and image_path is not null", [userId])).rows.map((r) => r.p as string),
      ...(await q.query("select raw_path p from finance.asset_stickers where user_id=$1 and raw_path is not null union all select final_path from finance.asset_stickers where user_id=$1 and final_path is not null", [userId])).rows.map((r) => r.p as string),
    ];
    const removed: Record<string, number> = {};
    await q.query("delete from finance.gmail_import_seen where import_id in (select id from finance.gmail_import where user_id=$1)", [userId]);
    removed.gmail_import = (await q.query("delete from finance.gmail_import where user_id=$1 returning 1", [userId])).rows.length;
    for (const t of WIPE) removed[t] = (await q.query(`delete from finance.${t} where user_id=$1 returning 1`, [userId])).rows.length;
    const r = await q.query(`insert into finance.profiles(user_id,onboarded,version,reset_epoch,reset_at) values($1,false,1,1,now())
      on conflict(user_id) do update set onboarded=false, overrides='{}'::jsonb, pockets='[]'::jsonb, version=finance.profiles.version+1,
        reset_epoch=finance.profiles.reset_epoch+1, reset_at=now(), updated_at=now() returning reset_epoch`, [userId]);
    // Mail arriving from now on is read again; the live poll starts at once.
    await q.query("update finance.gmail_sync set next_poll_at=now(), last_error=null where user_id=$1", [userId]);
    return { epoch: Number(r.rows[0].reset_epoch), removed, files: files.filter((f) => f && !f.includes("..")) };
  });
}

/** Image files belong to rows that are gone; removing them is best effort. */
export async function removeFiles(dir: string, files: string[]) {
  for (const f of files) await unlink(join(dir, f)).catch(() => {});
}
