import { brandMayarConfig, checkBrandTopup } from "../_shared/kol-brand-payment.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, content-type, x-webhook-token, x-mayar-webhook-token",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const WEBHOOK_TOKEN = Deno.env.get("MAYAR_WEBHOOK_TOKEN") || "";
const MAYAR_API_BASE = Deno.env.get("MAYAR_API_BASE") || "https://api.mayar.id/hl/v2";
const MAYAR_API_KEY = Deno.env.get("MAYAR_API_KEY") || "";
const FUNCTION_REQUEST_TIMEOUT_MS = 12_000;

async function fetchWithTimeout(input: string, init: RequestInit = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FUNCTION_REQUEST_TIMEOUT_MS);
  try {
    return await globalThis.fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function tokenFromRequest(req: Request) {
  const direct =
    req.headers.get("x-webhook-token") ||
    req.headers.get("x-mayar-webhook-token");
  if (direct) return direct.trim();
  const queryToken = new URL(req.url).searchParams.get("token");
  if (queryToken) return queryToken.trim();
  const authorization = req.headers.get("authorization") || "";
  return authorization.replace(/^Bearer\s+/i, "").trim();
}

function safeTokenEqual(left: string, right: string) {
  if (!left || !right || left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) {
    diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return diff === 0;
}

async function patchOrder(filter: string, body: Record<string, unknown>) {
  const response = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/orders?${filter}`, {
    method: "PATCH",
    headers: {
      apikey: SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      "Content-Profile": "pos",
      Prefer: "return=representation",
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Order update failed (${response.status})`);
  return (await response.json()) as Array<Record<string, unknown>>;
}

async function tagFinancialTransaction(order: Record<string, unknown>) {
  const orderSourceId = String(order.source_id || "");
  const businessUnit = String(order.business_unit || "");
  const sourceApp = String(order.source_app || "");
  if (!orderSourceId || !businessUnit) return;
  const response = await fetchWithTimeout(
    `${SUPABASE_URL}/rest/v1/pos_financial_transactions?orderId=eq.${encodeURIComponent(orderSourceId)}`,
    {
      method: "PATCH",
      headers: {
        apikey: SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({ businessUnit, sourceApp }),
    },
  );
  if (!response.ok) throw new Error(`Financial classification failed (${response.status})`);
}

async function insertFinancialTransaction(order: Record<string, unknown>, paymentGateway: Record<string, unknown>) {
  const orderSourceId = String(order.source_id || "");
  if (!orderSourceId) return false;
  const existingResponse = await fetchWithTimeout(
    `${SUPABASE_URL}/rest/v1/pos_financial_transactions?orderId=eq.${encodeURIComponent(orderSourceId)}&select=_id&limit=1`,
    { headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}` } },
  );
  if (!existingResponse.ok) throw new Error(`Financial lookup failed (${existingResponse.status})`);
  const existing = (await existingResponse.json()) as Array<Record<string, unknown>>;
  if (existing.length > 0) return false;

  const response = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/rpc/record_mayar_financial_transaction`, {
    method: "POST",
    headers: {
      apikey: SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify({
      p_order_id: orderSourceId,
      p_order_number: String(order.order_number || ""),
      p_amount: Number(order.total_amount || 0),
      p_customer_name: String(order.customer_name || ""),
      p_paid_at: Number(paymentGateway.paidAt || Date.now()),
      p_payment_gateway: paymentGateway,
    }),
  });
  if (!response.ok) throw new Error(`Financial transaction insert failed (${response.status})`);
  return true;
}

async function verifyTransaction(transactionId: string) {
  const transaction = await fetchVerifiedTransaction(transactionId);
  return transaction && String(transaction.status || "").toLowerCase() === "paid"
    ? transaction
    : null;
}

async function fetchVerifiedTransaction(transactionId: string) {
  const response = await fetchWithTimeout(
    `${MAYAR_API_BASE}/transactions/${encodeURIComponent(transactionId)}`,
    { headers: { Authorization: `Bearer ${MAYAR_API_KEY}` } },
  );
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body?.statusCode !== 200) return null;
  return body?.data && typeof body.data === "object" ? body.data as Record<string, unknown> : null;
}

const NON_SETTLING_PROVIDER_STATUSES = new Set(["expired", "cancelled", "canceled", "void"]);

async function releaseExpiredMerchandiseReservation(orderId: string, providerStatus: string) {
  const response = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/rpc/release_expired_merchandise_preorder`, {
    method: "POST",
    headers: {
      apikey: SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      "Content-Profile": "pos",
    },
    body: JSON.stringify({
      p_order_source_id: orderId,
      p_verified_provider_status: providerStatus,
    }),
  });
  if (!response.ok) throw new Error(`Merchandise reservation release failed (${response.status})`);
  return await response.json();
}

async function settleBooking(bookingId: string, invoiceId: string, transaction: Record<string, unknown>) {
  const transactionId = String(transaction.id || "");
  if (!bookingId || !transactionId) return null;
  const bookingResponse = await fetchWithTimeout(
    `${SUPABASE_URL}/rest/v1/booking_orders?source_id=eq.${encodeURIComponent(bookingId)}&select=source_id,total_amount,payment_gateway&limit=1`,
    { headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Accept-Profile": "pos" } },
  );
  if (!bookingResponse.ok) throw new Error(`Booking lookup failed (${bookingResponse.status})`);
  const bookings = await bookingResponse.json() as Array<Record<string, unknown>>;
  const booking = bookings[0];
  if (!booking) throw new Error("Booking not found");
  const expectedInvoice = String(parseExtraData(booking.payment_gateway)?.invoiceId || "");
  if (expectedInvoice && invoiceId && expectedInvoice !== invoiceId) throw new Error("Booking invoice mismatch");
  const providerAmount = Number(transaction.amount ?? transaction.totalAmount ?? transaction.grossAmount ?? transaction.paidAmount ?? NaN);
  const bookingAmount = Number(booking.total_amount ?? NaN);
  if (Number.isFinite(providerAmount) && Number.isFinite(bookingAmount) && providerAmount > 0 && Math.abs(providerAmount - bookingAmount) > 0.01) {
    throw new Error("Booking payment amount mismatch");
  }
  const paidAt = Number(transaction.updatedAt || transaction.createdAt || Date.now());
  const response = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/rpc/settle_public_booking_payment`, {
    method: "POST",
    headers: {
      apikey: SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      p_booking_id: bookingId,
      p_invoice_id: invoiceId,
      p_transaction_id: transactionId,
      p_paid_at: paidAt,
    }),
  });
  if (!response.ok) throw new Error(`Booking settlement failed (${response.status})`);
  return await response.json();
}

