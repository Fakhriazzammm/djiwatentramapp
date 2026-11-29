import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { buildTelegramMessage, type TelegramTarget } from "./messages.ts";

type Json = Record<string, unknown>;
const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
if (!supabaseUrl || !serviceRoleKey) throw new Error("Missing Supabase function secrets");
const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
const db = admin.schema("pos");

const json = (body: Json, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const fail = (code: string, message: string, status = 400) => json({ success: false, error: { code, message } }, status);
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const ALLOWED_RETURN_HOSTS = [/(^|\.)djiwatentram\.web\.id$/, /^localhost$/];
const MANAGER_ROLE = /(admin|manager|owner|supervisor)/;

async function rpc<T = unknown>(name: string, args: Json = {}): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

async function ownedCustomer(sourceId: string, email: string) {
  if (!sourceId || !email) throw new Error("Silakan masuk terlebih dahulu");
  const { data, error } = await db.from("customers").select("source_id,email,name,phone").eq("source_id", sourceId).maybeSingle();
  if (error) throw error;
  if (!data || text(data.email).toLowerCase() !== email.toLowerCase()) throw new Error("Akun tidak dikenali");
  return data;
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const digits = (value: string) => value.replace(/\D/g, "");

async function sha256Hex(value: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

// Token tamu dibuat acak di browser; server hanya menyimpan hash-nya.
async function guestTokenHash(value: unknown) {
  const token = text(value);
  if (!/^[A-Za-z0-9_-]{24,128}$/.test(token)) throw new Error("Sesi tamu tidak valid. Muat ulang halaman lalu coba lagi.");
  return await sha256Hex(token);
}

function safeReturnUrl(value: unknown, orderId: string): string | undefined {
  const raw = text(value);
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (!ALLOWED_RETURN_HOSTS.some((re) => re.test(url.hostname))) return undefined;
    url.searchParams.set("o", orderId);
    return url.toString();
  } catch {
    return undefined;
  }
}

// ───────────────────────── pelanggan ─────────────────────────
async function overview(body: Json) {
  const sourceId = text(body.sourceId);
  const email = text(body.email);
  let customerId: string | null = null;
  if (sourceId && email) {
    try { customerId = (await ownedCustomer(sourceId, email)).source_id as string; } catch { customerId = null; }
  }
  return await rpc("bakery_overview", { p_customer_id: customerId });
}

async function payWithWallet(order: Json, customerId: string) {
  const orderId = String(order.orderId);
  const total = Number(order.total);
  const hold = await rpc<Json>("wallet_create_hold", { p_customer_id: customerId, p_order_id: orderId, p_amount: total, p_idempotency_key: `bakery_hold_${orderId}` });
  if (!hold.ok) {
    await rpc("bakery_cancel_pending", { p_order_id: orderId, p_customer_id: customerId });
    throw new Error(hold.error === "INSUFFICIENT_BALANCE" ? "Saldo Djiwa Pay tidak cukup. Top up dulu atau bayar dengan QRIS." : "Saldo Djiwa Pay tidak dapat ditahan");
  }
  const holdId = String(hold.hold_id);
  const captured = await rpc<Json>("wallet_capture_hold", { p_hold_id: holdId, p_idempotency_key: `bakery_cap_${orderId}` });
  if (!captured.ok) {
    await rpc("wallet_release_hold", { p_hold_id: holdId, p_idempotency_key: `bakery_rel_${orderId}`, p_reason: "Pesanan Djuni Bakery gagal" }).catch(() => undefined);
    await rpc("bakery_cancel_pending", { p_order_id: orderId, p_customer_id: customerId });
    throw new Error("Pembayaran Djiwa Pay gagal. Silakan coba lagi.");
  }
  await rpc("bakery_settle_order", { p_order_id: orderId, p_transaction_id: `wallet:${holdId}`, p_provider_amount: total, p_method: "wallet", p_paid_at: new Date().toISOString() });
  return { orderId, status: "paid", paymentMethod: "wallet", total };
}

async function createMayarInvoice(order: Json, buyer: { name: string; email: string; phone: string; customerId: string }, body: Json) {
  const orderId = String(order.orderId);
  const items = (order.items as Array<Json>).map((i) => ({ quantity: Number(i.qty), rate: Number(i.unitPrice), description: `Djuni Bakery · ${text(i.name)} (1 loyang)` }));
  if (Number(order.deliveryFee) > 0) items.push({ quantity: 1, rate: Number(order.deliveryFee), description: "Djuni Bakery · ongkir kurir" });
  const response = await fetch(`${supabaseUrl}/functions/v1/mayar-proxy`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${serviceRoleKey}`, apikey: serviceRoleKey },
    body: JSON.stringify({
      action: "create-invoice",
      name: buyer.name || "Pelanggan Djiwa",
      email: buyer.email,
      mobile: buyer.phone,
      redirectUrl: safeReturnUrl(body.returnUrl, orderId),
      description: `Djuni Bakery ${text(order.orderNo)} · ${order.loyang} loyang`,
      expiredAt: String(order.reservedUntil),
      // Mayar menolak nilai extraData kosong: kirim customerId hanya untuk pelanggan terdaftar.
      extraData: buyer.customerId ? { bakeryOrderId: orderId, customerId: buyer.customerId } : { bakeryOrderId: orderId },
      items,
    }),
  });
  const invoice: any = await response.json().catch(() => ({}));
  if (!response.ok || !invoice?.data?.id || !invoice?.data?.link) {
    await db.from("bakery_orders").update({ status: "cancelled", updated_by: "invoice_failed" }).eq("order_id", orderId).eq("status", "pending");
    const detail = invoice?.error && typeof invoice.error === "object" ? invoice.error.message : invoice?.messages || invoice?.message;
    throw new Error(typeof detail === "string" && detail.trim() ? detail : "Gagal menyiapkan pembayaran. Silakan coba lagi.");
  }
  await rpc("bakery_attach_invoice", { p_order_id: orderId, p_invoice_id: invoice.data.id, p_transaction_id: invoice.data.transactionId ?? "", p_invoice_url: invoice.data.link });
  return { orderId, status: "pending", paymentMethod: "mayar", invoiceUrl: invoice.data.link, total: Number(order.total) };
}

async function createOrder(body: Json) {
  const sourceId = text(body.sourceId);
  const email = text(body.email);
  const isGuest = !sourceId || !email;
  const customer = isGuest ? null : await ownedCustomer(sourceId, email);
  const buyerEmail = (isGuest ? text(body.contactEmail) : text(body.contactEmail) || text(customer?.email)).toLowerCase();
  const recipientName = text(body.recipientName) || text(customer?.name);
  const recipientPhone = text(body.recipientPhone) || text(customer?.phone);
  if (!recipientName) throw new Error("Nama pemesan wajib diisi");
  if (!EMAIL_RE.test(buyerEmail)) throw new Error("Email pemesan wajib diisi dengan benar");
  if (digits(recipientPhone).length < 9) throw new Error("Nomor WhatsApp wajib diisi dengan benar");
  if (text(body.fulfillment) === "delivery" && !text(body.address)) throw new Error("Alamat pengantaran wajib diisi");
  const tokenHash = isGuest ? await guestTokenHash(body.guestToken) : null;
  const method = !isGuest && text(body.paymentMethod) === "wallet" ? "wallet" : "mayar";
  const key = text(body.idempotencyKey) || crypto.randomUUID();
  const order = await rpc<Json>("bakery_create_order", {
    p_customer_id: isGuest ? null : sourceId, p_service_date: text(body.serviceDate), p_items: Array.isArray(body.items) ? body.items : [],
    p_fulfillment: text(body.fulfillment), p_slot: text(body.slot), p_recipient_name: recipientName,
    p_recipient_phone: recipientPhone, p_address: text(body.address), p_note: text(body.note),
    p_payment_method: method, p_idempotency_key: key, p_customer_email: buyerEmail, p_guest_token_hash: tokenHash,
  });
  const orderId = String(order.orderId);
  // Pengulangan permintaan yang sama: kembalikan hasil yang sudah ada.
  if (order.status !== "pending") return { orderId, status: order.status, paymentMethod: order.paymentMethod, total: order.total };
  if (method === "mayar" && order.invoiceUrl) return { orderId, status: "pending", paymentMethod: "mayar", invoiceUrl: order.invoiceUrl, total: order.total };
  if (method === "wallet") return await payWithWallet(order, sourceId);
  return await createMayarInvoice(order, { name: recipientName, email: buyerEmail, phone: recipientPhone, customerId: isGuest ? "" : sourceId }, body);
}

async function orderStatus(body: Json) {
  if (body.guestToken) return await rpc("bakery_guest_order_status", { p_order_id: text(body.orderId), p_token_hash: await guestTokenHash(body.guestToken) });
  const sourceId = text(body.sourceId);
  await ownedCustomer(sourceId, text(body.email));
  return await rpc("bakery_order_status", { p_order_id: text(body.orderId), p_customer_id: sourceId });
}

async function cancelPending(body: Json) {
  if (body.guestToken) return await rpc("bakery_guest_cancel_pending", { p_order_id: text(body.orderId), p_token_hash: await guestTokenHash(body.guestToken) });
  const sourceId = text(body.sourceId);
  await ownedCustomer(sourceId, text(body.email));
  return await rpc("bakery_cancel_pending", { p_order_id: text(body.orderId), p_customer_id: sourceId });
}

// ───────────────────────── telegram ─────────────────────────
async function chatId(target: TelegramTarget): Promise<string> {
  const column = target === "stock" ? "telegram_stock_chat_id" : "telegram_transaction_chat_id";
  const { data } = await db.from("bakery_settings").select(column).eq("id", 1).maybeSingle();
  return text((data as Record<string, unknown> | null)?.[column]);
}

async function sendTelegram(chat: string, message: string) {
  // Kaelis (bot supervisor Djiwa Tentram) adalah administrator di grup Transaksi dan Stock Pastry.
  const token = text(Deno.env.get("TELEGRAM_SUPERVISOR_BOT_TOKEN"));
  if (!token) throw new Error("Token bot Telegram belum diatur");
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chat, text: message, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Telegram ${response.status}: ${detail.slice(0, 120)}`);
  }
}

async function deliver(outboxId: number | null, eventType: string, payload: Json) {
  const message = buildTelegramMessage({ event_type: eventType, payload });
  if (!message) return;
  const errors: string[] = [];
  // Target yang sudah terkirim dicatat di payload supaya percobaan ulang tidak mengirim dua kali ke grup yang sama.
  const done = new Set<string>(Array.isArray(payload._sent) ? (payload._sent as string[]) : []);
  for (const target of Object.keys(message.texts) as TelegramTarget[]) {
    if (done.has(target)) continue;
    const label = target === "stock" ? "Stock Pastry" : "Transaksi";
    const chat = await chatId(target);
    if (!chat) { errors.push(`ID grup Telegram ${label} belum diatur`); continue; }
    try {
      await sendTelegram(chat, message.texts[target] ?? "");
      done.add(target);
      if (outboxId !== null) await db.from("bakery_outbox").update({ payload: { ...payload, _sent: [...done] } }).eq("outbox_id", outboxId);
    } catch (error) { errors.push(`${label}: ${error instanceof Error ? error.message : String(error)}`); }
  }
  if (errors.length > 0) throw new Error(errors.join("; "));
}

async function drain(limit = 20) {
  const rows = await rpc<Array<{ outbox_id: number; event_type: string; payload: Json }>>("bakery_outbox_claim", { p_limit: limit });
  let sent = 0;
  let failed = 0;
  for (const row of rows ?? []) {
    try {
      await deliver(row.outbox_id, row.event_type, row.payload);
      await rpc("bakery_outbox_ack", { p_outbox_id: row.outbox_id, p_ok: true });
      sent += 1;
    } catch (error) {
      await rpc("bakery_outbox_ack", { p_outbox_id: row.outbox_id, p_ok: false, p_error: error instanceof Error ? error.message : String(error) });
      failed += 1;
    }
  }
  return { claimed: rows?.length ?? 0, sent, failed };
}

// ───────────────────────── staff (admin + karyawan) ─────────────────────────
async function staffContext(req: Request, body: Json): Promise<{ id: string; manager: boolean }> {
  const secret = Deno.env.get("ONBOARDING_ADMIN_SECRET") ?? "";
  const received = req.headers.get("x-admin-secret") ?? "";
  if (secret && received.length === secret.length && received === secret) return { id: "admin", manager: true };
  const token = text(body.staffToken);
  if (!token) throw new Error("Sesi staff wajib diisi");
  let staffId = "";
  if (token.startsWith("local_yumi_session:")) {
    try {
      const decoded = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(token.slice("local_yumi_session:".length)), (c) => c.charCodeAt(0))));
      if (Date.now() > Number(decoded?.expiresAt ?? 0)) throw new Error("expired");
      staffId = text(decoded?.user?._id);
    } catch { throw new Error("Sesi staff tidak valid"); }
  } else {
    const { data, error } = await admin.from("yumi_sessions").select("user_source_id").eq("token", token).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (error) throw error;
    staffId = text(data?.user_source_id);
  }
  if (!staffId) throw new Error("Sesi staff tidak valid");
  const { data: user, error: userError } = await admin.from("yumi_users").select("source_id,name,role_source_id,is_active").eq("source_id", staffId).maybeSingle();
  if (userError) throw userError;
  if (!user?.is_active) throw new Error("Staff tidak aktif");
  const { data: role } = await admin.from("yumi_roles").select("name").eq("source_id", user.role_source_id).maybeSingle();
  return { id: text(user.name) || staffId, manager: MANAGER_ROLE.test(text(role?.name).toLowerCase()) };
}

