import { pinGuarded } from "./pin";
import type { WalletLedgerEntry, WalletSummary } from "@djiwaapps/djiwapay-core";
import type { WalletWithdrawalDraft } from "./djiwa-pay-withdrawal";
import { normalizeWalletPhone } from "./djiwa-pay-transfer";
export type WalletResponse = { wallet: WalletSummary; ledger: WalletLedgerEntry[]; transactions?: WalletTransaction[] };
export type WalletTransaction = {
  id: number | string;
  transfer_id: string | null;
  direction: "credit" | "debit";
  category: "transfer" | "topup" | "payment" | "refund" | "hold" | "release" | "adjustment" | string;
  type: string;
  amount: number;
  balance_after: number;
  status: string;
  counterparty_name: string | null;
  counterparty_phone: string | null;
  reference_type: string | null;
  reference_id: string | null;
  note: string | null;
  created_at: string;
  /** Gateway-paid orders from any Djiwa app. Read-only history: they never move the balance. */
  direct?: boolean;
  title?: string;
  app?: string | null;
  payment_method?: string | null;
};
export type DirectPayment = { id: string; app: string; title: string; amount: number; created_at: string; payment_method: string; status: string };
export type WalletNotification = { id: string; title: string; message: string; notification_type: string; action_payload?: { transferId?: string; route?: string }; created_at: string; unread: boolean };
export type TopupStatusResponse = { status: "pending" | "success" | "expired"; message?: string; wallet?: WalletSummary; ledger?: WalletLedgerEntry[] };
export type WalletTransferResult = { success: boolean; error?: string; transfer?: { transfer_id?: string; amount?: number; sender_balance?: number }; recipient?: { sourceId: string; name: string } };
export type WalletRecipientResult = { success: boolean; error?: string; recipient?: { name: string; phone: string } };

// PostgreSQL NUMERIC values arrive from node-postgres as strings. Convert them
// at the API boundary so wallet arithmetic cannot accidentally concatenate.
function walletAmount(value: unknown): number {
  const amount = typeof value === "number" ? value : Number(value);
  return Number.isSafeInteger(amount) ? amount : 0;
}

function normalizeWalletSummary(wallet: WalletSummary): WalletSummary {
  return {
    ...wallet,
    available_balance: walletAmount(wallet.available_balance),
    held_balance: walletAmount(wallet.held_balance),
    total_credited: walletAmount(wallet.total_credited),
    total_debited: walletAmount(wallet.total_debited),
  };
}

function normalizeLedger(entries: WalletLedgerEntry[]): WalletLedgerEntry[] {
  return entries.map((entry) => ({ ...entry, amount: walletAmount(entry.amount) }));
}

function normalizeTransactions(entries: WalletTransaction[]): WalletTransaction[] {
  return entries.map((entry) => ({
    ...entry,
    amount: walletAmount(entry.amount),
    balance_after: walletAmount(entry.balance_after),
  }));
}

const DIRECT_METHOD_LABELS: Record<string, string> = { qris: "QRIS", va: "Virtual account", cash: "Tunai", djiwaapp: "Djiwa App", wallet: "Saldo Djiwa Pay" };

/** How the transaction was paid, so every row says where the money came from. */
export function paymentMethodLabel(entry: WalletTransaction): string {
  if (entry.direct) {
    const key = (entry.payment_method ?? "").trim().toLowerCase();
    return DIRECT_METHOD_LABELS[key] ?? (key ? key.toUpperCase() : "Pembayaran langsung");
  }
  if (entry.reference_type === "kol_reward") return "Reward KOL";
  switch (entry.type) {
    case "topup_completed":
    case "topup_pending": return "QRIS";
    case "transaction_reward": return "Reward Djiwa Pay";
    case "manual_credit":
    case "manual_debit":
    case "adjustment": return "Penyesuaian admin";
    default: return "Saldo Djiwa Pay";
  }
}

