import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";

// Merchandise pre-order di app customer (pola sama dengan bakery-preorder, tanpa kalender/kuota).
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
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const digits = (value: string) => value.replace(/\D/g, "");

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

async function sha256Hex(value: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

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

async function overview(body: Json) {
  const sourceId = text(body.sourceId);
  const email = text(body.email);
  let customerId: string | null = null;
  if (sourceId && email) {
    try { customerId = (await ownedCustomer(sourceId, email)).source_id as string; } catch { customerId = null; }
  }
  return await rpc("merch_overview", { p_customer_id: customerId });
}

async function cancelInternal(orderId: string, by: string) {
  await db.from("merch_orders").update({ status: "cancelled", updated_by: by }).eq("order_id", orderId).eq("status", "pending");
}

async function payWithWallet(order: Json, customerId: string) {
  const orderId = String(order.orderId);
  const total = Number(order.total);
  const hold = await rpc<Json>("wallet_create_hold", { p_customer_id: customerId, p_order_id: orderId, p_amount: total, p_idempotency_key: `merch_hold_${orderId}` });
  if (!hold.ok) {
    await cancelInternal(orderId, "wallet_failed");
    throw new Error(hold.error === "INSUFFICIENT_BALANCE" ? "Saldo Djiwa Pay tidak cukup. Top up dulu atau bayar dengan QRIS." : "Saldo Djiwa Pay tidak dapat ditahan");
  }
  const holdId = String(hold.hold_id);
  const captured = await rpc<Json>("wallet_capture_hold", { p_hold_id: holdId, p_idempotency_key: `merch_cap_${orderId}` });
  if (!captured.ok) {
    await rpc("wallet_release_hold", { p_hold_id: holdId, p_idempotency_key: `merch_rel_${orderId}`, p_reason: "Pesanan merchandise gagal" }).catch(() => undefined);
    await cancelInternal(orderId, "wallet_failed");
    throw new Error("Pembayaran Djiwa Pay gagal. Silakan coba lagi.");
  }
  await rpc("merch_settle_order", { p_order_id: orderId, p_transaction_id: `wallet:${holdId}`, p_provider_amount: total, p_method: "wallet", p_paid_at: new Date().toISOString() });
  return { orderId, status: "paid", paymentMethod: "wallet", total };
}

async function createMayarInvoice(order: Json, buyer: { name: string; email: string; phone: string; customerId: string }, body: Json) {
  const orderId = String(order.orderId);
  const items = (order.items as Array<Json>).map((i) => ({ quantity: Number(i.qty), rate: Number(i.unitPrice), description: `Merchandise · ${text(i.name)}` }));
  if (Number(order.deliveryFee) > 0) items.push({ quantity: 1, rate: Number(order.deliveryFee), description: "Merchandise · ongkir kurir" });
  const response = await fetch(`${supabaseUrl}/functions/v1/mayar-proxy`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${serviceRoleKey}`, apikey: serviceRoleKey },
    body: JSON.stringify({
      action: "create-invoice",
      name: buyer.name || "Pelanggan Djiwa",
      email: buyer.email,
      mobile: buyer.phone,
      redirectUrl: safeReturnUrl(body.returnUrl, orderId),
      description: `Merchandise Djiwa Tentram ${text(order.orderNo)} · ${order.qty} item`,
      expiredAt: String(order.reservedUntil),
      // Mayar menolak nilai extraData kosong: customerId hanya untuk pelanggan terdaftar.
      extraData: buyer.customerId ? { merchOrderId: orderId, customerId: buyer.customerId } : { merchOrderId: orderId },
      items,
    }),
  });
  const invoice: any = await response.json().catch(() => ({}));
  if (!response.ok || !invoice?.data?.id || !invoice?.data?.link) {
    await cancelInternal(orderId, "invoice_failed");
    const detail = invoice?.error && typeof invoice.error === "object" ? invoice.error.message : invoice?.messages || invoice?.message;
    throw new Error(typeof detail === "string" && detail.trim() ? detail : "Gagal menyiapkan pembayaran. Silakan coba lagi.");
  }
  await rpc("merch_attach_invoice", { p_order_id: orderId, p_invoice_id: invoice.data.id, p_transaction_id: invoice.data.transactionId ?? "", p_invoice_url: invoice.data.link });
  return { orderId, status: "pending", paymentMethod: "mayar", invoiceUrl: invoice.data.link, total: Number(order.total) };
}

async function createOrder(body: Json) {
  const sourceId = text(body.sourceId);
  const email = text(body.email);
  const isGuest = !sourceId || !email;
  const customer = isGuest ? null : await ownedCustomer(sourceId, email);
  const buyerEmail = (text(body.contactEmail) || text(customer?.email)).toLowerCase();
  const recipientName = text(body.recipientName) || text(customer?.name);
  const recipientPhone = text(body.recipientPhone) || text(customer?.phone);
  if (!recipientName) throw new Error("Nama pemesan wajib diisi");
  if (!EMAIL_RE.test(buyerEmail)) throw new Error("Email pemesan wajib diisi dengan benar");
  if (digits(recipientPhone).length < 9) throw new Error("Nomor WhatsApp wajib diisi dengan benar");
  if (text(body.fulfillment) === "delivery" && !text(body.address)) throw new Error("Alamat pengantaran wajib diisi");
  const tokenHash = isGuest ? await guestTokenHash(body.guestToken) : null;
  const method = !isGuest && text(body.paymentMethod) === "wallet" ? "wallet" : "mayar";
  const key = text(body.idempotencyKey) || crypto.randomUUID();
  const order = await rpc<Json>("merch_create_order", {
    p_customer_id: isGuest ? null : sourceId, p_items: Array.isArray(body.items) ? body.items : [], p_fulfillment: text(body.fulfillment),
    p_recipient_name: recipientName, p_recipient_phone: recipientPhone, p_address: text(body.address), p_note: text(body.note),
    p_payment_method: method, p_idempotency_key: key, p_customer_email: buyerEmail, p_guest_token_hash: tokenHash,
  });
  const orderId = String(order.orderId);
  if (order.status !== "pending") return { orderId, status: order.status, paymentMethod: order.paymentMethod, total: order.total };
  if (method === "mayar" && order.invoiceUrl) return { orderId, status: "pending", paymentMethod: "mayar", invoiceUrl: order.invoiceUrl, total: order.total };
  if (method === "wallet") return await payWithWallet(order, sourceId);
  return await createMayarInvoice(order, { name: recipientName, email: buyerEmail, phone: recipientPhone, customerId: isGuest ? "" : sourceId }, body);
}

async function orderStatus(body: Json) {
  if (body.guestToken) return await rpc("merch_guest_order_status", { p_order_id: text(body.orderId), p_token_hash: await guestTokenHash(body.guestToken) });
  const sourceId = text(body.sourceId);
  await ownedCustomer(sourceId, text(body.email));
  return await rpc("merch_order_status", { p_order_id: text(body.orderId), p_customer_id: sourceId });
}

async function cancelPending(body: Json) {
  if (body.guestToken) return await rpc("merch_cancel_pending", { p_order_id: text(body.orderId), p_customer_id: null, p_token_hash: await guestTokenHash(body.guestToken) });
  const sourceId = text(body.sourceId);
  await ownedCustomer(sourceId, text(body.email));
  return await rpc("merch_cancel_pending", { p_order_id: text(body.orderId), p_customer_id: sourceId, p_token_hash: null });
}

// ───────────────────────── admin (x-admin-secret, sama dengan Djuni Bakery) ─────────────────────────
function adminAuthorized(req: Request): boolean {
  const expected = Deno.env.get("ONBOARDING_ADMIN_SECRET") ?? "";
  const received = req.headers.get("x-admin-secret") ?? "";
  return Boolean(expected) && received.length === expected.length && received === expected;
}

const ORDER_COLUMNS = "order_id,order_no,status,fulfillment,recipient_name,recipient_phone,delivery_address,note,customer_email,customer_id,subtotal,delivery_fee,total,qty,ready_date,payment_method,created_at,paid_at,ready_at,completed_at,updated_by,merch_order_items(name,qty,unit_price)";

async function adminSummary(body: Json) {
  const status = text(body.status);
  let query = db.from("merch_orders").select(ORDER_COLUMNS).order("created_at", { ascending: false }).limit(200);
  query = status && status !== "all" ? query.eq("status", status) : query.in("status", ["paid", "ready", "completed", "cancelled"]);
  const [settings, products, orders, paidAll] = await Promise.all([
    db.from("merch_settings").select("enabled,lead_days,courier_fee,hold_minutes,updated_at").eq("id", 1).single(),
    db.from("merch_products").select("*").order("sort_order").order("name"),
    query,
    db.from("merch_orders").select("status,total,qty").in("status", ["paid", "ready", "completed"]),
  ]);
  for (const r of [settings, products, orders, paidAll]) if (r.error) throw r.error;
  const rows = paidAll.data ?? [];
  const stats = {
    revenue: rows.reduce((s, r: Json) => s + Number(r.total), 0),
    items: rows.reduce((s, r: Json) => s + Number(r.qty), 0),
    orders: rows.length,
    toPrepare: rows.filter((r: Json) => r.status === "paid").length,
    ready: rows.filter((r: Json) => r.status === "ready").length,
  };
  return { settings: settings.data, products: products.data ?? [], orders: orders.data ?? [], stats };
}

async function adminSettings(body: Json) {
  const patch: Json = { updated_at: new Date().toISOString() };
  if (typeof body.enabled === "boolean") patch.enabled = body.enabled;
  for (const [key, column, min, max] of [["leadDays", "lead_days", 0, 60], ["courierFee", "courier_fee", 0, 500000], ["holdMinutes", "hold_minutes", 10, 1440]] as const) {
    if (body[key] === undefined) continue;
    const value = Number(body[key]);
    if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${key} harus ${min}-${max}`);
    patch[column] = value;
  }
  const { error } = await db.from("merch_settings").update(patch).eq("id", 1);
  if (error) throw error;
  return { ok: true };
}