function parseExtraData(value: unknown) {
  if (typeof value === "object" && value !== null) return value as Record<string, unknown>;
  if (typeof value !== "string") return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

async function settleCoffeePassportListing(listingPaymentId: string, invoiceId: string, transaction: Record<string, unknown>) {
  const transactionId = String(transaction.id || "");
  if (!listingPaymentId || !transactionId) return null;
  const providerAmount = Number(transaction.amount ?? transaction.totalAmount ?? transaction.grossAmount ?? transaction.paidAmount ?? NaN);
  if (!Number.isFinite(providerAmount) || providerAmount !== 1000) throw new Error("Coffee passport listing payment amount mismatch");
  const response = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/rpc/coffee_passport_settle_listing`, {
    method: "POST",
    headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json", "Content-Profile": "pos" },
    body: JSON.stringify({ p_listing_payment_id: listingPaymentId, p_invoice_id: invoiceId, p_transaction_id: transactionId, p_paid_at: new Date(Number(transaction.updatedAt || transaction.createdAt || Date.now())).toISOString() }),
  });
  if (!response.ok) {
    const errorBody = await response.text().catch(() => "");
    console.error("Coffee passport listing settlement rejected", response.status, errorBody.slice(0, 300));
    throw new Error(`Coffee passport listing settlement failed (${response.status})`);
  }
  return await response.json();
}

async function reconcilePendingCoffeePassportListings() {
  const response = await fetchWithTimeout(
    `${SUPABASE_URL}/rest/v1/rpc/coffee_passport_pending_listing_payments`,
    { method: "POST", headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json", "Content-Profile": "pos" }, body: "{}" },
  );
  if (!response.ok) throw new Error(`Pending coffee passport listing lookup failed (${response.status})`);
  const payments = await response.json() as Array<Record<string, unknown>>;
  const settled: Array<Record<string, unknown>> = [];
  for (const payment of payments) {
    const invoiceId = String(payment.mayar_invoice_id || "");
    if (!invoiceId) continue;
    const invoiceResponse = await fetchWithTimeout(
      `${MAYAR_API_BASE}/invoices/${encodeURIComponent(invoiceId)}`,
      { headers: { Authorization: `Bearer ${MAYAR_API_KEY}` } },
    );
    const invoiceBody = await invoiceResponse.json().catch(() => ({})) as Record<string, unknown>;
    const invoiceData = invoiceBody.data && typeof invoiceBody.data === "object"
      ? invoiceBody.data as Record<string, unknown>
      : invoiceBody;
    const transactionId = String(invoiceData.transactionId || invoiceData.transaction_id || "");
    if (!transactionId) continue;
    const transaction = await verifyTransaction(transactionId);
    if (!transaction) continue;
    const result = await settleCoffeePassportListing(String(payment.listing_payment_id || ""), invoiceId, transaction);
    settled.push({ listingPaymentId: payment.listing_payment_id, ...((result && typeof result === "object") ? result : {}) });
  }
  return { scanned: payments.length, settled };
}

async function settleCoffeePassportBid(entryId: string, invoiceId: string, transaction: Record<string, unknown>) {
  const transactionId = String(transaction.id || "");
  const providerAmount = Number(transaction.amount ?? transaction.totalAmount ?? transaction.grossAmount ?? transaction.paidAmount ?? NaN);
  if (!entryId || !transactionId || !Number.isFinite(providerAmount) || providerAmount <= 0) return null;
  const response = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/rpc/coffee_passport_settle_bid`, {
    method: "POST",
    headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json", "Content-Profile": "pos" },
    body: JSON.stringify({ p_entry_id: entryId, p_invoice_id: invoiceId, p_transaction_id: transactionId, p_provider_amount: providerAmount, p_paid_at: new Date(Number(transaction.updatedAt || transaction.createdAt || Date.now())).toISOString() }),
  });
  if (!response.ok) throw new Error(`Coffee passport bid settlement failed (${response.status})`);
  return await response.json();
}