/** One-line source + method for list rows. */
export function transactionMethodLine(entry: WalletTransaction): string {
  const method = `Metode: ${paymentMethodLabel(entry)}`;
  return entry.direct && entry.app ? `${entry.app} · ${method}` : method;
}

function directToTransactions(payments: DirectPayment[]): WalletTransaction[] {
  return payments.map((payment) => ({
    id: payment.id,
    transfer_id: null,
    direction: "debit" as const,
    category: "direct",
    type: "direct_payment",
    amount: walletAmount(payment.amount),
    balance_after: 0,
    status: payment.status,
    counterparty_name: null,
    counterparty_phone: null,
    reference_type: null,
    reference_id: null,
    note: null,
    created_at: payment.created_at,
    direct: true,
    title: payment.title,
    app: payment.app,
    payment_method: payment.payment_method,
  }));
}

export async function readWallet(_profile: { source_id: string }): Promise<WalletResponse & { transactions: WalletTransaction[] }> {
  const response = await fetch("/api/pay-bridge/wallet", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "get" }) });
  if (response.status === 401) throw new Error("Sesi Djiwa Pay kedaluwarsa");
  if (!response.ok) throw new Error("Wallet customer tidak dapat dimuat");
  const payload = await response.json() as { wallet?: WalletSummary; ledger?: WalletLedgerEntry[]; transactions?: WalletTransaction[]; direct_payments?: DirectPayment[] };
  // A new Google sign-in has no Djiwa wallet row yet. That is not an error: the finance pages work without it and the wallet starts at zero.
  const wallet: WalletSummary = payload.wallet ?? { available_balance: 0, held_balance: 0, total_credited: 0, total_debited: 0, status: "active" };
  return {
    wallet: normalizeWalletSummary(wallet),
    ledger: normalizeLedger(payload.ledger ?? []),
    transactions: [...normalizeTransactions(payload.transactions ?? []), ...directToTransactions(payload.direct_payments ?? [])]
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()),
  };
}

export async function readWalletNotifications(): Promise<WalletNotification[]> {
  const response = await fetch("/api/pay-bridge/wallet", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "notifications" }) });
  const payload = await response.json().catch(() => ({})) as { notifications?: WalletNotification[]; error?: string };
  if (!response.ok) throw new Error(payload.error || "Notifikasi wallet gagal dimuat");
  return payload.notifications ?? [];
}

export async function markWalletNotificationRead(notificationId: string): Promise<void> {
  const response = await fetch("/api/pay-bridge/wallet", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "mark-notification-read", notificationId }) });
  if (!response.ok) throw new Error("Notifikasi wallet gagal diperbarui");
}

export async function markAllWalletNotificationsRead(): Promise<void> {
  const response = await fetch("/api/pay-bridge/wallet", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "mark-all-notifications-read" }) });
  if (!response.ok) throw new Error("Notifikasi wallet gagal diperbarui");
}

