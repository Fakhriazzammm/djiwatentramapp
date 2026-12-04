import type { Hono } from "hono";
import type { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { auth as defaultAuth } from "./auth.js";
import { createGuards, json, text, ROLES } from "./manager-guards.js";
import { loadSnapshot, wibDay } from "./manager-data.js";
import { periodSeries, resolveManagerPeriod } from "./manager-period.js";
import { runDailyPlan } from "./manager-ai.js";
import { registerManagerPayroll } from "./manager-payroll.js";
import { registerManagerKaryawan } from "./manager-karyawan.js";

/**
 * Manager/Supervisor operational modules. All reads reuse the same tables and
 * functions as admin/pos/karyawan; writes stay inside the manager-owned tables
 * plus the existing finance/inventory/leave services.
 */
type Auth = typeof defaultAuth;

const EXPENSE_STATUS = new Set(["draft", "saved", "pending_approval", "rejected"]);
const PO_STATUS = new Set(["draft", "sent", "received", "cancelled"]);
const PAYMENT_METHODS = new Set(["cash", "qris", "transfer", "debit", "credit", "ewallet"]);
const CATEGORY_SLUG = /^[a-z0-9_]{1,40}$/;
const rp = (n: number) => Math.round(n);

type Item = { name: string; qty: number; unit: string; price: number; total: number; category: string };

function cleanItems(input: unknown, allowed: Set<string>): Item[] {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 200).flatMap((raw) => {
    const v = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const name = text(v.name, 120);
    const qty = Number(v.qty);
    const price = Number(v.price);
    if (!name || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0) return [];
    const unit = text(v.unit, 20) || "pcs";
    const cat = text(v.category, 40);
    const category = allowed.has(cat) ? cat : "lainnya";
    const total = Number.isFinite(Number(v.total)) ? Number(v.total) : Math.round(qty * price);
    return [{ name, qty, unit, price, total: Math.max(0, total), category }];
  });
}