async function settleWalletTopup(topupId: string, transaction: Record<string, unknown>) {
  const transactionId=String(transaction.id||""); if(!topupId||!transactionId) return null;
  const response=await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/rpc/wallet_settle_topup`,{method:"POST",headers:{apikey:SERVICE_ROLE_KEY,Authorization:`Bearer ${SERVICE_ROLE_KEY}`,"Content-Type":"application/json","Content-Profile":"pos"},body:JSON.stringify({p_topup_id:topupId,p_transaction_id:transactionId,p_paid_at:new Date(Number(transaction.updatedAt||transaction.createdAt||Date.now())).toISOString()})});
  if(!response.ok) throw new Error(`Wallet topup settlement failed (${response.status})`);
  return await response.json();
}

async function reconcilePendingWalletTopups() {
  const response = await fetchWithTimeout(
    `${SUPABASE_URL}/rest/v1/rpc/wallet_topups_due_for_reconciliation`,
    { method: "POST", headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json", "Content-Profile": "pos" }, body: "{}" },
  );
  if (!response.ok) throw new Error(`Pending wallet topup lookup failed (${response.status})`);
  const topups = await response.json() as Array<Record<string, unknown>>;
  const settled: Array<Record<string, unknown>> = [];
  for (const topup of topups) {
    let transactionId = String(topup.transaction_id || "").trim();
    if (!transactionId) {
      const invoiceId = String(topup.invoice_id || "").trim();
      if (!invoiceId) continue;
      const invoiceResponse = await fetchWithTimeout(
        `${MAYAR_API_BASE}/invoices/${encodeURIComponent(invoiceId)}`,
        { headers: { Authorization: `Bearer ${MAYAR_API_KEY}` } },
      );
      const invoiceBody = await invoiceResponse.json().catch(() => ({})) as Record<string, unknown>;
      if (!invoiceResponse.ok || invoiceBody.statusCode !== 200) continue;
      const invoiceData = invoiceBody.data;
      if (!invoiceData || typeof invoiceData !== "object" || Array.isArray(invoiceData)) continue;
      const invoice = invoiceData as Record<string, unknown>;
      transactionId = String(invoice.transactionId || invoice.transaction_id || "").trim();
      if (!transactionId) continue;
    }
    const transaction = await verifyTransaction(transactionId);
    if (!transaction) continue;
    const providerAmount = Number(transaction.amount ?? transaction.totalAmount ?? transaction.grossAmount ?? transaction.paidAmount ?? NaN);
    const topupAmount = Number(topup.amount ?? NaN);
    if (!Number.isFinite(providerAmount) || !Number.isFinite(topupAmount) || providerAmount <= 0 || providerAmount !== topupAmount) continue;
    const result = await settleWalletTopup(String(topup.topup_id || ""), transaction);
    settled.push({ topupId: topup.topup_id, ...((result && typeof result === "object") ? result : {}) });
  }
  return { scanned: topups.length, settled };
}
async function settleOrder(order: Record<string, unknown>, transaction: Record<string, unknown>, invoiceId: string) {
  const orderId = String(order.source_id || "");
  const transactionId = String(transaction.id || "");
  if (!orderId || !transactionId) return { updated: 0, transactionCreated: false };
  const expectedInvoice = String(order.gateway_invoice_id || parseExtraData(order.payment_gateway)?.invoiceId || "");
  const merchandiseOrder = String(order.brand_slug || "").trim().toLowerCase() === "merchandise";
  const currentGateway = parseExtraData(order.payment_gateway);
  const expectedTransactionId = String(currentGateway.transactionId || "");
  if (expectedInvoice && invoiceId && expectedInvoice !== invoiceId) {
    throw new Error("Order invoice mismatch");
  }
  if (merchandiseOrder && (currentGateway.status === "replacement_pending"
      || !expectedTransactionId || expectedTransactionId !== transactionId)) {
    throw new Error("Mayar transaction does not match the currently active Merchandise invoice");
  }
  const providerAmount = Number(transaction.amount ?? transaction.totalAmount ?? transaction.grossAmount ?? transaction.paidAmount ?? NaN);
  const orderAmount = Number(order.total_amount ?? NaN);
  if (!Number.isFinite(providerAmount) || !Number.isFinite(orderAmount) || providerAmount <= 0 || Math.abs(providerAmount - orderAmount) > 0.01) {
    throw new Error("Order payment amount mismatch");
  }
  const paymentGateway = {
    provider: "mayar",
    invoiceId: invoiceId || expectedInvoice,
    transactionId,
    status: "paid",
    paidAt: Number(transaction.updatedAt || transaction.createdAt || Date.now()),
  };
  const patch = {
    payment_gateway: paymentGateway,
    gateway_invoice_id: paymentGateway.invoiceId || null,
    payment_receipt_kind: "gateway_paid",
    delivery_status: "paid",
    // A settled merchandise preorder is paid, not fulfilled. Cafe orders keep
    // their established payment-to-completed behavior.
    status: merchandiseOrder ? "paid" : "completed",
  };
  const updated = await patchOrder(`source_id=eq.${encodeURIComponent(orderId)}`, patch);
  const settledOrder = updated[0] || order;
  const transactionCreated = await insertFinancialTransaction(settledOrder, paymentGateway);
  await tagFinancialTransaction(settledOrder);
  return { updated: updated.length, transactionCreated };
}

async function reconcilePendingOrders() {
  // Jangan filter gateway_invoice_id=not.is.null: order qris menyimpan invoiceId di
  // jsonb payment_gateway, kolom gateway_invoice_id sering NULL sebelum settle pertama.
  const threeDaysAgo = Date.now() - 3 * 24 * 60 * 60 * 1000;
  const response = await fetchWithTimeout(
    `${SUPABASE_URL}/rest/v1/orders?select=source_id,order_number,status,total_amount,customer_name,gateway_invoice_id,payment_gateway,source,brand_slug&status=in.(pending,cancelled)&created_at=gte.${threeDaysAgo}&order=created_at.desc&limit=100`,
    { headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Accept-Profile": "pos" } },
  );
if (!response.ok) throw new Error(`Pending order lookup failed (${response.status})`);
  const orders = await response.json() as Array<Record<string, unknown>>;
  const mayarOrders = orders.filter((order) => {
    const status = String(order.status || "");
    const source = String(order.source || "");
    const gateway = parseExtraData(order.payment_gateway);
    return ["pending", "cancelled"].includes(status)
      && ["customer_self_service", "ordermieyamin_b2b"].includes(source)
      && gateway.provider === "mayar";
  });
  const results: Array<Record<string, unknown>> = [];
  for (const order of mayarOrders) {
    const gateway = parseExtraData(order.payment_gateway);
    const transactionId = String(gateway.transactionId || "");
    if (!transactionId) continue;
    const transaction = await fetchVerifiedTransaction(transactionId);
    if (!transaction) continue;
    const providerStatus = String(transaction.status || "").trim().toLowerCase();
    if (providerStatus === "paid") {
      const result = await settleOrder(order, transaction, String(gateway.invoiceId || order.gateway_invoice_id || ""));
      results.push({ orderId: order.source_id, ...result });
    } else if (
      String(order.brand_slug || "").trim().toLowerCase() === "merchandise"
      && NON_SETTLING_PROVIDER_STATUSES.has(providerStatus)
    ) {
      const released = await releaseExpiredMerchandiseReservation(String(order.source_id || ""), providerStatus);
      results.push({ orderId: order.source_id, releasedReservations: released });
    }
  }
  return { scanned: orders.length, settled: results };
}

async function completeEvent(id: string, status: string, error?: string) {
  const response = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/rpc/complete_mayar_payment_event`, { method: "POST", headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json", "Content-Profile": "pos" }, body: JSON.stringify({ p_id: id, p_status: status, p_error: error || null, p_max_attempts: 8 }) });
  if (!response.ok) throw new Error(`Mayar event completion failed (${response.status})`);
  return response.json();
}

async function settleJumatBerkahDonation(donationId: string, transaction: Record<string, unknown>) {
  const transactionId = String(transaction.id || "");
  const providerAmount = Number(transaction.amount ?? transaction.totalAmount ?? transaction.grossAmount ?? transaction.paidAmount ?? NaN);
  if (!donationId || !transactionId || !Number.isFinite(providerAmount) || providerAmount <= 0) return null;
  const response = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/rpc/jumat_berkah_settle_donation`, {
    method: "POST",
    headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json", "Content-Profile": "pos" },
    body: JSON.stringify({ p_donation_id: donationId, p_transaction_id: transactionId, p_provider_amount: Math.round(providerAmount), p_paid_at: new Date(Number(transaction.updatedAt || transaction.createdAt || Date.now())).toISOString() }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error("Jumat Berkah settlement rejected", response.status, detail.slice(0, 200));
    throw new Error(`Jumat Berkah settlement failed (${response.status})`);
  }
  return await response.json();
}

// Webhook yang terlewat: cocokkan invoice Mayar yang masih pending dengan status bayar sebenarnya.
async function reconcilePendingJumatBerkah() {
  const response = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/rpc/jumat_berkah_pending_payments`, {
    method: "POST",
    headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json", "Content-Profile": "pos" },
    body: "{}",
  });
  if (!response.ok) throw new Error(`Pending Jumat Berkah lookup failed (${response.status})`);
  const pending = await response.json() as Array<Record<string, unknown>>;
  const settled: Array<Record<string, unknown>> = [];
  for (const donation of pending) {
    let transactionId = String(donation.transaction_id || "").trim();
    if (!transactionId) {
      const invoiceId = String(donation.invoice_id || "").trim();
      if (!invoiceId) continue;
      const invoiceResponse = await fetchWithTimeout(`${MAYAR_API_BASE}/invoices/${encodeURIComponent(invoiceId)}`, { headers: { Authorization: `Bearer ${MAYAR_API_KEY}` } });
      const invoiceBody = await invoiceResponse.json().catch(() => ({})) as Record<string, unknown>;
      const invoice = invoiceBody.data && typeof invoiceBody.data === "object" && !Array.isArray(invoiceBody.data) ? invoiceBody.data as Record<string, unknown> : null;
      if (!invoiceResponse.ok || !invoice) continue;
      transactionId = String(invoice.transactionId || invoice.transaction_id || "").trim();
      if (!transactionId) continue;
    }
    const transaction = await fetchVerifiedTransaction(transactionId).catch(() => null);
    if (!transaction || String(transaction.status || "").trim().toLowerCase() !== "paid") continue;
    const providerAmount = Number(transaction.amount ?? transaction.totalAmount ?? transaction.grossAmount ?? transaction.paidAmount ?? NaN);
    if (!Number.isFinite(providerAmount) || providerAmount !== Number(donation.amount)) continue;
    const result = await settleJumatBerkahDonation(String(donation.donation_id || ""), transaction);
    settled.push({ donationId: donation.donation_id, ...((result && typeof result === "object") ? result : {}) });
  }
  return { scanned: pending.length, settled };
}