async function adminProductSave(body: Json) {
  const isNew = !text(body.productId);
  const name = text(body.name).slice(0, 80);
  const price = Number(body.price);
  const maxPerOrder = Number(body.maxPerOrder ?? 10);
  if (!name) throw new Error("Nama produk wajib diisi");
  if (!Number.isInteger(price) || price < 1000 || price > 50_000_000) throw new Error("Harga harus Rp1.000-Rp50.000.000");
  if (!Number.isInteger(maxPerOrder) || maxPerOrder < 1 || maxPerOrder > 100) throw new Error("Maksimal per pesanan 1-100");
  const imageUrl = text(body.imageUrl);
  if (imageUrl && !/^(https:\/\/|\/)/.test(imageUrl)) throw new Error("URL gambar harus https:// atau path /assets/...");
  const row: Json = {
    name, price, max_per_order: maxPerOrder, description: text(body.description).slice(0, 300) || null, image_url: imageUrl || null,
    is_available: body.isAvailable !== false, sort_order: Number.isInteger(Number(body.sortOrder)) ? Number(body.sortOrder) : 0,
  };
  if (isNew) {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "produk";
    row.product_id = `merch_${slug}_${crypto.randomUUID().slice(0, 6)}`;
    const { error } = await db.from("merch_products").insert(row);
    if (error) throw error;
    return { productId: row.product_id };
  }
  const { error } = await db.from("merch_products").update(row).eq("product_id", text(body.productId));
  if (error) throw error;
  return { productId: text(body.productId) };
}