export type PpobProduct = { product_code: string; product_description: string; product_nominal: string; product_details?: string; product_price: number; product_type: string; status: string; icon_url?: string };
const NOMINAL_PREFIX: Record<string, string> = { pln: "Token PLN", etoll: "Saldo e-Toll" };
export function ppobProductName(product: Pick<PpobProduct, "product_nominal" | "product_description" | "product_code"> & { product_type?: string }): string {
  const nominal = String(product.product_nominal ?? "").trim();
  if (nominal && nominal.toLowerCase() !== "nan") {
    const numericNominal = Number(nominal);
    if (Number.isFinite(numericNominal)) return `${NOMINAL_PREFIX[String(product.product_type ?? "").toLowerCase()] ?? "Paket"} ${numericNominal.toLocaleString("id-ID")}`;
    return nominal;
  }
  return product.product_description.trim() || product.product_code;
}
export async function readPpobCatalog(): Promise<PpobProduct[]> {
  // Without a deadline a stalled provider leaves the page on skeletons forever; fail with a message the page can retry.
  const response = await fetch("https://api.djiwatentram.web.id/api/ppob/iak/", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "price-list" }), signal: AbortSignal.timeout(50_000) })
    .catch((e) => { throw new Error(e instanceof DOMException && e.name === "TimeoutError" ? "Penyedia layanan lambat merespons. Coba lagi sebentar." : "Katalog PPOB tidak dapat dimuat. Periksa koneksi lalu coba lagi."); });
  if (!response.ok) throw new Error("Katalog PPOB tidak dapat dimuat");
  const payload = await response.json() as { success?: boolean; data?: { data?: { pricelist?: PpobProduct[] } } };
  const products = payload.data?.data?.pricelist;
  if (!payload.success || !Array.isArray(products)) throw new Error("Format katalog PPOB tidak valid");
  // Produk yang baru ditolak penyedia (rc 108) disembunyikan; jika daftar ini gagal dimuat, katalog tetap tampil.
  const blocked = new Set<string>();
  try {
    const r = await fetch("/api/pay-bridge/ppob/blocked", { credentials: "include", signal: AbortSignal.timeout(5_000) });
    const j = r.ok ? await r.json() as { codes?: unknown } : null;
    if (j && Array.isArray(j.codes)) for (const code of j.codes) blocked.add(String(code));
  } catch { /* daftar blokir opsional */ }
  return products.filter((product) => product.status === "active" && !blocked.has(product.product_code));
}

export type PpobPurchaseResult = { success: boolean; status?: "success" | "pending" | "failed"; message?: string; error?: string; refId?: string; serialNumber?: string | null; refunded?: boolean };
export async function purchasePpob(productCode: string, customerNumber: string): Promise<PpobPurchaseResult> {
  const response = await pinGuarded("Bayar dengan saldo Djiwa Pay", (pin) => fetch("/api/pay-bridge/ppob/purchase", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ productCode, customerNumber, pin }) }));
  const payload = await response.json().catch(() => ({})) as PpobPurchaseResult;
  if (!response.ok && !payload.error) throw new Error("Pembayaran PPOB gagal diproses");
  return payload;
}

export type PpobInvoiceResult = { success: boolean; invoiceUrl?: string; invoiceId?: string; error?: string };
export async function createPpobInvoice(productCode: string, customerNumber: string): Promise<PpobInvoiceResult> {
  const response = await fetch("/api/pay-bridge/ppob/invoice", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ productCode, customerNumber }) });
  const payload = await response.json().catch(() => ({})) as PpobInvoiceResult;
  if (!response.ok || !payload.success || !payload.invoiceUrl) throw new Error(payload.error || "Invoice QRIS belum dapat dibuat");
  return payload;
}

export type PpobStatusResult = PpobPurchaseResult & { amount?: number; productCode?: string };
export async function checkPpobStatus(invoiceId: string): Promise<PpobStatusResult> {
  const response = await fetch("/api/pay-bridge/ppob/status", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ invoiceId }) });
  const payload = await response.json().catch(() => ({})) as PpobStatusResult;
  if (!response.ok && !payload.error) throw new Error("Status pembayaran belum dapat diperiksa");
  return payload;
}

export async function checkTopupStatus(invoiceId: string): Promise<TopupStatusResponse> {
  const response = await fetch("/api/pay-bridge/wallet", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "topup-status", invoiceId }) });
  const payload = await response.json().catch(() => ({})) as TopupStatusResponse & { error?: string };
  if (!response.ok) throw new Error(payload.error || "Status top up belum dapat diperiksa");
  return payload;
}

export async function transferWallet(recipient: string, amount: number, note = ""): Promise<WalletTransferResult> {
  const idempotencyKey = `djiwapay-transfer-${crypto.randomUUID()}`;
  const response = await pinGuarded("Transfer saldo", (pin) => fetch("/api/pay-bridge/wallet", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "transfer", phone: normalizeWalletPhone(recipient), amount, note, idempotencyKey, pin }) }));
  const payload = await response.json().catch(() => ({})) as WalletTransferResult;
  if (!response.ok || !payload.success) throw new Error(payload.error || "Transfer saldo gagal diproses");
  return payload;
}