async function settleBakeryOrder(orderId: string, transaction: Record<string, unknown>) {
  const transactionId = String(transaction.id || "");
  const providerAmount = Number(transaction.amount ?? transaction.totalAmount ?? transaction.grossAmount ?? transaction.paidAmount ?? NaN);
  if (!orderId || !transactionId || !Number.isFinite(providerAmount) || providerAmount <= 0) return null;
  const response = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/rpc/bakery_settle_order`, {
    method: "POST",
    headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json", "Content-Profile": "pos" },
    body: JSON.stringify({ p_order_id: orderId, p_transaction_id: transactionId, p_provider_amount: Math.round(providerAmount), p_method: "mayar", p_paid_at: new Date(Number(transaction.updatedAt || transaction.createdAt || Date.now())).toISOString() }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error("Djuni Bakery settlement rejected", response.status, detail.slice(0, 200));
    throw new Error(`Djuni Bakery settlement failed (${response.status})`);
  }
  return await response.json();
}

// Webhook yang terlewat: cocokkan invoice Mayar Djuni Bakery yang masih pending dengan status bayar sebenarnya.
async function reconcilePendingBakery() {
  const response = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/rpc/bakery_pending_payments`, {
    method: "POST",
    headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json", "Content-Profile": "pos" },
    body: "{}",
  });
  if (!response.ok) throw new Error(`Pending Djuni Bakery lookup failed (${response.status})`);
  const pending = await response.json() as Array<Record<string, unknown>>;
  const settled: Array<Record<string, unknown>> = [];
  for (const order of pending) {
    let transactionId = String(order.transaction_id || "").trim();
    if (!transactionId) {
      const invoiceId = String(order.invoice_id || "").trim();
      if (!invoiceId) continue;
      const invoiceResponse = await fetchWithTimeout(`${MAYAR_API_BASE}/invoices/${encodeURIComponent(invoiceId)}`, { headers: { Authorization: `Bearer ${MAYAR_API_KEY}` } });
      const invoiceBody = await invoiceResponse.json().catch(() => ({})) as Record<string, unknown>;
      const invoice = invoiceBody.data && typeof invoiceBody.data === "object" && !Array.isArray(invoiceBody.data) ? invoiceBody.data as Record<string, unknown> : null;
      if (!invoiceResponse.ok || !invoice) continue;
      transactionId = String(invoice.transactionId || invoice.transaction_id || "").trim();
      if (!transactionId) continue;
    }
    const transaction = await fetchVerifiedTransaction(transactionId).catch(() => null);
    if (!transaction || String(transaction.status || "").trim().toLowerCase() !== "paid") continue;
    const providerAmount = Number(transaction.amount ?? transaction.totalAmount ?? transaction.grossAmount ?? transaction.paidAmount ?? NaN);
    if (!Number.isFinite(providerAmount) || providerAmount !== Number(order.total)) continue;
    const result = await settleBakeryOrder(String(order.order_id || ""), transaction);
    settled.push({ orderId: order.order_id, ...((result && typeof result === "object") ? result : {}) });
  }
  return { scanned: pending.length, settled };
}

