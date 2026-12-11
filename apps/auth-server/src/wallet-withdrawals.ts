import type { Hono } from "hono";
import type { Pool } from "pg";
import type { auth as defaultAuth } from "./auth.js";
import { createGuards, json, text } from "./manager-guards.js";

/**
 * Antrean penarikan saldo Djiwa Pay ke rekening bank, sisi admin.
 * Transfer bank dilakukan manual oleh admin di luar sistem; di sini admin hanya mencatat status.
 * Aturan saldo (tahan, potong, kembalikan) ada di fungsi SQL `pos.wallet_*_withdrawal`.
 */
const STATUSES = new Set(["pending_review", "processing", "paid", "failed", "rejected", "cancelled"]);

export function registerWalletWithdrawalRoutes(app: Hono, auth: typeof defaultAuth, pool: Pool) {
  const { owner } = createGuards(auth, pool);

  app.get("/api/admin-manager/wallet-withdrawals", async (c) => {
    const o = await owner(c); if ("res" in o) return o.res;
    const status = c.req.query("status") ?? "open";
    const where = status === "open" ? "w.status in ('pending_review','processing')" : STATUSES.has(status) ? "w.status = $1" : null;
    if (!where) return json({ success: false, error: "INVALID_STATUS" }, 400);
    const rows = await pool.query(
      `select w.request_id, w.customer_id, cu.name as customer_name, cu.email as customer_email, w.amount, w.fee, w.net_amount,
              w.bank_name, w.account_number, w.account_name, w.status, w.held, w.eta_from, w.eta_to, w.bank_reference,
              w.rejection_reason, w.created_at, w.processing_at, w.paid_at, w.processed_by
         from pos.customer_wallet_withdrawal_requests w left join pos.customers cu on cu.source_id = w.customer_id
        where ${where} order by w.created_at asc limit 200`,
      where.includes("$1") ? [status] : [],
    );
    const totals = await pool.query(
      `select status, count(*)::int as n, coalesce(sum(net_amount), 0)::bigint as net
         from pos.customer_wallet_withdrawal_requests where status in ('pending_review','processing') group by status`,
    );
    return json({ success: true, data: { items: rows.rows, totals: totals.rows } });
  });

  app.post("/api/admin-manager/wallet-withdrawals/:id/:action", async (c) => {
    const o = await owner(c); if ("res" in o) return o.res;
    const id = c.req.param("id");
    const action = c.req.param("action");
    if (!/^wdr_[0-9a-f]{32}$/.test(id)) return json({ success: false, error: "INVALID_ID" }, 400);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const reference = text(body.reference, 120);
    const reason = text(body.reason, 200);
    const operator = `${o.userId}`;
    let sql: string; let args: unknown[];
    if (action === "process") { sql = "select pos.wallet_advance_withdrawal($1,'processing',null,$2) as r"; args = [id, operator]; }
    else if (action === "paid") { sql = "select pos.wallet_advance_withdrawal($1,'paid',$2,$3) as r"; args = [id, reference, operator]; }
    else if (action === "reject" || action === "fail") {
      if (reason.length < 3) return json({ success: false, error: "REASON_REQUIRED" }, 400);
      sql = "select pos.wallet_close_withdrawal($1,$2,$3,$4) as r"; args = [id, action === "reject" ? "rejected" : "failed", reason, operator];
    } else return json({ success: false, error: "INVALID_ACTION" }, 400);
    try {
      const r = (await pool.query<{ r: Record<string, unknown> }>(sql, args)).rows[0]?.r ?? {};
      if (r.ok !== true) return json({ success: false, error: String(r.error || "REQUEST_FAILED") }, r.error === "NOT_FOUND" ? 404 : 409);
      return json({ success: true, data: r });
    } catch (error) {
      console.error("wallet-withdrawals", error);
      return json({ success: false, error: "REQUEST_FAILED" }, 500);
    }
  });
}