async function adminOrderAdvance(body: Json) {
  const orderId = text(body.orderId);
  const to = text(body.to);
  const allowed: Record<string, string[]> = { ready: ["paid"], completed: ["ready", "paid"], cancelled: ["paid", "ready"] };
  if (!allowed[to]) throw new Error("Status tujuan tidak valid");
  const stamp: Json = to === "ready" ? { ready_at: new Date().toISOString() } : to === "completed" ? { completed_at: new Date().toISOString() } : {};
  const { data, error } = await db.from("merch_orders").update({ status: to, updated_by: "admin", ...stamp }).eq("order_id", orderId).in("status", allowed[to]).select("order_id");
  if (error) throw error;
  if (!data?.length) throw new Error("Status pesanan sudah berubah. Muat ulang.");
  return { ok: true };
}

// Gambar produk diunggah dari admin (sudah dikecilkan ke WebP di browser) ke bucket publik app-assets.
async function adminUploadImage(body: Json) {
  const match = /^data:image\/(webp|jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(text(body.dataUrl));
  if (!match) throw new Error("Gambar harus WebP, JPEG, atau PNG");
  const bytes = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0));
  if (bytes.length < 1000 || bytes.length > 3_000_000) throw new Error("Ukuran gambar harus di bawah 3 MB");
  const ext = match[1] === "jpeg" ? "jpg" : match[1];
  const path = `merch/${crypto.randomUUID()}.${ext}`;
  const { error } = await admin.storage.from("app-assets").upload(path, bytes, { contentType: `image/${match[1]}`, upsert: false, cacheControl: "31536000" });
  if (error) throw error;
  return { path: `app-assets/${path}` };
}

const ADMIN_ACTIONS: Record<string, (body: Json) => Promise<unknown>> = {
  "admin-upload-image": adminUploadImage,
  "admin-summary": adminSummary, "admin-settings": adminSettings, "admin-product-save": adminProductSave, "admin-order-advance": adminOrderAdvance,
};

const ACTIONS: Record<string, (body: Json) => Promise<unknown>> = { overview, "create-order": createOrder, status: orderStatus, "cancel-pending": cancelPending };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return fail("METHOD_NOT_ALLOWED", "POST required", 405);
  try {
    const body = (await req.json()) as Json;
    const action = text(body.action);
    if (ADMIN_ACTIONS[action]) {
      if (!adminAuthorized(req)) return fail("UNAUTHORIZED", "Otorisasi admin gagal", 401);
      return json({ success: true, result: await ADMIN_ACTIONS[action](body) });
    }
    if (ACTIONS[action]) return json({ success: true, result: await ACTIONS[action](body) });
    return fail("UNKNOWN_ACTION", "Action tidak dikenali", 404);
  } catch (error) {
    console.error("merch-preorder failed", error);
    return fail("MERCH_ERROR", error instanceof Error ? error.message : "Gagal memproses permintaan", 400);
  }
});