export function registerManagerModules(app: Hono, auth: Auth, pool: Pool) {
  const { member, owner } = createGuards(auth, pool);

  const setting = async (key: string, fallback: Record<string, unknown>) => {
    const r = await pool.query(`SELECT value FROM public.mgr_settings WHERE key = $1`, [key]);
    return { ...fallback, ...((r.rows[0]?.value ?? {}) as Record<string, unknown>) };
  };
  const categories = async () => {
    const r = await pool.query(`SELECT slug, label, icon FROM public.mgr_expense_categories WHERE active ORDER BY position, slug`);
    return r.rows as { slug: string; label: string; icon: string }[];
  };

  const POL_LABEL: Record<string, string> = {
    blind: "Hitung tanpa lihat stok", cycle: "Opname bertahap", perDay: "Bahan per hari", tolDefault: "Selisih wajar bahan biasa (%)", tolImportant: "Selisih wajar bahan penting (%)",
    tolAction: "Tindakan bila melebihi toleransi", recount: "Hitung ulang oleh orang lain", recountAbove: "Batas hitung ulang (%)", photoAbove: "Batas foto wajib (Rp)",
    finalJournal: "Jurnal otomatis saat selesai", clockoutBar: "Opname Bar wajib saat clock-out", clockoutDapur: "Opname Dapur wajib saat clock-out",
    schedBar: "Jadwal opname Bar", schedDapur: "Jadwal opname Dapur", schedGudang: "Jadwal opname Gudang", mgrNeedsOwner: "Perubahan aturan Manager perlu persetujuan Owner", lockHigh: "Kunci isi kemasan bahan penting",
    important: "Bahan penting (★)",
  };
  const logChange = async (actor: { id: string; name: string; role: string }, sourceApp: string, what: string, from: unknown, to: unknown) => {
    try {
      await pool.query(
        `INSERT INTO public.mgr_change_log (actor_id, actor_name, actor_role, source_app, what, from_value, to_value) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [actor.id, actor.name, actor.role, sourceApp, what.slice(0, 200), from === undefined ? "—" : String(from).slice(0, 80), String(to).slice(0, 80)],
      );
    } catch { /* log failure must not block the change */ }
  };
  const diffPolicy = async (key: string, next: Record<string, unknown>, actor: { id: string; name: string; role: string }, sourceApp: string) => {
    if (key !== "opname_policy") return;
    const prev = (await pool.query(`SELECT value FROM public.mgr_settings WHERE key = $1`, [key])).rows[0]?.value as Record<string, unknown> | undefined ?? {};
    for (const [k, v] of Object.entries(next)) {
      if (k === "important") continue;
      if (JSON.stringify(prev[k]) !== JSON.stringify(v)) await logChange(actor, sourceApp, POL_LABEL[k] ?? k, prev[k], v);
    }
  };

  // ---------- live activity feed (all apps), same source as admin ----------
  app.get("/api/manager/feed", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    try {
      const r = await pool.query(`SELECT public.admin_activity_feed(30) AS feed`);
      return json({ success: true, feed: r.rows[0]?.feed ?? [] });
    } catch {
      return json({ success: true, feed: [] });
    }
  });

  // ---------- dashboard ----------
  app.get("/api/manager/dashboard", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const day = wibDay(0);
    const [snap, tasks, doneToday, expenses] = await Promise.all([
      loadSnapshot(pool),
      pool.query(`SELECT count(*)::int AS n FROM public.mgr_tasks WHERE status = 'open' AND assignee_role = $1`, [m.role]),
      pool.query(`SELECT count(*)::int AS n FROM public.mgr_tasks WHERE status = 'done' AND assignee_role = $1 AND done_at >= $2`, [m.role, new Date(day.start).toISOString()]),
      pool.query(
        `SELECT f.source_id AS id, NULLIF(f.merchant, '') AS merchant, f.amount::text AS total,
                'saved' AS status, to_timestamp(f.tx_date / 1000.0) AS tx_date
           FROM pos.financial_transactions f
          WHERE f.tx_type = 'expense' AND f.status = 'completed'
            AND COALESCE(f.category, '') <> 'HPP'
            AND f.tx_date >= (extract(epoch from timestamptz '2020-01-01 00:00:00+07') * 1000)::bigint
            AND f.tx_date <= (extract(epoch from now() + interval '1 day') * 1000)::bigint
          ORDER BY f.tx_date DESC LIMIT 5`,
      ),
    ]);
    return json({
      success: true,
      name: m.name,
      role: m.role,
      snapshot: snap,
      tasks: { open: tasks.rows[0]?.n ?? 0, doneToday: doneToday.rows[0]?.n ?? 0 },
      recentExpenses: expenses.rows,
    });
  });

  app.post("/api/manager/plan/refresh", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const out = await runDailyPlan(pool);
    return json({ success: true, ...out });
  });

  // ---------- finance ----------
  app.get("/api/manager/finance", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    if (m.role !== "manager") return json({ success: false, error: "FORBIDDEN" }, 403);
    const now = Date.now();
    const periodInput = text(c.req.query("period"), 20);
    const fromInput = text(c.req.query("from"), 10);
    const toInput = text(c.req.query("to"), 10);
    let allStart: number | undefined;
    if (periodInput === "all" || !periodInput) {
      const min = await pool.query(
        `SELECT min(tx_date)::bigint AS min FROM pos.financial_transactions WHERE tx_date >= $1 AND tx_date <= $2`,
        [Date.parse("2020-01-01T00:00:00+07:00"), now],
      );
      const value = Number(min.rows[0]?.min ?? 0);
      if (value > 0) allStart = value;
    }
    const range = resolveManagerPeriod(periodInput, fromInput, toInput, now, allStart);
    const { start, end, hourly, bucket, period } = range;
    const series = periodSeries(start, end, bucket);
    const days = series.length;
    const groupFormat = hourly ? 'HH24":00"' : bucket === "month" ? "YYYY-MM" : "YYYY-MM-DD";
    const wibDate = `to_char(to_timestamp(tx_date / 1000.0) AT TIME ZONE 'Asia/Jakarta', '${groupFormat}')`;
    const [cash, sales, txs, byCategory, daily, channels, methods, heatmap] = await Promise.all([
      pool.query(`SELECT public.admin_cashflow_summary($1,$2) AS r`, [start, end]),
      pool.query(`SELECT public.admin_sales_summary($1::jsonb) AS r`, [JSON.stringify(series)]),
      pool.query(
        `SELECT source_id, tx_type, amount::text, category, description, merchant, tx_date, payment_method, status
           FROM pos.financial_transactions
          WHERE tx_date >= $1 AND tx_date < $2 AND COALESCE(category,'') <> 'HPP'
          ORDER BY tx_date DESC LIMIT 200`,
        [start, end],
      ),
      pool.query(
        `SELECT COALESCE(NULLIF(category,''),'lainnya') AS category, COALESCE(sum(amount),0)::text AS total
           FROM pos.financial_transactions
          WHERE tx_type = 'expense' AND tx_date >= $1 AND tx_date < $2 AND COALESCE(category,'') <> 'HPP'
          GROUP BY 1 ORDER BY sum(amount) DESC`,
        [start, end],
      ),
      pool.query(
        `SELECT ${wibDate} AS day, tx_type,
                COALESCE(sum(amount),0)::text AS total
           FROM pos.financial_transactions
          WHERE status = 'completed' AND tx_date >= $1 AND tx_date < $2 AND COALESCE(category,'') <> 'HPP'
          GROUP BY 1, 2`,
        [start, end],
      ).catch(() => ({ rows: [] as { day: string; tx_type: string; total: string }[] })),
      pool.query(
        `SELECT public.admin_order_channel(o.order_channel, o.source, o.source_app, o.business_unit) AS name, COALESCE(sum(o.total_amount),0)::text AS total
           FROM pos.orders o WHERE o.status IN ('paid','completed') AND o.created_at >= $1 AND o.created_at < $2 GROUP BY 1 ORDER BY sum(o.total_amount) DESC`,
        [start, end],
      ).catch(() => ({ rows: [] as { name: string; total: string }[] })),
      pool.query(
        `SELECT COALESCE(NULLIF(o.payment_method,''),'lainnya') AS name, COALESCE(sum(o.total_amount),0)::text AS total
           FROM pos.orders o WHERE o.status IN ('paid','completed') AND o.created_at >= $1 AND o.created_at < $2 GROUP BY 1 ORDER BY sum(o.total_amount) DESC`,
        [start, end],
      ).catch(() => ({ rows: [] as { name: string; total: string }[] })),
      pool.query(`SELECT public.admin_sales_heatmap($1,$2) AS r`, [start, end])
        .catch(() => ({ rows: [] as { r: unknown }[] })),
    ]);
    const c0 = (cash.rows[0]?.r ?? { income: 0, expense: 0, net: 0 }) as Record<string, number>;
    return json({
      success: true,
      days,
      hourly,
      period,
      bucket,
      range: { start, end },
      cash: { income: Number(c0.income ?? 0), expense: Number(c0.expense ?? 0), net: Number(c0.net ?? 0) },
      sales: (sales.rows[0]?.r ?? []) as { key: string; orders: number; revenue: number }[],
      transactions: txs.rows,
      byCategory: byCategory.rows.map((r) => ({ category: r.category as string, total: Number(r.total) })),
      daily: (daily.rows as { day: string; tx_type: string; total: string }[]).map((r) => ({ day: r.day, type: r.tx_type, total: Number(r.total) })),
      channels: (channels.rows as { name: string; total: string }[]).map((r) => ({ name: r.name, total: Number(r.total) })),
      methods: (methods.rows as { name: string; total: string }[]).map((r) => ({ name: r.name, total: Number(r.total) })),
      heatmap: (heatmap.rows[0]?.r ?? { sampleDays: 0, cells: [] }) as { sampleDays: number; cells: unknown[] },
    });
  });

  // ---------- expenses (shared with the Telegram bot tables) ----------
  app.get("/api/manager/expenses", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const status = text(c.req.query("status"), 20);
    const filter = EXPENSE_STATUS.has(status) ? status : "all";
    const [drafts, cats, policy, format] = await Promise.all([
      pool.query(
        `WITH finance_rows AS (
           SELECT
             f.source_id AS id,
             COALESCE(d.channel, CASE WHEN f.metadata->>'source' = 'yumi_finance_agent' THEN 'telegram' ELSE 'finance' END) AS channel,
             COALESCE(d.created_by, NULLIF(f.metadata->>'telegram_user_id', ''), 'finance') AS created_by,
             COALESCE(
               d.created_by_name,
               NULLIF(regexp_replace(COALESCE(f.metadata->>'notes', ''), '^Diproses oleh:[[:space:]]*', ''), ''),
               NULLIF(f.metadata->>'telegram_user_name', '')
             ) AS created_by_name,
             COALESCE(d.status, 'saved') AS status,
             COALESCE(
               d.photo_url,
               doc.receipt_image_url,
               NULLIF(f.metadata->>'receipt_image_url', ''),
               NULLIF(f.metadata->>'receiptImageUrl', '')
             ) AS photo_url,
             COALESCE(NULLIF(d.merchant, ''), NULLIF(f.merchant, '')) AS merchant,
             to_timestamp(f.tx_date / 1000.0) AS tx_date,
             COALESCE(NULLIF(d.payment_method, ''), NULLIF(f.payment_method, ''), 'cash') AS payment_method,
             CASE
               WHEN d.items IS NOT NULL AND jsonb_typeof(d.items) = 'array' AND jsonb_array_length(d.items) > 0 THEN d.items
               ELSE COALESCE(
                 (
                   SELECT jsonb_agg(jsonb_build_object(
                     'name', COALESCE(NULLIF(i->>'name', ''), NULLIF(i->>'rawName', ''), 'Item'),
                     'qty', COALESCE(NULLIF(i->>'quantity', '')::numeric, NULLIF(i->>'qty', '')::numeric, 1),
                     'unit', COALESCE(NULLIF(i->>'unit', ''), 'pcs'),
                     'price', COALESCE(NULLIF(i->>'price', '')::numeric, 0),
                     'total', COALESCE(NULLIF(i->>'total', '')::numeric, NULLIF(i->>'subtotal', '')::numeric, 0),
                     'category', f.category
                   ))
                   FROM jsonb_array_elements(
                     CASE
                       WHEN jsonb_typeof(f.metadata->'scanItems') = 'array' THEN f.metadata->'scanItems'
                       WHEN jsonb_typeof(f.metadata->'items') = 'array' THEN f.metadata->'items'
                       ELSE '[]'::jsonb
                     END
                   ) i
                 ),
                 jsonb_build_array(jsonb_build_object(
                   'name', COALESCE(NULLIF(f.description, ''), NULLIF(f.merchant, ''), 'Pengeluaran'),
                   'qty', 1, 'unit', 'pcs', 'price', f.amount, 'total', f.amount, 'category', f.category
                 ))
               )
             END AS items,
             f.amount::numeric AS total,
             f.source_id AS finance_source_id,
             d.decision_note,
             to_timestamp(f.tx_date / 1000.0) AS created_at
           FROM pos.financial_transactions f
           LEFT JOIN public.mgr_expense_drafts d ON d.finance_source_id = f.source_id
           LEFT JOIN LATERAL (
             SELECT r.receipt_image_url
             FROM pos.expense_receipt_documents r
             WHERE r.financial_transaction_source_id = f.source_id
             ORDER BY r.created_at DESC
             LIMIT 1
           ) doc ON true
           WHERE f.tx_type = 'expense'
             AND f.status = 'completed'
             AND COALESCE(f.category, '') <> 'HPP'
             AND f.tx_date >= (extract(epoch from timestamptz '2020-01-01 00:00:00+07') * 1000)::bigint
             AND f.tx_date <= (extract(epoch from now() + interval '1 day') * 1000)::bigint
         ),
         draft_rows AS (
           SELECT
             d.id::text AS id, d.channel, d.created_by, d.created_by_name, d.status, d.photo_url,
             d.merchant, d.tx_date, d.payment_method, d.items, d.total, d.finance_source_id,
             d.decision_note, d.created_at
           FROM public.mgr_expense_drafts d
           WHERE NOT EXISTS (
             SELECT 1 FROM pos.financial_transactions f WHERE f.source_id = d.finance_source_id
           )
         )
         SELECT * FROM (
           SELECT * FROM finance_rows
           UNION ALL
           SELECT * FROM draft_rows
         ) x
         WHERE ($1::text = 'all' OR status = $1)
           AND ($2 = 'manager' OR channel IN ('telegram', 'finance') OR created_by = $3)
         ORDER BY tx_date DESC`,
        [filter, m.role, m.userId],
      ),
      categories(),
      setting("expense_policy", { approvalAbove: 1_000_000, photoMin: 100_000, dup: true }),
      setting("expense_format", {}),
    ]);
    return json({ success: true, drafts: drafts.rows, categories: cats, policy, format, role: m.role });
  });

  const insertExpense = async (
    row: { merchant: string; txDate: number; paymentMethod: string; items: Item[]; total: number; photoUrl: string | null; note: string },
    actor: { userId: string; name: string },
    draftId?: string,
  ) => {
    const sourceId = `mgr_${randomUUID().replace(/-/g, "")}`;
    const summary = row.items.map((i) => `${i.name} ${i.qty}${i.unit} @${rp(i.price)}`).join(", ").slice(0, 400);
    const category = row.items[0]?.category ?? "lainnya";
    const id = draftId ?? randomUUID();
    const saved = await pool.query(
      `INSERT INTO public.mgr_expense_drafts
         (id, channel, created_by, created_by_name, status, photo_url, merchant, tx_date, payment_method, items, total, finance_source_id)
       VALUES ($1, 'app', $2, $3, 'saved', $4, $5, $6, $7, $8::jsonb, $9, $10)
       ON CONFLICT (id) DO UPDATE SET
         status = 'saved', photo_url = EXCLUDED.photo_url, merchant = EXCLUDED.merchant, tx_date = EXCLUDED.tx_date,
         payment_method = EXCLUDED.payment_method, items = EXCLUDED.items, total = EXCLUDED.total,
         finance_source_id = EXCLUDED.finance_source_id, updated_at = now()
       RETURNING *`,
      [id, actor.userId, actor.name, row.photoUrl, row.merchant, new Date(row.txDate).toISOString(), row.paymentMethod, JSON.stringify(row.items), row.total, sourceId],
    );
    await pool.query(
      `INSERT INTO pos.financial_transactions
         (source_id, tx_type, amount, category, description, merchant, tx_date, payment_method, status, creation_time, raw)
       VALUES ($1, 'expense', $2, $3, $4, $5, $6, $7, 'completed', $8, $9::jsonb)`,
      [
        sourceId,
        row.total,
        category,
        `Pengeluaran ${row.merchant}${summary ? ` · ${summary}` : ""}${row.note ? ` · ${row.note}` : ""}`.slice(0, 500),
        row.merchant,
        row.txDate,
        row.paymentMethod,
        Date.now(),
        JSON.stringify({ kind: "manager_expense", draftId: id, items: row.items, createdBy: actor.userId, note: row.note }),
      ],
    );
    return saved.rows[0];
  };

  app.post("/api/manager/expenses", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const cats = await categories();
    const allowed = new Set(cats.map((x) => x.slug));
    const items = cleanItems(b.items, allowed);
    const merchant = text(b.merchant, 120);
    const txDate = typeof b.txDate === "string" ? Date.parse(b.txDate) : NaN;
    if (!merchant) return json({ success: false, error: "MERCHANT_REQUIRED" }, 400);
    if (!Number.isFinite(txDate)) return json({ success: false, error: "DATE_REQUIRED" }, 400);
    const sum = items.reduce((n, i) => n + i.total, 0);
    const total = Math.round(Number(b.total) > 0 ? Number(b.total) : sum);
    if (!(total > 0)) return json({ success: false, error: "TOTAL_REQUIRED" }, 400);
    const paymentMethod = PAYMENT_METHODS.has(text(b.paymentMethod, 20)) ? text(b.paymentMethod, 20) : "cash";
    const photoUrl = /^(\/api\/manager\/uploads\/|https?:\/\/)/.test(text(b.photoUrl, 2000)) ? text(b.photoUrl, 2000) : null;
    const policy = await setting("expense_policy", { approvalAbove: 1_000_000 });
    const needsApproval = m.role === "supervisor" && total >= Number(policy.approvalAbove ?? 1_000_000);
    const row = {
      merchant,
      txDate,
      paymentMethod,
      items: items.length ? items : [{ name: merchant, qty: 1, unit: "pcs", price: total, total, category: allowed.has(text(b.category, 40)) ? text(b.category, 40) : "lainnya" }],
      total,
      photoUrl,
      note: text(b.note, 300),
    };
    if (needsApproval) {
      const id = randomUUID();
      const inserted = await pool.query(
        `INSERT INTO public.mgr_expense_drafts
           (id, channel, created_by, created_by_name, status, photo_url, merchant, tx_date, payment_method, items, total)
         VALUES ($1,'app',$2,$3,'pending_approval',$4,$5,$6,$7,$8::jsonb,$9) RETURNING *`,
        [id, m.userId, m.name, row.photoUrl, row.merchant, new Date(row.txDate).toISOString(), row.paymentMethod, JSON.stringify(row.items), row.total],
      );
      return json({ success: true, pendingApproval: true, draft: inserted.rows[0] }, 202);
    }
    const draft = await insertExpense(row, m);
    return json({ success: true, pendingApproval: false, draft }, 201);
  });

  app.patch("/api/manager/expenses/:id", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    if (m.role !== "manager") return json({ success: false, error: "FORBIDDEN" }, 403);
    const b = (await c.req.json().catch(() => ({}))) as { decision?: unknown; note?: unknown };
    const decision = text(b.decision, 10);
    if (!["approve", "reject"].includes(decision)) return json({ success: false, error: "DECISION_INVALID" }, 400);
    const cur = await pool.query(
      `SELECT * FROM public.mgr_expense_drafts WHERE id = $1 AND status = 'pending_approval'`,
      [c.req.param("id")],
    );
    const d = cur.rows[0];
    if (!d) return json({ success: false, error: "NOT_FOUND" }, 404);
    if (decision === "reject") {
      const r = await pool.query(
        `UPDATE public.mgr_expense_drafts SET status = 'rejected', decision_note = NULLIF($1,''), decided_by = $2, updated_at = now()
          WHERE id = $3 RETURNING *`,
        [text(b.note, 300), m.userId, d.id],
      );
      return json({ success: true, draft: r.rows[0] });
    }
    const items = (d.items ?? []) as Item[];
    const total = Number(d.total ?? 0);
    const saved = await insertExpense(
      {
        merchant: String(d.merchant ?? ""),
        txDate: new Date(d.tx_date).getTime(),
        paymentMethod: String(d.payment_method ?? "cash"),
        items,
        total,
        photoUrl: (d.photo_url as string) ?? null,
        note: text(b.note, 300),
      },
      m,
      d.id,
    );
    await pool.query(`UPDATE public.mgr_expense_drafts SET decision_note = NULLIF($1,''), decided_by = $2 WHERE id = $3`, [text(b.note, 300), m.userId, d.id]);
    return json({ success: true, draft: saved });
  });

  // ---------- receipt OCR (same gateway/model as the daily plan) ----------
  const uploadRoot = () => process.env.MANAGER_UPLOAD_DIR || join(process.cwd(), ".runtime", "manager-uploads");

  app.post("/api/manager/expenses/scan", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const b = (await c.req.json().catch(() => ({}))) as { image?: unknown; hint?: unknown };
    const dataUrl = text(b.image, 12_000_000);
    const match = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!match) return json({ success: false, error: "IMAGE_REQUIRED" }, 400);
    const ext = match[1] === "jpeg" ? "jpg" : match[1];
    const bytes = Buffer.from(match[2], "base64");
    if (bytes.length < 1024) return json({ success: false, error: "IMAGE_TOO_SMALL" }, 400);
    if (bytes.length > 8 * 1024 * 1024) return json({ success: false, error: "IMAGE_TOO_LARGE" }, 413);
    const filename = `${randomUUID()}.${ext}`;
    const root = uploadRoot();
    await mkdir(root, { recursive: true, mode: 0o750 });
    await writeFile(join(root, filename), bytes, { mode: 0o640 });
    const imageUrl = `/api/manager/uploads/${filename}`;

    const key = process.env.HELIPOD_AI_KEY?.trim();
    if (!key) return json({ success: false, error: "AI_UNAVAILABLE", imageUrl }, 503);
    const cats = await categories();
    const base = (process.env.HELIPOD_AI_BASE_URL?.trim() || "https://ai.helipod.io/v1").replace(/\/$/, "");
    const prompt = [
      "Baca foto struk/nota belanja toko kafe ini. Balas HANYA JSON dengan bentuk:",
      '{"merchant":"","date":"YYYY-MM-DD","paymentMethod":"cash|qris|transfer|debit|credit","total":0,"items":[{"name":"","qty":1,"unit":"pcs","price":0,"category":"slug"}]}',
      "Aturan: harga adalah harga satuan; total = jumlah qty*price (tanpa pembulatan aneh). Bila tanggal tidak terbaca pakai hari ini.",
      "Pilih category hanya dari slug berikut:",
      cats.map((x) => `${x.slug} (${x.label})`).join(", "),
      "Bila ragu memakai 'lainnya'. Jangan menambah penjelasan di luar JSON.",
      text(b.hint, 200) ? `Catatan petugas: ${text(b.hint, 200)}` : "",
    ].filter(Boolean).join("\n");
    try {
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: process.env.HELIPOD_VISION_MODEL?.trim() || "qwen3.7-flash",
          temperature: 0.1,
          messages: [{ role: "user", content: [
            { type: "text", text: prompt },
            { type: "image_url", image_url: { url: dataUrl } },
          ] }],
        }),
        signal: AbortSignal.timeout(45_000),
      });
      if (!res.ok) return json({ success: false, error: "AI_FAILED", imageUrl }, 502);
      const content = ((await res.json()) as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content ?? "";
      const raw = JSON.parse(content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1)) as Record<string, unknown>;
      const allowed = new Set(cats.map((x) => x.slug));
      const items = cleanItems(raw.items, allowed);
      const sum = items.reduce((n, i) => n + i.total, 0);
      const total = Math.round(Number(raw.total) > 0 ? Number(raw.total) : sum);
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.date)) ? `${raw.date}T12:00:00+07:00` : new Date().toISOString();
      const method = PAYMENT_METHODS.has(String(raw.paymentMethod)) ? String(raw.paymentMethod) : "cash";
      return json({
        success: true,
        imageUrl,
        draft: { merchant: text(raw.merchant, 120), date, paymentMethod: method, items, total },
      });
    } catch {
      return json({ success: false, error: "AI_FAILED", imageUrl }, 502);
    }
  });

  // Generic attachment upload (task files, photos, videos). Stored next to receipt images.
  const MIME: Record<string, string> = {
    png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif", mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime",
    pdf: "application/pdf", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", csv: "text/csv", txt: "text/plain", zip: "application/zip",
  };
  app.post("/api/manager/uploads", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const b = (await c.req.json().catch(() => ({}))) as { name?: unknown; data?: unknown };
    const match = /^data:[a-z0-9.+/-]*;base64,([A-Za-z0-9+/=]+)$/i.exec(text(b.data, 25_000_000));
    const name = text(b.name, 160) || "lampiran";
    const ext = (name.split(".").pop() ?? "").toLowerCase();
    if (!match || !MIME[ext]) return json({ success: false, error: "FILE_TYPE_NOT_ALLOWED" }, 400);
    const bytes = Buffer.from(match[1], "base64");
    if (bytes.length < 1 || bytes.length > 15 * 1024 * 1024) return json({ success: false, error: "FILE_SIZE_INVALID" }, 413);
    const filename = `${randomUUID()}.${ext}`;
    await mkdir(uploadRoot(), { recursive: true, mode: 0o750 });
    await writeFile(join(uploadRoot(), filename), bytes, { mode: 0o640 });
    const kind = ext.match(/^(png|jpg|webp|gif)$/) ? "photo" : ext.match(/^(mp4|webm|mov)$/) ? "video" : "file";
    return json({ success: true, attachment: { type: kind, name, url: `/api/manager/uploads/${filename}` } }, 201);
  });

  app.get("/api/manager/uploads/:file", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const file = c.req.param("file");
    const ext = (file.split(".").pop() ?? "").toLowerCase();
    if (!/^[a-f0-9-]{36}\.[a-z0-9]{2,4}$/i.test(file) || !MIME[ext]) return c.text("Not found", 404);
    try {
      const buf = await readFile(join(uploadRoot(), file));
      return new Response(buf, { headers: { "Content-Type": MIME[ext], "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff", ...(ext === "pdf" || MIME[ext].startsWith("image") || MIME[ext].startsWith("video") ? {} : { "Content-Disposition": "attachment" }) } });
    } catch {
      return c.text("Not found", 404);
    }
  });

  // ---------- stock & opname (same tables as Admin/Karyawan) ----------
  app.get("/api/manager/stock", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const [mode, snap, inv] = await Promise.all([
      pool.query(`SELECT pos.current_inventory_stock_mode() AS m`),
      pool.query(`SELECT public.manual_stock_snapshot() AS r`),
      pool.query(
        `SELECT source_id, ingredient_name, unit, display_unit, base_unit, operational_unit,
                preferred_purchase_unit, unit_conversions, content_to_base_factor::text,
                pack_net_quantity::text, pack_net_unit, last_purchase_price::text,
                category, ingredient_group, low_stock_threshold::text, quantity::text
           FROM pos.inventory ORDER BY ingredient_name`,
      ),
    ]);
    const s = (snap.rows[0]?.r ?? { items: [] }) as { items: Record<string, unknown>[] };
    const byId = new Map(s.items.map((i) => [String(i.inventoryId), i]));
    // SKU/kategori Stok Master: opsional & gagal-aman (tabel belum ada => tanpa SKU).
    const skuById = new Map<string, { sku: string; category_name: string; min_stock: number | null }>();
    try {
      const k = await pool.query(
        `SELECT k.inventory_source_id AS id, k.sku, c.name AS category_name, k.min_stock FROM pos.inventory_sku k JOIN pos.inventory_stock_categories c ON c.code = k.category_code`,
      );
      for (const row of k.rows) skuById.set(String(row.id), { sku: row.sku, category_name: row.category_name, min_stock: row.min_stock });
    } catch { /* belum dimigrasi */ }
    // Bahan terarsip tidak ada di snapshot, jadi tidak ditampilkan.
    const items = inv.rows.filter((r) => byId.has(r.source_id as string)).map((r) => ({
      ...r,
      ...(skuById.get(r.source_id as string) ?? {}),
      ...(byId.get(r.source_id as string) ?? { mode: "availability", status: "unknown", quantity: null, unit: r.operational_unit || "pcs" }),
    }));
    return json({ success: true, mode: mode.rows[0]?.m ?? "integrated", items });
  });

  // Daftar belanja dari Stok Master (SKU): bahan berstatus ORDER (habis / di bawah stok minimum).
  app.get("/api/manager/stockist", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    if (m.role !== "supervisor" && m.role !== "manager") return json({ success: false, error: "FORBIDDEN" }, 403);
    const r = await pool.query(`SELECT public.stockist_overview() AS r`);
    const o = (r.rows[0]?.r ?? { categories: [], items: [] }) as { categories: { code: string; name: string }[]; items: Record<string, unknown>[] };
    const order = o.items.filter((i) => i.needsOrder === true);
    return json({ success: true, categories: o.categories, total: o.items.length, order });
  });
  app.post("/api/manager/stock/save", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const inventoryId = text(b.inventoryId, 80);
    const mode = text(b.mode, 20);
    if (!inventoryId || !["availability", "count"].includes(mode)) return json({ success: false, error: "INPUT_INVALID" }, 400);
    const input: Record<string, unknown> = { inventoryId, mode, unit: text(b.unit, 20) || "pcs" };
    if (text(b.note, 500)) input.note = text(b.note, 500);
    if (mode === "count") {
      const q = Number(b.quantity);
      if (!Number.isInteger(q) || q < 0) return json({ success: false, error: "QUANTITY_INVALID" }, 400);
      input.quantity = q;
    } else {
      const status = text(b.status, 20);
      if (!["available", "out", "unknown"].includes(status)) return json({ success: false, error: "STATUS_INVALID" }, 400);
      input.status = status;
    }
    if (b.expectedUpdatedAt === null) input.expectedUpdatedAt = null;
    else if (typeof b.expectedUpdatedAt === "number") input.expectedUpdatedAt = b.expectedUpdatedAt;
    try {
      const r = await pool.query(`SELECT public.manual_stock_save($1::jsonb,$2,$3) AS r`, [JSON.stringify(input), m.userId, m.name]);
      return json({ success: true, item: r.rows[0]?.r });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "STOCK_SAVE_FAILED";
      return json({ success: false, error: "STOCK_SAVE_FAILED", message: msg }, 409);
    }
  });

  // Koreksi data bahan (Supervisor/Manager): nama, brand, satuan hitung, isi kemasan, sisa. Berlaku di semua app.
  app.post("/api/manager/stock/item", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    if (m.role !== "supervisor" && m.role !== "manager") return json({ success: false, error: "FORBIDDEN" }, 403);
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const inventoryId = text(b.inventoryId, 80);
    if (!inventoryId) return json({ success: false, error: "INVENTORY_REQUIRED" }, 400);
    const input: Record<string, unknown> = { inventoryId };
    for (const k of ["name", "brand", "unit", "packUnit"]) if (typeof b[k] === "string") input[k] = text(b[k], 130);
    if ("packSize" in b) input.packSize = b.packSize === null ? null : Number(b.packSize);
    if (typeof b.quantity === "number") input.quantity = b.quantity;
    try {
      const r = await pool.query(`SELECT public.inventory_item_update($1::jsonb,$2,$3) AS r`, [JSON.stringify(input), m.userId, m.name]);
      const item = r.rows[0]?.r as { name?: string };
      const changes = Object.entries(input).filter(([k]) => k !== "inventoryId").map(([k, v]) => `${k}=${v ?? "kosong"}`).join(", ");
      await logChange({ id: m.userId, name: m.name, role: m.role }, "Aplikasi Manager", `Ubah bahan ${item?.name ?? inventoryId}`, "—", changes.slice(0, 300));
      return json({ success: true, item });
    } catch (e) {
      return json({ success: false, error: "UPDATE_FAILED", message: e instanceof Error ? e.message : "UPDATE_FAILED" }, 409);
    }
  });

  // Mark an ingredient as important (★). Manager only; stored in opname_policy.important.
  app.post("/api/manager/stock/important", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    if (m.role !== "manager") return json({ success: false, error: "FORBIDDEN" }, 403);
    const b = (await c.req.json().catch(() => ({}))) as { inventoryId?: unknown; on?: unknown };
    const id = text(b.inventoryId, 80);
    if (!id) return json({ success: false, error: "INVENTORY_REQUIRED" }, 400);
    const cur = (await pool.query(`SELECT value FROM public.mgr_settings WHERE key = 'opname_policy'`)).rows[0]?.value as Record<string, unknown> | undefined ?? {};
    const list = new Set(Array.isArray(cur.important) ? (cur.important as string[]) : []);
    if (b.on) list.add(id); else list.delete(id);
    const next = { ...cur, important: [...list].slice(0, 500) };
    await pool.query(
      `INSERT INTO public.mgr_settings (key, value, updated_by) VALUES ('opname_policy',$1::jsonb,$2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [JSON.stringify(next), m.userId],
    );
    const name = (await pool.query(`SELECT ingredient_name FROM pos.inventory WHERE source_id = $1`, [id])).rows[0]?.ingredient_name ?? id;
    await logChange({ id: m.userId, name: m.name, role: m.role }, "Aplikasi Manager", `Bahan penting: ${name}`, b.on ? "biasa" : "★", b.on ? "★" : "biasa");
    return json({ success: true, important: next.important });
  });

  app.get("/api/manager/stock/log", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const r = await pool.query(`SELECT id, at, actor_name, actor_role, source_app, what, from_value, to_value FROM public.mgr_change_log WHERE area = 'opname' ORDER BY at DESC LIMIT 60`);
    return json({ success: true, log: r.rows });
  });

  app.get("/api/manager/stock/history", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const id = text(c.req.query("inventoryId"), 80);
    if (!id) return json({ success: false, error: "INVENTORY_REQUIRED" }, 400);
    const r = await pool.query(`SELECT public.manual_stock_history($1) AS r`, [id]);
    return json({ success: true, history: r.rows[0]?.r ?? [] });
  });

  // Simpan massal dari halaman Hitung: satu panggilan untuk banyak bahan + level (full/low/out).
  app.post("/api/manager/stock/batch", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const b = (await c.req.json().catch(() => ({}))) as { items?: unknown };
    const raw = Array.isArray(b.items) ? b.items : [];
    if (!raw.length) return json({ success: false, error: "ITEMS_REQUIRED" }, 400);
    if (raw.length > 400) return json({ success: false, error: "TOO_MANY" }, 400);
    const items: Record<string, unknown>[] = [];
    for (const entry of raw) {
      const o = (entry ?? {}) as Record<string, unknown>;
      const inventoryId = text(o.inventoryId, 80);
      const mode = text(o.mode, 20);
      if (!inventoryId || !["availability", "count"].includes(mode)) return json({ success: false, error: "INPUT_INVALID" }, 400);
      const item: Record<string, unknown> = { inventoryId, mode, unit: text(o.unit, 10) || "pcs" };
      if (text(o.note, 500)) item.note = text(o.note, 500);
      if (mode === "count") {
        const q = Number(o.quantity);
        if (!Number.isInteger(q) || q < 0) return json({ success: false, error: "QUANTITY_INVALID" }, 400);
        item.quantity = q;
      } else {
        const status = text(o.status, 20);
        if (!["available", "out", "unknown"].includes(status)) return json({ success: false, error: "STATUS_INVALID" }, 400);
        item.status = status;
      }
      const level = text(o.level, 10);
      if (["full", "low", "out"].includes(level)) item.level = level;
      items.push(item);
    }
    try {
      const r = await pool.query(`SELECT public.manual_stock_batch_save($1::jsonb,$2,$3) AS r`, [JSON.stringify(items), m.userId, m.name]);
      const saved = Number((r.rows[0]?.r as { saved?: number } | undefined)?.saved ?? 0);
      await logChange({ id: m.userId, name: m.name, role: m.role }, "Aplikasi Manager", `Opname disimpan: ${saved} bahan`, "—", `${saved} bahan`);
      return json({ success: true, ...(r.rows[0]?.r as object) });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "BATCH_SAVE_FAILED";
      return json({ success: false, error: "BATCH_SAVE_FAILED", message: msg }, 409);
    }
  });

  // Opsi dropdown brand & satuan (tambah/ubah/hapus: Supervisor/Manager).
  app.get("/api/manager/stock/options", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const r = await pool.query(`SELECT public.stock_options() AS r`);
    return json({ success: true, ...(r.rows[0]?.r as object) });
  });

  app.post("/api/manager/stock/options", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    if (m.role !== "supervisor" && m.role !== "manager") return json({ success: false, error: "FORBIDDEN" }, 403);
    const b = (await c.req.json().catch(() => ({}))) as { kind?: unknown; from?: unknown; to?: unknown };
    const kind = text(b.kind, 10), from = text(b.from, 60) || null, to = text(b.to, 80);
    try {
      const r = await pool.query(`SELECT public.stock_option_save($1,$2,$3,$4) AS r`, [kind, from, to, m.name]);
      await logChange({ id: m.userId, name: m.name, role: m.role }, "Aplikasi Manager", `Pilihan ${kind === "unit" ? "satuan" : "brand"}`, from ?? "baru", to || "dihapus");
      return json({ success: true, ...(r.rows[0]?.r as object) });
    } catch (e) {
      return json({ success: false, error: "OPTION_FAILED", message: e instanceof Error ? e.message : "OPTION_FAILED" }, 409);
    }
  });

  // Antrean "item struk → stok": logika sama dengan bot Telegram finance (RPC receipt_stock_*).
  app.get("/api/manager/receipts", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    if (m.role !== "supervisor" && m.role !== "manager") return json({ success: false, error: "FORBIDDEN" }, 403);
    const q = text(c.req.query("q"), 120);
    const r = q
      ? await pool.query(`SELECT public.receipt_stock_match($1, 8) AS r`, [q])
      : await pool.query(`SELECT public.receipt_stock_queue(NULL, 40) AS r`);
    return json({ success: true, ...(r.rows[0]?.r as object) });
  });

  app.post("/api/manager/receipts/action", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    if (m.role !== "supervisor" && m.role !== "manager") return json({ success: false, error: "FORBIDDEN" }, 403);
    const b = (await c.req.json().catch(() => ({}))) as { linkId?: unknown; action?: unknown; input?: unknown };
    const linkId = text(b.linkId, 80);
    const action = text(b.action, 20);
    if (!linkId || !["pick", "qty", "rename", "confirm", "ignore", "undo", "new_material"].includes(action)) return json({ success: false, error: "INPUT_INVALID" }, 400);
    try {
      const r = await pool.query(`SELECT public.receipt_stock_action($1,$2,$3::jsonb,$4,$5,true) AS r`,
        [linkId, action, JSON.stringify(b.input && typeof b.input === "object" ? b.input : {}), m.userId, m.name]);
      const item = r.rows[0]?.r as { rawName?: string; status?: string } | null;
      if (action === "confirm" || action === "undo") await logChange({ id: m.userId, name: m.name, role: m.role }, "Aplikasi Manager", `${action === "confirm" ? "Stok dari struk" : "Urungkan struk"}: ${item?.rawName ?? linkId}`, "—", item?.status ?? "—");
      return json({ success: true, item });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "RECEIPT_ACTION_FAILED";
      return json({ success: false, error: "RECEIPT_ACTION_FAILED", message: msg }, 409);
    }
  });

  // Kandidat pembersihan bahan: tak ada di struk, mungkin kembar, dan arsip (dengan pemakaian resep).
  app.get("/api/manager/stock/cleanup", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    if (m.role !== "supervisor" && m.role !== "manager") return json({ success: false, error: "FORBIDDEN" }, 403);
    const r = await pool.query(`SELECT public.inventory_cleanup_candidates() AS r`);
    return json({ success: true, ...(r.rows[0]?.r as object ?? { noReceipt: [], twins: [], archived: [] }) });
  });

  // Arsipkan bahan (Manager saja). Bahan yang dipakai resep otomatis ditolak.
  app.post("/api/manager/stock/archive", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    if (m.role !== "supervisor" && m.role !== "manager") return json({ success: false, error: "FORBIDDEN" }, 403);
    const b = (await c.req.json().catch(() => ({}))) as { ids?: unknown; reason?: unknown };
    const ids = (Array.isArray(b.ids) ? b.ids : []).map((x) => text(x, 80)).filter(Boolean);
    if (!ids.length) return json({ success: false, error: "IDS_REQUIRED" }, 400);
    try {
      const r = await pool.query(`SELECT public.inventory_archive_set($1::jsonb,$2,$3) AS r`, [JSON.stringify(ids), text(b.reason, 120), m.name]);
      const res = (r.rows[0]?.r ?? {}) as { archived?: number; locked?: number };
      await logChange({ id: m.userId, name: m.name, role: m.role }, "Aplikasi Manager", `Arsipkan ${res.archived ?? 0} bahan${res.locked ? ` (${res.locked} dipakai resep, ditolak)` : ""}`, "aktif", "arsip");
      return json({ success: true, ...res });
    } catch (e) {
      return json({ success: false, error: "ARCHIVE_FAILED", message: e instanceof Error ? e.message : "ARCHIVE_FAILED" }, 409);
    }
  });

  app.post("/api/manager/stock/restore", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    if (m.role !== "supervisor" && m.role !== "manager") return json({ success: false, error: "FORBIDDEN" }, 403);
    const b = (await c.req.json().catch(() => ({}))) as { ids?: unknown };
    const ids = (Array.isArray(b.ids) ? b.ids : []).map((x) => text(x, 80)).filter(Boolean);
    if (!ids.length) return json({ success: false, error: "IDS_REQUIRED" }, 400);
    try {
      const r = await pool.query(`SELECT public.inventory_archive_restore($1::jsonb) AS r`, [JSON.stringify(ids)]);
      const res = (r.rows[0]?.r ?? {}) as { restored?: number };
      await logChange({ id: m.userId, name: m.name, role: m.role }, "Aplikasi Manager", `Pulihkan ${res.restored ?? 0} bahan`, "arsip", "aktif");
      return json({ success: true, ...res });
    } catch (e) {
      return json({ success: false, error: "RESTORE_FAILED", message: e instanceof Error ? e.message : "RESTORE_FAILED" }, 409);
    }
  });

  // Hapus permanen (Manager saja; wajib sudah diarsipkan dan tidak dipakai resep).
  app.post("/api/manager/stock/delete", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    if (m.role !== "manager") return json({ success: false, error: "FORBIDDEN" }, 403);
    const b = (await c.req.json().catch(() => ({}))) as { id?: unknown };
    const id = text(b.id, 80);
    if (!id) return json({ success: false, error: "ID_REQUIRED" }, 400);
    try {
      const r = await pool.query(`SELECT public.inventory_delete_permanent($1,$2) AS r`, [id, m.name]);
      const res = (r.rows[0]?.r ?? {}) as { name?: string };
      await logChange({ id: m.userId, name: m.name, role: m.role }, "Aplikasi Manager", `Hapus permanen bahan: ${res.name ?? id}`, "arsip", "dihapus");
      return json({ success: true, ...res });
    } catch (e) {
      return json({ success: false, error: "DELETE_FAILED", message: e instanceof Error ? e.message : "DELETE_FAILED" }, 409);
    }
  });

  // ---------- team, leave approvals, payroll ----------
  app.get("/api/manager/team", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const day = wibDay(0);
    const q = async <T>(sql: string, params: unknown[] = []): Promise<T[]> => {
      try { return (await pool.query(sql, params)).rows as T[]; } catch { return []; }
    };
    const [att, leaves, periods] = await Promise.all([
      q<{ r: unknown }>(`SELECT public.admin_attendance_today($1,$2) AS r`, [day.start, day.end]),
      q<Record<string, unknown>>(
        `SELECT id, user_id, user_name, leave_type, start_date::text AS start_date, end_date::text AS end_date, reason, status, review_notes, created_at, metadata
           FROM public.attendance_leave_requests
          WHERE status = 'pending' OR created_at >= now() - interval '30 days'
          ORDER BY (status = 'pending') DESC, created_at DESC LIMIT 60`,
      ),
      q<Record<string, unknown>>(
        `SELECT id, period_name, start_date, end_date, status FROM pos.payroll_periods ORDER BY start_date DESC LIMIT 6`,
      ),
    ]);
    const periodId = text(c.req.query("period"), 40) || String(periods[0]?.id ?? "");
    const items = periodId
      ? await q<Record<string, unknown>>(
          `SELECT i.user_id, i.user_name, i.role_name, i.total_shifts, i.total_hours::text, i.gross_pay::text, i.deductions::text, i.net_pay::text,
                  p.period_name, p.status AS period_status
             FROM pos.payroll_run_items i
             JOIN pos.payroll_runs r ON r.id = i.payroll_run_id
             JOIN pos.payroll_periods p ON p.id = r.payroll_period_id
            WHERE r.payroll_period_id = $1::uuid ORDER BY i.user_name`,
          [periodId],
        )
      : [];
    const slips = await q<{ status: string; n: number }>(
      `SELECT status, count(*)::int AS n FROM pos.payslips GROUP BY status`,
    );
    return json({
      success: true,
      attendance: (att[0]?.r ?? { staff: [], total: 0, present: 0 }) as unknown,
      leaves,
      payroll: { periods, periodId, items, slips },
    });
  });

  app.post("/api/manager/team/leaves/:id", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    if (m.role !== "manager") return json({ success: false, error: "FORBIDDEN" }, 403);
    const b = (await c.req.json().catch(() => ({}))) as { status?: unknown; note?: unknown };
    const status = text(b.status, 20);
    if (!["approved", "rejected"].includes(status)) return json({ success: false, error: "STATUS_INVALID" }, 400);
    try {
      const r = await pool.query(`SELECT public.review_attendance_leave_request($1::uuid,$2,$3,$4,$5,$6) AS r`, [
        c.req.param("id"), m.userId, m.name, m.role, status, text(b.note, 2000) || null,
      ]);
      return json({ success: true, request: r.rows[0]?.r });
    } catch (e) {
      return json({ success: false, error: "REVIEW_FAILED", message: e instanceof Error ? e.message : "" }, 409);
    }
  });


  // ---------- pengganti shift untuk izin / sakit / cuti ----------
  const COVER_TYPES = ["cuti", "izin", "sakit", "other"];
  const hhmm = (v: unknown) => (v ? String(v).slice(0, 5) : "");
  const dateLabel = (d: string) => new Date(`${d}T00:00:00+07:00`).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Jakarta" });
  const notifyEmployee = async (userId: string, message: string) => {
    const token = process.env.TELEGRAM_BOT_TOKEN ?? "";
    if (!token) return;
    try {
      const link = await pool.query(`SELECT telegram_user_id FROM public.employee_telegram_links WHERE employee_user_id = $1 AND is_active IS NOT FALSE`, [userId]);
      const chat = link.rows[0]?.telegram_user_id;
      if (!chat) return;
      await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: Number(chat), text: message, disable_web_page_preview: true }) });
    } catch { /* notifikasi tidak boleh menggagalkan penugasan */ }
  };
  const loadCoverRequest = async (id: string) => {
    const r = await pool.query(`SELECT id, user_id, user_name, leave_type, start_date::text AS start_date, end_date::text AS end_date, status, metadata FROM public.attendance_leave_requests WHERE id = $1::uuid`, [id]).catch(() => null);
    const row = r?.rows[0];
    if (!row) return { res: json({ success: false, error: "NOT_FOUND" }, 404) } as const;
    if (!COVER_TYPES.includes(row.leave_type)) return { res: json({ success: false, error: "TYPE_INVALID" }, 400) } as const;
    if (!["pending", "approved"].includes(row.status)) return { res: json({ success: false, error: "REQUEST_CLOSED" }, 409) } as const;
    return { row } as const;
  };

  app.get("/api/manager/team/leaves/:id/cover", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const req = await loadCoverRequest(c.req.param("id"));
    if ("res" in req) return req.res;
    const { row } = req;
    const today = wibDay(0).date;
    const sched = await pool.query(
      `SELECT date::text AS date, shift_name, start_time, end_time, status, raw FROM pos.attendance_schedules WHERE user_id = $1 AND date BETWEEN $2::date AND $3::date`,
      [row.user_id, row.start_date, row.end_date],
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const byDate = new Map((sched.rows as Record<string, any>[]).map((r) => [String(r.date), r]));
    const days: Record<string, unknown>[] = [];
    const last = Date.parse(`${row.end_date}T00:00:00Z`);
    for (let t = Date.parse(`${row.start_date}T00:00:00Z`); t <= last && days.length < 31; t += 86_400_000) {
      const date = new Date(t).toISOString().slice(0, 10);
      const s = byDate.get(date);
      if (!s) { days.push({ date, state: "no_schedule" }); continue; }
      if (s.raw?.coveredBy) {
        const who = await pool.query(`SELECT name FROM public.yumi_users WHERE source_id = $1`, [s.raw.coveredBy]);
        days.push({ date, state: "covered", past: date < today, shift: { name: s.raw.originalShift, start: hhmm(s.raw.originalStart), end: hhmm(s.raw.originalEnd) }, coverUserId: s.raw.coveredBy, coverName: who.rows[0]?.name ?? "Rekan" });
        continue;
      }
      if (s.status === "off" || /off|libur/i.test(s.shift_name ?? "")) { days.push({ date, state: "off" }); continue; }
      const cands = date < today ? [] : ((await pool.query(`SELECT pos.cover_candidates($1,$2::date) AS r`, [row.user_id, date])).rows[0]?.r ?? []);
      days.push({ date, state: "needs", past: date < today, shift: { name: s.shift_name, start: hhmm(s.start_time), end: hhmm(s.end_time) }, candidates: cands });
    }
    return json({ success: true, requestId: row.id, userName: row.user_name, days });
  });

  app.post("/api/manager/team/leaves/:id/cover", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const req = await loadCoverRequest(c.req.param("id"));
    if ("res" in req) return req.res;
    const { row } = req;
    const b = (await c.req.json().catch(() => ({}))) as { date?: unknown; coverUserId?: unknown };
    const date = text(b.date, 10);
    const coverId = text(b.coverUserId, 120);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < row.start_date || date > row.end_date) return json({ success: false, error: "DATE_INVALID" }, 400);
    if (date < wibDay(0).date) return json({ success: false, error: "DATE_PAST" }, 400);
    if (!coverId) return json({ success: false, error: "COVER_REQUIRED" }, 400);
    const cands = (await pool.query(`SELECT pos.cover_candidates($1,$2::date) AS r`, [row.user_id, date])).rows[0]?.r ?? [];
    const chosen = (cands as { userId: string; name: string }[]).find((x) => x.userId === coverId);
    if (!chosen) return json({ success: false, error: "COVER_UNAVAILABLE" }, 409);
    const res = (await pool.query(`SELECT pos.cover_shift($1,$2,$3::date,$4) AS r`, [row.user_id, coverId, date, row.id])).rows[0]?.r as { ok?: boolean; reason?: string; shift?: string; start?: string; end?: string } | undefined;
    if (!res?.ok) return json({ success: false, error: res?.reason === "cover_busy" ? "COVER_BUSY" : res?.reason === "absent_not_working" ? "ABSENT_NOT_WORKING" : "COVER_FAILED" }, 409);
    const covers = (Array.isArray(row.metadata?.covers) ? row.metadata.covers : []).filter((x: { date: string }) => x.date !== date);
    covers.push({ date, coverUserId: coverId, coverName: chosen.name, by: m.userId, at: new Date().toISOString() });
    await pool.query(`UPDATE public.attendance_leave_requests SET metadata = coalesce(metadata,'{}'::jsonb) || jsonb_build_object('covers', $2::jsonb) WHERE id = $1::uuid`, [row.id, JSON.stringify(covers)]);
    const label = `${res.shift}${res.start ? ` ${hhmm(res.start)}–${hhmm(res.end)}` : ""}`;
    await notifyEmployee(coverId, `🔄 Kamu ditugaskan menggantikan ${row.user_name}\n📅 ${dateLabel(date)}\n⏰ ${label}\n\nJadwalmu di tanggal itu sudah diperbarui.`);
    await notifyEmployee(row.user_id, `✅ ${chosen.name} menggantikan shiftmu ${dateLabel(date)} (${label}).`);
    return json({ success: true, date, coverName: chosen.name, shift: label });
  });

  app.delete("/api/manager/team/leaves/:id/cover/:date", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const req = await loadCoverRequest(c.req.param("id"));
    if ("res" in req) return req.res;
    const { row } = req;
    const date = c.req.param("date");
    const res = (await pool.query(`SELECT pos.uncover_shift($1,$2::date) AS r`, [row.user_id, date]).catch(() => null))?.rows[0]?.r as { ok?: boolean; coverUserId?: string } | undefined;
    if (!res?.ok) return json({ success: false, error: "NOT_COVERED" }, 409);
    const covers = (Array.isArray(row.metadata?.covers) ? row.metadata.covers : []).filter((x: { date: string }) => x.date !== date);
    await pool.query(`UPDATE public.attendance_leave_requests SET metadata = coalesce(metadata,'{}'::jsonb) || jsonb_build_object('covers', $2::jsonb) WHERE id = $1::uuid`, [row.id, JSON.stringify(covers)]);
    if (res.coverUserId) await notifyEmployee(res.coverUserId, `↩️ Penugasan pengganti ${dateLabel(date)} dibatalkan. Jadwalmu kembali seperti semula.`);
    return json({ success: true, date });
  });

  // ---------- purchasing / PO ----------
  app.get("/api/manager/purchase-orders", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    if (m.role !== "supervisor" && m.role !== "manager") return json({ success: false, error: "FORBIDDEN" }, 403);
    const r = await pool.query(`SELECT *, total::text FROM public.mgr_purchase_orders ORDER BY created_at DESC LIMIT 100`);
    return json({ success: true, orders: r.rows });
  });

  app.post("/api/manager/purchase-orders", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const supplier = text(b.supplierName, 160);
    const rawItems = Array.isArray(b.items) ? b.items.slice(0, 200) : [];
    const items = rawItems.flatMap((x) => {
      const v = x && typeof x === "object" ? (x as Record<string, unknown>) : {};
      const name = text(v.name, 120);
      const qty = Number(v.qty);
      const price = Number(v.price);
      if (!name || !Number.isFinite(qty) || qty <= 0) return [];
      const unit = text(v.unit, 20) || "pcs";
      return [{ name, qty, unit, price: Number.isFinite(price) ? price : 0, total: Math.round(qty * (Number.isFinite(price) ? price : 0)) }];
    });
    if (!supplier || items.length === 0) return json({ success: false, error: "SUPPLIER_ITEMS_REQUIRED" }, 400);
    const total = items.reduce((n, i) => n + i.total, 0);
    const number = `PO-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}-${randomUUID().slice(0, 4).toUpperCase()}`;
    const r = await pool.query(
      `INSERT INTO public.mgr_purchase_orders (number, supplier_name, items, total, status, note, created_by, created_by_name)
       VALUES ($1,$2,$3::jsonb,$4,'draft',NULLIF($5,''),$6,$7) RETURNING *, total::text`,
      [number, supplier, JSON.stringify(items), total, text(b.note, 600), m.userId, m.name],
    );
    return json({ success: true, order: r.rows[0] }, 201);
  });

  app.patch("/api/manager/purchase-orders/:id", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const b = (await c.req.json().catch(() => ({}))) as { status?: unknown };
    const status = text(b.status, 20);
    if (!PO_STATUS.has(status)) return json({ success: false, error: "STATUS_INVALID" }, 400);
    const r = await pool.query(
      `UPDATE public.mgr_purchase_orders SET status = $1, updated_at = now() WHERE id = $2 RETURNING *, total::text`,
      [status, c.req.param("id")],
    );
    if (!r.rows[0]) return json({ success: false, error: "NOT_FOUND" }, 404);
    return json({ success: true, order: r.rows[0] });
  });

  // ---------- documents ----------
  app.get("/api/manager/documents/:slug", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const r = await pool.query(
      `SELECT slug, position, category, title, body, updated_at FROM public.mgr_documents
        WHERE slug = $1 AND $2 = ANY (roles)`,
      [c.req.param("slug"), m.role],
    );
    if (!r.rows[0]) return json({ success: false, error: "NOT_FOUND" }, 404);
    return json({ success: true, document: r.rows[0] });
  });

  // ---------- settings (defaults from the plan document) ----------
  app.get("/api/manager/settings", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const r = await pool.query(`SELECT key, value, updated_at FROM public.mgr_settings ORDER BY key`);
    return json({ success: true, settings: r.rows });
  });

  app.put("/api/manager/settings/:key", async (c) => {
    const m = await member(c);
    if ("res" in m) return m.res;
    const key = text(c.req.param("key"), 40);
    const managerKeys = new Set(["expense_policy", "opname_policy", "payroll_policy"]);
    if (!managerKeys.has(key) || m.role !== "manager") return json({ success: false, error: "FORBIDDEN" }, 403);
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    if (!b.value || typeof b.value !== "object") return json({ success: false, error: "VALUE_REQUIRED" }, 400);
    if (JSON.stringify(b.value).length > 5000) return json({ success: false, error: "TOO_LARGE" }, 413);
    await diffPolicy(key, b.value as Record<string, unknown>, { id: m.userId, name: m.name, role: m.role }, "Aplikasi Manager");
    const r = await pool.query(
      `INSERT INTO public.mgr_settings (key, value, updated_by) VALUES ($1,$2::jsonb,$3)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()
       RETURNING key, value, updated_at`,
      [key, JSON.stringify(b.value), m.userId],
    );
    return json({ success: true, setting: r.rows[0] });
  });

  // ---------- owner overview ----------
  app.get("/api/admin-manager/overview", async (c) => {
    const o = await owner(c);
    if ("res" in o) return o.res;
    const [snap, pending, expenses, orders, settings] = await Promise.all([
      loadSnapshot(pool),
      pool.query(`SELECT count(*)::int AS n FROM public.mgr_memberships WHERE status = 'pending'`),
      pool.query(
        `SELECT COALESCE(sum(total),0)::text AS total, count(*)::int AS n FROM public.mgr_expense_drafts
          WHERE status IN ('saved','pending_approval') AND created_at >= date_trunc('month', now())`,
      ),
      pool.query(`SELECT count(*)::int AS n FROM public.mgr_purchase_orders WHERE status IN ('draft','sent')`),
      pool.query(`SELECT key, value FROM public.mgr_settings ORDER BY key`),
    ]);
    return json({
      success: true,
      snapshot: snap,
      pendingMemberships: pending.rows[0]?.n ?? 0,
      expensesThisMonth: { total: Number(expenses.rows[0]?.total ?? 0), count: expenses.rows[0]?.n ?? 0 },
      openPurchaseOrders: orders.rows[0]?.n ?? 0,
      settings: settings.rows,
    });
  });

  app.get("/api/admin-manager/stock-log", async (c) => {
    const o = await owner(c);
    if ("res" in o) return o.res;
    const r = await pool.query(`SELECT id, at, actor_name, actor_role, source_app, what, from_value, to_value FROM public.mgr_change_log WHERE area = 'opname' ORDER BY at DESC LIMIT 60`);
    return json({ success: true, log: r.rows });
  });

  // Owner may edit any setting, including AI and stock policy.
  app.put("/api/admin-manager/settings/:key", async (c) => {
    const o = await owner(c);
    if ("res" in o) return o.res;
    const key = text(c.req.param("key"), 40);
    if (!/^[a-z0-9_]{1,40}$/.test(key)) return json({ success: false, error: "KEY_INVALID" }, 400);
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const value = b.value && typeof b.value === "object" ? b.value : null;
    if (!value) return json({ success: false, error: "VALUE_REQUIRED" }, 400);
    if (JSON.stringify(value).length > 20_000) return json({ success: false, error: "TOO_LARGE" }, 413);
    await diffPolicy(key, value as Record<string, unknown>, { id: o.userId, name: o.name, role: "owner" }, "Admin");
    const r = await pool.query(
      `INSERT INTO public.mgr_settings (key, value, updated_by) VALUES ($1,$2::jsonb,$3)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()
       RETURNING key, value, updated_at`,
      [key, JSON.stringify(value), o.userId],
    );
    return json({ success: true, setting: r.rows[0] });
  });

  registerManagerPayroll(app, auth, pool);
  registerManagerKaryawan(app, auth, pool);

  // Roles are exported for the app's own gating (kept in sync with guards).
  void ROLES;
  void CATEGORY_SLUG;
}