async function settleMerchOrder(orderId: string, transaction: Record<string, unknown>) {
  const transactionId = String(transaction.id || "");
  const providerAmount = Number(transaction.amount ?? transaction.totalAmount ?? transaction.grossAmount ?? transaction.paidAmount ?? NaN);
  if (!orderId || !transactionId || !Number.isFinite(providerAmount) || providerAmount <= 0) return null;
  const response = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/rpc/merch_settle_order`, {
    method: "POST",
    headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json", "Content-Profile": "pos" },
    body: JSON.stringify({ p_order_id: orderId, p_transaction_id: transactionId, p_provider_amount: Math.round(providerAmount), p_method: "mayar", p_paid_at: new Date(Number(transaction.updatedAt || transaction.createdAt || Date.now())).toISOString() }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error("Merchandise settlement rejected", response.status, detail.slice(0, 200));
    throw new Error(`Merchandise settlement failed (${response.status})`);
  }
  return await response.json();
}

// Webhook yang terlewat: cocokkan invoice Mayar merchandise yang masih pending dengan status bayar sebenarnya.
async function reconcilePendingMerch() {
  const response = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/rpc/merch_pending_payments`, {
    method: "POST",
    headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json", "Content-Profile": "pos" },
    body: "{}",
  });
  if (!response.ok) throw new Error(`Pending merchandise lookup failed (${response.status})`);
  const pending = await response.json() as Array<Record<string, unknown>>;
  const settled: Array<Record<string, unknown>> = [];
  for (const order of pending) {
    let transactionId = String(order.transaction_id || "").trim();
    if (!transactionId) {
      const invoiceId = String(order.invoice_id || "").trim();
      if (!invoiceId) continue;
      const invoiceResponse = await fetchWithTimeout(`${MAYAR_API_BASE}/invoices/${encodeURIComponent(invoiceId)}`, { headers: { Authorization: `Bearer ${MAYAR_API_KEY}` } });
      const invoiceBody = await invoiceResponse.json().catch(() => ({})) as Record<string, unknown>;
      const invoice = invoiceBody.data && typeof invoiceBody.data === "object" && !Array.isArray(invoiceBody.data) ? invoiceBody.data as Record<string, unknown> : null;
      if (!invoiceResponse.ok || !invoice) continue;
      transactionId = String(invoice.transactionId || invoice.transaction_id || "").trim();
      if (!transactionId) continue;
    }
    const transaction = await fetchVerifiedTransaction(transactionId).catch(() => null);
    if (!transaction || String(transaction.status || "").trim().toLowerCase() !== "paid") continue;
    const providerAmount = Number(transaction.amount ?? transaction.totalAmount ?? transaction.grossAmount ?? transaction.paidAmount ?? NaN);
    if (!Number.isFinite(providerAmount) || providerAmount !== Number(order.total)) continue;
    const result = await settleMerchOrder(String(order.order_id || ""), transaction);
    settled.push({ orderId: order.order_id, ...((result && typeof result === "object") ? result : {}) });
  }
  return { scanned: pending.length, settled };
}