export async function resolveWalletRecipient(phone: string): Promise<WalletRecipientResult> {
  const response = await fetch("/api/pay-bridge/wallet", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "resolve-recipient", phone: normalizeWalletPhone(phone) }) });
  const payload = await response.json().catch(() => ({})) as WalletRecipientResult;
  if (!response.ok || !payload.success) throw new Error(payload.error || "RECIPIENT_NOT_FOUND");
  return payload;
}

export type WalletWithdrawalResult = { success: boolean; error?: string; message?: string; request?: { request_id?: string; status?: string; amount?: number; requested_balance?: number } };
export async function requestWalletWithdrawal(draft: WalletWithdrawalDraft): Promise<WalletWithdrawalResult> {
  const idempotencyKey = `djiwapay-withdrawal-${crypto.randomUUID()}`;
  const response = await pinGuarded("Tarik saldo", (pin) => fetch("/api/pay-bridge/wallet", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "withdrawal-request", ...draft, idempotencyKey, pin }) }));
  const payload = await response.json().catch(() => ({})) as WalletWithdrawalResult;
  if (!response.ok || !payload.success) throw new Error(payload.error || "WITHDRAWAL_REQUEST_FAILED");
  return payload;
}

export type PostpaidProduct = { code: string; name: string; type: string; status: "active" | "inactive"; fee?: number; commission?: number };
export type PostpaidInquiry = { refId: string; serviceType: string; productCode: string; customerNumber: string; customerName?: string; period?: string; billAmount: number; adminFee: number; totalAmount: number; status: "pending" | "success" | "failed"; message?: string };
export type PostpaidPaymentResult = { success: boolean; status?: "pending" | "success" | "failed"; data?: PostpaidInquiry & { serialNumber?: string; reference?: string }; error?: string };
async function postpaidRequest<T>(body: Record<string, unknown>): Promise<T> {
  const endpoint = body.action === "price-list" ? "catalog" : String(body.action);
  const response = await fetch("/api/pay-bridge/ppob/postpaid/" + endpoint, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const payload = await response.json().catch(() => ({})) as T & { error?: string; success?: boolean };
  if (!response.ok && !payload.error) throw new Error("PPOB pascabayar belum dapat diproses");
  return payload;
}
export async function readPostpaidCatalog(serviceType: "pln" | "pdam"): Promise<PostpaidProduct[]> {
  const payload = await postpaidRequest<{ success: boolean; data?: { products?: PostpaidProduct[] }; error?: string }>({ action: "price-list", kind: "postpaid", service_type: serviceType });
  const products = payload.data?.products;
  if (!payload.success || !Array.isArray(products)) throw new Error(payload.error || "Katalog pascabayar tidak valid");
  return products.filter((item) => item.status === "active");
}
export async function inquirePostpaid(serviceType: "pln" | "pdam", productCode: string, customerNumber: string): Promise<PostpaidInquiry> {
  const payload = await postpaidRequest<{ success: boolean; data?: PostpaidInquiry; error?: string }>({ action: "inquiry", serviceType, productCode, customerNumber });
  if (!payload.success || !payload.data) throw new Error(payload.error || "Inquiry tagihan gagal");
  return payload.data;
}
export async function payPostpaid(refId: string): Promise<PostpaidPaymentResult> {
  const response = await pinGuarded("Bayar tagihan dengan saldo", (pin) => fetch("/api/pay-bridge/ppob/postpaid/payment", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "payment", refId, paymentMethod: "wallet", pin }) }));
  const payload = await response.json().catch(() => ({})) as PostpaidPaymentResult;
  if (!response.ok && !payload.error) throw new Error("PPOB pascabayar belum dapat diproses");
  return payload;
}
export async function checkPostpaidStatus(refId: string): Promise<PostpaidPaymentResult> {
  return postpaidRequest<PostpaidPaymentResult>({ action: "status", refId });
}