const dateOnly = (value: unknown) => {
  const raw = text(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new Error("Tanggal tidak valid");
  return raw;
};

async function opsOrders(body: Json) {
  const from = dateOnly(body.from ?? body.date);
  const to = body.to ? dateOnly(body.to) : null;
  return await rpc("bakery_ops_orders", { p_from: from, p_to: to });
}

async function opsAdvance(body: Json, staff: { id: string; manager: boolean }) {
  const to = text(body.to);
  if (!["preparing", "ready", "completed", "cancelled"].includes(to)) throw new Error("Status tujuan tidak valid");
  if (to === "cancelled" && !staff.manager) throw new Error("Hanya admin atau manajer yang dapat membatalkan pesanan");
  return await rpc("bakery_ops_advance", { p_order_id: text(body.orderId), p_to: to, p_by: staff.id });
}

// ───────────────────────── admin ─────────────────────────
async function adminSummary(body: Json) {
  const month = text(body.month) || new Date().toISOString().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("Bulan tidak valid");
  const start = `${month}-01`;
  const endDate = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const [settings, products, rules, orders, outbox] = await Promise.all([
    db.from("bakery_settings").select("enabled,min_lead_days,max_ahead_days,default_quota,courier_fee,slots,hold_minutes,telegram_transaction_chat_id,telegram_stock_chat_id").eq("id", 1).single(),
    db.from("bakery_products").select("*").order("sort_order"),
    db.from("bakery_date_rules").select("*").gte("service_date", start).lte("service_date", endDate),
    rpc<Json>("bakery_ops_orders", { p_from: start, p_to: endDate }),
    db.from("bakery_outbox").select("status", { count: "exact" }).in("status", ["pending", "failed"]),
  ]);
  if (settings.error) throw settings.error;
  const byDate: Record<string, { used: number; orders: number }> = {};
  for (const order of (orders.orders as Array<Json>) ?? []) {
    if (["paid", "preparing", "ready", "completed"].includes(String(order.status))) {
      const key = String(order.serviceDate);
      byDate[key] = { used: (byDate[key]?.used ?? 0) + Number(order.loyang), orders: (byDate[key]?.orders ?? 0) + 1 };
    }
  }
  return {
    settings: settings.data, products: products.data ?? [], rules: rules.data ?? [], usage: byDate, orders: orders.orders,
    outbox: { waiting: (outbox.data ?? []).filter((o: Json) => o.status === "pending").length, failed: (outbox.data ?? []).filter((o: Json) => o.status === "failed").length },
  };
}

async function adminSettings(body: Json) {
  const patch: Json = { updated_at: new Date().toISOString() };
  if (typeof body.enabled === "boolean") patch.enabled = body.enabled;
  for (const [key, column] of [["telegramTransactionChatId", "telegram_transaction_chat_id"], ["telegramStockChatId", "telegram_stock_chat_id"]] as const) {
    if (body[key] === undefined) continue;
    const value = text(body[key]);
    if (value && !/^-?\d{5,20}$/.test(value)) throw new Error(`${key} harus berupa angka chat ID Telegram`);
    patch[column] = value || null;
  }
  for (const [key, column, min, max] of [["defaultQuota", "default_quota", 0, 500], ["courierFee", "courier_fee", 0, 500000], ["minLeadDays", "min_lead_days", 0, 30], ["maxAheadDays", "max_ahead_days", 1, 180], ["holdMinutes", "hold_minutes", 10, 1440]] as const) {
    if (body[key] === undefined) continue;
    const value = Number(body[key]);
    if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${key} harus ${min}-${max}`);
    patch[column] = value;
  }
  const { error } = await db.from("bakery_settings").update(patch).eq("id", 1);
  if (error) throw error;
  return { ok: true };
}

async function adminDateRule(body: Json) {
  const date = dateOnly(body.date);
  const quota = body.quota === null || body.quota === undefined || body.quota === "" ? null : Number(body.quota);
  if (quota !== null && (!Number.isInteger(quota) || quota < 0 || quota > 500)) throw new Error("Kuota harus 0-500");
  const { error } = await db.from("bakery_date_rules").upsert({
    service_date: date, quota_override: quota, is_closed: body.closed === true, reason: text(body.reason).slice(0, 80) || null, updated_at: new Date().toISOString(),
  });
  if (error) throw error;
  return { ok: true };
}

async function adminProductUpdate(body: Json) {
  const id = text(body.productId);
  if (!id) throw new Error("productId wajib");
  const patch: Json = {};
  if (typeof body.isAvailable === "boolean") patch.is_available = body.isAvailable;
  if (body.price !== undefined) {
    const price = Number(body.price);
    if (!Number.isInteger(price) || price < 1000 || price > 5_000_000) throw new Error("Harga harus Rp1.000-Rp5.000.000");
    patch.price = price;
  }
  if (typeof body.name === "string" && body.name.trim()) patch.name = body.name.trim().slice(0, 80);
  if (typeof body.sizeLabel === "string" && body.sizeLabel.trim()) patch.size_label = body.sizeLabel.trim().slice(0, 40);
  if (Object.keys(patch).length === 0) throw new Error("Tidak ada perubahan");
  const { error } = await db.from("bakery_products").update(patch).eq("product_id", id);
  if (error) throw error;
  return { ok: true };
}

async function adminTestTelegram() {
  await deliver(null, "test", {});
  return { ok: true };
}

async function adminRetryOutbox() {
  const { error } = await db.from("bakery_outbox").update({ status: "pending", attempts: 0, next_attempt_at: new Date().toISOString() }).eq("status", "failed");
  if (error) throw error;
  return await drain(20);
}

async function cronAuthorized(req: Request): Promise<boolean> {
  const token = req.headers.get("x-bakery-cron") ?? "";
  if (!token) return false;
  const { data } = await db.from("bakery_settings").select("cron_token").eq("id", 1).maybeSingle();
  const expected = text(data?.cron_token);
  return Boolean(expected) && expected.length === token.length && expected === token;
}

function adminAuthorized(req: Request): boolean {
  const expected = Deno.env.get("ONBOARDING_ADMIN_SECRET") ?? "";
  const received = req.headers.get("x-admin-secret") ?? "";
  return Boolean(expected) && received.length === expected.length && received === expected;
}

const CUSTOMER_ACTIONS: Record<string, (body: Json) => Promise<unknown>> = { overview, "create-order": createOrder, status: orderStatus, "cancel-pending": cancelPending };
const ADMIN_ACTIONS: Record<string, (body: Json) => Promise<unknown>> = {
  "admin-summary": adminSummary, "admin-settings": adminSettings, "admin-date-rule": adminDateRule, "admin-product-update": adminProductUpdate,
  "admin-test-telegram": () => adminTestTelegram(), "admin-retry-outbox": () => adminRetryOutbox(),
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return fail("METHOD_NOT_ALLOWED", "POST required", 405);
  try {
    const body = (await req.json()) as Json;
    const action = text(body.action);
    if (action === "drain") {
      if (!(await cronAuthorized(req)) && !adminAuthorized(req)) return fail("UNAUTHORIZED", "Tidak diizinkan", 401);
      return json({ success: true, ...(await drain()) });
    }
    if (ADMIN_ACTIONS[action]) {
      if (!adminAuthorized(req)) return fail("UNAUTHORIZED", "Otorisasi admin gagal", 401);
      return json({ success: true, result: await ADMIN_ACTIONS[action](body) });
    }
    if (action === "ops-orders" || action === "ops-advance") {
      const staff = await staffContext(req, body);
      return json({ success: true, result: action === "ops-orders" ? await opsOrders(body) : await opsAdvance(body, staff) });
    }
    if (CUSTOMER_ACTIONS[action]) return json({ success: true, result: await CUSTOMER_ACTIONS[action](body) });
    return fail("UNKNOWN_ACTION", "Action tidak dikenali", 404);
  } catch (error) {
    console.error("bakery-preorder failed", error);
    return fail("BAKERY_ERROR", error instanceof Error ? error.message : "Gagal memproses permintaan", 400);
  }
});