type BrandTopup = { deposit_id: string; invoice_id: string; total: number | string };
const brandPaymentProvider = Deno.env.get("KOL_BRAND_PAYMENTS_ENABLED") === "true"
  ? brandMayarConfig(Deno.env.get("KOL_BRAND_MAYAR_ENV"), Deno.env.get("KOL_BRAND_MAYAR_API_KEY")) : null;

async function brandBudgetRpc<T>(name: string, params: Record<string, unknown>): Promise<T> {
  const response = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json", "Content-Profile": "pos" },
    body: JSON.stringify(params),
  });
  if (!response.ok) throw new Error(`${name} failed (${response.status})`);
  return await response.json() as T;
}

async function reconcileBrandBudget(target: BrandTopup) {
  if (!brandPaymentProvider) throw new Error("Brand Mayar is unavailable");
  const result = await checkBrandTopup(brandPaymentProvider, target.invoice_id, Number(target.total));
  return await brandBudgetRpc("kol_brand_payment_result", {
    p_deposit: target.deposit_id, p_invoice: target.invoice_id, p_total: Number(target.total), p_result: result.status,
    p_transaction: result.status === "paid" ? result.transactionId : null,
    p_issue: result.status === "review" ? result.reason : null,
  });
}

async function reconcileBrandBudgets() {
  if (!brandPaymentProvider) return { scanned: 0, failed: 0 };
  const targets = await brandBudgetRpc<BrandTopup[]>("kol_brand_topups_due", { p_limit: 5 });
  const results = await Promise.allSettled(targets.map(reconcileBrandBudget));
  const failed = results.filter((result) => result.status === "rejected").length;
  if (failed) console.error("KOL Brand Mayar reconciliation retries pending", { failed });
  return { scanned: targets.length, failed };
}

