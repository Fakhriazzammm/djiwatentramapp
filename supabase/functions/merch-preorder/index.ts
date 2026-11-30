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

const ACTIONS: Record<string, (body: Json) => Promise<unknown>> = { overview, "create-order": createOrder, status: orderStatus, "cancel-pending": cancelPending };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return fail("METHOD_NOT_ALLOWED", "POST required", 405);
  try {
    const body = (await req.json()) as Json;
    const action = text(body.action);
    if (ACTIONS[action]) return json({ success: true, result: await ACTIONS[action](body) });
    return fail("UNKNOWN_ACTION", "Action tidak dikenali", 404);
  } catch (error) {
    console.error("merch-preorder failed", error);
    return fail("MERCH_ERROR", error instanceof Error ? error.message : "Gagal memproses permintaan", 400);
  }
});