async function processEvent(payload: Record<string, unknown>) {
  const data = (payload.data || {}) as Record<string, unknown>;
  const invoiceHint = typeof data.productId === "string" ? data.productId : "";
  if (brandPaymentProvider && invoiceHint) {
    const [target] = await brandBudgetRpc<BrandTopup[]>("kol_brand_topup_target", { p_invoice: invoiceHint });
    if (target) return { kolBrandBudget: await reconcileBrandBudget(target) };
  }
  const transactionId = String(data.transactionId || "");
  if (!transactionId || !MAYAR_API_KEY) throw new Error("Missing transaction verification identity");
  const transaction = await fetchVerifiedTransaction(transactionId);
  if (!transaction) throw new Error("Transaction verification failed");
  const providerStatus = String(transaction.status || "").trim().toLowerCase();
  const transactionExtraData = parseExtraData(transaction.extraData);
  const extraData = parseExtraData(data.extraData);
  const customFields = Array.isArray(data.custom_field) ? data.custom_field as Array<Record<string, unknown>> : [];
  const customOrderId = customFields.find((field) => field?.key === "order_id")?.value;
  const orderId = String(extraData.orderId || transactionExtraData.orderId || customOrderId || "");
  if (providerStatus !== "paid") {
    if (NON_SETTLING_PROVIDER_STATUSES.has(providerStatus) && orderId) {
      const response = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/orders?select=source_id,brand_slug,source&source_id=eq.${encodeURIComponent(orderId)}&limit=1`, { headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Accept-Profile": "pos" } });
      const orders = response.ok ? await response.json() as Array<Record<string, unknown>> : [];
      const order = orders[0];
      if (order && String(order.brand_slug || "").trim().toLowerCase() === "merchandise" && String(order.source || "") === "customer_self_service") {
        return { merchandiseReservationsReleased: await releaseExpiredMerchandiseReservation(orderId, providerStatus), providerStatus };
      }
    }
    throw new Error("Transaction is not verified as paid");
  }
  const walletTopupId = String(extraData.walletTopupId || transactionExtraData.walletTopupId || "");
  if (walletTopupId) return { walletTopup: await settleWalletTopup(walletTopupId, transaction) };
  const jumatBerkahDonationId = String(extraData.jumatBerkahDonationId || transactionExtraData.jumatBerkahDonationId || "");
  if (jumatBerkahDonationId) return { jumatBerkah: await settleJumatBerkahDonation(jumatBerkahDonationId, transaction) };
  const bakeryOrderId = String(extraData.bakeryOrderId || transactionExtraData.bakeryOrderId || "");
  if (bakeryOrderId) return { bakery: await settleBakeryOrder(bakeryOrderId, transaction) };
  const merchOrderId = String(extraData.merchOrderId || transactionExtraData.merchOrderId || "");
  if (merchOrderId) return { merch: await settleMerchOrder(merchOrderId, transaction) };
  const listingId = String(extraData.coffeePassportListingPaymentId || transactionExtraData.coffeePassportListingPaymentId || "");
  if (listingId) return { coffeePassportListing: await settleCoffeePassportListing(listingId, String(data.id || ""), transaction) };
  const bidId = String(extraData.coffeePassportBidEntryId || transactionExtraData.coffeePassportBidEntryId || "");
  if (bidId) return { coffeePassportBid: await settleCoffeePassportBid(bidId, String(data.id || ""), transaction) };
  const bookingId = String(extraData.bookingId || transactionExtraData.bookingId || "");
  // Mayar payment.received menaruh invoice id di data.productId.
  // data.id / data.transactionId adalah transaction id. Salah ambil = invoice mismatch.
  const invoiceId = String(data.productId || data.id || "");
  if (bookingId) return { booking: await settleBooking(bookingId, invoiceId, transaction) };
  let settled = { scanned: 0, settled: [] as Array<Record<string, unknown>> };
  if (orderId) {
    const response = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/orders?select=*&source_id=eq.${encodeURIComponent(orderId)}&limit=1`, { headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Accept-Profile": "pos" } });
    const orders = response.ok ? await response.json() as Array<Record<string, unknown>> : [];
    if (orders[0]) settled = { scanned: orders.length, settled: [{ orderId, ...(await settleOrder(orders[0], transaction, invoiceId)) }] };
  }
  if (!settled.settled.length && orderId) settled = await reconcilePendingOrders();
  if (!settled.settled.length && invoiceId) {
    const response = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/orders?select=*&gateway_invoice_id=eq.${encodeURIComponent(invoiceId)}&limit=1`, { headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Accept-Profile": "pos" } });
    const orders = response.ok ? await response.json() as Array<Record<string, unknown>> : [];
    if (orders[0]) settled = { scanned: orders.length, settled: [{ orderId: orders[0].source_id, ...(await settleOrder(orders[0], transaction, invoiceId)) }] };
  }
  const first = settled.settled[0];
  return { updated: first?.updated || 0, transactionCreated: first?.transactionCreated || false };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method === "GET") return json({ status: "ok", service: "mayar-payment-processor" });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!WEBHOOK_TOKEN || !safeTokenEqual(tokenFromRequest(req), WEBHOOK_TOKEN)) return json({ error: "Unauthorized" }, 401);
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) return json({ error: "Processor storage is not configured" }, 500);
  if (Deno.env.get("MAYAR_PAYMENT_PROCESSOR_ENABLED") === "false") return json({ ok: true, disabled: true, claimed: 0 });
  try {
    const request = await req.json().catch(() => ({}));
    const limit = Math.max(1, Math.min(Number(request?.limit || 10), 50));
    const claimedResponse = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/rpc/claim_mayar_payment_events`, { method: "POST", headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json", "Content-Profile": "pos" }, body: JSON.stringify({ p_worker_id: crypto.randomUUID(), p_limit: limit }) });
    if (!claimedResponse.ok) throw new Error(`Mayar event claim failed (${claimedResponse.status})`);
    const events = await claimedResponse.json() as Array<Record<string, unknown>>;
    const results = [];
    for (const event of events) {
      try { const result = await processEvent(event.payload as Record<string, unknown>); results.push({ id: event.id, ...(await completeEvent(String(event.id), "sent")), result }); }
      catch (error) { const message = error instanceof Error ? error.message : "Processor failure"; results.push({ id: event.id, ...(await completeEvent(String(event.id), "retrying", message)) }); }
    }
    const walletReconciliation = await reconcilePendingWalletTopups().catch((error) => {
      console.error("wallet topup reconciliation failed", { error: String((error as Error).message).slice(0, 160) });
      return { scanned: 0, settled: [], error: "wallet_reconcile_failed" };
    });
    const jumatBerkahReconciliation = await reconcilePendingJumatBerkah().catch((error) => {
      console.error("jumat berkah reconciliation failed", { error: String((error as Error).message).slice(0, 160) });
      return { scanned: 0, settled: [], error: "jumat_berkah_reconcile_failed" };
    });
    const bakeryReconciliation = await reconcilePendingBakery().catch((error) => {
      console.error("djuni bakery reconciliation failed", { error: String((error as Error).message).slice(0, 160) });
      return { scanned: 0, settled: [], error: "bakery_reconcile_failed" };
    });
    const merchReconciliation = await reconcilePendingMerch().catch((error) => {
      console.error("merchandise reconciliation failed", { error: String((error as Error).message).slice(0, 160) });
      return { scanned: 0, settled: [], error: "merch_reconcile_failed" };
    });
    const brandReconciliation = await reconcileBrandBudgets().catch(() => {
      console.error("KOL Brand budget reconciliation unavailable");
      return { error: "brand_reconcile_failed" };
    });
    return json({ ok: true, claimed: events.length, results, walletReconciliation, jumatBerkahReconciliation, bakeryReconciliation, merchReconciliation, brandReconciliation });
  } catch (error) {
    console.error("mayar-payment-processor failed", error);
    return json({ error: "Processor failed" }, 500);
  }
});
